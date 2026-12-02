#!/usr/bin/env node
// Free baseline: how much must-keep content the live app already lost, measured on recorded
// (sent, returned) pairs. No API calls. Prints counts only; the 40 worst pairs go to files for hand
// review, because they contain transcript text.
//
// Usage: node scripts/compaction-lab/baseline-from-recordings.js --recordings recordings [--out test-reports/compaction-lab/baseline]

import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { parseRecordingLines } from '../lib/recording-summary.js';
import { mustKeepRetention, ungroundedEntities } from './lib/metrics.js';
import { extractMustKeep } from './lib/mustkeep.js';

const KINDS = ['number', 'time', 'hymn', 'scripture', 'date', 'name', 'assignment'];
const WORST = 40;

export function analyzePairs(pairs) {
  const byKind = Object.fromEntries(KINDS.map((kind) => [kind, { total: 0, kept: 0 }]));
  const misses = [];
  let scored = 0;
  let emptyReturned = 0;
  let withEntity = 0;

  for (const pair of pairs) {
    if (!pair.sent || !pair.sent.trim()) continue;
    if (!pair.returned || !pair.returned.trim()) { emptyReturned += 1; continue; }
    scored += 1;
    const retention = mustKeepRetention(pair.sent, pair.returned);
    for (const kind of KINDS) {
      const all = countKind(pair.sent, kind);
      byKind[kind].total += all;
      byKind[kind].kept += all - retention.missing.filter((m) => m.kind === kind).length;
    }
    if (ungroundedEntities(pair.sent, pair.returned).entities.length > 0) withEntity += 1;
    if (retention.missing.length > 0) {
      misses.push({ ...pair, missing: retention.missing.map((m) => ({ kind: m.kind, raw: m.raw })), total: retention.total });
    }
  }

  misses.sort((a, b) => b.missing.length - a.missing.length || a.total - b.total);
  return { scored, emptyReturned, withEntity, byKind, worst: misses.slice(0, WORST), missCount: misses.length };
}

const countKind = (text, kind) => extractMustKeep(text).filter((t) => t.kind === kind).length;

export async function collectPairs(dir) {
  const files = (await readdir(dir)).filter((name) => name.endsWith('.ndjson')).sort();
  const pairs = [];
  let unparseable = 0;
  for (const file of files) {
    const parsed = parseRecordingLines(await readFile(path.join(dir, file), 'utf8'));
    unparseable += parsed.unparseable;
    for (const record of parsed.records) {
      if (record.t === 'summary' && record.ok) {
        pairs.push({ recording: file, at: record.at, mode: record.mode, sent: record.sent, returned: record.returned });
      }
    }
  }
  return { files: files.length, pairs, unparseable };
}

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) throw new Error(`Bad arguments near ${argv[i]}.`);
    flags[argv[i].slice(2)] = argv[i + 1];
  }
  return flags;
}

export async function main(argv = process.argv.slice(2), log = console.log) {
  const flags = parseArgs(argv);
  if (!flags.recordings) throw new Error('Usage: --recordings <dir> [--out <dir>]');
  const { files, pairs, unparseable } = await collectPairs(path.resolve(flags.recordings));
  const result = analyzePairs(pairs);

  log(`${files} recording(s), ${pairs.length} ok summary pair(s), ${result.scored} scored, ${result.emptyReturned} returned nothing (not scored), ${unparseable} unreadable line(s).`);
  log('Must-keep retention by kind (kept / found):');
  for (const kind of KINDS) {
    const { total, kept } = result.byKind[kind];
    log(`  ${kind.padEnd(10)} ${total === 0 ? 'n/a' : `${((kept / total) * 100).toFixed(1)}%`}  (${kept}/${total})`);
  }
  log(`Ungrounded-entity rate: ${result.scored ? ((result.withEntity / result.scored) * 100).toFixed(1) : 'n/a'}% of cards (${result.withEntity}/${result.scored}).`);

  const outDir = path.resolve(flags.out || 'test-reports/compaction-lab/baseline');
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, 'worst-misses.json'), JSON.stringify(result.worst, null, 2));
  const md = result.worst.map((m, i) => `## ${i + 1}. ${m.recording} ${m.at || ''} [${m.mode || 'unknown'}]\n\nMissing: ${m.missing.map((x) => `${x.kind} "${x.raw}"`).join(', ')}\n\nSent: ${m.sent}\n\nReturned: ${m.returned}\n`).join('\n');
  await writeFile(path.join(outDir, 'worst-misses.md'), `# Worst must-keep misses (${result.worst.length} of ${result.missCount})\n\n${md}`);
  log(`Wrote ${result.worst.length} worst pair(s) to ${outDir}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`baseline-from-recordings failed: ${error.message}`);
    process.exitCode = 1;
  });
}

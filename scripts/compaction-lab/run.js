#!/usr/bin/env node
// Compaction lab: runs prompt variants over a corpus of recorded buckets and writes a side-by-side
// report. Real runs send corpus text to the provider and cost money. Start with --dry-run.
//
// Named run.js, not *-test.js or test-*.js, so a bare `node --test` never collects it (#111).
//
// Usage: node scripts/compaction-lab/run.js --corpus /abs/path/corpus.json [--variants live,keep-structured|all|plain]
//   [--models openai:gpt-4o-mini,claude:claude-haiku-4-5-20251001] [--reps 1] [--concurrency 2]
//   [--max-calls 300] [--only-tags dense,fragment] [--out test-reports/compaction-lab] [--env .env] [--dry-run]

import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import dotenv from 'dotenv';

import { computeSummaryPromptHash } from '../../public/services/summary-prompt-minimal.js';
import { loadCorpus } from './lib/corpus.js';
import { callModel, KEY_ENV, makeDryRunCaller, parseModelSpec, estimateCostUsd } from './lib/provider.js';
import { getVariants } from './lib/variants.js';
import { buildRow } from './lib/row.js';
import { renderMarkdown, renderMetricsJson, rowsToNdjson } from './lib/report.js';

const REPO_DIR = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const DEFAULT_CORPUS = '.agent/reviews/2026-12-01/compaction-corpus.json';
const BOOLEAN_FLAGS = new Set(['dry-run', 'help']);

export function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument ${arg}.`);
    const name = arg.slice(2);
    if (BOOLEAN_FLAGS.has(name)) { flags[name] = true; continue; }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`--${name} needs a value.`);
    flags[name] = value;
    i += 1;
  }
  return flags;
}

const list = (value) => String(value).split(',').map((s) => s.trim()).filter(Boolean);
const positiveInt = (value, name, fallback) => {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a whole number of at least 1.`);
  return n;
};

function loadKeys(envPath, env) {
  const fromFile = envPath && existsSync(envPath) ? dotenv.parse(readFileSync(envPath)) : {};
  const keys = {};
  for (const [provider, name] of Object.entries(KEY_ENV)) keys[provider] = env[name] || fromFile[name] || '';
  return keys;
}

function gitHead() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_DIR, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

async function runCell(cell, caller, keys) {
  const { c, variant, spec, rep } = cell;
  const env = { callModel: caller, model: spec, apiKey: keys[spec.provider], now: Date.now };
  let result;
  try {
    result = await variant.run(c, env);
  } catch (error) {
    // A crash in a variant is a failed row, not a skipped one, so it cannot hide as "no card".
    result = { card: '', skipped: false, calls: [{ role: 'variant', messages: [], rawText: '', usage: { inputTokens: null, outputTokens: null }, latencyMs: 0, error: { type: 'variant-crash', message: String(error?.message || error) } }] };
  }
  return buildRow(c, variant.id, spec, rep, result);
}

// Plans by running every cell against the no-network caller, so the count is exactly what a real
// run would send, including variants whose call count depends on the case (seeded topic).
async function plan(cells) {
  const caller = makeDryRunCaller();
  for (const cell of cells) await runCell(cell, caller, {});
  const byKey = {};
  for (const p of caller.payloads) {
    const key = `${p.provider}:${p.model}`;
    byKey[key] ||= { calls: 0, inputTokens: 0, maxOutputTokens: 0 };
    byKey[key].calls += 1;
    byKey[key].inputTokens += p.messages.reduce((s, m) => s + Math.ceil(m.content.length / 4), 0);
    byKey[key].maxOutputTokens += p.maxTokens;
  }
  const totals = Object.values(byKey).reduce((t, v) => ({ calls: t.calls + v.calls, inputTokens: t.inputTokens + v.inputTokens, maxOutputTokens: t.maxOutputTokens + v.maxOutputTokens }), { calls: 0, inputTokens: 0, maxOutputTokens: 0 });
  return { byKey, ...totals };
}

async function pool(items, size, worker) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index]);
    }
  }));
  return results;
}

export async function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log || ((line) => console.log(line));
  const err = deps.err || ((line) => console.error(line));
  const env = deps.env || process.env;
  let flags;
  try {
    flags = parseArgs(argv);
  } catch (error) {
    err(error.message);
    return 2;
  }
  if (flags.help) {
    log('See scripts/compaction-lab/README.md.');
    return 0;
  }

  let setup;
  try {
    const corpusPath = path.resolve(flags.corpus || path.join(REPO_DIR, DEFAULT_CORPUS));
    const { cases: all } = await loadCorpus(corpusPath);
    const onlyTags = flags['only-tags'] ? list(flags['only-tags']) : null;
    const cases = onlyTags ? all.filter((c) => c.tags.some((tag) => onlyTags.includes(tag))) : all;
    if (cases.length === 0) throw new Error('No cases left after --only-tags.');
    const variants = getVariants(flags.variants === 'all' ? 'all' : list(flags.variants || 'live'));
    const models = list(flags.models || 'openai:gpt-4o-mini').map(parseModelSpec);
    const reps = positiveInt(flags.reps, 'reps', 1);
    const concurrency = Math.min(positiveInt(flags.concurrency, 'concurrency', 2), 4);
    const maxCalls = positiveInt(flags['max-calls'], 'max-calls', 300);
    setup = { corpusPath, cases, variants, models, reps, concurrency, maxCalls };
  } catch (error) {
    err(error.message);
    return 2;
  }

  const { corpusPath, cases, variants, models, reps, concurrency, maxCalls } = setup;
  const cells = [];
  for (const c of cases) for (const variant of variants) for (const spec of models) for (let rep = 1; rep <= reps; rep += 1) cells.push({ c, variant, spec, rep });

  const planned = await plan(cells);
  log(`Planned: ${planned.calls} call(s) = ${cases.length} case(s) x ${variants.length} variant(s) x ${models.length} model(s) x ${reps} rep(s), counting extra calls inside multi-call variants.`);
  for (const [key, v] of Object.entries(planned.byKey)) {
    const spec = parseModelSpec(key);
    const cost = estimateCostUsd(spec.model, v.inputTokens, v.maxOutputTokens);
    log(`  ${key}: ${v.calls} call(s), ~${v.inputTokens} input tokens (chars/4 estimate), up to ${v.maxOutputTokens} output tokens (max_tokens ceiling)${cost == null ? '' : `, at most ~$${cost.toFixed(3)} by a rough price table`}`);
  }

  if (flags['dry-run']) {
    log('Dry run: no network calls made, nothing written.');
    return 0;
  }
  if (planned.calls > maxCalls) {
    err(`Refusing to run: ${planned.calls} planned call(s) exceeds --max-calls ${maxCalls}.`);
    return 2;
  }

  const keys = loadKeys(path.resolve(flags.env || '.env'), env);
  for (const spec of models) {
    if (!keys[spec.provider]) log(`Note: ${KEY_ENV[spec.provider]} is not set; ${spec.provider}:${spec.model} cells will be recorded as errors without a call.`);
  }

  const fetchImpl = deps.fetchImpl;
  const caller = (options) => callModel({ ...options, ...(fetchImpl ? { fetchImpl } : {}) });
  let done = 0;
  const rows = await pool(cells, concurrency, async (cell) => {
    const row = await runCell(cell, caller, keys);
    done += 1;
    if (done % 10 === 0 || done === cells.length) log(`  ${done}/${cells.length} cells`);
    return row;
  });

  const date = (deps.now ? deps.now() : new Date()).toISOString();
  const config = {
    date,
    corpusPath,
    caseCount: cases.length,
    variants: variants.map((v) => v.id),
    models: models.map((m) => `${m.provider}:${m.model}`),
    reps,
    concurrency,
    maxCalls,
    plannedCalls: planned.calls,
    head: gitHead(),
    promptHash: computeSummaryPromptHash()
  };
  const run = { config, cases, rows };
  const outDir = path.resolve(flags.out || path.join(REPO_DIR, 'test-reports/compaction-lab'), date.replace(/[:.]/g, '-'));
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, 'report.md'), renderMarkdown(run));
  await writeFile(path.join(outDir, 'metrics.json'), JSON.stringify(renderMetricsJson(run), null, 2));
  await writeFile(path.join(outDir, 'raw.ndjson'), `${rowsToNdjson(rows)}\n`);
  await writeFile(path.join(outDir, 'config.json'), JSON.stringify(config, null, 2));

  const failed = rows.filter((row) => row.failed).length;
  log(`Done: ${rows.length} row(s), ${failed} with an error. Output: ${outDir}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => { process.exitCode = code; }, (error) => {
    console.error(`compaction-lab failed: ${error.message}`);
    process.exitCode = 1;
  });
}

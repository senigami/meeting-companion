import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, parseArgs } from '../../../scripts/compaction-lab/run.js';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/corpus-3-cases.json');
const capture = () => {
  const lines = [];
  return { lines, log: (l) => lines.push(l), err: (l) => lines.push(l) };
};
const neverFetch = () => { throw new Error('network call attempted'); };
const reply = (text) => new Response(JSON.stringify({ choices: [{ message: { content: text } }], usage: { prompt_tokens: 20, completion_tokens: 4 } }), { status: 200, headers: { 'content-type': 'application/json' } });

test('parseArgs reads values and booleans and rejects a dangling flag', () => {
  assert.deepEqual(parseArgs(['--corpus', '/x', '--dry-run']), { corpus: '/x', 'dry-run': true });
  assert.throws(() => parseArgs(['--reps']), /needs a value/);
});

test('--dry-run prints the planned call count and estimates and makes zero network calls', async () => {
  const out = capture();
  const code = await main(['--corpus', FIXTURE, '--variants', 'all', '--models', 'openai:gpt-4o-mini,claude:claude-haiku-4-5-20251001', '--dry-run'], { ...out, env: {}, fetchImpl: neverFetch });
  assert.equal(code, 0);
  // Per model: 5 single-call variants x 3 cases = 15, plus topic-model at 1 + prior turns (2, 0, 1) = 6.
  assert.match(out.lines[0], /^Planned: 42 call\(s\) = 3 case\(s\) x 6 variant\(s\) x 2 model\(s\) x 1 rep\(s\)/);
  assert.match(out.lines.join('\n'), /openai:gpt-4o-mini: 21 call\(s\), ~\d+ input tokens \(chars\/4 estimate\)/);
  assert.match(out.lines.at(-1), /Dry run: no network calls made/);
});

test('a real run refuses to exceed --max-calls before any call', async () => {
  const out = capture();
  const code = await main(['--corpus', FIXTURE, '--variants', 'live', '--max-calls', '2'], { ...out, env: { OPENAI_API_KEY: 'sk-test-key-12345' }, fetchImpl: neverFetch });
  assert.equal(code, 2);
  assert.match(out.lines.join('\n'), /Planned: 3 call\(s\)/);
  assert.match(out.lines.join('\n'), /exceeds --max-calls 2/);
});

test('a real run with a fake fetch writes the four output files and never the key', async () => {
  const outDir = await mkdtemp(path.join(tmpdir(), 'lab-out-'));
  const out = capture();
  const key = 'sk-test-key-9876543210';
  const code = await main(['--corpus', FIXTURE, '--variants', 'live,keep-structured', '--out', outDir, '--env', '/nonexistent/.env'], {
    ...out, env: { OPENAI_API_KEY: key }, fetchImpl: async () => reply('Closing hymn 301.'), now: () => new Date('2026-12-01T10:00:00Z')
  });
  assert.equal(code, 0);
  const [runDir] = await readdir(outDir);
  assert.deepEqual((await readdir(path.join(outDir, runDir))).sort(), ['config.json', 'metrics.json', 'raw.ndjson', 'report.md']);
  for (const file of ['config.json', 'metrics.json', 'raw.ndjson', 'report.md']) {
    const text = await readFile(path.join(outDir, runDir, file), 'utf8');
    assert.equal(text.includes(key), false, file);
  }
  const metrics = JSON.parse(await readFile(path.join(outDir, runDir, 'metrics.json'), 'utf8'));
  assert.equal(metrics.rows.length, 6);
  assert.equal(metrics.rows.find((r) => r.variantId === 'keep-structured').notes.parseFailed, true);
  assert.equal(out.lines.join('\n').includes(key), false);
});

test('a claude cell without ANTHROPIC_API_KEY is recorded as an error and the run completes', async () => {
  const outDir = await mkdtemp(path.join(tmpdir(), 'lab-out-'));
  const out = capture();
  const code = await main(['--corpus', FIXTURE, '--variants', 'live', '--models', 'openai:gpt-4o-mini,claude:claude-haiku-4-5-20251001', '--out', outDir, '--env', '/nonexistent/.env'], {
    ...out, env: { OPENAI_API_KEY: 'sk-test-key-12345' }, fetchImpl: async () => reply('A card.')
  });
  assert.equal(code, 0);
  const [runDir] = await readdir(outDir);
  const metrics = JSON.parse(await readFile(path.join(outDir, runDir, 'metrics.json'), 'utf8'));
  const claudeRows = metrics.rows.filter((r) => r.provider === 'claude');
  assert.equal(claudeRows.length, 3);
  assert.equal(claudeRows.every((r) => r.failed && r.calls[0].error.type === 'auth'), true);
  assert.equal(metrics.rows.filter((r) => r.provider === 'openai').every((r) => !r.failed && r.card === 'A card.'), true);
  assert.match(out.lines.join('\n'), /ANTHROPIC_API_KEY is not set/);
});

test('an unknown variant or a bad model spec exits 2 without running', async () => {
  const out = capture();
  assert.equal(await main(['--corpus', FIXTURE, '--variants', 'nope', '--dry-run'], { ...out, env: {} }), 2);
  assert.equal(await main(['--corpus', FIXTURE, '--models', 'bogus', '--dry-run'], { ...out, env: {} }), 2);
});

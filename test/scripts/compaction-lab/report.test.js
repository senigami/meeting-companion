import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, renderMetricsJson, rowsToNdjson } from '../../../scripts/compaction-lab/lib/report.js';

const call = (over = {}) => ({ role: 'summarize', messages: [{ role: 'user', content: 'in' }], rawText: 'out', usage: { inputTokens: 1, outputTokens: 1 }, latencyMs: 10, error: null, ...over });
const row = (over = {}) => ({
  caseId: 'c1', variantId: 'live', provider: 'openai', model: 'gpt-4o-mini', rep: 1, card: 'Hymn 214.', skipped: false, failed: false,
  calls: [call()], notes: undefined,
  metrics: { words: 2, ratio: 0.2, mustKeep: { total: 2, kept: 1, rate: 0.5, missing: [{ kind: 'time', raw: '3 p.m.', norm: '3:00' }] }, ungroundedWordsRate: 0, ungroundedEntities: ['Sarah'], latencyMsTotal: 10, inputTokens: 1, outputTokens: 1, costUsd: 0.0001 },
  ...over
});
const run = (rows) => ({
  config: { date: '2026-12-01T00:00:00.000Z', corpusPath: '/c.json', variants: ['live', 'glossary'], models: ['openai:gpt-4o-mini'], reps: 1, head: 'abc', promptHash: 'deadbeef' },
  cases: [{ id: 'c1', mode: 'speaker', input: 'Hymn 214 at 3 p.m. | pipe', priorCards: ['prev'], actualOutput: 'was this', why: 'because', tags: [] }],
  rows
});

test('renderMarkdown carries the header, summary, per-case table with bold misses and a Judge column', () => {
  const md = renderMarkdown(run([row(), row({ variantId: 'glossary', card: 'Something else entirely.' })]));
  assert.match(md, /Prompt hash: deadbeef/);
  assert.match(md, /\| live \| openai:gpt-4o-mini \| 1 \|/);
  assert.match(md, /<details><summary>Input<\/summary>/);
  assert.match(md, /What the app produced at the time: "was this"/);
  assert.match(md, /\*\*3 p\.m\.\*\*/);
  assert.match(md, /\*Sarah\*/);
  assert.match(md, /\| Judge \|/);
  assert.match(md, /## Biggest disagreements\n\n- c1/);
  assert.match(md, /## Baseline cases missing a must-keep token\n\n- c1: 3 p\.m\./);
  assert.match(md, /## What this cannot tell you/);
});

test('the failure ledger lists errors and redacts sk- tokens', () => {
  const failing = row({ failed: true, card: '', calls: [call({ error: { type: 'auth', message: 'bad key sk-abcdefghijklmnop' } })] });
  const md = renderMarkdown(run([failing]));
  assert.match(md, /auth: bad key \[redacted\]/);
  assert.equal(md.includes('sk-abcdefghijklmnop'), false);
});

test('rowsToNdjson writes one line per call and metrics json holds config, aggregate and rows', () => {
  const rows = [row(), row({ calls: [call({ role: 'seed-0' }), call()] })];
  const lines = rowsToNdjson(rows).split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 3);
  assert.equal(lines[1].role, 'seed-0');
  const metrics = renderMetricsJson(run(rows));
  assert.deepEqual(Object.keys(metrics), ['config', 'aggregate', 'aggregateByLength', 'rows']);
  assert.equal(metrics.rows.length, 2);
});

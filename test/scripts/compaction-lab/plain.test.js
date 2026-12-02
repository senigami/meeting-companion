import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeCase } from '../../../scripts/compaction-lab/lib/corpus.js';
import { getVariants } from '../../../scripts/compaction-lab/lib/variants.js';
import { plainSystemPrompt } from '../../../scripts/compaction-lab/lib/plain-prompt.js';
import { aggregate, aggregateByLength, homophoneCarried, homophoneRepaired } from '../../../scripts/compaction-lab/lib/metrics.js';
import { renderMarkdown, renderMetricsJson } from '../../../scripts/compaction-lab/lib/report.js';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/corpus-3-cases.json');
const [long, announce, prayer] = JSON.parse(await readFile(FIXTURE, 'utf8')).map((raw) => normalizeCase(raw));
const PLAIN_IDS = ['plain-20', 'plain-target', 'plain-20-2step', 'plain-20-2call', 'plain-20-context', 'plain-20-keep'];

function envWith(replies) {
  const sent = [];
  const queue = [...replies];
  return {
    sent,
    model: { provider: 'openai', model: 'gpt-4o-mini' },
    apiKey: 'k',
    now: Date.now,
    callModel: async (options) => {
      sent.push(options);
      const next = queue.length > 1 ? queue.shift() : queue[0];
      return { text: next, usage: { inputTokens: 1, outputTokens: 1 }, latencyMs: 1, error: null };
    }
  };
}

const variant = (id) => getVariants([id])[0];
const system = (options) => options.messages[0].content;
const READER_RULES = /third person|inspirational|reading level/i;

test('the plain shorthand expands to the six new ids and all stays the original six', () => {
  assert.deepEqual(getVariants('plain').map((v) => v.id), PLAIN_IDS);
  assert.deepEqual(getVariants(['live', 'plain']).map((v) => v.id), ['live', ...PLAIN_IDS]);
  assert.deepEqual(getVariants(['plain', 'plain-20']).map((v) => v.id), PLAIN_IDS);
  assert.equal(getVariants('all').some((v) => v.id.startsWith('plain')), false);
});

test('the plain prompt carries the meeting context and the target, and none of the reader rules', () => {
  const prompt = plainSystemPrompt(20);
  assert.match(prompt, /Compress the text to about 20 words\./);
  assert.match(prompt, /stake, not steak/);
  assert.doesNotMatch(prompt, READER_RULES);
});

test('plain-20 sends the plain prompt, the bucket text alone, and no history', async () => {
  const env = envWith(['Short card.']);
  const result = await variant('plain-20').run(long, env);
  assert.equal(env.sent.length, 1);
  assert.equal(system(env.sent[0]), plainSystemPrompt(20));
  assert.deepEqual(env.sent[0].messages[1], { role: 'user', content: long.input.trim() });
  assert.doesNotMatch(system(env.sent[0]), READER_RULES);
  assert.doesNotMatch(system(env.sent[0]), /Said: "/);
  assert.equal(result.card, 'Short card.');
});

test('plain-target uses the case maxWords as N', async () => {
  const env = envWith(['x']);
  await variant('plain-target').run(announce, env);
  assert.match(system(env.sent[0]), new RegExp(`about ${announce.maxWords} words`));
});

test('plain-20-2step adds the two-step instruction only over 30 words', async () => {
  const longEnv = envWith(['x']);
  await variant('plain-20-2step').run(long, longEnv);
  assert.match(system(longEnv.sent[0]), /first condense to about 40 words keeping names, numbers and what any scripture says, then condense that to about 20 words\.$/);
  const shortEnv = envWith(['x']);
  await variant('plain-20-2step').run(announce, shortEnv);
  assert.equal(system(shortEnv.sent[0]), plainSystemPrompt(20));
});

test('plain-20-2call makes two calls over 30 words and feeds call 1 output to call 2', async () => {
  const env = envWith(['The middle version of the talk.', 'Final card.']);
  const result = await variant('plain-20-2call').run(long, env);
  assert.equal(env.sent.length, 2);
  assert.match(system(env.sent[0]), /about \d+ words/);
  const words = long.input.trim().split(/\s+/).length;
  assert.match(system(env.sent[0]), new RegExp(`about ${Math.min(60, Math.max(40, Math.round(words / 2)))} words`));
  assert.equal(env.sent[1].messages[1].content, 'The middle version of the talk.');
  assert.match(system(env.sent[1]), /about 20 words/);
  assert.equal(result.card, 'Final card.');
  assert.equal(result.calls.length, 2);
  assert.equal(result.notes.intermediate, 'The middle version of the talk.');
});

test('plain-20-2call makes one call at or under 30 words', async () => {
  const env = envWith(['Card.']);
  const result = await variant('plain-20-2call').run(announce, env);
  assert.equal(env.sent.length, 1);
  assert.equal(system(env.sent[0]), plainSystemPrompt(20));
  assert.equal(result.card, 'Card.');
});

test('plain-20-2call stops after an empty first pass', async () => {
  const env = envWith(['']);
  const result = await variant('plain-20-2call').run(long, env);
  assert.equal(env.sent.length, 1);
  assert.equal(result.card, '');
});

test('plain-20-context adds the prior turns in the for-context-only framing', async () => {
  const env = envWith(['x']);
  await variant('plain-20-context').run(prayer, env);
  const sys = system(env.sent[0]);
  assert.ok(sys.startsWith(plainSystemPrompt(20)));
  assert.match(sys, /for context only/);
  assert.match(sys, /Never add a name, title, fact, or detail/);
  assert.match(sys, /Said: "we are thankful for this day"/);
  assert.doesNotMatch(sys, READER_RULES);
  assert.equal(env.sent[0].messages[1].content, prayer.input.trim());
});

test('plain-20-keep uses the plain prompt with the JSON contract and the structured fallback', async () => {
  const env = envWith([JSON.stringify({ keep: ['hymn 301'], card: 'Closing hymn 301.', skip: false, skip_reason: null, confidence: 0.9 })]);
  const result = await variant('plain-20-keep').run(announce, env);
  assert.ok(system(env.sent[0]).startsWith(plainSystemPrompt(20)));
  assert.match(system(env.sent[0]), /Return ONLY one JSON object/);
  assert.doesNotMatch(system(env.sent[0]), READER_RULES);
  assert.equal(result.card, 'Closing hymn 301.');
  assert.equal(result.notes.parseFailed, false);
  assert.equal(result.notes.shortenCap, 'none');

  const bad = await variant('plain-20-keep').run(announce, envWith(['not json at all']));
  assert.equal(bad.card, 'not json at all');
  assert.equal(bad.notes.parseFailed, true);
});

test('the 140-character cap is not applied at N = 20 and is at N under 20', async () => {
  const reply = `${'word '.repeat(40).trim()}.`;
  assert.ok(reply.length > 140);
  const open = await variant('plain-20').run(announce, envWith([reply]));
  assert.equal(open.card, reply);
  assert.equal(open.notes.shortenCap, 'none');
  assert.equal(open.notes.wasShortened, false);
  const capped = await variant('plain-target').run({ ...announce, maxWords: 11 }, envWith([reply]));
  assert.ok(capped.card.length <= 140);
  assert.equal(capped.notes.shortenCap, 140);
});

test('homophone metrics match whole words and list carried and repaired terms', () => {
  assert.deepEqual(homophoneCarried('the steak house and Mr. Smith', 'steak house, Mr. Smith'), ['steak', 'Mr.']);
  assert.deepEqual(homophoneRepaired('the steak house and Mr. Smith', 'Stake conference, Mr. Smith'), ['steak']);
  assert.deepEqual(homophoneRepaired('profits and Lehigh', ''), []);
  assert.deepEqual(homophoneRepaired('profits and Lehigh', 'Lehi gains.'), ['profits', 'Lehigh']);
  assert.deepEqual(homophoneCarried('steaks and mr. smith', 'steaks and mr. smith'), []);
  assert.deepEqual(homophoneCarried('PROFIT', 'profit'), ['profit']);
});

const metric = (over = {}) => ({ words: 5, inputWords: 20, mustKeep: { total: 2, kept: 1, rate: 0.5, missing: [] }, ungroundedWordsRate: 0, ungroundedEntities: [], latencyMsTotal: 1, inputTokens: 1, outputTokens: 1, costUsd: null, homophoneCarried: [], homophoneRepaired: [], ...over });
const synth = (caseId, inputWords, over = {}, metricOver = {}) => ({
  caseId, variantId: 'plain-20', provider: 'openai', model: 'm', rep: 1, card: 'a card', skipped: false, failed: false, calls: [], notes: undefined,
  metrics: metric({ inputWords, ...metricOver }), ...over
});

test('aggregate sums homophone counts per variant and model', () => {
  const agg = aggregate([
    synth('a', 10, {}, { homophoneCarried: ['steak', 'Mr.'], homophoneRepaired: ['profit'] }),
    synth('b', 10, {}, { homophoneCarried: ['Lehigh'] })
  ]);
  const only = Object.values(agg)[0];
  assert.equal(only.homophoneCarried, 3);
  assert.equal(only.homophoneRepaired, 1);
});

test('aggregateByLength splits rows into under 30, 30 to 60 and over 60', () => {
  const rows = [
    synth('s1', 10, {}, { words: 4 }),
    synth('s2', 29, { card: '' }, { words: 0 }),
    synth('m1', 30, {}, { words: 10, ungroundedEntities: ['Sarah'] }),
    synth('m2', 60, {}, { words: 20 }),
    synth('l1', 61, {}, { words: 8 })
  ];
  const [entry] = Object.values(aggregateByLength(rows));
  assert.equal(entry.variantId, 'plain-20');
  assert.equal(entry.bands.under30.cases, 2);
  assert.equal(entry.bands.under30.emptyRate, 0.5);
  assert.equal(entry.bands.under30.medianCardWords, 4);
  assert.equal(entry.bands.from30to60.cases, 2);
  assert.equal(entry.bands.from30to60.ungroundedEntityRate, 0.5);
  assert.equal(entry.bands.from30to60.medianCardWords, 15);
  assert.equal(entry.bands.from30to60.mustKeepMicro, 0.5);
  assert.equal(entry.bands.over60.cases, 1);
  assert.equal(entry.bands.over60.medianCardWords, 8);
});

test('a band with no rows reports zero cases and n/a rates', () => {
  const [entry] = Object.values(aggregateByLength([synth('s1', 10)]));
  assert.equal(entry.bands.over60.cases, 0);
  assert.equal(entry.bands.over60.mustKeepMicro, null);
});

test('report.md has the by-length table and the homophone columns, and metrics.json carries aggregateByLength', () => {
  const run = {
    config: { date: '2026-12-01T00:00:00.000Z', corpusPath: '/c.json', variants: ['plain-20'], models: ['openai:m'], reps: 1, head: 'abc', promptHash: 'x' },
    cases: [],
    rows: [synth('s1', 10, {}, { homophoneCarried: ['steak'] }), synth('l1', 80)]
  };
  const md = renderMarkdown(run);
  assert.match(md, /Homophones carried \| Homophones repaired/);
  assert.match(md, /## By input length\n\n\| Variant \| Model \| Under 30 words: Cases \|/);
  assert.match(md, /\| plain-20 \| openai:m \| 1 \| 50\.0% \| 0\.0% \| 0\.0% \| 5\.0 \| 0 \|/);
  const json = renderMetricsJson(run);
  assert.equal(json.aggregateByLength['plain-20 | openai:m'].bands.over60.cases, 1);
});

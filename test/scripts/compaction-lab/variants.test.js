import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeCase } from '../../../scripts/compaction-lab/lib/corpus.js';
import { getVariants } from '../../../scripts/compaction-lab/lib/variants.js';
import { liveMessages } from '../../../scripts/compaction-lab/lib/live-pipeline.js';
import { parseStructured, verifyKeep } from '../../../scripts/compaction-lab/lib/structured.js';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/corpus-3-cases.json');
const cases = JSON.parse(await readFile(FIXTURE, 'utf8')).map((raw) => normalizeCase(raw));
const [long, announce] = cases;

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

const json = (obj) => JSON.stringify(obj);

test('getVariants returns the six shipped ids in order and rejects unknown ids', () => {
  assert.deepEqual(getVariants('all').map((v) => v.id), ['live', 'live-2stage', 'keep-structured', 'struct-topic-operator', 'struct-topic-model', 'glossary']);
  assert.throws(() => getVariants(['nope']), /Unknown variant "nope"/);
});

test('parseStructured tolerates a code fence and rejects non-objects', () => {
  assert.deepEqual(parseStructured('```json\n{"card":"x"}\n```'), { card: 'x' });
  assert.equal(parseStructured('not json'), null);
  assert.equal(parseStructured('[1]'), null);
});

test('verifyKeep checks substring in input and card after number-word normalisation', () => {
  const r = verifyKeep(['hymn 301', 'Ellsworth', 'Zebra'], 'Closing hymn three hundred one, Sister Ellsworth', 'Hymn 301. Ellsworth benediction');
  assert.deepEqual(r.notInInput, ['Zebra']);
  assert.deepEqual(r.notInCard, ['Zebra']);
  assert.deepEqual(verifyKeep(['fourteen'], 'chapter fourteen', 'Chapter 14').notInCard, []);
});

test('keep-structured returns the card, records the keep check, and keeps the live system rules', async () => {
  const env = envWith([json({ keep: ['301', 'Ellsworth', 'Marge'], card: 'Closing hymn 301.', skip: false, skip_reason: null, confidence: 0.8 })]);
  const result = await getVariants(['keep-structured'])[0].run(announce, env);
  assert.equal(result.card, 'Closing hymn 301.');
  assert.deepEqual(result.notes.keepNotInInput, ['Marge']);
  assert.deepEqual(result.notes.keepNotInCard, ['Ellsworth', 'Marge']);
  assert.equal(result.notes.confidence, 0.8);
  assert.equal(result.notes.parseFailed, false);
  const system = env.sent[0].messages[0].content;
  assert.equal(system.startsWith(liveMessages(announce)[0].content), true);
  assert.equal(system.includes('Return ONLY one JSON object'), true);
});

test('keep-structured falls back to the raw text as the card on a parse failure and records it', async () => {
  const env = envWith(['Closing hymn 301 and a benediction.']);
  const result = await getVariants(['keep-structured'])[0].run(announce, env);
  assert.equal(result.card, 'Closing hymn 301 and a benediction.');
  assert.equal(result.notes.parseFailed, true);
});

test('keep-structured honours skip and records the reason', async () => {
  const env = envWith([json({ keep: [], card: '', skip: true, skip_reason: 'not English', confidence: 0.9 })]);
  const result = await getVariants(['keep-structured'])[0].run(long, env);
  assert.equal(result.skipped, true);
  assert.equal(result.skipReason, 'not English');
  assert.equal(result.card, '');
});

test('struct-topic-operator adds speaker and topic only when present', async () => {
  const reply = json({ keep: [], card: 'A card.', skip: false, skip_reason: null, confidence: 0.5 });
  const withTopic = envWith([reply]);
  await getVariants(['struct-topic-operator'])[0].run({ ...announce, topic: 'Ward conference' }, withTopic);
  const system = withTopic.sent[0].messages[0].content;
  assert.equal(system.includes('The speaker is Bishop Hale.'), true);
  assert.equal(system.includes('typed by the operator: Ward conference'), true);

  const bare = envWith([reply]);
  const result = await getVariants(['struct-topic-operator'])[0].run({ ...announce, speaker: undefined }, bare);
  assert.equal(bare.sent[0].messages[0].content.includes('The speaker is'), false);
  assert.equal(result.notes.hadOperatorContext, false);
});

test('struct-topic-model seeds from prior turns in order and carries the topic forward', async () => {
  const replies = ['Service', 'Serving others', 'The Lord cares'].map((topic, i) => json({ keep: [], card: `card ${i}`, skip: false, skip_reason: null, confidence: 0.5, topic }));
  const env = envWith(replies);
  const result = await getVariants(['struct-topic-model'])[0].run(long, env);
  assert.equal(long.priorTurns.length, 2);
  assert.equal(env.sent.length, 3);
  assert.equal(result.calls.length, 3);
  assert.equal(env.sent[0].messages.at(-1).content, long.priorTurns[0].spoken);
  assert.equal(env.sent[1].messages.at(-1).content, long.priorTurns[1].spoken);
  assert.equal(env.sent[2].messages.at(-1).content, long.input);
  assert.equal(env.sent[0].messages[0].content.includes('Current topic, kept by you across turns: none yet'), true);
  assert.equal(env.sent[1].messages[0].content.includes('kept by you across turns: Service'), true);
  assert.equal(env.sent[2].messages[0].content.includes('kept by you across turns: Serving others'), true);
  assert.equal(result.card, 'card 2');
  assert.deepEqual(result.notes.topicTrail, ['Service', 'Serving others']);
  assert.equal(result.notes.topicOut, 'The Lord cares');
});

test('glossary appends the block, with case names, and leaves the user turn alone', async () => {
  const env = envWith(['Hymn 301.']);
  const c = { ...announce, glossary: ['Ellsworth'] };
  await getVariants(['glossary'])[0].run(c, env);
  const [system, user] = env.sent[0].messages;
  assert.equal(system.content.startsWith(liveMessages(c)[0].content), true);
  assert.equal(system.content.includes('close sound-alike'), true);
  assert.equal(system.content.includes('Nephi'), true);
  assert.equal(system.content.includes('Names in this meeting: Ellsworth.'), true);
  assert.equal(user.content, liveMessages(c)[1].content);
});

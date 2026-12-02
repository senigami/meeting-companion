import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMinimalSummarizeMessages } from '../../../public/services/summary-prompt-minimal.js';
import { replyTokenBudget } from '../../../server/summarization.js';
import { normalizeCase } from '../../../scripts/compaction-lab/lib/corpus.js';
import { liveMessages, liveMaxTokens, postProcessLikeServer } from '../../../scripts/compaction-lab/lib/live-pipeline.js';
import live from '../../../scripts/compaction-lab/variants/live.js';
import live2stage from '../../../scripts/compaction-lab/variants/live-2stage.js';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/corpus-3-cases.json');
const cases = JSON.parse(await readFile(FIXTURE, 'utf8')).map((raw) => normalizeCase(raw));

test('liveMessages is byte-identical to the production builder for the same arguments', () => {
  for (const c of cases) {
    const expected = buildMinimalSummarizeMessages({
      recentTranscript: c.input,
      mode: c.mode,
      maxWords: c.maxWords,
      level: c.mode === 'information' ? 'condense' : c.level,
      language: 'en',
      history: c.priorTurns.slice(-4)
    });
    assert.equal(JSON.stringify(liveMessages(c)), JSON.stringify(expected), c.id);
  }
});

test('liveMessages applies the language clamp and the four-turn history cap', () => {
  const c = { ...cases[0], language: 'fr', priorTurns: Array.from({ length: 6 }, (_, i) => ({ spoken: `s${i}`, shown: `t${i}` })) };
  const system = liveMessages(c)[0].content;
  assert.equal(system.includes('Said: "s1"'), false);
  assert.equal(system.includes('Said: "s2"'), true);
  assert.equal(system.includes('You must respond only in English. Under no circumstances'), false);
});

test('liveMaxTokens matches the server reply budget', () => {
  assert.equal(liveMaxTokens(cases[2]), replyTokenBudget({ level: 'brief', maxWords: 11 }));
  assert.equal(liveMaxTokens(cases[0]), replyTokenBudget({ level: 'condense', maxWords: 14 }));
});

test('dropTwoStage removes the long-input clause only and changes nothing else', () => {
  const [long, short] = [cases[0], cases[2]];
  const production = liveMessages(long);
  const dropped = liveMessages(long, { dropTwoStage: true });
  assert.equal(production[0].content.includes('two internal steps'), true);
  assert.equal(dropped[0].content.includes('two internal steps'), false);
  assert.equal(production[0].content.replace(/\n\nWork in two internal steps[\s\S]*?Return only that final result\./, ''), dropped[0].content);
  assert.deepEqual(dropped.slice(1), production.slice(1));
  assert.equal(JSON.stringify(liveMessages(short, { dropTwoStage: true })), JSON.stringify(liveMessages(short)));
});

test('postProcessLikeServer joins accepted lines and caps at 140 characters', () => {
  assert.equal(postProcessLikeServer('- First thought.\n- Second thought.').line, 'First thought. Second thought.');
  const long = Array.from({ length: 40 }, () => 'word').join(' ');
  assert.equal(postProcessLikeServer(long).line.length <= 140, true);
  assert.equal(postProcessLikeServer('').line, '');
});

test('live and live-2stage send the expected messages through a fake callModel', async () => {
  const sent = [];
  const env = {
    model: { provider: 'openai', model: 'gpt-4o-mini' },
    apiKey: 'k',
    now: Date.now,
    callModel: async (options) => {
      sent.push(options);
      return { text: 'The Lord cares about everyone.', usage: { inputTokens: 1, outputTokens: 1 }, latencyMs: 5, error: null };
    }
  };
  const a = await live.run(cases[0], env);
  const b = await live2stage.run(cases[0], env);
  assert.equal(a.card, 'The Lord cares about everyone.');
  assert.equal(JSON.stringify(sent[0].messages), JSON.stringify(liveMessages(cases[0])));
  assert.equal(JSON.stringify(sent[1].messages), JSON.stringify(liveMessages(cases[0], { dropTwoStage: true })));
  assert.equal(sent[0].maxTokens, liveMaxTokens(cases[0]));
  assert.equal(b.calls.length, 1);
});

test('a failed call yields an empty card and the error on the call record', async () => {
  const env = { model: { provider: 'claude', model: 'm' }, apiKey: '', now: Date.now, callModel: async () => ({ text: '', usage: {}, latencyMs: 0, error: { type: 'auth', message: 'no key' } }) };
  const result = await live.run(cases[0], env);
  assert.equal(result.card, '');
  assert.equal(result.calls[0].error.type, 'auth');
});

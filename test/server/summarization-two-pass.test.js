import test from 'node:test';
import assert from 'node:assert/strict';

import { summarizeWithSource } from '../../server/summarization.js';

const words = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

// A recording OpenAI endpoint: every request body is kept, and the handler picks the reply by call number.
function recordingOpenAI(reply) {
  const bodies = [];
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    bodies.push(body);
    const outcome = reply(bodies.length, body);
    if (outcome instanceof Error) throw outcome;
    if (outcome?.status) return new Response(JSON.stringify(outcome.body || {}), { status: outcome.status });
    return new Response(JSON.stringify({ choices: [{ message: { content: outcome } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { bodies, fetchImpl };
}

const systemOf = (body) => body.messages[0].content;
const userOf = (body) => body.messages.at(-1).content;

test('input of 60 words or fewer makes one call', async () => {
  const { bodies, fetchImpl } = recordingOpenAI(() => 'A short card.');
  const result = await summarizeWithSource({ source: 'openai', recentTranscript: words(60), openaiApiKey: 'k', fetchImpl });
  assert.equal(bodies.length, 1);
  assert.equal(result.line, 'A short card.');
});

test('input over 60 words makes two calls, and the second carries the fact list from the first', async () => {
  const { bodies, fetchImpl } = recordingOpenAI((n) => (n === 1 ? '- Alma 34:9\n- Sister Reyes\n- Hymn 169' : 'Sister Reyes shared Alma 34:9.'));
  const result = await summarizeWithSource({ source: 'openai', recentTranscript: words(61), openaiApiKey: 'k', fetchImpl });
  assert.equal(bodies.length, 2);
  assert.match(systemOf(bodies[0]), /List the facts in the text that must not be lost/);
  assert.equal(userOf(bodies[0]), words(61));
  assert.match(systemOf(bodies[1]), /Facts from the text that must survive, copied as said:\nAlma 34:9\nSister Reyes\nHymn 169/);
  assert.equal(userOf(bodies[1]), words(61));
  assert.equal(result.line, 'Sister Reyes shared Alma 34:9.');
});

test('the same two calls happen in the simple style, with the simple prompt on the second', async () => {
  const { bodies, fetchImpl } = recordingOpenAI((n) => (n === 1 ? 'Alma 34:9' : 'A card.'));
  await summarizeWithSource({ source: 'openai', recentTranscript: words(80), summaryStyle: 'simple', maxWords: 12, openaiApiKey: 'k', fetchImpl });
  assert.equal(bodies.length, 2);
  assert.match(systemOf(bodies[1]), /Compress the text to about 12 words/);
  assert.match(systemOf(bodies[1]), /Facts from the text that must survive/);
  assert.doesNotMatch(systemOf(bodies[1]), /third person/i);
});

test('a failed first call falls back to one ordinary call, never an empty card', async () => {
  for (const failure of [new Error('network down'), { status: 500, body: { error: { message: 'boom' } } }]) {
    const { bodies, fetchImpl } = recordingOpenAI((n) => (n === 1 ? failure : 'The card survived.'));
    const result = await summarizeWithSource({ source: 'openai', recentTranscript: words(90), openaiApiKey: 'k', fetchImpl });
    assert.equal(bodies.length, 2);
    assert.equal(result.line, 'The card survived.');
    assert.doesNotMatch(systemOf(bodies[1]), /Facts from the text that must survive/);
    // The ordinary call carries the long-input clause instead.
    assert.match(systemOf(bodies[1]), /two internal steps/i);
  }
});

test('a first call that finds no facts leaves the second call without a facts block', async () => {
  const { bodies, fetchImpl } = recordingOpenAI((n) => (n === 1 ? 'NONE' : 'A card.'));
  const result = await summarizeWithSource({ source: 'openai', recentTranscript: words(70), openaiApiKey: 'k', fetchImpl });
  assert.equal(bodies.length, 2);
  assert.equal(result.line, 'A card.');
  assert.doesNotMatch(systemOf(bodies[1]), /Facts from the text/);
});

test('a failing second call still surfaces as an error, so the bucket is kept', async () => {
  const { fetchImpl } = recordingOpenAI((n) => (n === 1 ? 'Alma 34:9' : { status: 500, body: { error: { message: 'boom' } } }));
  await assert.rejects(summarizeWithSource({ source: 'openai', recentTranscript: words(70), openaiApiKey: 'k', fetchImpl }));
});

test('claude makes the same two calls for long input and falls back when the first fails', async () => {
  const bodies = [];
  const fetchImpl = async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    if (bodies.length === 1) throw new Error('network down');
    return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'Claude card.' }] }) };
  };
  const result = await summarizeWithSource({ source: 'claude', recentTranscript: words(75), anthropicApiKey: 'k', fetchImpl });
  assert.equal(bodies.length, 2);
  assert.equal(result.line, 'Claude card.');

  const calls = [];
  const okFetch = async (_url, options) => {
    calls.push(JSON.parse(options.body));
    const text = calls.length === 1 ? 'Alma 34:9' : 'Claude card.';
    return { ok: true, json: async () => ({ content: [{ type: 'text', text }] }) };
  };
  await summarizeWithSource({ source: 'claude', recentTranscript: words(75), anthropicApiKey: 'k', fetchImpl: okFetch });
  assert.equal(calls.length, 2);
  assert.match(calls[1].system, /Facts from the text that must survive, copied as said:\nAlma 34:9/);
});

test('the style is untrusted input: anything but simple is the standard prompt', async () => {
  for (const [style, expectThird] of [['simple', false], ['standard', true], ['bogus', true], [undefined, true], [{ a: 1 }, true]]) {
    const { bodies, fetchImpl } = recordingOpenAI(() => 'A card.');
    await summarizeWithSource({ source: 'openai', recentTranscript: 'Short talk.', summaryStyle: style, openaiApiKey: 'k', fetchImpl });
    assert.equal(/third person/i.test(systemOf(bodies[0])), expectThird, String(style));
  }
});

test('the word limit in the simple prompt is the one the caller sent', async () => {
  const { bodies, fetchImpl } = recordingOpenAI(() => 'A card.');
  await summarizeWithSource({ source: 'openai', recentTranscript: 'Short talk.', summaryStyle: 'simple', maxWords: 7, openaiApiKey: 'k', fetchImpl });
  assert.match(systemOf(bodies[0]), /about 7 words/);
});

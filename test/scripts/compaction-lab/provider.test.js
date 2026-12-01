import test from 'node:test';
import assert from 'node:assert/strict';
import { callModel, makeDryRunCaller, parseModelSpec, redactSecrets, estimateCostUsd } from '../../../scripts/compaction-lab/lib/provider.js';

const messages = [{ role: 'system', content: 'rules' }, { role: 'user', content: 'hello' }];
const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('parseModelSpec accepts both providers and rejects junk', () => {
  assert.deepEqual(parseModelSpec('openai:gpt-4o-mini'), { provider: 'openai', model: 'gpt-4o-mini' });
  assert.deepEqual(parseModelSpec('claude:claude-haiku-4-5-20251001'), { provider: 'claude', model: 'claude-haiku-4-5-20251001' });
  assert.throws(() => parseModelSpec('gpt-4o-mini'), /Bad model spec/);
  assert.throws(() => parseModelSpec('gemini:x'), /Bad model spec/);
});

test('callModel reads OpenAI usage off the response and times the call', async () => {
  const result = await callModel({
    provider: 'openai', model: 'gpt-4o-mini', apiKey: 'sk-test-key-12345', messages, maxTokens: 50,
    fetchImpl: async () => jsonResponse({ choices: [{ message: { content: 'hi' } }], usage: { prompt_tokens: 12, completion_tokens: 3 } })
  });
  assert.equal(result.text, 'hi');
  assert.deepEqual(result.usage, { inputTokens: 12, outputTokens: 3 });
  assert.equal(result.error, null);
  assert.equal(typeof result.latencyMs, 'number');
});

test('callModel reads Claude usage and splits the system message through the real adapter', async () => {
  let body;
  const result = await callModel({
    provider: 'claude', model: 'm', apiKey: 'ant-test-key-12345', messages, maxTokens: 50,
    fetchImpl: async (url, init) => {
      body = JSON.parse(init.body);
      return jsonResponse({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 7, output_tokens: 2 } });
    }
  });
  assert.equal(body.system, 'rules');
  assert.deepEqual(result.usage, { inputTokens: 7, outputTokens: 2 });
  assert.equal(result.text, 'ok');
});

test('a missing key fails the cell cleanly without touching the network', async () => {
  let calls = 0;
  const result = await callModel({ provider: 'claude', model: 'm', apiKey: '', messages, maxTokens: 5, fetchImpl: async () => { calls += 1; } });
  assert.equal(calls, 0);
  assert.equal(result.error.type, 'auth');
  assert.match(result.error.message, /ANTHROPIC_API_KEY/);
});

test('a provider error is returned as a recorded error and never carries the key', async () => {
  const key = 'sk-abcdefghijkl1234';
  const call = (message) => callModel({
    provider: 'openai', model: 'gpt-4o-mini', apiKey: key, messages, maxTokens: 5,
    fetchImpl: async () => jsonResponse({ error: { message } }, 401)
  });
  const masked = await call('Incorrect API key provided.');
  assert.equal(masked.error.type, 'auth');
  // A provider that echoes the key trips the package's own leak guard; the cell is still recorded, key-free.
  const echoed = await call(`Incorrect API key provided: ${key}`);
  assert.ok(echoed.error);
  assert.equal(JSON.stringify(echoed).includes(key), false);
});

test('redactSecrets strips sk- tokens and any supplied key', () => {
  assert.equal(redactSecrets('bad sk-abcdefghijkl and mykey12345', 'mykey12345'), 'bad [redacted] and [redacted]');
});

test('estimateCostUsd is null for an unknown model', () => {
  assert.equal(estimateCostUsd('nope', 1, 1), null);
  assert.equal(typeof estimateCostUsd('gpt-4o-mini', 1000, 1000), 'number');
});

test('the dry-run caller records payloads and returns an empty estimate', async () => {
  const caller = makeDryRunCaller();
  const result = await caller({ provider: 'openai', model: 'm', messages, maxTokens: 9 });
  assert.equal(result.text, '');
  assert.equal(result.usage.inputTokens, 4);
  assert.equal(caller.payloads.length, 1);
  assert.equal(caller.payloads[0].maxTokens, 9);
});

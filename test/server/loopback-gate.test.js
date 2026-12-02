import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Duplex } from 'node:stream';

import { createApp } from '../../server.js';

// Same request and response fakes as recording-endpoint.test.js, kept local like that file's own.
function createRequest({ method = 'GET', url = '/', body = '', headers = {}, remoteAddress = '127.0.0.1' } = {}) {
  const bodyString = String(body);
  const req = new Readable({ read() {} });
  req.method = method;
  req.url = url;
  req.complete = true;
  req.headers = {
    host: '127.0.0.1',
    connection: 'close',
    'content-length': String(Buffer.byteLength(bodyString)),
    ...headers
  };
  const socket = new Duplex({ read() {}, write(chunk, encoding, callback) { callback(); } });
  socket.remoteAddress = remoteAddress;
  req.socket = socket;
  if (bodyString) req.push(bodyString);
  req.push(null);
  return req;
}

function createResponse(app) {
  const res = Object.create(app.response);
  const headers = new Map();
  const chunks = [];
  let finished = false;
  let resolveFinished;
  const finishedPromise = new Promise((resolve) => { resolveFinished = resolve; });

  res.app = app;
  res.req = null;
  res.statusCode = 200;
  res.locals = {};
  res.setHeader = (name, value) => { headers.set(String(name).toLowerCase(), value); return res; };
  res.getHeader = (name) => headers.get(String(name).toLowerCase());
  res.getHeaders = () => Object.fromEntries(headers.entries());
  res.removeHeader = (name) => { headers.delete(String(name).toLowerCase()); };
  res.writeHead = (statusCode) => { res.statusCode = statusCode; return res; };
  res.write = (chunk) => { if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))); return true; };
  res.end = (chunk) => {
    if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    if (!finished) { finished = true; resolveFinished(); }
    return res;
  };

  return {
    res,
    async finished() {
      await finishedPromise;
      return { statusCode: res.statusCode, body: Buffer.concat(chunks).toString('utf8') };
    }
  };
}

async function invoke(app, requestOptions) {
  const req = createRequest(requestOptions);
  const { res, finished } = createResponse(app);
  res.req = req;
  app.handle(req, res);
  return finished();
}

const json = { 'content-type': 'application/json' };
const REMOTE = '192.168.1.20';

function recorderSpy() {
  const calls = [];
  return { calls, recorder: { async appendRecords(sessionId, records) { calls.push({ sessionId, records }); return { ok: true, written: records.length }; } } };
}

test('saving a provider key is refused with 403 for a request from another machine, and stores nothing', async () => {
  const app = createApp({ openaiApiKey: '', anthropicApiKey: '' });
  const refused = await invoke(app, {
    method: 'POST', url: '/api/provider/key', headers: json, remoteAddress: REMOTE,
    body: JSON.stringify({ provider: 'openai', apiKey: 'sk-from-the-wifi' })
  });
  assert.equal(refused.statusCode, 403);
  assert.match(JSON.parse(refused.body).error, /not originating from this machine/);
  assert.ok(!refused.body.includes('sk-from-the-wifi'));

  const config = await invoke(app, { url: '/api/config' });
  assert.equal(JSON.parse(config.body).hasOpenAIKey, false, 'a refused save must not have stored the key');
});

test('removing a provider key is refused with 403 for a request from another machine, and keeps the key', async () => {
  const app = createApp({ openaiApiKey: '', anthropicApiKey: '' });
  const saved = await invoke(app, {
    method: 'POST', url: '/api/provider/key', headers: json,
    body: JSON.stringify({ provider: 'openai', apiKey: 'sk-local-key' })
  });
  assert.equal(saved.statusCode, 200);

  const refused = await invoke(app, {
    method: 'DELETE', url: '/api/provider/key', headers: json, remoteAddress: REMOTE,
    body: JSON.stringify({ provider: 'openai' })
  });
  assert.equal(refused.statusCode, 403);

  const config = await invoke(app, { url: '/api/config' });
  assert.equal(JSON.parse(config.body).hasOpenAIKey, true, 'a refused delete must leave the key in place');

  const removed = await invoke(app, {
    method: 'DELETE', url: '/api/provider/key', headers: json,
    body: JSON.stringify({ provider: 'openai' })
  });
  assert.equal(removed.statusCode, 200);
});

test('a recording append is refused with 403 for a request from another machine, and writes nothing', async () => {
  const { calls, recorder } = recorderSpy();
  const app = createApp({ sessionRecorder: recorder });
  const body = JSON.stringify({ sessionId: '2026-12-01T10-00-00Z', records: [{ t: 'chunk', text: 'A private prayer request.' }] });

  const refused = await invoke(app, { method: 'POST', url: '/api/recording/append', headers: json, remoteAddress: REMOTE, body });
  assert.equal(refused.statusCode, 403);
  assert.deepEqual(calls, []);
  assert.ok(!refused.body.includes('private prayer'));

  const allowed = await invoke(app, { method: 'POST', url: '/api/recording/append', headers: json, body });
  assert.equal(allowed.statusCode, 200);
  assert.equal(calls.length, 1);
});

test('loopback behaviour is unchanged on all three routes, including IPv6 and mapped IPv4 loopback', async () => {
  for (const remoteAddress of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
    const { recorder } = recorderSpy();
    const app = createApp({ sessionRecorder: recorder });
    const save = await invoke(app, {
      method: 'POST', url: '/api/provider/key', headers: json, remoteAddress,
      body: JSON.stringify({ provider: 'openai', apiKey: 'sk-ok' })
    });
    assert.equal(save.statusCode, 200, remoteAddress);
    const append = await invoke(app, {
      method: 'POST', url: '/api/recording/append', headers: json, remoteAddress,
      body: JSON.stringify({ sessionId: 'abc', records: [] })
    });
    assert.equal(append.statusCode, 200, remoteAddress);
    const del = await invoke(app, {
      method: 'DELETE', url: '/api/provider/key', headers: json, remoteAddress,
      body: JSON.stringify({ provider: 'openai' })
    });
    assert.equal(del.statusCode, 200, remoteAddress);
  }
});

test('a spoofed X-Forwarded-For does not get a remote machine past the gate', async () => {
  const app = createApp({ openaiApiKey: '', anthropicApiKey: '' });
  const refused = await invoke(app, {
    method: 'POST', url: '/api/provider/key', headers: { ...json, 'x-forwarded-for': '127.0.0.1' }, remoteAddress: REMOTE,
    body: JSON.stringify({ provider: 'openai', apiKey: 'sk-spoof' })
  });
  assert.equal(refused.statusCode, 403);
});

test('a remote display can still read the config and use the other open routes', async () => {
  const app = createApp({ openaiApiKey: '', anthropicApiKey: '' });
  const config = await invoke(app, { url: '/api/config', remoteAddress: REMOTE });
  assert.equal(config.statusCode, 200);
});

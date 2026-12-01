import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildWallSnapshot,
  createWallPublisher,
  createWallSubscriber,
  SILENT_AFTER_MS
} from '../../../public/services/wall-channel.js';

// Two ends of an in-memory channel pair; a posted message reaches the other end only.
function createChannelPair() {
  const a = { onmessage: null, sent: [], close() {} };
  const b = { onmessage: null, sent: [], close() {} };
  a.postMessage = (data) => { a.sent.push(data); b.onmessage?.({ data }); };
  b.postMessage = (data) => { b.sent.push(data); a.onmessage?.({ data }); };
  return { a, b };
}

const noTimers = { setIntervalFn: () => 1, clearIntervalFn() {} };

test('the snapshot is a whitelist: planted fields never leave', () => {
  const state = {
    transcriptItems: [{
      id: 'one', mode: 'speaker', text: 'Hello', createdAt: 1, source: 'ai', speaker: 'Sam', isHeader: false,
      apiKey: 'sk-secret-123', sample: true
    }],
    mode: 'speaker',
    fontSize: 80, displayMargin: 4, fontFamily: 'system', fontWeight: 600, showDisplayCountdown: true,
    providerKeys: { openai: 'sk-secret-456' },
    transcriptChunks: [{ text: 'raw speech' }],
    lastClearedItems: [{ text: 'removed' }],
    wallCountdown: { state: 'running', durationSeconds: 10, startedAt: 5, token: 'sk-secret-789' }
  };
  const snapshot = buildWallSnapshot(state, { sessionId: 's', rev: 1, now: 9 });

  assert.deepEqual(Object.keys(snapshot).sort(), [
    'countdown', 'items', 'mode', 'rev', 'sentAt', 'sessionId', 'type', 'viewerSettings'
  ]);
  assert.deepEqual(Object.keys(snapshot.items[0]).sort(), [
    'createdAt', 'id', 'isHeader', 'mode', 'source', 'speaker', 'text'
  ]);
  assert.deepEqual(Object.keys(snapshot.viewerSettings).sort(), [
    'displayMargin', 'fontFamily', 'fontSize', 'fontWeight', 'showDisplayCountdown'
  ]);
  assert.deepEqual(Object.keys(snapshot.countdown).sort(), ['durationSeconds', 'startedAt', 'state']);
  assert.doesNotMatch(JSON.stringify(snapshot), /sk-secret|raw speech|removed/);
});

test('hello gets a fresh snapshot from live state, not a cached one', () => {
  const { a, b } = createChannelPair();
  const ctx = { state: { transcriptItems: [{ id: 'one', text: 'before' }] } };
  createWallPublisher(ctx, { createChannel: () => a, sessionId: 's1', ...noTimers });

  ctx.state.transcriptItems = [{ id: 'one', text: 'after' }];
  b.postMessage({ type: 'hello' });

  const snapshot = a.sent.at(-1);
  assert.equal(snapshot.type, 'snapshot');
  assert.equal(snapshot.items[0].text, 'after');
});

test('rev rises on every publish and the connection flips on hello', () => {
  const { a, b } = createChannelPair();
  const ctx = { state: { transcriptItems: [] } };
  const changes = [];
  const publisher = createWallPublisher(ctx, {
    createChannel: () => a, sessionId: 's1', onConnectionChange: (c) => changes.push(c), ...noTimers
  });

  publisher.publish();
  publisher.publish();
  assert.deepEqual(a.sent.map((m) => m.rev), [1, 2]);
  assert.equal(publisher.isConnected(), false);

  b.postMessage({ type: 'hello' });
  assert.equal(publisher.isConnected(), true);
  assert.deepEqual(changes, [true]);
});

test('the connection drops when acks stop arriving', () => {
  const { a, b } = createChannelPair();
  let now = 0;
  let tick;
  const publisher = createWallPublisher({ state: {} }, {
    createChannel: () => a, nowFn: () => now,
    setIntervalFn: (fn) => { tick = fn; return 1; }, clearIntervalFn() {}
  });
  b.postMessage({ type: 'ack' });
  assert.equal(publisher.isConnected(), true);

  now = 10000;
  tick();
  assert.equal(publisher.isConnected(), false);
});

function createSubscriberHarness() {
  const { a, b } = createChannelPair();
  const applied = [];
  const timers = [];
  let silent = 0;
  createWallSubscriber({
    createChannel: () => b,
    onSnapshot: (s) => applied.push(s),
    onSilent: () => { silent += 1; },
    setTimeoutFn: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeoutFn() {}
  });
  return { controller: a, output: b, applied, timers, silentCount: () => silent };
}

const snap = (sessionId, rev) => ({ type: 'snapshot', sessionId, rev, items: [], countdown: {}, viewerSettings: {} });

test('the output says hello on load and acks each snapshot', () => {
  const h = createSubscriberHarness();
  assert.deepEqual(h.output.sent[0], { type: 'hello' });

  h.controller.postMessage(snap('s1', 1));
  assert.deepEqual(h.output.sent.at(-1), { type: 'ack', sessionId: 's1', rev: 1 });
});

test('a lower rev from the same session is ignored', () => {
  const h = createSubscriberHarness();
  h.controller.postMessage(snap('s1', 5));
  h.controller.postMessage(snap('s1', 4));
  h.controller.postMessage(snap('s1', 6));

  assert.deepEqual(h.applied.map((s) => s.rev), [5, 6]);
});

test('a new controller session id is accepted even with a lower rev', () => {
  const h = createSubscriberHarness();
  h.controller.postMessage(snap('s1', 50));
  h.controller.postMessage(snap('s2', 1));

  assert.deepEqual(h.applied.map((s) => `${s.sessionId}:${s.rev}`), ['s1:50', 's2:1']);
});

test('silence is armed at start and re-armed by each snapshot', () => {
  const h = createSubscriberHarness();
  assert.equal(h.timers[0].ms, SILENT_AFTER_MS);

  h.controller.postMessage(snap('s1', 1));
  assert.equal(h.timers.length, 2);
  h.timers.at(-1).fn();
  assert.equal(h.silentCount(), 1);
});

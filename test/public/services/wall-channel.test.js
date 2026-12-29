import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildWallSnapshot,
  createWallPublisher,
  createWallSubscriber,
  didViewerSettingsChange,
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
      apiKey: 'sk-secret-123', sample: true, sourceText: 'source words'
    }],
    mode: 'speaker',
    fontSize: 80, displayMargin: 4, fontFamily: 'system', fontWeight: 600, letterSpacing: 1, showDisplayCountdown: true,
    providerKeys: { openai: 'sk-secret-456' },
    transcriptChunks: [{ text: 'raw speech' }],
    lastClearedItems: [{ text: 'removed' }],
    wallCountdown: { state: 'running', durationSeconds: 10, startedAt: 5, token: 'sk-secret-789' }
  };
  const snapshot = buildWallSnapshot(state, { sessionId: 's', rev: 1, now: 9 });

  assert.deepEqual(Object.keys(snapshot).sort(), [
    'countdown', 'frame', 'guides', 'items', 'media', 'mode', 'rev', 'sample', 'sentAt', 'sessionId', 'type', 'viewerSettings'
  ]);
  assert.deepEqual(Object.keys(snapshot.items[0]).sort(), [
    'createdAt', 'id', 'isHeader', 'mode', 'source', 'speaker', 'text'
  ]);
  assert.deepEqual(Object.keys(snapshot.viewerSettings).sort(), [
    'displayMargin', 'fontFamily', 'fontSize', 'fontWeight', 'letterSpacing', 'showDisplayCountdown'
  ]);
  assert.deepEqual(Object.keys(snapshot.countdown).sort(), ['durationSeconds', 'startedAt', 'state']);
  assert.doesNotMatch(JSON.stringify(snapshot), /sk-secret|raw speech|removed|source words/);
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
  assert.equal(publisher.isConnected(), false, 'a hello alone is not proof, the ack that follows is');
  b.postMessage({ type: 'ack', sessionId: 's1', rev: 1 });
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

test('a closed TV window reference drops the connection on the next beat, whatever page it was on', () => {
  const { a, b } = createChannelPair();
  let tick;
  const closedCalls = [];
  const changes = [];
  const handle = { closed: false };
  const ctx = { state: {}, tvWindow: handle };
  const publisher = createWallPublisher(ctx, {
    createChannel: () => a, nowFn: () => 0,
    onConnectionChange: (c) => changes.push(c),
    onTvWindowClosed: () => closedCalls.push(true),
    setIntervalFn: (fn) => { tick = fn; return 1; }, clearIntervalFn() {}
  });
  b.postMessage({ type: 'ack' });
  tick();
  assert.equal(publisher.isConnected(), true, 'an open handle changes nothing');

  handle.closed = true;
  tick();
  assert.equal(publisher.isConnected(), false);
  assert.deepEqual(changes, [true, false]);
  assert.deepEqual(closedCalls, [true]);
  assert.equal(ctx.tvWindow, null, 'the dead reference is dropped');
  tick();
  assert.deepEqual(closedCalls, [true], 'said once');

  // Already silent (the window was on another site): the closed handle is still reported.
  const second = { state: {}, tvWindow: { closed: true } };
  let secondTick;
  createWallPublisher(second, {
    createChannel: () => createChannelPair().a, onTvWindowClosed: () => closedCalls.push('again'),
    setIntervalFn: (fn) => { secondTick = fn; return 1; }, clearIntervalFn() {}
  });
  secondTick();
  assert.deepEqual(closedCalls, [true, 'again']);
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
  assert.deepEqual(h.output.sent.at(-1), { type: 'ack', sessionId: 's1', rev: 1, fullscreen: false });
});

test('a lower rev from the same session is ignored', () => {
  const h = createSubscriberHarness();
  h.controller.postMessage(snap('s1', 5));
  h.controller.postMessage(snap('s1', 4));
  h.controller.postMessage(snap('s1', 6));

  assert.deepEqual(h.applied.map((s) => s.rev), [5, 6]);
});

test('the TV latches to the first controller and ignores a second one while the first is alive', () => {
  const h = createSubscriberHarness();
  h.controller.postMessage(snap('s1', 50));
  h.controller.postMessage(snap('s2', 1));

  assert.deepEqual(h.applied.map((s) => `${s.sessionId}:${s.rev}`), ['s1:50']);
});

test('silence is armed at start and re-armed by each snapshot', () => {
  const h = createSubscriberHarness();
  assert.equal(h.timers[0].ms, SILENT_AFTER_MS);

  h.controller.postMessage(snap('s1', 1));
  assert.equal(h.timers.length, 2);
  h.timers.at(-1).fn();
  assert.equal(h.silentCount(), 1);
});

// A real BroadcastChannel delivers to every other end; the pair above cannot express two controllers.
function createHub() {
  const ends = [];
  return {
    end() {
      const end = { onmessage: null, close() {} };
      end.postMessage = (data) => { for (const other of ends) if (other !== end) other.onmessage?.({ data }); };
      ends.push(end);
      return end;
    }
  };
}

function twoControllersOneTv() {
  const hub = createHub();
  let now = 1000;
  const applied = [];
  const ctxA = { state: { transcriptItems: [{ id: 'a', text: 'AAAA' }] } };
  const ctxB = { state: { transcriptItems: [] } };
  const noticesA = [];
  const noticesB = [];
  let tickA;
  let tickB;
  const a = createWallPublisher(ctxA, {
    createChannel: hub.end.bind(hub), sessionId: 'A', nowFn: () => now,
    setIntervalFn: (fn) => { tickA = fn; return 1; }, clearIntervalFn() {},
    onOtherControllerChange: (open) => noticesA.push(open)
  });
  const b = createWallPublisher(ctxB, {
    createChannel: hub.end.bind(hub), sessionId: 'B', nowFn: () => now,
    setIntervalFn: (fn) => { tickB = fn; return 1; }, clearIntervalFn() {},
    onOtherControllerChange: (open) => noticesB.push(open)
  });
  createWallSubscriber({
    createChannel: hub.end.bind(hub), nowFn: () => now,
    onSnapshot: (snapshot) => applied.push(`${snapshot.sessionId}:${snapshot.items.map((i) => i.text).join(',')}`),
    setTimeoutFn: () => 1, clearTimeoutFn() {}
  });
  return { a, b, applied, noticesA, noticesB, advance: (ms) => { now += ms; }, tickA: () => tickA(), tickB: () => tickB() };
}

test('two controller pages and one TV: the TV shows one session only, with no alternation', () => {
  const h = twoControllersOneTv();
  h.a.publish();
  h.b.publish();
  for (let i = 0; i < 5; i += 1) {
    h.advance(2000);
    h.tickA();
    h.tickB();
  }
  assert.ok(h.applied.length > 0);
  assert.deepEqual([...new Set(h.applied)], ['A:AAAA']);
});

test('a controller that closes says bye, so the TV follows the other one at once', () => {
  const h = twoControllersOneTv();
  h.a.publish();
  h.b.publish();
  h.a.bye();
  h.b.publish();
  assert.equal(h.applied.at(-1), 'B:');
});

test('the TV switches controllers once the latched one has been silent for the silence window', () => {
  const h = twoControllersOneTv();
  h.a.publish();
  h.advance(SILENT_AFTER_MS - 1);
  h.b.publish();
  assert.equal(h.applied.at(-1), 'A:AAAA');
  h.advance(2);
  h.b.publish();
  assert.equal(h.applied.at(-1), 'B:');
});

test('a controller hearing another one raises a notice, and clears it on bye or after silence', () => {
  const h = twoControllersOneTv();
  h.a.publish();
  assert.deepEqual(h.noticesB, [true]);
  assert.equal(h.b.isOtherControllerOpen(), true);
  h.a.bye();
  assert.deepEqual(h.noticesB, [true, false]);

  h.a.publish();
  assert.equal(h.b.isOtherControllerOpen(), true);
  h.advance(SILENT_AFTER_MS + 1);
  h.tickB();
  assert.equal(h.b.isOtherControllerOpen(), false);
});

test('only changes that reflow the cards count as a viewer-settings change', () => {
  const base = { fontSize: 84, displayMargin: 4.5, fontFamily: 'a', fontWeight: 600, letterSpacing: 1, showDisplayCountdown: true };
  assert.equal(didViewerSettingsChange(null, base), false, 'the first snapshot has nothing to compare');
  assert.equal(didViewerSettingsChange(base, { ...base }), false, 'a heartbeat repeats the same settings');
  assert.equal(didViewerSettingsChange(base, { ...base, showDisplayCountdown: false }), false);
  assert.equal(didViewerSettingsChange(base, { ...base, fontSize: 90 }), true);
  assert.equal(didViewerSettingsChange(base, { ...base, displayMargin: 10 }), true);
  assert.equal(didViewerSettingsChange(base, { ...base, letterSpacing: 5 }), true);
});

test('only the controller the TV follows reads as connected; the other one reads not connected', () => {
  const hub = createHub();
  const ctx = { state: { transcriptItems: [] } };
  const make = (id) => {
    const log = [];
    const publisher = createWallPublisher(ctx, {
      createChannel: hub.end.bind(hub), sessionId: id, setIntervalFn: () => 1, clearIntervalFn() {},
      onConnectionChange: (c) => log.push(c)
    });
    return { publisher, log };
  };
  const a = make('A');
  const b = make('B');
  createWallSubscriber({ createChannel: hub.end.bind(hub), onSnapshot() {}, setTimeoutFn: () => 1, clearTimeoutFn() {} });
  a.publisher.publish();
  b.publisher.publish();
  assert.equal(a.publisher.isConnected(), true);
  assert.equal(b.publisher.isConnected(), false);
  assert.deepEqual(b.log, []);
});

test('the TV page reports a video play or error back, and the controller hears only its own session and only those two words', () => {
  const { a, b } = createChannelPair();
  const heard = [];
  createWallPublisher({ state: {} }, { createChannel: () => a, sessionId: 'mine', onMediaStatus: (status) => heard.push(status), ...noTimers });
  const tv = createWallSubscriber({ onSnapshot() {}, createChannel: () => b, setTimeoutFn: () => 1, clearTimeoutFn() {} });
  // Its hello made the controller answer with a snapshot, so the TV is latched to 'mine'.

  tv.reportMedia('playing');
  tv.reportMedia('error');
  tv.reportMedia('<img src=x onerror=alert(1)>');
  tv.reportMedia('https://example.org/a.mp4?token=secret');
  assert.deepEqual(heard, ['playing', 'error']);
  const fromTv = b.sent.filter((message) => message.type === 'media');
  assert.deepEqual(fromTv, [
    { type: 'media', sessionId: 'mine', status: 'playing' },
    { type: 'media', sessionId: 'mine', status: 'error' }
  ]);

  b.postMessage({ type: 'media', sessionId: 'someone-else', status: 'error' });
  b.postMessage({ type: 'media', sessionId: 'mine', status: 'drop table', url: 'https://example.org' });
  assert.deepEqual(heard, ['playing', 'error']);
});

test('the TV page says nothing about media until it has a controller to say it to', () => {
  const { b } = createChannelPair();
  const tv = createWallSubscriber({ onSnapshot() {}, createChannel: () => b, setTimeoutFn: () => 1, clearTimeoutFn() {} });
  tv.reportMedia('error');
  assert.equal(b.sent.some((message) => message.type === 'media'), false);
});

test('the snapshot media field carries only a plain http(s) media file and a label', () => {
  const base = { transcriptItems: [], mode: 'speaker' };
  assert.equal(buildWallSnapshot(base, { sessionId: 's', rev: 1 }).media, null);

  const playing = buildWallSnapshot(
    { ...base, wallMedia: { url: 'https://example.org/talk.mp4', label: 'Talk', onload: 'bad()', secret: 'sk-secret' } },
    { sessionId: 's', rev: 2 }
  );
  assert.deepEqual(playing.media, { type: 'video', url: 'https://example.org/talk.mp4', label: 'Talk' });
  assert.doesNotMatch(JSON.stringify(playing), /sk-secret|onload/);

  for (const url of ['javascript:alert(1)', 'https://example.org/page', 'data:video/mp4;base64,AAAA']) {
    assert.equal(buildWallSnapshot({ ...base, wallMedia: { url, label: 'x' } }, { sessionId: 's', rev: 3 }).media, null, url);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';

import { withRuntimeHarness } from './runtime-test-helpers.js';

// What happens to the words a split already sent when the utterance is cut short by something other
// than its own final: Stop, a speaker or mode change, a recognizer restart, a dropped final. Each path
// must neither send the head again nor eat the first words of the next utterance.

function clock() {
  let now = 1_000_000;
  let seq = 0;
  const scheduled = new Map();
  return {
    nowFn: () => now,
    setTimeoutFn(fn, ms) {
      const id = ++seq;
      scheduled.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeoutFn(id) {
      scheduled.delete(id);
    },
    advance(ms) {
      const target = now + ms;
      for (;;) {
        const due = [...scheduled.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        scheduled.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = target;
    }
  };
}

const SPOKEN = 'we drove out to the lake on saturday and um everyone brought a sandwich and the kids swam until dark';
const FINAL = 'We drove out to the lake on Saturday and, um, everyone brought a sandwich and the kids swam until dark.';
const HEAD = 'we drove out to the lake on saturday and um';
const TAIL = 'everyone brought a sandwich and the kids swam until dark.';
const NEXT = 'Next week the choir meets on Thursday at seven in the chapel.';

function setup({ driverStop } = {}) {
  const seen = [];
  const c = clock();
  let onEvent = () => {};
  const driver = {
    id: 'browser',
    isLive: true,
    async start() {},
    async stop() { driverStop?.(onEvent); },
    setMode() {}
  };
  const options = {
    ...c,
    createTranscriptionDriverFn: (_source, deps) => { onEvent = deps.onEvent; return driver; },
    createSummarizationDriverFn: () => ({ id: 'openai', summarize: async (args) => { seen.push(args.recentTranscript); return { line: 'A card.' }; } }),
    stateOverrides: {
      mode: 'speaker', transcriptionSource: 'browser', summaryIntervalSeconds: 5, autoIntervalSeconds: 5, summaryMaxWords: 14,
      recordingQueue: [], recordingEnabled: false
    }
  };
  return { seen, c, options, emit: (event) => onEvent(event) };
}

// Listening, with the first 10 words of a 20 word utterance already committed and sent by a split.
async function listenAndSplit(runtime, c, seen) {
  await runtime.startListening();
  const words = SPOKEN.split(' ');
  for (let i = 1; i <= 6; i += 1) {
    runtime.handleTranscriptEvent({ type: 'partial', text: words.slice(0, Math.ceil((words.length * i) / 6)).join(' ') });
    c.advance(1000);
  }
  runtime.checkInterimSplit();
  c.advance(2000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(seen, [HEAD], 'the split sent the head');
}

const texts = (ctx) => ctx.state.transcriptChunks.map((chunk) => chunk.text);
const stop = (ctx) => clearInterval(ctx.state.loopHandle);

test('Stop between a split and its final: the final that arrives with stop() is trimmed, and the next utterance is whole', async () => {
  const s = setup({ driverStop: (emit) => emit({ type: 'final', text: FINAL }) });
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    await listenAndSplit(runtime, s.c, s.seen);
    await runtime.stopListening();
    assert.deepEqual(s.seen, [HEAD, TAIL], 'only the tail went out at Stop, never the head again');

    runtime.handleTranscriptEvent({ type: 'final', text: NEXT });
    assert.deepEqual(texts(ctx), [NEXT], 'the next utterance keeps all its words');
    stop(ctx);
  });
});

test('a speaker change between a split and its final: no head resent, next utterance whole', async () => {
  const s = setup();
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    await listenAndSplit(runtime, s.c, s.seen);
    await runtime.setMode('speaker');

    runtime.handleTranscriptEvent({ type: 'final', text: FINAL });
    assert.deepEqual(texts(ctx), [TAIL]);
    runtime.handleTranscriptEvent({ type: 'final', text: NEXT });
    assert.deepEqual(texts(ctx), [TAIL, NEXT]);
    stop(ctx);
  });
});

test('a mode change between a split and its final: no head resent, next utterance whole', async () => {
  const s = setup();
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    await listenAndSplit(runtime, s.c, s.seen);
    await runtime.setMode('information');

    runtime.handleTranscriptEvent({ type: 'final', text: FINAL });
    assert.deepEqual(texts(ctx), [TAIL]);
    runtime.handleTranscriptEvent({ type: 'final', text: NEXT });
    assert.deepEqual(texts(ctx), [TAIL, NEXT]);
    stop(ctx);
  });
});

test('a recognizer end or restart with no final: the next utterance is not trimmed by the old head', async () => {
  const s = setup();
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    await listenAndSplit(runtime, s.c, s.seen);
    s.emit({ source: 'browser', type: 'restart' });

    runtime.handleTranscriptEvent({ type: 'final', text: NEXT });
    assert.deepEqual(texts(ctx), [NEXT]);
    stop(ctx);
  });
});

test('a final dropped by the English-only filter still ends the utterance, so the next one is whole', async () => {
  const s = setup();
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    await listenAndSplit(runtime, s.c, s.seen);
    runtime.handleTranscriptEvent({ type: 'final', text: `${FINAL} привет` });
    assert.deepEqual(texts(ctx), [], 'nothing from the dropped final reaches the bucket');

    runtime.handleTranscriptEvent({ type: 'final', text: NEXT });
    assert.deepEqual(texts(ctx), [NEXT]);
    stop(ctx);
  });
});

test('a new utterance that begins with partials after a lost final is not trimmed or split against the old head', async () => {
  const s = setup();
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    await listenAndSplit(runtime, s.c, s.seen);
    // No final ever came. The next utterance starts, and its partials do not look like the old head.
    runtime.handleTranscriptEvent({ type: 'partial', text: 'Next week the choir meets on Thursday' });
    assert.equal(ctx.state.transcriptPreview, 'Next week the choir meets on Thursday');
    runtime.handleTranscriptEvent({ type: 'final', text: NEXT });
    assert.deepEqual(texts(ctx), [NEXT]);
    stop(ctx);
  });
});

test('a committed head that has gone quiet for too long is forgotten', async () => {
  const s = setup();
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    await listenAndSplit(runtime, s.c, s.seen);
    s.c.advance(25000);
    // Same opening words as the old utterance, so only the age can save it from being trimmed.
    runtime.handleTranscriptEvent({ type: 'final', text: FINAL });
    assert.deepEqual(texts(ctx), [FINAL]);
    stop(ctx);
  });
});

// A next utterance that opens exactly like the committed head. Only the reset (not the mismatch
// guard) can keep it whole, so removing the reset makes these fail.
const SAME_OPENING = 'We drove out to the airport on Monday to pick up the missionaries.';

test('a restart clears the head even when the next utterance opens with the head\'s first words', async () => {
  const s = setup();
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    await listenAndSplit(runtime, s.c, s.seen);
    s.emit({ source: 'browser', type: 'restart' });
    runtime.handleTranscriptEvent({ type: 'final', text: SAME_OPENING });
    assert.deepEqual(texts(ctx), [SAME_OPENING]);
    stop(ctx);
  });
});

test('a dropped non-English final clears the head even when the next utterance opens with the head\'s first words', async () => {
  const s = setup();
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    await listenAndSplit(runtime, s.c, s.seen);
    runtime.handleTranscriptEvent({ type: 'final', text: `${FINAL} привет` });
    runtime.handleTranscriptEvent({ type: 'final', text: SAME_OPENING });
    assert.deepEqual(texts(ctx), [SAME_OPENING]);
    stop(ctx);
  });
});

test('after a lost final, a new utterance sharing only the first two words with the head is not trimmed', async () => {
  const s = setup();
  const spoken = 'and then we went out to the lake on saturday and um everyone brought a sandwich and the kids swam until dark';
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    await runtime.startListening();
    const words = spoken.split(' ');
    for (let i = 1; i <= 6; i += 1) {
      runtime.handleTranscriptEvent({ type: 'partial', text: words.slice(0, Math.ceil((words.length * i) / 6)).join(' ') });
      s.c.advance(1000);
    }
    runtime.checkInterimSplit();
    s.c.advance(2000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(s.seen.length, 1);
    // No final ever came. The next utterance opens "and then", like the head, but is a different one.
    const next = 'And then the choir sang a beautiful number about faith and hope.';
    runtime.handleTranscriptEvent({ type: 'final', text: next });
    assert.deepEqual(texts(ctx), [next]);
    stop(ctx);
  });
});

test('a foreign final after a split records only the words not already sent', async () => {
  const s = setup();
  s.options.stateOverrides = { ...s.options.stateOverrides, recordingEnabled: true, speechLanguage: 'en' };
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    await listenAndSplit(runtime, s.c, s.seen);
    runtime.handleTranscriptEvent({ type: 'final', text: `${FINAL} привет` });
    const skipped = ctx.state.recordingQueue.filter((record) => record.t === 'skipped');
    assert.equal(skipped.length, 1);
    assert.doesNotMatch(skipped[0].text.toLowerCase(), /we drove out to the lake/);
    assert.match(skipped[0].text, /привет/);
    stop(ctx);
  });
});

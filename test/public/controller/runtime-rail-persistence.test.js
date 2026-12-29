import test from 'node:test';
import assert from 'node:assert/strict';

import { withRuntimeHarness } from './runtime-test-helpers.js';

// An incidental status writer (a summarize reply landing, a forced flush) must never displace a
// protected audio level (clipping, quiet, silence) that is still active. INV-10. The clock is
// moved by hand; nothing here waits on a real timer.
function clock() {
  let now = 1_000_000;
  const scheduled = [];
  return {
    nowFn: () => now,
    setTimeoutFn: (callback, delay) => {
      const timer = { callback, delay };
      scheduled.push(timer);
      return timer;
    },
    clearTimeoutFn: (timer) => {
      const index = scheduled.indexOf(timer);
      if (index !== -1) scheduled.splice(index, 1);
    },
    advance(ms) { now += ms; },
    // Runs only the oldest timer queued right now; the silence watchdog re-queues itself, so
    // draining the whole queue would never end.
    runNext() {
      const [next] = scheduled.splice(0, 1);
      next?.callback();
    },
    flashTimers: () => scheduled.filter((timer) => timer.delay === 4000)
  };
}

function liveDriver() {
  return { id: 'openai', label: 'OpenAI', isLive: true, async start() {}, async stop() {}, setMode() {} };
}

// Seeds one settled, punctuated chunk so a summarize tick has a complete run to send.
function seedChunk(ctx, text) {
  ctx.state.transcriptChunks = [{ text, at: Date.now() - 30000, mode: 'speaker' }];
  ctx.state.lastSentText = null;
}

async function withLiveRuntime(replies, body) {
  let deps = null;
  let reply = { line: 'A card.' };
  const clk = clock();
  await withRuntimeHarness({
    nowFn: clk.nowFn,
    setTimeoutFn: clk.setTimeoutFn,
    clearTimeoutFn: clk.clearTimeoutFn,
    stateOverrides: { transcriptionSource: 'openai', openAiReady: true },
    createTranscriptionDriverFn: (source, captured) => {
      deps = captured;
      return liveDriver();
    },
    createSummarizationDriverFn: () => ({ id: 'openai', summarize: async () => reply })
  }, async (harness) => {
    await harness.runtime.startListening();
    await body({ ...harness, deps, clk, setReply: (next) => { reply = next; } });
  });
}

const TICK_REPLIES = [
  ['line returned', { line: 'A card.' }],
  ['empty line', { line: '' }],
  ['unanswered reply', { line: '', unanswered: true }],
  ['empty AI reply', { line: '', reason: 'The AI sent back an empty reply. Still listening.', emptyReply: true }]
];

for (const [condition, word, notePattern, raise, clear] of [
  ['clipping', 'Audio quality', /clipping for over 5s/,
    (deps) => deps.onSustainedCondition({ condition: 'clipping', active: true, at: 6000 }),
    (deps) => deps.onSustainedCondition({ condition: 'clipping', active: false, at: 9000 })],
  ['quiet', 'Audio quality', /quiet|45s/i,
    (deps) => deps.onSustainedCondition({ condition: 'quiet', active: true, at: 45000 }),
    (deps) => deps.onSustainedCondition({ condition: 'quiet', active: false, at: 50000 })]
]) {
  test(`a successful summarize tick leaves "${word}" up while ${condition} is active, on every reply path`, async () => {
    await withLiveRuntime(null, async ({ ctx, elements, runtime, deps, setReply }) => {
      raise(deps);
      assert.equal(elements.railStatusWord.textContent, word);
      assert.match(elements.railNote.textContent, notePattern);

      for (const [label, reply] of TICK_REPLIES) {
        setReply(reply);
        seedChunk(ctx, `Something was said for ${label}.`);
        await runtime.summarizeCurrentText();
        assert.equal(elements.railStatusWord.textContent, word, `${label}: the rail word must stay`);
        assert.match(elements.railNote.textContent, notePattern, `${label}: the note must stay`);
        assert.equal(ctx.state.railStatusLevel, condition, `${label}: the level must stay`);
      }

      clear(deps);
      assert.equal(elements.railStatusWord.textContent, 'Listening');
      assert.equal(elements.railNote.textContent, '');
    });
  });
}

test('the same tick leaves "No speech heard" up while the silence note is active, until a transcript event arrives', async () => {
  await withLiveRuntime(null, async ({ ctx, elements, runtime, deps, clk, setReply }) => {
    // Silence is raised by the watchdog: step its 5s re-check past the 45s threshold.
    for (let i = 0; i < 9; i += 1) {
      clk.advance(5000);
      clk.runNext();
    }
    assert.equal(ctx.state.railStatusLevel, 'silence');
    assert.equal(elements.railStatusWord.textContent, 'No speech heard');
    const note = elements.railNote.textContent;
    assert.notEqual(note, '');

    for (const [label, reply] of TICK_REPLIES) {
      setReply(reply);
      seedChunk(ctx, `Something was said for ${label}.`);
      await runtime.summarizeCurrentText();
      assert.equal(elements.railStatusWord.textContent, 'No speech heard', `${label}: the rail word must stay`);
      assert.equal(elements.railNote.textContent, note, `${label}: the note must stay`);
    }

    deps.onEvent({ type: 'interim', text: 'Hello again' });
    assert.equal(elements.railStatusWord.textContent, 'Listening');
  });
});

test('entering song mode while listening shows Paused and drops the audio-quality note; leaving shows Listening', async () => {
  await withLiveRuntime(null, async ({ ctx, elements, runtime, deps }) => {
    deps.onSustainedCondition({ condition: 'clipping', active: true, at: 6000 });
    assert.equal(elements.railStatusWord.textContent, 'Audio quality');

    await runtime.setMode('song');
    assert.equal(ctx.state.paused, true);
    assert.equal(elements.railStatusWord.textContent, 'Paused');
    assert.doesNotMatch(elements.railNote.textContent, /clipping/i, 'the audio-quality note must be gone');

    await runtime.setMode('speaker');
    // resumeAi runs unawaited inside setMode; let its microtasks settle.
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
    assert.equal(ctx.state.paused, false);
    assert.equal(elements.railStatusWord.textContent, 'Listening');
  });
});

test('a flush that leaves speech queued tells the operator the count on the rail note and never shows "Running behind"', async () => {
  await withLiveRuntime(null, async ({ ctx, elements, runtime, clk }) => {
    const now = Date.now();
    ctx.state.mode = 'speaker';
    ctx.state.transcriptChunks = Array.from({ length: 25 }, (_, i) => ({
      text: `Speaker ${i} said this.`,
      at: now - 30000,
      mode: 'speaker',
      speaker: `Speaker${i}`
    }));

    await runtime.summarizeCurrentText(undefined, { maxRuns: 20 });

    assert.equal(ctx.state.transcriptChunks.length, 5);
    assert.equal(elements.railStatusWord.textContent, 'Listening');
    assert.doesNotMatch(elements.railStatusWord.textContent, /behind/i);
    assert.equal(elements.railStatusDot.classList.contains('is-level-behind'), false);
    assert.match(elements.railNote.textContent, /5 pieces of speech/);
    assert.doesNotMatch(elements.railNote.textContent, /behind|next few ticks/i);
    assert.equal(clk.flashTimers().length, 1, 'the note is a one-shot flash, handed back on a timer');
  });
});

test('a flush leaving one chunk queued uses the singular', async () => {
  await withLiveRuntime(null, async ({ ctx, elements, runtime }) => {
    const now = Date.now();
    ctx.state.transcriptChunks = Array.from({ length: 21 }, (_, i) => ({
      text: `Speaker ${i} said this.`,
      at: now - 30000,
      mode: 'speaker',
      speaker: `Speaker${i}`
    }));

    await runtime.summarizeCurrentText(undefined, { maxRuns: 20 });

    assert.match(elements.railNote.textContent, /1 piece of speech was not summarized/);
  });
});

test('an ordinary capped tick shows nothing on the rail', async () => {
  await withLiveRuntime(null, async ({ ctx, elements, runtime }) => {
    const now = Date.now();
    ctx.state.transcriptChunks = Array.from({ length: 7 }, (_, i) => ({
      text: `Speaker ${i} said this.`,
      at: now - 30000,
      mode: 'speaker',
      speaker: `Speaker${i}`
    }));

    await runtime.summarizeCurrentText();

    assert.equal(ctx.state.transcriptChunks.length, 6);
    assert.equal(elements.railNote.textContent, '');
    assert.equal(elements.railStatusWord.textContent, 'Listening');
  });
});

test('a no-speech recognition error leaves the rail word unchanged (INV-10 pin) even over an audio level', async () => {
  await withLiveRuntime(null, async ({ elements, deps }) => {
    deps.onSustainedCondition({ condition: 'clipping', active: true, at: 6000 });
    deps.onStatus('Speech recognition error: no-speech');
    assert.equal(elements.railStatusWord.textContent, 'Audio quality');
  });
});

test('the Problem level is not protected: a fatal error still replaces an audio warning', async () => {
  await withLiveRuntime(null, async ({ elements, deps }) => {
    deps.onSustainedCondition({ condition: 'clipping', active: true, at: 6000 });
    assert.equal(elements.railStatusWord.textContent, 'Audio quality');

    deps.onStatus('Microphone stopped.');
    assert.equal(elements.railStatusWord.textContent, 'Problem');
  });
});

test('Stop with speech still queued past the flush cap leaves the count on the rail note, the word on Manual, and no "behind"', async () => {
  await withLiveRuntime(null, async ({ ctx, elements, runtime }) => {
    const now = Date.now();
    ctx.state.transcriptChunks = Array.from({ length: 25 }, (_, i) => ({
      text: `Speaker ${i} said this.`,
      at: now - 30000,
      mode: 'speaker',
      speaker: `Speaker${i}`
    }));

    await runtime.stopListening();

    assert.equal(ctx.state.transcriptChunks.length, 5);
    assert.equal(elements.railStatusWord.textContent, 'Manual');
    assert.match(elements.railNote.textContent, /5 pieces of speech/);
    assert.doesNotMatch(`${elements.railStatusWord.textContent} ${elements.railNote.textContent} ${elements.status.textContent}`, /behind/i);
    assert.equal(elements.railStatusDot.classList.contains('is-level-behind'), false);
  });
});

function seedSpeakers(ctx, count) {
  const now = Date.now();
  ctx.state.transcriptChunks = Array.from({ length: count }, (_, i) => ({
    text: `Speaker ${i} said this.`,
    at: now - 30000,
    mode: 'speaker',
    speaker: `Speaker${i}`
  }));
}

test('a mode change that leaves speech queued keeps the count in the note it writes', async () => {
  await withLiveRuntime(null, async ({ ctx, elements, runtime }) => {
    seedSpeakers(ctx, 25);
    await runtime.setMode('prayer');
    assert.equal(ctx.state.transcriptChunks.length, 5);
    assert.match(elements.railNote.textContent, /Mode changed to prayer/);
    assert.match(elements.railNote.textContent, /5 pieces of speech were not summarized/);
  });
});

test('Stop with a persistent clipping note up still leaves the leftover count on the rail note', async () => {
  await withLiveRuntime(null, async ({ ctx, elements, runtime, deps }) => {
    deps.onSustainedCondition({ condition: 'clipping', active: true, at: 6000 });
    seedSpeakers(ctx, 25);
    await runtime.stopListening();
    assert.equal(elements.railStatusWord.textContent, 'Manual');
    assert.match(elements.railNote.textContent, /5 pieces of speech were not summarized/);
  });
});

test('the leftover note makes no promise of a later send', async () => {
  await withLiveRuntime(null, async ({ ctx, elements, runtime }) => {
    seedSpeakers(ctx, 25);
    await runtime.stopListening();
    assert.doesNotMatch(elements.railNote.textContent, /still waiting|will be|later|next/i);
  });
});

test('song entry keeps a Problem that is up, and leaving song does not hide a summarizer Problem', async () => {
  await withLiveRuntime(null, async ({ ctx, elements, runtime, deps }) => {
    deps.onStatus('Microphone stopped.');
    assert.equal(elements.railStatusWord.textContent, 'Problem');
    await runtime.setMode('song');
    assert.equal(elements.railStatusWord.textContent, 'Problem');

    ctx.state.summarizeFailureCount = 3;
    await runtime.setMode('speaker');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(elements.railStatusWord.textContent, 'Problem');
  });
});

test('an empty AI reply puts its reason on the rail note, keeps Listening, and never counts toward Problem', async () => {
  await withLiveRuntime(null, async ({ ctx, elements, runtime, setReply }) => {
    const reason = 'The AI sent back an empty reply. Still listening.';
    setReply({ line: '', reason, emptyReply: true });
    seedChunk(ctx, 'Some words that came back empty.');
    await runtime.summarizeCurrentText();
    assert.equal(elements.railNote.textContent, reason);
    assert.equal(elements.railStatusWord.textContent, 'Listening');
    assert.equal(ctx.state.summarizeFailureCount || 0, 0);
  });
});

test('a plain empty reply with no emptyReply flag still leaves the rail note alone', async () => {
  await withLiveRuntime(null, async ({ ctx, elements, runtime, setReply }) => {
    setReply({ line: '', reason: 'OPENAI_API_KEY is not set. Manual mode still works.' });
    seedChunk(ctx, 'More words.');
    await runtime.summarizeCurrentText();
    assert.equal(elements.railNote.textContent, '');
  });
});

test('an empty AI reply on the Stop flush drops "Still listening." from the note', async () => {
  await withLiveRuntime(null, async ({ ctx, elements, runtime, setReply }) => {
    setReply({ line: '', reason: 'The AI sent back an empty reply. Still listening.', emptyReply: true });
    seedChunk(ctx, 'Words before Stop.');
    await runtime.stopListening();
    assert.equal(elements.railNote.textContent, 'The AI sent back an empty reply.');
    assert.doesNotMatch(elements.status.textContent, /Still listening/);
  });
});

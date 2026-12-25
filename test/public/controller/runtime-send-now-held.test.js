import test from 'node:test';
import assert from 'node:assert/strict';

import { withRuntimeHarness } from './runtime-test-helpers.js';

// Send now while the recognizer is still holding unfinished text (the board's "still hearing" row):
// the held text is cut at that point through the interim split and goes with any finished chunks.

function setup(stateOverrides = {}) {
  const seen = [];
  return {
    seen,
    options: {
      createSummarizationDriverFn: () => ({ id: 'openai', summarize: async (args) => { seen.push(args.recentTranscript); return { line: 'A card.' }; } }),
      stateOverrides: { openAiReady: true, summarizationSource: 'openai', transcriptionSource: 'browser', recordingQueue: [], recordingEnabled: false, ...stateOverrides }
    }
  };
}

const texts = (ctx) => ctx.state.transcriptChunks.map((chunk) => chunk.text);
const HELD = 'we thank thee for this day';

test('the Send now button is enabled with held text only, and disabled again once nothing is waiting', async () => {
  const s = setup();
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    ctx.dom.sendNow = { disabled: true };
    runtime.handleTranscriptEvent({ type: 'partial', text: HELD });
    assert.equal(ctx.state.transcriptChunks.length, 0, 'nothing finished yet');
    assert.equal(ctx.dom.sendNow.disabled, false);
    await runtime.sendNow();
    assert.equal(ctx.dom.sendNow.disabled, true);
  });
});

test('Send now cuts held text through the split path and sends all of it, even under the six word minimum, in prayer mode', async () => {
  const s = setup({ mode: 'prayer' });
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    runtime.handleTranscriptEvent({ type: 'partial', text: HELD });
    await runtime.sendNow();
    assert.deepEqual(s.seen, [HELD], 'every held word went out, the last one included');
    assert.deepEqual(texts(ctx), [], 'the bucket was consumed');
    assert.equal(ctx.state.transcriptPreview, '', 'nothing is left showing as still hearing');
  });
});

test('Send now sends finished chunks and held text as one bucket, and works while paused', async () => {
  const s = setup({ paused: true });
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    runtime.handleTranscriptEvent({ type: 'final', text: 'Welcome everyone to the meeting.' });
    runtime.handleTranscriptEvent({ type: 'partial', text: 'today we will talk about gratitude' });
    await runtime.sendNow();
    assert.equal(s.seen.length, 1, 'one request');
    assert.match(s.seen[0], /^Welcome everyone to the meeting\..*today we will talk about gratitude$/);
    assert.equal(ctx.state.paused, true);
  });
});

test('no word is lost when Chrome later finalizes the held text: the sent part is trimmed from the final', async () => {
  const s = setup();
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    runtime.handleTranscriptEvent({ type: 'partial', text: HELD });
    await runtime.sendNow();
    runtime.handleTranscriptEvent({ type: 'final', text: 'We thank thee for this day and for all of the people here.' });
    assert.deepEqual(texts(ctx), ['and for all of the people here.']);
  });
});

test('when Chrome rewrites the start of the held text, the final is kept whole (a repeat, never a loss)', async () => {
  const s = setup();
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    runtime.handleTranscriptEvent({ type: 'partial', text: HELD });
    await runtime.sendNow();
    runtime.handleTranscriptEvent({ type: 'final', text: 'We thank you for these days and for all of the people here.' });
    assert.deepEqual(texts(ctx), ['We thank you for these days and for all of the people here.']);
  });
});

test('a number Chrome writes as digits after Send now loses no word (hymn 1 4 2 versus 142)', async () => {
  const s = setup();
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    runtime.handleTranscriptEvent({ type: 'partial', text: 'we sang hymn 1 4 2' });
    await runtime.sendNow();
    runtime.handleTranscriptEvent({ type: 'final', text: 'We sang hymn 142 today and then we prayed.' });
    assert.deepEqual(texts(ctx), ['We sang hymn 142 today and then we prayed.']);
  });
});

test('words Chrome adds to the same utterance after Send now are the only ones left in the preview', async () => {
  const s = setup();
  await withRuntimeHarness(s.options, async ({ ctx, runtime }) => {
    runtime.handleTranscriptEvent({ type: 'partial', text: HELD });
    await runtime.sendNow();
    runtime.handleTranscriptEvent({ type: 'partial', text: `${HELD} and for all of you` });
    assert.equal(ctx.state.transcriptPreview, 'and for all of you');
  });
});

test('Send now with nothing finished and nothing held still does nothing', async () => {
  const s = setup();
  await withRuntimeHarness(s.options, async ({ runtime }) => {
    await runtime.sendNow();
    assert.deepEqual(s.seen, []);
  });
});

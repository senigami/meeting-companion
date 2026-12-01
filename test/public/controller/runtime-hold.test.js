import test from 'node:test';
import assert from 'node:assert/strict';

import { withRuntimeHarness } from './runtime-test-helpers.js';
import { buildWallSnapshot } from '../../../public/services/wall-channel.js';

// Timers the test moves by hand; nowFn follows them so the gate's countdown is checkable.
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

const texts = (ctx) => ctx.state.transcriptItems.map((item) => item.text);

test('hold time zero is the ungated path: an AI card lands on the wall at once', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ ctx, runtime }) => {
    runtime.addLine('Straight through.', { source: 'ai', paced: true });
    assert.deepEqual(texts(ctx), ['Straight through.']);
    assert.equal(runtime.holdState().cards.length, 0);
  });
});

test('a held card is on neither the wall nor the TV snapshot until it is released', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(3);
    runtime.addLine('Held back.', { source: 'ai', paced: true });
    assert.deepEqual(texts(ctx), []);
    assert.deepEqual(runtime.holdState().cards, ['Held back.']);
    assert.doesNotMatch(JSON.stringify(buildWallSnapshot(ctx.state, { sessionId: 's', rev: 1 })), /Held back/);

    c.advance(3000);
    assert.deepEqual(texts(ctx), ['Held back.']);
    assert.match(JSON.stringify(buildWallSnapshot(ctx.state, { sessionId: 's', rev: 2 })), /Held back/);
  });
});

test('auto-release waits for the full hold time and keeps order', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(4);
    runtime.addLine('First card.', { source: 'ai', paced: true });
    runtime.addLine('Second card.', { source: 'ai', paced: true });
    c.advance(3999);
    assert.deepEqual(texts(ctx), []);
    c.advance(1);
    assert.deepEqual(texts(ctx), ['First card.']);
    c.advance(4000);
    assert.deepEqual(texts(ctx), ['First card.', 'Second card.']);
  });
});

test('manual lines and header cards are never held', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(10);
    runtime.setHoldTv(true);
    runtime.addLine('Typed by hand.', { speaker: '' });
    runtime.addLine('Opening hymn', { source: 'ai', isHeader: true });
    assert.deepEqual(texts(ctx), ['Typed by hand.', 'Opening hymn']);
    assert.equal(runtime.holdState().cards.length, 0);
  });
});

test('Send now delivers the head immediately through the normal path', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(10);
    runtime.addLine('Ready to go.', { source: 'ai', paced: true });
    assert.equal(runtime.sendHeldNow(), true);
    assert.deepEqual(texts(ctx), ['Ready to go.']);
    assert.equal(runtime.sendHeldNow(), false);
  });
});

test('Hold TV keeps AI cards queued in order, and manual lines still go straight through', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(3);
    runtime.setHoldTv(true);
    runtime.addLine('One.', { source: 'ai', paced: true });
    runtime.addLine('Two.', { source: 'ai', paced: true });
    runtime.addLine('Manual.', { speaker: '' });
    c.advance(60000);
    assert.deepEqual(texts(ctx), ['Manual.']);
    assert.deepEqual(runtime.holdState().cards, ['One.', 'Two.']);

    runtime.setHoldTv(false);
    c.advance(3000);
    assert.deepEqual(texts(ctx), ['Manual.', 'One.']);
  });
});

test('turning the hold time back to zero releases whatever was held, in order', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(10);
    runtime.addLine('One.', { source: 'ai', paced: true });
    runtime.addLine('Two.', { source: 'ai', paced: true });
    runtime.setHoldSeconds(0);
    assert.deepEqual(texts(ctx), ['One.']);
    c.advance(5000);
    assert.deepEqual(texts(ctx), ['One.', 'Two.'], 'the second follows on the normal release cadence');
  });
});

test('clear drops held cards as well as the wall', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ ctx, runtime }) => {
    runtime.addLine('On the wall.', { speaker: '' });
    runtime.setHoldSeconds(3);
    runtime.addLine('Held.', { source: 'ai', paced: true });
    runtime.clearLines();
    runtime.clearLines();
    assert.deepEqual(runtime.holdState().cards, []);
    c.advance(10000);
    assert.deepEqual(texts(ctx), []);
  });
});

test('editing pauses the countdown; Enter sends the edited text; Escape resumes', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(3);
    runtime.addLine('Original wording.', { source: 'ai', paced: true });
    c.advance(1000);
    assert.equal(runtime.beginHeldEdit(), true);
    assert.equal(runtime.holdState().remainingMs, null);
    c.advance(30000);
    assert.deepEqual(texts(ctx), []);

    runtime.cancelHeldEdit();
    assert.equal(runtime.holdState().remainingMs, 2000);
    c.advance(2000);
    assert.deepEqual(texts(ctx), ['Original wording.']);
  });
});

test('an edited held card is delivered as edited, sanitised, with its own recording', async () => {
  const c = clock();
  await withRuntimeHarness({
    ...c,
    stateOverrides: { recordingEnabled: true, recordingSessionId: 's', recordingQueue: [], recordingOk: null }
  }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(3);
    runtime.addLine('Brother Ashcrof spoke.', { source: 'ai', paced: true });
    runtime.beginHeldEdit();
    assert.equal(runtime.commitHeldEdit('  Brother Ashcroft​ spoke.\n'), true);

    assert.deepEqual(texts(ctx), ['Brother Ashcroft spoke.']);
    const edit = ctx.state.recordingQueue.find((r) => r.t === 'card-hold-edit');
    assert.equal(edit.before, 'Brother Ashcrof spoke.');
    assert.equal(edit.after, 'Brother Ashcroft spoke.');
    const card = ctx.state.recordingQueue.find((r) => r.t === 'card');
    assert.equal(card.text, 'Brother Ashcroft spoke.', 'the card record is written at delivery, with the edited text');
  });
});

test('reject drops the card, records it, and writes no card record', async () => {
  const c = clock();
  await withRuntimeHarness({
    ...c,
    stateOverrides: { recordingEnabled: true, recordingSessionId: 's', recordingQueue: [], recordingOk: null }
  }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(3);
    runtime.addLine('Wrong card.', { source: 'ai', paced: true });
    assert.equal(runtime.rejectHeld(), true);

    assert.equal(ctx.state.recordingQueue.find((r) => r.t === 'card-reject').text, 'Wrong card.');
    assert.equal(ctx.state.recordingQueue.some((r) => r.t === 'card'), false);
    c.advance(10000);
    assert.deepEqual(texts(ctx), []);
  });
});

// The history entry is created in drainOnce, so these run a real summarize call through the gate.
async function summarizeThroughGate(runtime, ctx, line) {
  ctx.state.transcriptChunks = [{ text: 'Somebody said something worth a card.', at: Date.now() - 30000, mode: 'speaker' }];
  await runtime.summarizeCurrentText(undefined, { settleMs: 0 });
  assert.equal(ctx.state.summaryHistory.at(-1)?.shown, line);
}

test('rejecting a held card removes its summaryHistory entry', async () => {
  const c = clock();
  const driver = { id: 'openai', summarize: async () => ({ line: 'A card the model wrote.' }) };
  await withRuntimeHarness({ ...c, createSummarizationDriverFn: () => driver }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(3);
    await summarizeThroughGate(runtime, ctx, 'A card the model wrote.');
    assert.equal(ctx.state.summaryHistory.length, 1);
    runtime.rejectHeld();
    assert.deepEqual(ctx.state.summaryHistory, []);
  });
});

test('editing a held card updates what the next prompt is told was shown', async () => {
  const c = clock();
  const driver = { id: 'openai', summarize: async () => ({ line: 'A card the model wrote.' }) };
  await withRuntimeHarness({ ...c, createSummarizationDriverFn: () => driver }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(3);
    await summarizeThroughGate(runtime, ctx, 'A card the model wrote.');
    runtime.beginHeldEdit();
    runtime.commitHeldEdit('A card the operator fixed.');
    assert.equal(ctx.state.summaryHistory[0].shown, 'A card the operator fixed.');
    assert.deepEqual(texts(ctx), ['A card the operator fixed.']);
  });
});

test('a held card is in the dedupe window the next summarize call is given', async () => {
  const c = clock();
  const seen = [];
  const driver = {
    id: 'openai',
    summarize: async ({ visibleLines }) => { seen.push(visibleLines); return { line: '' }; }
  };
  await withRuntimeHarness({ ...c, createSummarizationDriverFn: () => driver }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(10);
    runtime.addLine('Already under review.', { source: 'ai', paced: true });
    ctx.state.transcriptChunks = [{ text: 'More speech to send along.', at: Date.now() - 30000, mode: 'speaker' }];
    await runtime.summarizeCurrentText(undefined, { settleMs: 0 });
    assert.deepEqual(seen[0], ['Already under review.']);
  });
});

test('operator edits to the waiting bucket are recorded and respect in-flight text', async () => {
  const c = clock();
  await withRuntimeHarness({
    ...c,
    stateOverrides: {
      recordingEnabled: true,
      recordingSessionId: 's',
      recordingQueue: [],
      recordingOk: null,
      transcriptChunks: [
        { text: 'Sending now.', at: 100, mode: 'speaker' },
        { text: 'Fix me.', at: 200, mode: 'speaker' },
        { text: 'Drop me.', at: 300, mode: 'speaker' }
      ],
      inFlightChunks: [{ text: 'Sending now.', at: 100 }]
    }
  }, async ({ ctx, runtime }) => {
    const [sending, fix, drop] = ctx.state.transcriptChunks;
    assert.equal(runtime.removeWaitingChunk(sending), false);
    assert.equal(runtime.editWaitingChunk(sending, 'Nope.'), false);

    assert.equal(runtime.editWaitingChunk(fix, ' Fixed. '), true);
    assert.equal(runtime.removeWaitingChunk(drop), true);
    assert.deepEqual(ctx.state.transcriptChunks.map((chunk) => chunk.text), ['Sending now.', 'Fixed.']);

    assert.equal(runtime.discardAllWaiting(), 1);
    assert.deepEqual(ctx.state.transcriptChunks.map((chunk) => chunk.text), ['Sending now.']);

    const recorded = ctx.state.recordingQueue.filter((r) => r.t.startsWith('chunk-'));
    assert.deepEqual(recorded.map((r) => [r.t, r.via ?? null]), [
      ['chunk-edit', null], ['chunk-remove', 'remove'], ['chunk-remove', 'discard-all']
    ]);
    assert.equal(recorded[0].before, 'Fix me.');
    assert.equal(recorded[0].after, 'Fixed.');
  });
});

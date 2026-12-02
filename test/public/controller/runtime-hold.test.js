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
    c.advance(20000);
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

// --- Clear, reject undo, ordering, Hold TV, records ---

import { REJECT_UNDO_MS } from '../../../public/services/card-hold.js';
import { SENTENCE_END_SILENCE_MS } from '../../../public/controller/runtime.js';

const recordingState = () => ({ recordingEnabled: true, recordingSessionId: 's', recordingQueue: [], recordingOk: null });

test('Clear drops a held card even when the wall is empty, and records it', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c, stateOverrides: recordingState() }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(3);
    runtime.addLine('Held while the wall is empty.', { source: 'ai', paced: true });
    runtime.clearLines();
    runtime.clearLines();

    assert.deepEqual(runtime.holdState().cards, []);
    const dropped = ctx.state.recordingQueue.find((r) => r.t === 'card-reject');
    assert.equal(dropped.via, 'clear');
    assert.equal(dropped.text, 'Held while the wall is empty.');
    assert.match(ctx.dom.railNote.textContent, /1 held card/);
    c.advance(10000);
    assert.deepEqual(texts(ctx), []);
  });
});

test('Clear with cards on the wall mentions the held ones too', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ ctx, runtime }) => {
    runtime.addLine('On the wall.', { speaker: '' });
    runtime.setHoldSeconds(3);
    runtime.addLine('Held.', { source: 'ai', paced: true });
    runtime.clearLines();
    runtime.clearLines();
    assert.match(ctx.dom.railNote.textContent, /Cleared 1 line and 1 held card/);
  });
});

async function heldWithHistory(runtime, ctx, line) {
  ctx.state.transcriptChunks = [{ text: 'Somebody said something worth a card.', at: Date.now() - 30000, mode: 'speaker' }];
  await runtime.summarizeCurrentText(undefined, { settleMs: 0 });
  assert.equal(ctx.state.summaryHistory.at(-1).shown, line);
}

test('reject is recorded with via reject, and Undo puts the card back at the head with a fresh hold time', async () => {
  const c = clock();
  const driver = { id: 'openai', summarize: async () => ({ line: 'A card the model wrote.' }) };
  await withRuntimeHarness({
    ...c, createSummarizationDriverFn: () => driver,
    stateOverrides: { ...recordingState(), summaryHistory: [{ spoken: 'earlier', shown: 'Earlier card.', at: Date.now() }] }
  }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(3);
    await heldWithHistory(runtime, ctx, 'A card the model wrote.');
    runtime.addLine('Second.', { source: 'ai', paced: true });
    assert.equal(ctx.state.summaryHistory.length, 2);

    runtime.rejectHeld();
    assert.deepEqual(ctx.state.summaryHistory.map((t) => t.shown), ['Earlier card.']);
    assert.equal(runtime.holdState().rejected, 'A card the model wrote.');
    assert.equal(ctx.state.recordingQueue.find((r) => r.t === 'card-reject').via, 'reject');

    c.advance(2000);
    assert.equal(runtime.undoReject(), true);
    assert.deepEqual(runtime.holdState().cards, ['A card the model wrote.', 'Second.']);
    assert.equal(runtime.holdState().remainingMs, 3000);
    assert.deepEqual(ctx.state.summaryHistory.map((t) => t.shown), ['Earlier card.', 'A card the model wrote.']);
    assert.equal(ctx.state.recordingQueue.find((r) => r.t === 'card-reject-undo').text, 'A card the model wrote.');
    assert.equal(runtime.undoReject(), false, 'one undo per reject');
  });
});

test('only the most recent reject can be taken back, and only for six seconds', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ runtime }) => {
    runtime.setHoldSeconds(10);
    runtime.addLine('First.', { source: 'ai', paced: true });
    runtime.addLine('Second.', { source: 'ai', paced: true });
    runtime.rejectHeld();
    runtime.rejectHeld();
    assert.equal(runtime.holdState().rejected, 'Second.');
    runtime.undoReject();
    assert.deepEqual(runtime.holdState().cards, ['Second.']);

    runtime.rejectHeld();
    c.advance(REJECT_UNDO_MS);
    assert.equal(runtime.holdState().rejected, null);
    assert.equal(runtime.undoReject(), false);
  });
});

async function threeHeld(runtime) {
  runtime.setHoldSeconds(10);
  runtime.addLine('One.', { source: 'ai', paced: true });
  runtime.addLine('Two.', { source: 'ai', paced: true });
  runtime.addLine('Three.', { source: 'ai', paced: true });
}

test('a header while cards are held delivers every held card first, in order, once', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ ctx, runtime }) => {
    await threeHeld(runtime);
    runtime.addLine('Next: the choir', { source: 'manual', isHeader: true, speaker: '' });
    c.advance(30000);
    assert.deepEqual(texts(ctx), ['One.', 'Two.', 'Three.', 'Next: the choir']);
    assert.equal(runtime.holdState().cards.length, 0);
  });
});

test('a plain manual line still goes straight out without flushing the held cards', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ ctx, runtime }) => {
    await threeHeld(runtime);
    runtime.addLine('Typed.', { speaker: '' });
    assert.deepEqual(texts(ctx), ['Typed.']);
    assert.equal(runtime.holdState().cards.length, 3);
  });
});

test('Stop while cards are held delivers every one, in order, once', async () => {
  const c = clock();
  await withRuntimeHarness({
    ...c, createSummarizationDriverFn: () => ({ id: 'openai', summarize: async () => ({ line: '' }) })
  }, async ({ ctx, runtime }) => {
    await threeHeld(runtime);
    runtime.setHoldTv(true);
    await runtime.stopListening();
    c.advance(30000);
    assert.deepEqual(texts(ctx), ['One.', 'Two.', 'Three.']);
  });
});

test('a mode change while cards are held delivers every one, in order, once', async () => {
  const c = clock();
  await withRuntimeHarness({
    ...c, createSummarizationDriverFn: () => ({ id: 'openai', summarize: async () => ({ line: '' }) })
  }, async ({ ctx, runtime }) => {
    await threeHeld(runtime);
    await runtime.setMode('prayer');
    c.advance(30000);
    assert.deepEqual(texts(ctx), ['One.', 'Two.', 'Three.']);
  });
});

test('a speaker change while cards are held delivers them first; retyping the same name does not', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c, stateOverrides: { speakerName: 'Sam' } }, async ({ ctx, runtime }) => {
    await threeHeld(runtime);
    runtime.setSpeakerName('Sam');
    assert.equal(runtime.holdState().cards.length, 3);
    runtime.setSpeakerName('Alex');
    c.advance(30000);
    assert.deepEqual(texts(ctx), ['One.', 'Two.', 'Three.']);
  });
});

test('Send now while cards are held delivers every one, in order, once', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ ctx, runtime }) => {
    await threeHeld(runtime);
    await runtime.sendNow();
    c.advance(30000);
    assert.deepEqual(texts(ctx), ['One.', 'Two.', 'Three.']);
  });
});

test('an unchanged edit of a multi-card entry delivers the same cards; a changed one is one card', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c, stateOverrides: recordingState() }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(10);
    runtime.addLine('Card one.\nCard two.\nCard three.', { source: 'ai', paced: true });
    runtime.beginHeldEdit();
    runtime.commitHeldEdit('Card one.\nCard two.\nCard three.');
    c.advance(30000);
    assert.deepEqual(texts(ctx), ['Card one.', 'Card two.', 'Card three.']);
    assert.equal(ctx.state.recordingQueue.some((r) => r.t === 'card-hold-edit'), false);
  });
  const c2 = clock();
  await withRuntimeHarness({ ...c2 }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(10);
    runtime.addLine('Card one.\nCard two.', { source: 'ai', paced: true });
    runtime.beginHeldEdit();
    runtime.commitHeldEdit('Card one.\nCard two, fixed.');
    c2.advance(30000);
    assert.deepEqual(texts(ctx), ['Card one. Card two, fixed.']);
  });
});

test('Discard held drops every held card, records each, and reaches the next prompt as never shown', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c, stateOverrides: recordingState() }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(3);
    runtime.setHoldTv(true);
    runtime.addLine('One.', { source: 'ai', paced: true, historyTurn: { shown: 'One.' } });
    runtime.addLine('Two.', { source: 'ai', paced: true });
    assert.equal(runtime.discardHeld(), 2);
    assert.deepEqual(runtime.holdState().cards, []);
    const records = ctx.state.recordingQueue.filter((r) => r.t === 'card-reject');
    assert.deepEqual(records.map((r) => [r.text, r.via]), [['One.', 'discard-held'], ['Two.', 'discard-held']]);
    c.advance(30000);
    assert.deepEqual(texts(ctx), []);
  });
});

test('TV connection changes are recorded and drive the Ready check row state', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c, stateOverrides: recordingState() }, async ({ ctx, runtime }) => {
    runtime.noteTvConnection(true);
    runtime.noteTvConnection(false);
    const kinds = ctx.state.recordingQueue.map((r) => r.t).filter((t) => t.startsWith('output-'));
    assert.deepEqual(kinds, ['output-connect', 'output-disconnect']);
    assert.equal(ctx.state.tvEverConnected, true);
    assert.equal(ctx.state.tvConnected, false);
  });
});

test('a font size change re-pins the wall to the newest card', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ ctx, elements, runtime }) => {
    Object.assign(elements.transcriptViewport, { scrollTop: 0, clientHeight: 600, scrollHeight: 1500 });
    ctx.state.stickToBottom = false;
    runtime.setFontSize(90);
    assert.equal(elements.transcriptViewport.scrollTop, 900);
    assert.equal(ctx.state.stickToBottom, true);
  });
});

// The silence timer must leave a chunk alone while the board is editing it.
function silenceClock() {
  let now = 1000;
  const scheduled = [];
  return {
    nowFn: () => now,
    setTimeoutFn: (callback, delay) => { const id = { callback, delay }; scheduled.push(id); return id; },
    clearTimeoutFn: (id) => { const i = scheduled.indexOf(id); if (i !== -1) scheduled.splice(i, 1); },
    step(ms) {
      now += ms;
      const i = scheduled.findIndex((item) => item.delay === 500);
      if (i !== -1) scheduled.splice(i, 1)[0].callback();
    }
  };
}

test('the sentence-end period is not added to a chunk while its edit box is open', async () => {
  const k = silenceClock();
  const driver = { id: 'browser', label: 'Browser', isLive: true, async start() {}, async stop() {}, setMode() {} };
  await withRuntimeHarness({
    createTranscriptionDriverFn: () => driver,
    createSummarizationDriverFn: () => ({ id: 'openai', summarize: async () => ({ line: '' }) }),
    ...k
  }, async ({ ctx, runtime }) => {
    await runtime.startListening();
    runtime.handleTranscriptEvent({ type: 'final', text: 'Brother Ashcrof spoke' });
    ctx.state.waitingEditAt = ctx.state.transcriptChunks[0].at;
    for (let i = 0; i < SENTENCE_END_SILENCE_MS / 500 + 2; i += 1) k.step(500);
    assert.equal(ctx.state.transcriptChunks[0].text, 'Brother Ashcrof spoke');

    ctx.state.waitingEditAt = null;
    k.step(500);
    assert.equal(ctx.state.transcriptChunks[0].text, 'Brother Ashcrof spoke.');
  });
});

test('a refused waiting-block edit says so on the rail', async () => {
  const c = clock();
  await withRuntimeHarness({
    ...c,
    stateOverrides: {
      transcriptChunks: [{ text: 'Out the door.', at: 100, mode: 'speaker' }],
      inFlightChunks: [{ text: 'Out the door.', at: 100 }]
    }
  }, async ({ ctx, runtime }) => {
    assert.equal(runtime.editWaitingChunk({ at: 100, text: 'Out the door.' }, 'Changed.'), false);
    assert.match(ctx.dom.railNote.textContent, /already sent/);
  });
});

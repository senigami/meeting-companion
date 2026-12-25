import test from 'node:test';
import assert from 'node:assert/strict';

import { withRuntimeHarness } from './runtime-test-helpers.js';
import { buildWallSnapshot } from '../../../public/services/wall-channel.js';

// Timers the test moves by hand; nowFn follows them.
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

const quietDriver = { id: 'browser', async start() {}, async stop() {}, setMode() {} };

function recordingSummarizer(seen, line = 'A card.') {
  return { id: 'openai', summarize: async (args) => { seen.push(args); return { line }; } };
}

test('moving the update speed sets the interval for the next period and clearing it brings the reading-pace value back', async () => {
  await withRuntimeHarness({
    createTranscriptionDriverFn: () => quietDriver,
    createSummarizationDriverFn: () => recordingSummarizer([]),
    stateOverrides: { summaryIntervalSeconds: 20, autoIntervalSeconds: 20, summaryMaxWords: 10 }
  }, async ({ ctx, elements, runtime }) => {
    await runtime.startListening();
    assert.equal(elements.railTranscriptProgressFill.style.transitionDuration, '20s');
    const loopBefore = ctx.state.loopHandle;

    runtime.setSpeedOverride(12);
    assert.equal(ctx.state.speedOverrideSeconds, 12);
    assert.equal(ctx.state.summaryIntervalSeconds, 12);
    assert.equal(ctx.state.pacing.source, 'override');
    assert.equal(elements.railTranscriptProgressFill.style.transitionDuration, '12s', 'the live loop moved to the new interval');
    assert.notEqual(ctx.state.loopHandle, loopBefore);
    assert.equal(elements.summaryIntervalInput.disabled, false);
    assert.equal(elements.summaryIntervalValue.textContent, '12s');

    runtime.setSpeedOverride(null);
    assert.equal(ctx.state.speedOverrideSeconds, null);
    assert.equal(ctx.state.summaryIntervalSeconds, 20, 'clearing the speed returns to the reading-pace interval');
    assert.equal(ctx.state.pacing.source, 'auto');
    assert.equal(elements.summaryIntervalValue.textContent, '20s');
    assert.equal(elements.railTranscriptProgressFill.style.transitionDuration, '20s');
    clearInterval(ctx.state.loopHandle);
  });
});

test('the speed override is saved as a setting, and Auto saves as empty', async () => {
  await withRuntimeHarness({
    createSummarizationDriverFn: () => recordingSummarizer([]),
    stateOverrides: { summaryIntervalSeconds: 20, autoIntervalSeconds: 20, summaryMaxWords: 10 },
    localStorageValues: {}
  }, async ({ runtime }) => {
    runtime.setSpeedOverride(9);
    assert.equal(globalThis.localStorage.getItem('speedOverrideSeconds'), '9');
    runtime.setSpeedOverride(null);
    assert.equal(globalThis.localStorage.getItem('speedOverrideSeconds'), '');
    runtime.setPrayerInterval(15);
    assert.equal(globalThis.localStorage.getItem('prayerIntervalSeconds'), '15');
  });
});

test('a shorter update speed sends a smaller word limit to the summarizer, from the one pacing function', async () => {
  const seen = [];
  const c = clock();
  await withRuntimeHarness({
    ...c,
    createSummarizationDriverFn: () => recordingSummarizer(seen),
    stateOverrides: {
      summaryIntervalSeconds: 28, autoIntervalSeconds: 28, summaryMaxWords: 14,
      readingPaceProfile: { medianWpm: 60 }
    }
  }, async ({ ctx, runtime }) => {
    const send = async (text) => {
      ctx.state.transcriptChunks = [{ text, at: c.nowFn() - 30000, mode: 'speaker' }];
      ctx.state.lastSentText = '';
      await runtime.summarizeCurrentText();
    };
    await send('First bucket of speech that is longer than any card, and it goes on a while.');
    runtime.setSpeedOverride(8);
    await send('Second bucket of speech that is longer than any card, and it goes on a while.');
    runtime.setSpeedOverride(5);
    await send('Third bucket of speech that is longer than any card, and it goes on a while.');

    assert.deepEqual(seen.map((call) => call.maxWords), [14, 8, 5]);
  });
});

test('a speed change applies to the next bucket, never to one already in flight', async () => {
  const seen = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const driver = {
    id: 'openai',
    summarize: async (args) => {
      seen.push(args.maxWords);
      if (seen.length === 1) await gate;
      return { line: 'A card.' };
    }
  };
  const c = clock();
  await withRuntimeHarness({
    ...c,
    createSummarizationDriverFn: () => driver,
    stateOverrides: {
      summaryIntervalSeconds: 28, autoIntervalSeconds: 28, summaryMaxWords: 14,
      readingPaceProfile: { medianWpm: 60 }
    }
  }, async ({ ctx, runtime }) => {
    ctx.state.transcriptChunks = [{ text: 'A long enough stretch of speech that needs the summarizer to run.', at: c.nowFn() - 30000, mode: 'speaker' }];
    const inFlight = runtime.summarizeCurrentText();
    runtime.setSpeedOverride(5);
    release();
    await inFlight;
    assert.deepEqual(seen, [14], 'the call already made kept the limit it was made with');

    ctx.state.transcriptChunks = [{ text: 'The next stretch of speech, which should use the new limit when it is sent.', at: c.nowFn() - 30000, mode: 'speaker' }];
    ctx.state.lastSentText = '';
    await runtime.summarizeCurrentText();
    assert.deepEqual(seen, [14, 5]);
  });
});

test('prayer runs on its own interval with a shorter word limit, and leaving prayer restores the main speed', async () => {
  const seen = [];
  const c = clock();
  await withRuntimeHarness({
    ...c,
    createTranscriptionDriverFn: () => quietDriver,
    createSummarizationDriverFn: () => recordingSummarizer(seen),
    stateOverrides: {
      summaryIntervalSeconds: 20, autoIntervalSeconds: 20, summaryMaxWords: 14,
      readingPaceProfile: { medianWpm: 60 }
    }
  }, async ({ ctx, runtime }) => {
    await runtime.startListening();
    await runtime.setMode('prayer');
    assert.equal(ctx.state.summaryIntervalSeconds, 14, 'prayer default is 14 seconds');
    assert.equal(ctx.state.pacing.source, 'prayer');

    runtime.setPrayerInterval(12);
    assert.equal(ctx.state.summaryIntervalSeconds, 12);
    runtime.setPrayerInterval(99);
    assert.equal(ctx.state.prayerIntervalSeconds, 20, 'clamped to 20');
    runtime.setPrayerInterval(1);
    assert.equal(ctx.state.prayerIntervalSeconds, 5, 'clamped to 5');

    ctx.state.transcriptChunks = [{ text: 'Heavenly Father we thank thee for this day and for all of the people here.', at: c.nowFn() - 30000, mode: 'prayer' }];
    await runtime.summarizeCurrentText();
    const prayerWords = seen.at(-1).maxWords;
    assert.ok(prayerWords < 14, `prayer limit ${prayerWords} is shorter than the speaker limit`);

    await runtime.setMode('speaker');
    assert.equal(ctx.state.summaryIntervalSeconds, 20, 'back to the reading-pace interval');
    clearInterval(ctx.state.loopHandle);
  });
});

test('the word limit comes from the bucket\'s own mode at drain time, not the mode selected now', async () => {
  const seen = [];
  const c = clock();
  await withRuntimeHarness({
    ...c,
    createSummarizationDriverFn: () => recordingSummarizer(seen),
    stateOverrides: {
      mode: 'speaker', summaryIntervalSeconds: 20, autoIntervalSeconds: 20, summaryMaxWords: 20,
      readingPaceProfile: { medianWpm: 60 }
    }
  }, async ({ ctx, runtime }) => {
    ctx.state.transcriptChunks = [{ text: 'Heavenly Father we thank thee for this day and for all of the people here.', at: c.nowFn() - 30000, mode: 'prayer' }];
    await runtime.summarizeCurrentText();
    assert.equal(seen[0].mode, 'prayer');
    assert.equal(seen[0].maxWords, runtime.pacingForMode('prayer').maxWords);
    assert.notEqual(seen[0].maxWords, 20);
  });
});

test('in prayer mode a final chunk ending in amen drains at once, without waiting for the timer or the settle', async () => {
  const seen = [];
  const c = clock();
  await withRuntimeHarness({
    ...c,
    createSummarizationDriverFn: () => recordingSummarizer(seen),
    stateOverrides: { mode: 'prayer', listening: true, summaryIntervalSeconds: 8, autoIntervalSeconds: 20, summaryMaxWords: 14 }
  }, async ({ ctx, runtime }) => {
    runtime.handleTranscriptEvent({ type: 'final', text: 'We are grateful for this day' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(seen.length, 0, 'an ordinary chunk waits for the tick');

    runtime.handleTranscriptEvent({ type: 'final', text: 'in the name of Jesus Christ, Amen' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(seen.length, 1, 'the amen drained the whole prayer');
    assert.match(seen[0].recentTranscript, /grateful for this day in the name of Jesus Christ, Amen/);
    assert.deepEqual(ctx.state.transcriptChunks, []);
  });
});

test('amen outside prayer mode, or while paused, does not trigger an early drain', async () => {
  for (const overrides of [{ mode: 'speaker' }, { mode: 'prayer', paused: true }]) {
    const seen = [];
    const c = clock();
    await withRuntimeHarness({
      ...c,
      createSummarizationDriverFn: () => recordingSummarizer(seen),
      stateOverrides: { listening: true, summaryIntervalSeconds: 8, autoIntervalSeconds: 20, summaryMaxWords: 14, ...overrides }
    }, async ({ runtime }) => {
      runtime.handleTranscriptEvent({ type: 'final', text: 'in the name of Jesus Christ amen' });
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(seen.length, 0, JSON.stringify(overrides));
    });
  }
});

const FAST_SPEECH = 'we drove out to the lake on saturday and um everyone brought a sandwich and the kids swam until dark';

function splitHarness(extra = {}) {
  const seen = [];
  const c = clock();
  const options = {
    ...c,
    createSummarizationDriverFn: () => recordingSummarizer(seen),
    stateOverrides: {
      mode: 'speaker', listening: true, transcriptionSource: 'browser', recordingEnabled: true,
      // A live loop owns the recording drain, so nothing flushes the queue under the assertions.
      recordingQueue: [], loopHandle: 1,
      summaryIntervalSeconds: 5, autoIntervalSeconds: 5, summaryMaxWords: 14, ...extra
    }
  };
  return { seen, c, options };
}

function growInterim(runtime, c, text, steps = 6, stepMs = 1000) {
  const words = text.split(' ');
  for (let i = 1; i <= steps; i += 1) {
    runtime.handleTranscriptEvent({ type: 'partial', text: words.slice(0, Math.ceil((words.length * i) / steps)).join(' ') });
    c.advance(stepMs);
  }
}

test('with only interim text at the end of a period, the head is cut at the filler after the settle wait', async () => {
  const { seen, c, options } = splitHarness();
  await withRuntimeHarness(options, async ({ ctx, runtime }) => {
    growInterim(runtime, c, FAST_SPEECH);
    // Text changed a second ago: the cut waits for it to stop changing.
    assert.equal(runtime.checkInterimSplit(), false);
    assert.equal(ctx.state.transcriptChunks.length, 0);
    c.advance(2000);
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(ctx.state.transcriptChunks.length, 0, 'the head was sent, so it left the bucket');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].recentTranscript, 'we drove out to the lake on saturday and um');
    assert.equal(ctx.state.transcriptPreview, 'everyone brought a sandwich and the kids swam until dark');
  });
});

test('the final that follows is trimmed to what was not sent, so no word is sent twice or lost', async () => {
  const { seen, c, options } = splitHarness();
  await withRuntimeHarness(options, async ({ ctx, runtime }) => {
    growInterim(runtime, c, FAST_SPEECH);
    runtime.checkInterimSplit();
    c.advance(2000);
    await new Promise((resolve) => setImmediate(resolve));

    runtime.handleTranscriptEvent({ type: 'final', text: 'We drove out to the lake on Saturday and, um, everyone brought a sandwich and the kids swam until dark.' });
    assert.deepEqual(ctx.state.transcriptChunks.map((chunk) => chunk.text), ['everyone brought a sandwich and the kids swam until dark.']);
    assert.equal(ctx.state.transcriptPreview, '');

    const sent = [seen[0].recentTranscript, ctx.state.transcriptChunks[0].text].join(' ').toLowerCase().replace(/[^a-z ]/g, '').split(/\s+/);
    assert.deepEqual(sent, FAST_SPEECH.split(' '));
  });
});

test('a final whose head grew after the cut is kept whole, so no word is lost', async () => {
  const { seen, c, options } = splitHarness();
  await withRuntimeHarness(options, async ({ ctx, runtime }) => {
    growInterim(runtime, c, FAST_SPEECH.replace('drove out', 'drove'));
    runtime.checkInterimSplit();
    c.advance(2000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(seen.length, 1);

    runtime.handleTranscriptEvent({ type: 'final', text: 'We drove out to the lake on Saturday and um everyone brought a sandwich and the kids swam until dark.' });
    const rest = ctx.state.transcriptChunks.map((chunk) => chunk.text).join(' ');
    // "drove" grew to "drove out" inside the sent head, so the final is kept whole: a repeat, no loss.
    assert.match(rest, /drove out to the lake/i);
    assert.match(rest, /sandwich/);
  });
});

test('an interim-split record is written beside the head chunk and carries no extra text', async () => {
  const { c, options } = splitHarness();
  await withRuntimeHarness(options, async ({ ctx, runtime }) => {
    growInterim(runtime, c, FAST_SPEECH);
    runtime.checkInterimSplit();
    c.advance(2000);
    await new Promise((resolve) => setImmediate(resolve));

    const split = ctx.state.recordingQueue.find((record) => record.t === 'interim-split');
    assert.ok(split, 'a split record was queued');
    assert.deepEqual(Object.keys(split).sort(), ['at', 'reason', 't', 'words']);
    assert.equal(split.reason, 'filler');
    assert.equal(split.words, 10);
    const chunk = ctx.state.recordingQueue.find((record) => record.t === 'chunk');
    assert.equal(chunk.text, 'we drove out to the lake on saturday and um');
  });
});

test('nothing is cut when finals are waiting, when the interim is short, or under another recognizer', async () => {
  for (const [name, extra, prepare] of [
    ['a final is waiting', {}, (ctx, c) => { ctx.state.transcriptChunks = [{ text: 'Waiting final text.', at: c.nowFn(), mode: 'speaker' }]; }],
    ['not the browser recognizer', { transcriptionSource: 'openai' }, () => {}],
    ['paused', { paused: true }, () => {}]
  ]) {
    const { seen, c, options } = splitHarness(extra);
    await withRuntimeHarness(options, async ({ ctx, runtime }) => {
      growInterim(runtime, c, FAST_SPEECH);
      prepare(ctx, c);
      c.advance(3000);
      assert.equal(runtime.checkInterimSplit(), false, name);
      c.advance(3000);
      assert.equal(seen.length, 0, name);
      assert.ok(!ctx.state.recordingQueue.some((record) => record.t === 'interim-split'), name);
    });
  }

  const { seen, c, options } = splitHarness();
  await withRuntimeHarness(options, async ({ runtime }) => {
    growInterim(runtime, c, 'just a few words here', 3);
    c.advance(3000);
    assert.equal(runtime.checkInterimSplit(), false);
    assert.equal(seen.length, 0);
  });
});

test('nothing is cut until the interim has been growing for a whole interval', async () => {
  const { seen, c, options } = splitHarness({ summaryIntervalSeconds: 30, autoIntervalSeconds: 30 });
  await withRuntimeHarness(options, async ({ runtime }) => {
    growInterim(runtime, c, FAST_SPEECH, 6, 1000);
    c.advance(3000);
    assert.equal(runtime.checkInterimSplit(), false);
    assert.equal(seen.length, 0);
  });
});

test('a final with no earlier cut goes into the bucket whole, exactly as before', async () => {
  const { c, options } = splitHarness();
  await withRuntimeHarness(options, async ({ ctx, runtime }) => {
    growInterim(runtime, c, 'we drove out to the lake', 2);
    runtime.handleTranscriptEvent({ type: 'final', text: 'We drove out to the lake.' });
    assert.deepEqual(ctx.state.transcriptChunks.map((chunk) => chunk.text), ['We drove out to the lake.']);
  });
});

test('showing a video holds cards and puts the video in the TV snapshot, and Back releases only a hold the video set', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c, stateOverrides: { recordingEnabled: true, recordingQueue: [], loopHandle: 1 } }, async ({ ctx, runtime }) => {
    runtime.setHoldSeconds(0);
    runtime.showVideo({ label: 'Conference talk', url: 'https://example.org/media/talk.mp4?token=secret' });
    assert.equal(runtime.holdState().held, true);
    assert.deepEqual(runtime.videoState(), { label: 'Conference talk', turnedOnHold: true, direct: true, frame: false });
    assert.deepEqual(buildWallSnapshot(ctx.state, { sessionId: 's', rev: 1 }).media, {
      type: 'video', url: 'https://example.org/media/talk.mp4?token=secret', label: 'Conference talk'
    });

    runtime.addLine('Held behind the video.', { source: 'ai', paced: true });
    assert.deepEqual(ctx.state.transcriptItems.map((item) => item.text), [], 'the card is held, not on the wall');

    assert.equal(runtime.hideVideo(), true);
    assert.equal(runtime.holdState().held, false, 'the hold the video set is released');
    assert.equal(runtime.videoState(), null);
    assert.equal(buildWallSnapshot(ctx.state, { sessionId: 's', rev: 2 }).media, null);
    assert.deepEqual(ctx.state.transcriptItems.map((item) => item.text), ['Held behind the video.']);
    assert.equal(runtime.hideVideo(), false, 'a second Back does nothing');
  });
});

test('a hold the operator had already set stays on after the video ends', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ runtime }) => {
    runtime.setHoldTv(true);
    runtime.showVideo({ label: 'Talk', url: 'https://example.org/page' });
    assert.equal(runtime.videoState().turnedOnHold, false);
    runtime.hideVideo();
    assert.equal(runtime.holdState().held, true, 'Back to cards must not undo the operator\'s own Hold TV');
  });
});

test('a website holds cards and rides the TV snapshot as a frame, with a YouTube watch link turned into its embed address', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ ctx, runtime }) => {
    runtime.showVideo({ label: 'Church site', url: 'https://example.org/page' });
    assert.equal(runtime.videoState().direct, true, 'the TV page stays here and keeps answering');
    const snapshot = buildWallSnapshot(ctx.state, { sessionId: 's', rev: 1 });
    assert.equal(snapshot.media, null);
    assert.deepEqual(snapshot.frame, { url: 'https://example.org/page', label: 'Church site' });
    assert.equal(runtime.holdState().held, true);

    runtime.hideVideo();
    runtime.showVideo({ label: 'Talk', url: 'https://www.youtube.com/watch?v=abcdefghijk' });
    assert.equal(buildWallSnapshot(ctx.state, { sessionId: 's', rev: 2 }).frame.url, 'https://www.youtube.com/embed/abcdefghijk');
    assert.equal(ctx.state.videoShowing.label, 'Talk');
    runtime.hideVideo();
    assert.equal(buildWallSnapshot(ctx.state, { sessionId: 's', rev: 3 }).frame, null);
  });
});

test('video-show and video-hide are recorded with the label only, never the address', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c, stateOverrides: { recordingEnabled: true, recordingQueue: [], loopHandle: 1 } }, async ({ ctx, runtime }) => {
    runtime.showVideo({ label: 'Sign talk', url: 'https://example.org/a.mp4?token=secret-value' });
    runtime.hideVideo();
    const records = ctx.state.recordingQueue.filter((record) => record.t.startsWith('video-'));
    assert.deepEqual(records.map((record) => record.t), ['video-show', 'video-hide']);
    assert.equal(records[0].label, 'Sign talk');
    assert.doesNotMatch(JSON.stringify(records), /secret-value|example\.org/);
  });
});

test('changing the summary style is saved and a mid-session change gets its own header', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c, stateOverrides: { recordingEnabled: true, recordingQueue: [], loopHandle: 1, summaryStyle: 'standard', summaryMaxWords: 14 } }, async ({ ctx, runtime }) => {
    runtime.addLine('First card.', { source: 'manual' });
    const firstHeader = ctx.state.recordingQueue.find((record) => record.t === 'header');
    assert.equal(firstHeader.summaryStyle, 'standard');

    runtime.setSummaryStyle('simple');
    assert.equal(ctx.state.summaryStyle, 'simple');
    assert.equal(globalThis.localStorage.getItem('summaryStyle'), 'simple');
    const headers = ctx.state.recordingQueue.filter((record) => record.t === 'header');
    assert.equal(headers.length, 2);
    assert.equal(headers[1].summaryStyle, 'simple');
    assert.notEqual(headers[1].promptHash, headers[0].promptHash);

    runtime.setSummaryStyle('nonsense');
    assert.equal(ctx.state.summaryStyle, 'simple', 'an unknown style changes nothing');
  });
});

test('the chosen summary style travels with every summarize call', async () => {
  const seen = [];
  const c = clock();
  await withRuntimeHarness({
    ...c,
    createSummarizationDriverFn: () => recordingSummarizer(seen),
    stateOverrides: { summaryStyle: 'simple', summaryMaxWords: 14, summaryIntervalSeconds: 20, autoIntervalSeconds: 20 }
  }, async ({ ctx, runtime }) => {
    ctx.state.transcriptChunks = [{ text: 'Some speech that is long enough to need a summary from the model here.', at: c.nowFn() - 30000, mode: 'speaker' }];
    await runtime.summarizeCurrentText();
    assert.equal(seen[0].summaryStyle, 'simple');
  });
});

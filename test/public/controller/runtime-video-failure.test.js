import test from 'node:test';
import assert from 'node:assert/strict';

import { createElement, withRuntimeHarness } from './runtime-test-helpers.js';
import { describeTvStatus, tvIsShowingVideo } from '../../../public/controller/controller-board.js';
import { buildWallSnapshot } from '../../../public/services/wall-channel.js';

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

const MP4 = 'https://cdn.example.org/media/talk.mp4';

test('a video that could not play stops being "showing", says so, and releases the hold the video set', async () => {
  await withRuntimeHarness({ ...clock(), stateOverrides: { recordingEnabled: true, recordingQueue: [], loopHandle: 1 } }, async ({ ctx, runtime }) => {
    runtime.showVideo({ label: 'Conference talk', url: MP4 });
    assert.equal(runtime.holdState().held, true);

    assert.equal(runtime.videoFailed('The video could not play on the TV.'), true);
    assert.equal(runtime.videoState(), null);
    assert.equal(runtime.holdState().held, false, 'the video\'s own hold is given back');
    assert.equal(ctx.state.videoNotice, 'The video could not play on the TV.');
    assert.equal(buildWallSnapshot(ctx.state, { sessionId: 's', rev: 1 }).media, null, 'the TV is told to drop the player');
    assert.ok(ctx.state.recordingQueue.some((record) => record.t === 'video-hide'));
  });
});

test('a failed video never releases a hold the operator set', async () => {
  await withRuntimeHarness({ ...clock() }, async ({ runtime }) => {
    runtime.setHoldTv(true);
    runtime.showVideo({ label: 'Conference talk', url: MP4 });
    runtime.videoFailed();
    assert.equal(runtime.holdState().held, true);
  });
});

test('videoFailed with nothing showing does nothing, and the next video clears the old notice', async () => {
  await withRuntimeHarness({ ...clock() }, async ({ ctx, runtime }) => {
    assert.equal(runtime.videoFailed(), false);
    assert.equal(ctx.state.videoNotice || '', '');

    runtime.showVideo({ label: 'One', url: MP4 });
    runtime.videoFailed('It broke.');
    assert.equal(ctx.state.videoNotice, 'It broke.');
    runtime.showVideo({ label: 'Two', url: MP4 });
    assert.equal(ctx.state.videoNotice, '');
  });
});

test('the board counts a direct video as showing only while the TV page still answers, a page link regardless', () => {
  const direct = { label: 'x', direct: true };
  const page = { label: 'x', direct: false };
  assert.equal(tvIsShowingVideo({ connected: true, videoShowing: direct }), true);
  assert.equal(tvIsShowingVideo({ connected: false, videoShowing: direct }), false);
  assert.equal(tvIsShowingVideo({ connected: false, videoShowing: page }), true);
  assert.equal(tvIsShowingVideo({ connected: true, videoShowing: null }), false);
  assert.equal(describeTvStatus({ connected: false, videoShowing: direct }), 'TV window: not connected');
  assert.equal(describeTvStatus({ connected: true, videoShowing: direct }), 'TV is showing a video');
  assert.equal(describeTvStatus({ connected: false, videoShowing: page }), 'TV is showing a video');
});

function readyCheckHarness(extra = {}) {
  return {
    ...clock(),
    elementOverrides: {
      readyCheckDisplayDot: createElement(),
      readyCheckDisplayFix: createElement({ textContent: '', hidden: true })
    },
    stateOverrides: { tvEverConnected: true, tvConnected: true, ...extra }
  };
}

test('the Ready check TV row says the TV is showing a video while a page link video is up, never "open it again"', async () => {
  await withRuntimeHarness(readyCheckHarness(), async ({ elements, runtime }) => {
    runtime.showVideo({ label: 'Church site', url: 'https://example.org/watch?v=abc' });
    // About 6.5 seconds later the TV window, now on another site, stops answering.
    runtime.noteTvConnection(false);

    assert.equal(elements.readyCheckDisplayDot.classList.contains('is-ready'), true);
    assert.equal(elements.readyCheckDisplayFix.textContent, 'TV is showing a video');
    assert.equal(elements.readyCheckDisplayFix.hidden, false);
    assert.doesNotMatch(elements.readyCheckDisplayFix.textContent, /Open it again/);
  });
});

test('the Ready check TV row re-renders when the video starts and when it ends', async () => {
  await withRuntimeHarness(readyCheckHarness({ tvConnected: false }), async ({ elements, runtime }) => {
    runtime.noteTvConnection(false);
    assert.equal(elements.readyCheckDisplayDot.classList.contains('is-not-ready'), true, 'before: not connected');
    assert.match(elements.readyCheckDisplayFix.textContent, /Open it again/);

    runtime.showVideo({ label: 'Church site', url: 'https://example.org/watch?v=abc' });
    assert.equal(elements.readyCheckDisplayFix.textContent, 'TV is showing a video', 'redrawn by the video itself, with no connection change');

    runtime.hideVideo();
    assert.equal(elements.readyCheckDisplayDot.classList.contains('is-not-ready'), true, 'after: the real state again');
    assert.match(elements.readyCheckDisplayFix.textContent, /Open it again/);
  });
});

test('a direct video that reports nothing within 8 seconds is treated as failed, and only its own hold is released', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c, stateOverrides: { recordingQueue: [], recordingEnabled: true, loopHandle: 1 } }, async ({ ctx, runtime }) => {
    runtime.showVideo({ label: 'Talk', url: MP4 });
    c.advance(7999);
    assert.ok(runtime.videoState(), 'still waiting at 7.999 s');
    c.advance(1);
    assert.equal(runtime.videoState(), null);
    assert.equal(runtime.holdState().held, false, 'the video\'s own hold is released');
    assert.match(ctx.state.videoNotice, /did not start/);
  });
  const d = clock();
  await withRuntimeHarness({ ...d }, async ({ runtime }) => {
    runtime.setHoldTv(true);
    runtime.showVideo({ label: 'Talk', url: MP4 });
    d.advance(8000);
    assert.equal(runtime.videoState(), null);
    assert.equal(runtime.holdState().held, true, 'the operator\'s hold stays');
  });
});

test('a video that reports playing, or is ended by Back, is not failed later; a page link has no start timer', async () => {
  const c = clock();
  await withRuntimeHarness({ ...c }, async ({ runtime }) => {
    runtime.showVideo({ label: 'Talk', url: MP4 });
    runtime.videoPlaying();
    c.advance(20000);
    assert.ok(runtime.videoState(), 'it started, so it stays');
    runtime.hideVideo();

    runtime.showVideo({ label: 'Talk', url: MP4 });
    runtime.hideVideo();
    runtime.showVideo({ label: 'Church site', url: 'https://example.org/watch?v=abc' });
    c.advance(20000);
    assert.ok(runtime.videoState(), 'a page link is not timed');
  });
});

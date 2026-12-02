import test from 'node:test';
import assert from 'node:assert/strict';

import { bindControllerBoard, describeSpeed, describeTvStatus } from '../../../public/controller/controller-board.js';
import { TV_WINDOW_NAME } from '../../../public/services/sign-video.js';

function fakeElement(extra = {}) {
  const classes = new Set();
  const listeners = {};
  return {
    hidden: false,
    disabled: false,
    textContent: '',
    value: '',
    dataset: {},
    attributes: {},
    children: [],
    selectedIndex: 0,
    classList: {
      toggle(name, force) { if (force) classes.add(name); else classes.delete(name); },
      contains: (name) => classes.has(name)
    },
    addEventListener(type, fn) { listeners[type] = fn; },
    click() { listeners.click?.(); },
    setAttribute(name, value) { this.attributes[name] = value; },
    replaceChildren(...nodes) { this.children = nodes; },
    appendChild(node) { this.children.push(node); },
    ...extra
  };
}

const LINKS = [
  { label: 'Church site', url: 'https://example.org/watch?v=abc' },
  { label: 'Direct file', url: 'https://example.org/media/talk.mp4' }
];

function page({ links = LINKS, openResult = {} } = {}) {
  const ids = [
    'root', 'boardToggle', 'boardStatusSlot', 'boardTvStatus', 'boardSpeed', 'boardNextSend', 'boardSendNow', 'holdTv',
    'boardNextEmpty', 'boardNextCard', 'boardNextText', 'boardNextEdit', 'boardNextCountdown', 'boardNextQueue',
    'boardNextSendButton', 'boardNextEditButton', 'boardNextRejectButton', 'holdSecondsInput', 'holdSecondsValue',
    'boardWaitingList', 'boardWaitingEmpty', 'boardDiscardWaiting', 'railStatus',
    'boardSignVideo', 'boardSignVideoEmpty', 'boardSignVideoControls', 'boardSignVideoSelect',
    'boardSignVideoShow', 'boardSignVideoBack', 'boardSignVideoState'
  ];
  const elements = Object.fromEntries(ids.map((id) => [id, fakeElement()]));
  const opened = [];
  const calls = [];
  const ctx = {
    state: {
      transcriptChunks: [], inFlightChunks: [], transcriptPreview: '', paused: false,
      signVideoLinks: links, videoShowing: null,
      summaryIntervalSeconds: 20, pacing: { intervalSeconds: 20, maxWords: 10, source: 'auto' }
    }
  };
  const runtime = {
    holdState: () => ({ cards: [], remainingMs: null, editing: false, held: false, holdMs: 0 }),
    setHoldSeconds() {},
    setHoldTv: (on) => calls.push(['holdTv', on]),
    isTypingTarget: () => false,
    showVideo: ({ label, url }) => {
      calls.push(['show', label, url]);
      ctx.state.videoShowing = { label, turnedOnHold: true, direct: /\.mp4$/.test(url) };
    },
    hideVideo: () => {
      calls.push(['hide']);
      ctx.state.videoShowing = null;
      return true;
    }
  };
  const board = bindControllerBoard(ctx, runtime, {
    documentImpl: {
      getElementById: (id) => elements[id] || null,
      createElement: () => ({ value: '', textContent: '' }),
      addEventListener() {}
    },
    storage: { getItem: () => null, setItem() {}, removeItem() {} },
    setIntervalFn: () => 0,
    openWindow: (url, name, features) => {
      opened.push([url, name, features]);
      return openResult.blocked ? null : {};
    }
  });
  return { board, elements, ctx, opened, calls };
}

test('the status bar says which interval is in force and who decided it', () => {
  assert.equal(describeSpeed({ pacing: { intervalSeconds: 20, source: 'auto' } }), 'Cards every 20s (Auto)');
  assert.equal(describeSpeed({ pacing: { intervalSeconds: 9, source: 'override' } }), 'Cards every 9s (set by hand)');
  assert.equal(describeSpeed({ pacing: { intervalSeconds: 8, source: 'prayer' } }), 'Cards every 8s (prayer)');
  assert.equal(describeSpeed({ summaryIntervalSeconds: 14 }), 'Cards every 14s (Auto)');
  assert.equal(describeSpeed({}), '');
});

test('the board renders the interval in force in its status bar', () => {
  const { board, elements, ctx } = page();
  board.setTvConnected(true);
  assert.equal(elements.boardSpeed.textContent, 'Cards every 20s (Auto)');
  ctx.state.pacing = { intervalSeconds: 6, maxWords: 4, source: 'prayer' };
  ctx.onBoardChange();
  assert.equal(elements.boardSpeed.textContent, 'Cards every 6s (prayer)');
});

test('the TV status says it is showing a video, whatever the connection says', () => {
  assert.equal(describeTvStatus({ connected: true, videoShowing: false }), 'TV window: connected');
  assert.equal(describeTvStatus({ connected: false, videoShowing: false }), 'TV window: not connected');
  assert.equal(describeTvStatus({ connected: false, videoShowing: true }), 'TV is showing a video');
  assert.equal(describeTvStatus({ connected: true, videoShowing: true }), 'TV is showing a video');
});

test('saved links fill the Sign video list, and an empty list says where to add them', () => {
  const { board, elements } = page();
  board.setTvConnected(true);
  assert.deepEqual(elements.boardSignVideoSelect.children.map((option) => option.textContent), ['Church site', 'Direct file']);
  assert.equal(elements.boardSignVideoEmpty.hidden, true);

  const empty = page({ links: [] });
  empty.board.setTvConnected(true);
  assert.equal(empty.elements.boardSignVideoEmpty.hidden, false);
  assert.equal(empty.elements.boardSignVideoControls.hidden, true);
});

test('Show video navigates the named TV window to a web page link and tells the runtime', () => {
  const { board, elements, opened, calls, ctx } = page();
  board.setTvConnected(true);
  elements.boardSignVideoSelect.selectedIndex = 0;
  elements.boardSignVideoShow.click();

  assert.deepEqual(opened, [['https://example.org/watch?v=abc', TV_WINDOW_NAME, 'popup']]);
  assert.deepEqual(calls.at(-1), ['show', 'Church site', 'https://example.org/watch?v=abc']);
  assert.equal(elements.boardTvStatus.textContent, 'TV is showing a video');
  assert.equal(elements.boardSignVideoBack.hidden, false);
  assert.equal(elements.boardSignVideoShow.hidden, true);
  assert.match(elements.boardSignVideoState.textContent, /TV is showing a video: Church site/);
  assert.equal(ctx.state.videoShowing.label, 'Church site');
});

test('Back to cards navigates the same window back to the TV page, where it asks for the wall again', () => {
  const { board, elements, opened, calls } = page();
  board.setTvConnected(true);
  elements.boardSignVideoSelect.selectedIndex = 0;
  elements.boardSignVideoShow.click();
  elements.boardSignVideoBack.click();

  assert.deepEqual(opened.at(-1), ['output.html', TV_WINDOW_NAME, 'popup']);
  assert.deepEqual(calls.at(-1), ['hide']);
  assert.equal(elements.boardSignVideoBack.hidden, true);
  assert.equal(elements.boardSignVideoShow.hidden, false);
});

test('a direct video file is shown through the snapshot and never navigates the window', () => {
  const { board, elements, opened, calls } = page();
  board.setTvConnected(true);
  elements.boardSignVideoSelect.selectedIndex = 1;
  elements.boardSignVideoShow.click();
  assert.deepEqual(opened, []);
  assert.deepEqual(calls.at(-1), ['show', 'Direct file', 'https://example.org/media/talk.mp4']);

  elements.boardSignVideoBack.click();
  assert.deepEqual(opened, [], 'nothing to navigate back from');
  assert.deepEqual(calls.at(-1), ['hide']);
});

test('a direct video needs the TV window open, and says so instead of claiming it is showing', () => {
  const { board, elements, calls } = page();
  board.setTvConnected(false);
  elements.boardSignVideoSelect.selectedIndex = 1;
  elements.boardSignVideoShow.click();
  assert.equal(calls.some((call) => call[0] === 'show'), false);
  assert.match(elements.boardSignVideoState.textContent, /Open the TV window first/);
});

test('a blocked pop-up leaves the board saying nothing is showing', () => {
  const { board, elements, calls, ctx } = page({ openResult: { blocked: true } });
  board.setTvConnected(true);
  elements.boardSignVideoSelect.selectedIndex = 0;
  elements.boardSignVideoShow.click();
  assert.equal(calls.some((call) => call[0] === 'show'), false);
  assert.equal(ctx.state.videoShowing, null);
  assert.match(elements.boardSignVideoState.textContent, /could not be opened/);
});

test('if the TV window cannot be reached on Back, the video still counts as showing', () => {
  const { board, elements, ctx } = page();
  board.setTvConnected(true);
  elements.boardSignVideoSelect.selectedIndex = 0;
  elements.boardSignVideoShow.click();
  // The pop-up is blocked from now on.
  const blocked = page({ openResult: { blocked: true } });
  blocked.ctx.state.videoShowing = { label: 'Church site', turnedOnHold: true, direct: false };
  blocked.board.setTvConnected(true);
  blocked.elements.boardSignVideoBack.click();
  assert.ok(blocked.ctx.state.videoShowing, 'still showing: nothing was navigated');
  assert.match(blocked.elements.boardSignVideoState.textContent, /Could not reach the TV window/);
  assert.ok(ctx.state.videoShowing);
});

test('the board stays on while a video shows, even though the TV window stops answering', () => {
  const { board, elements, ctx } = page();
  board.setTvConnected(true);
  assert.equal(elements.root.classList.contains('is-board'), true);
  elements.boardSignVideoShow.click();
  ctx.state.videoShowing = { label: 'Church site', turnedOnHold: true, direct: false };

  board.setTvConnected(false);
  assert.equal(elements.root.classList.contains('is-board'), true, 'silence from the TV is not a closed window while a video shows');
  assert.equal(elements.boardTvStatus.dataset.problem, 'false');

  ctx.state.videoShowing = null;
  board.setTvConnected(false);
  assert.equal(elements.root.classList.contains('is-board'), false);
});

test('a video that failed leaves its notice on the board, and a direct video the TV stopped answering for is not claimed', () => {
  const { board, elements, ctx } = page();
  board.setTvConnected(true);
  ctx.state.videoNotice = 'The video could not play on the TV.';
  ctx.onBoardChange();
  assert.equal(elements.boardSignVideoState.textContent, 'The video could not play on the TV.');
  assert.equal(elements.boardSignVideoBack.hidden, true);

  ctx.state.videoNotice = '';
  ctx.state.videoShowing = { label: 'Direct file', turnedOnHold: true, direct: true };
  board.setTvConnected(false);
  assert.equal(elements.boardTvStatus.textContent, 'TV window: not connected', 'a direct video does not excuse a TV that is gone');
  assert.equal(elements.boardTvStatus.dataset.problem, 'false', 'the board is already off, so it does not shout');
});

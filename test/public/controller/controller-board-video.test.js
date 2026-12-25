import test from 'node:test';
import assert from 'node:assert/strict';

import { bindControllerBoard, clampBoardColumns, describeSpeed, describeTvStatus } from '../../../public/controller/controller-board.js';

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
    listeners,
    addEventListener(type, fn) { listeners[type] = fn; },
    click() { listeners.click?.(); },
    setAttribute(name, value) { this.attributes[name] = value; },
    replaceChildren(...nodes) { this.children = nodes; },
    append(...nodes) { this.children.push(...nodes); },
    appendChild(node) { this.children.push(node); },
    ...extra
  };
}

// One website row is [grip, name, pencil, Show]; Show reads Showing and becomes Back to cards on the showing row.
const row = (elements, index) => elements.boardSignVideoList.children[index];
const sendButton = (elements, index) => row(elements, index).children[3];

const LINKS = [
  { label: 'Church site', url: 'https://example.org/watch?v=abc' },
  { label: 'Direct file', url: 'https://example.org/media/talk.mp4' },
  { label: 'Frame-blocked site', url: 'https://example.org/blocked', openInTv: true }
];

function page({ links = LINKS, storage = { getItem: () => null, setItem() {}, removeItem() {} } } = {}) {
  const ids = [
    'root', 'boardToggle', 'boardStatusSlot', 'boardTvStatus', 'boardSpeed', 'boardNextSend', 'boardSendNow', 'holdTv',
    'boardNextEmpty', 'boardNextCard', 'boardNextText', 'boardNextEdit', 'boardNextCountdown', 'boardNextQueue',
    'boardNextSendButton', 'boardNextEditButton', 'boardNextRejectButton', 'holdSecondsInput', 'holdSecondsValue',
    'boardWaitingList', 'boardWaitingEmpty', 'boardDiscardWaiting', 'railStatus',
    'boardSignVideo', 'boardSignVideoEmpty', 'boardSignVideoList', 'boardSignVideoAddToggle',
    'boardSignVideoBack', 'boardSignVideoState', 'boardLeftDivider', 'boardRightDivider', 'openOutput', 'fullscreen'
  ];
  const elements = Object.fromEntries(ids.map((id) => [id, fakeElement()]));
  const properties = {};
  elements.root.clientWidth = 1496;
  elements.root.style = { setProperty: (name, value) => { properties[name] = value; } };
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
      ctx.state.videoShowing = { label, turnedOnHold: true, direct: true };
    },
    hideVideo: () => {
      calls.push(['hide']);
      ctx.state.videoShowing = null;
      return true;
    }
  };
  ctx.saveSignVideoLinks = (next) => {
    calls.push(['save', next.map((link) => link.label)]);
    ctx.state.signVideoLinks = next;
    ctx.onBoardChange();
  };
  const board = bindControllerBoard(ctx, runtime, {
    documentImpl: {
      getElementById: (id) => elements[id] || null,
      createElement: () => fakeElement(),
      addEventListener() {}
    },
    storage,
    setIntervalFn: () => 0
  });
  return { board, elements, ctx, calls, properties };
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

test('the TV status says it is showing a website only while the TV window is connected', () => {
  assert.equal(describeTvStatus({ connected: true, videoShowing: false }), 'TV connected');
  assert.equal(describeTvStatus({ connected: false, videoShowing: false }), 'TV not connected');
  assert.equal(describeTvStatus({ connected: false, videoShowing: true }), 'TV not connected');
  assert.equal(describeTvStatus({ connected: true, videoShowing: true }), 'TV showing website');
});

test('saved links fill the External content list as plain rows, and the pencil opens an inline editor that saves, reorders and deletes', () => {
  const { board, elements, calls, ctx } = page();
  board.setTvConnected(true);
  assert.deepEqual(elements.boardSignVideoList.children.map((item) => item.children[1].textContent), ['Church site', 'Direct file', 'Frame-blocked site']);
  assert.equal(elements.boardSignVideoEmpty.hidden, true);
  assert.equal(row(elements, 0).draggable, false, 'a row is draggable only while the grip is pressed');

  // Edit: the pencil swaps that row for name, address, Save and Cancel.
  row(elements, 2).children[2].click();
  const editor = row(elements, 2);
  assert.equal(editor.className, 'boardSite boardSiteEditor');
  const [nameField, urlField] = editor.children;
  assert.equal(nameField.children[1].value, 'Frame-blocked site');
  assert.equal(editor.children.length, 5, 'name, address, hint, error line and actions: no own-page option');
  assert.equal(editor.children[2].textContent, 'Some sites refuse to appear on the TV. If the TV stays blank, press Back to cards.');
  nameField.children[1].value = 'Renamed';
  urlField.children[1].value = 'not a web address';
  const actions = editor.children.at(-1);
  actions.children[0].click();
  const stillOpen = row(elements, 2);
  assert.match(stillOpen.children.at(-2).textContent, /http or https/, 'a bad address is refused and the editor stays open');
  assert.equal(stillOpen.children[0].children[1].value, 'Renamed', 'what was typed is kept');
  stillOpen.children[1].children[1].value = 'https://example.org/renamed';
  stillOpen.children.at(-1).children[0].click();
  assert.deepEqual(calls.at(-1), ['save', ['Church site', 'Direct file', 'Renamed']]);
  assert.equal(row(elements, 2).children[1].textContent, 'Renamed');

  // Reorder from the edit view, then delete with a second press.
  row(elements, 2).children[2].click();
  row(elements, 2).children.at(-1).children[2].click();
  assert.deepEqual(calls.at(-1), ['save', ['Church site', 'Renamed', 'Direct file']]);
  const moved = row(elements, 1);
  assert.equal(moved.className, 'boardSite boardSiteEditor', 'the editor follows the website it is moving');
  moved.children.at(-1).children.at(-1).click();
  assert.equal(ctx.state.signVideoLinks.length, 3, 'one press only arms Delete');
  moved.children.at(-1).children.at(-1).click();
  assert.deepEqual(calls.at(-1), ['save', ['Church site', 'Direct file']]);

  // + Add opens the same editor at the bottom of the list.
  elements.boardSignVideoAddToggle.click();
  assert.equal(elements.boardSignVideoList.children.length, 3);
  const adder = elements.boardSignVideoList.children[2];
  adder.children[0].children[1].value = 'Added';
  adder.children[1].children[1].value = 'https://example.org/added';
  adder.children.at(-1).children[0].click();
  assert.deepEqual(calls.at(-1), ['save', ['Church site', 'Direct file', 'Added']]);

  const empty = page({ links: [] });
  empty.board.setTvConnected(true);
  assert.equal(empty.elements.boardSignVideoEmpty.hidden, false);
  assert.equal(empty.elements.boardSignVideoList.children.length, 0);
});

test('Show website frames a web page in the TV page', () => {
  const { board, elements, calls, ctx } = page();
  board.setTvConnected(true);
  sendButton(elements, 0).click();

  assert.deepEqual(calls.at(-1), ['show', 'Church site', 'https://example.org/watch?v=abc']);
  assert.equal(elements.boardTvStatus.textContent, 'TV showing website');
  assert.equal(elements.boardSignVideoBack.hidden, false);
  assert.equal(row(elements, 0).dataset.showing, 'true', 'the showing row is highlighted');
  assert.equal(sendButton(elements, 0).title, 'Back to cards', 'its Show button becomes Back to cards');
  assert.equal(sendButton(elements, 0).textContent, 'Showing');
  assert.ok(sendButton(elements, 0).attributes['aria-label'].startsWith('Showing'), 'its accessible name contains its visible text');
  assert.equal(sendButton(elements, 0).attributes['aria-pressed'], undefined, 'no pressed state that contradicts the name');
  assert.equal(sendButton(elements, 1).textContent, 'Show', 'a row that is not on the TV reads Show');
  assert.equal(sendButton(elements, 1).disabled, true, 'other rows wait until the website is taken off');
  assert.match(elements.boardSignVideoState.textContent, /TV is showing a website: Church site/);
  assert.equal(ctx.state.videoShowing.label, 'Church site');

  elements.boardSignVideoBack.click();
  assert.deepEqual(calls.at(-1), ['hide']);
});

test('an old saved link that still carries openInTv shows in the frame like any other', () => {
  const { board, elements, calls, ctx } = page();
  board.setTvConnected(true);
  sendButton(elements, 2).click();
  assert.deepEqual(calls.at(-1), ['show', 'Frame-blocked site', 'https://example.org/blocked']);
  assert.equal(ctx.state.videoShowing.direct, true, 'framed in the TV page, which keeps answering');
  assert.equal(elements.boardTvStatus.textContent, 'TV showing website');

  elements.boardSignVideoBack.click();
  assert.deepEqual(calls.at(-1), ['hide']);
});

test('a direct video file is shown through the snapshot', () => {
  const { board, elements, calls } = page();
  board.setTvConnected(true);
  sendButton(elements, 1).click();
  assert.deepEqual(calls.at(-1), ['show', 'Direct file', 'https://example.org/media/talk.mp4']);

  elements.boardSignVideoBack.click();
  assert.deepEqual(calls.at(-1), ['hide']);
});

test('a direct video needs the TV window open, and says so instead of claiming it is showing', () => {
  const { board, elements, calls } = page();
  board.setTvConnected(true);
  board.setTvConnected(false);
  sendButton(elements, 1).click();
  assert.equal(calls.some((call) => call[0] === 'show'), false);
  assert.match(elements.boardSignVideoState.textContent, /Open the TV window first/);
});

test('a website row starts a drag only from its grip', () => {
  const { board, elements, ctx } = page();
  board.setTvConnected(true);
  const first = row(elements, 0);
  const [grip] = first.children;
  assert.equal(grip.attributes['aria-label'], 'Reorder Church site');
  assert.equal(first.draggable, false);

  // A drag that begins anywhere else in the row is refused and never reorders.
  let prevented = 0;
  first.listeners.dragstart({ preventDefault: () => { prevented += 1; } });
  assert.equal(prevented, 1);
  const dropped = [];
  ctx.saveSignVideoLinks = (next) => dropped.push(next.map((link) => link.label));
  row(elements, 2).listeners.drop({ preventDefault() {} });
  assert.deepEqual(dropped, [], 'a drop with no drag from a grip changes nothing');

  // Pressing the grip makes the row draggable; releasing the pointer anywhere puts that back.
  grip.listeners.pointerdown();
  assert.equal(first.draggable, true);
  first.listeners.dragstart({ preventDefault() { prevented += 1; }, dataTransfer: { setData() {} } });
  assert.equal(prevented, 1, 'a drag from the grip is allowed');
  row(elements, 2).listeners.drop({ preventDefault() {} });
  assert.deepEqual(dropped, [['Direct file', 'Frame-blocked site', 'Church site']]);
  first.listeners.dragend();
  assert.equal(first.draggable, false);
});

test('the board follows the TV window while a website shows: silence from it means it is gone', () => {
  const { board, elements, ctx } = page();
  board.setTvConnected(true);
  assert.equal(elements.root.classList.contains('is-board'), true);
  sendButton(elements, 0).click();

  board.setTvConnected(false);
  assert.equal(elements.root.classList.contains('is-board'), false);
  assert.equal(elements.boardTvStatus.textContent, 'TV not connected');
  assert.ok(ctx.state.videoShowing, 'letting go of the website is the controller\'s job, not the board\'s');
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
  assert.equal(elements.boardTvStatus.textContent, 'TV not connected', 'a direct video does not excuse a TV that is gone');
  assert.equal(elements.boardTvStatus.dataset.problem, 'false', 'the board is already off, so it does not shout');
});

test('column widths clamp to 240 / 480 / 240 and fall back to the defaults on junk', () => {
  assert.deepEqual(clampBoardColumns(null), { left: 300, right: 340 });
  assert.deepEqual(clampBoardColumns({ left: 'x', right: undefined }), { left: 300, right: 340 });
  assert.deepEqual(clampBoardColumns({ left: 100, right: 50 }, 1496), { left: 240, right: 240 });
  // 1496 less 32 of padding and gaps leaves 1464; the centre keeps 480, so the sides share 984.
  assert.deepEqual(clampBoardColumns({ left: 700, right: 360 }, 1496, 'left'), { left: 624, right: 360 });
  assert.deepEqual(clampBoardColumns({ left: 300, right: 900 }, 1496, 'right'), { left: 300, right: 684 });
  assert.deepEqual(clampBoardColumns({ left: 900, right: 900 }, 1496, 'left'), { left: 240, right: 744 });
});

test('the column dividers drag, step with the arrow keys, reset on double-click, and save only numbers', () => {
  const saved = [];
  const { elements, properties } = page({ storage: { getItem: () => '{"left":260,"right":"junk"}', setItem: (key, value) => saved.push([key, value]), removeItem() {} } });
  assert.equal(properties['--board-left-width'], '260px', 'the saved width is applied');
  assert.equal(properties['--board-right-width'], '340px', 'an unreadable one is the default');

  const left = elements.boardLeftDivider;
  left.listeners.pointerdown({ clientX: 300, pointerId: 1, preventDefault() {} });
  left.listeners.pointermove({ clientX: 400 });
  assert.equal(properties['--board-left-width'], '360px');
  assert.equal(left.attributes['aria-valuenow'], '360');
  left.listeners.pointermove({ clientX: -900 });
  assert.equal(properties['--board-left-width'], '240px', 'never below 240');
  left.listeners.pointerup();
  left.listeners.pointermove({ clientX: 900 });
  assert.equal(properties['--board-left-width'], '240px', 'a released pointer does not drag');
  assert.deepEqual(saved.at(-1), ['boardColumns', '{"left":240,"right":340}']);

  left.listeners.keydown({ key: 'ArrowRight', preventDefault() {} });
  assert.equal(properties['--board-left-width'], '256px');
  const right = elements.boardRightDivider;
  right.listeners.keydown({ key: 'ArrowLeft', preventDefault() {} });
  assert.equal(properties['--board-right-width'], '356px', 'the right boundary moving left widens the right column');
  right.listeners.pointerdown({ clientX: 1000, pointerId: 1, preventDefault() {} });
  right.listeners.pointermove({ clientX: 1400 });
  assert.equal(properties['--board-right-width'], '240px');
  right.listeners.dblclick();
  assert.equal(properties['--board-right-width'], '340px');
  left.listeners.dblclick();
  assert.equal(properties['--board-left-width'], '300px');
});

test('with no TV connected the toolbar slot is Open TV window, and TV full screen returns once one connects', () => {
  // The board forced on, as when the TV window closes under the operator.
  const { board, elements } = page({ storage: { getItem: (key) => (key === 'controllerBoard' ? 'on' : null), setItem() {}, removeItem() {} } });
  board.setTvConnected(true);
  assert.equal(elements.openOutput.hidden, true);
  assert.equal(elements.fullscreen.hidden, false);

  board.setTvConnected(false);
  assert.equal(elements.fullscreen.hidden, true, 'nothing to full-screen');
  assert.equal(elements.openOutput.hidden, false);
  assert.equal(elements.openOutput.attributes['aria-label'], 'Open TV window');
  assert.equal(elements.openOutput.attributes.title, 'Open TV window');

  board.setTvConnected(true);
  assert.equal(elements.openOutput.hidden, true);
  assert.equal(elements.fullscreen.hidden, false);
});

test('an http address is refused on Save, and a stored http link cannot be sent to the TV', () => {
  const { board, elements, ctx } = page();
  board.setTvConnected(true);
  row(elements, 0).children[2].click();
  const editor = row(elements, 0);
  editor.children[1].children[1].value = 'http://example.org/plain';
  editor.children.at(-1).children[0].click();
  assert.equal(row(elements, 0).children.at(-2).textContent, 'Use an https:// address. The TV can only show secure sites.');

  const old = page({ links: [{ label: 'Old site', url: 'http://example.org/old' }] });
  old.board.setTvConnected(true);
  const arrow = sendButton(old.elements, 0);
  assert.equal(arrow.disabled, true);
  assert.equal(arrow.title, 'Use an https:// address. The TV can only show secure sites.');
  assert.equal(ctx.state.signVideoLinks.length, 3);
});

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  bindControllerBoard,
  clampHoldSeconds,
  describeHoldCountdown,
  describeNextSend,
  isBoardActive,
  nextBoardPreference,
  sourceDividerCentre,
  sourceSplitAt,
  speakerDropIndex,
  speakerReorderSteps
} from '../../../public/controller/controller-board.js';

test('the board follows the TV window unless the operator forced it', () => {
  assert.equal(isBoardActive(null, true), true);
  assert.equal(isBoardActive(null, false), false);
  assert.equal(isBoardActive('on', false), true);
  assert.equal(isBoardActive('off', true), false);
});

test('toggling stores a manual choice, and choosing what auto would pick returns to auto', () => {
  assert.equal(nextBoardPreference(false, false), 'on');
  assert.equal(nextBoardPreference(true, true), 'off');
  assert.equal(nextBoardPreference(true, false), null);
  assert.equal(nextBoardPreference(false, true), null);
});

test('hold seconds clamp to 0..10 and fall back to the default on junk', () => {
  assert.equal(clampHoldSeconds('7'), 7);
  assert.equal(clampHoldSeconds(-4), 0);
  assert.equal(clampHoldSeconds(99), 10);
  assert.equal(clampHoldSeconds('abc'), 3);
});

test('next-send text says seconds, paused, or why there is no countdown', () => {
  const state = { paused: false, wallCountdown: { state: 'running', durationSeconds: 10, startedAt: 0 } };
  assert.equal(describeNextSend(state, 3500), 'Next send in 7s');
  assert.equal(describeNextSend(state, 10000), 'Sending now');
  assert.equal(describeNextSend({ ...state, paused: true }, 3500), 'Paused');
  assert.equal(describeNextSend({ paused: false, wallCountdown: { state: 'overrun' } }, 0), 'Waiting for the last send');
  assert.equal(describeNextSend({ paused: false }, 0), 'Not running');
});

test('hold countdown text covers counting, editing, and Hold TV', () => {
  assert.equal(describeHoldCountdown({ remainingMs: 2100, editing: false, held: false }), 'goes out in 3s');
  assert.match(describeHoldCountdown({ remainingMs: null, editing: true, held: false }), /Editing/);
  assert.match(describeHoldCountdown({ remainingMs: null, editing: false, held: true }), /Hold|Holding/);
});

// A fake page: just enough DOM for the board's own wiring.
function fakeElement(extra = {}) {
  const classes = new Set();
  return {
    hidden: false,
    disabled: false,
    textContent: '',
    value: '',
    dataset: {},
    attributes: {},
    children: [],
    classList: {
      toggle(name, force) { if (force) classes.add(name); else classes.delete(name); },
      contains: (name) => classes.has(name)
    },
    addEventListener() {},
    setAttribute(name, value) { this.attributes[name] = value; },
    replaceChildren(...nodes) { this.children = nodes; },
    appendChild(node) { this.children.push(node); },
    ...extra
  };
}

function boardPage(preference = null, extraElements = {}, runtimeExtra = {}, documentExtra = {}) {
  const ids = [
    'root', 'boardToggle', 'boardStatusSlot', 'boardTvStatus', 'boardNextSend', 'boardSendNow', 'holdTv',
    'boardNextEmpty', 'boardNextCard', 'boardNextText', 'boardNextEdit', 'boardNextCountdown', 'boardNextQueue',
    'boardNextSendButton', 'boardNextEditButton', 'boardNextRejectButton', 'holdSecondsInput', 'holdSecondsValue',
    'boardWaitingList', 'boardWaitingEmpty', 'boardDiscardWaiting', 'railStatus'
  ];
  const elements = { ...Object.fromEntries(ids.map((id) => [id, fakeElement()])), ...extraElements };
  const stored = preference ? { controllerBoard: preference } : {};
  const calls = [];
  const runtime = {
    holdState: () => ({ cards: [], remainingMs: null, editing: false, held: false, holdMs: 0 }),
    setHoldSeconds: (seconds) => calls.push(['seconds', seconds]),
    setHoldTv: (on) => calls.push(['holdTv', on]),
    isTypingTarget: () => false,
    addProgramEntry: (entry) => calls.push(['addProgramEntry', entry]),
    ...runtimeExtra
  };
  const docHandlers = {};
  const ctx = { state: { transcriptChunks: [], inFlightChunks: [], transcriptPreview: '', paused: false } };
  const board = bindControllerBoard(ctx, runtime, {
    documentImpl: { getElementById: (id) => elements[id] || null, addEventListener(type, fn) { docHandlers[type] = fn; }, ...documentExtra },
    storage: {
      getItem: (key) => stored[key] ?? null,
      setItem: (key, value) => { stored[key] = value; },
      removeItem: (key) => { delete stored[key]; }
    },
    setIntervalFn: () => 0
  });
  return { board, elements, stored, calls, ctx, docHandlers };
}

test('the board class follows the TV connection, and Hold goes back to off with it', () => {
  const { board, elements, calls } = boardPage();
  assert.equal(elements.root.classList.contains('is-board'), false);
  board.setTvConnected(true);
  assert.equal(elements.root.classList.contains('is-board'), true);
  assert.deepEqual(calls.at(-1), ['seconds', 3], 'board mode defaults to a three second hold');
  board.setTvConnected(false);
  assert.equal(elements.root.classList.contains('is-board'), false);
  assert.deepEqual(calls.at(-1), ['seconds', 0], 'board off means no hold at all');
});

test('the board Send now button is enabled by finished chunks or by held text, and disabled by neither', () => {
  const { board, elements, ctx } = boardPage();
  board.setTvConnected(true);
  assert.equal(elements.boardSendNow.disabled, true);
  ctx.state.transcriptPreview = 'we thank thee for this day';
  board.setTvConnected(true);
  board.refresh();
  assert.equal(elements.boardSendNow.disabled, false, 'held text alone enables it');
  ctx.state.transcriptPreview = '';
  ctx.state.transcriptChunks = [{ text: 'Hello there.', at: 1, mode: 'speaker' }];
  board.refresh();
  assert.equal(elements.boardSendNow.disabled, false, 'a finished chunk enables it');
});

test('a stored manual choice forces the board on with no TV window, and survives it disconnecting', () => {
  const { board, elements } = boardPage('on');
  assert.equal(elements.root.classList.contains('is-board'), true);
  board.setTvConnected(true);
  board.setTvConnected(false);
  assert.equal(elements.root.classList.contains('is-board'), true);
});

test('a board forced on with no TV window tells the Ready check the display is not this page', () => {
  const { ctx } = boardPage('on');
  assert.equal(ctx.state.boardActive, true);
});

test('Enter in the speaker Name field adds the entry like the Add button, and other keys do not', () => {
  const handlers = {};
  const name = fakeElement({ value: 'Pastor Lee', addEventListener(type, fn) { handlers[type] = fn; } });
  const mode = fakeElement({ value: 'prayer' });
  const { calls } = boardPage(null, { boardSpeakerAddName: name, boardSpeakerAddMode: mode, boardSpeakerAdd: fakeElement() });
  let prevented = false;
  handlers.keydown({ key: 'a', preventDefault() { prevented = true; } });
  assert.equal(calls.some((call) => call[0] === 'addProgramEntry'), false);
  handlers.keydown({ key: 'Enter', preventDefault() { prevented = true; } });
  assert.deepEqual(calls.find((call) => call[0] === 'addProgramEntry'), ['addProgramEntry', { name: 'Pastor Lee', mode: 'prayer' }]);
  assert.equal(prevented, true);
  assert.equal(name.value, '');
});

function shortcutPage(documentExtra = {}) {
  const calls = [];
  const page = boardPage('on', {}, {
    holdState: () => ({ cards: [{}], remainingMs: null, editing: false, held: false, holdMs: 0 }),
    sendHeldNow: () => calls.push('sendHeldNow'),
    rejectHeld: () => calls.push('rejectHeld'),
    sendNow: () => calls.push('sendNow')
  }, documentExtra);
  return { ...page, shortcutCalls: calls };
}

test('a held key fires a board shortcut once, not on every repeat', () => {
  const { docHandlers, shortcutCalls } = shortcutPage();
  for (const key of ['x', 'Enter', 's']) {
    docHandlers.keydown({ key, repeat: false, target: { tagName: 'BODY', tabIndex: -1 }, preventDefault() {} });
    docHandlers.keydown({ key, repeat: true, target: { tagName: 'BODY', tabIndex: -1 }, preventDefault() {} });
  }
  assert.deepEqual(shortcutCalls, ['rejectHeld', 'sendHeldNow', 'sendNow']);
});

test('Enter on a focused column divider does not release the head card, Enter on the page does', () => {
  const { docHandlers, shortcutCalls } = shortcutPage();
  const divider = { tagName: 'DIV', tabIndex: 0, getAttribute: () => 'separator' };
  docHandlers.keydown({ key: 'Enter', target: divider, preventDefault() {} });
  assert.deepEqual(shortcutCalls, []);
  docHandlers.keydown({ key: 'Enter', target: { tagName: 'BODY', tabIndex: -1 }, preventDefault() {} });
  assert.deepEqual(shortcutCalls, ['sendHeldNow']);
});

test('a page without the board markup gets an inert board', () => {
  const board = bindControllerBoard({ state: {} }, {}, { documentImpl: { getElementById: () => null } });
  assert.equal(board.isActive(), false);
  board.setTvConnected(true);
  assert.equal(board.isActive(), false);
});

test('the source divider centre is the middle of the gap at every split, and drag inverts it', () => {
  const grid = { contentLeft: 40, contentWidth: 800, gap: 12 };
  assert.equal(sourceDividerCentre({ ...grid, split: 60 }), 40 + 480 + 6);
  assert.equal(sourceDividerCentre({ ...grid, split: 30 }), 40 + 240 + 6);
  for (const split of [30, 45, 60, 80]) {
    const x = sourceDividerCentre({ ...grid, split });
    assert.equal(Math.round(sourceSplitAt({ ...grid, x })), split);
  }
  assert.equal(sourceSplitAt({ contentLeft: 0, contentWidth: 0, gap: 12, x: 5 }), 60);
});

test('a dragged speaker moves by neighbour swaps, so the stored order stays one move at a time', () => {
  assert.deepEqual(speakerReorderSteps(0, 2), [[0, 1], [1, 1]]);
  assert.deepEqual(speakerReorderSteps(3, 1), [[3, -1], [2, -1]]);
  assert.deepEqual(speakerReorderSteps(2, 2), []);
  assert.deepEqual(speakerReorderSteps(0, Number.NaN), []);
});

test('dropping on the top half of a row lands before it and the bottom half after it', () => {
  assert.equal(speakerDropIndex(0, 2, false), 1);
  assert.equal(speakerDropIndex(0, 2, true), 2);
  assert.equal(speakerDropIndex(3, 1, false), 1);
  assert.equal(speakerDropIndex(3, 1, true), 2);
  assert.equal(speakerDropIndex(1, 1, true), 1);
});

test('the elapsed clock counts from when listening began, and shows nothing when there is no start time', () => {
  const { elements, ctx } = boardPage('on', { railStatusElapsed: fakeElement() });
  ctx.state.listening = true;
  ctx.state.listeningSince = Date.now() - 125000;
  ctx.onBoardChange();
  assert.match(elements.railStatusElapsed.textContent, /^02:0[56]$/, 'a window opened late still reads the real time');
  ctx.state.listeningSince = null;
  ctx.onBoardChange();
  assert.equal(elements.railStatusElapsed.textContent, '', 'no start time, no clock');
  ctx.state.listening = false;
  ctx.state.listeningSince = Date.now();
  ctx.onBoardChange();
  assert.equal(elements.railStatusElapsed.textContent, '');
});

test('turning the board off closes the TV popover', () => {
  let closed = 0;
  const { board } = boardPage(null, { boardTvPopover: fakeElement({ hidePopover() { closed += 1; } }) });
  board.setTvConnected(true);
  assert.equal(closed, 0);
  board.setTvConnected(false);
  assert.equal(closed, 1);
});

test('a click on a speaker row presses its Use button, and a click on the Use button itself does not loop', () => {
  const handlers = {};
  let uses = 0;
  const useButton = { click() { uses += 1; } };
  const row = { querySelector: (selector) => (selector === '.programRowUse' ? useButton : null) };
  boardPage('on', {
    boardSpeakersList: fakeElement({ addEventListener(type, fn) { handlers[type] = fn; } }),
    boardSpeakers: fakeElement()
  });
  handlers.click({ target: { closest: (selector) => (selector === 'button' ? null : row) } });
  assert.equal(uses, 1);
  handlers.click({ target: { closest: () => ({}) } });
  assert.equal(uses, 1, 'the Use button handles its own press');
});

test('with a modal dialog open (the shortcuts sheet, Settings) the board keys do nothing', () => {
  let open = true;
  const { docHandlers, shortcutCalls } = shortcutPage({ querySelector: (selector) => (selector === 'dialog[open]' && open ? {} : null) });
  for (const key of ['s', 'x', 'Enter', 'e', 'n']) {
    docHandlers.keydown({ key, repeat: false, target: { tagName: 'BODY', tabIndex: -1 }, preventDefault() {} });
  }
  assert.deepEqual(shortcutCalls, []);
  open = false;
  docHandlers.keydown({ key: 'x', repeat: false, target: { tagName: 'BODY', tabIndex: -1 }, preventDefault() {} });
  assert.deepEqual(shortcutCalls, ['rejectHeld'], 'the same key acts once the dialog is closed');
});

test('the page-wide keys skip every key but "?" while a modal dialog is open', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../../../public/controller/start-app.js', import.meta.url), 'utf8');
  const guard = source.indexOf("document.querySelector?.('dialog[open]')");
  assert.ok(guard > 0, 'the guard exists');
  for (const key of ["key === 'u'", "key === 'o'", "key === 'p'", "e.key === '1'", "e.key === '4'"]) {
    assert.ok(source.indexOf(key, guard) > guard, `${key} comes after the guard`);
  }
  assert.ok(source.indexOf("e.key !== '?'") > 0 && source.indexOf("e.key !== '?'") < guard + 40, 'the sheet can still close itself with ?');
});

// A Speakers panel in Edit with three rows, enough DOM for the click, key and focus wiring.
function speakersPage(count = 3) {
  const handlers = {};
  const log = [];
  let focused = null;
  const names = ['Ann', 'Bob', 'Carol'].slice(0, count);
  const makeRow = (index) => {
    const row = {
      dataset: { programIndex: String(index) },
      closest: (selector) => (selector === '.programRow' ? row : null),
      querySelector: (selector) => (selector === '.programRowName' ? { focus() { focused = `name ${index}`; } } : null)
    };
    return row;
  };
  let rows = names.map((_, i) => makeRow(i));
  const list = fakeElement({
    addEventListener(type, fn) { handlers[type] = fn; },
    querySelectorAll: (selector) => (selector === '.programRow' ? rows : [])
  });
  const panel = fakeElement();
  panel.dataset.editing = 'true';
  const edit = fakeElement({ focus() { focused = 'edit'; } });
  const page = boardPage('on', { boardSpeakersList: list, boardSpeakers: panel, boardSpeakersEdit: edit }, {
    moveProgramEntry: (index, step) => log.push(['move', index, step]),
    removeProgramEntry: (index) => {
      log.push(['remove', index]);
      rows = rows.slice(0, -1).map((_, i) => makeRow(i));
    }
  });
  const press = (selector, row) => handlers.click({
    target: { closest: (query) => (query === '.programRow' ? row : query === selector ? {} : null) }
  });
  return { ...page, handlers, log, rows: () => rows, press, focused: () => focused };
}

test('a pending Remove question is cleared when its row moves, so it never lands on a neighbour', () => {
  const { rows, press, handlers, log } = speakersPage();
  press('.programRowMinus', rows()[2]);
  assert.equal(rows()[2].dataset.confirm, 'true');
  handlers.keydown({
    key: 'ArrowUp', altKey: true, target: { closest: () => rows()[2] }, preventDefault() {}, stopPropagation() {}
  });
  assert.deepEqual(log, [['move', 2, -1]]);
  assert.ok(rows().every((row) => row.dataset.confirm === 'false'), 'no row still asks');
});

test('Remove hands focus to the row that took its place, or the one above at the end, or Edit when empty', () => {
  let page = speakersPage();
  page.press('.programRowConfirmRemove', page.rows()[1]);
  assert.equal(page.focused(), 'name 1', 'the next row');
  page = speakersPage();
  page.press('.programRowConfirmRemove', page.rows()[2]);
  assert.equal(page.focused(), 'name 1', 'the last row falls back to the one above');
});

test('removing the only speaker focuses Edit so focus is never dropped to the page', () => {
  const page = speakersPage(1);
  page.press('.programRowConfirmRemove', page.rows()[0]);
  assert.equal(page.focused(), 'edit');
});

test('a second press on the open status capsule closes the popover instead of reopening it', () => {
  const capsuleHandlers = {};
  let clicks = 0;
  let open = false;
  const more = fakeElement({ click() { clicks += 1; open = !open; } });
  boardPage('on', {
    railStatus: fakeElement({ addEventListener(type, fn) { capsuleHandlers[type] = fn; } }),
    railStatusMore: more,
    railStatusPopover: fakeElement({ matches: () => open })
  });
  const target = { closest: () => null };
  capsuleHandlers.pointerdown({ target });
  capsuleHandlers.click({ target });
  assert.equal(clicks, 1, 'closed popover opens');
  // Light dismiss closes it on the press, before the click arrives.
  capsuleHandlers.pointerdown({ target });
  open = false;
  capsuleHandlers.click({ target });
  assert.equal(clicks, 1, 'the click after closing does not reopen');
  capsuleHandlers.pointerdown({ target });
  capsuleHandlers.click({ target });
  assert.equal(clicks, 2, 'a later press opens it again');
});

test('a press on the open capsule released elsewhere does not swallow the next open', () => {
  const capsuleHandlers = {};
  let clicks = 0;
  let open = true;
  const more = fakeElement({ click() { clicks += 1; open = !open; } });
  boardPage('on', {
    railStatus: fakeElement({ addEventListener(type, fn) { capsuleHandlers[type] = fn; }, contains: () => false }),
    railStatusMore: more,
    railStatusPopover: fakeElement({ matches: () => open })
  });
  const target = { closest: () => null };
  const saved = globalThis.addEventListener;
  let pointerUp = null;
  globalThis.addEventListener = (type, fn) => { if (type === 'pointerup') pointerUp = fn; };
  try {
    capsuleHandlers.pointerdown({ target });
    open = false;
    pointerUp({ target: {} });
  } finally {
    globalThis.addEventListener = saved;
  }
  capsuleHandlers.click({ target });
  assert.equal(clicks, 1, 'the next click opens the popover');
});

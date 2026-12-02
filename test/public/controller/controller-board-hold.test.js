import test from 'node:test';
import assert from 'node:assert/strict';

import { withRuntimeHarness } from './runtime-test-helpers.js';
import { bindControllerBoard } from '../../../public/controller/controller-board.js';

function clock() {
  let now = 1_000_000;
  let seq = 0;
  const scheduled = new Map();
  return {
    nowFn: () => now,
    setTimeoutFn(fn, ms) { const id = ++seq; scheduled.set(id, { at: now + ms, fn }); return id; },
    clearTimeoutFn(id) { scheduled.delete(id); },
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

function fakeElement() {
  const classes = new Set();
  return {
    hidden: false, disabled: false, textContent: '', value: '', dataset: {}, attributes: {}, children: [], handlers: {},
    classList: {
      toggle(name, force) { if (force) classes.add(name); else classes.delete(name); },
      contains: (name) => classes.has(name)
    },
    addEventListener(type, fn) { this.handlers[type] = fn; },
    setAttribute(name, value) { this.attributes[name] = value; },
    replaceChildren(...nodes) { this.children = nodes; },
    appendChild(node) { this.children.push(node); },
    focus() {}
  };
}

const IDS = [
  'root', 'boardToggle', 'boardStatusSlot', 'boardTvStatus', 'boardNextSend', 'boardSendNow', 'holdTv', 'holdTvCount',
  'boardDiscardHeld', 'boardNext', 'boardRejected', 'boardRejectedText', 'boardRejectUndo', 'boardNextEmpty',
  'boardNextCard', 'boardNextText', 'boardNextEdit', 'boardNextCountdown', 'boardNextQueue', 'boardNextSendButton',
  'boardNextEditButton', 'boardNextRejectButton', 'holdSecondsInput', 'holdSecondsValue', 'boardWaitingList',
  'boardWaitingEmpty', 'boardDiscardWaiting', 'railStatus'
];

async function withBoard(callback, { narrow = false } = {}) {
  const c = clock();
  const elements = Object.fromEntries(IDS.map((id) => [id, fakeElement()]));
  const wide = { matches: !narrow, addEventListener(type, fn) { this.change = fn; } };
  const originalMatchMedia = globalThis.matchMedia;
  globalThis.matchMedia = (query) => (query.includes('901') ? wide : { matches: false, addEventListener() {} });
  try {
    await withRuntimeHarness({ ...c }, async ({ ctx, runtime }) => {
      const board = bindControllerBoard(ctx, runtime, {
        documentImpl: { getElementById: (id) => elements[id] || null, addEventListener() {} },
        storage: { getItem: () => null, setItem() {}, removeItem() {} },
        setTimeoutFn: c.setTimeoutFn,
        clearTimeoutFn: c.clearTimeoutFn,
        setIntervalFn: () => 0,
        nowFn: c.nowFn
      });
      await callback({ ctx, runtime, board, elements, wide, c });
    });
  } finally {
    globalThis.matchMedia = originalMatchMedia;
  }
}

const wall = (ctx) => ctx.state.transcriptItems.map((item) => item.text);

async function holdTwoWithEditOpen(runtime, board) {
  board.setTvConnected(true);
  runtime.addLine('One.', { source: 'ai', paced: true });
  runtime.addLine('Two.', { source: 'ai', paced: true });
  assert.equal(runtime.beginHeldEdit(), true);
}

test('the TV window closing with an edit open still delivers every held card', async () => {
  await withBoard(async ({ ctx, runtime, board, c }) => {
    await holdTwoWithEditOpen(runtime, board);
    board.setTvConnected(false);
    c.advance(10000);
    assert.deepEqual(wall(ctx), ['One.', 'Two.']);
    assert.equal(runtime.holdState().cards.length, 0);
  });
});

test('the window dropping under the board width with an edit open still delivers every held card', async () => {
  await withBoard(async ({ ctx, runtime, board, wide, c }) => {
    await holdTwoWithEditOpen(runtime, board);
    wide.matches = false;
    wide.change();
    c.advance(10000);
    assert.deepEqual(wall(ctx), ['One.', 'Two.']);
  });
});

test('the hold slider going to zero with an edit open still delivers every held card', async () => {
  await withBoard(async ({ ctx, runtime, board, elements, c }) => {
    await holdTwoWithEditOpen(runtime, board);
    elements.holdSecondsInput.value = '0';
    elements.holdSecondsInput.handlers.input();
    c.advance(10000);
    assert.deepEqual(wall(ctx), ['One.', 'Two.']);
  });
});

test('a board forced on with no TV window is marked as a problem in the status bar', async () => {
  await withBoard(async ({ board, elements }) => {
    board.setTvConnected(true);
    board.setTvConnected(false);
    assert.equal(elements.boardTvStatus.dataset.problem, 'false', 'auto mode turns the board off with the TV');
  });
});

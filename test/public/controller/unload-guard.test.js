import test from 'node:test';
import assert from 'node:assert/strict';

import { createUnloadGuard } from '../../../public/controller/unload-guard.js';

function fakeWindow() {
  const listeners = new Set();
  return {
    listeners,
    addEventListener: (type, fn) => { if (type === 'beforeunload') listeners.add(fn); },
    removeEventListener: (type, fn) => { if (type === 'beforeunload') listeners.delete(fn); }
  };
}

test('the page asks before unloading only while a TV window is connected and the wall has cards', () => {
  const windowImpl = fakeWindow();
  const state = { tvConnected: false, items: 0 };
  const guard = createUnloadGuard({ windowImpl, shouldGuard: () => state.tvConnected && state.items > 0 });

  guard.sync();
  assert.equal(windowImpl.listeners.size, 0);

  state.tvConnected = true;
  guard.sync();
  assert.equal(windowImpl.listeners.size, 0, 'no cards yet, nothing to lose');

  state.items = 3;
  guard.sync();
  guard.sync();
  assert.equal(windowImpl.listeners.size, 1, 'registered once, not per sync');

  const [handler] = windowImpl.listeners;
  const event = { prevented: false, preventDefault() { this.prevented = true; }, returnValue: undefined };
  handler(event);
  assert.equal(event.prevented, true);
  assert.equal(event.returnValue, '');

  state.items = 0;
  guard.sync();
  assert.equal(windowImpl.listeners.size, 0);
});

test('disconnecting the TV window removes the prompt', () => {
  const windowImpl = fakeWindow();
  const state = { tvConnected: true, items: 2 };
  const guard = createUnloadGuard({ windowImpl, shouldGuard: () => state.tvConnected && state.items > 0 });
  guard.sync();
  assert.equal(guard.isRegistered(), true);
  state.tvConnected = false;
  guard.sync();
  assert.equal(windowImpl.listeners.size, 0);
});

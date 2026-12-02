import test from 'node:test';
import assert from 'node:assert/strict';

import { EDIT_LIMIT_MS, EDIT_WARN_MS, createCardHold } from '../../../public/services/card-hold.js';

// Hand-driven clock: the point of the gate is WHEN a card goes out, so time is something the test moves.
function fakeClock() {
  let now = 0;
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

function harness(holdMs = 3000) {
  const clock = fakeClock();
  const released = [];
  const hold = createCardHold({ ...clock, holdMs, onRelease: (entry) => released.push(entry) });
  return { clock, released, hold };
}

test('a held card goes out after the hold time, not before', () => {
  const { clock, released, hold } = harness(3000);
  hold.hold('a');
  clock.advance(2999);
  assert.deepEqual(released, []);
  clock.advance(1);
  assert.deepEqual(released, ['a']);
});

test('only the head counts down: the next card gets its own full hold time', () => {
  const { clock, released, hold } = harness(3000);
  hold.hold('a');
  hold.hold('b');
  clock.advance(3000);
  assert.deepEqual(released, ['a']);
  clock.advance(2999);
  assert.deepEqual(released, ['a']);
  clock.advance(1);
  assert.deepEqual(released, ['a', 'b']);
});

test('send now releases the head at once and starts the next one counting', () => {
  const { clock, released, hold } = harness(3000);
  hold.hold('a');
  hold.hold('b');
  clock.advance(1000);
  hold.releaseHead();
  assert.deepEqual(released, ['a']);
  assert.equal(hold.headRemainingMs(), 3000);
  clock.advance(3000);
  assert.deepEqual(released, ['a', 'b']);
});

test('reject drops the head without releasing it', () => {
  const { clock, released, hold } = harness(3000);
  hold.hold('a');
  hold.hold('b');
  assert.equal(hold.rejectHead(), 'a');
  clock.advance(3000);
  assert.deepEqual(released, ['b']);
});

test('editing pauses the countdown, and cancelling resumes with the time that was left', () => {
  const { clock, released, hold } = harness(3000);
  hold.hold('a');
  clock.advance(1000);
  hold.beginEdit();
  assert.equal(hold.headRemainingMs(), null);
  clock.advance(20000);
  assert.deepEqual(released, []);
  hold.cancelEdit();
  assert.equal(hold.headRemainingMs(), 2000);
  clock.advance(2000);
  assert.deepEqual(released, ['a']);
});

test('Hold TV stops auto-release and keeps queueing in order until it is turned off', () => {
  const { clock, released, hold } = harness(3000);
  hold.setHeld(true);
  hold.hold('a');
  hold.hold('b');
  clock.advance(60000);
  assert.deepEqual(released, []);
  assert.equal(hold.count(), 2);
  hold.setHeld(false);
  clock.advance(3000);
  assert.deepEqual(released, ['a']);
  clock.advance(3000);
  assert.deepEqual(released, ['a', 'b']);
});

test('a hold time of zero with Hold TV off flushes everything queued, in order', () => {
  const { released, hold } = harness(3000);
  hold.hold('a');
  hold.hold('b');
  hold.setHoldMs(0);
  assert.deepEqual(released, ['a', 'b']);
  assert.equal(hold.isActive(), false);
});

test('while anything is held, new cards must queue behind it', () => {
  const { hold } = harness(0);
  assert.equal(hold.isActive(), false);
  hold.setHeld(true);
  assert.equal(hold.isActive(), true);
  hold.hold('a');
  hold.setHeld(false);
  assert.equal(hold.isActive(), false, 'zero hold time and nothing queued is the ungated path');
});

test('clear drops every held card and stops the timer', () => {
  const { clock, released, hold } = harness(3000);
  hold.hold('a');
  hold.hold('b');
  hold.clear();
  clock.advance(60000);
  assert.deepEqual(released, []);
  assert.equal(hold.count(), 0);
});

test('an open edit is dropped at the limit and the original goes out; typing cannot extend it', () => {
  const { clock, released, hold } = harness(3000);
  hold.hold('a');
  hold.beginEdit();
  clock.advance(EDIT_WARN_MS);
  assert.equal(hold.editElapsedMs(), EDIT_WARN_MS);
  assert.deepEqual(released, []);
  clock.advance(EDIT_LIMIT_MS - EDIT_WARN_MS - 1);
  assert.deepEqual(released, []);
  clock.advance(1);
  assert.deepEqual(released, ['a']);
  assert.equal(hold.isEditing(), false);
});

test('with Hold TV on, an expired edit ends but the card stays held', () => {
  const { clock, released, hold } = harness(3000);
  hold.setHeld(true);
  hold.hold('a');
  hold.beginEdit();
  clock.advance(EDIT_LIMIT_MS);
  assert.deepEqual(released, []);
  assert.equal(hold.isEditing(), false);
  assert.equal(hold.count(), 1);
});

test('a hold time of zero ends an open edit and releases the held card', () => {
  const { released, hold } = harness(3000);
  hold.hold('a');
  hold.hold('b');
  hold.beginEdit();
  hold.setHoldMs(0);
  assert.deepEqual(released, ['a', 'b']);
  assert.equal(hold.isEditing(), false);
});

test('flushAll lets everything go in order even under Hold TV and an open edit', () => {
  const { released, hold } = harness(3000);
  hold.setHeld(true);
  hold.hold('a');
  hold.hold('b');
  hold.beginEdit();
  hold.flushAll();
  assert.deepEqual(released, ['a', 'b']);
  assert.equal(hold.isActive(), true, 'Hold TV is still on for the next card');
});

test('restoreHead puts a rejected card back at the front with a fresh hold time', () => {
  const { clock, released, hold } = harness(3000);
  hold.hold('a');
  hold.hold('b');
  const rejected = hold.rejectHead();
  clock.advance(2000);
  hold.restoreHead(rejected);
  assert.equal(hold.headRemainingMs(), 3000);
  clock.advance(3000);
  assert.deepEqual(released, ['a']);
  clock.advance(3000);
  assert.deepEqual(released, ['a', 'b']);
});

test('undoing a reject with a hold time of zero delivers the card without further action', () => {
  const { released, hold } = harness(0);
  hold.setHeld(true);
  hold.hold('a');
  const rejected = hold.rejectHead();
  hold.setHeld(false);
  hold.setHeld(true);
  hold.restoreHead(rejected);
  hold.setHeld(false);
  assert.deepEqual(released, ['a']);
  const second = harness(0);
  second.hold.restoreHead('b');
  assert.deepEqual(second.released, ['b'], 'restoring with nothing to wait for goes straight out');
});

// Holds AI cards between the summarizer and the wall so the operator can send, fix or reject one
// before the reader sees it. FIFO, and only the head counts down. Held entries live here and never
// in transcriptItems, so nothing held can reach the wall or the TV snapshot.
//
// Entries are opaque to this module; runtime.js decides what one carries.

// An open edit freezes the TV (every later card queues behind it), so it is bounded: a warning
// from 10s, and at 30s the edit is dropped and the original text goes out. Typing never extends it.
export const EDIT_WARN_MS = 10000;
export const EDIT_LIMIT_MS = 30000;
// How long the last reject can be taken back.
export const REJECT_UNDO_MS = 6000;

export function createCardHold({
  onRelease = () => {},
  onChange = () => {},
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  nowFn = Date.now,
  holdMs = 0
} = {}) {
  let entries = [];
  let timer = null;
  let deadline = null;
  let held = false;
  let editing = false;
  // Time left on the head when an edit began, so cancelling the edit resumes rather than restarts.
  let remainingAtEdit = null;
  let editTimer = null;
  let editStartedAt = null;

  function endEditState() {
    editing = false;
    remainingAtEdit = null;
    editStartedAt = null;
    clearTimeoutFn(editTimer);
    editTimer = null;
  }

  function stopTimer() {
    clearTimeoutFn(timer);
    timer = null;
    deadline = null;
  }

  function arm(ms = holdMs) {
    stopTimer();
    if (!entries.length || held || editing || holdMs <= 0) return;
    deadline = nowFn() + ms;
    timer = setTimeoutFn(() => {
      timer = null;
      deadline = null;
      releaseHead();
    }, ms);
  }

  // Without a hold time and without Hold TV there is nothing to wait for, so whatever is queued goes
  // out in order, exactly as it would have with no gate.
  function settle(ms = holdMs) {
    if (holdMs <= 0 && !held && !editing) {
      while (entries.length) releaseHead({ flush: true });
      return;
    }
    arm(ms);
  }

  // `flush` is true for several cards let go together by the hold time ending (the receiver paces
  // them), false for an immediate flush (the receiver lands them at once), and absent for one card.
  function releaseHead({ flush } = {}) {
    const entry = entries.shift();
    if (entry === undefined) return null;
    endEditState();
    arm();
    onRelease(entry, { flush });
    onChange();
    return entry;
  }

  return {
    // True while a new AI card must queue behind the gate rather than go straight through, including
    // while entries remain: a later card must never overtake a held one.
    isActive: () => holdMs > 0 || held || editing || entries.length > 0,
    hold(entry) {
      entries.push(entry);
      if (entries.length === 1) arm();
      onChange();
    },
    releaseHead: () => releaseHead(),
    rejectHead() {
      const entry = entries.shift();
      if (entry === undefined) return null;
      endEditState();
      arm();
      onChange();
      return entry;
    },
    // Puts a rejected card back at the front with a fresh hold time.
    restoreHead(entry) {
      entries.unshift(entry);
      endEditState();
      settle();
      onChange();
    },
    // Lets every held card go, in order, whatever Hold TV or an open edit says. For the moments a
    // later line must not overtake them (a header, a speaker or mode change, Stop).
    flushAll() {
      endEditState();
      while (entries.length) releaseHead({ flush: false });
      arm();
      onChange();
    },
    replaceHead(entry) {
      if (!entries.length) return;
      entries[0] = entry;
      onChange();
    },
    beginEdit() {
      if (!entries.length || editing) return false;
      remainingAtEdit = deadline === null ? holdMs : Math.max(0, deadline - nowFn());
      editing = true;
      editStartedAt = nowFn();
      stopTimer();
      clearTimeoutFn(editTimer);
      editTimer = setTimeoutFn(() => {
        editTimer = null;
        endEditState();
        // The original text goes out as if never edited, unless the operator has Hold TV on.
        if (!held) releaseHead();
        else onChange();
      }, EDIT_LIMIT_MS);
      onChange();
      return true;
    },
    cancelEdit() {
      if (!editing) return;
      const remaining = remainingAtEdit;
      endEditState();
      settle(remaining ?? holdMs);
      onChange();
    },
    setHoldMs(ms) {
      holdMs = Number.isFinite(ms) && ms > 0 ? ms : 0;
      // A zero hold time means everything goes out, so an open edit cannot be allowed to block it
      // while the board that owns the edit box is going away.
      if (holdMs <= 0) endEditState();
      settle();
      onChange();
    },
    setHeld(next) {
      held = Boolean(next);
      settle();
      onChange();
    },
    clear() {
      entries = [];
      endEditState();
      stopTimer();
      onChange();
    },
    entries: () => [...entries],
    count: () => entries.length,
    isEditing: () => editing,
    editElapsedMs: () => (editStartedAt === null ? null : nowFn() - editStartedAt),
    isHeld: () => held,
    holdMs: () => holdMs,
    // Null when nothing is counting down (empty, Hold TV on, or being edited).
    headRemainingMs: () => (deadline === null ? null : Math.max(0, deadline - nowFn()))
  };
}

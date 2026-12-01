// Holds AI cards between the summarizer and the wall so the operator can send, fix or reject one
// before the reader sees it. FIFO, and only the head counts down. Held entries live here and never
// in transcriptItems, so nothing held can reach the wall or the TV snapshot.
//
// Entries are opaque to this module; runtime.js decides what one carries.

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

  // `flush` tells the receiver this is one of several cards let go together, so it can pace them.
  function releaseHead({ flush = false } = {}) {
    const entry = entries.shift();
    if (entry === undefined) return null;
    editing = false;
    remainingAtEdit = null;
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
      editing = false;
      remainingAtEdit = null;
      arm();
      onChange();
      return entry;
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
      stopTimer();
      onChange();
      return true;
    },
    cancelEdit() {
      if (!editing) return;
      editing = false;
      const remaining = remainingAtEdit;
      remainingAtEdit = null;
      settle(remaining ?? holdMs);
      onChange();
    },
    setHoldMs(ms) {
      holdMs = Number.isFinite(ms) && ms > 0 ? ms : 0;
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
      editing = false;
      remainingAtEdit = null;
      stopTimer();
      onChange();
    },
    entries: () => [...entries],
    count: () => entries.length,
    isEditing: () => editing,
    isHeld: () => held,
    holdMs: () => holdMs,
    // Null when nothing is counting down (empty, Hold TV on, or being edited).
    headRemainingMs: () => (deadline === null ? null : Math.max(0, deadline - nowFn()))
  };
}

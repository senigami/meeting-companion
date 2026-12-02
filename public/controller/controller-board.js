import { EDIT_LIMIT_MS, EDIT_WARN_MS } from '../services/card-hold.js';
import { isChunkInFlight } from '../services/transcript-bucket.js';
import { normalizeText } from '../services/text.js';

// Controller board: when the TV is in its own window this page stops being the reader's screen and
// becomes the operator's board. The layout is CSS under #root.is-board (styles/board.css); this file
// only decides when it is on, keeps its text current, and wires the hold-and-review and
// waiting-block controls onto runtime.js.

const STORAGE = {
  board: 'controllerBoard',
  holdSeconds: 'holdSeconds'
};

export const DEFAULT_HOLD_SECONDS = 3;
export const MAX_HOLD_SECONDS = 10;
const CLEAR_ARM_TIMEOUT_MS = 3000;
const TICK_MS = 250;

export function clampHoldSeconds(value) {
  const parsed = Math.round(Number(value));
  if (!Number.isFinite(parsed)) return DEFAULT_HOLD_SECONDS;
  return Math.min(MAX_HOLD_SECONDS, Math.max(0, parsed));
}

// 'on' / 'off' are the operator's manual choice; anything else follows the TV window.
export function isBoardActive(preference, tvConnected) {
  if (preference === 'on') return true;
  if (preference === 'off') return false;
  return Boolean(tvConnected);
}

// Choosing what auto would pick anyway clears the stored choice, so the board follows the TV again.
export function nextBoardPreference(active, tvConnected) {
  const wantActive = !active;
  if (wantActive === Boolean(tvConnected)) return null;
  return wantActive ? 'on' : 'off';
}

export function describeNextSend(state, now = Date.now()) {
  if (state.paused) return 'Paused';
  const countdown = state.wallCountdown;
  if (countdown?.state === 'running') {
    const remaining = countdown.durationSeconds - (now - countdown.startedAt) / 1000;
    return remaining > 0 ? `Next send in ${Math.ceil(remaining)}s` : 'Sending now';
  }
  if (countdown?.state === 'overrun') return 'Waiting for the last send';
  return 'Not running';
}

export function describeHoldCountdown({ remainingMs, editing, held, editElapsedMs }) {
  if (editing) {
    const seconds = Math.floor((editElapsedMs || 0) / 1000);
    if ((editElapsedMs || 0) >= EDIT_WARN_MS) {
      const left = Math.max(0, Math.ceil((EDIT_LIMIT_MS - editElapsedMs) / 1000));
      return `The TV is waiting on this edit (${seconds}s). The original goes out in ${left}s.`;
    }
    return `Editing for ${seconds}s: countdown paused`;
  }
  if (held) return 'Holding the TV: will not go out';
  if (remainingMs === null || remainingMs === undefined) return '';
  return `goes out in ${Math.ceil(remainingMs / 1000)}s`;
}

function noopBoard() {
  return { setTvConnected() {}, isActive: () => false };
}

export function bindControllerBoard(ctx, runtime, {
  documentImpl = globalThis.document,
  storage = globalThis.localStorage,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  setIntervalFn = setInterval,
  nowFn = Date.now
} = {}) {
  const $ = (id) => documentImpl?.getElementById?.(id) || null;
  const el = {
    root: $('root'),
    toggle: $('boardToggle'),
    statusSlot: $('boardStatusSlot'),
    tvStatus: $('boardTvStatus'),
    nextSend: $('boardNextSend'),
    sendNow: $('boardSendNow'),
    holdTv: $('holdTv'),
    holdTvCount: $('holdTvCount'),
    discardHeld: $('boardDiscardHeld'),
    nextPanel: $('boardNext'),
    rejected: $('boardRejected'),
    rejectedText: $('boardRejectedText'),
    rejectUndo: $('boardRejectUndo'),
    nextEmpty: $('boardNextEmpty'),
    nextCard: $('boardNextCard'),
    nextText: $('boardNextText'),
    nextEdit: $('boardNextEdit'),
    nextCountdown: $('boardNextCountdown'),
    nextQueue: $('boardNextQueue'),
    nextSendButton: $('boardNextSendButton'),
    nextEditButton: $('boardNextEditButton'),
    nextRejectButton: $('boardNextRejectButton'),
    holdSeconds: $('holdSecondsInput'),
    holdSecondsValue: $('holdSecondsValue'),
    waitingList: $('boardWaitingList'),
    waitingEmpty: $('boardWaitingEmpty'),
    discard: $('boardDiscardWaiting')
  };
  // The bootstrap fakes and any page without the board markup get a board that does nothing.
  if (!el.root?.classList || !el.waitingList || !el.nextCard) return noopBoard();

  // The phone layout is a single column with its own sheet; the board is a wide-window layout, and a
  // hold gate with its panel hidden would swallow cards.
  const wideQuery = globalThis.matchMedia?.('(min-width: 901px)') || null;
  const isWide = () => (wideQuery ? wideQuery.matches : true);
  const railStatus = $('railStatus');
  const railStatusHome = railStatus ? { parent: railStatus.parentNode, next: railStatus.nextSibling } : null;
  let tvConnected = false;
  let preference = storage?.getItem?.(STORAGE.board) || null;
  let active = false;
  let holdSeconds = clampHoldSeconds(storage?.getItem?.(STORAGE.holdSeconds) ?? DEFAULT_HOLD_SECONDS);
  let editingChunk = null;
  let discardArmed = false;
  let discardTimer = null;

  function setText(node, text) {
    if (node && node.textContent !== text) node.textContent = text;
  }

  function renderStatusBar() {
    setText(el.tvStatus, tvConnected ? 'TV window: connected' : 'TV window: not connected');
    if (el.tvStatus) el.tvStatus.dataset.connected = String(tvConnected);
    setText(el.nextSend, describeNextSend(ctx.state, nowFn()));
    // A board the operator forced on with no TV window behind it would otherwise look fine.
    if (el.tvStatus) el.tvStatus.dataset.problem = String(active && !tvConnected);
    if (el.sendNow) el.sendNow.disabled = !ctx.state.transcriptChunks.length;
  }

  function renderNextCountdown() {
    const hold = runtime.holdState();
    setText(el.nextCountdown, describeHoldCountdown(hold));
    if (el.nextPanel) el.nextPanel.dataset.warning = String(hold.editing && hold.editElapsedMs >= EDIT_WARN_MS);
  }

  function renderNextCard() {
    const hold = runtime.holdState();
    const hasCard = hold.cards.length > 0;
    el.nextEmpty.hidden = hasCard;
    el.nextCard.hidden = !hasCard;
    if (el.holdTv) el.holdTv.checked = hold.held;
    setText(el.holdTvCount, hold.cards.length ? `${hold.cards.length} held` : '');
    if (el.discardHeld) {
      el.discardHeld.disabled = !hold.cards.length;
      if (!hold.cards.length) disarmDiscardHeld();
    }
    if (el.rejected) {
      el.rejected.hidden = hold.rejected === null;
      if (hold.rejected !== null) setText(el.rejectedText, `Rejected: ${hold.rejected.slice(0, 40)}`);
    }
    if (!hasCard) return;
    el.nextText.hidden = hold.editing;
    el.nextEdit.hidden = !hold.editing;
    setText(el.nextText, hold.cards[0]);
    const behind = hold.cards.length - 1;
    setText(el.nextQueue, behind > 0 ? `${behind} more held behind it` : '');
    renderNextCountdown();
  }

  function renderWaiting() {
    // A re-render would replace the row being typed in.
    if (editingChunk) return;
    const rows = [];
    for (const chunk of ctx.state.transcriptChunks) {
      const text = normalizeText(chunk.text);
      if (!text) continue;
      rows.push(buildChunkRow(chunk, text));
    }
    const interim = normalizeText(ctx.state.transcriptPreview);
    if (interim) rows.push(buildInterimRow(interim));
    el.waitingList.replaceChildren(...rows);
    el.waitingEmpty.hidden = rows.length > 0;
    const discardable = ctx.state.transcriptChunks.some((chunk) => !isChunkInFlight(chunk, ctx.state.inFlightChunks));
    el.discard.disabled = !discardable;
    if (!discardable) disarmDiscard();
  }

  function buildChunkRow(chunk, text) {
    const row = documentImpl.createElement('li');
    row.className = 'boardChunk';
    const label = documentImpl.createElement('span');
    label.className = 'boardChunkText';
    label.textContent = text;
    row.appendChild(label);
    if (isChunkInFlight(chunk, ctx.state.inFlightChunks)) {
      row.dataset.state = 'sending';
      const tag = documentImpl.createElement('span');
      tag.className = 'boardChunkTag';
      tag.textContent = 'sending';
      row.appendChild(tag);
      return row;
    }
    row.appendChild(buildRowButton('Edit', `Edit: ${text}`, () => beginChunkEdit(chunk, row)));
    row.appendChild(buildRowButton('Remove', `Remove: ${text}`, () => runtime.removeWaitingChunk(chunk, 'remove')));
    return row;
  }

  function buildInterimRow(text) {
    const row = documentImpl.createElement('li');
    row.className = 'boardChunk boardChunk--interim';
    const tag = documentImpl.createElement('span');
    tag.className = 'boardChunkTag';
    tag.textContent = 'still hearing';
    const label = documentImpl.createElement('span');
    label.className = 'boardChunkText';
    label.textContent = text;
    row.append(tag, label);
    return row;
  }

  function buildRowButton(label, ariaLabel, onClick) {
    const button = documentImpl.createElement('button');
    button.type = 'button';
    button.className = 'boardRowButton';
    button.textContent = label;
    button.setAttribute('aria-label', ariaLabel);
    button.addEventListener('click', onClick);
    return button;
  }

  function beginChunkEdit(chunk, row) {
    editingChunk = chunk;
    // The remembered position lets the edit still find its chunk if the text grew while typing.
    const target = { at: chunk.at, text: chunk.text, index: ctx.state.transcriptChunks.indexOf(chunk) };
    ctx.state.waitingEditAt = chunk.at;
    const input = documentImpl.createElement('input');
    input.type = 'text';
    input.className = 'boardChunkInput';
    input.value = chunk.text;
    input.setAttribute('aria-label', 'Edit waiting text. Enter saves, Escape cancels.');
    const finish = (save) => {
      if (editingChunk !== chunk) return;
      editingChunk = null;
      ctx.state.waitingEditAt = null;
      if (save) runtime.editWaitingChunk(target, input.value);
      renderWaiting();
    };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        finish(true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(false));
    row.replaceChildren(input);
    input.focus();
    input.select?.();
  }

  function disarmDiscard() {
    clearTimeoutFn(discardTimer);
    discardTimer = null;
    if (!discardArmed) return;
    discardArmed = false;
    el.discard.textContent = 'Discard all waiting';
  }

  let discardHeldArmed = false;
  let discardHeldTimer = null;

  function disarmDiscardHeld() {
    clearTimeoutFn(discardHeldTimer);
    discardHeldTimer = null;
    if (!discardHeldArmed) return;
    discardHeldArmed = false;
    if (el.discardHeld) el.discardHeld.textContent = 'Discard held';
  }

  function pressDiscardHeld() {
    if (!discardHeldArmed) {
      discardHeldArmed = true;
      el.discardHeld.textContent = 'Press again to discard';
      clearTimeoutFn(discardHeldTimer);
      discardHeldTimer = setTimeoutFn(disarmDiscardHeld, CLEAR_ARM_TIMEOUT_MS);
      return;
    }
    disarmDiscardHeld();
    runtime.discardHeld();
  }

  function pressDiscard() {
    if (!discardArmed) {
      discardArmed = true;
      el.discard.textContent = 'Press again to discard';
      clearTimeoutFn(discardTimer);
      discardTimer = setTimeoutFn(disarmDiscard, CLEAR_ARM_TIMEOUT_MS);
      return;
    }
    disarmDiscard();
    runtime.discardAllWaiting();
  }

  function render() {
    if (!active) return;
    renderStatusBar();
    renderNextCard();
    renderWaiting();
  }

  function beginHeldEdit() {
    if (!runtime.beginHeldEdit()) return;
    el.nextEdit.value = runtime.holdState().cards[0] || '';
    el.nextEdit.focus();
    el.nextEdit.select?.();
  }

  function finishHeldEdit(save) {
    if (!runtime.holdState().editing) return;
    if (save && runtime.commitHeldEdit(el.nextEdit.value)) return;
    runtime.cancelHeldEdit();
  }

  el.nextEdit.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      finishHeldEdit(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finishHeldEdit(false);
    }
  });
  el.nextSendButton.addEventListener('click', () => runtime.sendHeldNow());
  el.nextEditButton.addEventListener('click', beginHeldEdit);
  el.nextRejectButton.addEventListener('click', () => runtime.rejectHeld());
  el.sendNow?.addEventListener('click', () => runtime.sendNow());
  el.discard.addEventListener('click', pressDiscard);
  el.discardHeld?.addEventListener('click', pressDiscardHeld);
  el.discardHeld?.addEventListener('blur', disarmDiscardHeld);
  el.rejectUndo?.addEventListener('click', () => runtime.undoReject());
  el.discard.addEventListener('blur', disarmDiscard);
  el.holdTv?.addEventListener('change', () => runtime.setHoldTv(el.holdTv.checked));

  if (el.holdSeconds) {
    el.holdSeconds.min = '0';
    el.holdSeconds.max = String(MAX_HOLD_SECONDS);
    el.holdSeconds.value = String(holdSeconds);
    setText(el.holdSecondsValue, holdSeconds === 0 ? 'off' : `${holdSeconds}s`);
    el.holdSeconds.addEventListener('input', () => {
      holdSeconds = clampHoldSeconds(el.holdSeconds.value);
      storage?.setItem?.(STORAGE.holdSeconds, String(holdSeconds));
      setText(el.holdSecondsValue, holdSeconds === 0 ? 'off' : `${holdSeconds}s`);
      if (active) runtime.setHoldSeconds(holdSeconds);
    });
  }

  // Keys work on the board only, and never while typing or when a control already owns the key.
  documentImpl.addEventListener?.('keydown', (event) => {
    if (!active || event.ctrlKey || event.metaKey || event.altKey) return;
    if (runtime.isTypingTarget(event.target)) return;
    if (ctx.state.settingsOpen || ctx.state.viewPanelOpen) return;
    const key = event.key.toLowerCase();
    const onControl = ['BUTTON', 'A', 'SUMMARY'].includes(event.target?.tagName);
    const hold = runtime.holdState();
    if (key === 's') {
      event.preventDefault();
      runtime.sendNow();
    } else if (key === 'enter' && hold.cards.length && !onControl) {
      event.preventDefault();
      runtime.sendHeldNow();
    } else if (key === 'e' && hold.cards.length) {
      event.preventDefault();
      beginHeldEdit();
    } else if (key === 'x' && hold.cards.length) {
      event.preventDefault();
      runtime.rejectHeld();
    }
  });

  function applyBoard() {
    const next = isBoardActive(preference, tvConnected) && isWide();
    el.root.classList.toggle('is-board', next);
    el.toggle?.setAttribute('aria-pressed', String(next));
    if (next === active) return;
    active = next;
    // The rail's status word belongs in the board's top bar; same element, so nothing duplicates.
    if (railStatus && el.statusSlot && railStatusHome?.parent) {
      if (next) el.statusSlot.appendChild(railStatus);
      else railStatusHome.parent.insertBefore(railStatus, railStatusHome.next);
    }
    // Off means today's behaviour exactly: no hold, and nothing left held back.
    if (!next && el.holdTv) el.holdTv.checked = false;
    runtime.setHoldTv(false);
    runtime.setHoldSeconds(next ? holdSeconds : 0);
    render();
  }

  el.toggle?.addEventListener('click', () => {
    preference = nextBoardPreference(active, tvConnected);
    if (preference) storage?.setItem?.(STORAGE.board, preference);
    else storage?.removeItem?.(STORAGE.board);
    applyBoard();
  });

  ctx.onBoardChange = render;
  const ticker = setIntervalFn(() => {
    if (!active) return;
    renderNextCountdown();
    setText(el.nextSend, describeNextSend(ctx.state, nowFn()));
  }, TICK_MS);
  ticker?.unref?.();

  wideQuery?.addEventListener?.('change', applyBoard);
  applyBoard();

  return {
    setTvConnected(connected) {
      tvConnected = Boolean(connected);
      applyBoard();
      renderStatusBar();
    },
    isActive: () => active
  };
}

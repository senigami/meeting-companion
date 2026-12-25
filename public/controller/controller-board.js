import { EDIT_LIMIT_MS, EDIT_WARN_MS } from '../services/card-hold.js';
import { isChunkInFlight } from '../services/transcript-bucket.js';
import { normalizeText } from '../services/text.js';
import { renderReadyCheck, setSettingsSection } from './view.js';
import { HTTPS_ONLY_MESSAGE, addVideoLink, isDirectMediaUrl, isHttpsLink, moveVideoLink, removeVideoLink, updateVideoLink } from '../services/sign-video.js';

// Controller board: when the TV is in its own window this page stops being the reader's screen and
// becomes the operator's board. The layout is CSS under #root.is-board (styles/board.css); this file
// only decides when it is on, keeps its text current, and wires the hold-and-review and
// waiting-block controls onto runtime.js.

const STORAGE = {
  board: 'controllerBoard',
  holdSeconds: 'holdSeconds',
  sourceSplit: 'boardSourceSplit',
  columns: 'boardColumns'
};

export const DEFAULT_SOURCE_SPLIT = 60;
const MIN_SOURCE_SPLIT = 30;
const MAX_SOURCE_SPLIT = 80;

export function clampSourceSplit(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_SOURCE_SPLIT;
  return Math.min(MAX_SOURCE_SPLIT, Math.max(MIN_SOURCE_SPLIT, Math.round(parsed)));
}

// Where the source divider's centre sits, in the same units as the inputs. The card grid is
// `split% minmax(0, 1fr)` with a column gap over the card's content box, so the middle of the gap
// is contentLeft + contentWidth * split / 100 + gap / 2.
export function sourceDividerCentre({ contentLeft, contentWidth, gap, split }) {
  return contentLeft + (contentWidth * split) / 100 + gap / 2;
}

// The split that puts the divider's centre at x, the inverse of sourceDividerCentre.
export function sourceSplitAt({ contentLeft, contentWidth, gap, x }) {
  if (!(contentWidth > 0)) return DEFAULT_SOURCE_SPLIT;
  return ((x - contentLeft - gap / 2) / contentWidth) * 100;
}

export const DEFAULT_BOARD_COLUMNS = { left: 300, right: 340 };
export const MIN_SIDE_COLUMN = 240;
export const MIN_CENTRE_COLUMN = 480;
const COLUMN_STEP = 16;
// The board grid's padding and its two gaps (8px each), which the three columns do not get to use.
const BOARD_GRID_CHROME = 32;

// The side columns are at least 240px and the centre at least 480px, so together they fit `available`
// (the root's width) when it is known. `side` is the column being changed: it gives way first.
export function clampBoardColumns(columns, available = Infinity, side = 'left') {
  const read = (value, fallback) => {
    const parsed = Math.round(Number(value));
    return Number.isFinite(parsed) ? Math.max(MIN_SIDE_COLUMN, parsed) : fallback;
  };
  let left = read(columns?.left, DEFAULT_BOARD_COLUMNS.left);
  let right = read(columns?.right, DEFAULT_BOARD_COLUMNS.right);
  const room = Number.isFinite(available) ? available - BOARD_GRID_CHROME - MIN_CENTRE_COLUMN : Infinity;
  const over = () => left + right - room;
  if (over() > 0) {
    if (side === 'right') right = Math.max(MIN_SIDE_COLUMN, right - over());
    else left = Math.max(MIN_SIDE_COLUMN, left - over());
  }
  if (over() > 0) {
    if (side === 'right') left = Math.max(MIN_SIDE_COLUMN, left - over());
    else right = Math.max(MIN_SIDE_COLUMN, right - over());
  }
  return { left, right };
}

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
  // Editing stops the clock too, but that is not the operator's Pause AI and must not read like it.
  if (state.boardDraft?.pausing) return 'Paused for editing';
  const countdown = state.wallCountdown;
  if (countdown?.state === 'running') {
    const remaining = countdown.durationSeconds - (now - countdown.startedAt) / 1000;
    return remaining > 0 ? `Next send in ${Math.ceil(remaining)}s` : 'Sending now';
  }
  if (countdown?.state === 'overrun') return 'Waiting for the last send';
  return 'Not running';
}

// The interval actually in force, and who decided it, so the operator never has to guess from a
// slider's position.
export function describeSpeed(state) {
  const pacing = state.pacing;
  const seconds = pacing?.intervalSeconds ?? state.summaryIntervalSeconds;
  if (!Number.isFinite(seconds)) return '';
  const why = pacing?.source === 'prayer' ? 'prayer' : pacing?.source === 'override' ? 'set by hand' : 'Auto';
  // A hand-set pair must not read as the reading-pace default.
  if (state.speedLocked === false && pacing?.source !== 'prayer' && Number.isFinite(pacing?.maxWords)) {
    return `Cards every ${seconds}s, ${pacing.maxWords} words (unlocked)`;
  }
  return `Cards every ${seconds}s (${why})`;
}

// Words per second is what the reader has to keep up with; the two sliders move it together.
export function describeWordsPerSecond(state) {
  const pacing = state.pacing;
  const words = pacing?.maxWords;
  const seconds = pacing?.intervalSeconds;
  if (!Number.isFinite(words) || !Number.isFinite(seconds) || seconds <= 0) return '';
  const unlocked = state.speedLocked === false && pacing.source !== 'prayer' ? ' (unlocked)' : '';
  return `${(words / seconds).toFixed(1)} words per second (${words} words every ${seconds}s)${unlocked}`;
}

// The words on the TV capsule; the popover and the banner say the longer version.
export function describeTvStatus({ connected, videoShowing }) {
  if (connected && videoShowing) return 'TV showing website';
  return connected ? 'TV connected' : 'TV not connected';
}

// The deck's collapsed row: what the reader is paced at and how long each card is held.
// A drag is a run of neighbour swaps, since the runtime moves an entry one place at a time.
export function speakerReorderSteps(from, to) {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from === to) return [];
  const step = to > from ? 1 : -1;
  const steps = [];
  for (let index = from; index !== to; index += step) steps.push([index, step]);
  return steps;
}

// Dropping on the top half of a row lands before it, the bottom half after it.
export function speakerDropIndex(from, over, after) {
  const slot = after ? over + 1 : over;
  return from < slot ? slot - 1 : slot;
}

const MODE_WORDS = { speaker: 'speaker', information: 'info', song: 'song', prayer: 'prayer' };

export function describePace(state, holdSeconds) {
  const pacing = state.pacing;
  const words = pacing?.maxWords ?? state.summaryMaxWords;
  const seconds = pacing?.intervalSeconds ?? state.summaryIntervalSeconds;
  if (!Number.isFinite(words) || !Number.isFinite(seconds)) return '';
  const why = pacing?.source === 'prayer' ? 'prayer' : pacing?.source === 'override' || state.speedLocked === false ? 'set by hand' : 'Auto';
  return `${words} words every ${seconds}s, ${why}. Hold ${holdSeconds === 0 ? 'off' : `${holdSeconds}s`}.`;
}

// A short age for rows and lines: 9s, 3m.
export function formatAgo(ms) {
  const seconds = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  return seconds < 90 ? `${seconds}s` : `${Math.round(seconds / 60)}m`;
}

export function formatElapsed(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pair = (value) => String(value).padStart(2, '0');
  return hours ? `${hours}:${pair(minutes)}:${pair(seconds)}` : `${pair(minutes)}:${pair(seconds)}`;
}

// The banner says why the reader is not getting cards. Exactly one reason shows, in this order: the
// TV is gone, the TV is on a website or video, the TV is held, an edit has been left open. Mic
// silence is not one of them: a quiet room is normal during prayer, so it stays a quiet word in the
// status capsule.
export function pickBoardBanner({ active, tvConnected, videoShowing, held, heldCount = 0, editing, editElapsedMs = 0 }) {
  if (!active) return null;
  if (!tvConnected) {
    return {
      reason: 'tv-gone',
      title: 'The TV window is not connected',
      detail: 'The reader is not getting cards. Open the TV window to bring them back.',
      action: 'Open TV window'
    };
  }
  if (videoShowing) {
    return {
      reason: 'website',
      title: 'The TV is showing a website',
      detail: `${videoShowing.label || 'A website'}. New cards are held until you go back, and the reader is not getting words.`,
      action: 'Back to cards'
    };
  }
  if (held) {
    return {
      reason: 'held',
      title: 'The TV is held',
      detail: heldCount ? `Nothing new goes out. ${heldCount} ${heldCount === 1 ? 'card is' : 'cards are'} held.` : 'Nothing new goes out until you resume.',
      action: 'Resume cards'
    };
  }
  if (editing && editElapsedMs >= EDIT_WARN_MS) {
    const left = Math.max(0, Math.ceil((EDIT_LIMIT_MS - editElapsedMs) / 1000));
    return {
      reason: 'edit',
      title: 'An edit is holding up the TV',
      detail: `The original goes out in ${left}s unless you send this one.`,
      action: 'Send now'
    };
  }
  return null;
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
  return { setTvConnected() {}, isActive: () => false, refresh() {} };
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
    tvCapsule: $('boardTvCapsule'),
    tvDot: $('boardTvDot'),
    tvPopover: $('boardTvPopover'),
    tvPopoverTitle: $('boardTvPopoverTitle'),
    tvPopoverNote: $('boardTvPopoverNote'),
    readyRun: $('boardReadyRun'),
    banner: $('boardBanner'),
    bannerTitle: $('boardBannerTitle'),
    bannerDetail: $('boardBannerDetail'),
    bannerAction: $('boardBannerAction'),
    status: $('railStatus'),
    statusElapsed: $('railStatusElapsed'),
    startLabel: $('startListeningLabel'),
    speed: $('boardSpeed'),
    nextSend: $('boardNextSend'),
    sendNow: $('boardSendNow'),
    holdTv: $('holdTv'),
    holdTvCount: $('holdTvCount'),
    discardHeld: $('boardDiscardHeld'),
    nextPanel: $('boardNext'),
    rejected: $('boardRejected'),
    rejectedText: $('boardRejectedText'),
    rejectUndo: $('boardRejectUndo'),
    nextCard: $('boardNextCard'),
    nextEdit: $('boardNextEdit'),
    nextRing: $('boardNextRingFill'),
    nextRingNumber: $('boardNextRingNumber'),
    nextSent: $('boardNextSent'),
    nextHeard: $('boardNextHeard'),
    nextHeardText: $('boardNextHeardText'),
    nextMeta: $('boardNextMeta'),
    nextMetaIcon: $('boardNextMetaIcon'),
    nextMetaName: $('boardNextMetaName'),
    nextMetaMode: $('boardNextMetaMode'),
    nextTitle: $('boardNextTitle'),
    nextSendButton: $('boardNextSendButton'),
    nextEditButton: $('boardNextEditButton'),
    nextHoldNote: $('boardNextHoldNote'),
    tvStripTitle: $('boardTvStripTitle'),
    tvNow: $('boardTvNow'),
    tvNowDot: $('boardTvNowDot'),
    tvSent: $('boardTvSent'),
    waitingCount: $('boardWaitingCount'),
    deckToggle: $('boardDeckToggle'),
    deckSummary: $('boardDeckSummary'),
    speakersPanel: $('boardSpeakers'),
    speakersEdit: $('boardSpeakersEdit'),
    speakersList: $('boardSpeakersList'),
    composer: $('manualInput'),
    nextCountdown: $('boardNextCountdown'),
    nextQueue: $('boardNextQueue'),
    nextRejectButton: $('boardNextRejectButton'),
    newCard: $('boardNewCard'),
    draftCard: $('boardDraftCard'),
    draftEdit: $('boardDraftEdit'),
    draftSend: $('boardDraftSend'),
    draftDiscard: $('boardDraftDiscard'),
    nextEditActions: $('boardNextEditActions'),
    nextSave: $('boardNextSave'),
    nextSendNow: $('boardNextSendNow'),
    viewport: $('transcriptViewport'),
    wordsPerSecond: $('boardWordsPerSecond'),
    rateLock: $('boardRateLock'),
    // The deck's body: the sliders are inserted into it ahead of Hold each card.
    deck: $('boardDeckBody'),
    deckPanel: $('boardDeck'),
    display: $('display'),
    sourceDivider: $('boardSourceDivider'),
    leftDivider: $('boardLeftDivider'),
    rightDivider: $('boardRightDivider'),
    fullscreen: $('fullscreen'),
    openOutput: $('openOutput'),
    holdSeconds: $('holdSecondsInput'),
    holdSecondsValue: $('holdSecondsValue'),
    waitingList: $('boardWaitingList'),
    waitingEmpty: $('boardWaitingEmpty'),
    discard: $('boardDiscardWaiting'),
    videoPanel: $('boardSignVideo'),
    videoEmpty: $('boardSignVideoEmpty'),
    videoList: $('boardSignVideoList'),
    videoAddToggle: $('boardSignVideoAddToggle'),
    videoBack: $('boardSignVideoBack'),
    videoState: $('boardSignVideoState')
  };
  const moveQuery = (selector) => documentImpl?.querySelector?.(selector) || null;
  // The bootstrap fakes and any page without the board markup get a board that does nothing.
  if (!el.root?.classList || !el.waitingList || !el.nextCard || !el.nextEdit) return noopBoard();

  // The phone layout is a single column with its own sheet; the board is a wide-window layout, and a
  // hold gate with its panel hidden would swallow cards.
  const wideQuery = globalThis.matchMedia?.('(min-width: 901px)') || null;
  const isWide = () => (wideQuery ? wideQuery.matches : true);
  // Controls the board shows in its own bars are the rail's real nodes, moved while the board is on and
  // put back where they were when it is off. A comment marks each home, so a neighbour that has moved
  // too cannot misplace it. A page without the markup (or a fake one) simply moves nothing.
  const relocations = [];
  function planMove(node, slot, before = null) {
    const parent = node?.parentNode;
    if (!parent || !slot || !documentImpl.createComment) return;
    const anchor = documentImpl.createComment('');
    parent.insertBefore(anchor, node);
    relocations.push({ node, anchor, slot, before });
  }
  planMove($('railStatus'), el.statusSlot);
  planMove($('railStatusPopover'), el.statusSlot);
  planMove($('railNote'), $('boardNoteSlot'));
  for (const id of ['startListening', 'stopListening', 'pauseAi', 'undo']) planMove($(id), $('boardControlSlot'));
  // Clear sits alone at the far end, after a gap and a divider, away from Pause and Undo.
  planMove($('clear'), $('boardClearSlot'));
  planMove(moveQuery('.modeGrid'), $('boardModeSlot'));
  for (const id of ['viewButton', 'boardToggle', 'settingsButton']) planMove($(id), $('boardToolSlot'), $('boardShortcutsButton'));
  // The TV popover owns the two TV buttons: Open TV window while none is connected, Full screen once one is.
  planMove($('openOutput'), $('boardTvActions'));
  planMove($('fullscreen'), $('boardTvSwitches'));
  // Inserted before the hold row, so the deck reads: rate row and Lock, the three sliders, hold.
  for (const id of ['summaryMaxWordsField', 'summaryIntervalField', 'prayerIntervalField']) planMove($(id), el.deck, $('boardHoldRow'));
  // The Speakers panel edits the Settings program list in place: the same nodes, so the existing
  // handlers and saved state serve both and the two views cannot disagree.
  planMove(moveQuery('.speakerNameRow'), $('boardSpeakersWho'));
  planMove($('programList'), $('boardSpeakersList'), $('boardSpeakerAdd'));
  const fullscreenLabel = el.fullscreen?.querySelector?.('.buttonLabel') || null;
  const startLabel = el.startLabel;
  let tvConnected = false;
  let preference = storage?.getItem?.(STORAGE.board) || null;
  let active = false;
  let holdSeconds = clampHoldSeconds(storage?.getItem?.(STORAGE.holdSeconds) ?? DEFAULT_HOLD_SECONDS);
  let editingChunk = null;
  let sourceSplit = clampSourceSplit(storage?.getItem?.(STORAGE.sourceSplit) ?? DEFAULT_SOURCE_SPLIT);
  let discardArmed = false;
  let discardTimer = null;
  // Two numbers and nothing else; anything unreadable is the default.
  function readStoredColumns() {
    try {
      return JSON.parse(storage?.getItem?.(STORAGE.columns) ?? 'null');
    } catch {
      return null;
    }
  }
  let columns = clampBoardColumns(readStoredColumns());

  function setText(node, text) {
    if (node && node.textContent !== text) node.textContent = text;
  }

  function renderStatusBar() {
    const videoShowing = ctx.state.videoShowing;
    setText(el.tvStatus, describeTvStatus({ connected: tvConnected, videoShowing }));
    if (el.tvStatus) el.tvStatus.dataset.connected = String(tvConnected);
    // A board the operator forced on with no TV window behind it would otherwise look fine.
    const problem = active && !tvConnected;
    if (el.tvStatus) el.tvStatus.dataset.problem = String(problem);
    const capsuleState = !tvConnected ? (problem ? 'problem' : 'idle') : videoShowing ? 'warn' : 'ok';
    if (el.tvCapsule) el.tvCapsule.dataset.state = capsuleState;
    if (el.tvDot) el.tvDot.dataset.state = capsuleState;
    renderTvPopoverText(videoShowing);
    setText(el.speed, describeSpeed(ctx.state));
    setText(el.deckSummary, describePace(ctx.state, holdSeconds));
    setText(el.nextSend, describeNextSend(ctx.state, nowFn()));
    if (el.sendNow) el.sendNow.disabled = !(ctx.state.transcriptChunks.length || String(ctx.state.transcriptPreview || '').trim());
    setText(el.wordsPerSecond, describeWordsPerSecond(ctx.state));
    renderFullscreenButton();
    renderTvSlot();
    renderListeningSlot();
    renderElapsed();
    renderBanner();
    renderTvStrip();
    if (el.rateLock) el.rateLock.checked = ctx.state.speedLocked !== false;
  }

  function renderTvPopoverText(videoShowing) {
    if (videoShowing && tvConnected) {
      setText(el.tvPopoverTitle, 'TV showing website');
      setText(el.tvPopoverNote, `${videoShowing.label || 'A website'} is on the TV. Cards come back when you go back to cards.`);
    } else if (tvConnected) {
      setText(el.tvPopoverTitle, 'TV connected');
      setText(el.tvPopoverNote, 'The TV window is open and getting cards.');
    } else {
      setText(el.tvPopoverTitle, 'TV not connected');
      setText(el.tvPopoverNote, 'Open the TV window to show cards.');
    }
  }

  // Start listening and Stop share one slot: board.css shows whichever one is enabled, and the rail's
  // short "Start" reads in full here.
  function renderListeningSlot() {
    if (startLabel) setText(startLabel, 'Start listening');
  }

  function renderElapsed() {
    if (!el.statusElapsed) return;
    // The runtime stamps when listening actually began; with no stamp there is no honest clock to show.
    const since = ctx.state.listeningSince;
    if (!ctx.state.listening || !Number.isFinite(since)) {
      setText(el.statusElapsed, '');
      return;
    }
    setText(el.statusElapsed, formatElapsed(nowFn() - since));
  }

  // One reason at a time, one button each. The buttons reuse what the board already does.
  let bannerReason = '';
  function renderBanner() {
    if (!el.banner) return;
    const hold = runtime.holdState();
    const banner = pickBoardBanner({
      active,
      tvConnected,
      videoShowing: ctx.state.videoShowing,
      held: hold.held,
      heldCount: hold.cards.length,
      editing: hold.editing,
      editElapsedMs: hold.editElapsedMs
    });
    el.banner.hidden = !banner;
    bannerReason = banner?.reason || '';
    el.banner.dataset.reason = bannerReason;
    if (!banner) return;
    setText(el.bannerTitle, banner.title);
    setText(el.bannerDetail, banner.detail);
    setText(el.bannerAction, banner.action);
  }

  function pressBannerAction() {
    if (bannerReason === 'tv-gone') el.openOutput?.click?.();
    else if (bannerReason === 'website') backToCards();
    else if (bannerReason === 'held') {
      if (el.holdTv) el.holdTv.checked = false;
      runtime.setHoldTv(false);
    } else if (bannerReason === 'edit') {
      finishHeldEdit('send');
      el.nextEdit.blur?.();
    }
    render();
  }

  // What the TV is showing, in words, and the last card it was given.
  function renderTvStrip() {
    const videoShowing = ctx.state.videoShowing;
    const items = Array.isArray(ctx.state.transcriptItems) ? ctx.state.transcriptItems : [];
    const last = items.length ? items[items.length - 1] : null;
    let line = 'No TV window connected';
    let state = 'idle';
    if (tvConnected && videoShowing) {
      line = `Website: ${videoShowing.label || 'website'}`;
      state = 'warn';
    } else if (tvConnected) {
      line = ctx.state.tvFullscreen ? 'Showing cards, full screen' : 'Showing cards';
      state = 'ok';
    }
    setText(el.tvNow, line);
    if (el.tvNowDot) el.tvNowDot.dataset.state = state;
    if (tvConnected && videoShowing) setText(el.tvSent, 'Cards are held. Go back to resume.');
    else setText(el.tvSent, last ? `Last sent ${formatAgo(nowFn() - (last.createdAt || nowFn()))} ago` : '');
    // The thumbnail mirrors the TV, so while a website is up it shows the website's name and nothing else.
    if (el.display?.dataset) {
      el.display.dataset.website = String(Boolean(tvConnected && videoShowing));
      el.display.dataset.websiteLabel = videoShowing?.label || '';
    }
    // The held card's edge takes the mode it was held in; the selected mode is only the fallback when nothing is held.
    if (el.nextCard?.dataset) el.nextCard.dataset.cardMode = runtime.holdState().modes?.[0] || ctx.state.mode || 'speaker';
  }

  // One toolbar slot, two buttons with one showing: with no TV window connected the rail's own Open TV
  // window button (same node, same handler) stands in for TV full screen, which has nothing to act on.
  function renderTvSlot() {
    const noTv = active && !tvConnected;
    if (el.openOutput) {
      el.openOutput.hidden = active && tvConnected;
      const label = active ? 'Open TV window' : 'Open TV window (O)';
      el.openOutput.setAttribute?.('title', label);
      el.openOutput.setAttribute?.('aria-label', 'Open TV window');
      // The popover button names the action in full; the rail's list row is just the place.
      const openLabel = el.openOutput.querySelector?.('.buttonLabel');
      if (openLabel) setText(openLabel, active ? 'Open TV window' : 'TV window');
    }
    if (el.fullscreen) el.fullscreen.hidden = noTv;
  }

  // On the board Full acts on the TV window, so the button shows the TV's own state, as it reports it.
  function renderFullscreenButton() {
    if (!el.fullscreen || !active) return;
    const on = Boolean(ctx.state.tvFullscreen);
    const label = on ? 'Exit TV full screen' : 'Ask the TV window to go full screen';
    if (fullscreenLabel) setText(fullscreenLabel, on ? 'Exit full screen' : 'Full screen');
    el.fullscreen.setAttribute?.('aria-pressed', String(on));
    el.fullscreen.setAttribute?.('aria-label', label);
    el.fullscreen.setAttribute?.('title', label);
  }

  const RING_LENGTH = 2 * Math.PI * 22;
  function renderNextCountdown() {
    const hold = runtime.holdState();
    const coming = !hold.cards.length && !hold.editing ? /^Next send in (\d+)s$/.exec(describeNextSend(ctx.state, nowFn())) : null;
    setText(el.nextCountdown, coming ? `The next card appears here about ${coming[1]}s from now` : describeHoldCountdown(hold));
    setText(el.nextHoldNote, holdSeconds === 0 ? 'Hold each card: off' : `Hold each card ${holdSeconds}s`);
    if (el.nextPanel) el.nextPanel.dataset.warning = String(hold.editing && hold.editElapsedMs >= EDIT_WARN_MS);
    // The ring freezes where it was while the clock is stopped for editing. It reads the same value the
    // old progress bar did: how much of the hold has gone.
    const frozen = hold.editing || hold.draftPausing;
    if (el.nextRing && !frozen) {
      const progress = hold.remainingMs !== null && hold.holdMs > 0 ? 1 - hold.remainingMs / hold.holdMs : 0;
      const shown = Math.min(1, Math.max(0, progress));
      el.nextRing.style.strokeDasharray = String(RING_LENGTH);
      el.nextRing.style.strokeDashoffset = String(RING_LENGTH * shown);
      el.nextRing.dataset.progress = String(shown);
    }
    const counting = hold.cards.length > 0 && hold.remainingMs !== null && hold.remainingMs !== undefined && !frozen;
    if (counting) setText(el.nextRingNumber, String(Math.max(0, Math.ceil(hold.remainingMs / 1000))));
    else if (!hold.cards.length) setText(el.nextRingNumber, '');
    else setText(el.nextRingNumber, '\u2013');
  }

  // That card's own speaker and mode, not the ones selected now.
  function renderNextMeta(speaker, mode, show) {
    if (!el.nextMeta) return;
    const key = MODE_WORDS[mode] ? mode : 'speaker';
    const name = normalizeText(speaker);
    el.nextMeta.hidden = !show;
    if (el.nextMetaIcon) el.nextMetaIcon.className = `mode-icon icon-${key}`;
    setText(el.nextMetaName, name);
    setText(el.nextMetaMode, name ? `, ${MODE_WORDS[key]}` : MODE_WORDS[key]);
  }

  function renderNextCard() {
    const hold = runtime.holdState();
    const hasCard = hold.cards.length > 0;
    // The edit that was open has ended on its own (limit reached, card sent): drop the draft too.
    if (hold.draft === 'held-edit' && !hold.editing) runtime.endDraft();
    const draft = runtime.holdState().draft;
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
    // A draft owns the field; rewriting it would replace what the operator is typing.
    if (!draft && el.nextEdit.value !== (hold.cards[0] || '')) el.nextEdit.value = hold.cards[0] || '';
    el.nextEdit.readOnly = !hasCard;
    if (el.nextRejectButton) el.nextRejectButton.disabled = !hasCard;
    if (el.nextSendButton) el.nextSendButton.disabled = !hasCard;
    if (el.nextEditButton) el.nextEditButton.disabled = !hasCard;
    if (el.nextEditActions) el.nextEditActions.hidden = draft !== 'held-edit';
    const behind = hold.cards.length - 1;
    // With nothing held the card that is on the TV stays here, dimmed, so the column never goes blank.
    const items = Array.isArray(ctx.state.transcriptItems) ? ctx.state.transcriptItems : [];
    const last = !hasCard && items.length ? items[items.length - 1] : null;
    if (el.nextPanel) el.nextPanel.dataset.empty = String(!hasCard);
    el.nextEdit.hidden = !hasCard && Boolean(last);
    if (el.nextSent) {
      el.nextSent.hidden = !last;
      setText(el.nextSent, last ? last.text : '');
    }
    setText(el.nextTitle, last ? 'On the TV now' : 'Next card');
    if (el.tvStripTitle) setText(el.tvStripTitle, last ? 'TV window' : 'On the TV now');
    const heard = hasCard ? hold.heard?.[0] : last?.sourceText;
    if (el.nextHeard) el.nextHeard.hidden = !heard;
    setText(el.nextHeardText, heard || '');
    renderNextMeta(hasCard ? hold.speakers?.[0] : last?.speaker, hasCard ? hold.modes?.[0] : last?.mode, hasCard || Boolean(last));
    if (behind > 0) setText(el.nextQueue, `${behind} more held behind it`);
    else if (last) setText(el.nextQueue, `Sent ${formatAgo(nowFn() - (last.createdAt || nowFn()))} ago. Nothing is held.`);
    else setText(el.nextQueue, '');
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
    setText(el.waitingCount, rows.length ? `${rows.length} ${rows.length === 1 ? 'line' : 'lines'}` : '');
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
    if (isChunkInFlight(chunk, ctx.state.inFlightChunks)) {
      row.dataset.state = 'sending';
      row.appendChild(label);
      const tag = documentImpl.createElement('span');
      tag.className = 'boardChunkTag';
      tag.textContent = 'sending';
      row.appendChild(tag);
      return row;
    }
    // The words themselves open the edit; the X beside them removes the line.
    const edit = buildRowButton(text, `Edit: ${text}`, () => beginChunkEdit(chunk, row));
    edit.className = 'boardChunkText boardChunkEdit';
    row.appendChild(edit);
    // How long the line has been waiting; the ticker keeps it current.
    if (Number.isFinite(chunk.at) && chunk.at > 1e11) {
      const age = documentImpl.createElement('span');
      age.className = 'boardChunkAge';
      age.dataset.at = String(chunk.at);
      age.textContent = formatAgo(nowFn() - chunk.at);
      row.appendChild(age);
    }
    // Edit and Remove take the age's place on hover or focus, in a slot as wide as both, so nothing rewraps.
    const pencil = iconButton('pencil', `Edit: ${text}`, '\u270e', () => beginChunkEdit(chunk, row));
    pencil.title = 'Edit this line before it is sent';
    pencil.className += ' boardChunkAction boardChunkPencil';
    const remove = iconButton('x-circle', `Remove: ${text}`, '\u00d7', () => runtime.removeWaitingChunk(chunk, 'remove'));
    remove.title = 'Remove this line before it is sent';
    remove.className += ' boardChunkAction boardChunkRemove';
    row.append(pencil, remove);
    // Delete on the focused line removes it, the same as the button.
    row.addEventListener('keydown', (event) => {
      if (event.key !== 'Delete' || event.target?.tagName === 'INPUT') return;
      event.preventDefault();
      runtime.removeWaitingChunk(chunk, 'remove');
    });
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
    // A click should leave the caret after the words so typing carries on, not replace them.
    input.setSelectionRange?.(input.value.length, input.value.length);
  }

  function disarmDiscard() {
    clearTimeoutFn(discardTimer);
    discardTimer = null;
    if (!discardArmed) return;
    discardArmed = false;
    el.discard.textContent = 'Discard all';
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

  let videoMessage = '';
  // The row the operator showed, so a highlight survives two websites sharing a name.
  let shownUrl = null;
  // The row open for editing: its index, or -1 for the add form at the bottom of the list.
  let siteEditing = null;
  let siteDraft = null;
  let siteError = '';
  let siteFocus = null;
  let siteRefs = null;
  let siteDeleteArmed = false;
  let siteDeleteTimer = null;
  let siteDragFrom = null;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function saveSites(links) {
    if (ctx.saveSignVideoLinks) {
      ctx.saveSignVideoLinks(links);
      return;
    }
    ctx.state.signVideoLinks = links;
    render();
  }

  function closeSiteEditor() {
    siteEditing = null;
    siteDraft = null;
    siteError = '';
    siteDeleteArmed = false;
    clearTimeoutFn(siteDeleteTimer);
  }

  function iconButton(icon, label, glyph, onClick) {
    const button = documentImpl.createElement('button');
    button.type = 'button';
    button.className = 'boardIconButton';
    button.setAttribute('aria-label', label);
    button.title = label;
    const svg = documentImpl.createElementNS?.(SVG_NS, 'svg');
    if (svg) {
      svg.setAttribute('class', 'controlIcon');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      const use = documentImpl.createElementNS(SVG_NS, 'use');
      use.setAttribute('href', `#icon-${icon}`);
      svg.append(use);
      button.append(svg);
    } else {
      button.textContent = glyph;
    }
    button.addEventListener('click', onClick);
    return button;
  }

  function textButton(text, className, onClick) {
    const button = documentImpl.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = text;
    button.addEventListener('click', onClick);
    return button;
  }

  function showingIndex(links, showing) {
    if (!showing) return -1;
    const byUrl = shownUrl ? links.findIndex((link) => link.url === shownUrl) : -1;
    return byUrl >= 0 ? byUrl : links.findIndex((link) => link.label === showing.label);
  }

  function buildSiteRow(link, index, current, showing) {
    const row = documentImpl.createElement('li');
    row.className = 'boardSite';
    row.dataset.siteIndex = String(index);
    if (index === current) row.dataset.showing = 'true';
    row.draggable = false;
    const name = documentImpl.createElement('span');
    name.className = 'boardSiteName';
    name.textContent = link.label;
    name.title = link.url;
    // A video file and a web page get different symbols, so the list reads at a glance.
    const kindSvg = documentImpl.createElementNS?.(SVG_NS, 'svg');
    if (kindSvg) {
      kindSvg.setAttribute('class', 'boardSiteKind');
      kindSvg.setAttribute('viewBox', '0 0 24 24');
      kindSvg.setAttribute('aria-hidden', 'true');
      const kindUse = documentImpl.createElementNS(SVG_NS, 'use');
      kindUse.setAttribute('href', isDirectMediaUrl(link.url) ? '#icon-video' : '#icon-globe');
      kindSvg.append(kindUse);
      name.prepend(kindSvg);
    }
    const edit = iconButton('pencil', `Edit ${link.label}`, '✎', () => {
      siteEditing = index;
      siteDraft = null;
      siteError = '';
      siteFocus = 'name';
      renderSignVideo();
    });
    if (index === current) {
      const sub = documentImpl.createElement('span');
      sub.className = 'boardSiteSub';
      sub.textContent = 'On the TV now';
      name.append(sub);
    }
    // The row on the TV reads Showing, and pressing it takes the website off.
    const send = index === current
      ? textButton('Showing', 'boardSiteShow', backToCards)
      : textButton('Show', 'boardSiteShow', () => showLink(index));
    send.setAttribute('aria-label', index === current ? `Showing ${link.label}: back to cards` : `Show ${link.label} on the TV`);
    send.title = index === current ? 'Back to cards' : `Show ${link.label} on the TV`;
    // One website at a time: another row waits until this one is taken off the TV.
    send.disabled = Boolean(showing) && index !== current;
    // A link saved before https was required still loads, but the TV cannot frame it.
    if (index !== current && !isHttpsLink(link.url)) {
      send.disabled = true;
      send.title = HTTPS_ONLY_MESSAGE;
    }
    // A drag may only begin on the grip: the row turns draggable while the pointer is down on it, so a
    // press on the name or a button never reorders anything.
    const handle = iconButton('grip', `Reorder ${link.label}`, '⋮⋮', () => {});
    handle.className = 'boardSiteHandle';
    handle.tabIndex = -1;
    let handleDown = false;
    const releaseHandle = () => {
      handleDown = false;
      row.draggable = false;
      documentImpl.removeEventListener?.('pointerup', releaseHandle);
    };
    handle.addEventListener('pointerdown', () => {
      // Dragging while an editor is open would shift the index the editor stands for.
      if (siteEditing !== null) return;
      handleDown = true;
      row.draggable = true;
      documentImpl.addEventListener?.('pointerup', releaseHandle);
    });
    edit.className += ' boardSiteEdit';
    row.append(handle, name, edit, send);
    row.addEventListener('dragstart', (event) => {
      if (!handleDown) {
        event.preventDefault();
        return;
      }
      siteDragFrom = index;
      event.dataTransfer?.setData?.('text/plain', String(index));
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    });
    row.addEventListener('dragover', (event) => {
      if (siteDragFrom === null) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      row.classList.toggle('isDropTarget', true);
    });
    row.addEventListener('dragleave', () => row.classList.toggle('isDropTarget', false));
    row.addEventListener('dragend', () => {
      releaseHandle();
      siteDragFrom = null;
      row.classList.toggle('isDropTarget', false);
    });
    row.addEventListener('drop', (event) => {
      event.preventDefault();
      const from = siteDragFrom;
      siteDragFrom = null;
      row.classList.toggle('isDropTarget', false);
      if (from !== null) saveSites(moveVideoLink(ctx.state.signVideoLinks, from, index));
    });
    return row;
  }

  function buildSiteEditor(link, index) {
    const draft = siteDraft || (link
      ? { label: link.label, url: link.url }
      : { label: '', url: '' });
    const item = documentImpl.createElement('li');
    item.className = 'boardSite boardSiteEditor';
    const field = (text, input) => {
      const wrap = documentImpl.createElement('label');
      wrap.className = 'boardSiteField';
      const caption = documentImpl.createElement('span');
      caption.textContent = text;
      wrap.append(caption, input);
      return wrap;
    };
    const nameInput = documentImpl.createElement('input');
    nameInput.type = 'text';
    nameInput.maxLength = 60;
    nameInput.value = draft.label;
    const urlInput = documentImpl.createElement('input');
    urlInput.type = 'url';
    urlInput.placeholder = 'https://';
    urlInput.value = draft.url;
    const error = documentImpl.createElement('p');
    error.className = 'boardSiteError';
    error.setAttribute('role', 'alert');
    error.textContent = siteError;
    error.hidden = !siteError;
    const hint = documentImpl.createElement('p');
    hint.className = 'boardSiteHint';
    hint.textContent = 'Some sites refuse to appear on the TV. If the TV stays blank, press Back to cards.';

    const read = () => ({ label: nameInput.value, url: urlInput.value });
    const save = () => {
      const values = read();
      const links = ctx.state.signVideoLinks || [];
      const result = index === -1 ? addVideoLink(links, values) : updateVideoLink(links, index, values);
      if (!result.ok) {
        siteDraft = values;
        siteError = result.reason;
        siteFocus = 'name';
        renderSignVideo();
        return;
      }
      closeSiteEditor();
      saveSites(result.links);
    };
    const cancel = () => {
      closeSiteEditor();
      renderSignVideo();
    };
    // The order can be changed here as well as by dragging, so it is not mouse-only. The typed
    // values ride along so moving a website never throws away an edit in progress.
    const move = (offset, focusKey) => {
      const links = ctx.state.signVideoLinks || [];
      const moved = moveVideoLink(links, index, index + offset);
      if (moved === links) return;
      siteDraft = read();
      siteEditing = index + offset;
      siteFocus = focusKey;
      saveSites(moved);
    };
    const links = ctx.state.signVideoLinks || [];
    const actions = documentImpl.createElement('div');
    actions.className = 'boardSiteActions';
    actions.append(textButton('Save', 'primary boardRowButton', save), textButton('Cancel', 'boardRowButton', cancel));
    let up = null;
    let down = null;
    if (link) {
      up = iconButton('arrow-up', `Move ${link.label} up`, '↑', () => move(-1, 'up'));
      down = iconButton('arrow-down', `Move ${link.label} down`, '↓', () => move(1, 'down'));
      up.disabled = index === 0;
      down.disabled = index === links.length - 1;
      const remove = textButton('Delete', 'boardRowButton', () => {
        if (!siteDeleteArmed) {
          siteDeleteArmed = true;
          remove.textContent = 'Press again to delete';
          clearTimeoutFn(siteDeleteTimer);
          siteDeleteTimer = setTimeoutFn(() => {
            siteDeleteArmed = false;
            remove.textContent = 'Delete';
          }, CLEAR_ARM_TIMEOUT_MS);
          return;
        }
        closeSiteEditor();
        saveSites(removeVideoLink(ctx.state.signVideoLinks, index));
      });
      actions.append(up, down, remove);
    }
    item.append(field('Name', nameInput), field('Web address', urlInput), hint, error, actions);
    item.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        cancel();
      } else if (event.key === 'Enter' && (event.target === nameInput || event.target === urlInput)) {
        event.preventDefault();
        save();
      }
    });
    siteRefs = { item, name: nameInput, up, down };
    return item;
  }

  function renderSignVideo() {
    if (!el.videoPanel || !el.videoList) return;
    const links = Array.isArray(ctx.state.signVideoLinks) ? ctx.state.signVideoLinks : [];
    const showing = ctx.state.videoShowing || null;
    if (!showing) shownUrl = null;
    el.videoEmpty.hidden = links.length > 0 || siteEditing === -1;
    el.videoPanel.dataset.showing = String(Boolean(showing));
    el.videoBack.hidden = !showing;
    el.videoAddToggle?.setAttribute?.('aria-expanded', String(siteEditing === -1));
    const current = showingIndex(links, showing);
    // Rebuilt only when something it draws changed, so a field the operator is typing in is never replaced.
    const signature = JSON.stringify([links, siteEditing, siteDraft, siteError, current, Boolean(showing)]);
    if (el.videoList.dataset.signature !== signature) {
      el.videoList.dataset.signature = signature;
      siteRefs = null;
      const rows = links.map((link, index) => (index === siteEditing ? buildSiteEditor(link, index) : buildSiteRow(link, index, current, showing)));
      if (siteEditing === -1) rows.push(buildSiteEditor(null, -1));
      el.videoList.replaceChildren(...rows);
      if (siteFocus && siteRefs) {
        const target = siteRefs[siteFocus] && !siteRefs[siteFocus].disabled ? siteRefs[siteFocus] : siteRefs.name;
        siteRefs.item.scrollIntoView?.({ block: 'nearest' });
        target.focus?.();
      }
      siteFocus = null;
    }
    setText(el.videoState, videoMessage || (showing ? `TV is showing a website: ${showing.label}` : ctx.state.videoNotice || ''));
  }

  function showLink(index) {
    const links = Array.isArray(ctx.state.signVideoLinks) ? ctx.state.signVideoLinks : [];
    const link = links[index];
    if (!link) return;
    videoMessage = '';
    // A file or a framed website is shown by the TV page itself, so that page has to be open and listening.
    if (!tvConnected) {
      videoMessage = 'Open the TV window first, then show the website.';
      renderSignVideo();
      return;
    }
    shownUrl = link.url;
    runtime.showVideo({ label: link.label, url: link.url });
    render();
  }

  function backToCards() {
    if (!ctx.state.videoShowing) return;
    videoMessage = '';
    runtime.hideVideo();
    render();
  }

  // The row for the current speaker carries the check; a name typed into the header-card field does not.
  function markActiveSpeaker() {
    const rows = el.speakersList?.querySelectorAll?.('.programRow') || [];
    const current = normalizeText(ctx.state.speakerName);
    for (const row of rows) {
      const name = normalizeText(row.querySelector?.('.programRowName')?.value);
      row.dataset.active = String(Boolean(current) && name === current);
    }
  }

  function render() {
    if (!active) return;
    markActiveSpeaker();
    renderStatusBar();
    renderNextCard();
    renderWaiting();
    renderSignVideo();
  }

  // Focusing the field stops both countdowns; leaving it starts them again. Typing with no draft open
  // (the card it was editing went out) opens a fresh one on the card now showing.
  function ensureDraft() {
    if (runtime.holdState().draft) return;
    if (runtime.holdState().cards.length) runtime.beginDraft('held-edit');
  }

  function caretToEnd() {
    const length = el.nextEdit.value.length;
    el.nextEdit.setSelectionRange?.(length, length);
  }

  function focusNextCard() {
    ensureDraft();
    el.nextEdit.focus();
    caretToEnd();
  }

  // 'send' is Enter, 'cancel' is Escape, 'keep' is leaving the field: the edit stays on the held card
  // and its countdown carries on.
  function finishHeldEdit(how) {
    if (runtime.holdState().draft !== 'held-edit') return;
    const text = el.nextEdit.value;
    if (how === 'send') runtime.commitHeldEdit(text);
    else if (how === 'keep') runtime.applyHeldEdit(text);
    runtime.endDraft();
    el.nextEdit.value = runtime.holdState().cards[0] || '';
  }

  // A new card lives at the bottom of the card list and touches nothing else: no pause, and AI cards
  // keep flowing. It reaches the TV only through Send.
  function openNewCard() {
    if (!el.draftCard || !el.draftEdit) return;
    el.draftCard.hidden = false;
    if (el.viewport) el.viewport.scrollTop = el.viewport.scrollHeight;
    el.draftEdit.focus();
  }

  function closeNewCard() {
    if (!el.draftCard) return;
    el.draftEdit.value = '';
    el.draftCard.hidden = true;
    el.draftEdit.blur?.();
  }

  function sendNewCard() {
    // No speaker, like the manual line it replaces: a leftover name must not attach to a typed note.
    if (!runtime.addLine(el.draftEdit.value, { speaker: '' })) return;
    closeNewCard();
  }

  el.draftEdit?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendNewCard();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeNewCard();
    }
  });
  el.draftSend?.addEventListener('click', sendNewCard);
  el.draftDiscard?.addEventListener('click', closeNewCard);

  el.nextEdit.addEventListener('focus', () => {
    ensureDraft();
    caretToEnd();
  });
  el.nextEdit.addEventListener('input', ensureDraft);
  // The browser would drop the caret where the click landed; the operator wants to carry on typing.
  el.nextEdit.addEventListener('mousedown', (event) => {
    if (el.nextEdit.readOnly || documentImpl.activeElement === el.nextEdit) return;
    event.preventDefault();
    focusNextCard();
  });
  // Moving focus to Save or Send now is still editing; anywhere else ends the edit and keeps the text.
  const editControls = [el.nextEdit, el.nextSave, el.nextSendNow];
  const leaveEdit = (event) => {
    if (editControls.includes(event.relatedTarget)) return;
    finishHeldEdit('keep');
  };
  el.nextEdit.addEventListener('blur', leaveEdit);
  el.nextSave?.addEventListener('blur', leaveEdit);
  el.nextSendNow?.addEventListener('blur', leaveEdit);
  // A click on either button must not take focus off the field first, or the buttons vanish under it.
  for (const button of [el.nextSave, el.nextSendNow]) {
    button?.addEventListener('mousedown', (event) => event.preventDefault());
  }
  el.nextSave?.addEventListener('click', () => {
    finishHeldEdit('keep');
    el.nextEdit.blur?.();
  });
  el.nextSendNow?.addEventListener('click', () => {
    finishHeldEdit('send');
    el.nextEdit.blur?.();
  });
  el.nextEdit.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      finishHeldEdit('send');
      el.nextEdit.blur?.();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finishHeldEdit('cancel');
      el.nextEdit.blur?.();
    }
  });
  el.newCard?.addEventListener('click', openNewCard);
  el.bannerAction?.addEventListener('click', pressBannerAction);
  el.nextSendButton?.addEventListener('click', () => runtime.sendHeldNow());
  el.nextEditButton?.addEventListener('click', focusNextCard);
  el.deckToggle?.addEventListener('click', () => {
    const open = el.deckToggle.getAttribute?.('aria-expanded') !== 'true';
    el.deckToggle.setAttribute?.('aria-expanded', String(open));
    if (el.deckPanel) el.deckPanel.dataset.open = String(open);
  });
  // Edit opens the rows for renaming and removing; with it closed a tap on a row switches to it.
  el.speakersEdit?.addEventListener('click', () => {
    const editing = el.speakersPanel?.dataset.editing !== 'true';
    if (el.speakersPanel) el.speakersPanel.dataset.editing = String(editing);
    el.speakersEdit.setAttribute?.('aria-pressed', String(editing));
    setText(el.speakersEdit, editing ? 'Done' : 'Edit');
    confirmIndex = -1;
    applySpeakerState();
  });
  // Speakers in Edit: a red minus asks first, the handle drags, Alt with Up or Down moves the focused row.
  // A rebuilt list (every change redraws it) gets the pending question and the focus put back.
  let confirmIndex = -1;
  let focusIndex = -1;
  let dragFrom = null;
  const speakerRows = () => [...(el.speakersList?.querySelectorAll?.('.programRow') || [])];
  const rowIndex = (row) => Number(row?.dataset?.programIndex);
  const isEditingSpeakers = () => el.speakersPanel?.dataset.editing === 'true';
  function applySpeakerState() {
    speakerRows().forEach((row) => {
      row.dataset.confirm = String(rowIndex(row) === confirmIndex);
    });
    if (focusIndex >= 0) {
      const target = speakerRows().find((row) => rowIndex(row) === focusIndex)?.querySelector?.('.programRowName');
      focusIndex = -1;
      target?.focus?.();
    }
  }
  function moveSpeaker(from, to) {
    // The question belongs to the row it was asked on; a moved row would hand it to its neighbour.
    confirmIndex = -1;
    for (const [index, step] of speakerReorderSteps(from, to)) runtime.moveProgramEntry(index, step);
  }
  function clearDropLines() {
    speakerRows().forEach((row) => delete row.dataset.drop);
  }
  if (typeof globalThis.MutationObserver === 'function' && el.speakersList?.nodeType) {
    new globalThis.MutationObserver(applySpeakerState).observe(el.speakersList, { childList: true });
  }
  el.speakersList?.addEventListener('click', (event) => {
    const target = event.target;
    const row = target?.closest?.('.programRow');
    if (isEditingSpeakers()) {
      const index = rowIndex(row);
      if (target?.closest?.('.programRowMinus')) confirmIndex = index;
      else if (target?.closest?.('.programRowCancel')) confirmIndex = -1;
      else if (target?.closest?.('.programRowConfirmRemove')) {
        confirmIndex = -1;
        const remaining = speakerRows().length - 1;
        runtime.removeProgramEntry(index);
        // The pressed button is gone: focus the row that took its place (or the one above), else Edit.
        if (remaining > 0) focusIndex = Math.min(index, remaining - 1);
        else el.speakersEdit?.focus?.();
      }
      applySpeakerState();
      return;
    }
    // A press on the Use button itself already switches speakers; re-clicking it would loop.
    if (target?.closest?.('button')) return;
    row?.querySelector?.('.programRowUse')?.click?.();
  });
  el.speakersList?.addEventListener('keydown', (event) => {
    if (!isEditingSpeakers()) return;
    if (event.key === 'Escape' && confirmIndex >= 0) {
      event.stopPropagation();
      confirmIndex = -1;
      applySpeakerState();
      return;
    }
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    const index = rowIndex(event.target?.closest?.('.programRow'));
    if (!Number.isInteger(index)) return;
    event.preventDefault();
    const to = index + (event.key === 'ArrowUp' ? -1 : 1);
    focusIndex = to;
    moveSpeaker(index, to);
    applySpeakerState();
  });
  el.speakersList?.addEventListener('pointerdown', (event) => {
    const row = event.target?.closest?.('.programRow');
    if (!row || !isEditingSpeakers()) return;
    row.draggable = Boolean(event.target?.closest?.('.programRowGrip'));
  });
  el.speakersList?.addEventListener('dragstart', (event) => {
    const row = event.target?.closest?.('.programRow');
    if (!row || !isEditingSpeakers() || !row.draggable) {
      event.preventDefault?.();
      return;
    }
    dragFrom = rowIndex(row);
    row.dataset.dragging = 'true';
    event.dataTransfer?.setData?.('text/plain', String(dragFrom));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  });
  el.speakersList?.addEventListener('dragover', (event) => {
    const row = event.target?.closest?.('.programRow');
    if (dragFrom === null || !row) return;
    event.preventDefault();
    clearDropLines();
    const rect = row.getBoundingClientRect();
    row.dataset.drop = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
  });
  el.speakersList?.addEventListener('drop', (event) => {
    const row = event.target?.closest?.('.programRow');
    if (dragFrom === null || !row) return;
    event.preventDefault();
    const to = speakerDropIndex(dragFrom, rowIndex(row), row.dataset.drop === 'after');
    const from = dragFrom;
    dragFrom = null;
    clearDropLines();
    moveSpeaker(from, to);
  });
  el.speakersList?.addEventListener('dragend', () => {
    dragFrom = null;
    clearDropLines();
    speakerRows().forEach((row) => {
      row.draggable = false;
      delete row.dataset.dragging;
    });
  });
  // Placed under the capsule each time it opens, so it follows the bar if the window is resized.
  el.tvPopover?.addEventListener?.('beforetoggle', (event) => {
    if (event.newState !== 'open' || !el.tvCapsule?.getBoundingClientRect) return;
    const rect = el.tvCapsule.getBoundingClientRect();
    el.tvPopover.style.top = `${Math.round(rect.bottom + 8)}px`;
    // Right edges line up, so the popover opens under the capsule instead of past the bar's end.
    el.tvPopover.style.left = 'auto';
    el.tvPopover.style.right = `${Math.max(8, Math.round((globalThis.innerWidth || rect.right) - rect.right))}px`;
  });
  // The status capsule opens its own popover: the word, the cause, the one fix. Under the capsule, kept in the window.
  const statusPopover = $('railStatusPopover');
  const statusCapsule = $('railStatus');
  statusPopover?.addEventListener?.('beforetoggle', (event) => {
    if (event.newState !== 'open' || !statusCapsule?.getBoundingClientRect) return;
    const rect = statusCapsule.getBoundingClientRect();
    const width = 340;
    const limit = (globalThis.innerWidth || 1496) - width - 8;
    statusPopover.style.top = `${Math.round(rect.bottom + 8)}px`;
    statusPopover.style.left = `${Math.max(8, Math.min(Math.round(rect.left), limit))}px`;
  });
  // Light dismiss closes the popover on the press, before the click lands, so remember it was open.
  let statusWasOpen = false;
  statusCapsule?.addEventListener?.('pointerdown', () => {
    statusWasOpen = Boolean(statusPopover?.matches?.(':popover-open'));
    // A press released off the capsule never clicks, so drop the memory or the next open is swallowed.
    globalThis.addEventListener?.('pointerup', (up) => {
      if (!statusCapsule.contains?.(up.target)) statusWasOpen = false;
    }, { once: true });
  });
  statusCapsule?.addEventListener?.('click', (event) => {
    if (event.target?.closest?.('#railStatusMore')) return;
    if (statusWasOpen) {
      statusWasOpen = false;
      return;
    }
    const more = $('railStatusMore');
    if (more && !more.hidden) more.click();
  });
  $('railStatusPopoverLink')?.addEventListener?.('click', (event) => {
    const section = event.currentTarget?.dataset?.section;
    statusPopover?.hidePopover?.();
    if (!section) return;
    runtime.setSettingsOpen?.(true);
    setSettingsSection(ctx, section);
  });
  el.readyRun?.addEventListener('click', () => {
    runtime.refreshMicReadiness?.();
    render();
  });
  el.nextRejectButton?.addEventListener('click', () => runtime.rejectHeld());
  el.sendNow?.addEventListener('click', () => runtime.sendNow());
  el.discard.addEventListener('click', pressDiscard);
  el.discardHeld?.addEventListener('click', pressDiscardHeld);
  el.discardHeld?.addEventListener('blur', disarmDiscardHeld);
  el.rejectUndo?.addEventListener('click', () => runtime.undoReject());
  el.videoBack?.addEventListener('click', backToCards);
  el.videoAddToggle?.addEventListener('click', () => {
    if (siteEditing === -1) {
      closeSiteEditor();
    } else {
      closeSiteEditor();
      siteEditing = -1;
      siteFocus = 'name';
    }
    renderSignVideo();
  });
  el.discard.addEventListener('blur', disarmDiscard);
  el.rateLock?.addEventListener('change', () => runtime.setSpeedLock?.(el.rateLock.checked));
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
    // A held key must act once: repeats would reject or release every card while the undo keeps only the last.
    if (event.repeat) return;
    if (runtime.isTypingTarget(event.target)) return;
    if (ctx.state.settingsOpen || ctx.state.viewPanelOpen) return;
    if (documentImpl.querySelector?.('dialog[open]')) return;
    const key = event.key.toLowerCase();
    // Any focusable target keeps Enter for itself (buttons, links, summaries, dividers); the page body has tabIndex -1.
    const onControl = ['BUTTON', 'A', 'SUMMARY'].includes(event.target?.tagName) || event.target?.tabIndex >= 0;
    const hold = runtime.holdState();
    if (key === 's') {
      event.preventDefault();
      runtime.sendNow();
    } else if (key === 'enter' && hold.cards.length && !onControl) {
      event.preventDefault();
      runtime.sendHeldNow();
    } else if (key === 'n') {
      // A new card is a typed line now: the composer is the one place for it.
      event.preventDefault();
      el.composer?.focus?.();
    } else if (key === 'e' && hold.cards.length) {
      event.preventDefault();
      focusNextCard();
    } else if (key === 'x' && hold.cards.length) {
      event.preventDefault();
      runtime.rejectHeld();
    }
  });

  function applyBoard() {
    const next = isBoardActive(preference, tvConnected) && isWide();
    el.root.classList.toggle('is-board', next);
    el.toggle?.setAttribute('aria-pressed', String(next));
    // With no TV window there is nothing for the board to follow; a board forced on still needs its way out.
    if (el.toggle) el.toggle.hidden = !(next || tvConnected);
    if (next) applyColumns();
    if (next === active) return;
    active = next;
    // The Ready check's TV dot reads this: a board on means the display is a TV window, not this page.
    ctx.state.boardActive = next;
    if (ctx.dom) renderReadyCheck(ctx);
    // One move that cannot be done must never stop the rest, or the startup that called this with it:
    // a missing neighbour appends, and anything still failing leaves that node where it is.
    for (const move of relocations) {
      try {
        if (next) {
          if (move.before && move.before.parentNode === move.slot) move.slot.insertBefore(move.node, move.before);
          else move.slot.appendChild(move.node);
        } else {
          move.anchor.parentNode?.insertBefore(move.node, move.anchor);
        }
      } catch {
        // Left in place.
      }
    }
    renderTvSlot();
    // The board's composer says where the line goes; the single window's says what it does.
    el.composer?.setAttribute?.('placeholder', next ? 'Type a line for the TV. It goes out at once.' : 'Type a line to show immediately');
    if (next) {
      renderFullscreenButton();
    } else {
      // Back to a page that fullscreens itself: its own handler owns the pressed state again.
      if (fullscreenLabel) fullscreenLabel.textContent = 'Full screen';
      if (startLabel) startLabel.textContent = 'Start';
      el.fullscreen?.setAttribute?.('title', 'Enter fullscreen');
      el.fullscreen?.setAttribute?.('aria-label', 'Enter fullscreen');
      el.fullscreen?.setAttribute?.('aria-pressed', String(Boolean(globalThis.document?.fullscreenElement)));
    }
    // A draft cannot outlive the board that shows it; neither can the TV popover.
    if (!next) {
      try { el.tvPopover?.hidePopover?.(); } catch { /* Not open. */ }
      el.nextEdit.value = '';
      runtime.endDraft?.();
      closeNewCard();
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

  // "+ Add" opens an add form at the bottom of its list; Escape or a finished add closes it.
  function bindAddForm(toggle, form, focusTarget) {
    if (!toggle || !form) return () => {};
    const setOpen = (open) => {
      form.hidden = !open;
      toggle.setAttribute?.('aria-expanded', String(open));
      if (open) {
        form.scrollIntoView?.({ block: 'nearest' });
        focusTarget?.focus?.();
      }
    };
    toggle.addEventListener('click', () => setOpen(form.hidden));
    form.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
      toggle.focus?.();
    });
    return setOpen;
  }
  bindAddForm($('boardSpeakerAddToggle'), $('boardSpeakerAdd'), $('boardSpeakerAddName'));
  const speakerForm = $('boardSpeakerAdd');
  function submitSpeaker() {
    const name = $('boardSpeakerAddName');
    runtime.addProgramEntry({ name: name?.value, mode: $('boardSpeakerAddMode')?.value });
    if (name) name.value = '';
    if (speakerForm) speakerForm.hidden = true;
    $('boardSpeakerAddToggle')?.setAttribute?.('aria-expanded', 'false');
  }
  $('boardSpeakerAddSubmit')?.addEventListener('click', submitSpeaker);
  // Enter in the Name field adds, the same as the Add button.
  $('boardSpeakerAddName')?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    submitSpeaker();
  });

  // The split between each card and its source text, shared by every card through one custom property
  // on the cards panel. The handle sits on the boundary and is only drawn while the board is on.
  // The card grid's content box, measured from the list and a card's own border, padding and gap, so the
  // divider follows the same CSS the cards use. Null until a card exists to read them from.
  function measureCardGrid() {
    const stack = $('transcriptStack');
    const card = stack?.querySelector?.('.transcript-item');
    const displayRect = el.display?.getBoundingClientRect?.();
    if (!stack || !card || !displayRect || typeof getComputedStyle !== 'function') return null;
    const style = getComputedStyle(card);
    const inset = (side) => (parseFloat(style[`border${side}Width`]) || 0) + (parseFloat(style[`padding${side}`]) || 0);
    const stackRect = stack.getBoundingClientRect();
    // An absolutely placed divider is offset from the panel's padding edge, inside its border.
    const contentLeft = stackRect.left - displayRect.left - (el.display.clientLeft || 0) + inset('Left');
    const contentWidth = stackRect.width - inset('Left') - inset('Right');
    const gap = parseFloat(style.columnGap) || 0;
    return contentWidth > 0 ? { contentLeft, contentWidth, gap } : null;
  }

  function placeSourceDivider() {
    if (!el.sourceDivider?.style) return;
    const grid = measureCardGrid();
    el.sourceDivider.style.display = grid ? '' : 'none';
    if (grid) el.sourceDivider.style.left = `${sourceDividerCentre({ ...grid, split: sourceSplit })}px`;
  }

  function applySourceSplit() {
    el.display?.style?.setProperty?.('--board-source-split', `${sourceSplit}%`);
    el.sourceDivider?.setAttribute?.('aria-valuenow', String(sourceSplit));
    placeSourceDivider();
  }

  function setSourceSplit(value) {
    sourceSplit = clampSourceSplit(value);
    storage?.setItem?.(STORAGE.sourceSplit, String(sourceSplit));
    applySourceSplit();
  }

  if (el.sourceDivider) {
    let dragging = false;
    el.sourceDivider.addEventListener('pointerdown', (event) => {
      dragging = true;
      el.sourceDivider.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    });
    el.sourceDivider.addEventListener('pointermove', (event) => {
      const rect = el.display?.getBoundingClientRect?.();
      const grid = measureCardGrid();
      if (!dragging || !rect || !grid) return;
      setSourceSplit(sourceSplitAt({ ...grid, x: event.clientX - rect.left - (el.display.clientLeft || 0) }));
    });
    const stopDrag = () => { dragging = false; };
    el.sourceDivider.addEventListener('pointerup', stopDrag);
    el.sourceDivider.addEventListener('pointercancel', stopDrag);
    el.sourceDivider.addEventListener('keydown', (event) => {
      const step = event.key === 'ArrowLeft' ? -2 : event.key === 'ArrowRight' ? 2 : 0;
      if (!step) return;
      event.preventDefault();
      setSourceSplit(sourceSplit + step);
    });
  }
  applySourceSplit();
  // The list's width changes with the window, the columns and the scrollbar, and the first card
  // arrives after boot; either moves the card grid under the divider.
  const stackEl = $('transcriptStack');
  if (stackEl) {
    if (typeof ResizeObserver === 'function') new ResizeObserver(placeSourceDivider).observe(stackEl);
    if (typeof MutationObserver === 'function') new MutationObserver(placeSourceDivider).observe(stackEl, { childList: true });
  }

  // The two column boundaries. The widths are custom properties on the grid; a window too narrow for
  // them squeezes them at apply time without touching what was saved.
  function applyColumns(side = 'left') {
    const available = el.root?.clientWidth || Infinity;
    const shown = clampBoardColumns(columns, available, side);
    el.root?.style?.setProperty?.('--board-left-width', `${shown.left}px`);
    el.root?.style?.setProperty?.('--board-right-width', `${shown.right}px`);
    el.leftDivider?.setAttribute?.('aria-valuenow', String(shown.left));
    el.rightDivider?.setAttribute?.('aria-valuenow', String(shown.right));
    return shown;
  }

  function setColumns(next, side) {
    columns = clampBoardColumns(next, el.root?.clientWidth || Infinity, side);
    try {
      storage?.setItem?.(STORAGE.columns, JSON.stringify(columns));
    } catch {
      // Storage full or blocked: the widths still apply for this session.
    }
    applyColumns(side);
  }

  function bindColumnDivider(divider, side) {
    if (!divider) return;
    // The left boundary moves the left column with the pointer; the right one moves the right column against it.
    const sign = side === 'left' ? 1 : -1;
    const resize = (width) => setColumns({ ...columns, [side]: width }, side);
    let drag = null;
    divider.addEventListener('pointerdown', (event) => {
      drag = { startX: event.clientX, startWidth: applyColumns(side)[side] };
      divider.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    });
    divider.addEventListener('pointermove', (event) => {
      if (drag) resize(drag.startWidth + sign * (event.clientX - drag.startX));
    });
    const stopDrag = () => { drag = null; };
    divider.addEventListener('pointerup', stopDrag);
    divider.addEventListener('pointercancel', stopDrag);
    divider.addEventListener('keydown', (event) => {
      const step = event.key === 'ArrowLeft' ? -COLUMN_STEP : event.key === 'ArrowRight' ? COLUMN_STEP : 0;
      if (!step) return;
      event.preventDefault();
      resize(applyColumns(side)[side] + sign * step);
    });
    divider.addEventListener('dblclick', () => resize(DEFAULT_BOARD_COLUMNS[side]));
  }
  bindColumnDivider(el.leftDivider, 'left');
  bindColumnDivider(el.rightDivider, 'right');
  applyColumns();
  globalThis.addEventListener?.('resize', () => applyColumns());

  ctx.onBoardChange = render;
  const ticker = setIntervalFn(() => {
    // The rail's status capsule shows the elapsed time too, so it keeps counting with the board off.
    renderElapsed();
    if (!active) return;
    renderNextCountdown();
    renderBanner();
    setText(el.nextSend, describeNextSend(ctx.state, nowFn()));
    setText(el.wordsPerSecond, describeWordsPerSecond(ctx.state));
    for (const age of el.waitingList.querySelectorAll?.('.boardChunkAge') || []) {
      setText(age, formatAgo(nowFn() - Number(age.dataset.at)));
    }
    markActiveSpeaker();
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
    isActive: () => active,
    refresh: applyBoard
  };
}

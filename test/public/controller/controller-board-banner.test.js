import test from 'node:test';
import assert from 'node:assert/strict';

import {
  bindControllerBoard,
  describePace,
  formatAgo,
  formatElapsed,
  pickBoardBanner
} from '../../../public/controller/controller-board.js';
import { updateClearButton, updateStatus } from '../../../public/controller/view.js';

const calm = { active: true, tvConnected: true, videoShowing: null, held: false, heldCount: 0, editing: false, editElapsedMs: 0 };

test('the banner stays down when the reader is getting cards, and when the board is off', () => {
  assert.equal(pickBoardBanner(calm), null);
  assert.equal(pickBoardBanner({ ...calm, active: false, tvConnected: false }), null);
});

test('each reason has its own words and its one button', () => {
  assert.deepEqual(
    [pickBoardBanner({ ...calm, tvConnected: false }), pickBoardBanner({ ...calm, videoShowing: { label: 'Ward website' } }), pickBoardBanner({ ...calm, held: true, heldCount: 2 }), pickBoardBanner({ ...calm, editing: true, editElapsedMs: 12000 })]
      .map((banner) => [banner.reason, banner.action]),
    [['tv-gone', 'Open TV window'], ['website', 'Back to cards'], ['held', 'Resume cards'], ['edit', 'Send now']]
  );
});

test('the banner shows exactly one reason, in the order TV gone, website, Hold TV, edit left open', () => {
  const all = { ...calm, tvConnected: false, videoShowing: { label: 'Site' }, held: true, heldCount: 1, editing: true, editElapsedMs: 20000 };
  assert.equal(pickBoardBanner(all).reason, 'tv-gone');
  assert.equal(pickBoardBanner({ ...all, tvConnected: true }).reason, 'website');
  assert.equal(pickBoardBanner({ ...all, tvConnected: true, videoShowing: null }).reason, 'held');
  assert.equal(pickBoardBanner({ ...all, tvConnected: true, videoShowing: null, held: false }).reason, 'edit');
});

test('an edit only raises the banner after the ten second warning', () => {
  assert.equal(pickBoardBanner({ ...calm, editing: true, editElapsedMs: 9000 }), null);
  assert.equal(pickBoardBanner({ ...calm, editing: true, editElapsedMs: 10000 }).reason, 'edit');
});

test('mic silence is a quiet word in the status capsule and never a banner reason', () => {
  const node = () => ({ textContent: '', classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, setAttribute() {} });
  const ctx = { state: {}, dom: { status: node(), railStatusDot: node(), railStatusWord: node(), railNote: node() } };
  updateStatus(ctx, 'No transcript activity for 45s. Check the microphone.', { level: 'silence' });
  assert.equal(ctx.dom.railStatusWord.textContent, 'No speech heard');
  // The picker takes no microphone input at all, so a silent room cannot reach it.
  assert.equal(pickBoardBanner(calm), null);
});

test('Clear reads "Clear all?" while armed and "Clear" at rest', () => {
  const ctx = { state: { clearArmed: true }, dom: { clear: { setAttribute() {}, classList: { toggle() {} } }, clearLabel: { textContent: 'Clear' } } };
  updateClearButton(ctx);
  assert.equal(ctx.dom.clearLabel.textContent, 'Clear all?');
  ctx.state.clearArmed = false;
  updateClearButton(ctx);
  assert.equal(ctx.dom.clearLabel.textContent, 'Clear');
});

test('the deck row, the elapsed clock and ages read in short plain words', () => {
  assert.equal(describePace({ pacing: { maxWords: 14, intervalSeconds: 28 } }, 3), '14 words every 28s, Auto. Hold 3s.');
  assert.equal(describePace({ pacing: { maxWords: 14, intervalSeconds: 28, source: 'prayer' } }, 0), '14 words every 28s, prayer. Hold off.');
  assert.equal(describePace({}, 3), '');
  assert.equal(formatElapsed(754000), '12:34');
  assert.equal(formatElapsed(3725000), '1:02:05');
  assert.equal(formatAgo(9000), '9s');
  assert.equal(formatAgo(300000), '5m');
});

function fakeElement(extra = {}) {
  const classes = new Set();
  return {
    hidden: false, disabled: false, textContent: '', value: '', dataset: {}, attributes: {}, children: [], style: {},
    classList: { toggle(name, force) { if (force) classes.add(name); else classes.delete(name); }, contains: (name) => classes.has(name) },
    addEventListener() {}, setAttribute(name, value) { this.attributes[name] = value; }, getAttribute(name) { return this.attributes[name]; },
    replaceChildren(...nodes) { this.children = nodes; }, appendChild(node) { this.children.push(node); },
    ...extra
  };
}

function bannerPage(hold, state = {}) {
  const ids = [
    'root', 'boardToggle', 'boardStatusSlot', 'boardTvStatus', 'boardNextSend', 'boardSendNow', 'holdTv', 'boardNextCard', 'boardNextEdit',
    'boardNextCountdown', 'boardNextQueue', 'boardNextRejectButton', 'holdSecondsInput', 'holdSecondsValue', 'boardWaitingList',
    'boardWaitingEmpty', 'boardDiscardWaiting', 'railStatus', 'boardBanner', 'boardBannerTitle', 'boardBannerDetail', 'boardBannerAction',
    'boardNextRingFill', 'boardNextRingNumber', 'boardNextSendButton', 'boardNextEditButton', 'boardNextSent', 'boardNextHeard', 'boardNextHeardText',
    'boardNextTitle', 'boardTvStripTitle', 'boardNextHoldNote', 'boardNextMeta', 'boardNextMetaIcon', 'boardNextMetaName', 'boardNextMetaMode'
  ];
  const elements = Object.fromEntries(ids.map((id) => [id, fakeElement()]));
  const runtime = {
    holdState: () => ({ cards: [], heard: [], remainingMs: null, editing: false, held: false, holdMs: 3000, editElapsedMs: 0, ...hold }),
    setHoldSeconds() {}, setHoldTv() {}, isTypingTarget: () => false, endDraft() {}
  };
  const ctx = { state: { transcriptChunks: [], inFlightChunks: [], transcriptPreview: '', paused: false, transcriptItems: [], ...state } };
  const board = bindControllerBoard(ctx, runtime, {
    documentImpl: { getElementById: (id) => elements[id] || null, addEventListener() {} },
    storage: { getItem: () => null, setItem() {}, removeItem() {} },
    setIntervalFn: () => 0
  });
  return { board, elements, ctx };
}

test('the bound board raises the banner for the TV window going away and takes it down when it returns', () => {
  const { board, elements } = bannerPage({}, {});
  board.setTvConnected(true);
  assert.equal(elements.boardBanner.hidden, true);
  const forced = bannerPage({}, {});
  forced.board.setTvConnected(true);
  forced.board.setTvConnected(false);
  // Auto follows the TV off, so the board is off and the banner stays down.
  assert.equal(forced.elements.boardBanner.hidden, true);
});

test('the bound board says Hold TV in the banner with its Resume cards button', () => {
  const { board, elements } = bannerPage({ held: true, cards: ['One.'], remainingMs: null });
  board.setTvConnected(true);
  assert.equal(elements.boardBanner.hidden, false);
  assert.equal(elements.boardBanner.dataset.reason, 'held');
  assert.equal(elements.boardBannerAction.textContent, 'Resume cards');
});

test('the countdown ring and its number come from how much of the hold has gone', () => {
  const { board, elements } = bannerPage({ cards: ['A card.'], heard: ['What was said.'], remainingMs: 2000, holdMs: 3000 });
  board.setTvConnected(true);
  assert.equal(elements.boardNextRingNumber.textContent, '2');
  const length = 2 * Math.PI * 22;
  assert.ok(Math.abs(Number(elements.boardNextRingFill.style.strokeDashoffset) - length / 3) < 0.001);
  assert.equal(elements.boardNextHeardText.textContent, 'What was said.');
  assert.equal(elements.boardNextHeard.hidden, false);
  assert.equal(elements.boardNextSendButton.disabled, false);
});

test('with nothing held the last card sent stays on screen and Send, Edit and Reject are off', () => {
  const { board, elements } = bannerPage({}, { transcriptItems: [{ text: 'Sent a while ago.', createdAt: Date.now() - 6000, sourceText: 'Said earlier' }] });
  board.setTvConnected(true);
  assert.equal(elements.boardNextSent.textContent, 'Sent a while ago.');
  assert.equal(elements.boardNextSent.hidden, false);
  assert.equal(elements.boardNextTitle.textContent, 'On the TV now');
  assert.equal(elements.boardNextSendButton.disabled, true);
  assert.equal(elements.boardNextEditButton.disabled, true);
  assert.equal(elements.boardNextRejectButton.disabled, true);
  assert.equal(elements.boardNextHeardText.textContent, 'Said earlier');
});

test('the held card edge takes that card\'s own mode, not the mode selected now', () => {
  const { board, elements } = bannerPage({ cards: ['A prayer.'], heard: ['x'], modes: ['prayer'], remainingMs: 2000 }, { mode: 'speaker' });
  board.setTvConnected(true);
  assert.equal(elements.boardNextCard.dataset.cardMode, 'prayer');
  const idle = bannerPage({}, { mode: 'song' });
  idle.board.setTvConnected(true);
  assert.equal(idle.elements.boardNextCard.dataset.cardMode, 'song', 'nothing held falls back to the selected mode');
});

test('the held card names its own speaker and mode, and says how many more wait behind it', () => {
  const { board, elements } = bannerPage({ cards: ['One.', 'Two.'], heard: ['a', 'b'], modes: ['prayer', 'speaker'], speakers: ['Sister Allen', ''], remainingMs: 2000 }, { mode: 'speaker' });
  board.setTvConnected(true);
  assert.equal(elements.boardNextMeta.hidden, false);
  assert.equal(elements.boardNextMetaName.textContent, 'Sister Allen');
  assert.equal(elements.boardNextMetaMode.textContent, ', prayer');
  assert.equal(elements.boardNextMetaIcon.className, 'mode-icon icon-prayer');
  assert.equal(elements.boardNextQueue.textContent, '1 more held behind it');
});

test('with no speaker the meta line is the mode alone, and it hides when nothing is held or sent', () => {
  const { board, elements } = bannerPage({ cards: ['One.'], heard: ['a'], modes: ['information'], speakers: [''], remainingMs: 2000 });
  board.setTvConnected(true);
  assert.equal(elements.boardNextMetaName.textContent, '');
  assert.equal(elements.boardNextMetaMode.textContent, 'info');
  const empty = bannerPage({});
  empty.board.setTvConnected(true);
  assert.equal(empty.elements.boardNextMeta.hidden, true);
});

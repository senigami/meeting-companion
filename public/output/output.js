import { applyViewerSettings, bindTranscriptViewport, renderDisplay, repinWallToBottom, setDisplayMarginGuidesVisible } from '../controller/view.js';
import { createWallSubscriber, didViewerSettingsChange } from '../services/wall-channel.js';
import { clippedCardFlags } from '../services/transcript-display.js';
import { createVideoElement, sanitizeFrame, sanitizeMedia } from '../services/sign-video.js';

// Only what renderDisplay and applyViewerSettings read. No rail DOM, no network: this window must
// never call an API.
const ctx = {
  state: {
    transcriptItems: [],
    transcriptRenderedIds: [],
    mode: 'speaker',
    stickToBottom: true,
    transcriptScrollFrame: null,
    viewPanelOpen: false,
    prefersReducedMotion: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches),
    fontSize: 84,
    displayMargin: 4.5,
    fontFamily: 'atkinson-hyperlegible-next',
    fontWeight: 600,
    letterSpacing: 1,
    showDisplayCountdown: true,
    displayMarginGuidesVisible: false
  },
  dom: {
    display: document.getElementById('display'),
    transcriptViewport: document.getElementById('transcriptViewport'),
    transcriptStack: document.getElementById('transcriptStack'),
    displayCountdown: document.getElementById('displayCountdown'),
    displayCountdownFill: document.getElementById('displayCountdownFill')
  }
};
const quietLine = document.getElementById('quietLine');
const siteTitle = document.getElementById('siteTitle');
const siteTitleText = document.getElementById('siteTitleText');
const SITE_TITLE_MS = 1500;
let siteTitleTimer = null;
let appliedCountdownKey = '';
let appliedSettings = null;

// renderDisplay skips ids it already drew, so an edit has to be written into the existing card.
function patchEditedText(items) {
  const itemsById = new Map(items.map((item) => [item.id, item]));
  for (const card of ctx.dom.transcriptStack.querySelectorAll('[data-item-id]')) {
    const item = itemsById.get(card.dataset.itemId);
    if (!item) continue;
    const target = card.querySelector(item.isHeader ? '.transcript-meta-value' : '.transcript-text');
    if (target && target.textContent !== item.text) target.textContent = item.text;
  }
}

function applyCountdown(countdown, now = Date.now()) {
  const track = ctx.dom.displayCountdown;
  const fill = ctx.dom.displayCountdownFill;
  // Heartbeats repeat the same countdown; re-applying would restart the sweep.
  const key = `${countdown.state}|${countdown.startedAt}|${countdown.durationSeconds}`;
  if (key === appliedCountdownKey) return;
  appliedCountdownKey = key;
  track.dataset.state = countdown.state;
  fill.style.transitionDuration = '0s';
  fill.style.width = '100%';
  if (countdown.state !== 'running') return;
  const remaining = Math.max(0, countdown.durationSeconds - (now - countdown.startedAt) / 1000);
  void fill.offsetWidth;
  fill.style.transitionDuration = `${remaining}s`;
  fill.style.width = '0%';
}

// A direct video file replaces the cards for as long as the snapshot carries it. Checked again here
// even though the sender already did: this window must never load anything but a plain http(s) media
// address.
let appliedMediaUrl = '';
function applyMedia(rawMedia) {
  const media = sanitizeMedia(rawMedia);
  const url = media ? media.url : '';
  if (url === appliedMediaUrl) return;
  appliedMediaUrl = url;
  document.getElementById('outputVideo')?.remove();
  ctx.dom.display.hidden = Boolean(media);
  if (!media) return;
  document.getElementById('root').appendChild(createVideoElement(document, media, {
    onPlaying: () => wall.reportMedia('playing'),
    onError: () => wall.reportMedia('error')
  }));
}

// A website the controller asked for: a full-size frame over the cards, so this window, its document
// and its full screen state all stay as they are. Checked again here like the media address.
let appliedFrameUrl = '';
function applyFrame(rawFrame) {
  const frame = sanitizeFrame(rawFrame);
  const url = frame ? frame.url : '';
  if (url === appliedFrameUrl) return;
  appliedFrameUrl = url;
  document.getElementById('outputFrame')?.remove();
  if (!frame) {
    clearTimeout(siteTitleTimer);
    if (siteTitle) siteTitle.hidden = true;
    return;
  }
  const node = document.createElement('iframe');
  node.id = 'outputFrame';
  node.className = 'outputFrame';
  node.title = frame.label || 'Website';
  // Never allow-top-navigation: a framed site must not be able to navigate the TV page away.
  node.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-forms allow-popups');
  node.setAttribute('allow', 'autoplay; fullscreen; encrypted-media');
  // YouTube refuses embeds that send no referrer; this sends the origin only, never the path.
  node.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  node.src = frame.url;
  document.getElementById('root').appendChild(node);
  // The site's name first, on the same dark ground the frame has while the site loads.
  if (siteTitle && siteTitleText) {
    siteTitleText.textContent = frame.label || 'Website';
    siteTitle.hidden = false;
    clearTimeout(siteTitleTimer);
    siteTitleTimer = setTimeout(() => { siteTitle.hidden = true; }, SITE_TITLE_MS);
  }
}

function applySnapshot(snapshot) {
  const settingsChanged = didViewerSettingsChange(appliedSettings, snapshot.viewerSettings);
  appliedSettings = { ...snapshot.viewerSettings };
  Object.assign(ctx.state, snapshot.viewerSettings);
  ctx.state.mode = snapshot.mode;
  ctx.state.transcriptItems = snapshot.items.map((item) => ({ ...item }));
  // renderDisplay draws its sample card while this is set and no real card exists.
  ctx.state.viewPanelOpen = Boolean(snapshot.sample);
  const guides = Boolean(snapshot.guides);
  document.documentElement.classList.toggle('is-adjusting-display-margin', guides);
  setDisplayMarginGuidesVisible(ctx, guides);
  applyViewerSettings(ctx);
  ctx.dom.displayCountdown.hidden = !ctx.state.showDisplayCountdown;
  renderDisplay(ctx);
  // The shared renderer always adds a delete button to a card; nothing here can be deleted.
  for (const button of ctx.dom.transcriptStack.querySelectorAll('.transcript-delete')) button.remove();
  patchEditedText(snapshot.items);
  if (settingsChanged) repinWallToBottom(ctx);
  applyCountdown(snapshot.countdown);
  applyMedia(snapshot.media);
  applyFrame(snapshot.frame);
  if (quietLine) quietLine.hidden = true;
  hideClippedTopCard();
}

// Whole cards only. A card whose top edge has gone past the viewport's top is hidden, so the reader
// never meets half a card cut mid-sentence; it is judged on every scroll frame, so it also holds while
// the stack is still sliding into place. The newest card is never hidden, even if it is taller than the
// viewport (clippedCardFlags).
function hideClippedTopCard() {
  const viewport = ctx.dom.transcriptViewport;
  if (!viewport) return;
  const top = viewport.getBoundingClientRect().top;
  const cards = [...ctx.dom.transcriptStack.querySelectorAll('.transcript-item')];
  const flags = clippedCardFlags(cards, top);
  cards.forEach((card, index) => card.classList.toggle('isClipped', flags[index]));
}
ctx.dom.transcriptViewport?.addEventListener('scroll', hideClippedTopCard, { passive: true });
window.addEventListener('resize', hideClippedTopCard);

bindTranscriptViewport(ctx);
const fullscreenPrompt = document.getElementById('fullscreenPrompt');
function showFullscreenPrompt(show) {
  if (fullscreenPrompt) fullscreenPrompt.hidden = !show;
}

// The controller's click does not count as a gesture here, so the browser may refuse; the one-click
// prompt is the way in then.
function requestFullscreenFromController({ exit = false } = {}) {
  // Leaving full screen needs no user activation, so the plain message is enough.
  if (exit) {
    if (document.fullscreenElement) document.exitFullscreen?.()?.catch(() => {});
    return;
  }
  if (document.fullscreenElement) return;
  const attempt = document.documentElement.requestFullscreen?.();
  if (!attempt?.catch) {
    showFullscreenPrompt(true);
    return;
  }
  attempt.catch(() => showFullscreenPrompt(true));
}
// Delegated by the controller's click (Chrome), so this one is allowed without a click here.
window.addEventListener('message', (event) => {
  if (event.origin !== window.location.origin || event.data?.type !== 'fullscreen') return;
  requestFullscreenFromController();
});
fullscreenPrompt?.addEventListener('click', () => {
  showFullscreenPrompt(false);
  document.documentElement.requestFullscreen?.()?.catch(() => {});
});
document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement) showFullscreenPrompt(false);
  wall.reportFullscreen(Boolean(document.fullscreenElement));
});

const wall = createWallSubscriber({
  onSnapshot: applySnapshot,
  onFullscreenRequest: requestFullscreenFromController,
  isFullscreen: () => Boolean(document.fullscreenElement),
  onSilent: () => {
    if (quietLine) quietLine.hidden = false;
  }
});

// Fullscreen needs a gesture in this window, so the controller cannot do it for us.
function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen?.();
    return;
  }
  document.documentElement.requestFullscreen?.()?.catch(() => {});
}
document.addEventListener('keydown', (event) => {
  if (event.key.toLowerCase() !== 'f' || event.ctrlKey || event.metaKey || event.altKey) return;
  toggleFullscreen();
});
document.addEventListener('dblclick', toggleFullscreen);

// State replication between the controller page and the output (TV) window over BroadcastChannel.
// Every message is a full snapshot, so a lost, reordered or late-joining message is the same
// recovery: wait for the next one. BroadcastChannel replays nothing to a late joiner, which is why
// the output says hello and the controller answers from live state.

import { sanitizeFrame, sanitizeMedia } from './sign-video.js';

export const WALL_CHANNEL_NAME = 'meeting-companion-wall';
export const HEARTBEAT_MS = 2000;
export const SILENT_AFTER_MS = 6000;
// Three missed heartbeats before the rail stops claiming a TV window is attached.
export const ACK_STALE_MS = 6500;

// What the TV page may report about a video, and nothing else. A word, never a URL or an error text.
export const MEDIA_STATUSES = ['playing', 'error'];

const IDLE_COUNTDOWN = { state: 'idle', durationSeconds: 0, startedAt: null };

// Whitelist, never a spread of ctx.state: everything else there (transcript chunks, provider keys,
// status text, the undo buffer) must not be able to reach another window by accident.
export function buildWallSnapshot(state, { sessionId, rev, now = Date.now() } = {}) {
  const items = Array.isArray(state?.transcriptItems) ? state.transcriptItems : [];
  const countdown = state?.wallCountdown || IDLE_COUNTDOWN;
  return {
    type: 'snapshot',
    sessionId,
    rev,
    sentAt: now,
    items: items.map((item) => ({
      id: item.id,
      mode: item.mode,
      text: item.text,
      createdAt: item.createdAt,
      source: item.source,
      speaker: item.speaker,
      isHeader: Boolean(item.isHeader)
    })),
    mode: state?.mode,
    viewerSettings: {
      fontSize: state?.fontSize,
      displayMargin: state?.displayMargin,
      fontFamily: state?.fontFamily,
      fontWeight: state?.fontWeight,
      letterSpacing: state?.letterSpacing,
      showDisplayCountdown: state?.showDisplayCountdown
    },
    countdown: {
      state: countdown.state,
      durationSeconds: countdown.durationSeconds,
      startedAt: countdown.startedAt
    },
    // Transient aids for tuning the display: red margin lines, and the sample card while no real card shows.
    guides: Boolean(state?.displayMarginGuidesVisible),
    sample: Boolean(state?.viewPanelOpen),
    // A direct video file the TV page plays instead of the cards. Rebuilt field by field.
    media: sanitizeMedia(state?.wallMedia),
    // A website the TV page shows in a frame over the cards. Also rebuilt from parts.
    frame: sanitizeFrame(state?.wallFrame)
  };
}

// The TV only re-pins to the newest card when the settings that reflow the cards actually changed;
// heartbeats repeat the same ones and must not fight a reader who scrolled.
export function didViewerSettingsChange(previous, next) {
  if (!previous) return false;
  return ['fontSize', 'displayMargin', 'fontFamily', 'fontWeight', 'letterSpacing'].some((key) => previous[key] !== next?.[key]);
}

function defaultCreateChannel() {
  return typeof BroadcastChannel === 'function' ? new BroadcastChannel(WALL_CHANNEL_NAME) : null;
}

function defaultSessionId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function createWallPublisher(ctx, {
  createChannel = defaultCreateChannel,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  nowFn = Date.now,
  sessionId = defaultSessionId(),
  onConnectionChange = () => {},
  onOtherControllerChange = () => {},
  onTvWindowClosed = () => {},
  onMediaStatus = () => {},
  onTvFullscreenChange = () => {}
} = {}) {
  const channel = createChannel();
  let rev = 0;
  let lastAckAt = null;
  let connected = false;
  let lastOtherAt = null;
  let otherActive = false;

  function setOtherActive(next) {
    if (next === otherActive) return;
    otherActive = next;
    onOtherControllerChange(otherActive);
  }

  function setConnected(next) {
    if (next === connected) return;
    connected = next;
    onConnectionChange(connected);
  }

  function publish() {
    if (!channel) return;
    rev += 1;
    channel.postMessage(buildWallSnapshot(ctx.state, { sessionId, rev, now: nowFn() }));
  }

  if (channel) {
    channel.onmessage = (event) => {
      const type = event?.data?.type;
      // Another controller page on this origin: the TV follows only one, so say so out loud.
      if ((type === 'snapshot' || type === 'bye') && event.data.sessionId !== sessionId) {
        if (type === 'bye') {
          lastOtherAt = null;
          setOtherActive(false);
        } else {
          lastOtherAt = nowFn();
          setOtherActive(true);
        }
        return;
      }
      // The TV page says whether the video it was given plays. Only for this controller's session,
      // and only a whitelisted word.
      if (type === 'media') {
        if (event.data.sessionId === sessionId && MEDIA_STATUSES.includes(event.data.status)) onMediaStatus(event.data.status);
        return;
      }
      // Whether the TV window is full screen, as the TV itself sees it. One boolean, for our session only.
      if (type === 'fullscreen-state') {
        if (event.data.sessionId === sessionId) onTvFullscreenChange(event.data.active === true);
        return;
      }
      if (type !== 'hello' && type !== 'ack') return;
      // An ack names the controller it answers; one for another session is not ours.
      if (type === 'ack' && event.data.sessionId !== undefined && event.data.sessionId !== sessionId) return;
      // A hello goes to every controller page; only the ack the TV sends back to the one it follows
      // proves a connection.
      if (type === 'hello') {
        publish();
        return;
      }
      lastAckAt = nowFn();
      if (typeof event.data.fullscreen === 'boolean') onTvFullscreenChange(event.data.fullscreen);
      setConnected(true);
    };
  }

  const heartbeat = channel
    ? setIntervalFn(() => {
      publish();
      // A TV window this page opened and the user closed: silence cannot say so while a site that is
      // not ours is on it, but the reference can.
      if (ctx.tvWindow?.closed) {
        ctx.tvWindow = null;
        lastAckAt = null;
        onTvWindowClosed();
        setConnected(false);
      }
      if (lastAckAt !== null && nowFn() - lastAckAt > ACK_STALE_MS) setConnected(false);
      if (otherActive && lastOtherAt !== null && nowFn() - lastOtherAt > SILENT_AFTER_MS) setOtherActive(false);
    }, HEARTBEAT_MS)
    : null;
  // Keeps a Node test process from hanging on the open channel and timer; no effect in a browser.
  heartbeat?.unref?.();
  channel?.unref?.();

  return {
    publish,
    isConnected: () => connected,
    isOtherControllerOpen: () => otherActive,
    // A click here cannot grant full screen in the TV window, so this only asks; the TV page decides.
    requestFullscreen({ exit = false } = {}) {
      channel?.postMessage(exit ? { type: 'fullscreen', sessionId, exit: true } : { type: 'fullscreen', sessionId });
    },
    // Posted on pagehide so a reloaded or closed controller frees the TV's latch at once instead of
    // making it wait out the silence window.
    bye() {
      channel?.postMessage({ type: 'bye', sessionId });
    },
    close() {
      if (heartbeat !== null) clearIntervalFn(heartbeat);
      channel?.close();
    }
  };
}

export function createWallSubscriber({
  onSnapshot,
  onSilent = () => {},
  onFullscreenRequest = () => {},
  isFullscreen = () => false,
  createChannel = defaultCreateChannel,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  nowFn = Date.now
} = {}) {
  const channel = createChannel();
  let sessionId = null;
  let lastRev = -1;
  let lastHeardAt = 0;
  let silentTimer = null;

  function armSilentTimer() {
    clearTimeoutFn(silentTimer);
    silentTimer = setTimeoutFn(onSilent, SILENT_AFTER_MS);
  }

  if (channel) {
    channel.onmessage = (event) => {
      const data = event?.data;
      if (data?.type === 'bye') {
        if (data.sessionId === sessionId) {
          sessionId = null;
          lastRev = -1;
        }
        return;
      }
      if (data?.type === 'fullscreen') {
        if (data.sessionId === sessionId) onFullscreenRequest({ exit: data.exit === true });
        return;
      }
      if (data?.type !== 'snapshot') return;
      // Latched to the first controller heard: two controller pages would otherwise make the TV
      // alternate between their walls. Another session is taken only once the latched one has gone
      // quiet, or said bye.
      if (sessionId !== null && data.sessionId !== sessionId) {
        if (nowFn() - lastHeardAt < SILENT_AFTER_MS) return;
        lastRev = -1;
      }
      // A reloaded controller restarts rev at 1 under a new session id; only an older message from
      // the same session is stale.
      if (data.sessionId === sessionId && data.rev < lastRev) return;
      sessionId = data.sessionId;
      lastRev = data.rev;
      lastHeardAt = nowFn();
      armSilentTimer();
      channel.postMessage({ type: 'ack', sessionId, rev: lastRev, fullscreen: Boolean(isFullscreen()) });
      onSnapshot(data);
    };
    channel.postMessage({ type: 'hello' });
  }
  // Armed before any snapshot too: a controller that never answers must still produce the dot.
  armSilentTimer();

  return {
    // Said when the TV window enters or leaves full screen, so the controller's button follows it.
    reportFullscreen(active) {
      if (!channel || sessionId === null) return;
      channel.postMessage({ type: 'fullscreen-state', sessionId, active: Boolean(active) });
    },
    // Whitelisted on the way out as well: one of two words, addressed to the controller being followed.
    reportMedia(status) {
      if (!channel || sessionId === null || !MEDIA_STATUSES.includes(status)) return;
      channel.postMessage({ type: 'media', sessionId, status });
    },
    close() {
      clearTimeoutFn(silentTimer);
      channel?.close();
    }
  };
}

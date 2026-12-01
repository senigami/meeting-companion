// State replication between the controller page and the output (TV) window over BroadcastChannel.
// Every message is a full snapshot, so a lost, reordered or late-joining message is the same
// recovery: wait for the next one. BroadcastChannel replays nothing to a late joiner, which is why
// the output says hello and the controller answers from live state.

export const WALL_CHANNEL_NAME = 'meeting-companion-wall';
export const HEARTBEAT_MS = 2000;
export const SILENT_AFTER_MS = 6000;
// Three missed heartbeats before the rail stops claiming a TV window is attached.
export const ACK_STALE_MS = 6500;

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
      showDisplayCountdown: state?.showDisplayCountdown
    },
    countdown: {
      state: countdown.state,
      durationSeconds: countdown.durationSeconds,
      startedAt: countdown.startedAt
    }
  };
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
  onConnectionChange = () => {}
} = {}) {
  const channel = createChannel();
  let rev = 0;
  let lastAckAt = null;
  let connected = false;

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
      if (type !== 'hello' && type !== 'ack') return;
      lastAckAt = nowFn();
      setConnected(true);
      if (type === 'hello') publish();
    };
  }

  const heartbeat = channel
    ? setIntervalFn(() => {
      publish();
      if (lastAckAt !== null && nowFn() - lastAckAt > ACK_STALE_MS) setConnected(false);
    }, HEARTBEAT_MS)
    : null;
  // Keeps a Node test process from hanging on the open channel and timer; no effect in a browser.
  heartbeat?.unref?.();
  channel?.unref?.();

  return {
    publish,
    isConnected: () => connected,
    close() {
      if (heartbeat !== null) clearIntervalFn(heartbeat);
      channel?.close();
    }
  };
}

export function createWallSubscriber({
  onSnapshot,
  onSilent = () => {},
  createChannel = defaultCreateChannel,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout
} = {}) {
  const channel = createChannel();
  let sessionId = null;
  let lastRev = -1;
  let silentTimer = null;

  function armSilentTimer() {
    clearTimeoutFn(silentTimer);
    silentTimer = setTimeoutFn(onSilent, SILENT_AFTER_MS);
  }

  if (channel) {
    channel.onmessage = (event) => {
      const data = event?.data;
      if (data?.type !== 'snapshot') return;
      // A reloaded controller restarts rev at 1 under a new session id; only an older message from
      // the same session is stale.
      if (data.sessionId === sessionId && data.rev < lastRev) return;
      sessionId = data.sessionId;
      lastRev = data.rev;
      armSilentTimer();
      channel.postMessage({ type: 'ack', sessionId, rev: lastRev });
      onSnapshot(data);
    };
    channel.postMessage({ type: 'hello' });
  }
  // Armed before any snapshot too: a controller that never answers must still produce the dot.
  armSilentTimer();

  return {
    close() {
      clearTimeoutFn(silentTimer);
      channel?.close();
    }
  };
}

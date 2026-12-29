import {
  clampDisplayMargin,
  clampFontSize,
  clampFontFamily,
  clampFontWeight,
  clampLetterSpacing,
  clampSpeechLanguage,
  clampSummaryMaxWordsOverride,
  clampSummaryStyle,
  DEFAULT_SUMMARY_STYLE,
  fontSizeFromSliderPosition,
  clampAudioProcessingPreset,
  clampAudioHighPassHz,
  clampAudioBoolean,
  AUDIO_SETTINGS_DEFAULTS
} from '../services/view-settings.js';
import {
  DEFAULT_MEDIAN_WPM,
  MARGINAL_CARD_WORDS_CEILING,
  USABLE_CARD_WORDS_FLOOR,
  recommendSummaryIntervalSeconds
} from '../services/reading-pace.js';
import {
  bindRailResize,
  loadRailWidth
} from './rail-resize.js';
import {
  bindRailCollapse,
  loadRailCollapsed
} from './rail-collapse.js';
import { bindQuickPanelSheet, loadQuickPanelSnap } from './quick-panel-sheet.js';
import { createWallPublisher } from '../services/wall-channel.js';
import { bindControllerBoard } from './controller-board.js';
import { createUnloadGuard } from './unload-guard.js';
import { applyPersistedTranscriptHeight, bindTranscriptResize } from './transcript-resize.js';
import {
  flashRailNote,
  renderDisplay,
  bindTranscriptViewport,
  setSettingsOpen,
  setSettingsSection,
  setViewPanelOpen,
  setQuickPanelOpen,
  syncQuickPanelBreakpoint,
  syncViewerControls,
  updateModeButtons,
  updatePauseButton,
  updateSourceButtons,
  syncAudioConditioningControls,
  renderProgramPanel,
  updateSpeakerDatalist
} from './view.js';
import { createRuntime } from './runtime.js';
import { isDemoModeEnabled, startDemoFeed } from './demo-feed.js';
import { createRecordingSessionId } from '../services/session-recording.js';
import { clampPrayerIntervalSeconds, clampSpeedOverrideSeconds } from '../services/pacing.js';
import { parseStoredProgram } from '../services/program-list.js';
import { TV_WINDOW_NAME, addVideoLink, parseStoredLinks, removeVideoLink, updateVideoLink } from '../services/sign-video.js';
import { normalizeReplaySpeed } from '../services/transcription/replay.js';
import { sanitizeEditedText } from '../services/sanitize-edited-text.js';

// 2026-08-09: a real session had demo cards appear unprompted mid-meeting with a real OpenAI key
// configured and selected in Settings the whole time -- traced to a stray `?demo` left in the URL
// (from earlier same-day demo testing) triggering startDemoFeed on page load, whose returned cancel
// function was discarded. Pressing Stop repeatedly did nothing because Stop never had a handle to
// cancel it; only a hard refresh did. Held here, at module scope, because the feed is scheduled once
// from startApp() but must be cancellable from bindControlButtons()'s Stop handler, which runs
// earlier in the same startApp() call.
let cancelDemoFeed = () => {};

const STORAGE = {
  fontSize: 'fontSize',
  displayMargin: 'displayMargin',
  fontFamily: 'fontFamily',
  fontWeight: 'fontWeight',
  letterSpacing: 'letterSpacing',
  speechLanguage: 'speechLanguage',
  showDisplayCountdown: 'showDisplayCountdown',
  // summaryInterval (localStorage key 'summaryIntervalSeconds') removed 2026-09-01: nothing read it
  // back -- the interval is fully derived at boot from summaryMaxWords and the pace (see runtime.js's
  // recomputeSummaryInterval), so persisting it was a write with no read path.
  summaryMaxWords: 'summaryMaxWords',
  transcriptionSource: 'transcriptionSource',
  summarizationSource: 'summarizationSource',
  summarizationSourceChosen: 'summarizationSourceChosen',
  // Must stay in sync with runtime.js's own STORAGE map -- see the gotcha recorded there. Add a
  // key to BOTH maps or neither.
  audioProcessingPreset: 'audioProcessingPreset',
  audioHighPassEnabled: 'audioHighPassEnabled',
  audioHighPassHz: 'audioHighPassHz',
  audioCompressorEnabled: 'audioCompressorEnabled',
  audioLimiterEnabled: 'audioLimiterEnabled',
  audioBrowserAgc: 'audioBrowserAgc',
  audioBrowserNoiseSuppression: 'audioBrowserNoiseSuppression',
  audioBrowserEchoCancel: 'audioBrowserEchoCancel',
  audioConditioningEnabled: 'audioConditioningEnabled',
  audioDeviceId: 'audioDeviceId',
  recordingEnabled: 'recordingEnabled',
  // Replay transcription source (GitHub issue #3). Must stay in sync with runtime.js's own
  // STORAGE map -- same gotcha runtime.js's comment documents for summarizationSourceChosen.
  replayRecordingId: 'replayRecordingId',
  replaySpeed: 'replaySpeed',
  // Pointer at a server-side reader profile, not the measurement itself -- see runtime.js's own
  // STORAGE map for why that distinction is what makes this safe in localStorage. Must stay in sync
  // with runtime.js's own STORAGE map, same gotcha as summarizationSourceChosen above.
  readingPaceProfileName: 'readingPaceProfileName',
  // Settings only, never transcript or audio. Must stay in sync with runtime.js's own STORAGE map.
  speedOverrideSeconds: 'speedOverrideSeconds',
  speedLocked: 'speedLocked',
  lockedRate: 'lockedRate',
  prayerIntervalSeconds: 'prayerIntervalSeconds',
  summaryStyle: 'summaryStyle',
  signVideoLinks: 'signVideoLinks',
  // Names and modes only. Must stay in sync with runtime.js's own STORAGE map.
  programList: 'programList'
};

export function startApp() {
  const ctx = {
    state: {
      transcriptItems: [],
      clearArmed: false,
      lastClearedItems: null,
      mode: 'speaker',
      // Display-only, operator-typed (issue #40). Empty is the valid default -- no name means no
      // label, never "Unknown" -- and deliberately never persisted: it names whoever is speaking
      // right now, not a setting to carry into the next meeting.
      speakerName: '',
      // Names and modes only, kept like the website links so a hard refresh keeps the order of service.
      program: parseStoredProgram(localStorage.getItem(STORAGE.programList)),
      paused: false,
      fontSize: clampFontSize(localStorage.getItem(STORAGE.fontSize) || 84),
      displayMargin: clampDisplayMargin(localStorage.getItem(STORAGE.displayMargin) || 4.5),
      fontFamily: clampFontFamily(localStorage.getItem(STORAGE.fontFamily) || 'atkinson-hyperlegible-next'),
      fontWeight: clampFontWeight(localStorage.getItem(STORAGE.fontWeight) || 600),
      letterSpacing: clampLetterSpacing(localStorage.getItem(STORAGE.letterSpacing) ?? 1),
      speechLanguage: clampSpeechLanguage(localStorage.getItem(STORAGE.speechLanguage)),
      showDisplayCountdown: localStorage.getItem(STORAGE.showDisplayCountdown) !== 'false',
      operatorRailWidth: loadRailWidth(localStorage),
      railCollapsed: loadRailCollapsed(localStorage),
      // #56: words-per-card is now the PRIMARY, persisted setting (default 14, matching
      // summary-prompt.js's SUMMARY_MAX_WORDS), floored at USABLE_CARD_WORDS_FLOOR so a stale or
      // hand-edited localStorage value can never seed an unusable card. The update interval is
      // DERIVED from it and the app's default pace (no profile has resolved yet at boot -- see
      // applyLastReadingPaceProfile), both computed from the one call below so nothing here can
      // disagree with runtime.js's own arithmetic (the exact fault #44, and now #56, exists to
      // remove).
      ...(() => {
        const words = Math.max(
          USABLE_CARD_WORDS_FLOOR,
          clampSummaryMaxWordsOverride(localStorage.getItem(STORAGE.summaryMaxWords) || 14, 14)
        );
        const derived = recommendSummaryIntervalSeconds(DEFAULT_MEDIAN_WPM, words);
        return {
          summaryMaxWords: words,
          summaryIntervalSeconds: derived.seconds,
          autoIntervalSeconds: derived.seconds,
          summaryIntervalBudget: derived,
          readingBudget: {
            rawWords: words,
            words,
            belowFloor: false,
            marginal: words < MARGINAL_CARD_WORDS_CEILING
          }
        };
      })(),
      // null is Auto. An empty or unusable stored value reads as Auto too.
      speedOverrideSeconds: clampSpeedOverrideSeconds(localStorage.getItem(STORAGE.speedOverrideSeconds)),
      // Locked unless the operator unlocked it. The locked rate is words per second; none stored means
      // the reading-pace rate.
      speedLocked: localStorage.getItem(STORAGE.speedLocked) !== 'false',
      lockedRate: (() => {
        const rate = Number(localStorage.getItem(STORAGE.lockedRate));
        return Number.isFinite(rate) && rate > 0 ? rate : null;
      })(),
      prayerIntervalSeconds: clampPrayerIntervalSeconds(localStorage.getItem(STORAGE.prayerIntervalSeconds)),
      summaryStyle: clampSummaryStyle(localStorage.getItem(STORAGE.summaryStyle), DEFAULT_SUMMARY_STYLE),
      signVideoLinks: parseStoredLinks(localStorage.getItem(STORAGE.signVideoLinks)),
      videoShowing: null,
      wallMedia: null,
      wallFrame: null,
      tvFullscreen: false,
      // No profile until applyLastReadingPaceProfile (runtime.js) resolves, same "must work with none
      // set" requirement issue #44 states explicitly -- every reader before this shipped had none.
      readingPaceProfile: null,
      readingPaceProfileName: localStorage.getItem(STORAGE.readingPaceProfileName) || '',
      displayMarginGuidesVisible: false,
      displayMarginAdjusting: false,
      transcriptChunks: [],
      transcriptPreview: '',
      inFlightChunks: [],
      listening: false,
      loopHandle: null,
      lastSentText: '',
      summaryHistory: [],
      stickToBottom: true,
      prefersReducedMotion: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches),
      settingsOpen: false,
      viewPanelOpen: false,
      viewPanelCloseHandle: null,
      quickPanelOpen: false,
      quickPanelCloseHandle: null,
      quickPanelSnap: loadQuickPanelSnap(),
      panelOpen: false,
      pendingProviderSelection: null,
      registrationProvider: 'openai',
      transcriptionSource: restorableSource(STORAGE.transcriptionSource, ['demo', 'replay'], 'browser'),
      summarizationSource: restorableSource(STORAGE.summarizationSource, ['demo'], 'openai'),
      summarizationSourceChosen: localStorage.getItem(STORAGE.summarizationSourceChosen) === 'true',
      openAiReady: false,
      anthropicReady: false,
      // Real mic readiness (permission + a real audioinput device), refreshed asynchronously by
      // runtime.js#refreshMicReadiness. Starts false/'unknown' -- never claim the mic is ready
      // before it has actually been checked once (INV-10: a green dot that has never met a
      // microphone is worse than no dot at all).
      micReady: false,
      micReadyReason: 'unknown',
      serverOpenAiReady: false,
      serverAnthropicReady: false,
      providerKeys: {},
      audioProcessingPreset: clampAudioProcessingPreset(localStorage.getItem(STORAGE.audioProcessingPreset), AUDIO_SETTINGS_DEFAULTS.audioProcessingPreset),
      audioHighPassEnabled: clampAudioBoolean(localStorage.getItem(STORAGE.audioHighPassEnabled), AUDIO_SETTINGS_DEFAULTS.audioHighPassEnabled),
      audioHighPassHz: clampAudioHighPassHz(localStorage.getItem(STORAGE.audioHighPassHz), AUDIO_SETTINGS_DEFAULTS.audioHighPassHz),
      audioCompressorEnabled: clampAudioBoolean(localStorage.getItem(STORAGE.audioCompressorEnabled), AUDIO_SETTINGS_DEFAULTS.audioCompressorEnabled),
      audioLimiterEnabled: clampAudioBoolean(localStorage.getItem(STORAGE.audioLimiterEnabled), AUDIO_SETTINGS_DEFAULTS.audioLimiterEnabled),
      audioBrowserAgc: clampAudioBoolean(localStorage.getItem(STORAGE.audioBrowserAgc), AUDIO_SETTINGS_DEFAULTS.audioBrowserAgc),
      audioBrowserNoiseSuppression: clampAudioBoolean(localStorage.getItem(STORAGE.audioBrowserNoiseSuppression), AUDIO_SETTINGS_DEFAULTS.audioBrowserNoiseSuppression),
      audioBrowserEchoCancel: clampAudioBoolean(localStorage.getItem(STORAGE.audioBrowserEchoCancel), AUDIO_SETTINGS_DEFAULTS.audioBrowserEchoCancel),
      audioConditioningEnabled: clampAudioBoolean(localStorage.getItem(STORAGE.audioConditioningEnabled), AUDIO_SETTINGS_DEFAULTS.audioConditioningEnabled),
      // Raw string, not clamped here: a saved deviceId goes stale the moment a USB mic is
      // unplugged, and validating it against the current device list is resolveDeviceId's job
      // (audio-monitor.js), run at the point of use, not at load time when no list exists yet.
      audioDeviceId: localStorage.getItem(STORAGE.audioDeviceId) || AUDIO_SETTINGS_DEFAULTS.audioDeviceId,
      audioLevelTestActive: false,
      // Debugging/tuning session recorder (ADR-0004, backlog items 2-3): on by default -- Steve's
      // explicit, twice-made call, since a default-off instrument gets no data unless someone
      // remembers to arm it, and this never leaves the machine (recordings/ is gitignored, server
      // binds loopback-only). #recordingIndicator (index.html) is the truthful, always-visible sign
      // that it is actually happening; recordingOk starts null (unproven) rather than true, so the
      // indicator's first real signal always comes from an actual write, never an assumption.
      recordingEnabled: localStorage.getItem(STORAGE.recordingEnabled) !== 'false',
      recordingSessionId: createRecordingSessionId(),
      recordingQueue: [],
      recordingOk: null,
      recordingHeaderQueued: false,
      skippedLanguageCount: 0,
      // Set for real by loadRuntimeConfig() from /api/config's appCommit (server.js is the only
      // place that can ask git -- the browser can't). 'unknown' is the honest default until that
      // resolves, and stays the honest answer if the server itself couldn't determine it either
      // (issue #4).
      appCommit: 'unknown',
      // Replay transcription source (GitHub issue #3): a recorded session driven back through the
      // live pipeline. availableRecordings starts empty and is filled by runtime.refreshRecordingList()
      // during loadRuntimeConfig() -- until then a persisted selection is trusted but not yet proven.
      availableRecordings: [],
      selectedRecordingId: localStorage.getItem(STORAGE.replayRecordingId) || '',
      replaySpeed: normalizeReplaySpeed(localStorage.getItem(STORAGE.replaySpeed))
    },
    dom: {
      display: $('display'),
      transcriptViewport: $('transcriptViewport'),
      transcriptStack: $('transcriptStack'),
      panel: $('panel'),
      railResizeHandle: $('railResizeHandle'),
      railCollapseToggle: $('railCollapseToggle'),
      manualInput: $('manualInput'),
      pasteTranscript: $('pasteTranscript'),
      status: $('status'),
      railStatus: $('railStatus'),
      railStatusDot: $('railStatusDot'),
      railStatusWord: $('railStatusWord'),
      railStatusMore: $('railStatusMore'),
      railStatusPopover: $('railStatusPopover'),
      railStatusPopoverTitle: $('railStatusPopoverTitle'),
      railStatusPopoverSince: $('railStatusPopoverSince'),
      railStatusPopoverCause: $('railStatusPopoverCause'),
      railStatusPopoverFix: $('railStatusPopoverFix'),
      railStatusPopoverLink: $('railStatusPopoverLink'),
      railStatusPopoverIcon: $('railStatusPopoverIcon'),
      railNote: $('railNote'),
      liveTranscript: $('liveTranscript'),
      railTranscript: $('railTranscript'),
      railTranscriptProgress: $('railTranscriptProgress'),
      railTranscriptProgressFill: $('railTranscriptProgressFill'),
      readyCheckMicDot: $('readyCheckMicDot'),
      boardReadyMicDot: $('boardReadyMic'),
      boardReadyAiDot: $('boardReadyAi'),
      boardReadyDisplayDot: $('boardReadyDisplay'),
      boardReadyMicState: $('boardReadyMicState'),
      boardReadyAiState: $('boardReadyAiState'),
      boardReadyDisplayState: $('boardReadyDisplayState'),
      readyCheckMicFix: $('readyCheckMicFix'),
      readyCheckAiDot: $('readyCheckAiDot'),
      readyCheckAiFix: $('readyCheckAiFix'),
      readyCheckAiTest: $('readyCheckAiTest'),
      readyCheckDisplayDot: $('readyCheckDisplayDot'),
      readyCheckDisplayFix: $('readyCheckDisplayFix'),
      readyCheckDisplaySample: $('readyCheckDisplaySample'),
      fontSizeInput: $('fontSize'),
      fontSizeValue: $('fontSizeValue'),
      fontSizeField: $('fontSizeField'),
      displayMarginInput: $('displayMargin'),
      displayMarginValue: $('displayMarginValue'),
      displayMarginField: $('displayMarginField'),
      fontFamilySelect: $('fontFamily'),
      speechLanguageSelect: $('speechLanguage'),
      showDisplayCountdownInput: $('showDisplayCountdown'),
      displayCountdown: $('displayCountdown'),
      displayCountdownFill: $('displayCountdownFill'),
      fontWeightInput: $('fontWeight'),
      fontWeightValue: $('fontWeightValue'),
      fontWeightField: $('fontWeightField'),
      letterSpacingInput: $('letterSpacing'),
      letterSpacingValue: $('letterSpacingValue'),
      letterSpacingField: $('letterSpacingField'),
      pacePreviewText: $('pacePreviewText'),
      paceFigureWords: $('paceFigureWords'),
      paceFigureSeconds: $('paceFigureSeconds'),
      paceFigureRate: $('paceFigureRate'),
      summaryIntervalInput: $('summaryInterval'),
      summaryIntervalValue: $('summaryIntervalValue'),
      summaryIntervalField: $('summaryIntervalField'),
      prayerIntervalInput: $('prayerInterval'),
      prayerIntervalValue: $('prayerIntervalValue'),
      summaryStyleSelect: $('summaryStyle'),
      speechLanguageNote: $('speechLanguageNote'),
      signVideoList: $('signVideoList'),
      signVideoEmpty: $('signVideoEmpty'),
      signVideoLabel: $('signVideoLabel'),
      signVideoUrl: $('signVideoUrl'),
      signVideoAdd: $('signVideoAdd'),
      signVideoMessage: $('signVideoMessage'),
      summaryMaxWordsInput: $('summaryMaxWords'),
      summaryMaxWordsValue: $('summaryMaxWordsValue'),
      summaryMaxWordsField: $('summaryMaxWordsField'),
      readingPaceProfileSelect: $('readingPaceProfileSelect'),
      viewPanel: $('viewPanel'),
      viewButton: $('viewButton'),
      closeViewPanel: $('closeViewPanel'),
      railBody: document.querySelector?.('.railBody') || null,
      quickPanelDrawer: $('quickPanelDrawer'),
      quickPanel: $('quickPanel'),
      quickPanelToggle: $('quickPanelToggle'),
      quickPanelBackdrop: $('quickPanelBackdrop'),
      quickPanelHandle: $('quickPanelHandle'),
      quickPanelScroll: $('quickPanelScroll'),
      quickControlsSection: $('quickControlsSection'),
      railTranscriptSection: $('railTranscriptSection'),
      settingsPanel: $('settingsPanel'),
      settingsBackdrop: $('settingsBackdrop'),
      settingsBody: $('settingsBody'),
      settingsButton: $('settingsButton'),
      settingsAlertBadge: $('settingsAlertBadge'),
      closeSettings: $('closeSettings'),
      alertsSection: $('alertsSection'),
      apiWarning: $('apiWarning'),
      serviceRegistrationOpenAi: $('serviceRegistrationOpenAi'),
      serviceRegistrationClaude: $('serviceRegistrationClaude'),
      serviceRegistrationTitle: $('serviceRegistrationTitle'),
      serviceRegistrationDescription: $('serviceRegistrationDescription'),
      serviceRegistrationState: $('serviceRegistrationState'),
      serviceRegistrationMasked: $('serviceRegistrationMasked'),
      serviceRegistrationKeyInput: $('serviceRegistrationKeyInput'),
      serviceRegistrationSave: $('serviceRegistrationSave'),
      serviceRegistrationTest: $('serviceRegistrationTest'),
      serviceRegistrationDelete: $('serviceRegistrationDelete'),
      serviceRegistrationOpenAiStatus: $('serviceRegistrationOpenAiStatus'),
      serviceRegistrationClaudeStatus: $('serviceRegistrationClaudeStatus'),
      serviceRegistrationHint: $('serviceRegistrationHint'),
      transcriptionBrowser: $('transcriptionBrowser'),
      transcriptionOpenAi: $('transcriptionOpenAi'),
      summaryOpenAi: $('summaryOpenAi'),
      summaryClaude: $('summaryClaude'),
      transcriptionHint: $('transcriptionHint'),
      summaryHint: $('summaryHint'),
      pauseAi: $('pauseAi'),
      pauseAiLabel: $('pauseAiLabel'),
      undo: $('undo'),
      clear: $('clear'),
      sendNow: $('sendNow'),
      clearLabel: $('clearLabel'),
      startListening: $('startListening'),
      stopListening: $('stopListening'),
      fullscreen: $('fullscreen'),
      openOutput: $('openOutput'),
      outputStatus: $('outputStatus'),
      audioDeviceSelect: $('audioDeviceSelect'),
      audioConditioningEnabledInput: $('audioConditioningEnabledInput'),
      audioProcessingPresetSelect: $('audioProcessingPresetSelect'),
      recordingEnabledInput: $('recordingEnabledInput'),
      audioLevelTestButton: $('audioLevelTestButton'),
      audioLevelBar: $('audioLevelBar'),
      audioLevelPeak: $('audioLevelPeak'),
      audioLevelText: $('audioLevelText'),
      replayControls: $('replayControls'),
      replayRecordingSelect: $('replayRecordingSelect'),
      replaySpeedSelect: $('replaySpeedSelect'),
      modeButtons: Array.from(document.querySelectorAll('.mode')),
      speakerNameInput: $('speakerNameInput'),
      speakerNameDatalist: $('speakerNameDatalist'),
      speakerHeaderSend: $('speakerHeaderSend'),
      programList: $('programList'),
      programAddRow: $('programAddRow'),
      transcriptionButtons: Array.from(document.querySelectorAll('[data-kind="transcription"]')),
      summarizationButtons: Array.from(document.querySelectorAll('[data-kind="summarization"]')),
      settingsNavButtons: Array.from(document.querySelectorAll('[data-settings-nav]')),
      settingsSections: Array.from(document.querySelectorAll('[data-settings-section]'))
    }
  };

  applyPersistedTranscriptHeight(ctx);

  const runtime = createRuntime(ctx);

  // One-way: the output window only reads this page's state through whitelisted snapshots. Every
  // path that changes the wall already calls ctx.onWallChange (renderDisplay and the runtime).
  const board = bindControllerBoard(ctx, runtime);
  const unloadGuard = createUnloadGuard({
    shouldGuard: () => ctx.state.tvConnected && ctx.state.transcriptItems.length > 0
  });
  const wallPublisher = createWallPublisher(ctx, {
    onMediaStatus: (status) => {
      if (status === 'error') runtime.videoFailed('The website could not be shown on the TV.');
      if (status === 'playing') runtime.videoPlaying();
    },
    onConnectionChange: (connected) => {
      // A direct video plays inside the TV page, which keeps answering. If it stops, the video went
      // with it, so do not keep saying one is showing.
      if (!connected && ctx.state.videoShowing?.direct) {
        runtime.videoFailed('The TV window stopped answering, so the website was stopped.');
      }
      if (!connected) ctx.state.tvFullscreen = false;
      renderOutputStatus(ctx, connected);
      runtime.noteTvConnection(connected);
      board.setTvConnected(connected);
      unloadGuard.sync();
    },
    // Polled from the heartbeat: the held window was closed, whatever page it was on. A website that
    // was showing is let go with a note, and a TV full screen state that no longer exists is dropped.
    onTvWindowClosed: () => {
      ctx.state.tvFullscreen = false;
      if (!runtime.videoFailed('The TV window was closed or changed. Open the TV window again.')) ctx.onBoardChange?.();
      board.refresh();
    },
    onOtherControllerChange: (open) => renderOtherController(open),
    // The TV window reports its own full screen state; the board's Full button follows it.
    onTvFullscreenChange: (active) => {
      if (ctx.state.tvFullscreen === active) return;
      ctx.state.tvFullscreen = active;
      ctx.onBoardChange?.();
    }
  });
  ctx.onWallChange = () => {
    wallPublisher.publish();
    unloadGuard.sync();
  };
  // The TV window leaves this app while a video shows, so every status line has to say that instead
  // of "not connected", and the board has to keep itself on.
  ctx.onVideoChange = () => {
    renderOutputStatus(ctx, wallPublisher.isConnected());
    board.refresh();
  };
  // Frees the TV's latch at once, so a reloaded page is followed without waiting out the silence.
  globalThis.addEventListener?.('pagehide', () => wallPublisher.bye());

  function bindEvents() {
    bindTranscriptViewport(ctx);
    bindManualEntry(ctx, runtime);
    bindTranscriptSummaries(ctx, runtime);
    bindControlButtons(ctx, runtime, { board, wallPublisher });
    bindViewerControls(ctx, runtime);
    bindRailResize(ctx);
    bindRailCollapse(ctx);
    bindQuickPanelSheet(ctx);
    bindTranscriptResize(ctx);
    bindModeAndSourceButtons(ctx, runtime);
    bindProgramPanel(ctx, runtime);
    bindServiceRegistrationControls(ctx, runtime);
    bindSignVideoSettings(ctx);
    bindSettingsNav(ctx);
    bindReadyCheck(ctx, runtime);
    bindKeyboardShortcuts(ctx, runtime);
  }

  bindEvents();
  updateModeButtons(ctx);
  updateSourceButtons(ctx);
  updatePauseButton(ctx);
  renderProgramPanel(ctx);
  updateSpeakerDatalist(ctx);
  syncViewerControls(ctx);
  runtime.applyPacing();
  renderSignVideoSettings(ctx);
  runtime.saveViewerSettings();
  setSettingsOpen(ctx, false);
  renderDisplay(ctx);
  runtime.showRecentTranscript();
  const runtimeConfig = runtime.loadRuntimeConfig();
  // Issue #44: populate the profile picker and apply the last-used one, if there is one.
  // Fire-and-forget, same reasoning as loadRuntimeConfig above -- both are nice-to-haves layered on
  // top of a UI that already rendered with a working default, never something the boot path waits on.
  void runtime.refreshReadingPaceProfileList();
  void runtime.applyLastReadingPaceProfile();
  if (isDemoModeEnabled(globalThis.location?.search)) {
    runtimeConfig.finally?.(() => {
      // A real provider being configured means this is a live meeting, whatever the URL still says
      // -- a leftover `?demo` param from earlier testing must never inject scripted content into
      // that session (2026-08-09 incident: exactly this, with OpenAI configured and selected the
      // whole time). The query string alone is not consent; only the absence of any real provider
      // makes an unconfigured demo-on-load a safe, expected first-run default.
      if (ctx.state.openAiReady || ctx.state.anthropicReady) return;
      cancelDemoFeed = startDemoFeed(runtime);
      // Stop starts disabled (only Start enables it) and the demo feed never calls startListening,
      // so Stop stayed disabled -- and a disabled button never dispatches a click at all, in any
      // browser. That is the exact "I clicked Stop a few more times, nothing would change" from the
      // 2026-08-09 incident: cancelDemoFeed existed by then but the button that was meant to reach
      // it could not be pressed. Enabling it here is what makes Stop an actual way out of a demo run.
      ctx.dom.stopListening.disabled = false;
    });
  }
  const ticker = setInterval(runtime.showRecentTranscript, 1000);
  ticker.unref?.();
  setViewPanelOpen(ctx, false);
  setQuickPanelOpen(ctx, false);
  if (droppedSources.length) {
    const names = [...new Set(droppedSources)].map((id) => id[0].toUpperCase() + id.slice(1));
    droppedSources.length = 0;
    flashRailNote(ctx, `${names.join(' and ')} ${names.length > 1 ? 'were' : 'was'} not restored. Pick ${names.length > 1 ? 'them' : 'it'} again to rehearse.`);
  }
}

function bindManualEntry(ctx, runtime) {
  const submitManualLine = () => {
    // Explicit speaker: '' -- addLine defaults to ctx.state.speakerName, which exists so an AI card
    // (or a header-card send) picks up the name sitting in that separate box. A quick note typed
    // here has nothing to do with it: Steve, live, after a leftover name in that box silently
    // attached itself to an unrelated manual line pushed through this one.
    if (!runtime.addLine(ctx.dom.manualInput.value, { speaker: '' })) return;
    ctx.dom.manualInput.value = '';
    // Leaves the field so U, P and the number keys work straight after a line is shown.
    ctx.dom.manualInput.blur?.();
  };

  $('addManual').addEventListener('click', submitManualLine);
  ctx.dom.manualInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      ctx.dom.manualInput.blur?.();
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    submitManualLine();
  });
}

function bindTranscriptSummaries(ctx, runtime) {
  // #156, Marlow's call: this is caller-supplied text, never a bucket drain (runSummarizeCurrentText
  // returns early for it before touching the bucket), so INV-11's forced-drain concerns don't apply
  // here -- the only thing `force` bypasses on this path is summarizeCurrentText's own
  // `if (ctx.state.paused) return;` gate. An operator who pastes text and explicitly presses
  // Ctrl/Cmd+Enter or "Summarize once" is asking for one specific card about text they supplied by
  // hand; silently swallowing that press because AI happens to be paused (including an automatic
  // song-mode pause the operator never chose) is worse than running it. `force: true` never clears
  // ctx.state.paused, so the rail keeps reading "Paused" throughout -- see runtime.js's `paused`
  // override of recoveredLevel.
  ctx.dom.pasteTranscript.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key !== 'Enter') return;
    e.preventDefault();
    runtime.summarizeCurrentText(ctx.dom.pasteTranscript.value, { force: true });
  });

  $('summarizeOnce').addEventListener('click', () => runtime.summarizeCurrentText(ctx.dom.pasteTranscript.value, { force: true }));
}

// `plaintext-only` (Chromium/Firefox) blocks a paste or an Enter press from inserting real markup
// (a <div>/<br>) into the card, which is exactly what sanitizeEditedText exists to clean up after
// on browsers that don't support it -- so prefer it, and fall back to `true` where it's absent
// (older WebKit) rather than leaving the card uneditable.
const PLAINTEXT_ONLY_SUPPORTED = (() => {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return false;
  try {
    const probe = document.createElement('div');
    probe.contentEditable = 'plaintext-only';
    return probe.contentEditable === 'plaintext-only';
  } catch {
    return false;
  }
})();

function beginCardEdit(node, card) {
  // Already editing this node (a second click while the caret is inside it) -- do nothing, and
  // critically don't re-stash textContent, which would overwrite the original with whatever's
  // been typed so far and break Escape's restore.
  if (!node || node.getAttribute?.('contenteditable')) return;
  node.dataset.originalText = node.textContent || '';
  node.setAttribute('contenteditable', PLAINTEXT_ONLY_SUPPORTED ? 'plaintext-only' : 'true');
  node.spellcheck = false;
  card?.classList?.add('transcript-item--editing');
  node.focus?.();
  const selection = globalThis.getSelection?.();
  if (selection && typeof document !== 'undefined' && document.createRange) {
    const range = document.createRange();
    range.selectNodeContents(node);
    selection.removeAllRanges();
    selection.addRange(range);
  }
}

function endCardEdit(node, card) {
  node.removeAttribute('contenteditable');
  card?.classList?.remove('transcript-item--editing');
}

// Click-to-edit-in-place (#125), same delegation idiom as transcript-delete above: cards are
// replaced wholesale on every render, so one listener on the stack (keyed by the id/class view.js
// stamps onto each card) survives that churn instead of being re-attached every tick.
function bindTranscriptCardEditing(ctx, runtime) {
  const stack = ctx.dom.transcriptStack;
  if (!stack) return;

  stack.addEventListener('click', (event) => {
    const target = event.target?.closest?.('.transcript-text, .transcript-meta-value');
    if (!target) return;
    const card = target.closest?.('.transcript-item');
    // The sample placeholder isn't a real captured line -- nothing to correct, same exclusion the
    // delete button already applies.
    if (!card || card.dataset?.sample === 'true') return;
    beginCardEdit(target, card);
  });

  // `plaintext-only` blocks a rich paste from inserting real markup, but where it's unsupported
  // (older WebKit) contenteditable="true" inserts the browser's OWN pasted HTML live -- an
  // <img onerror=...> in the clipboard fires the instant it lands, before sanitizeEditedText or
  // any commit handler ever runs. Feature-detecting our way out of that (relying on plaintext-only
  // where available) leaves the fallback with no defense at all. Intercept paste unconditionally,
  // on every browser, and insert only the plain-text payload -- confirmed live: without this,
  // execCommand('insertHTML', ..., '<img onerror=...>') executes the handler immediately.
  stack.addEventListener('paste', (event) => {
    const target = event.target?.closest?.('[contenteditable]');
    if (!target) return;
    event.preventDefault();
    const plain = event.clipboardData?.getData('text/plain') ?? '';
    const selection = globalThis.getSelection?.();
    if (selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      range.deleteContents();
      range.insertNode(document.createTextNode(plain));
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
    } else {
      target.textContent += plain;
    }
  });

  stack.addEventListener('keydown', (event) => {
    const target = event.target?.closest?.('[contenteditable]');
    if (!target) return;
    if (event.key === 'Enter') {
      // Funnel into the same commit path focusout uses below, rather than committing here too --
      // one path, not two.
      event.preventDefault();
      target.blur?.();
      return;
    }
    if (event.key === 'Escape') {
      // Restore the exact stashed string, not a re-normalized version of it, and drop
      // contenteditable BEFORE blur so the focusout handler below (filtered to nodes that still
      // carry contenteditable) never sees this as a commit.
      target.textContent = target.dataset.originalText ?? '';
      endCardEdit(target, target.closest?.('.transcript-item'));
      target.blur?.();
    }
  });

  stack.addEventListener('focusout', (event) => {
    const target = event.target?.closest?.('[contenteditable]');
    if (!target) return;
    const card = target.closest?.('.transcript-item');
    const id = card?.dataset?.itemId;
    const cleanText = sanitizeEditedText(target.textContent);
    endCardEdit(target, card);
    if (id) runtime.updateItemText(id, cleanText);
  });
}

function bindControlButtons(ctx, runtime, { board, wallPublisher }) {
  ctx.dom.startListening.addEventListener('click', runtime.startListening);
  ctx.dom.stopListening.addEventListener('click', () => {
    // Stop must be able to kill a scripted demo feed too, not just a real transcription driver --
    // see cancelDemoFeed's own comment for the incident this closes.
    cancelDemoFeed();
    cancelDemoFeed = () => {};
    runtime.stopListening();
  });
  ctx.dom.pauseAi.addEventListener('click', runtime.togglePauseAi);
  ctx.dom.undo.addEventListener('click', runtime.undoLine);
  ctx.dom.clear.addEventListener('click', runtime.clearLines);
  ctx.dom.sendNow?.addEventListener('click', runtime.sendNow);
  ctx.dom.clear.addEventListener('blur', runtime.cancelClearArm);
  // Delegated: cards are replaced wholesale on every render (view.js#renderDisplay), so a listener
  // on each button would be thrown away and re-attached every tick. One listener on the stack,
  // keyed by the item id view.js stamps onto the card, survives that churn.
  ctx.dom.transcriptStack?.addEventListener('click', (event) => {
    const deleteBtn = event.target.closest?.('.transcript-delete');
    if (!deleteBtn) return;
    const card = deleteBtn.closest('.transcript-item');
    const id = card?.dataset?.itemId;
    if (id) runtime.removeItem(id);
  });
  bindTranscriptCardEditing(ctx, runtime);
  const fullscreenButton = ctx.dom.fullscreen || $('fullscreen');
  const syncFullscreenButton = () => {
    const active = Boolean(document.fullscreenElement);
    const label = active ? 'Exit fullscreen' : 'Enter fullscreen';
    fullscreenButton?.setAttribute('aria-pressed', String(active));
    fullscreenButton?.setAttribute('aria-label', label);
    if (fullscreenButton) {
      fullscreenButton.title = label;
    }
  };
  const toggleFullscreen = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen?.();
      return;
    }
    await document.documentElement.requestFullscreen?.();
  };
  fullscreenButton?.addEventListener('click', () => {
    // On the board the TV window is the screen to enlarge; this page stays a window.
    if (board.isActive()) {
      if (ctx.state.tvFullscreen) wallPublisher.requestFullscreen({ exit: true });
      else requestTvFullscreen(ctx, wallPublisher);
      return;
    }
    toggleFullscreen().catch((error) => updateStatus(ctx, `Fullscreen failed: ${error.message}`));
  });
  document.addEventListener?.('fullscreenchange', syncFullscreenButton);
  syncFullscreenButton();
  ctx.dom.openOutput?.addEventListener('click', () => openOutputWindow(ctx));
  ctx.dom.viewButton.addEventListener('click', () => setViewPanelOpen(ctx, !ctx.state.viewPanelOpen, { focusReturn: false }));
  ctx.dom.closeViewPanel.addEventListener('click', () => setViewPanelOpen(ctx, false, { focusReturn: true }));
  document.getElementById('viewPanelBack')?.addEventListener('click', () => setViewPanelOpen(ctx, false, { focusReturn: true }));
  ctx.dom.quickPanelToggle?.addEventListener('click', () => setQuickPanelOpen(ctx, !ctx.state.quickPanelOpen, { focusReturn: false }));
  ctx.dom.quickPanelBackdrop?.addEventListener('click', () => setQuickPanelOpen(ctx, false, { focusReturn: true }));
  // Crossing the 900px drawer breakpoint (e.g. rotating a tablet) changes whether #quickPanel
  // is a real closed drawer or the `display: contents` desktop rail. syncQuickPanelBreakpoint owns
  // what that means -- resync inert, and close an open drawer on the way to desktop (#84) -- and it
  // reads the breakpoint itself rather than trusting the event, so a synthetic event with no
  // `matches` field cannot silently be read as "desktop".
  globalThis.matchMedia?.('(max-width: 900px)')?.addEventListener?.('change', () => {
    syncQuickPanelBreakpoint(ctx);
  });
  if (ctx.dom.recordingEnabledInput) {
    ctx.dom.recordingEnabledInput.checked = ctx.state.recordingEnabled;
    ctx.dom.recordingEnabledInput.addEventListener('change', (event) => {
      runtime.setRecordingEnabled(event.target.checked);
    });
  }
  if (ctx.dom.audioConditioningEnabledInput) {
    ctx.dom.audioConditioningEnabledInput.checked = ctx.state.audioConditioningEnabled;
    if (ctx.dom.audioProcessingPresetSelect) ctx.dom.audioProcessingPresetSelect.value = ctx.state.audioProcessingPreset;
    // Initial disabled/title state (both "off until the master switch is on" and "unavailable on any
    // source but OpenAI") is set once by updateSourceButtons() at the end of startApp() below -- this
    // listener re-syncs the same function on every toggle rather than re-deriving the condition here,
    // so the two can never drift apart (see docs/08-audio-conditioning.md on the source restriction).
    ctx.dom.audioConditioningEnabledInput.addEventListener('change', (event) => {
      runtime.setAudioConditioningEnabled(event.target.checked);
      syncAudioConditioningControls(ctx);
    });
  }
  ctx.dom.audioProcessingPresetSelect?.addEventListener('change', (event) => {
    runtime.setAudioProcessingPreset(event.target.value);
  });
  ctx.dom.settingsButton.addEventListener('click', () => runtime.toggleSettingsOpen());
  ctx.dom.closeSettings.addEventListener('click', () => runtime.setSettingsOpen(false, { focusReturn: true }));
  ctx.dom.settingsPanel?.addEventListener('close', () => runtime.setSettingsOpen(false, { focusReturn: true }));
  ctx.dom.settingsPanel?.addEventListener('click', (event) => {
    if (event.target !== ctx.dom.settingsPanel) return;
    runtime.setSettingsOpen(false, { focusReturn: true });
  });
  ctx.dom.audioDeviceSelect?.addEventListener('change', (event) => {
    runtime.setAudioDeviceId(event.target.value);
  });
  ctx.dom.audioLevelTestButton?.addEventListener('click', () => {
    runtime.toggleAudioLevelTest();
  });
  ctx.dom.replayRecordingSelect?.addEventListener('change', (event) => {
    runtime.setSelectedRecordingId(event.target.value);
  });
  ctx.dom.replaySpeedSelect?.addEventListener('change', (event) => {
    runtime.setReplaySpeed(event.target.value);
  });
  runtime.populateAudioDeviceOptions?.();
}

function beginSliderAdjustment(fieldEl) {
  fieldEl?.closest?.('.viewDrawerBody, .settingsCard, .settingsDetail')?.classList.add('is-adjusting-slider');
  // The viewer drawer (Text size / Margins) sits directly over the TV
  // canvas -- while dragging either of those, fade the drawer's own
  // shell (not just its sibling fields) so the canvas underneath is
  // fully visible, with only the active slider still showing clearly.
  fieldEl?.closest?.('.viewDrawerShell')?.classList.add('is-adjusting-slider-shell');
  fieldEl?.classList.add('is-active-slider-field');
}

function endSliderAdjustment(fieldEl) {
  fieldEl?.closest?.('.viewDrawerBody, .settingsCard, .settingsDetail')?.classList.remove('is-adjusting-slider');
  fieldEl?.closest?.('.viewDrawerShell')?.classList.remove('is-adjusting-slider-shell');
  fieldEl?.classList.remove('is-active-slider-field');
}

function bindDragFade(input, fieldEl, { onDragStart = () => {}, onDragEnd = () => {} } = {}) {
  if (!input) return;
  const start = () => {
    beginSliderAdjustment(fieldEl);
    onDragStart();
  };
  const end = () => {
    endSliderAdjustment(fieldEl);
    onDragEnd();
  };
  input.addEventListener('pointerdown', start);
  input.addEventListener('pointerup', end);
  input.addEventListener('pointercancel', end);
  input.addEventListener('blur', end);
  input.addEventListener('keydown', (e) => {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
      start();
      globalThis.requestAnimationFrame?.(end) ?? end();
    }
  });
}

function bindViewerControls(ctx, runtime) {
  ctx.dom.fontSizeInput.addEventListener('input', (e) => {
    runtime.setFontSize(fontSizeFromSliderPosition(e.target.value, ctx.state.fontSize));
  });
  ctx.dom.displayMarginInput.addEventListener('input', (e) => runtime.setDisplayMargin(e.target.value));
  ctx.dom.fontFamilySelect?.addEventListener('change', (e) => {
    runtime.setFontFamily(e.target.value);
  });
  ctx.dom.showDisplayCountdownInput?.addEventListener('change', (e) => {
    runtime.setShowDisplayCountdown(e.target.checked);
  });
  ctx.dom.speechLanguageSelect?.addEventListener('change', (e) => {
    runtime.setSpeechLanguage(e.target.value);
  });
  ctx.dom.fontWeightInput?.addEventListener('input', (e) => {
    runtime.setFontWeight(e.target.value);
  });
  ctx.dom.letterSpacingInput?.addEventListener('input', (e) => {
    runtime.setLetterSpacing(e.target.value);
  });
  // The update speed slider sets the interval and the words per card follow it (pacing.js); moving
  // words per card moves the interval the other way. Prayer has its own slider.
  ctx.dom.summaryIntervalInput?.addEventListener('input', (e) => {
    runtime.setSpeedOverride(e.target.value);
  });
  ctx.dom.prayerIntervalInput?.addEventListener('input', (e) => {
    runtime.setPrayerInterval(e.target.value);
  });
  ctx.dom.summaryStyleSelect?.addEventListener('change', (e) => {
    runtime.setSummaryStyle(e.target.value);
  });
  //
  // Words per card is the PRIMARY control (#56): the operator sets this number directly, and the
  // update interval is derived from it and the reader's pace, so every reachable position on this
  // slider is a usable one. The slider's value IS the word count, one at a time, floored at
  // USABLE_CARD_WORDS_FLOOR (runtime.js's setWordsPerCard).
  ctx.dom.summaryMaxWordsInput.addEventListener('input', (e) => {
    runtime.setWordsPerCard(e.target.value);
  });
  ctx.dom.readingPaceProfileSelect?.addEventListener('change', (e) => {
    runtime.setReadingPaceProfileName(e.target.value);
  });
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('focus', () => {
      void runtime.refreshReadingPaceProfileList();
    });
  }

  bindDragFade(ctx.dom.fontSizeInput, ctx.dom.fontSizeField);
  if (ctx.dom.fontWeightInput && ctx.dom.fontWeightField) {
    bindDragFade(ctx.dom.fontWeightInput, ctx.dom.fontWeightField);
  }
  if (ctx.dom.letterSpacingInput && ctx.dom.letterSpacingField) {
    bindDragFade(ctx.dom.letterSpacingInput, ctx.dom.letterSpacingField);
  }

  bindDragFade(ctx.dom.displayMarginInput, ctx.dom.displayMarginField, {
    onDragStart: () => {
      document.documentElement.classList.add('is-adjusting-display-margin');
      runtime.beginDisplayMarginAdjustment();
    },
    onDragEnd: () => {
      document.documentElement.classList.remove('is-adjusting-display-margin');
      runtime.endDisplayMarginAdjustment();
    }
  });

  // 2026-08-09: the fade-out-the-other-fields effect stays for the Display options drawer (fontSize,
  // displayMargin above), but not here -- Steve wants Update interval and Words per card visible
  // side by side while dragging either, since adjusting one against the other is the whole point.
}

function bindModeAndSourceButtons(ctx, runtime) {
  ctx.dom.modeButtons.forEach((btn) => btn.addEventListener('click', () => runtime.setMode(btn.dataset.mode)));
  // As fast as changing mode (issue #40's own requirement): plain 'input', no Enter/blur to commit
  // -- the very next card created after a keystroke already carries the new name.
  ctx.dom.speakerNameInput?.addEventListener('input', (event) => {
    // syncInput: false -- this IS the operator typing directly into the field; writing a trimmed
    // value back into the live input mid-keystroke is what ate space characters (runtime.js).
    runtime.setSpeakerName(event.target.value, { syncInput: false });
  });
  // Send/arrow button next to the speaker-name input: pushes its current text to the display as a
  // header card in the active mode. Never clears the field -- see runtime.js#sendHeaderLine.
  ctx.dom.speakerHeaderSend?.addEventListener('click', () => {
    if (!runtime.sendHeaderLine(ctx.dom.speakerNameInput?.value)) return;
  });
  ctx.dom.transcriptionButtons.forEach((btn) => btn.addEventListener('click', () => handleSourceSelection(ctx, runtime, btn)));
  ctx.dom.summarizationButtons.forEach((btn) => btn.addEventListener('click', () => handleSourceSelection(ctx, runtime, btn)));
}

// Program list (Settings, and the board's Speakers panel, which holds the same nodes): a simple list
// editor synced into ctx.state.program. Add/remove/move are
// structural (rebuild the rows via renderProgramPanel); editing a row's own name/mode is NOT
// re-rendered, so the operator's own keystroke/focus in that row survives the state update -- see
// runtime.js#updateProgramEntry. One delegated listener each, same idiom as the transcript-delete
// button (cards/rows are rebuilt wholesale, so per-row listeners would be thrown away constantly).
function bindProgramPanel(ctx, runtime) {
  ctx.dom.programAddRow?.addEventListener('click', () => runtime.addProgramEntry());

  ctx.dom.programList?.addEventListener('input', (event) => {
    if (!event.target.matches?.('.programRowName')) return;
    const row = event.target.closest('[data-program-index]');
    const index = Number(row?.dataset?.programIndex);
    if (!Number.isInteger(index)) return;
    runtime.updateProgramEntry(index, { name: event.target.value });
  });

  ctx.dom.programList?.addEventListener('change', (event) => {
    if (!event.target.matches?.('.programRowMode')) return;
    const row = event.target.closest('[data-program-index]');
    const index = Number(row?.dataset?.programIndex);
    if (!Number.isInteger(index)) return;
    runtime.updateProgramEntry(index, { mode: event.target.value });
  });

  ctx.dom.programList?.addEventListener('click', (event) => {
    const button = event.target.closest?.('.programRowRemove, .programRowUse, .programRowUp, .programRowDown');
    if (!button) return;
    const row = button.closest('[data-program-index]');
    const index = Number(row?.dataset?.programIndex);
    if (!Number.isInteger(index)) return;
    if (button.matches('.programRowRemove')) runtime.removeProgramEntry(index);
    else if (button.matches('.programRowUp')) runtime.moveProgramEntry(index, -1);
    else if (button.matches('.programRowDown')) runtime.moveProgramEntry(index, 1);
    // Same effect as typing the name into the speaker field: the next card carries it.
    else runtime.setSpeakerName(ctx.state.program?.[index]?.name || '');
  });
}

function bindSettingsNav(ctx) {
  (ctx.dom.settingsNavButtons || []).forEach((btn) => {
    btn.addEventListener('click', () => setSettingsSection(ctx, btn.dataset.settingsNav));
  });
}

function bindReadyCheck(ctx, runtime) {
  ctx.dom.readyCheckAiTest?.addEventListener('click', () => {
    const provider = ctx.state.summarizationSource === 'claude' ? 'claude' : 'openai';
    runtime.testProviderKey(provider);
  });

  ctx.dom.readyCheckDisplaySample?.addEventListener('click', () => {
    runtime.setSettingsOpen(false);
    setViewPanelOpen(ctx, true);
  });
}

function bindServiceRegistrationControls(ctx, runtime) {
  const buttons = [
    ctx.dom.serviceRegistrationOpenAi,
    ctx.dom.serviceRegistrationClaude
  ].filter(Boolean);

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      runtime.setRegistrationProvider(btn.dataset.registerProvider);
    });
  });

  const input = ctx.dom.serviceRegistrationKeyInput;
  const save = ctx.dom.serviceRegistrationSave;
  const test = ctx.dom.serviceRegistrationTest;
  const remove = ctx.dom.serviceRegistrationDelete;

  save?.addEventListener('click', () => {
    runtime.saveProviderKey(ctx.state.registrationProvider || 'openai', input?.value || '')
      .then(() => {
        clearServiceRegistrationInput(ctx);
      })
      .catch((error) => {
        runtime.setSettingsOpen(true);
        $('status').textContent = error.message;
      });
  });

  test?.addEventListener('click', () => runtime.testProviderKey(ctx.state.registrationProvider || 'openai', input?.value || '').catch((error) => {
    $('status').textContent = error.message;
  }));
  remove?.addEventListener('click', () => {
    runtime.deleteProviderKey(ctx.state.registrationProvider || 'openai')
      .then(() => {
        clearServiceRegistrationInput(ctx);
      })
      .catch((error) => {
        $('status').textContent = error.message;
      });
  });

  input?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    runtime.saveProviderKey(ctx.state.registrationProvider || 'openai', input.value || '')
      .then(() => {
        input.value = '';
      })
      .catch((error) => {
        $('status').textContent = error.message;
      });
  });
}

function clearServiceRegistrationInput(ctx) {
  if (ctx.dom.serviceRegistrationKeyInput) {
    ctx.dom.serviceRegistrationKeyInput.value = '';
  }
}

function handleSourceSelection(ctx, runtime, button) {
  const { kind, source } = button.dataset;
  if (!kind || !source) return;
  if (!runtime.isSourceConfigured(kind, source)) {
    runtime.promptProviderSetup(kind, source);
    return;
  }

  if (kind === 'transcription') {
    runtime.setTranscriptionSource(source);
  } else {
    runtime.setSummarizationSource(source);
  }
}

// The sheet is a native modal dialog, so Escape and a click outside close it without more wiring here.
function toggleShortcuts() {
  const dialog = document.getElementById('shortcutsDialog');
  if (!dialog) return;
  if (dialog.open) dialog.close();
  else dialog.showModal?.();
}

function bindShortcutsSheet() {
  document.getElementById('shortcutsDone')?.addEventListener('click', () => document.getElementById('shortcutsDialog')?.close());
  document.getElementById('boardShortcutsButton')?.addEventListener('click', toggleShortcuts);
}

function bindKeyboardShortcuts(ctx, runtime) {
  bindShortcutsSheet();
  document.addEventListener('keydown', (e) => {
    if (runtime.isTypingTarget(e.target) && !((e.ctrlKey || e.metaKey) && e.key === 'Enter')) {
      return;
    }

    const key = e.key.toLowerCase();
    if (e.key === 'Escape') {
      if (ctx.state.viewPanelOpen) {
        e.preventDefault();
        setViewPanelOpen(ctx, false, { focusReturn: true });
        return;
      }
      if (ctx.state.quickPanelOpen) {
        e.preventDefault();
        setQuickPanelOpen(ctx, false, { focusReturn: true });
        return;
      }
      if (ctx.state.settingsOpen) {
        e.preventDefault();
        runtime.setSettingsOpen(false, { focusReturn: true });
        return;
      }
      if (ctx.state.clearArmed) {
        e.preventDefault();
        runtime.cancelClearArm();
      }
      return;
    }

    // A modal dialog (the shortcuts sheet, Settings) owns the keyboard: a key tried from the list must not act on the live meeting.
    // "?" stays so the sheet can close itself.
    if (e.key !== '?' && document.querySelector?.('dialog[open]')) return;

    if (key === 'u' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      runtime.undoLine();
      return;
    }

    if (key === 'o' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      openOutputWindow(ctx);
      return;
    }

    if (key === 'p' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      ctx.dom.pauseAi.click();
      return;
    }

    if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      toggleShortcuts();
      return;
    }

    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      ctx.dom.manualInput.focus();
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '1') runtime.setMode('speaker');
    if (e.key === '2') runtime.setMode('information');
    // The board hides Song, so its key must not switch to a mode the operator cannot see.
    if (e.key === '3' && !document.getElementById('root')?.classList.contains('is-board')) runtime.setMode('song');
    if (e.key === '4') runtime.setMode('prayer');
  });
}

// Relative URL so the popup is same-origin with this page by construction; BroadcastChannel never
// connects across localhost vs 127.0.0.1.
function openOutputWindow(ctx) {
  // Kept so Full and Back to cards can reach this window without opening another one.
  ctx.tvWindow = window.open('output.html', TV_WINDOW_NAME, 'popup');
}

// Only a real click in the TV's own window grants full screen, so this click is handed over with
// Capability Delegation (Chrome). Anything that cannot do that falls back to the channel message, and
// the TV page then shows its own one-click prompt.
function requestTvFullscreen(ctx, wallPublisher) {
  // Without a kept reference (a TV page opened as a plain tab) nothing is opened: the channel message
  // goes out and the TV page shows its own prompt.
  const target = ctx.tvWindow && !ctx.tvWindow.closed ? ctx.tvWindow : null;
  if (target) {
    try {
      target.postMessage({ type: 'fullscreen' }, { targetOrigin: window.location.origin, delegate: 'fullscreen' });
      return;
    } catch {
      // Older browsers reject the options form.
    }
  }
  wallPublisher.requestFullscreen();
}

const OTHER_CONTROLLER_NOTE = 'Another controller window is open. Close it: the TV follows only one.';

function renderOtherController(open) {
  for (const id of ['otherControllerNotice', 'boardOtherController']) {
    const node = $(id);
    if (!node) continue;
    node.textContent = open ? OTHER_CONTROLLER_NOTE : '';
    node.hidden = !open;
  }
}

function renderOutputStatus(ctx, connected) {
  const line = ctx.dom.outputStatus;
  if (!line) return;
  const video = Boolean(ctx.state.videoShowing) && (!ctx.state.videoShowing.direct || connected);
  line.textContent = video ? 'TV is showing a website' : connected ? 'TV window: connected' : 'TV window: not connected';
  line.dataset.connected = String(connected || video);
}

// Settings list for the website links. The board reads ctx.state.signVideoLinks, so every change
// writes the new list there, saves it, and asks the board to redraw.
function saveSignVideoLinks(ctx, links, { rerender = true } = {}) {
  ctx.state.signVideoLinks = links;
  try {
    localStorage.setItem(STORAGE.signVideoLinks, JSON.stringify(links));
  } catch {
    // The list still works for this session if the browser will not store it.
  }
  if (rerender) renderSignVideoSettings(ctx);
  ctx.onBoardChange?.();
}

function renderSignVideoSettings(ctx) {
  const list = ctx.dom.signVideoList;
  if (!list) return;
  const links = ctx.state.signVideoLinks || [];
  list.replaceChildren(...links.map((link, index) => {
    const item = document.createElement('li');
    item.dataset.linkIndex = String(index);
    const label = document.createElement('input');
    label.type = 'text';
    label.className = 'signVideoLabel';
    label.maxLength = 60;
    label.value = link.label;
    label.setAttribute('aria-label', 'Website name');
    const url = document.createElement('input');
    url.type = 'url';
    url.className = 'signVideoUrl';
    url.value = link.url;
    url.setAttribute('aria-label', 'Website address');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'ghost';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', `Remove ${link.label}`);
    remove.addEventListener('click', () => saveSignVideoLinks(ctx, removeVideoLink(ctx.state.signVideoLinks, index)));
    // A refused edit puts the saved values back so the field never shows something that is not kept.
    const edit = (patch) => {
      const result = updateVideoLink(ctx.state.signVideoLinks, index, patch);
      if (ctx.dom.signVideoMessage) ctx.dom.signVideoMessage.textContent = result.ok ? 'Website saved.' : result.reason;
      if (!result.ok) {
        renderSignVideoSettings(ctx);
        return;
      }
      saveSignVideoLinks(ctx, result.links, { rerender: false });
    };
    label.addEventListener('change', () => edit({ label: label.value }));
    url.addEventListener('change', () => edit({ url: url.value }));
    item.append(label, url, remove);
    return item;
  }));
  list.hidden = links.length === 0;
  if (ctx.dom.signVideoEmpty) ctx.dom.signVideoEmpty.hidden = links.length > 0;
}

function bindSignVideoSettings(ctx) {
  // The board's External content panel saves through the same writer, so both lists stay in step.
  ctx.saveSignVideoLinks = (links) => saveSignVideoLinks(ctx, links);
  ctx.dom.signVideoAdd?.addEventListener('click', () => {
    const result = addVideoLink(ctx.state.signVideoLinks, {
      label: ctx.dom.signVideoLabel?.value,
      url: ctx.dom.signVideoUrl?.value
    });
    if (ctx.dom.signVideoMessage) ctx.dom.signVideoMessage.textContent = result.ok ? 'Website saved.' : result.reason;
    if (!result.ok) return;
    if (ctx.dom.signVideoLabel) ctx.dom.signVideoLabel.value = '';
    if (ctx.dom.signVideoUrl) ctx.dom.signVideoUrl.value = '';
    saveSignVideoLinks(ctx, result.links);
  });
}

function $(id) {
  return document.getElementById(id);
}

// Demo and Replay are rehearsal sources: restoring one from a past session would put scripted or
// recorded text on the wall in a live meeting with nothing on the rail saying so. The stale value is
// dropped so the notice shows once.
export const droppedSources = [];
export function restorableSource(key, rehearsal, fallback) {
  const stored = localStorage.getItem(key);
  if (!rehearsal.includes(stored)) return stored || fallback;
  droppedSources.push(stored);
  localStorage.removeItem?.(key);
  return fallback;
}

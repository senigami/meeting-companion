# Test Strategy

> **TL;DR:** Unit-test the prompt and registry logic, mirror tests beside source paths, and verify the browser UI manually because the layout and keyboard flow matter here.

## Overview

This is a tiny app, so tests should stay focused and cheap. The most valuable automated coverage is the shared prompt logic, the registry/catalog contract, and the server-side API helpers.

The browser UI still needs manual verification because the TV display, helper panel, keyboard shortcuts, and browser permissions are easier to judge in a real browser than in a text-only test.

## What to test automatically

- Prompt construction for speaker, information, song, and prayer modes.
- Model line cleanup and duplicate rejection.
- Source catalog ids and the source registry contract.
- App bootstrap smoke tests that catch module-load failures, the controller split, viewer controls, and missing OpenAI warnings.
- Runtime tests for pause/resume, mode propagation, and source fallback behavior.
- OpenAI transcription driver cancellation when a chunk is stopped in flight.
- Claude summarization wrapper and server-side provider routing.
- Express route behavior for `/api/config`, malformed JSON, and oversized payloads.
- View-setting clamping for text size, margins, and the summary interval slider.
- Pacing (`pacing.js`): a shorter interval never gives a longer card, prayer's own interval and limit, and Auto returning to the reading-pace value.
- Interim splitting (`interim-split.js`): the choice of cut, no word lost (a repeat is allowed when Chrome rewrites the start) across simulated interim and final sequences (including a rewritten early word), and the settle wait.
- The simple prompt, the facts request, the two-call path in `server/summarization.js` and its fallback when the first call fails.
- The standard request for 1 to 60 words, and at 61 to 200 words (still one call), against a pinned copy of main's builder, in every mode, level and language.
- The split's boundaries through the runtime: Stop, speaker change, mode change, recognizer restart and a dropped final each neither resend the head nor eat the next utterance.
- Sign video: the link rules, the snapshot whitelist, the card hold set and released by the video, and the board and status text.
- The loopback gate on the key and recording-append routes, and the language parameter sent for Auto-detect.
- The pre-push hook and the commit test run with every `GIT_` variable removed, so a push cannot write into the repo it is checking.
- Percentage-based display-margin guides and the small operator-rail transcript preview.
- The sentence-aware transcript bucket (`transcript-bucket.js`): sentence-boundary partitioning, the 2s unpunctuated settle timeout, and consumed-chunk removal.
- The rail note (`#railNote`) Clear/Undo feedback text and its 4s auto-hide.
- The non-fatal "Speech recognition error:" status classifier not raising a false Problem state.
- Helper panel structure tests that keep Settings, Diagnostics, and View options separate from the main control surface.
- Server API behavior for `/api/transcribe` and `/api/summarize` route contracts.
- Rail collapse/expand behavior, its localStorage persistence, and its interplay with rail resizing.
- `fetch-timeout.js` wrapping behavior, including that a timed-out request rejects instead of hanging.
- The status pipeline (`updateStatus`) writing to both the diagnostics status line and the rail status indicator.
- The TV window link (`wall-channel.js`): the snapshot whitelist (planted extra fields never leave), hello answered from live state, rev ordering within a session, the latch (two controller pages and one TV never alternate; `bye` or silence frees the latch), the other-controller notice, connection dropping when acks stop, and the silence timer.
- The hold queue (`card-hold.js`) and its use in `runtime.js` (`runtime-hold.test.js`): hold time, first in first out, only the head counting down, Send, Reject, edit pausing the countdown, Hold TV, flushing at zero, the 30 second edit limit, Clear (including with an empty wall), reject Undo, a header, Stop, a mode change, a speaker change or Send now delivering every held card once and in order, Discard held, manual lines never held, and a held card appearing neither on the wall nor in the snapshot. `controller-board-hold.test.js` walks the three ways the board turns off (TV window closes, window narrows, slider to 0) with an edit open.
- Rejecting or editing a held card updating `summaryHistory`, and held cards counting in the duplicate window.
- Waiting-block edits in `transcript-bucket.js` and `runtime.js`: remove, edit (found by capture time, so a sentence-end period added while typing does not lose the edit), discard all, in-flight chunks refused with a rail note, and the new recording records (also fed to the session review and recording summary readers in `recording-consumers.test.js`).
- The page-unload prompt (`unload-guard.test.js`), Demo and Replay not being restored at boot (`boot-sources.test.js`), the Ready check TV row and the wall re-pin after a size change (`runtime-hold.test.js`).
- Board mode rules (`controller-board.js`): when the board is on, the stored manual choice, hold seconds clamping, and the status and countdown text; plus markup tests that the board adds no duplicate ids, sits outside the display and rail, and is built with DOM methods and not HTML strings.
- The TV window page (`output-page.test.js`): it has the display parts, no controls, no inline script, no API calls and no chrome tokens.
- The pinned CSS contract in `test/public/style.test.js`, including the `--chrome-*` token tier values and the settings master-detail selectors, alongside the existing rail-width, grid, and slider pins.

## What to verify manually

- The transcript-card TV display from a distance.
- The red margin guide lines at different display sizes.
- The compact raw transcript preview in the operator rail and its disclosure toggle.
- Keyboard and pointer interaction for the Settings master-detail nav (switching between Alerts, Timing, Transcription, Summaries, AI services, and Tools).
- `Undo`, the two-stage `Clear` confirm and its snapshot restore, `Pause AI`, and the view sliders.
- The `/` shortcut focusing the manual input from anywhere, and that the removed bare `C` shortcut no longer clears the transcript.
- The collapsible rail: collapse/expand via the toggle button and via double-click on the resize divider, and that state survives a reload.
- The rail status indicator (dot + word) reflecting Listening/Paused/Manual/Problem states, alongside the same status in Settings > Tools.
- The Ready check rows in Settings > Tools (microphone, AI summaries with its Test button, TV display with its Show-sample-line button).
- The paste-transcript override in Settings > Tools (`#pasteTranscript` + `#summarizeOnce`): pasting text and pressing Ctrl+Enter or clicking "Summarize once" triggers one summarize pass immediately, bypassing the live transcript bucket. Only its structural presence is automated today; the trigger behavior itself is manual-only.
- Browser transcription fallback and OpenAI disabled state when `OPENAI_API_KEY` is missing.
- Summarization fallback to Claude when OpenAI is unavailable but Anthropic is configured.
- The warning banner when OpenAI is unavailable.
- Two real windows: opening the TV window with the button and the `O` key, the connected and not-connected lines, the words "Paused. Please wait." after the controller goes quiet, and a reloaded controller or TV window recovering. Unit tests fake the channel; they do not open two windows.
- The TV window on an extended display, and fullscreen (`F` or a double click in the TV window). Fullscreen needs a gesture inside that window and is not tested.
- The board at 901px and wider: the three columns, that the wall looks right when small, and that the board keys (S, Enter, E, X) work without clicking first, that the edit warning shows from 10 seconds, that closing the TV window with an edit open releases the held cards, and that reloading the laptop page with the TV showing cards asks first.
- Claude source availability when `ANTHROPIC_API_KEY` is missing.

## Test placement rules

- Put tests in `test/`.
- Mirror the source path as much as possible.
- Keep one behavior family per file.
- Prefer node:test and standard assertions.

## Acceptance rhythm

Every new behavior should land with a failing test first, then the minimum implementation, then a passing test run. Refactors that do not change behavior can skip the red step, but any new contract or endpoint must start with a test.

## Related specs

- [docs/05-code-organization.md](05-code-organization.md) - where the mirrored tests live.
- [docs/04-api-conventions.md](04-api-conventions.md) - the server shapes the tests should assert.

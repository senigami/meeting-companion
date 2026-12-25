# Meeting Companion Display Specs

> **TL;DR:** This repo is a tiny local Express app for live church accessibility support. Specs and code are jointly authoritative; when they drift, fix the drift explicitly in the same change. Related decisions: [ADR-0001](decisions/0001-local-express-static-app.md), [ADR-0002](decisions/0002-modular-source-registry.md), [ADR-0003](decisions/0003-no-audio-storage-by-default.md), [ADR-0004](decisions/0004-session-recording-for-tuning.md).

## Document Index

| File | Covers |
| --- | --- |
| [docs/01-scope.md](01-scope.md) | Product boundary, audience, and what is explicitly out of scope. |
| [docs/02-system-architecture.md](02-system-architecture.md) | Client/server split, source registry, transcription and summary flow. |
| [docs/03-data-model.md](03-data-model.md) | Runtime state, transcript card model, transcript chunks, and API payload shapes. |
| [docs/04-api-conventions.md](04-api-conventions.md) | HTTP endpoints, request/response shapes, env vars, and error behavior. |
| [docs/05-code-organization.md](05-code-organization.md) | Folder layout, module boundaries, and mirrored test layout. |
| [docs/06-test-strategy.md](06-test-strategy.md) | What is unit-tested, what is verified manually, and where tests live. |
| [docs/07-ai-and-privacy.md](07-ai-and-privacy.md) | Browser/OpenAI source model, prompt rules, and privacy defaults. |
| [docs/08-audio-conditioning.md](08-audio-conditioning.md) | Microphone conditioning contract for the OpenAI path: module shape, presets, level classification, and deliberate deviations. |
| [docs/09-demo-scenarios.md](09-demo-scenarios.md) | The demo script as a mode-matched test corpus: the scenario matrix, `proves` tags, and the judging pass. |
| [docs/backlog.md](backlog.md) | A pointer only. Open work lives in GitHub issues; this records what became of the five ideas it used to hold. Not a spec. |

## Product Summary

Meeting Companion Display is a tiny local helper for one deaf and low-vision person during a church meeting. The laptop runs a browser UI that drives a large-print transcript stack on the TV and a helper panel for manual entry, keyboard shortcuts, and AI-assisted transcription or summarization.

The app stays local and lightweight: Express serves the static UI and the JSON endpoints, the browser can transcribe speech locally when supported, and OpenAI can be used for transcription while OpenAI or Claude can be used for summarization when the helper chooses it. The display stays label-light and shows readable transcript cards rather than one dense wall of text.

The operator surface is intentionally slim so it can be scanned under pressure. It keeps icon-first quick controls, mode selection, and viewer adjustments visible in a right-side rail, styled as a dark, flat macOS-desktop-app chrome that is deliberately separate from the TV canvas's own visual language. The rail can collapse to a narrow icon-only strip so the TV display can reclaim width, and an always-visible rail status indicator (dot + word) shows Listening/Paused/Manual/Problem at a glance. Settings keeps source selection limited to services that are already available and uses a separate service-registration card to add or validate new provider keys before they appear in the source lists; Settings itself is a fixed 960 by 720 master-detail dialog with a symbol on every sidebar row and a filled selection, switches for on and off settings, and plain-language sections (Reading pace, Timing, Transcription, Summaries, AI services, Program, Tools, plus Alerts when one is lit); Settings opens on Reading pace, a fixed-height preview card in the reader's typeface holding exactly the words-per-card count with three figures (words on each card, seconds between cards, words a minute) that follow the sliders, and Display stays in Timing, and Tools also holds a lean Ready check plus the same diagnostics status. A compact live transcript preview can stay visible in the rail so the helper can see the raw incoming stream. Provider keys are managed by the local server session, not browser storage. Manual lines stay anchored at the bottom of the window. The display keeps a stack of the 24 most recent cards (`MAX_DISPLAY_ITEMS` in `public/services/transcript-display.js`); older cards scroll out of view and are dropped.

The TV can also run in its own window (`public/output.html`), opened from the rail with "Open TV window" or the `O` key. That window only shows what the controller sends it and makes no network calls. While it is connected, the controller page switches to a board at 901px wide or more: a fixed top bar of five groups (status capsule, Start listening or Stop with Pause and Undo, Send now, the mode control, the TV capsule), then Display, board layout and Settings icons, and Clear alone at the far end. The centre column is built around the next card, the largest object on the board, set in the reader's typeface at 36px with a meta line naming that card's own speaker and mode, a countdown ring, a "Heard" line and labeled Send, Edit and Reject buttons; under it sit "On the TV now" with a 240 by 135 thumbnail of the TV and the composer. An amber banner row appears above the card only when the reader is not getting cards. The left column lists what is waiting to be sent (words and age at rest; Edit and Remove take the age's place in a 64px slot on hover or focus, and stay visible where the device cannot hover; Delete on a focused line removes it) and External content (a globe or video symbol and a Show button that reads Showing on the row on the TV), and the right column lists Speakers (Edit gives each row a red minus, a drag handle and Alt with Up or Down to reorder; the minus asks "Remove NAME from the list?" inline and nothing goes until Remove; the order persists and the Settings list follows) with the Deck as one collapsed "Pace" row. The status capsule opens a popover for each of the six levels (the word, what is wrong, one fix, a button to the place that fixes it, "since HH:MM" and "Clears by itself once it is fixed."); it only explains the level the classifier already chose. The "?" key and the "?" button (last in the tool group, before the divider and Clear) open a Keyboard shortcuts sheet that lists every real key; "?" typed in a field does nothing. Under `prefers-contrast: more` the controller uses solid separators and borders, no translucent fills, no card gradient or shadow, and a 3px white focus ring; the TV page is unchanged. With the board off, the rail leads with Mode (no scrolling at 1496 by 840, no product-name block), the transport buttons, the live transcript, an inset list (Undo, Full screen, TV window with its dot) and Clear last after a gap; Display docks inside the rail with a back chevron, its title and Done, and the collapsed 64px rail keeps the status dot, one transport button, the current mode and the TV glyph. On the board, each AI card is held for a few seconds so the operator can send it, edit it or reject it before the reader sees it, and transcript chunks that have not been sent yet can be removed or edited.

## Key Decisions

| Decision | Choice | Rationale |
| --- | --- | --- |
| App shape | Tiny local Express server with plain HTML/CSS/JS | Keeps startup simple and avoids framework overhead for a single-purpose helper. |
| AI wiring | Standardized source registry with browser, OpenAI, and Claude drivers | Lets the app swap or add sources without changing the UI contract. |
| Transcription default | Browser first | Keeps the default path local and avoids sending audio unless the helper selects OpenAI. |
| Summary source | OpenAI and Claude | The server already centralizes prompt policy and can reject vague lines consistently. |
| Two windows | The TV window is a second page fed by `BroadcastChannel` snapshots from the controller, with no server change | Lets the TV sit on an extended display while the controller stays on the laptop screen. The channel never leaves the browser, so nothing new is stored or sent over the network. |
| Storage | No audio persistence, ever. Transcript and summary text is recorded to one local gitignored file per session (ADR-0004), kept until used for tuning and then deleted | Keeps the app simple to run on a church laptop while making summary quality measurable instead of guessed at. The transcript is not sensitive (the meeting is public and streamed), so the recording is treated as disposable debugging output rather than as something to protect or to archive. |

## Assumed conventions - confirm these

- Transcription source ids are stable contract values: `browser` and `openai`.
- Summary source ids are stable contract values and currently `openai` and `claude`.
- The visible display renders a scrollable stack of digestible transcript cards, with new items appearing at the bottom and older items moving up.
- Settings is a master-detail dialog with plain-language sections: Alerts, Timing, Transcription, Summaries, AI services, and Tools. Transcription/Summaries hold the source controls, AI services holds the service-registration card, and Tools holds diagnostics plus the Ready check.
- The live transcript preview in the operator rail is sentence-aware: it only drains chunks once they end at a sentence boundary or settle unpunctuated for 2s, so partial thoughts stay visible; the preview can be collapsed.
- A transient rail note (`#railNote`) shows Clear/Undo feedback ("Cleared N lines...", "Removed: ...", "Restored N lines.") for 4s, independent of the diagnostics status line.
- Transient non-fatal browser transcription blips ("Speech recognition error: ..." while listening keeps running) must not raise the rail status to Problem; only fatal phrasing ("...stopped after...", "Microphone stopped...") does.
- The operator rail itself can be collapsed to a narrow icon-only strip (desktop only); the choice persists locally and defaults to expanded.
- A rail status indicator (dot + word: Listening/Paused/Manual/Problem) is always visible in the rail, in addition to the status line in Settings > Tools.
- View options contains text size and margin controls. The update speed slider is live: while Lock is on, words per card and update speed move together and hold the same words per second, and with Lock off each moves on its own (`public/services/pacing.js`). Prayer has its own speed slider.
- Display margins are percentage-based up to 40%, adjusted with a custom track-width slider, and they set the actual transcript text-flow width. Red guides show that same inset while the helper is dragging the margin control.
- When the Display controls are open and no transcript cards exist yet, the display shows temporary sample text for typography tuning. Closing the Display controls removes the sample text.
- Diagnostics is hidden behind Settings by default, inside the Tools section.
- Manual lines always take effect immediately, even if AI is paused.
- The TV window and the controller board are opt-in. With no TV window connected (and the "Controller board" toggle off) the controller behaves as before, and the hold time is always 0.
- AI cards can be held for review (0 to 10 seconds, default 3 on the board). Manual lines and headers are never held, and a header, speaker change, mode change, Stop or Send now delivers any held cards first. An open edit is dropped after 30 seconds, the last reject can be undone for 6 seconds, and turning the board off delivers everything held.
- The TV follows one controller window only; a second controller page shows "Another controller window is open. Close it: the TV follows only one."
- Demo and Replay are not restored from a previous session at boot; the rail note says so once.
- Clearing the transcript requires a two-stage confirm (the button arms and reads "Clear all?" as a red fill, then confirms within 3 seconds) and a single Undo restores everything that was cleared.
- The board's amber banner shows exactly one reason at a time, in this order: the TV window is not connected (Open TV window), the TV is showing a website or video (Back to cards), Hold TV is on (Resume cards), an edit has been open for 10 seconds or more (Send now). It never shows for microphone silence; 45 seconds of silence reads "No speech heard" quietly in the status capsule, because a quiet room is normal in prayer.
- The TV shows card words only: no clock time and no mode label (a speaker name stays, and the mode stays as the colour edge), never a half-clipped older card (the newest card always shows), a dark frame and a short title card for a website, and the words "Paused. Please wait." when the controller goes quiet.

## Open compliance items

Specs and code are not fully aligned. Found by a drift audit; the item below was re-checked against the tree when this list was written. The `H` shortcut lines were fixed in `wiki/Quick-Start.md`, `public/wiki/index.html` and `docs/06-test-strategy.md`. The Update speed slider is live (with a Lock row in place of the old Auto button), so the "update interval" wording in [docs/01-scope.md](01-scope.md), `wiki/Sunday-Runbook.md` and `wiki/Accessibility.md` is now accurate and is no longer listed here.

- The prayer rule in [docs/07-ai-and-privacy.md](07-ai-and-privacy.md), [docs/01-scope.md](01-scope.md) and [docs/09-demo-scenarios.md](09-demo-scenarios.md) (start with "Heavenly Father", end with "Amen") no longer matches the prayer prompt in `public/services/summary-prompt-minimal.js`, which asks only that the card still read as a prayer being offered and not add an opening or closing that was not said.

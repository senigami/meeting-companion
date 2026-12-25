# System Architecture

> **TL;DR:** Express serves a static client and a small JSON API. The client owns the display state and talks to source-specific drivers through a registry so browser, OpenAI, and Claude paths stay interchangeable.

## Overview

The architecture has three layers: the server, the client controller, and the source modules. The server is intentionally thin. It serves `public/`, exposes runtime config, validates locally stored provider keys on demand, and proxies OpenAI transcription plus OpenAI or Claude summarization requests. It does not store state.

The client owns the UI state, keyboard shortcuts, and rendering of the transcript-card display. It loads source metadata from the registry, shows only configured services in the source selectors, and uses a separate registration flow to add provider keys before a source appears in the available list. The Settings surface (`<dialog id="settingsPanel">`) is a master-detail layout: a `.settingsNav` list of plain-language sections (Alerts, Timing, Transcription, Summaries, AI services, Tools) selects which single `.settingsDetail` section is visible, mirroring macOS System Settings rather than one long scrolling panel.

Settings > Tools also exposes a manual override: a paste textarea (`#pasteTranscript`) and a "Summarize once" button (`#summarizeOnce`) call `summarizeCurrentText(text)` directly with the pasted text, bypassing the live transcript bucket entirely — useful for testing prompts or catching up on missed audio without waiting on the mic.

Source modules are the modular boundary. Browser transcription and OpenAI transcription are both transcription drivers. OpenAI and Claude are summarization drivers. Adding a new provider should mean adding a new module and registering it, not changing the display logic.

The UI uses Lucide-backed SVG symbols for generic controls like settings, alerts, undo, fullscreen, trash, pause, stop, and microphone. Church-specific icons such as speaker, information, song, prayer, and manual stay as custom SVGs when the hand-tuned symbol is a better semantic fit.

The client's CSS is split into two token tiers so the TV display and the operator chrome can change independently: TV canvas tokens (`--bg`, `--text`, `--panel`, `--accent`, `--muted`, `--font-size`, and related transcript-card values) stay frozen and untouched by chrome work, while a separate `--chrome-*` tier (dark macOS-style surfaces, `#0A84FF` accent for rings, tints, slider fills and focus, `--chrome-accent-fill` `#0071e3` for every fill that carries white text, 6/10/12px radii) is the only source colors/radii/spacing come from in the rail, Settings modal, view drawer, and manual bar. Chrome surfaces are intentionally flat, with no blur or glass effects.

The TV can run in a second window. `public/output.html` (script `public/output/output.js`) reuses the controller's own renderer (`renderDisplay`, `applyViewerSettings` in `public/controller/view.js`) and draws whatever snapshot it last received. The controller builds the snapshot in `buildWallSnapshot` (`public/services/wall-channel.js`) from a whitelist of fields: the cards (id, mode, text, createdAt, source, speaker, isHeader), the mode, the viewer settings (text size, margin, font, weight, countdown toggle) and the next-card countdown. Nothing else in `ctx.state` is copied. Every message is a full snapshot over `BroadcastChannel`, so a missed one is recovered by the next. The TV window says hello when it loads and the controller answers with a snapshot; the controller also sends one every 2 seconds. If the TV window hears nothing for 6 seconds it shows the words "Paused. Please wait." low over the cards. Its cards carry words only (no clock time, no mode label; a speaker name and the mode colour edge stay), an older card cut by the top edge is hidden so only whole cards show (the newest card is never hidden, even one taller than the TV, which shows clipped), and a website opens with a short title card over a dark frame. The controller's TV capsule reads "TV connected", "TV not connected" or "TV showing website" from the replies it gets, and writes an `output-connect` or `output-disconnect` record when that changes. The TV window follows one controller page only: it latches to the first session it hears and ignores any other until that one has been silent for 6 seconds or has sent `bye`, which a controller posts on `pagehide`. A controller that hears another page's snapshots shows "Another controller window is open. Close it: the TV follows only one." until that page has been silent for 6 seconds. While a TV window is connected and the wall has cards, the controller registers a `beforeunload` prompt (`public/controller/unload-guard.js`), so a reload does not blank the TV unasked. After a text size, margin, typeface or weight change, `repinWallToBottom` pins the wall to the newest card again, on the controller and (when a snapshot changes those settings) on the TV window. No server route is involved and the TV window makes no network calls.

When a TV window is connected (or the "Controller board" toggle is on) and the page is 901px wide or more, `public/controller/controller-board.js` turns on board mode. The board is a fixed five-group top bar (drawn at 1496px wide; below that it compacts in steps so nothing clips: key caps go, then buttons keep only their icons with their aria-label and title, then the TV capsule keeps only its dot and chevron; the status capsule's elapsed time reads `ctx.state.listeningSince`, which `startListening` stamps and `stopListening` clears, and shows nothing without it), a centre column (amber banner row, next card with its countdown ring, "On the TV now" strip, composer), inset-list left and right columns (a speaker row's Use button is clipped away but stays in the tab order, and appears when focused, so Enter or Space switches speakers from the keyboard), and a TV popover opened from the capsule (Full screen and Hold TV switches, a three-row ready check, Run check). The "On the TV now" thumbnail is the same renderer at 10.5px type inside 240 by 135 pixels, so its line breaks match a 1920 wide TV, and it mirrors the TV snapshot (including a dark panel with the website's name while a website shows), never the held card. The next card's meta line reads that held card's own speaker and mode, from `holdState().speakers` and `.modes`. AI cards then pass through a hold queue (`public/services/card-hold.js`, called from `addLine` in `runtime.js`) before they reach the wall, and unsent transcript chunks can be edited or removed. Held cards go out first in first out and only the first counts down. An open edit pauses the countdown and shows its elapsed time; from 10 seconds the Next card panel warns that the TV is waiting on it, and at 30 seconds the edit is dropped and the original text goes out (`EDIT_WARN_MS`, `EDIT_LIMIT_MS` in `card-hold.js`). The last reject can be undone for 6 seconds (`REJECT_UNDO_MS`); Undo puts the card back at the head with a fresh hold time and restores its `summaryHistory` entry at its old position. A header line, a speaker change, a mode change, Stop and Send now first deliver every held card at once, in order and unpaced, and a header lands in the same tick right after them; a plain manual line does not. Only the hold time ending at zero and the board turning off release held cards through the paced queue. Turning the board off (TV window closed, window under 901px) or setting the hold time to 0 ends any open edit and delivers everything held, so no card can be held with nothing on screen able to release it. Clear drops held cards even when the wall is empty. Hold TV shows how many cards are held and has a Discard held button (two presses). A waiting-block edit finds its chunk by capture time, and the silence timer does not add its sentence-end period to a chunk while its edit box is open.

## Big picture flow

```mermaid
graph TD
  Boot[public/app.js] --> Controller[public/controller/app-controller.js]
  Controller --> Runtime[public/controller/start-app.js]
  Runtime --> RailCollapse[public/controller/rail-collapse.js]
  Runtime --> Registry[public/services/registry.js]
  Registry --> BrowserTx[public/services/transcription/browser.js]
  Registry --> OpenAITx[public/services/transcription/openai.js]
  Registry --> OpenAISummary[public/services/summarization/openai.js]
  Registry --> ClaudeSummary[public/services/summarization/claude.js]
  Runtime --> Config[/GET /api/config/]
  OpenAITx -- fetch-timeout.js --> Transcribe[/POST /api/transcribe/]
  OpenAISummary -- fetch-timeout.js --> Summarize[/POST /api/summarize/]
  ClaudeSummary -- fetch-timeout.js --> Summarize
  Transcribe --> OpenAI[(OpenAI API)]
  Summarize --> OpenAI
  Summarize --> Claude[(Anthropic API)]
  Runtime --> Board[public/controller/controller-board.js]
  Board --> Hold[public/services/card-hold.js]
  Runtime --> WallChannel[public/services/wall-channel.js]
  WallChannel -- BroadcastChannel --> OutputPage[public/output.html + output/output.js]
  Runtime --> View[public/controller/view.js]
  View -- updateStatus --> RailStatus[rail status indicator]
  View -- updateStatus --> DiagnosticsStatus[Settings > Tools status]
  View --> UIState[transcript-card display + helper panel]
```

## Parts

| Part | Responsibility | Lives in | Status |
| --- | --- | --- | --- |
| P1 - Display controller | Owns UI state, keyboard shortcuts, line rendering, and panel visibility | `public/controller/app-controller.js`, `public/controller/start-app.js`, `public/controller/runtime.js`, `public/controller/view.js` | existing |
| P2 - Source catalog and registry | Lists available sources and instantiates drivers by stable id | `public/services/catalog.js`, `public/services/registry.js` | existing |
| P3 - Browser transcription driver | Wraps the Web Speech API behind the shared driver shape | `public/services/transcription/browser.js` | existing |
| P4 - OpenAI transcription driver | Sends short audio chunks to the server and emits final text | `public/services/transcription/openai.js` | existing |
| P5 - OpenAI summarizer | Sends recent transcript text to the server and returns one useful line | `public/services/summarization/openai.js` | existing |
| P5b - Claude summarizer | Sends recent transcript text to the server and returns one useful line | `public/services/summarization/claude.js` | existing |
| P6 - Server API | Serves static files, reports runtime config, validates provider keys, proxies transcription and summarization to provider APIs | `server.js` | existing |
| P7 - Docs and tests | Keeps specs, ADRs, plan files, and mirrored tests aligned with code | `docs/`, `test/` | new/updated |
| P8 - Rail collapse | Toggles the operator rail between its full width and a 64px icon-only strip, persists the choice, and interoperates with rail resizing | `public/controller/rail-collapse.js` | new |
| P9 - Fetch timeout wrapper | Wraps the three network call sites with an `AbortController`-based timeout so a stalled provider request cannot hang the UI | `public/services/fetch-timeout.js` | new |
| P11 - TV window | Display-only page that renders full-state snapshots from the controller and sends back an ack; no network calls | `public/output.html`, `public/output/output.js`, `public/services/wall-channel.js` | new |
| P12 - Controller board and card hold | Board layout switch, hold-and-review for AI cards, editable waiting blocks | `public/controller/controller-board.js`, `public/services/card-hold.js`, `public/services/transcript-bucket.js`, `public/styles/board.css` | new |
| P10 - Status pipeline | Single `updateStatus(ctx, text, { level })` write point that renders the diagnostics status line in Settings > Tools and the always-visible rail status indicator (dot + word) together | `public/controller/view.js` | changed |

## Connections

| From | To | Connection | What must stay true |
| --- | --- | --- | --- |
| P1 | P2 | `createTranscriptionDriver(source, deps)` / `createSummarizationDriver(source, deps)` | Driver ids must stay stable and the driver shape must remain `{ start, stop }` or `{ summarize }`. A transcription driver must also declare `isLive: boolean` (is a real microphone behind it, e.g. `false` for replay) so the runtime can derive its status level instead of inferring liveness from the source id. |
| P1 | P3 | Browser transcription event stream | Browser events must normalize text and emit `final` or `partial` updates. |
| P1 | P4 | OpenAI transcription driver stream | OpenAI chunks must remain short and final text must arrive in order. |
| P1 | P5 | Summary request | The summarizer must keep returning at most one line or an empty result. |
| P1 | P5b | Summary request | Claude summarization must keep returning at most one line or an empty result. |
| P4 | P6 | `/api/transcribe` | The server must accept base64 audio, mode, and mime type, and return `{ text }`. |
| P5 | P6 | `/api/summarize` | The server must accept transcript text and visible lines, then return `{ line }`. |
| P1 | P6 | `/api/config` | The client must be able to detect whether OpenAI or Anthropic is configured and hide unavailable source options until they are registered. |
| P1 | P6 | `/api/provider/test` | The client must be able to test a candidate OpenAI or Claude key without exposing the secret back to the UI. |
| P8 | P1 | `#railCollapseToggle` sets `html.is-rail-collapsed` and writes `--operator-rail-width` | Collapsing must genuinely narrow the grid track so the TV display widens; the collapsed choice persists in `localStorage` (`operatorRailCollapsed`) and defaults to expanded; it is a desktop-only feature (inert at narrow viewport widths). |
| P4, P5, P5b | P9 | Transcribe/summarize/provider-test fetches | Each of the three network call sites (`/api/transcribe`, `/api/summarize`, `/api/provider/test`) is wrapped with a ~12 second timeout so a stalled request surfaces as a failure instead of hanging. |
| P10 | P1 | `updateStatus(ctx, text, { level })` | Remains the single write point for status; it must keep updating both the Settings > Tools diagnostics line and the rail status indicator (dot + word: Listening/Paused/Manual/Problem) together. |
| P1 | P1 | `flashRailNote(ctx, text)` | Shows transient Clear/Undo feedback in `#railNote` for 4s, independent of `updateStatus`; hidden while the rail is collapsed. |

## Invariants & things to keep in mind

Below, an indented "Kept by" note under an invariant says how the TV window and board work leave it true.

- **INV-1** - The TV display always shows a bounded stack of transcript cards and only the newest items remain in view.
  Kept by: the TV window draws the same capped `transcriptItems` list through the same renderer, so it has the same bound.
- **INV-2** - Manual lines must appear immediately and must not wait on AI.
  Kept by: the hold gate in `addLine` only applies to `source === 'ai'` and not to headers, so manual lines and headers never wait; a header first delivers any held cards, so it never lands ahead of them. On the board the composer is the manual bar itself (`#manualInput`, Show now) moved into the centre column: it is never gated by Hold TV, the banner or the countdown, and `/` still focuses it.
- **INV-3** - Source ids are public contract values; adding a source means adding it to the catalog and registry together, and adding a service key should promote that source into the available selector.
- **INV-4** - Browser transcription is optional and must fail gracefully when the browser lacks the API.
- **INV-5** - OpenAI features must stay off when `OPENAI_API_KEY` is missing.
- **INV-6** - Claude summaries must stay off when `ANTHROPIC_API_KEY` is missing.
- **INV-7** - On startup, the runtime must switch summarization to a configured provider when the selected source is unavailable or stale.
- **INV-8** - The app does not persist audio or transcript history by default.
  Kept by: snapshots travel over `BroadcastChannel` inside the browser and are not stored, held cards live only in memory, and the TV window writes nothing. The board's `localStorage` keys hold settings and the speaker list (names and modes only), never transcript or card text (see docs/03 and docs/07).
- **INV-9** - The TV canvas tokens (`--bg`, `--text`, `--panel`, `--accent`, `--muted`, `--font-size`) stay separate from the `--chrome-*` tier; operator chrome restyling must never require changing TV canvas rules.
- **INV-10** - Transient non-fatal browser transcription blips (phrased "Speech recognition error: ..." while listening keeps running) must not raise the rail status to Problem; only fatal phrasing raises it. An incidental status writer (a summarize reply landing) never displaces a protected audio level (clipping, quiet, silence) while it is active; those clear on their own owner's edge. Song auto-pause never replaces a Problem, and a boundary flush that leaves speech queued says only "N pieces of speech were not summarized" (no promise of a later send), kept through Stop's and a mode change's own rail writes. The status popover (`STATUS_EXPLANATIONS` in `public/controller/view.js`) is text and a start time only: it never decides a level, it explains the one `updateStatus` already chose. For Problem and silence the cause line quotes the message the raising site passed to `updateStatus` (`ctx.state.railStatusCause`), never a cause of its own, and a popover open when the level clears closes.
  Kept by: the TV capsule's "TV connected / not connected" word is its own element and does not go through `updateStatus`, so it cannot raise or clear the rail status. It reports what the TV window has answered, and goes back to "not connected" about 6.5 seconds after the last reply. The Ready check "TV display" row stays ready until a TV window has connected once this session, then follows the real connection and reads "Not connected" when it is gone. The status capsule reads the same classifier as before; only the word for silence changed, to "No speech heard", and the amber banner has no microphone input, so a blip never becomes Problem and silence never raises the banner.
- **INV-11** - Text handed to the summarizer leaves the bucket only when the call succeeds, and goes out once unless a failed call is retried. A failed, abandoned, paused or mid-flight-switched call keeps its chunks and the next tick sends them again; Stop, a mode or speaker change and Send now run one forced final drain so nothing is stranded. Send now also cuts unfinished text the recognizer is still holding through the same interim split, so the final Chrome delivers later is trimmed of what was sent only when its start matches the sent words (case, punctuation and spacing ignored; "1 4 2" and "142" do not match), and any other rewrite repeats words rather than losing them.
  Kept by: `removeConsumed` takes a chunk off only after a successful response; chunk edits and removals in `transcript-bucket.js` refuse a chunk already handed to the summarizer (same `at` plus text-prefix match that `removeConsumed` uses), so an edit cannot make that text go out a second time. An interim split keeps the words it has already committed (`public/services/interim-split.js`) and trims them from the final result, so a split loses no word. A repeat is possible when Chrome rewrites the start of a sentence after the head was sent; the app prefers a repeat to a lost word. Stop, a speaker or mode change keep that head until the utterance's own final arrives (Chrome delivers it after them), and it is dropped by that final, by a recognizer end or restart, by a dropped non-English final, by a text that no longer starts like the head, or after 20 quiet seconds, so it never eats the next utterance.
- **INV-12** - Provider keys live only in the server's memory for the running session. They are never written to disk, to browser storage, to a recording or to a log, and a response never carries more than a masked tail, and that only to the machine running the app.
  Kept by: `providerKeyStore` in `server.js` is an in-memory map; `/api/provider/key` (save and delete) and `/api/recording/append` refuse any request that does not come from this machine (403), so another machine on the venue's wifi cannot set or remove a key or write into the session file. Recording headers carry no key material (docs/03). The content policy adds `media-src 'self' https:` for the TV page's video and `frame-src https:` for a website shown in a sandboxed frame with no top-navigation permission; neither opens a script or connect path, and an https frame never shares the TV page's http origin.
- **INV-2** (further note) - A header or a mode divider is never delayed, including by a sign video: while a video shows the card hold is on, but a header still delivers any held cards first and lands at once.
- **INV-13** - The demo sources are rehearsal-only and must never be offered, suggested, or automatically selected as a remedy for a failing live provider. The demo summarizer replays a scripted meeting, so on a live display it would show text nobody in the room said - and the person relying on the display cannot hear the room to know it is wrong. Fabricated content is a worse failure than no summaries or a visible error. The sanctioned live fallback is the operator typing lines manually. Enforced in `public/services/response.js` (provider error explanations), `public/controller/view.js#buildAlerts`, and `runtime.js#resolveAvailableSummarizationSource`, where demo is reachable ONLY via an explicit operator choice (`summarizationSourceChosen`) or the keyless first run where no live provider exists at all; the last-resort fallback is a real provider. Note the precision this needs: the keyless first run deliberately selects demo but must NOT persist it, because a stored `'demo'` that meant "the app picked this" is indistinguishable from one that meant "the operator chose this" — and once a key is added, the second reading puts rehearsal text on a live wall with no alert.
  **Amended 2026-07-31: the enforcement points above are complete for the demo sources and insufficient for
  the invariant.** Steve saw text nobody had said; a full trace confirmed every demo route was unreachable
  and the demo enforcement genuinely held. The fabricated text came from the transcription model inventing
  words out of silence, which none of those three enforcement points can see. Read INV-13 as a property
  ("nothing reaches the display that nobody said") rather than as a rule about the demo sources, and treat
  the transcription path as a second, currently unguarded, way to violate it. Tracked as
  [#23](https://github.com/senigami/meeting-companion/issues/23).

- **INV-13** (further note) - Held cards are never shown on the wall or in the TV snapshot, and an edit can only change a held AI card the operator has read. Rejecting or editing a held card also updates `summaryHistory`, so the next prompt is not told something was shown that was not.

## Risks & open questions

- Browser speech recognition support varies by browser. The UI must keep a manual fallback and not assume it exists.
- OpenAI transcription uses chunked audio upload, so chunk timing and network latency can affect live feel.
- If a future provider is added, the registry and catalog need to be the only places where the new source appears first.

## Related specs

- [docs/04-api-conventions.md](04-api-conventions.md) - endpoint and payload shapes.
- [docs/05-code-organization.md](05-code-organization.md) - folder boundaries and mirrored tests.
- [docs/07-ai-and-privacy.md](07-ai-and-privacy.md) - source behavior and data handling rules.

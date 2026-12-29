# Data Model

> **TL;DR:** There is no database. The model is the client runtime state, short transcript chunks, the small JSON payloads sent to the server, and — as of ADR-0004 — one local, gitignored NDJSON recording file per session, written for debugging/tuning rather than as a database.

## Overview

The app keeps its working state in memory in the browser. A small amount of user preference state is stored in `localStorage` so the helper does not have to reset font size on every refresh.

The server keeps no durable business data beyond the session recording described below. It only receives JSON payloads for config, provider-key management, transcription, and summarization, then returns compact JSON responses.

The important model rule is that the display state is append-only from the user's point of view. Transcript cards can be added, undone, or cleared, but the newest items are what matter.

The helper surface also keeps a compact sentence-aware transcript preview in the operator rail so the operator can see the incoming stream without scrolling the TV display. `public/services/transcript-bucket.js` only marks a chunk consumable once it ends at a sentence boundary or settles unpunctuated for 2s, so partial thoughts stay visible instead of vanishing mid-sentence. Nothing summarizes on arrival: the first sentence of a meeting or of a new speaker waits for the normal interval tick like every other chunk. The icon-only "Send now" button (`#sendNow`, top right of the Live transcript header, disabled while there are no finished chunks and no unfinished text the recognizer is still holding) runs the same forced drain Stop and a speaker change use (`summarizeCurrentText` with `settleMs: 0` and `force: true`), so it also works while paused and leaves `paused` unchanged. Unfinished text the recognizer is still holding is first cut at that point through the same interim-split path (`commitInterimHead` with `all`) and goes with the finished chunks as one bucket; the cut words are remembered, so the utterance's own final result is trimmed of them later. A countdown bar along the bottom of the large display (`#displayCountdown`, its own grid row inset by the display margin) is the exact mirror of the rail progress bar (`#railTranscriptProgress`): at each tick that restarts the rail bar it restarts full and shrinks linearly to empty over the same duration, set from the same three functions in `runtime.js`. When the tick finds the previous summarize call still in flight (the rail freezes full) it shows a small centered dot (`data-state="overrun"`); idle (paused or stopped) is invisible, so it never looks like the dot. It uses the rail fill's color token and opacity, and it steps in 8 coarse jumps under `prefers-reduced-motion`.

Provider keys are treated as server-managed configuration when the helper saves them in Settings. The app stores them in the running local server process, never echoes the full secret in diagnostics, and only returns masked status to the browser.

## Runtime state

| Field | Type | Purpose |
| --- | --- | --- |
| `transcriptItems` | `TranscriptItem[]` | The ordered output cards shown on the TV, capped in memory and rendered as a scrollable stack. |
| `mode` | `speaker` \| `information` \| `song` \| `prayer` | The summarization mode chosen by the helper. |
| `speakerName` | `string` | Who is talking, typed by the helper next to the mode buttons. Empty is valid and means no label. Not persisted as a setting, deliberately, since it belongs to whoever is at the pulpit right now rather than to the machine. It IS written to the ADR-0004 session recording when recording is armed, which it is by default, so a name typed here does reach a file on disk (see the chunk record below). Never sent to a provider (see #40 and the display-only rule). |
| `paused` | `boolean` | Whether AI summarization and transcription should stop producing new lines. |
| `fontSize` | `number` | The large-print size used by the TV display, clamped from 24px to 144px. |
| `displayMargin` | `number` | Percentage-based inset, clamped from 0 to 40, used to set the transcript text-flow width and place matching red display guides. |
| `operatorRailWidth` | `number` | Preferred width of the helper rail in pixels, persisted in browser storage and clamped to the current viewport. |
| `transcriptChunks` | `{ text: string, at: number }[]` | Recent final transcript chunks used to build summary context. |
| `transcriptPreview` | `string` | The latest partial transcription text shown in the helper panel. |
| `summarizeInFlight` | `boolean` | Guards against overlapping summarize calls; a chunk is only marked consumed after its summarize call resolves. |
| `railNoteTimer` | `TimerHandle \| null` | Handle for the transient `#railNote` Clear/Undo feedback message, auto-hidden after 4s. |
| `listening` | `boolean` | Whether transcription is active. |
| `transcriptionSource` | `browser` \| `openai` | Which transcription driver is active. |
| `showDisplayCountdown` | `boolean` | Persisted (`localStorage` key `showDisplayCountdown`, default on). Shows or hides the display countdown bar; the Settings checkbox is "Show next-card countdown on the display". |
| `speechLanguage` | `en` \| `auto` | Persisted (`localStorage` key `speechLanguage`), default `en`. `en` drops any final chunk containing a non-Latin-script letter before it enters the bucket and tells the summarizer to return nothing for non-English text; `auto` keeps those chunks and lets the summarizer translate them into English. With the browser recognizer the Auto option is disabled (Chrome hears English only) and the select shows English; with OpenAI transcription `auto` is sent as `language: 'auto'` and the server leaves the `language` parameter out, while `en` sends `language: 'en'`. |
| `speedOverrideSeconds` | `number \| null` | Persisted setting (`localStorage` key `speedOverrideSeconds`, empty means Auto), 2 to 30. `null` is Auto: the interval is words per card divided by the reader's pace. A number sets the interval by hand and the word limit follows (`pacing.js`). Applies to every mode except prayer. |
| `prayerIntervalSeconds` | `number` | Persisted setting (`localStorage` key `prayerIntervalSeconds`), 5 to 20, default 14. Prayer mode uses it for its interval, with the word limit that interval allows. |
| `summaryStyle` | `standard` \| `simple` | Persisted setting (`localStorage` key `summaryStyle`), default `simple`. Sent with every summarize call. |
| `signVideoLinks` | `{ label: string, url: string }[]` | Persisted setting (`localStorage` key `signVideoLinks`), at most 20. Video files may be http or https; any other website must be https. Managed in Settings (Program) and listed on the board. |
| `program` | `{ name: string, mode: 'speaker' \| 'information' \| 'song' \| 'prayer' }[]` | Persisted (`localStorage` key `programList`), at most 100 entries, names cut to 120 characters. The speaker list on the board and in Settings. Names and modes only. |
| `speedLocked` / `lockedRate` | `boolean` / `number \| null` | Persisted (`localStorage` keys `speedLocked`, default locked, and `lockedRate`, words per second). While locked, words per card and update speed move together at this rate. |
| `boardColumns` / `boardSourceSplit` | `{ left: number, right: number }` / `number` | Persisted (`localStorage` keys `boardColumns`, JSON object of the left and right column widths in pixels, clamped so no column gets too narrow, and `boardSourceSplit`, the clamped percent split between a sent card and its source text). Board layout only. |
| `pacing` | `{ intervalSeconds, maxWords, source: 'auto' \| 'override' \| 'prayer' }` | Not persisted. What `pacingFor` says for the active mode. `summaryIntervalSeconds` is always the interval in force; `autoIntervalSeconds` keeps the reading-pace value so Auto can return to it. The word limit sent with a summarize call is read from the pacing for the bucket's own mode at drain time. |
| `videoShowing` | `{ label, turnedOnHold, direct } \| null` | Not persisted. Set while a sign video is on the TV window. `turnedOnHold` records whether the video itself switched Hold TV on, so Back to cards releases only that hold. |
| `summarizationSource` | `openai` \| `claude` | Which summarization driver is active. The runtime falls back to an available provider when the selected one is not configured. |
| `openAiReady` | `boolean` | Whether the server reported an OpenAI key. |
| `anthropicReady` | `boolean` | Whether the server reported an Anthropic key. |
| `providerKeys` | `Record<'openai' | 'claude', { configured: boolean, origin: string, label: string, masked: string }>` | Masked provider configuration status returned by the server. |
| `recordingEnabled` | `boolean` | Whether the ADR-0004 debugging/tuning session recorder is armed; persisted in `localStorage`, defaults `true`. |
| `recordingSessionId` | `string` | The current session's recording filename stem (`recordings/<id>.ndjson`), derived from a capture-time timestamp. |
| `skippedLanguageCount` | `number` | Count of non-Latin-script finals dropped under English-only in the current session; resets on Clear and on a new session. |

## Transcript item shape

The display layer treats each visible item as a structured object so the UI can show mode, source, and time metadata without parsing a raw string.

```ts
type TranscriptItem = {
  id: string;
  mode: 'speaker' | 'information' | 'song' | 'prayer';
  text: string;
  createdAt: number;
  source?: 'ai' | 'manual';
  speaker?: string;
};
```

Transcript text must be normalized before storage so duplicates and accidental spacing differences do not create repeated output.

## Transcript chunk shape

Transcript chunks are stored as:

```json
{ "text": "short cleaned transcript text", "at": 1710000000000, "mode": "speaker", "speaker": "Brother Ashcroft" }
```

`mode` and `speaker` are carried on the chunk rather than read from current state when the chunk is
finally used. Cards are released to the display one at a time now, several seconds apart, so a chunk
summarised after the helper has moved on must still be labelled with the mode and the person it was
actually said under.

Only recent chunks are used to build the summary input. Old chunks are pruned opportunistically, not persisted.

## Session recording file shape (ADR-0004)

`server/session-recorder.js` appends one line of JSON per record to `recordings/<sessionId>.ndjson`
(gitignored, never in the repo). This is a debugging/tuning instrument, not a durable business
record: it has no viewer, is not human-facing, and audio is never written to it (ADR-0003 still
governs audio). The header appears first and the `chunk` and `summary` records are correlated by chunk
`id`. Every record type the recorder writes is listed below, so nothing on disk is undocumented
(issue #145): `header`, `chunk`, `summary`, `manual`, `card`, `card-edit`, `card-remove`,
`card-restore`, `card-reject`, `card-reject-undo`, `card-hold-edit`, `output-connect`,
`output-disconnect`, `chunk-remove`, `chunk-edit`, `interim-split`, `video-show`, `video-hide`, `mode-change` and `skipped`.
Only the ones that carry words someone said hold transcript text (`chunk`, `summary`, `manual`, `card`,
the edit and remove records, the held-card records, and `skipped`). `correction` and `speaker-break` have builders
in `session-recording.js` and the review page reads them, but nothing in the running app writes them
today.

```json
{ "t": "header", "at": "2026-08-07T12:00:00.000Z", "appCommit": "a1b2c3d4...", "promptHash": "4b55c527", "maxWords": 15, "provider": "openai", "intervalSeconds": 20, "displayCap": 24, "summaryStyle": "standard", "summaryPipeline": "single-call" }
```

`summaryStyle` is `standard` or `simple` and `promptHash` is the hash for that style, so a recording says
which prompt it was made under. The hash covers the rules text only, so `summaryPipeline` says what ran
around it: `single-call` for the standard style (always one request, the one earlier builds sent) and
`two-call-over-60` for the simple style (input over 60 words is read in two calls, and one call up to
60 words or after a failed first call). If the operator changes the style mid-session a second header is
written; readers that take only the first header see the style the session began with.

The header exists so a recording that outlives the prompt it was made under can be recognised as
stale by reading it, rather than by remembering which meeting used which build (issue #4, and the
staleness reasoning in ADR-0004 itself). It is metadata only: `promptHash` is a hash of the prompt
rules text, never the prompt, and no field carries transcript or key material. `appCommit` carries a
`-dirty` suffix when the tree had uncommitted changes, and is the literal string `unknown` when there
is no git to ask, so replay can tell "we do not know" from "it matched".

```json
{ "t": "chunk", "at": "2026-07-29T12:00:00.000Z", "id": "1710000000000", "mode": "speaker", "speaker": "Brother Ashcroft", "text": "..." }
```

```json
{
  "t": "summary",
  "at": "2026-07-29T12:00:01.000Z",
  "mode": "speaker",
  "consumedIds": ["1710000000000"],
  "hadPreviousBlock": false,
  "sent": "...",
  "returned": "...",
  "provider": "openai",
  "ok": true,
  "error": null,
  "latencyMs": 812,
  "wasShortened": false,
  "discardedByCap": 0,
  "discardedByCapClient": 0
}
```

`wasShortened` and `discardedByCap` are deliberately two fields rather than one. Shortening trims a
line's characters and the line still arrives; a discard means real speech never reached the reader.
Folding them together is what let three successive silent-loss defects (#49, #63, #65) each look like a
clean call. `discardedByCapClient` should always be 0: a non-zero value means the server and the client
disagree about how many lines may survive.

`hadPreviousBlock` means "this call carried prior context", and what supplies that changed with #66:
recordings written before it mean the old one-slot rolling window, and ones after it mean
`history` was non-empty. The field name is kept so old and new recordings still line up.

`chunk` also carries `inferred: true` on the second record the sentence-end timer writes when it adds a
period to the newest chunk, and a `speaker` field. The `sent` text of a `summary` record is what went to
the model; in the simple style, for input over 60 words, the app makes a first call that lists the facts to keep and a second
that compresses with that list, and the record describes the second.

`consumedIds` is how a summary record ties back to the exact chunk record(s) it drained. A write
failure (full disk, bad path, missing directory) degrades to `{ ok: false, error }` and never
throws into the live transcription/summarize path.

## Other records

```json
{ "t": "manual", "at": "...", "mode": "speaker", "speaker": null, "text": "a line the operator typed", "isHeader": false }
{ "t": "card", "at": "...", "cardId": "...", "mode": "speaker", "speaker": null, "source": "ai", "text": "the card the reader saw", "isHeader": false }
{ "t": "card-edit", "at": "...", "cardId": "...", "before": "old", "after": "new" }
{ "t": "card-remove", "at": "...", "cardId": "...", "text": "removed card", "via": "delete" }
{ "t": "card-restore", "at": "...", "cardIds": ["..."] }
{ "t": "interim-split", "at": "...", "words": 10, "reason": "filler" }
{ "t": "video-show", "at": "...", "label": "Sign talk" }
{ "t": "video-hide", "at": "..." }
{ "t": "mode-change", "at": "...", "mode": "song" }
{ "t": "skipped", "reason": "another-language", "at": "...", "mode": "speaker", "text": "はい。" }
```

- `manual`: a line the operator typed or pasted. It is shown at once and never summarized.
- `card`: a card that reached the wall, with the exact text the reader saw. `source` is `ai` or `manual`.
- `card-edit`, `card-remove`, `card-restore`: a card on the wall was edited, removed or put back (Undo, or Clear undone). `card-remove` has `via` `delete` (the card's own delete button), `undo` or `clear`. Replaying them in order rebuilds the wall (`replayCardWall`).
- `interim-split`: the end of a timer period cut a long interim result (browser recognizer only). `words` is how many words went into the head chunk and `reason` is `filler`, `sentence`, `clause`, `word` or `send-now` (the operator pressed Send now while text was held: the whole held text is the head). It carries no transcript text: the head's words are in the `chunk` record written at the same moment, and the final result that follows is trimmed to what was not sent.
- `video-show`, `video-hide`: a sign video went onto the TV window and came off. Only the label the operator gave the link is kept. The address is never written, since a link can carry a token in its query string.

- `mode-change`: the operator switched mode, including into and out of Music. `mode` is one of `speaker`, `information`, `song` or `prayer`. It carries no transcript text and no speaker name. Pressing the mode you are already on writes nothing. The review page draws the mode-change border on the first row after it, so a switch that left no chunk or summary behind still shows.
- `skipped`: written when English-only drops a non-Latin-script final before it enters the bucket, with `reason: "another-language"`. The rail shows `"Skipped speech in another language (N time/times so far)."` at the incidental level without raising Problem or reaching the TV. The note is not shown while stopped, while paused, or while a persistent condition (problem, dropped, behind, clipping, silence, quiet) is up; the count and record still happen, and Clear resets the count.

## Operator edit records (hold and review, waiting blocks)

More record types go into the same file when the operator acts on a card or a waiting block, or the TV window connects or disconnects. Each is written with the ordinary `at` timestamp.

```json
{ "t": "card-reject", "at": "...", "text": "a held AI card the operator rejected", "via": "reject" }
{ "t": "card-reject-undo", "at": "...", "text": "the card taken back" }
{ "t": "output-connect", "at": "..." }
{ "t": "output-disconnect", "at": "..." }
{ "t": "card-hold-edit", "at": "...", "before": "held text", "after": "edited text" }
{ "t": "chunk-remove", "at": "...", "id": "1710000000000", "text": "removed chunk", "via": "remove" }
{ "t": "chunk-edit", "at": "...", "id": "1710000000000", "before": "old", "after": "new" }
```

- `card-reject`: a held card thrown away before the reader saw it. `via` is `reject` (the Reject button or `X`), `clear` (Clear dropped it) or `discard-held` (the Discard held button). The normal `card` record is only written when a card is delivered, so a rejected card would otherwise leave no trace.
- `card-reject-undo`: the most recent reject was taken back within 6 seconds and the card is held again; it will get a `card` record when it is delivered.
- `output-connect`, `output-disconnect`: the TV window's connection state changed. A `card` record means the card reached the wall in state; these say whether a TV window was attached at the time.
- `card-hold-edit`: the card was edited while still held, so it has no card id yet. Written only when the text actually changed.
- `chunk-remove`: `id` is the chunk's own capture time, the same id its `chunk` record carries. `via` is `remove` for one chunk or `discard-all` for the Discard button.
- `chunk-edit`: same `id`. An edit to empty text is not recorded as an edit; it is refused (the Remove button is the way to delete).

## TV window snapshot and held-card state

The controller sends the TV window one message type, `snapshot`, over the `meeting-companion-wall` `BroadcastChannel` (the TV window sends back `hello` and `ack`, and a controller posts `bye` on `pagehide` so the TV can follow another controller at once). The TV window latches to the first `sessionId` it hears and ignores other sessions until the latched one is silent for 6 seconds. The fields are a whitelist built in `buildWallSnapshot`:

```ts
type WallSnapshot = {
  type: 'snapshot';
  sessionId: string;   // new on each controller load; rev restarts at 1 with it
  rev: number;         // increases by 1 per message; older rev in the same session is dropped
  sentAt: number;
  items: { id; mode; text; createdAt; source; speaker; isHeader }[];
  mode: 'speaker' | 'information' | 'song' | 'prayer';
  viewerSettings: { fontSize; displayMargin; fontFamily; fontWeight; showDisplayCountdown };
  countdown: { state: 'idle' | 'running' | 'overrun'; durationSeconds: number; startedAt: number | null };
  media: { type: 'video'; url: string; label: string } | null;   // a direct video file the TV page plays instead of the cards
};

// TV page -> controller, only while it follows that controller's session:
type WallMediaStatus = { type: 'media'; sessionId: string; status: 'playing' | 'error' };
```

Provider keys, transcript chunks, the undo buffer and status text are not in it. `media` is rebuilt field by
field by `sanitizeMedia` (`sign-video.js`): only a plain http or https address ending in `.mp4`, `.webm` or `.m3u8`, and a
label of at most 60 characters, get through, and the TV page checks it again before it builds a video
element. A link to any other page travels as `frame`, rebuilt by `sanitizeFrame`: https only, shown in a
sandboxed frame inside the TV page (no top navigation), so the TV window never leaves `/output.html` and
keeps full screen. Back to cards clears `frame`.

A direct video can fail to play and the controller needs to hear about it: the TV page reports `error`
when the player does, and the controller stops saying a video is showing, says it could not play, and
releases the Hold TV the video itself turned on (never one the operator set). The same happens if the
TV page stops answering while a direct video is up. The TV window is opened by name
(`window.open(url, 'meeting-companion-tv', 'popup')`) without `noopener`, because the name is how a
reloaded controller finds it again. The trade is that a page the operator saved as a link could reach
back to the controller through `window.opener`; the links are operator-saved, and that is accepted.

Held cards are not in `transcriptItems`. They live in the hold queue in `card-hold.js` as entries `{ items, paced, mode, speaker, historyTurn }`, first in first out, and only the first counts down. `runtime.holdState()` reports `{ cards, remainingMs, editing, held, holdMs, ... }`. `holdState()` also reports `editElapsedMs` and `rejected` (the text of the last reject while it can still be undone). Related state: `ctx.state.wallCountdown` (the countdown above), `ctx.state.tvConnected` and `tvEverConnected` (for the Ready check row) and `ctx.state.waitingEditAt` (the capture time of the waiting block being edited). Hold time is 0 whenever the board is off.

## API payload shapes

The server accepts and returns these JSON shapes:

| Route | Request | Response |
| --- | --- | --- |
| `POST /api/transcribe` | `{ audioBase64, mimeType, filename, language }` | `{ text }` |
| `POST /api/summarize` | `{ source, mode, recentTranscript, visibleLines, maxWords, level, language, summaryStyle, history }` | `{ line, reason?, wasShortened?, discardedByCap? }` |
| `GET /api/config` | none | `{ hasOpenAIKey, hasAnthropicKey, model, sources, providerKeys }` |
| `POST /api/provider/key` | `{ provider, apiKey }` | `{ ok: true, provider, providerKeys }` |
| `DELETE /api/provider/key` | `{ provider }` | `{ ok: true, provider, providerKeys }` |
| `POST /api/provider/test` | `{ provider, apiKey }` | `{ ok: true }` or `{ error }` |
| `POST /api/recording/append` | `{ sessionId, records }` | `{ ok: true, written }` or `{ ok: false, error }` |
| `POST /api/reading-pace` | `{ name, payload }` | `{ ok: true }` |
| `GET /api/reading-pace/list` | none | `{ profiles }` |
| `GET /api/reading-pace/:name` | none | the saved profile payload |

`/api/reading-pace` (write), `/api/provider/key` (save and delete) and `/api/recording/append` are
loopback-only: a request from another machine gets 403 with a plain message and changes nothing. A key
or a session file is the operator's own, and a machine on the venue's wifi has no reason to touch it.
`/api/reading-pace` in particular creates a NAMED file about an identifiable person. The display itself
(`/`, `/output.html`, `/api/config`, `/api/summarize`) stays reachable for a second screen when
`ALLOW_REMOTE_HOST=true`.

This table has drifted twice now (#48), both times the same way: a field was added to the summarize
payload and the doc was one field's worth of "too small to bother" behind. It reached five --
`previousBlock`, `maxWords`, `history`, `level`, `wasShortened` -- before anybody noticed. If it
drifts again, the answer is probably to stop restating the shape here and point at the route handler
instead, since a doc that repeats a shape is a second definition of it.

## Related specs

- [docs/04-api-conventions.md](04-api-conventions.md) - exact route behavior and error handling.
- [docs/07-ai-and-privacy.md](07-ai-and-privacy.md) - when text may be sent to a provider.

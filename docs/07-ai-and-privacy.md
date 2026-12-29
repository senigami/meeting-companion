# AI and Privacy

> **TL;DR:** AI is optional, modular, and source-driven. The app should not store audio or transcripts by default, and OpenAI should only see the minimum text or audio chunk needed for the current action.

## Overview

The app uses AI in two places: speech transcription and summary generation. Those are separate responsibilities and are routed through separate source adapters so they can evolve independently.

The browser source is preferred when it is available because it keeps transcription local to the laptop. OpenAI is available as a modular source for transcription, and OpenAI or Claude can provide summaries. The UI only shows source choices that are ready to use; adding a key in Settings registers the provider and makes it available in the selector.
When the helper saves a provider key in Settings, the key stays in the running local server process unless the server is using an environment variable. The UI should show masked key status only and never reveal the full secret in diagnostics.

Generic UI icons are not part of the AI pipeline. They can come from Lucide or the local SVG sprite, but they should not introduce extra runtime behavior or network dependency.

## Source rules

- Browser transcription is a first-class source option.
- OpenAI transcription is a first-class source option and is disabled when the key is missing.
- OpenAI summarization and Claude summarization are both first-class summary source options.
- Adding another source must happen by adding a module and registering it in the catalog and registry.
- Provider selection should stay tied to configuration: if a provider has no key, the UI should hide it from the active source list and offer it in the registration card instead of pretending it is ready.
- Provider key setup should happen in the dedicated service-registration card and then promote the provider into the available source list.
- Provider keys are never written to browser storage.

## Prompt rules

- Speaker mode must summarize the specific story, event, teaching, feeling, invitation, or example.
- Information mode must prioritize exact dates, times, places, hymn numbers, assignments, and announcements.
- Song mode must only describe hymn or song status.
- The summary style is a choice: Standard keeps every rule on this list; Simple sends meeting context and a word limit with the English-only (or translate) rule and a clause to keep names, numbers, dates, scripture references and assignments as said. Neither persists anything.
- Only the simple style reads input over 60 words in two calls; the standard style is always one request. In the simple style the first call only lists the facts to keep, and a fact line is used only if every word in it was in the input (a refusal, a preamble or text that looks like an instruction is dropped, since the list goes into the system message). A failed, slow (over 4 seconds) or empty first call falls back to one ordinary call, never to an empty card.
- Prayer mode must compress the prayer into a short prayer-shaped line, starting with a simple opening like "Heavenly Father" and ending with "Amen", without going line by line.
- The model must not emit vague filler like "He is talking about faith."
- Under auto-detect, brief filler or a short phrase is translated literally and briefly, never explained.
- When condensing multiple facts into one, the prompt favors keeping a scripture or verse reference and what it says over other detail, and tries to keep every named person and the stated reason for a change (such as "because" or "through") when there is room, dropping them if the budget cannot hold them.

## Privacy rules

- Do not save audio by default.
- Do not save transcript history by default, with one explicit, superseding exception below.
- Keep the UI usable in manual-only mode when OpenAI is unavailable.
- Limit provider calls to the current task context rather than sending a long history.
- Do not display full API keys in plain text by default.

## The TV window and the controller board

- Card text reaches the TV window only through `BroadcastChannel` between two pages of this app in the same browser. It is not sent to the server or to a provider, and the TV window makes no network calls. The snapshot carries a fixed list of fields (cards, mode, viewer settings, countdown); provider keys, waiting transcript chunks and status text are not in it.
- Only settings and the speaker list (names and modes) are persisted, listed below; never transcript or card text. Held cards and edited waiting text live in memory. The operator edit and connection records (`card-reject`, `card-reject-undo`, `card-hold-edit`, `chunk-remove`, `chunk-edit`, `output-connect`, `output-disconnect`) go into the existing session recording under the same rules as the other records, including the "Record session" switch, and are described in [docs/03-data-model.md](03-data-model.md).
- The board adds `localStorage` keys that hold settings, not text: `controllerBoard` (`on` or `off`, the operator's manual choice for the board; absent means follow the TV window), `holdSeconds` (a whole number from 0 to 10, the hold time used while the board is on), `boardColumns`, `boardSourceSplit`, `speedLocked` and `lockedRate` (layout and speed settings, see docs/03).
- `programList` keeps the speaker list across a refresh at the operator's request: each entry is a name and a mode, nothing else. It holds no transcript or card text, and the source text shown beside sent cards is never stored.
- Demo and Replay are rehearsal sources, so they are never restored from storage at boot: the app falls back to its normal default and says so once in the rail note ("Demo was not restored. Pick it again to rehearse.").
- Rejecting or editing a held card changes what the next summary request is told was already shown, so the prompt context matches the wall.

## Debugging/tuning session recording (ADR-0004)

An explicit, owner-authorized exception to "do not save transcript history by default": both sides of
the pipeline -- incoming transcription chunks and outgoing summarize calls -- are recorded, together,
to a local ndjson file, so a real meeting can be replayed against prompt changes and summary quality
measured instead of guessed at. See
[docs/decisions/0004-session-recording-for-tuning.md](decisions/0004-session-recording-for-tuning.md)
for the full decision.

- Recording is ON by default (a default-off instrument gets no data), with a visible, truthful
  indicator in Settings whenever it is active -- see `#recordingIndicator` in `public/index.html` and
  `updateRecordingIndicator`/`setRecordingEnabled` in `public/controller/runtime.js`.
- Each file opens with one `header` record (issue #4): app commit, a hash of the summary prompt, the
  word limit, the provider name, the interval and the summary style (`standard` or `simple`).
- New records for fast-speech splitting and sign video add no transcript text of their own:
  `interim-split` is a word count and a reason, `mode-change` is a timestamp and one of four mode names, and `video-show` and `video-hide` keep only the label
  the operator gave the link, never the address. Metadata only, and deliberately so, since this is
  the one place where "what was on disk" must stay enumerable: the prompt is hashed rather than
  stored, `provider` is only ever `openai`/`claude`/`demo`, and no field carries transcript text or
  any part of a key (INV-8, INV-12). Shape in
  [docs/03-data-model.md](03-data-model.md).
- Files live under `recordings/` (gitignored), one per app session, and by default never leave the
  machine: the write path is a localhost-only Express route (`/api/recording/append` in
  `server.js`) backed by `server/session-recorder.js`, which never throws and degrades to
  `{ ok: false }` on any failure.
- A recording failure must never interrupt transcription or summarization -- the client
  (`flushRecordingQueue` in `runtime.js`) treats any failed or rejected append as "recording stopped,"
  reflected honestly in the indicator, and nothing else.
- Two read routes serve recordings back: `GET /api/recording/list` (the recording picker) and
  `GET /api/recording/:id` (the raw ndjson for one session). Both feed the replay transcription
  source described below, and both serve transcript text with no auth of their own, so they refuse
  any request whose peer address is not this machine. The test is the *request's* origin, never the
  server's binding: running with `ALLOW_REMOTE_HOST=true` still serves a browser on this machine and
  still refuses one on the LAN. Gating on the binding instead was tried first and was wrong in both
  directions -- it broke replay locally while protecting nothing extra. The peer address is read from
  the raw socket rather than `req.ip`, so a forwarded-for header cannot claim to be local. ADR-0004
  authorized writing recordings to local disk; it never authorized reading them back over the
  network, so that stays closed until something explicitly decides otherwise. See the guard in
  `server.js` (`refuseUnlessLoopback`).
- The replay transcription source (`public/services/transcription/replay.js`, GitHub issue #3) is
  the full replay driver tracked in `docs/backlog.md` item 2: it re-drives the live pipeline from a
  recorded session at its original timing, using the two read routes above, so prompt and summary
  changes can be evaluated against a real meeting instead of a live one. It is not a live microphone,
  and the rail must never say "Listening" while it is active (see `activeTranscriptionStatusLevel` in
  `runtime.js`).
- `scripts/replay-recording.js` remains a separate, simpler tool: it reads a session file directly
  off disk and prints the correlated chunk/summary pairs for eyeballing, without going through the
  app or its pipeline at all.
- `scripts/list-recordings.js` (issue #8) prints one line per recording: duration, chunk and
  summarize-call counts, failures, shortenings, lines lost to a cap, and the commit that produced it,
  marking any recording whose commit is not the current checkout. ADR-0004's retention rule keeps a
  file until it has been used and then deletes it by hand, which needs a way to tell at a glance which
  files are still worth reading. Deleting stays `rm`. Both tools count through
  `scripts/lib/recording-summary.js` so a session cannot read as clean in the listing and lossy in the
  detail view.

## Related specs

- [docs/02-system-architecture.md](02-system-architecture.md) - where the source modules fit.
- [docs/04-api-conventions.md](04-api-conventions.md) - how provider calls are sent.

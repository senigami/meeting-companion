# API Conventions

> **TL;DR:** The API is small, JSON-only, and local-first. Errors are simple JSON objects, and provider access is gated by the presence of the relevant API key.

## Overview

The server exists to serve the static client and provide a narrow JSON surface for runtime config, transcription, and summarization. It does not expose a general-purpose API.

All request and response bodies are JSON except the static asset routes. The client is responsible for formatting and display; the server is responsible for calling OpenAI with the right prompt and returning compact results.

## Routes

| Route | Method | Purpose | Response shape |
| --- | --- | --- | --- |
| `/api/config` | `GET` | Report provider availability and source metadata. | `{ hasOpenAIKey, hasAnthropicKey, model, sources, providerKeys }` |
| `/api/provider/key` | `POST` | Save a provider key in the local server session. | `{ ok: true, provider, providerKeys }` |
| `/api/provider/key` | `DELETE` | Delete a provider key from the local server session. | `{ ok: true, provider, providerKeys }` |
| `/api/transcribe` | `POST` | Transcribe a short audio chunk with OpenAI. | `{ text }` or `{ error }` |
| `/api/summarize` | `POST` | Summarize recent transcript text into one useful line. | `{ line, reason? }` or `{ error }` |
| `/api/provider/test` | `POST` | Validate a candidate OpenAI or Claude key without exposing it back to the UI. | `{ ok: true }` or `{ error }` |
| `/api/reading-pace` | `POST` | Save a named reader profile on disk (loopback only). | `{ ok: true }` or `{ ok: false, error }` |
| `/api/reading-pace/list` | `GET` | List saved reader profiles (loopback only). | `{ profiles }` |
| `/api/reading-pace/:name` | `GET` | Read a saved reader profile by name (loopback only). | profile JSON or `{ error }` |
| `/api/reading-pace/:name` | `DELETE` | Delete a saved reader profile by name (loopback only). | `204` empty, `404` or `400` `{ error }` |

## Request rules

- Accept JSON only on `/api/transcribe` and `/api/summarize`.
- Treat missing audio on `/api/transcribe` as an empty transcription request and return `{ text: "" }`.
- Accept `mode` values `speaker`, `information`, `song`, and `prayer`.
- Accept `source` values `openai` and `claude` on `/api/summarize`.
- Accept optional `apiKey` overrides on `/api/transcribe`, `/api/summarize`, and `/api/provider/test` for ad hoc provider checks.
- Send only the recent transcript text and visible lines needed to make the summary decision.

## Error handling

- Return a JSON error object when the server cannot complete a provider call.
- Use a short message that is safe to show in the helper panel.
- Keep provider failures non-fatal to the rest of the UI so manual entry still works.

## Environment variables

| Name | Required | Purpose |
| --- | --- | --- |
| `OPENAI_API_KEY` | no | Enables OpenAI transcription and summarization. |
| `ANTHROPIC_API_KEY` | no | Enables Claude summarization. |
| `ANTHROPIC_MODEL` | no | Overrides the Claude model name. |
| `PORT` | no | Overrides the local HTTP port. Defaults to `3000`. |
| `HOST` | no | Overrides the listen host. Defaults to `127.0.0.1`. Non-loopback values require `ALLOW_REMOTE_HOST=true`. |
| `ALLOW_REMOTE_HOST` | no | Opts in to binding `HOST` outside loopback for deliberate LAN access. |

## Provider rules

- `/api/transcribe` must keep using `gpt-4o-transcribe` unless the provider wrapper is updated everywhere.
- `/api/summarize` must keep the prompt policy centralized in `public/services/summary-prompt.js`.
- `/api/summarize` returns `{ line: '', reason: EMPTY_REPLY_REASON, emptyReply: true }` (`'The AI sent back an empty reply. Still listening.'`) when either provider returns a `MALFORMED_RESPONSE` (for example a 200 with no usable content); the client drivers pass `reason` and `emptyReply` through, and the runtime flashes the reason in `#railNote` (never over a live clipping, quiet or silence note, and without "Still listening." when the mic is stopped or paused) and the status line without incrementing `summarizeFailureCount` or raising `Problem`. The TV shows nothing.
- `/api/summarize` accepts an optional `language` (`en` or `auto`); anything else is clamped to `en` server-side.
- `/api/summarize` accepts an optional `summaryStyle` (`standard` or `simple`); anything else is clamped to `standard`. With `simple`, input over 60 words makes two provider calls (a list of the facts to keep, then the compression with that list) and falls back to one call if the first fails or finds nothing.
- `/api/transcribe` accepts an optional `language`: `auto` leaves the OpenAI `language` parameter out, anything else sends `language: 'en'`.
- The standard style always makes one call, byte for byte the request main sent. In the simple style the first call has its own 4 second bound, its reply is kept only where every word was in the input, and the second call gets what is left of the 12 seconds the browser waits. Up to 60 words, or after a failed or empty first call, it is one ordinary call.
- Every response carries a content policy with `media-src 'self' https:`, so the TV page can play a direct video file, and `frame-src https:`, so it can show a website in a frame. Neither opens a script or connect path.
- `POST` and `DELETE /api/provider/key` and `POST /api/recording/append` return 403 for a request that does not come from this machine.
- `/api/provider/test` must stay lightweight and must not echo the key value back in logs or responses.
- The server must not save audio or transcripts by default.

## Related specs

- [docs/02-system-architecture.md](02-system-architecture.md) - how the routes fit the app.
- [docs/07-ai-and-privacy.md](07-ai-and-privacy.md) - privacy and provider use rules.

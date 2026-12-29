import { recordingLabel } from './sign-video.js';

// Client-side half of the debugging/tuning recorder (ADR-0004, backlog items 2-3;
// server/session-recorder.js is the other half, and does the actual disk writes). Pure,
// dependency-free functions only -- no fetch calls here. The network call and its
// never-throw-into-the-pipeline handling live in runtime.js, right next to summarizeCurrentText,
// where that discipline already exists for INV-11.

const SESSION_ID_UNSAFE = /[^A-Za-z0-9_-]/g;

// One id per app session (not per meeting "run"), derived from a capture-time timestamp so files
// sort chronologically on disk. Must stay inside server/session-recorder.js's SAFE_SESSION_ID
// allow-list -- non-alphanumeric ISO characters (`:`, `.`) are replaced with `-` here so the id is
// already safe before it ever reaches the network.
export function createRecordingSessionId(at = Date.now()) {
  return new Date(at).toISOString().replace(SESSION_ID_UNSAFE, '-');
}

// The "audio to text" side: one final transcription chunk, exactly as captured. `id` is the
// chunk's own capture timestamp (already unique per chunk -- see appendUniqueChunk/nowFn in
// runtime.js) so a summary record's consumedIds can point back at the exact chunks it drained,
// without inventing a second id scheme.
// `inferred` (default false) marks a record whose text was NOT what the speech engine reported --
// currently only the sentence-end-on-silence follow-up in runtime.js, which appends a period after
// SENTENCE_END_SILENCE_MS of no recognition events and re-queues a record sharing the same `id` so
// it can be tied back to the original, byte-verbatim spoken record. Never silently fabricate text
// into these recordings without this flag -- they are the evidence used to compare microphones and
// prompts, and an unmarked inferred character would poison that comparison.
// `speaker` (issue #40): the operator-typed name active when this chunk was captured, so a replay
// of the recording reproduces the same speaker labels the operator actually saw, not whatever name
// happens to be in the field when the recording is replayed back through the pipeline.
// One header record, written once and first per session file (issue #4 / ADR-0004). It exists so a
// file that outlives the prompt/build it was recorded under can be recognised as stale by READING
// it, rather than by remembering which meeting used which commit. Metadata only, never the prompt
// text itself, never any transcript, never any part of a key (INV-8/INV-12) -- a hash of the prompt
// is the whole point: it changes when the prompt changes without ever carrying its words.
export function buildHeaderRecord({
  at = Date.now(),
  appCommit = 'unknown',
  promptHash = 'unknown',
  maxWords = null,
  provider = '',
  intervalSeconds = null,
  displayCap = null,
  summaryStyle = 'standard'
} = {}) {
  return {
    t: 'header',
    at: new Date(at).toISOString(),
    appCommit: appCommit || 'unknown',
    promptHash: promptHash || 'unknown',
    maxWords: typeof maxWords === 'number' ? maxWords : null,
    provider: provider || '',
    intervalSeconds: typeof intervalSeconds === 'number' ? intervalSeconds : null,
    // Eighth key, added with the card records (#142). It is here rather than in a replay tool
    // because it is a property OF THIS RECORDING: the cap has already changed once, and a tool
    // hardcoding today's number would silently misreplay every file written under a different one.
    // Null on a recording made before this field existed, which a replay must read as "unknown",
    // never as "no cap".
    displayCap: typeof displayCap === 'number' ? displayCap : null,
    summaryStyle: summaryStyle === 'simple' ? 'simple' : 'standard',
    // What actually runs around the prompt: the simple style reads input over 60 words in two calls,
    // the standard style is one call. The prompt hash covers the rules text only.
    summaryPipeline: summaryStyle === 'simple' ? 'two-call-over-60' : 'single-call'
  };
}

export function buildChunkRecord({ at, mode, text, speaker = null, inferred = false }) {
  return {
    t: 'chunk',
    at: new Date(at).toISOString(),
    id: String(at),
    mode: mode || null,
    speaker: speaker || null,
    text: text || '',
    inferred: Boolean(inferred)
  };
}

// The "text to summary" side: what was actually sent to the provider and what came back, tied to
// the chunk ids it consumed. `wasShortened` must be passed through verbatim from
// server/summarization.js's own before/after shortenToLimit comparison -- it is the only direct
// measurement of whether the prompt-side length fix in 909fe1e is doing anything.
export function buildSummaryRecord({
  at,
  mode,
  consumedIds = [],
  hadPreviousBlock = false,
  sent = '',
  returned = '',
  provider = '',
  ok = false,
  error = null,
  latencyMs = null,
  wasShortened = false,
  verbatim = false,
  discardedByCap = 0,
  discardedByCapClient = 0
}) {
  return {
    t: 'summary',
    at: new Date(at).toISOString(),
    mode: mode || null,
    consumedIds: consumedIds.map(String),
    hadPreviousBlock: Boolean(hadPreviousBlock),
    sent,
    returned,
    provider,
    ok: Boolean(ok),
    error: error || null,
    latencyMs: typeof latencyMs === 'number' ? latencyMs : null,
    wasShortened: Boolean(wasShortened),
    verbatim: Boolean(verbatim),
    // Separate from wasShortened deliberately (#58). Shortening trims a line's characters and the line
    // still arrives; a discard means real speech never reached the reader. Three successive silent-loss
    // defects (#49, #63, #65) each looked like a clean call in this record because only the first of
    // those two failures was ever written down.
    discardedByCap: Number(discardedByCap) || 0,
    // Should always be 0. If it is not, the server and the client disagree about how many lines may
    // survive, which is the #63 shape and worth its own field rather than being summed away.
    discardedByCapClient: Number(discardedByCapClient) || 0
  };
}

// A correction is additive, never destructive: the summary record it targets stays in the file
// exactly as recorded, and this is the only durable trace that a human later decided it didn't
// belong in the report. `targetAt` is the corrected summary record's own `at` (already unique per
// summary, same idiom buildChunkRecord's `id` uses against a chunk) -- a row NUMBER would break the
// moment an earlier correction shifted the numbering, so this points at the record itself, not its
// position. `reason` is free text because "why" is exactly the fact this record exists to keep;
// recording the removal with no reason would just be a second, less honest way to delete a line.
export function buildCorrectionRecord({ at = Date.now(), targetAt, reason = '' }) {
  return {
    t: 'correction',
    at: new Date(at).toISOString(),
    targetAt: targetAt ? new Date(targetAt).toISOString() : null,
    reason: reason || ''
  };
}

// The recorded "mode" is one of four generic buckets (speaker/information/song/prayer), never who
// is actually talking -- speaker identity isn't captured on a summary record at all (only on a
// chunk, and only when the operator typed a name). Two different people can talk back-to-back
// inside one long "speaker" mode block with nothing in the data to mark the handoff, so a human who
// was actually in the room is the only source for where those breaks belong. Same targetAt idiom as
// buildCorrectionRecord, for the same reason: a row number shifts, a record's own timestamp doesn't.
export function buildSpeakerBreakRecord({ at = Date.now(), targetAt }) {
  return {
    t: 'speaker-break',
    at: new Date(at).toISOString(),
    targetAt: targetAt ? new Date(targetAt).toISOString() : null
  };
}

// The operator switched mode (#127). A switch to Music flushes the bucket and pauses capture, so it
// can leave no chunk or summary behind and the review page had nothing to draw a break from. The
// mode is one of the four generic buckets, so this carries no transcript text and no speaker name
// (ADR-0003).
export function buildModeChangeRecord({ at = Date.now(), mode }) {
  return {
    t: 'mode-change',
    at: new Date(at).toISOString(),
    mode: mode || null
  };
}

export function buildSkippedLanguageRecord({ at = Date.now(), mode = null, text = '' } = {}) {
  return {
    t: 'skipped',
    reason: 'another-language',
    at: new Date(at).toISOString(),
    mode: mode || null,
    text: text || ''
  };
}

// A line the operator typed rather than one the app heard: "Show now", a program header send, and
// the fixed "Music is playing." line all land here. Until #135 these left no trace in the recording
// at all -- not logged imperfectly, logged nowhere -- so a session review or a replay showed only
// what the AI produced and silently omitted everything a human put on the wall beside it. That is
// the one class of card guaranteed to be correct, and it was the one class missing from the record.
// `text` is stored exactly as addLine normalized it (newline-separated when one send produced
// several cards), because what is worth keeping is what the reader actually saw.
export function buildManualLineRecord({ at = Date.now(), mode, text, speaker = null, isHeader = false }) {
  return {
    t: 'manual',
    at: new Date(at).toISOString(),
    mode: mode || null,
    speaker: speaker || null,
    text: text || '',
    isHeader: Boolean(isHeader)
  };
}

// --- What the reader actually read (#142) -------------------------------------------------------
//
// Everything above records what the app was TOLD and what a provider SAID. None of it records what
// ended up in front of the reader after the operator corrected it, and correcting it is the whole
// reason a human sits at the machine. Two of the three ways a card changes left no trace at all: an
// in-place edit (#125) wrote straight to state, and a live delete removed it silently. So a
// recording could say what the AI produced and could not say what was actually read.
//
// Keyed on the transcript item's own id rather than a row position, for the same reason
// buildCorrectionRecord uses targetAt: a position shifts the moment anything above it changes.
//
// HOW TO REPLAY THIS STREAM, stated as an algorithm rather than a description, because this is the
// spec a replay tool gets built from and every approximate version of it reconstructs a wall the
// reader never saw. Cards scrolling off past the display cap are deliberately unrecorded -- the
// reader saw them, and they left by scrolling rather than by anyone judging them wrong -- so the
// replay has to simulate that trim rather than read it.
//
//   Walk the records in FILE order, holding an ordered list plus a lastKnown text map:
//     card          -> append; set lastKnown; drop from the FRONT while the list exceeds displayCap
//     card-edit     -> set lastKnown to `after`, and update the card in place if it is still held
//     card-remove   -> drop that id from the list, but NOT from lastKnown
//     card-restore  -> re-append the ids not already held, taking their text from lastKnown, re-trim
//   The list is the wall at every point along the way.
//
// FILE order, never sorted by `at`. Timestamps in this file are not monotonic: the
// sentence-end-on-silence follow-up chunk deliberately reuses its ORIGINAL capture time, so a card
// typed after it can carry an earlier `at` than a chunk written later. Sorting by `at` reorders an
// operator's card ahead of the speech it followed. Wade constructed that interleaving.
//
// lastKnown has to survive removal, and that is the whole reason it exists as a second map: a
// card-restore carries ids and no text, so a clear-then-undo can only recover what each card said by
// looking back at the card and card-edit records already seen. Delete from lastKnown on removal and
// every restored card comes back blank -- including a hand-corrected one, which is the single most
// valuable thing in the file. Wade found that by replaying a real clear-and-undo and reading the
// TEXT; the first two versions of this algorithm compared ids to ids and never looked.
//
// The trim MUST run inline, at each append. The obvious shortcut -- collect every survivor, then
// keep the last displayCap of them at the end -- is wrong, and wrong in the direction that matters:
// a card trimmed off the top is gone forever, but an end-slice lets a later deletion pull one back.
// Cap 3, cards c1..c5 land (c1 and c2 trim away), operator deletes the visible c4. The wall is
// [c3,c5]. The end-slice says [c2,c3,c5] and resurrects a card nobody was looking at. Warrick found
// this by running it, against the first version of this very comment, which claimed the end-slice
// was the rule. Seven interleavings of overflow with delete, undo, clear and restore are pinned in
// runtime-recording.test.js.
//
// The cap lives in the header record rather than in a tool, so a replay reads it from the file it
// is replaying instead of hardcoding a number that has already moved once.
//
// Diffing the card records against the summaries they came from is the correction trail, and that
// part IS exact regardless of trimming: an edit records both what the AI said and what a human
// changed it to.

// One card that actually landed. Written per CARD, where a manual record is written per SEND -- one
// multi-line paste is one manual record and several cards, so the two are not redundant.
export function buildCardRecord({ at = Date.now(), cardId, mode, text, speaker = null, source = '', isHeader = false }) {
  return {
    t: 'card',
    at: new Date(at).toISOString(),
    cardId: cardId || null,
    mode: mode || null,
    speaker: speaker || null,
    source: source || '',
    text: text || '',
    isHeader: Boolean(isHeader)
  };
}

// `before` is kept, not just `after`. The point of this record is the comparison: what the AI said
// against what a human had to change it to. Storing only the corrected text throws away the half
// that says the summarizer got something wrong.
export function buildCardEditRecord({ at = Date.now(), cardId, before = '', after = '' }) {
  return {
    t: 'card-edit',
    at: new Date(at).toISOString(),
    cardId: cardId || null,
    before,
    after
  };
}

// `via` distinguishes the three routes off the wall, because they mean different things: 'delete' is
// the operator judging one specific card wrong, 'undo' is taking back the most recent thing, 'clear'
// is resetting the wall between segments. A card scrolling off past the display cap is NOT any of
// these and is never recorded -- the reader saw it, and it left by scrolling rather than by anyone
// deciding it should not have been there.
export function buildCardRemoveRecord({ at = Date.now(), cardId, text = '', via = '' }) {
  return {
    t: 'card-remove',
    at: new Date(at).toISOString(),
    cardId: cardId || null,
    text,
    via: via || ''
  };
}

// Undo after a Clear puts everything back. Without this a replay shows cards gone that are on the
// screen in front of the reader, which is the one thing this whole group of records exists to
// prevent.
export function buildCardRestoreRecord({ at = Date.now(), cardIds = [] }) {
  return {
    t: 'card-restore',
    at: new Date(at).toISOString(),
    cardIds: (Array.isArray(cardIds) ? cardIds : []).map(String)
  };
}

// Hold-and-review: a held AI card the operator threw away before the reader saw it. The `card`
// record is only written at delivery, so without this a rejected card would leave no trace anywhere.
export function buildCardRejectRecord({ at = Date.now(), text = '', via = '' }) {
  return {
    t: 'card-reject',
    at: new Date(at).toISOString(),
    text,
    via: via || ''
  };
}

// The operator took the most recent reject back, so the card is held again.
export function buildCardRejectUndoRecord({ at = Date.now(), text = '' }) {
  return {
    t: 'card-reject-undo',
    at: new Date(at).toISOString(),
    text
  };
}

// Whether a TV window was attached decides what a `card` record means: on a screen, or only in state.
export function buildOutputConnectionRecord({ at = Date.now(), connected = false }) {
  return {
    t: connected ? 'output-connect' : 'output-disconnect',
    at: new Date(at).toISOString()
  };
}

// Same before/after shape as card-edit, but the card was still held, so no card id exists yet.
export function buildCardHoldEditRecord({ at = Date.now(), before = '', after = '' }) {
  return {
    t: 'card-hold-edit',
    at: new Date(at).toISOString(),
    before,
    after
  };
}

// Operator edits to the waiting bucket are a third way text leaves it (besides a successful summary
// and trimBucket overflow). `id` is the chunk's own capture time, the same id its `chunk` record
// carries, so a recording can still be reconciled with what was actually sent.
export function buildChunkRemoveRecord({ at = Date.now(), chunkAt, text = '', via = '' }) {
  return {
    t: 'chunk-remove',
    at: new Date(at).toISOString(),
    id: chunkAt === undefined ? null : String(chunkAt),
    text,
    via: via || ''
  };
}

export function buildChunkEditRecord({ at = Date.now(), chunkAt, before = '', after = '' }) {
  return {
    t: 'chunk-edit',
    at: new Date(at).toISOString(),
    id: chunkAt === undefined ? null : String(chunkAt),
    before,
    after
  };
}

// The replay itself, as code rather than as the prose above it.
//
// This lived in the test file for three review rounds and was wrong in three different ways, each
// time while the suite stayed green: the spec was a comment, the implementation was a test helper,
// and nothing tied them together, so a wrong comment cost nothing until someone built against it.
// Cato's call, and the right one -- a spec that can be wrong without failing is not a spec. It sits
// here beside the builders it consumes so the two move together.
//
// Pure and dependency-free like everything else in this file. `displayCap` comes from the recording's
// own header, never from a constant in the reader: the cap has already changed once, and a reader
// hardcoding today's value silently misreplays every file written under a different one.
export function replayCardWall(records = [], displayCap = null) {
  const order = [];
  const text = new Map();
  // Never deleted from, unlike `text`. A card-restore carries ids and no text, so the only way to
  // recover what a restored card SAID is the card and card-edit records already seen. Delete from
  // this on removal and a clear-then-undo returns every card blank, hand-corrected ones included.
  const lastKnown = new Map();
  // A null cap means the recording predates the field. Replay the history unclipped rather than
  // guessing a number: an unclipped wall is visibly too long, while a guessed cap is quietly wrong.
  const cap = typeof displayCap === 'number' && displayCap > 0 ? displayCap : Infinity;

  // Inline, at each append, never as an end-slice over the survivors. A card trimmed off the top is
  // gone for good; slicing at the end lets a later deletion backfill from cards nobody was looking at.
  const trim = () => { while (order.length > cap) text.delete(order.shift()); };
  const drop = (id) => {
    const i = order.indexOf(id);
    if (i >= 0) { order.splice(i, 1); text.delete(id); }
  };

  for (const record of Array.isArray(records) ? records : []) {
    if (!record) continue;
    if (record.t === 'card') {
      order.push(record.cardId);
      text.set(record.cardId, record.text);
      lastKnown.set(record.cardId, record.text);
      trim();
    } else if (record.t === 'card-edit') {
      lastKnown.set(record.cardId, record.after);
      if (text.has(record.cardId)) text.set(record.cardId, record.after);
    } else if (record.t === 'card-remove') {
      drop(record.cardId);
    } else if (record.t === 'card-restore') {
      for (const id of (Array.isArray(record.cardIds) ? record.cardIds : [])) {
        if (order.includes(id)) continue;
        order.push(id);
        text.set(id, lastKnown.get(id));
      }
      trim();
    }
  }

  return order.map((id) => ({ cardId: id, text: text.get(id) }));
}

// Written when the end of a timer period cut a long interim result. The words themselves are already
// in the chunk record written at the same moment, so this carries only how many and why.
const SPLIT_REASONS = ['filler', 'sentence', 'clause', 'word'];

export function buildInterimSplitRecord({ at = Date.now(), words = 0, reason = 'word' }) {
  return {
    t: 'interim-split',
    at: new Date(at).toISOString(),
    words: Number(words) || 0,
    reason: SPLIT_REASONS.includes(reason) ? reason : 'word'
  };
}

// Sign video on the TV window. The label is all that is kept: a link can carry a token or a person's
// id in its query string.
export function buildVideoShowRecord({ at = Date.now(), label = '' }) {
  return {
    t: 'video-show',
    at: new Date(at).toISOString(),
    label: recordingLabel(label)
  };
}

export function buildVideoHideRecord({ at = Date.now() }) {
  return {
    t: 'video-hide',
    at: new Date(at).toISOString()
  };
}

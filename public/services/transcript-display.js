import { normalizeText } from './text.js';

const DEFAULT_MAX_CHARS = 120;
// A 14-word line runs to roughly 90 characters, so this only ever catches a summarizer that
// ignored its own limit -- not the ordinary long-but-complete sentence that the 120-char default
// was splitting into two cards ("...clear the gutters" / "before winter.").
const AI_LINE_SAFETY_MAX_CHARS = 240;
// Exported since #81: the trim is no longer applied here, at append time. It happens in view.js
// AFTER the arrival scroll has finished, because taking a card off the top mid-scroll shrinks the
// viewport's own scrollHeight and the browser clamps scrollTop by the same amount, yanking the
// content the reader is following. Steve, watching a real meeting: "once there's a certain number
// of cards it's removing the old cards, and when the old card gets removed it jumps the scroll."
export const MAX_DISPLAY_ITEMS = 24;
// Minted at creation, never reused, and never reset -- not when the wall trims a card off the top,
// not when the operator clears the lines. Since #142 this is the join key a card-edit or card-remove
// record resolves against, so a reused id does not merely confuse the display: an edit aimed at the
// second card silently rewrites the first, and commitItems skips the second as already-landed, so a
// card the reader genuinely saw is never recorded. It used to advance in appendTranscriptItems, which
// left the counter parked for any batch created but not yet appended (the paced release queue is the
// one such caller) and handed the same ids to the next creation inside the same millisecond.
// Uniqueness rests on this counter alone now; createdAt stays in the string only so a recording reads
// by eye. Scope is the page session, which is also the scope of one recording file -- a reload mints
// a fresh recordingSessionId in start-app.js, so a counter restarting at 0 cannot collide inside one.
let nextTranscriptItemId = 0;

function splitByThought(text) {
  const chunks = String(text || '')
    .split(/(?:\r?\n)+/)
    .map((part) => normalizeText(part))
    .filter(Boolean);

  return chunks.length ? chunks : [];
}

// Titles and initials end in a period without ending a sentence. Splitting on the bare period put
// a card on the wall reading only "Bro." and moved the rest to the next one -- and "Bro.", "Sis."
// and "Pres." are everyday words in this room, not edge cases.
const ABBREVIATION_END = /(?:^|\s)(?:bro|sis|pres|dr|mr|mrs|ms|st|jr|sr|vs|no|approx|dept|vol|ch|fig|e\.g|i\.e|[a-z])\.$/i;

// A genuine new sentence starts with a capital letter or a digit. A fragment that starts with a
// lowercase letter is always a continuation of the sentence before it -- this is what actually
// caught the funeral-notice bug: "11:00 a." + "m." merge into "a.m." via ABBREVIATION_END above
// (the generic single-letter case), but that merge is a one-step lookback, so testing the *next*
// fragment against the now-merged "...a.m." tail fails (its last token is "m.", preceded by a
// period, not whitespace) and "in the chapel." was left stranded as its own lowercase-leading
// card, severing the location from the funeral it belonged to. Rather than widen ABBREVIATION_END
// to look through an arbitrary number of periods -- which would also swallow a genuinely new
// sentence any time an abbreviation happens to open it -- this checks the fragment being emitted,
// not the one already merged: no split-off fragment may start a card in lowercase, full stop.
function startsLowercase(text) {
  return /^[a-z]/.test(text.trimStart());
}

function splitBySentence(text) {
  const sentenceMatches = String(text || '').match(/[^.!?]+[.!?]+|[^.!?]+$/g);
  if (!sentenceMatches) return [];

  const merged = [];
  sentenceMatches.forEach((part) => {
    const previous = merged[merged.length - 1];
    const continuesAbbreviation = previous && ABBREVIATION_END.test(previous.trimEnd());
    const continuesLowercase = previous && startsLowercase(part);
    if (continuesAbbreviation || continuesLowercase) {
      merged[merged.length - 1] = `${previous}${part}`;
      return;
    }
    merged.push(part);
  });

  return merged.map((part) => normalizeText(part)).filter(Boolean);
}

function splitLongChunk(text, maxChars) {
  const clean = normalizeText(text);
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const words = clean.split(/\s+/);
  const chunks = [];
  let current = '';

  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= maxChars) {
      current = next;
      continue;
    }

    if (current) {
      chunks.push(current);
    }
    current = word;
  }

  if (current) {
    chunks.push(current);
  }

  return chunks.length ? chunks : [clean];
}

export function segmentTranscriptText(text, { maxChars = DEFAULT_MAX_CHARS } = {}) {
  const thoughtChunks = splitByThought(text);
  const sentenceChunks = thoughtChunks.length ? thoughtChunks.flatMap(splitBySentence) : [];
  const chunks = sentenceChunks.length ? sentenceChunks : thoughtChunks;
  if (!chunks.length) return [];

  return chunks.flatMap((chunk) => splitLongChunk(chunk, maxChars));
}

// One model response is one card (Steve's ruling, 2026-07-29): do NOT sentence-split AI text.
// splitBySentence used to run unconditionally regardless of the maxChars passed in here, which is
// how a two-fact summary ("...gutters. Do it before winter.") became two cards and orphaned a
// clause -- the AI_LINE_SAFETY_MAX_CHARS bound in createTranscriptItems was gating splitLongChunk
// only, never the sentence split. splitByThought (blank-line/newline breaks) still applies, since
// that is a structural break the model itself emitted, not a sentence boundary we are inventing.
// The sole remaining split is the runaway-length safety wrap below.
function segmentAiResponseText(text, { maxChars = AI_LINE_SAFETY_MAX_CHARS } = {}) {
  const thoughtChunks = splitByThought(text);
  if (!thoughtChunks.length) return [];

  return thoughtChunks.flatMap((chunk) => splitLongChunk(chunk, maxChars));
}

export function createTranscriptItems({
  text,
  mode,
  source = 'ai',
  createdAt = Date.now(),
  maxChars = DEFAULT_MAX_CHARS,
  // Display-only (issue #40): who was speaking when this card's text was captured. Never fed to
  // any summarization prompt -- see runtime.js's addLine callers for where this is captured at
  // creation time, not read from current state when a paced AI card is finally released.
  speaker = '',
  // Operator-authored program-header card (Program tab send button): renders as icon + mode label
  // + text only, no speaker/time -- see createTranscriptCard's isHeader branch in view.js.
  isHeader = false
} = {}) {
  // One model response is one card: an AI line is never sentence-split, only guarded against a
  // runaway length (see segmentAiResponseText above). Raw/manually-typed text still goes through
  // full sentence + width segmentation, because a pasted wall of text genuinely needs breaking up.
  const segments = source === 'ai'
    ? segmentAiResponseText(text, { maxChars: Math.max(maxChars, AI_LINE_SAFETY_MAX_CHARS) })
    : segmentTranscriptText(text, { maxChars });

  const cleanSpeaker = normalizeText(speaker);

  // Advanced here, before the map, so nothing inside it can hand back ids the counter never claimed.
  const firstId = nextTranscriptItemId;
  nextTranscriptItemId += segments.length;

  return segments.map((segment, index) => ({
    id: `transcript-${createdAt}-${firstId + index}`,
    mode,
    text: segment,
    createdAt,
    source,
    speaker: cleanSpeaker,
    ...(isHeader ? { isHeader: true } : {})
  }));
}

export function appendTranscriptItems(items, nextItems) {
  const existing = Array.isArray(items) ? [...items] : [];
  const additions = Array.isArray(nextItems) ? nextItems : [];

  for (const item of additions) {
    const last = existing[existing.length - 1];
    if (last && normalizeText(last.text).toLowerCase() === normalizeText(item.text).toLowerCase()) {
      continue;
    }
    existing.push(item);
  }

  // Deliberately NOT trimmed to MAX_DISPLAY_ITEMS here any more (#81). Trimming at append time was
  // the whole jump: the list is trimmed before anything renders, so the top card is already gone by
  // the time the new one starts sliding in. Worse, dropping the first item means the previously
  // rendered ids stop being a PREFIX of the new ones, which permanently knocks renderDisplay off its
  // append-only fast path onto the full-rebuild path -- so from card 25 onward every arrival tore
  // down and recreated all 24 cards and replayed all 24 entrance animations at once. That is exactly
  // the fault #13 was filed for, silently reintroduced the moment the wall fills up.
  return existing;
}

// The overflow, oldest first: what view.js removes once the arrival scroll has settled. Returns an
// empty array when the wall is not full, so the caller never needs its own length check.
export function transcriptOverflow(items, max = MAX_DISPLAY_ITEMS) {
  const list = Array.isArray(items) ? items : [];
  if (list.length <= max) return [];
  return list.slice(0, list.length - max);
}

export function isTranscriptNearBottom(viewport, threshold = 96) {
  if (!viewport) return true;
  const remaining = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
  return remaining <= threshold;
}

// Whole cards only: a card whose top edge has gone past the viewport's top is hidden. The newest card
// is never hidden: one taller than the viewport shows clipped, because a blank TV is worse than a
// card cut at the top. Takes the cards in order, oldest first; returns which to hide.
export function clippedCardFlags(cards, viewportTop) {
  return cards.map((card, index) => index < cards.length - 1 && card.getBoundingClientRect().top < viewportTop - 0.5);
}

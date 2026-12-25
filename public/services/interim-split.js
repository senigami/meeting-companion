// Fast speech with no pause can leave the recognizer holding a long interim result for a whole timer
// period with nothing final to send. This module picks where to cut that interim text and keeps the
// cut words, so the final result that arrives later is trimmed instead of sent twice. Pure: the
// runtime owns the timers and the bucket.

// A head shorter than this reads as a fragment, so it is never committed.
export const MIN_SPLIT_WORDS = 6;

const FILLER_WORDS = new Set(['um', 'umm', 'uh', 'uhh', 'er', 'err', 'ah', 'ahh']);
const SENTENCE_END = /[.!?…]["')\]]*$/;
const CLAUSE_END = /[,;:\u2014\u2013]["')\]]*$/;

function tokens(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean);
}

export function normalizeWord(word) {
  return String(word || '').toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, '');
}

// Returns the number of leading words to commit and why, or null when no cut keeps at least
// MIN_SPLIT_WORDS. A filler word ends the head (it is the speaker's pause); the last whole word
// leaves the final word behind because it may still be half heard.
export function chooseSplitPoint(text) {
  const words = tokens(text);
  const normalized = words.map(normalizeWord);
  const longEnough = (count) => count >= MIN_SPLIT_WORDS;

  for (let i = words.length - 1; i >= 0; i -= 1) {
    const isYouKnow = normalized[i] === 'know' && normalized[i - 1] === 'you';
    if ((FILLER_WORDS.has(normalized[i]) || isYouKnow) && longEnough(i + 1)) {
      return { count: i + 1, reason: 'filler' };
    }
  }
  for (let i = words.length - 1; i >= 0; i -= 1) {
    if (SENTENCE_END.test(words[i]) && longEnough(i + 1)) return { count: i + 1, reason: 'sentence' };
  }
  for (let i = words.length - 1; i >= 0; i -= 1) {
    if (CLAUSE_END.test(words[i]) && longEnough(i + 1)) return { count: i + 1, reason: 'clause' };
  }
  if (longEnough(words.length - 1)) return { count: words.length - 1, reason: 'word' };
  return null;
}

export function splitAtCount(text, count) {
  const words = tokens(text);
  return { head: words.slice(0, count).join(' '), tail: words.slice(count).join(' ') };
}

// Drops the words already committed from the front of newer text for the same utterance. Chrome
// sometimes rewrites earlier words between an interim and its final, so three ways are tried in
// order: the committed words match the start exactly, or the last few committed words are found no
// later than they sit in the committed text. Anything else is left whole (see the end of the function).
const ANCHOR_WORDS = 3;

export function stripConsumedPrefix(text, consumed) {
  const words = tokens(text);
  const prefix = (Array.isArray(consumed) ? consumed : []).map(normalizeWord).filter(Boolean);
  if (!prefix.length) return { text: words.join(' '), how: 'none', matched: true };

  const normalized = words.map(normalizeWord);
  const startsWithPrefix = prefix.length <= words.length && prefix.every((word, i) => normalized[i] === word);
  if (startsWithPrefix) return { text: words.slice(prefix.length).join(' '), how: 'exact', matched: true };

  // The anchor may sit no later than it does in the committed words. Found further in, the words
  // before it are either new speech Chrome put in front or a rewrite that grew the head ("gonna" to
  // "going to"); the two cannot be told apart, so the text is kept whole and a repeat is the error.
  const anchor = prefix.slice(-Math.min(ANCHOR_WORDS, prefix.length));
  const searchEnd = Math.min(normalized.length - anchor.length, prefix.length - anchor.length);
  for (let start = 0; start <= searchEnd; start += 1) {
    if (anchor.every((word, i) => normalized[start + i] === word)) {
      return { text: words.slice(start + anchor.length).join(' '), how: 'anchor', matched: true };
    }
  }

  // No match: a different utterance, or words Chrome rewrote inside the head (a count change such as
  // "gonna" to "going to", or "1 4 2" to "142"). Either way the text is left whole, because dropping
  // words by count could lose speech nobody can repeat; a repeat is the safe error.
  return { text: words.join(' '), how: 'mismatch', matched: false };
}

// Whether to cut now, wait a little, or leave the interim alone. All times are ms.
//   tickAt     when the timer period ended
//   changedAt  when the interim text last changed
//   startedAt  when the interim text began growing (null if there is none)
// A wait is never longer than settleMs after the tick: the text either stopped changing by then or
// it is cut as it stands.
export function decideInterimSplit({
  now,
  tickAt,
  changedAt,
  startedAt,
  intervalMs,
  settleMs,
  waitingFinals = false,
  interimWords = 0
}) {
  if (waitingFinals || startedAt === null || startedAt === undefined) return { action: 'none' };
  if (interimWords < MIN_SPLIT_WORDS) return { action: 'none' };
  if (now - startedAt < intervalMs) return { action: 'none' };
  const stableFor = now - changedAt;
  if (stableFor >= settleMs) return { action: 'commit' };
  const waitedFor = now - tickAt;
  if (waitedFor >= settleMs) return { action: 'commit' };
  return { action: 'wait', waitMs: Math.min(settleMs - stableFor, settleMs - waitedFor) };
}

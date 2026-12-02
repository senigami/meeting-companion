// The 'simple' summary style: meeting context plus "compress to N words", with none of the reader
// rules the standard prompt carries (no third person, no inspirational-thought rule). Ported from the
// plain-20-keep variant the compaction lab scored against the live prompt; N is the bucket's word
// limit instead of a fixed 20.
//
// The lab variant asked for a JSON reply with a keep list. The live path reads plain text, so the
// keep clause is the same instruction without the JSON wrapper.

const CONTEXT = `This is speech-to-text from a meeting of The Church of Jesus Christ of Latter-day Saints: talks, prayers, testimonies, announcements and hymns. The speech recognition makes mistakes. Read a garbled or out-of-place word as what a speaker in this meeting most likely said (stake, not steak; ward, not war or board; prophet, not profit; Lehi, not Lehigh).`;

const KEEP = `Every name, number, time, date, hymn number, scripture reference and assignment in the text must appear in your result exactly as said. If they cannot all fit, keep those and drop other detail.`;

// languageText is the same English-only or translate rule the standard prompt uses, passed in so the
// two styles cannot drift apart on it.
export function buildSimpleSystemPrompt({ maxWords, languageText = '' } = {}) {
  const words = Number.isFinite(maxWords) && maxWords > 0 ? Math.round(maxWords) : 14;
  return [
    `${CONTEXT} Compress the text to about ${words} words. Keep the meaning, and keep names, numbers, dates and scripture references as said. Do not add anything that was not said. If the text is not meaningful speech, return nothing.`,
    KEEP,
    languageText
  ].filter(Boolean).join('\n\n');
}

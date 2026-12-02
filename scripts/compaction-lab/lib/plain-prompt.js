// The deliberately small request the plain variants share: meeting context plus "compress", with none
// of the production reader rules. Only the history wording is borrowed from production.
import { buildMinimalSummarizeMessages } from '../../../public/services/summary-prompt-minimal.js';
import { replyTokenBudget } from '../../../server/summarization.js';
import { wordCount } from './metrics.js';

export const TWO_STEP_WORD_THRESHOLD = 30;
// Below this target the 140-character display cap still fits the card; at or above it the cap would
// cut a card the model was told it could write.
const CAP_FREE_FROM_WORDS = 20;

export function plainSystemPrompt(n) {
  return `This is speech-to-text from a meeting of The Church of Jesus Christ of Latter-day Saints: talks, prayers, testimonies, announcements and hymns. The speech recognition makes mistakes. Read a garbled or out-of-place word as what a speaker in this meeting most likely said (stake, not steak; ward, not war or board; prophet, not profit; Lehi, not Lehigh). Compress the text to about ${n} words. Keep the meaning, and keep names, numbers, dates and scripture references as said. Do not add anything that was not said. If the text is not meaningful speech, return nothing.`;
}

export const TWO_STEP_SUFFIX = 'Work in two steps and return only the final result: first condense to about 40 words keeping names, numbers and what any scripture says, then condense that to about 20 words.';

export const plainCapChars = (n) => (n >= CAP_FREE_FROM_WORDS ? Infinity : undefined);
export const plainMaxTokens = (n) => replyTokenBudget({ level: 'condense', maxWords: n });
export const inputWords = (c) => wordCount(c.input);

// The production history block, taken from production's own builder so the wording cannot drift: it is
// whatever the system message adds after the rules once history is present.
export function productionHistoryBlock(c) {
  const args = { recentTranscript: '', mode: c.mode, history: (c.priorTurns || []).slice(-4) };
  const rules = buildMinimalSummarizeMessages({ ...args, history: [] })[0].content;
  const withHistory = buildMinimalSummarizeMessages(args)[0].content;
  if (!withHistory.startsWith(rules)) throw new Error('plain-prompt: production system message no longer starts with its own rules; the history splice is stale.');
  return withHistory.slice(rules.length).trim();
}

export function plainMessages(c, n, { text = c.input, system = plainSystemPrompt(n), withHistory = false } = {}) {
  const history = withHistory ? productionHistoryBlock(c) : '';
  return [
    { role: 'system', content: history ? `${system}\n\n${history}` : system },
    { role: 'user', content: String(text).trim() }
  ];
}

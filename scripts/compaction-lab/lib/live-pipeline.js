// What the browser and server do for ONE bucket, rebuilt from the same production modules so the
// baseline cannot drift. Nothing here edits or wraps a production function.
import { buildMinimalSummarizeMessages, buildMinimalSummarizePrompt } from '../../../public/services/summary-prompt-minimal.js';
import { isSummaryLevel } from '../../../public/services/summary-level.js';
import { clampSpeechLanguage } from '../../../public/services/view-settings.js';
import { cleanModelLinesWithLoss, RUNAWAY_LINE_GUARD } from '../../../public/services/summary-prompt.js';
import { shortenToLimit } from '../../../public/services/text.js';
import { replyTokenBudget } from '../../../server/summarization.js';

// server/summarization.js boundWords ceiling (400 wpm x 30 s); not exported there.
const MAX_WORDS_CEILING = 200;
const DISPLAY_LINE_MAX_CHARS = 140;
const TWO_STAGE_WORD_THRESHOLD = 30;

function liveArgs(c) {
  return {
    recentTranscript: String(c.input).trim(),
    mode: c.mode,
    maxWords: Math.min(Math.round(c.maxWords), MAX_WORDS_CEILING),
    // Same guard as summarizeWithSource: information is always condense.
    level: c.mode === 'information' ? 'condense' : (isSummaryLevel(c.level) ? c.level : 'condense'),
    language: clampSpeechLanguage(c.language),
    history: (c.priorTurns || []).slice(-4)
  };
}

export const liveMaxWords = (c) => liveArgs(c).maxWords;

const wordCount = (text) => text.trim().split(/\s+/).filter(Boolean).length;

export function liveMessages(c, { restoreTwoStage = false } = {}) {
  const args = liveArgs(c);
  const messages = buildMinimalSummarizeMessages(args);
  if (!restoreTwoStage || wordCount(args.recentTranscript) <= TWO_STAGE_WORD_THRESHOLD) return messages;

  // Production builds its rules from an empty transcript, so the long-input clause never appears.
  // Build the rules once with the real text (clause on), cut the text off again, and swap that in
  // for the clause-less rules at the head of the system message.
  const withoutText = buildMinimalSummarizePrompt({ ...args, recentTranscript: '' }).replace(/\n*Text:\n*$/, '').trim();
  const full = buildMinimalSummarizePrompt(args);
  const withClause = full.slice(0, full.lastIndexOf('\n\nText:\n')).trim();
  const [system, ...rest] = messages;
  if (!system.content.startsWith(withoutText)) {
    throw new Error('liveMessages: production system message no longer starts with its own rules; the two-stage splice is stale.');
  }
  return [{ ...system, content: withClause + system.content.slice(withoutText.length) }, ...rest];
}

export function liveMaxTokens(c) {
  const { level, maxWords } = liveArgs(c);
  return replyTokenBudget({ level, maxWords });
}

// server/summarization.js finishLines is not exported; this repeats its three steps over the same
// public helpers.
// maxChars is a parameter so a variant can drop the display cap (Infinity) without a second copy.
export function postProcessLikeServer(rawText, visibleLines = [], { maxChars = DISPLAY_LINE_MAX_CHARS } = {}) {
  const { accepted, discardedByCap, unanswered } = cleanModelLinesWithLoss(rawText, visibleLines, { maxLines: RUNAWAY_LINE_GUARD });
  const joined = accepted.join(' ');
  const line = shortenToLimit(joined, maxChars);
  return { line, wasShortened: line !== joined, discardedByCap, unanswered };
}

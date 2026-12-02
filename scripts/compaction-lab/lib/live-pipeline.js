// What the browser and server do for ONE bucket, rebuilt from the same production modules so the
// baseline cannot drift. Nothing here edits or wraps a production function.
import { buildMinimalSummarizeMessages } from '../../../public/services/summary-prompt-minimal.js';
import { isSummaryLevel } from '../../../public/services/summary-level.js';
import { clampSpeechLanguage } from '../../../public/services/view-settings.js';
import { cleanModelLinesWithLoss, RUNAWAY_LINE_GUARD } from '../../../public/services/summary-prompt.js';
import { shortenToLimit } from '../../../public/services/text.js';
import { replyTokenBudget } from '../../../server/summarization.js';

// server/summarization.js boundWords ceiling (400 wpm x 30 s); not exported there.
const MAX_WORDS_CEILING = 200;
const DISPLAY_LINE_MAX_CHARS = 140;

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

// The long-input clause is part of production now, so the A/B runs the other way: dropTwoStage
// removes it to show what production sent before it was reachable.
const TWO_STAGE_CLAUSE = /\n\nWork in two internal steps[\s\S]*?Return only that final result\./;

export function liveMessages(c, { dropTwoStage = false } = {}) {
  const messages = buildMinimalSummarizeMessages(liveArgs(c));
  if (!dropTwoStage) return messages;
  const [system, ...rest] = messages;
  return [{ ...system, content: system.content.replace(TWO_STAGE_CLAUSE, '') }, ...rest];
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

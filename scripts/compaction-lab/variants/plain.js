import { postProcessLikeServer, liveMaxWords } from '../lib/live-pipeline.js';
import { runCall } from '../lib/variant-util.js';
import { structuredCall, structuredResult } from '../lib/structured.js';
import {
  TWO_STEP_SUFFIX, TWO_STEP_WORD_THRESHOLD, inputWords, plainCapChars, plainMaxTokens, plainMessages, plainSystemPrompt
} from '../lib/plain-prompt.js';

const capNote = (maxChars) => (maxChars === Infinity ? 'none' : 140);

// One plain call and the server-like cleanup, with the 140-character cap dropped from 20 words up.
async function plainRun(c, env, n, messageOptions = {}) {
  const maxChars = plainCapChars(n);
  const call = await runCall(env, 'summarize', plainMessages(c, n, messageOptions), plainMaxTokens(n));
  if (call.error) return { card: '', skipped: false, calls: [call] };
  const post = postProcessLikeServer(call.rawText, c.priorCards, { maxChars });
  return { card: post.line, skipped: false, calls: [call], notes: { targetWords: n, shortenCap: capNote(maxChars), unanswered: post.unanswered, wasShortened: post.wasShortened } };
}

const plain20 = {
  id: 'plain-20',
  label: 'Plain meeting-context prompt, about 20 words, no history',
  run: (c, env) => plainRun(c, env, 20)
};

const plainTarget = {
  id: 'plain-target',
  label: 'Plain meeting-context prompt at the case\'s maxWords, no history',
  run: (c, env) => plainRun(c, env, liveMaxWords(c))
};

const plain20TwoStep = {
  id: 'plain-20-2step',
  label: 'plain-20, with a condense-then-condense instruction inside one call for inputs over 30 words',
  run: (c, env) => {
    const long = inputWords(c) > TWO_STEP_WORD_THRESHOLD;
    const system = long ? `${plainSystemPrompt(20)} ${TWO_STEP_SUFFIX}` : plainSystemPrompt(20);
    return plainRun(c, env, 20, { system });
  }
};

const plain20TwoCall = {
  id: 'plain-20-2call',
  label: 'plain-20 as two real calls for inputs over 30 words: to a middle length, then to 20',
  run: async (c, env) => {
    const words = inputWords(c);
    if (words <= TWO_STEP_WORD_THRESHOLD) return plainRun(c, env, 20);

    const n1 = Math.min(60, Math.max(40, Math.round(words / 2)));
    const first = await runCall(env, 'pass-1', plainMessages(c, n1), plainMaxTokens(n1));
    if (first.error) return { card: '', skipped: false, calls: [first] };
    const intermediate = first.rawText.trim();
    // An empty pass 1 is the prompt's own "return nothing", so there is nothing to compress. The
    // estimated flag keeps a dry run, whose replies are always empty, counting the second call.
    if (!intermediate && !first.estimated) return { card: '', skipped: false, calls: [first], notes: { targetWords: 20, firstPassWords: n1, intermediate } };

    const second = await runCall(env, 'pass-2', plainMessages(c, 20, { text: intermediate }), plainMaxTokens(20));
    const calls = [first, second];
    if (second.error) return { card: '', skipped: false, calls };
    const maxChars = plainCapChars(20);
    const post = postProcessLikeServer(second.rawText, c.priorCards, { maxChars });
    return { card: post.line, skipped: false, calls, notes: { targetWords: 20, firstPassWords: n1, intermediate, shortenCap: capNote(maxChars), unanswered: post.unanswered, wasShortened: post.wasShortened } };
  }
};

const plain20Context = {
  id: 'plain-20-context',
  label: 'plain-20 plus the prior turns in production\'s for-context-only wording',
  run: (c, env) => plainRun(c, env, 20, { withHistory: true })
};

const plain20Keep = {
  id: 'plain-20-keep',
  label: 'plain-20 prompt with the keep-structured JSON output contract',
  run: async (c, env) => {
    const maxChars = plainCapChars(20);
    const structured = await structuredCall(c, env, { baseMessages: plainMessages(c, 20), maxTokens: plainMaxTokens(20) });
    return structuredResult(c, structured, { targetWords: 20, shortenCap: capNote(maxChars) }, [], { maxChars });
  }
};

export default [plain20, plainTarget, plain20TwoStep, plain20TwoCall, plain20Context, plain20Keep];

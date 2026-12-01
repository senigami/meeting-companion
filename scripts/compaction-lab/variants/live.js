import { liveMessages, liveMaxTokens, postProcessLikeServer } from '../lib/live-pipeline.js';
import { runCall } from '../lib/variant-util.js';

export async function runPlain(c, env, messages) {
  const call = await runCall(env, 'summarize', messages, liveMaxTokens(c));
  if (call.error) return { card: '', skipped: false, calls: [call] };
  const post = postProcessLikeServer(call.rawText, c.priorCards);
  return { card: post.line, skipped: false, calls: [call], notes: { unanswered: post.unanswered, wasShortened: post.wasShortened } };
}

export default {
  id: 'live',
  label: 'Production call, unchanged',
  run: (c, env) => runPlain(c, env, liveMessages(c))
};

import { compressionRatio, homophoneCarried, homophoneRepaired, mustKeepRetention, ungroundedContentWords, ungroundedEntities, wordCount } from './metrics.js';
import { estimateCostUsd } from './provider.js';

const sum = (calls, pick) => {
  const values = calls.map(pick).filter((v) => v != null);
  return values.length ? values.reduce((a, b) => a + b, 0) : null;
};

export function buildRow(c, variantId, { provider, model }, rep, result) {
  const calls = result.calls || [];
  const card = result.card || '';
  const failed = calls.some((call) => call.error);
  const inputTokens = sum(calls, (call) => call.usage?.inputTokens);
  const outputTokens = sum(calls, (call) => call.usage?.outputTokens);
  return {
    caseId: c.id,
    variantId,
    provider,
    model,
    rep,
    card,
    skipped: Boolean(result.skipped),
    skipReason: result.skipReason,
    failed,
    calls,
    notes: result.notes,
    metrics: {
      words: wordCount(card),
      inputWords: wordCount(c.input),
      ratio: compressionRatio(c.input, card),
      mustKeep: (({ total, kept, rate, missing }) => ({ total, kept, rate, missing }))(mustKeepRetention(c.input, card, { extra: c.glossary })),
      ungroundedWordsRate: ungroundedContentWords(c.input, card).rate,
      ungroundedEntities: ungroundedEntities(c.input, card).entities,
      homophoneCarried: homophoneCarried(c.input, card),
      homophoneRepaired: homophoneRepaired(c.input, card),
      latencyMsTotal: calls.reduce((s, call) => s + (call.latencyMs || 0), 0),
      inputTokens,
      outputTokens,
      costUsd: estimateCostUsd(model, inputTokens, outputTokens)
    }
  };
}

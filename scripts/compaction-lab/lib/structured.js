// Shared by the structured variants. They keep the production system message (reader rules, LDS
// context, mode block, history) and only append a different output contract, so a difference in
// results comes from the contract and not from reworded rules.
import { liveMessages, liveMaxTokens, postProcessLikeServer } from './live-pipeline.js';
import { normalizeNumberWords } from './mustkeep.js';
import { runCall } from './variant-util.js';

export const CONTRACT = (withTopic) => `Output format. This replaces any earlier instruction about returning plain text. Return ONLY one JSON object, no code fence and no other text:
{"keep": [...], "card": "...", "skip": false, "skip_reason": null, "confidence": 0.0${withTopic ? ', "topic": "..."' : ''}}
- keep: the exact words from the Text that must survive on the card (numbers, times, hymn numbers, scripture references, dates, names of people, assignments). Copy each one exactly as written in the Text. Empty array if there are none.
- card: the summary card, following all the rules above. It must contain every keep item.
- skip: true only when the rules above say to return an empty response (not English, or not real speech). Then card is "" and skip_reason says why.
- confidence: a number from 0 to 1 for how well the card captures the Text.${withTopic ? '\n- topic: the subject of this talk so far in at most 12 words, updated from the Text and the current topic. Only for your own bookkeeping; never put it on the card.' : ''}`;

export function parseStructured(rawText) {
  const text = String(rawText ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const norm = (text) => normalizeNumberWords(String(text)).toLowerCase().replace(/\s+/g, ' ');

export function verifyKeep(keep, input, card) {
  const items = Array.isArray(keep) ? keep.filter((k) => typeof k === 'string' && k.trim()) : [];
  const inInput = norm(input);
  const inCard = norm(card);
  return {
    keep: items,
    notInInput: items.filter((k) => !inInput.includes(norm(k))),
    notInCard: items.filter((k) => !inCard.includes(norm(k)))
  };
}

// One structured call. `context` is extra system text (operator topic, model topic).
// `baseMessages` swaps in a different system/user pair for variants that do not start from the
// production prompt; `maxTokens` then replaces the live budget.
export async function structuredCall(c, env, { role = 'structured', context = '', withTopic = false, baseMessages = null, maxTokens = null } = {}) {
  const [system, ...rest] = baseMessages || liveMessages(c);
  const messages = [{ ...system, content: `${system.content}${context ? `\n\n${context}` : ''}\n\n${CONTRACT(withTopic)}` }, ...rest];
  // The JSON wrapper and keep list ride on top of the card, so the live reply budget is topped up.
  const call = await runCall(env, role, messages, (maxTokens ?? liveMaxTokens(c)) + 160);
  const parsed = call.error ? null : parseStructured(call.rawText);
  return { call, parsed };
}

export function structuredResult(c, { call, parsed }, extraNotes = {}, extraCalls = [], { maxChars } = {}) {
  const calls = [...extraCalls, call];
  if (call.error) return { card: '', skipped: false, calls, notes: { ...extraNotes, parseFailed: false } };

  // A reply that is not the JSON we asked for is still the model's answer: it becomes the card and the
  // failure is recorded, never dropped.
  if (!parsed || typeof parsed.card !== 'string') {
    const fallback = postProcessLikeServer(call.rawText, c.priorCards, { maxChars });
    return { card: fallback.line, skipped: false, calls, notes: { ...extraNotes, parseFailed: true } };
  }

  const skipped = parsed.skip === true;
  const card = skipped ? '' : postProcessLikeServer(parsed.card, c.priorCards, { maxChars }).line;
  const check = verifyKeep(parsed.keep, c.input, parsed.card);
  const confidence = Number(parsed.confidence);
  return {
    card,
    skipped,
    skipReason: skipped ? (parsed.skip_reason ?? undefined) : undefined,
    calls,
    notes: {
      ...extraNotes,
      parseFailed: false,
      keep: check.keep,
      keepNotInInput: check.notInInput,
      keepNotInCard: check.notInCard,
      confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : null
    }
  };
}

// One provider call with usage and latency captured. Goes through the production callProvider; the
// fetch handed to it is wrapped only to read the usage block off a cloned response, because the
// adapters drop it.
import { callProvider, ProviderError } from '../../../packages/ai-provider/index.js';

// USD per million tokens. UNVERIFIED: written from memory of the vendors' list prices, not read from
// a pricing page this session. Treat cost figures as rough; an unknown model reports cost null.
export const PRICES_PER_MTOK = {
  'gpt-4o-mini': { in: 0.15, out: 0.6 },
  'gpt-4.1-mini': { in: 0.4, out: 1.6 },
  'gpt-4.1-nano': { in: 0.1, out: 0.4 },
  'claude-haiku-4-5-20251001': { in: 1, out: 5 }
};

export const KEY_ENV = { openai: 'OPENAI_API_KEY', claude: 'ANTHROPIC_API_KEY' };

export function parseModelSpec(spec) {
  const [rawProvider, ...rest] = String(spec).trim().split(':');
  const provider = rawProvider === 'anthropic' ? 'claude' : rawProvider;
  const model = rest.join(':');
  if (!['openai', 'claude'].includes(provider) || !model) {
    throw new Error(`Bad model spec "${spec}". Use provider:model, e.g. openai:gpt-4o-mini or claude:claude-haiku-4-5-20251001.`);
  }
  return { provider, model };
}

export function estimateCostUsd(model, inputTokens, outputTokens) {
  const price = PRICES_PER_MTOK[model];
  if (!price || inputTokens == null || outputTokens == null) return null;
  return (inputTokens * price.in + outputTokens * price.out) / 1e6;
}

export function redactSecrets(text, ...keys) {
  let out = String(text ?? '').replace(/sk-[A-Za-z0-9_-]{8,}/g, '[redacted]');
  for (const key of keys) if (key && String(key).length >= 8) out = out.split(key).join('[redacted]');
  return out;
}

export const estimateTokens = (text) => Math.ceil(String(text).length / 4);

function usageFrom(provider, body) {
  const usage = body?.usage;
  if (!usage) return { inputTokens: null, outputTokens: null };
  return provider === 'claude'
    ? { inputTokens: usage.input_tokens ?? null, outputTokens: usage.output_tokens ?? null }
    : { inputTokens: usage.prompt_tokens ?? null, outputTokens: usage.completion_tokens ?? null };
}

export async function callModel({ provider, model, apiKey, messages, maxTokens, timeoutMs = 30000, fetchImpl = fetch }) {
  const started = performance.now();
  const noUsage = { inputTokens: null, outputTokens: null };
  if (!apiKey) {
    return {
      text: '',
      usage: noUsage,
      latencyMs: 0,
      error: { type: 'auth', message: `No API key for ${provider} (${KEY_ENV[provider] || 'unknown env var'} is not set); cell not attempted.` }
    };
  }

  let usage = noUsage;
  const capturingFetch = async (url, init) => {
    const response = await fetchImpl(url, init);
    try {
      usage = usageFrom(provider, await response.clone().json());
    } catch {
      // A non-JSON body is the adapter's problem to report; usage stays null.
    }
    return response;
  };

  try {
    const { text } = await callProvider({ provider, apiKey, messages, maxTokens, model, timeoutMs, fetchImpl: capturingFetch });
    return { text, usage, latencyMs: Math.round(performance.now() - started), error: null };
  } catch (error) {
    const type = error instanceof ProviderError ? error.type : 'unknown';
    return {
      text: '',
      usage,
      latencyMs: Math.round(performance.now() - started),
      error: { type, message: redactSecrets(error?.message, apiKey) }
    };
  }
}

// Same shape as callModel, no network: every reply is empty and input tokens are a chars/4 estimate.
export function makeDryRunCaller() {
  const payloads = [];
  const caller = async ({ provider, model, messages, maxTokens }) => {
    payloads.push({ provider, model, messages, maxTokens });
    const inputTokens = messages.reduce((sum, m) => sum + estimateTokens(m.content), 0);
    return { text: '', usage: { inputTokens, outputTokens: 0 }, latencyMs: 0, error: null, estimated: true };
  };
  caller.payloads = payloads;
  return caller;
}

export async function runCall(env, role, messages, maxTokens) {
  const result = await env.callModel({ ...env.model, apiKey: env.apiKey, messages, maxTokens });
  return { role, messages, rawText: result.text, usage: result.usage, latencyMs: result.latencyMs, error: result.error, estimated: result.estimated };
}

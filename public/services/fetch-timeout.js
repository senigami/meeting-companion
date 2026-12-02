// How long the browser waits for any one call to this server. The two-call summarize path shares it.
export const DEFAULT_FETCH_TIMEOUT_MS = 12000;

export async function fetchWithTimeout(fetchImpl, url, options = {}, {
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout
} = {}) {
  const controller = new AbortController();
  const externalSignal = options.signal;
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', () => controller.abort(), { once: true });
    }
  }

  let timedOut = false;
  const timer = setTimeoutFn(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (timedOut) throw new Error('Request timed out');
    throw error;
  } finally {
    clearTimeoutFn(timer);
  }
}

import { AppError } from './errors.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * JSON fetch with timeout and bounded retries.
 * Retries only on network/timeout errors and the statuses in retryOn.
 * Error messages never include request headers/URLs (keys live in headers).
 */
export async function fetchJson(url, opts = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    timeoutMs = 8000,
    retries = 1,
    retryOn = [429, 500, 502, 503, 504],
    backoffMs = 300,
    fetchImpl = globalThis.fetch,
    errorCode = 'upstream_error',
  } = opts;

  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchImpl(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      let json = null;
      const text = await res.text();
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      if (res.ok) return { status: res.status, json };
      const msg = (json && (json.error?.message || json.message)) || `HTTP ${res.status}`;
      lastErr = new AppError(errorCode, String(msg).slice(0, 200), { status: 502, details: { upstreamStatus: res.status } });
      if (!retryOn.includes(res.status) || attempt === retries) throw lastErr;
    } catch (e) {
      if (e instanceof AppError) {
        if (attempt === retries || !retryOn.includes(e.details?.upstreamStatus)) throw e;
        lastErr = e;
      } else {
        const timedOut = e?.name === 'TimeoutError' || e?.name === 'AbortError';
        lastErr = new AppError(timedOut ? 'upstream_timeout' : errorCode, timedOut ? 'request timed out' : 'network error', { status: 504 });
        if (attempt === retries) throw lastErr;
      }
    }
    await sleep(backoffMs * (attempt + 1));
  }
  throw lastErr;
}

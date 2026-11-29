'use strict';

const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_RETRY_DELAY_MS = 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fetches JSON with a timeout and one retry after a network error, a timeout,
 * or a 5xx / 429 response. Other HTTP errors are not retried.
 * @param {string} url
 * @param {object} [options]
 * @param {typeof fetch} [options.fetch]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.retryDelayMs]
 * @param {RequestInit} [options.init]
 * @returns {Promise<any>}
 */
async function fetchJson(url, options = {}) {
  const doFetch = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;

  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await sleep(retryDelayMs);
    try {
      const response = await doFetch(url, { ...options.init, signal: AbortSignal.timeout(timeoutMs) });
      if (response.ok) return await response.json();
      const error = new Error(`${url} answered with HTTP ${response.status}`);
      if (response.status < 500 && response.status !== 429) throw Object.assign(error, { noRetry: true });
      lastError = error;
    } catch (error) {
      if (error.noRetry) throw error;
      const timedOut = error.name === 'TimeoutError' || error.name === 'AbortError';
      lastError = timedOut ? new Error(`${url} did not answer within ${timeoutMs / 1000} seconds`) : error;
    }
  }
  throw new Error(`Request failed: ${lastError.message}`);
}

module.exports = { fetchJson };

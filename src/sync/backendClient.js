// Talks to the backend's /laligasim section (see the backend repo: Routes/laligasimRoute.js).
// Uses Node's built-in fetch, so there is nothing to install. Every call has a time limit.
class SyncError extends Error {
  constructor(message, { status = null, body = null, network = false } = {}) {
    super(message);
    this.name = 'SyncError';
    this.status = status;
    this.body = body;
    this.network = network;
  }
}

function createBackendClient({ url, key, deviceId, fetchImpl = globalThis.fetch, timeoutMs = 30000 }) {
  if (!url) throw new SyncError('No backend address is set. Run: npm run setup');
  async function call(method, route, body) {
    let response;
    try {
      response = await fetchImpl(`${url}/laligasim${route}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(key ? { 'x-sync-key': key } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const reason = error.name === 'TimeoutError' ? 'no answer in time' : (error.cause?.code || error.message);
      throw new SyncError(`Cannot reach the backend (${reason}).`, { network: true });
    }
    let json = null;
    try { json = await response.json(); } catch (error) { /* an empty or non-JSON answer */ }
    if (!response.ok) throw new SyncError(json?.message || `The backend answered ${response.status}.`, { status: response.status, body: json });
    return json;
  }
  return {
    // A sleeping free-tier server can need up to a minute to wake: ask until it answers.
    async wake({ waitMs = 60000, intervalMs = 5000, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), log = () => {} } = {}) {
      const until = Date.now() + waitMs;
      for (let attempt = 1; ; attempt += 1) {
        try { await call('GET', '/wake'); return true; } catch (error) {
          if (!error.network && error.status !== 502 && error.status !== 503 && error.status !== 504) return true;   // it answered: it is awake
          if (Date.now() >= until) throw error;
          log(`  Backend not answering yet (attempt ${attempt}); trying again in ${intervalMs / 1000}s.`);
          await sleep(intervalMs);
        }
      }
    },
    getState: () => call('GET', '/state'),
    getSummary: () => call('GET', '/summary'),
    putState: ({ payload, baseVersion, reason, force = false }) => call('PUT', '/state', { state: payload, baseVersion, deviceId, reason, force }),
  };
}

module.exports = { createBackendClient, SyncError };

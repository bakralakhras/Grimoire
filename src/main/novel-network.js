// Shared source pacing: every book/search on an origin observes the same cooldown.
function abortError() { return new DOMException('Acquisition cancelled.', 'AbortError'); }
function sleep(ms, signal) {
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const finish = () => { signal?.removeEventListener('abort', abort); resolve(); };
    const timer = setTimeout(finish, Math.min(ms, 2_147_483_647));
    const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(abortError()); };
    signal?.addEventListener('abort', abort, { once: true });
  });
}
function retryAfterMs(value, now = Date.now()) {
  if (value == null || String(value).trim() === '') return 0;
  const seconds = Number(value);
  return Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : Math.max(0, (Date.parse(value) || now) - now);
}
function isTemporarySourceError(error) {
  if (error?.permanent || error?.name === 'AbortError') return false;
  if (error?.status) return [408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524].includes(Number(error.status));
  return error instanceof TypeError || /network|fetch failed|timed? ?out|timeout|offline|socket|ECONN|ENOTFOUND|EAI_AGAIN|ERR_(?:INTERNET|NETWORK|CONNECTION|NAME|TIMED)|HTTP (?:408|429|5\d\d)/i.test(error?.message || '');
}
async function withSourceRetry(task, { signal, attempts = 7, label = 'Resource', onWait, wait = sleep, now = Date.now, random = Math.random } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (signal?.aborted) throw abortError();
    try { return await task(attempt); }
    catch (error) {
      if (signal?.aborted) throw abortError();
      lastError = error;
      if (!isTemporarySourceError(error) || attempt === attempts) break;
      const delay = Math.max(error.retryAfterMs || 0, Math.min(30_000, 1000 * 2 ** (attempt - 1)) + Math.floor(random() * 400));
      onWait?.({ retryAt: now() + delay, reason: error.status === 429 ? 'rate-limit' : 'connection', error });
      await wait(delay, signal);
    }
  }
  // Preserve classification and the server's retry instruction for the durable job.
  const error = new Error(`${label}: ${lastError?.message || 'source unavailable'}`, { cause: lastError });
  for (const key of ['status', 'retryAfterMs', 'retryAt', 'permanent', 'code']) if (lastError?.[key] != null) error[key] = lastError[key];
  throw error;
}
class NovelNetwork {
  constructor({ fetch, readState = () => ({}), saveState = () => {}, now = Date.now, wait = sleep } = {}) {
    this.fetchImpl = fetch; this.saveState = saveState; this.now = now; this.wait = wait;
    this.hosts = new Map(); this.saved = readState() || {};
  }
  host(origin) {
    if (!this.hosts.has(origin)) {
      const base = new URL(origin).hostname.endsWith('chikari.moe') ? 2500 : 1500;
      const saved = this.saved[origin] || {};
      this.hosts.set(origin, { tail: Promise.resolve(), nextAt: 0, cooldownUntil: Math.max(0, Number(saved.cooldownUntil) || 0), interval: Math.min(30_000, Math.max(base, Number(saved.interval) || 0)), base, successes: 0 });
    }
    return this.hosts.get(origin);
  }
  persist(origin, host) {
    this.saved[origin] = { cooldownUntil: host.cooldownUntil, interval: host.interval };
    this.saveState(this.saved);
  }
  async fetch(url, { signal, responseType = 'text', timeoutMs = 20_000, queueTimeoutMs = Infinity, onWait } = {}) {
    const origin = new URL(url).origin;
    const host = this.host(origin);
    if (host.cooldownUntil - this.now() > queueTimeoutMs) {
      const error = new Error('Source is cooling down after a rate limit.');
      error.status = 429; error.retryAfterMs = host.cooldownUntil - this.now(); error.retryAt = host.cooldownUntil;
      throw error;
    }
    const previous = host.tail;
    let release;
    host.tail = new Promise(resolve => { release = resolve; });
    // Cancellation while queued must not break the serialization chain.
    try {
      await new Promise((resolve, reject) => {
        const abort = () => { signal?.removeEventListener('abort', abort); reject(abortError()); };
        if (signal?.aborted) return abort();
        signal?.addEventListener('abort', abort, { once: true });
        previous.then(() => { signal?.removeEventListener('abort', abort); resolve(); });
      });
    } catch (error) {
      previous.then(release);
      throw error;
    }
    let controller, timer, abort;
    try {
      if (signal?.aborted) throw abortError();
      let remaining;
      while ((remaining = Math.max(host.nextAt, host.cooldownUntil) - this.now()) > 0) {
        if (remaining >= 5000) onWait?.({ retryAt: this.now() + remaining, reason: 'rate-limit' });
        await this.wait(remaining, signal);
      }
      controller = new AbortController();
      timer = setTimeout(() => controller.abort(), timeoutMs);
      abort = () => controller.abort();
      signal?.addEventListener('abort', abort, { once: true });
      const response = await this.fetchImpl(url, { signal: controller.signal, headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Sanctum/1.0',
        accept: responseType === 'buffer' ? '*/*' : 'text/html,application/json;q=0.9,*/*;q=0.8',
      } });
      if (!response.ok) {
        const error = new Error(`${new URL(url).hostname} returned HTTP ${response.status}.`);
        error.status = response.status;
        error.retryAfterMs = retryAfterMs(response.headers.get('retry-after'), this.now());
        if (response.status === 429 || response.status === 503) {
          if (response.status === 429) host.interval = Math.min(30_000, host.interval * 1.5);
          host.successes = 0;
          error.retryAfterMs = Math.max(error.retryAfterMs, response.status === 429 ? 60_000 : 15_000);
          host.cooldownUntil = Math.max(host.cooldownUntil, this.now() + error.retryAfterMs);
          error.retryAt = host.cooldownUntil;
          this.persist(origin, host);
          onWait?.({ retryAt: host.cooldownUntil, reason: 'rate-limit', error });
        }
        throw error;
      }
      const result = responseType === 'json' ? await response.json() : responseType === 'buffer' ? Buffer.from(await response.arrayBuffer()) : await response.text();
      if (++host.successes % 30 === 0 && host.interval > host.base) {
        host.interval = Math.max(host.base, host.interval * 0.9); this.persist(origin, host);
      }
      return result;
    } catch (error) {
      if (signal?.aborted) throw abortError();
      if (controller?.signal.aborted) { const timeout = new Error('Source request timed out.', { cause: error }); timeout.code = 'ETIMEDOUT'; throw timeout; }
      if (error instanceof SyntaxError) { const malformed = new Error('The source returned an invalid response.', { cause: error }); malformed.status = 502; throw malformed; }
      throw error;
    } finally {
      clearTimeout(timer); signal?.removeEventListener('abort', abort);
      host.nextAt = Math.max(host.nextAt, this.now() + host.interval);
      release();
    }
  }
}
async function runResumableAcquisition({ signal, run, onWait, retryAt = 0, wait = sleep, now = Date.now }) {
  let interruptions = 0;
  if (retryAt > now()) { onWait?.({ retryAt, reason: 'recovery' }); await wait(retryAt - now(), signal); }
  for (;;) {
    if (signal?.aborted) throw abortError();
    try { return await run(); }
    catch (error) {
      if (signal?.aborted) throw abortError();
      if (!isTemporarySourceError(error)) throw error;
      const delay = Math.max(error.retryAfterMs || 0, Math.min(15 * 60_000, 60_000 * 2 ** Math.min(interruptions++, 4)));
      onWait?.({ retryAt: now() + delay, reason: error.status === 429 ? 'rate-limit' : 'connection', error });
      await wait(delay, signal);
    }
  }
}
module.exports = { NovelNetwork, sleep, retryAfterMs, isTemporarySourceError, withSourceRetry, runResumableAcquisition };

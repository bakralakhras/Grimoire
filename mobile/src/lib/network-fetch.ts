// Bound individual requests while preserving caller cancellation. Cached
// reading does not wait for these requests or depend on their result.
export function createBoundedFetch(fetcher: typeof fetch, timeoutMs = 12000): typeof fetch {
  return async (input, init) => {
    const controller = new AbortController();
    const signal = init?.signal || (typeof Request !== 'undefined' && input instanceof Request ? input.signal : undefined);
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, timeoutMs);
    try { return await fetcher(input, { ...init, signal: controller.signal }); }
    finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  };
}

import { readCachedBooks } from '@/data/database';
import { loadBooks } from '@/data/library';
import { publishLibrary, subscribeLibrary, subscribeLibraryProgress } from '@/data/library-events';
import { refreshCompanionData } from '@/data/manual-refresh';
import { LibraryLoadResult } from '@/types/sanctum';

type Snapshot = LibraryLoadResult & { refreshing: boolean };
const dependencies = { load: loadBooks, cached: readCachedBooks, companion: refreshCompanionData };

// Screens share the saved collection. Only an explicit refresh reads the cloud.
export function createLibrarySync(userId: string, deps = dependencies) {
  let snapshot: Snapshot = { books: [], source: 'cache', warning: null, refreshing: false };
  const listeners = new Set<() => void>();
  let running = false, generation = 0;
  let active: { promise: Promise<void>; generation: number } | null = null;
  const update = (value: Partial<Snapshot>) => {
    snapshot = { ...snapshot, ...value };
    for (const listener of listeners) listener();
  };
  const refresh = () => {
    if (!running || !userId) return Promise.resolve();
    if (active?.generation === generation) return active.promise;
    const token = generation;
    update({ refreshing: true });
    const job = { generation: token, promise: Promise.resolve() };
    job.promise = (async () => {
      try {
        const [result] = await Promise.all([deps.load(userId), deps.companion(userId)]);
        if (running && generation === token) update({ ...result, refreshing: false });
      } catch (error) {
        if (running && generation === token) update({ refreshing: false, warning: error instanceof Error ? error.message : 'Refresh again when connected.' });
      } finally { if (active === job) active = null; }
    })();
    active = job;
    return job.promise;
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    refresh,
    start: () => {
      if (running || !userId) return () => {};
      running = true; const token = ++generation;
      const unsubscribe = subscribeLibrary(value => {
        if (running && value.userId === userId) update({ books: value.books });
      });
      const unsubscribeProgress = subscribeLibraryProgress(value => {
        if (!running || value.userId !== userId) return;
        const books = snapshot.books.map(book => book.id === value.book.id ? value.book : book);
        update({ books }); publishLibrary({ userId, books });
      });
      void deps.cached(userId).then(books => {
        if (running && generation === token && !active) update({ books });
      }).catch(() => { if (running && generation === token) update({ warning: 'Pull down to load your cloud library.' }); });
      return () => { running = false; generation++; active = null; unsubscribe(); unsubscribeProgress(); };
    },
  };
}

const accounts = new Map<string, ReturnType<typeof createLibrarySync>>();
export function librarySync(userId = '') {
  let controller = accounts.get(userId);
  if (!controller) { controller = createLibrarySync(userId); accounts.set(userId, controller); }
  return controller;
}

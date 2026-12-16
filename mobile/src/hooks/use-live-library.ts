import { useMemo, useSyncExternalStore } from 'react';
import { librarySync } from '@/data/library-sync';
import { MediaKind } from '@/types/sanctum';
export function useLiveLibrary(userId?: string, kind?: MediaKind) {
  const controller=librarySync(userId);
  const snapshot=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
  const books=useMemo(()=>snapshot.books.filter(book=>!kind||book.kind===kind),[snapshot.books,kind]);
  return {...snapshot,books,refresh:controller.refresh};
}

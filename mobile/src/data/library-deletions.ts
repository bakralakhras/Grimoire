import Storage from 'expo-sqlite/kv-store';
import { readCachedBooks, replaceCachedBooks } from '@/data/database';
import { publishLibrary } from '@/data/library-events';
import { purgeCachedMedia } from '@/data/media-cache';
import { discardQueuedProgress } from '@/data/progress-sync';
import { supabase } from '@/lib/supabase';

type Deletions = { known: string[]; pending: string[]; cleanup: string[] };
const key = (userId: string) => `sanctum.library.deletions:${userId}`;
let mutation = Promise.resolve();
async function read(userId: string): Promise<Deletions> {
  const raw = await Storage.getItem(key(userId));
  return raw ? JSON.parse(raw) : { known: [], pending: [], cleanup: [] };
}
function change(userId: string, update: (value: Deletions) => void) {
  mutation = mutation.catch(() => undefined).then(async () => {
    const value = await read(userId); update(value); await Storage.setItem(key(userId), JSON.stringify(value));
  });
  return mutation;
}
export async function reconcileLibraryDeletions(userId: string, ids: string[], missing: string[] = []) {
  await change(userId, value => {
    const added = ids.filter(id => !value.known.includes(id));
    value.known = [...new Set([...value.known, ...ids])];
    value.cleanup = [...new Set([...value.cleanup, ...added, ...missing])];
  });
  const state = await read(userId);
  for (const mediaId of state.cleanup) {
    try {
      await purgeCachedMedia(userId, mediaId, state.known.includes(mediaId));
      await discardQueuedProgress(userId, mediaId);
      await Storage.removeItem(`reader:${userId}:${mediaId}`);
      await change(userId, value => { value.cleanup = value.cleanup.filter(id => id !== mediaId); });
    } catch { /* Keep the durable cleanup entry for the next refresh. */ }
  }
  return new Set((await read(userId)).known);
}
export async function flushLibraryDeletions(userId: string) {
  await mutation;
  const state = await read(userId);
  if (!state.pending.length) return null;
  const { data } = await supabase.auth.getSession();
  if (data.session?.user.id !== userId) return 'Connect the original account to finish deletion.';
  try {
    for (const mediaId of state.pending) {
      const { error } = await supabase.rpc('sanctum_delete_media', { p_media_id: mediaId });
      if (error) throw error;
      const cleanup = await supabase.functions.invoke('s3-media-delete', { body: { mediaId } });
      if (cleanup.error) throw cleanup.error;
      if (!cleanup.data?.ok) throw Error(cleanup.data?.failures?.[0]?.error || 'Cloud files are waiting for deletion.');
      await change(userId, value => { value.pending = value.pending.filter(id => id !== mediaId); });
    }
    return null;
  } catch { return 'Deletion is saved on this phone and will finish when connected.'; }
}

export async function getLibraryDeletionStatus(userId: string) {
  await mutation;
  const state = await read(userId);
  return { count: new Set([...state.pending,...state.cleanup]).size };
}

export async function retryCloudMediaCleanup(userId: string) {
  const { data } = await supabase.auth.getSession();
  if (data.session?.user.id !== userId) return;
  const pending = await supabase.from('sanctum_media_deletions').select('media_id').eq('user_id',userId).is('completed_at',null).limit(1);
  if (pending.error) throw pending.error;
  if (pending.data?.length) {
    const result = await supabase.functions.invoke('s3-media-delete', { body: {} });
    if (result.error) throw result.error;
    if (!result.data?.ok) throw Error(result.data?.failures?.[0]?.error || 'Cloud deletion will retry.');
  }
}
export async function deleteLibraryItem(userId: string, mediaId: string) {
  await change(userId, value => {
    value.pending = [...new Set([...value.pending, mediaId])];
  });
  const hidden = await reconcileLibraryDeletions(userId, [mediaId]);
  const books = (await readCachedBooks(userId)).filter(book => !hidden.has(book.id));
  await replaceCachedBooks(userId, books);
  publishLibrary({ userId, books });
  return flushLibraryDeletions(userId);
}

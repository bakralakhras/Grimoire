import Storage from 'expo-sqlite/kv-store';
import { useCallback, useEffect, useState } from 'react';

import { flushQueuedProgress, getQueuedProgressStatus } from '@/data/progress-sync';
import { flushLibraryDeletions, getLibraryDeletionStatus, reconcileLibraryDeletions, retryCloudMediaCleanup } from '@/data/library-deletions';
import { supabase } from '@/lib/supabase';
import { useSession } from '@/providers/session-provider';

export type SyncHealthStatus = 'checking' | 'saved' | 'synced' | 'queued' | 'offline' | 'signed_out';

type SyncHealth = {
  status: SyncHealthStatus;
  queued: number;
  lastCheckedAt: string | null;
  detail: string | null;
  refresh: () => Promise<void>;
};

const lastCheckKey = (userId: string) => `sanctum.sync.last-check:${userId}`;

export function useSyncHealth(): SyncHealth {
  const { loading, session, needsSignIn } = useSession();
  const userId = session?.user.id;
  const [status, setStatus] = useState<SyncHealthStatus>('checking');
  const [queued, setQueued] = useState(0);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!userId) {
      setStatus(loading ? 'checking' : 'signed_out');
      setQueued(0);
      setDetail(null);
      return;
    }

    setStatus('checking');
    setDetail(null);
    const storedCheck = await Storage.getItem(lastCheckKey(userId)).catch(() => null);
    if (storedCheck) setLastCheckedAt(storedCheck);

    try {
      if (needsSignIn) throw new Error('Sign in again when connected to resume cloud sync.');
      const { data: auth, error: authError } = await supabase.auth.getSession();
      if (authError || auth.session?.user.id !== userId) throw new Error('Sign in again when connected to resume cloud sync.');
      await reconcileLibraryDeletions(userId,[]);
      const deletionWarning = await flushLibraryDeletions(userId);
      await retryCloudMediaCleanup(userId);
      await flushQueuedProgress(userId);
      const pending = await getQueuedProgressStatus(userId);
      const deletion = await getLibraryDeletionStatus(userId);
      const queued = pending.count + deletion.count;
      setQueued(queued);
      if (deletionWarning) setDetail(deletionWarning);

      const { error } = await supabase
        .from('sanctum_progress')
        .select('server_updated_at')
        .eq('user_id', userId)
        .order('server_updated_at', { ascending: false })
        .limit(1);
      if (error) throw error;

      const checkedAt = new Date().toISOString();
      setLastCheckedAt(checkedAt);
      await Storage.setItem(lastCheckKey(userId), checkedAt).catch(() => undefined);
      setStatus(queued ? 'queued' : 'synced');
    } catch (cause) {
      const pending = await getQueuedProgressStatus(userId).catch(() => ({ count: 0, newestAt: null }));
      const deletion = await getLibraryDeletionStatus(userId).catch(() => ({count:0}));
      setQueued(pending.count + deletion.count);
      setStatus('offline');
      setDetail(cause instanceof Error ? cause.message : 'The sync service could not be reached.');
    }
  }, [loading, userId, needsSignIn]);

  useEffect(() => {
    let active = true;
    if (!userId) { setStatus(loading ? 'checking' : 'signed_out'); return; }
    void Promise.all([Storage.getItem(lastCheckKey(userId)), getQueuedProgressStatus(userId), getLibraryDeletionStatus(userId)]).then(([checked, progress, deletions]) => {
      if (!active) return;
      const count = progress.count + deletions.count;
      setLastCheckedAt(checked); setQueued(count); setStatus(count ? 'queued' : 'saved');
    }).catch(() => { if (active) setStatus('offline'); });
    return () => { active = false; };
  }, [loading, userId]);

  return { status, queued, lastCheckedAt, detail, refresh };
}

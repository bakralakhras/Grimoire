import Storage from 'expo-sqlite/kv-store';

import { supabase } from '@/lib/supabase';

export type ProgressUpdate = {
  mediaId: string;
  unitId?: string;
  unitIndex: number;
  positionMs: number;
  locationCfi: string | null;
  fraction: number | null;
  playbackRate: number;
  completed: boolean;
  clientUpdatedAt: string;
  metadata: Record<string, unknown>;
};

const queueKey = (userId: string) => `sanctum.progress.queue:${userId}`;
let queueMutation = Promise.resolve();

async function readQueue(userId: string) {
  const raw = await Storage.getItem(queueKey(userId));
  if (!raw) return {} as Record<string, ProgressUpdate>;
  try {
    return JSON.parse(raw) as Record<string, ProgressUpdate>;
  } catch {
    return {} as Record<string, ProgressUpdate>;
  }
}

function mutateQueue(userId: string, mutation: (queue: Record<string, ProgressUpdate>) => void) {
  queueMutation = queueMutation.catch(() => undefined).then(async () => {
    const queue = await readQueue(userId);
    mutation(queue);
    if (Object.keys(queue).length) {
      await Storage.setItem(queueKey(userId), JSON.stringify(queue));
    } else {
      await Storage.removeItem(queueKey(userId));
    }
  });
  return queueMutation;
}

async function sendProgress(userId: string, update: ProgressUpdate) {
  const { data } = await supabase.auth.getSession();
  if (data.session?.user.id !== userId) throw new Error('The active account changed. Progress is kept for its original account.');
  const { error } = await supabase.rpc('sanctum_upsert_progress', {
    p_media_id: update.mediaId,
    p_unit_id: update.unitId || null,
    p_unit_index: Math.max(0, Math.round(update.unitIndex)),
    p_position_ms: Math.max(0, Math.round(update.positionMs)),
    p_location_cfi: update.locationCfi,
    p_fraction: update.fraction == null ? null : Math.max(0, Math.min(1, update.fraction)),
    p_playback_rate: Math.max(0.25, Math.min(4, update.playbackRate || 1)),
    p_completed: update.completed,
    p_device_id: null,
    p_client_updated_at: update.clientUpdatedAt,
    p_metadata: update.metadata,
  });
  if (error) throw error;
}

export async function queueProgress(userId: string, update: ProgressUpdate) {
  await mutateQueue(userId, queue => {
    if (!queue[update.mediaId] || queue[update.mediaId].clientUpdatedAt <= update.clientUpdatedAt) queue[update.mediaId] = update;
  });
}

export async function persistProgress(userId: string, update: ProgressUpdate) {
  try {
    // Save before the request so a suspended or terminated app cannot lose it.
    await queueProgress(userId, update);
    await sendProgress(userId, update);
    try {
      await mutateQueue(userId, (queue) => {
        if (!queue[update.mediaId] || queue[update.mediaId].clientUpdatedAt <= update.clientUpdatedAt) {
          delete queue[update.mediaId];
        }
      });
    } catch {
      // The server has the update; a stale local retry is safe because the RPC rejects older timestamps.
    }
    return null;
  } catch (error) {
    try {
      await mutateQueue(userId, (queue) => {
        if (!queue[update.mediaId] || queue[update.mediaId].clientUpdatedAt <= update.clientUpdatedAt) {
          queue[update.mediaId] = update;
        }
      });
    } catch {
      // The in-device cache still holds the position even if the retry queue is unavailable.
    }
    return error instanceof Error ? error.message : 'Progress will sync when the archive is online.';
  }
}

export async function flushQueuedProgress(userId: string) {
  await queueMutation;
  const queue = await readQueue(userId);
  const completed: string[] = [];
  for (const update of Object.values(queue).sort((left, right) => left.clientUpdatedAt.localeCompare(right.clientUpdatedAt))) {
    try {
      await sendProgress(userId, update);
      completed.push(update.mediaId);
    } catch {
      break;
    }
  }
  if (completed.length) {
    await mutateQueue(userId, (latest) => {
      for (const mediaId of completed) {
        if (latest[mediaId]?.clientUpdatedAt === queue[mediaId]?.clientUpdatedAt) delete latest[mediaId];
      }
    });
  }
}

export async function discardQueuedProgress(userId: string, mediaId: string) {
  await mutateQueue(userId, queue => { delete queue[mediaId]; });
}

export async function getQueuedProgressStatus(userId: string) {
  await queueMutation;
  const queue = await readQueue(userId);
  const updates = Object.values(queue);
  return {
    count: updates.length,
    newestAt: updates.reduce<string | null>(
      (latest, update) => !latest || update.clientUpdatedAt > latest ? update.clientUpdatedAt : latest,
      null,
    ),
  };
}

import * as SQLite from 'expo-sqlite';

import { MediaKind, MobileBook } from '@/types/sanctum';
import { publishLibraryProgress } from '@/data/library-events';

let databasePromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function database() {
  if (!databasePromise) {
    databasePromise = SQLite.openDatabaseAsync('sanctum-mobile.db');
  }
  return databasePromise;
}

export async function initializeDatabase() {
  const db = await database();
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS cached_library (
      user_id TEXT NOT NULL,
      media_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      cached_at TEXT NOT NULL,
      PRIMARY KEY (user_id, media_id)
    );
    CREATE INDEX IF NOT EXISTS cached_library_user_idx
      ON cached_library (user_id, cached_at DESC);
  `);
}

export async function replaceCachedBooks(userId: string, books: MobileBook[]) {
  await initializeDatabase();
  const db = await database();

  await db.withExclusiveTransactionAsync(async (transaction) => {
    await transaction.runAsync('DELETE FROM cached_library WHERE user_id = ?', userId);
    const cachedAt = new Date().toISOString();
    for (const book of books) {
      await transaction.runAsync(
        `INSERT INTO cached_library (user_id, media_id, payload, cached_at)
         VALUES (?, ?, ?, ?)`,
        userId,
        book.id,
        JSON.stringify(book),
        cachedAt,
      );
    }
  });
}

export async function readCachedBooks(userId: string, kind?: MediaKind): Promise<MobileBook[]> {
  await initializeDatabase();
  const db = await database();
  const rows = await db.getAllAsync<{ payload: string }>(
    `SELECT payload FROM cached_library
     WHERE user_id = ?
     ORDER BY cached_at DESC`,
    userId,
  );

  return rows.flatMap((row) => {
    try {
      const item = JSON.parse(row.payload) as MobileBook;
      return ['book', 'audiobook', 'manhwa'].includes(item.kind) && (!kind || item.kind === kind) ? [item] : [];
    } catch {
      return [];
    }
  });
}

export async function readCachedBook(userId: string, mediaId: string) {
  await initializeDatabase();
  const db = await database();
  const row = await db.getFirstAsync<{ payload: string }>(
    `SELECT payload FROM cached_library
     WHERE user_id = ? AND media_id = ?`,
    userId,
    mediaId,
  );

  if (!row) return null;
  try {
    return JSON.parse(row.payload) as MobileBook;
  } catch {
    return null;
  }
}

export async function replaceCachedProgress(userId: string, book: MobileBook) {
  const db=await database();
  const result=await db.runAsync(`UPDATE cached_library SET payload = json_patch(payload, ?) WHERE user_id = ? AND media_id = ?
    AND coalesce(json_extract(payload,'$.lastPlayedAt'),'') < ? AND json_extract(payload,'$.contentRevision') IS ?`,
    JSON.stringify({unitIndex:book.unitIndex,trackOrdinal:book.trackOrdinal,positionMs:book.positionMs,
      fraction:book.fraction,overallFraction:book.overallFraction,locationCfi:book.locationCfi,
      playbackRate:book.playbackRate,completed:book.completed,status:book.status,lastPlayedAt:book.lastPlayedAt}),
    userId,book.id,book.lastPlayedAt||'',book.contentRevision??null);
  return result.changes>0;
}

export async function updateCachedPlayback(
  userId: string,
  mediaId: string,
  chapterIndex: number,
  trackOrdinal: number,
  positionMs: number,
  fraction = 0,
  completed = false,
  playbackRate = 1,
) {
  const current = await readCachedBook(userId, mediaId);
  if (!current || current.kind !== 'audiobook') return;
  const currentTrackIndex = Math.max(0, current.audioTracks.findIndex((track) => track.ordinal === trackOrdinal));
  const updated: MobileBook = {
    ...current,
    unitIndex: chapterIndex,
    trackOrdinal,
    positionMs,
    status: completed ? 'completed' : 'in_progress',
    fraction,
    overallFraction: current.audioTracks.length
      ? Math.max(0, Math.min(1, (currentTrackIndex + fraction) / current.audioTracks.length))
      : fraction,
    playbackRate,
    completed,
    updatedAt: new Date().toISOString(),
    lastPlayedAt: new Date().toISOString(),
  };
  const db = await database();
  await db.runAsync(
    `UPDATE cached_library SET payload = ?, cached_at = ?
     WHERE user_id = ? AND media_id = ?`,
    JSON.stringify(updated),
    updated.updatedAt,
    userId,
    mediaId,
  );
  publishLibraryProgress({userId,book:updated});
}

export async function updateCachedReading(userId: string, mediaId: string, cfi: string | null, fraction: number) {
  const current = await readCachedBook(userId, mediaId);
  if (!current || current.kind !== 'book') return;
  const now = new Date().toISOString();
  const updated: MobileBook = { ...current, locationCfi: cfi, fraction, overallFraction: fraction, completed: fraction >= .999,
    status: fraction >= .999 ? 'completed' : 'in_progress', updatedAt: now, lastPlayedAt: now };
  const db = await database();
  await db.runAsync('UPDATE cached_library SET payload = ?, cached_at = ? WHERE user_id = ? AND media_id = ?', JSON.stringify(updated), now, userId, mediaId);
  publishLibraryProgress({userId,book:updated});
}

export async function updateCachedPanels(userId: string, mediaId: string, unitIndex: number, fraction: number) {
  const current = await readCachedBook(userId, mediaId);
  if (!current || current.kind !== 'manhwa') return;
  const now = new Date().toISOString();
  const completed = fraction >= .995 && unitIndex >= current.totalUnits - 1;
  const updated:MobileBook = { ...current, unitIndex, fraction, overallFraction: (unitIndex + fraction) / Math.max(1, current.totalUnits), completed,
    status: completed ? 'completed' : 'in_progress', lastPlayedAt: now, updatedAt: now };
  const db = await database();
  await db.runAsync('UPDATE cached_library SET payload = ?, cached_at = ? WHERE user_id = ? AND media_id = ?', JSON.stringify(updated), now, userId, mediaId);
  publishLibraryProgress({userId,book:updated});
}

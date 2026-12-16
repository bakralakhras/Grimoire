import * as FileSystem from 'expo-file-system/legacy';
import Storage from 'expo-sqlite/kv-store';
import { resolvePublicationDownload, type PublicationAsset } from '@/data/asset-urls';

import { MobileBook } from '@/types/sanctum';

type AudioTrack = MobileBook['audioTracks'][number];

const safe = (value: string) => value.replace(/[^a-z0-9._-]+/gi, '-');
const version = (value?: string | null) => safe(value || 'unversioned');
const generations = new Map<string, number>();
const downloads = new Map<string, Promise<string>>();
const scope = (userId: string, mediaId: string) => `${userId}:${mediaId}`;
const deletedKey = (userId: string, mediaId: string) => `sanctum.media.deleted:${scope(userId,mediaId)}`;

type DownloadOptions = {
  expectedSize?: number;
  resolveSource?: () => Promise<{ uri: string; expectedSize?: number }>;
  validate?: (path: string) => Promise<boolean>;
  onProgress?: (written: number, total: number) => void;
};

async function downloadFile(userId: string, mediaId: string, uri: string | null, target: string, options: DownloadOptions = {}) {
  const key = scope(userId, mediaId), generation = generations.get(key) || 0;
  const available = async () => {
    if ((generations.get(key) || 0) !== generation || await Storage.getItem(deletedKey(userId, mediaId))) throw Error('This download was removed.');
  };
  await available();
  const existing = await FileSystem.getInfoAsync(target);
  if (existing.exists && existing.size && (!options.expectedSize || existing.size === options.expectedSize)
    && (!options.validate || await options.validate(target))) return target;
  if (!uri && !options.resolveSource) throw Error('This file is not downloaded. Connect to the cloud and retry.');
  const pending = downloads.get(target);
  if (pending) return pending;
  const work = (async () => {
    const temporary = `${target}.download`;
    try {
      await FileSystem.deleteAsync(temporary, { idempotent: true });
      const source = options.resolveSource ? await options.resolveSource() : { uri: uri!, expectedSize: options.expectedSize };
      await available();
      options.onProgress?.(0, source.expectedSize || 0);
      const result = options.onProgress
        ? await FileSystem.createDownloadResumable(source.uri, temporary, {}, progress => {
          options.onProgress?.(progress.totalBytesWritten, progress.totalBytesExpectedToWrite || source.expectedSize || 0);
        }).downloadAsync()
        : await FileSystem.downloadAsync(source.uri, temporary);
      if (!result) throw Error('The download was interrupted. Please retry.');
      if (result.status < 200 || result.status >= 300) throw Error(`Download returned ${result.status}.`);
      const completed = await FileSystem.getInfoAsync(temporary);
      if (!completed.exists || !completed.size || (source.expectedSize && completed.size !== source.expectedSize)) {
        throw Error('The EPUB download is incomplete. Please retry to download a complete copy.');
      }
      if (options.validate && !await options.validate(temporary)) throw Error('The downloaded file is not a readable EPUB. Please retry.');
      await available();
      if (existing.exists) await FileSystem.deleteAsync(target, { idempotent: true });
      await FileSystem.moveAsync({ from: temporary, to: target });
      try { await available(); } catch (error) { await FileSystem.deleteAsync(target, { idempotent: true }); throw error; }
      return target;
    } finally { await FileSystem.deleteAsync(temporary, { idempotent: true }); }
  })();
  downloads.set(target, work);
  try { return await work; } finally { if (downloads.get(target) === work) downloads.delete(target); }
}

export async function purgeCachedMedia(userId: string, mediaId: string, deleted = true) {
  const key = scope(userId, mediaId);
  generations.set(key, (generations.get(key) || 0) + 1);
  if (deleted) await Storage.setItem(deletedKey(userId, mediaId), '1');
  if (!FileSystem.documentDirectory) return;
  const prefix = `${safe(userId)}-${safe(mediaId)}-`;
  for (const name of ['sanctum-audio', 'sanctum-books', 'sanctum-panels']) {
    const directory = `${FileSystem.documentDirectory}${name}/`;
    if (!(await FileSystem.getInfoAsync(directory)).exists) continue;
    const files = await FileSystem.readDirectoryAsync(directory);
    await Promise.all(files.filter(file => file.startsWith(prefix)).map(file => FileSystem.deleteAsync(directory + file, { idempotent: true })));
  }
}

async function ensureDirectory(path: string) {
  const info = await FileSystem.getInfoAsync(path);
  if (!info.exists) await FileSystem.makeDirectoryAsync(path, { intermediates: true });
}

function extension(path: string, fallback: string) {
  const match = path.split('?')[0].match(/\.([a-z0-9]{2,5})$/i);
  return match?.[1]?.toLowerCase() || fallback;
}

async function removeOlderFiles(directory: string, prefix: string, keep: string) {
  const files = await FileSystem.readDirectoryAsync(directory);
  await Promise.all(files.filter((file) => file.startsWith(prefix) && file !== keep)
    .map((file) => FileSystem.deleteAsync(`${directory}${file}`, { idempotent: true })));
}

export async function cachedAudioUri(userId: string, mediaId: string, track: AudioTrack) {
  if (!FileSystem.documentDirectory) return null;
  if (await Storage.getItem(deletedKey(userId, mediaId))) return null;
  const directory = `${FileSystem.documentDirectory}sanctum-audio/`;
  await ensureDirectory(directory);
  const prefix = `${safe(userId)}-${safe(mediaId)}-${track.ordinal}-`;
  const name = `${prefix}${version(track.updatedAt)}.${extension(track.objectPath || track.uri, 'mp3')}`;
  const target = `${directory}${name}`;
  const info = await FileSystem.getInfoAsync(target);
  return info.exists && info.size ? target : null;
}

export async function cacheAudioTrack(userId: string, mediaId: string, track: AudioTrack) {
  if (!FileSystem.documentDirectory) return null;
  const directory = `${FileSystem.documentDirectory}sanctum-audio/`;
  await ensureDirectory(directory);
  const prefix = `${safe(userId)}-${safe(mediaId)}-${track.ordinal}-`;
  const name = `${prefix}${version(track.updatedAt)}.${extension(track.objectPath || track.uri, 'mp3')}`;
  const target = `${directory}${name}`;
  await downloadFile(userId, mediaId, track.uri, target);
  await removeOlderFiles(directory, prefix, name);
  return target;
}

export async function cachedPublicationPath(userId: string, mediaId: string, assetUpdatedAt?: string | null) {
  if (!FileSystem.documentDirectory) throw new Error('Document storage is unavailable.');
  const directory = `${FileSystem.documentDirectory}sanctum-books/`;
  await ensureDirectory(directory);
  const prefix = `${safe(userId)}-${safe(mediaId)}-`;
  const name = `${prefix}${version(assetUpdatedAt)}.epub`;
  return { directory, prefix, name, target: `${directory}${name}` };
}

export async function finishPublicationCache(directory: string, prefix: string, name: string) {
  await removeOlderFiles(directory, prefix, name);
}

export async function cachePublication(userId: string, mediaId: string, uri: string | null, updatedAt?: string | null,
  options: { asset?: PublicationAsset; onProgress?: (written: number, total: number) => void } = {}) {
  const publication = await cachedPublicationPath(userId, mediaId, updatedAt);
  await downloadFile(userId, mediaId, uri, publication.target, {
    expectedSize: options.asset?.byteSize,
    resolveSource: options.asset || !uri || /X-Amz-Signature=|\/storage\/v1\/object\/sign\//i.test(uri)
      ? () => resolvePublicationDownload(userId, mediaId, updatedAt, options.asset) : undefined,
    validate: async path => {
      const signature = await FileSystem.readAsStringAsync(path, { encoding: FileSystem.EncodingType.Base64, position: 0, length: 4 });
      return signature === 'UEsDBA==';
    },
    onProgress: options.onProgress,
  });
  await finishPublicationCache(publication.directory, publication.prefix, publication.name);
  return publication.target;
}

export async function cachePanelChapter(userId: string, mediaId: string, chapter: NonNullable<MobileBook['panelChapters']>[number]) {
  if (!FileSystem.documentDirectory) throw Error('Document storage is unavailable.');
  const directory = `${FileSystem.documentDirectory}sanctum-panels/`;
  await ensureDirectory(directory);
  const prefix = `${safe(userId)}-${safe(mediaId)}-${safe(chapter.id)}-`;
  const name = `${prefix}${version(chapter.updatedAt)}.cbz`;
  const target = await downloadFile(userId, mediaId, chapter.uri, directory + name);
  await removeOlderFiles(directory, prefix, name);
  return target;
}

export async function downloadBook(userId: string, book: MobileBook, onProgress: (done: number, total: number) => void) {
  if (book.kind === 'audiobook') {
    if (!book.audioTracks.length) throw Error('Audio is still waiting to sync.');
    for (const [index, track] of book.audioTracks.entries()) {
      await cacheAudioTrack(userId, book.id, track); onProgress(index + 1, book.audioTracks.length);
    }
  } else if (book.kind === 'book') {
    await cachePublication(userId, book.id, book.mediaUri, book.mediaUpdatedAt, {
      asset: book.publicationAsset, onProgress: (written, total) => { if (total > 0) onProgress(written / total, 1); },
    }); onProgress(1,1);
  } else {
    if (!book.panelChapters?.length) throw Error('Chapters are still waiting to sync.');
    for (const [index, chapter] of book.panelChapters.entries()) {
      await cachePanelChapter(userId, book.id, chapter); onProgress(index + 1, book.panelChapters.length);
    }
  }
}

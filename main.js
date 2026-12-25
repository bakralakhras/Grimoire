require('dotenv').config();
const { app, BrowserWindow, ipcMain, dialog, Notification, net } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { spawn } = require('child_process');
const { EventEmitter } = require('node:events');
const publicationEvents = new EventEmitter();
const { SourceHub } = require('./src/main/source-hub');
const { NovelNetwork, withSourceRetry, runResumableAcquisition, isTemporarySourceError } = require('./src/main/novel-network');
let novelNetwork;
function sourceNetwork() {
  if (!novelNetwork) {
    const file = path.join(app.getPath('userData'), 'novel-crawler', 'source-health.json');
    novelNetwork = new NovelNetwork({
      fetch: (...args) => net.fetch(...args),
      readState: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } },
      saveState: state => { ensureDir(path.dirname(file)); fs.writeFileSync(file + '.tmp', JSON.stringify(state)); fs.renameSync(file + '.tmp', file); },
    });
  }
  return novelNetwork;
}
const { ManhwaSearch, sameSeries, withDeadline: manhwaDeadline, selectChapterRange } = require('./src/main/manhwa-search');
const { fetchResource: fetchManhwaResource, imageExtension: manhwaImageExtension } = require('./src/main/manhwa-network');
const { createMangaPill } = require('./src/main/mangapill');
const { createFlameComics } = require('./src/main/flamecomics');
const { inferMediaKind, ARTWORK_SLOTS } = require('./src/media-contract');
const {
  SCHEMA_VERSION,
  SanctumSync,
  isSchemaUnavailable,
  loadOrCreateDeviceId,
} = require('./src/main/sanctum-sync');

// Keeps Playwright smoke runs isolated from the real Sanctum library.
if (!app.isPackaged && process.env.SANCTUM_TEST_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.SANCTUM_TEST_USER_DATA));
}

// ── Supabase ──────────────────────────────────────────────────────────────────

const SUPABASE_URL  = 'https://kqkqfmnerhdabxrmccyp.supabase.co';
const SUPABASE_ANON = 'sb_publishable_1_3uPf98-RsEPMqRn-SrMw_m2wUcEdK';

let supabase     = null;
let currentUser  = null;
let syncStatus   = 'idle';
let offlineQueue = [];
let sanctumSync  = null;
let deviceId     = null;
let desktopMirror = null;
let desktopMirrorTimer = null;
let cloudMediaCache = null;

function desktopCloudMedia() {
  if (!cloudMediaCache) cloudMediaCache = new (require('./src/main/desktop-cloud-library').CloudMediaCache)({
    directory: path.join(app.getPath('userData'), 'synced-media'), getUser: () => currentUser,
    client: supabase, download: downloadToFile,
  });
  return cloudMediaCache;
}

async function restoreDesktopLibrary(snapshot, userId) {
  if (currentUser?.id !== userId) throw Error('Account changed during library pull.');
  const { mergeCloudLibrary } = require('./src/main/desktop-cloud-library');
  const fingerprint = require('./src/main/desktop-mirror').desktopFingerprint;
  const before = new Map(Object.entries({ ...db.books, ...db.manhwa }).map(([id,item]) => [id, fingerprint(item, mediaArtwork(id))]));
  const dirty = id => {
    const row = desktopMirror?.state?.[userId]?.[id];
    return Boolean(row && row.desired !== row.published);
  };
  const staged = { books: { ...db.books }, manhwa: { ...db.manhwa } };
  const result = mergeCloudLibrary(staged, snapshot, userId, { dirty });
  const warnings = [];
  for (let offset = 0; offset < result.adopted.length; offset += 4) await Promise.all(result.adopted.slice(offset, offset + 4).map(async id => {
    const item = staged.books[id] || staged.manhwa[id];
    if (!item.cloudSource.cover) return;
    try { item.coverPath = await desktopCloudMedia().asset(item.cloudSource.cover, userId); }
    catch (error) { warnings.push(error.message); }
  }));
  if (currentUser?.id !== userId) throw Error('Account changed during library pull.');
  const adopted = [];
  for (const id of result.adopted) {
    const current = db.books[id] || db.manhwa[id];
    if (current && before.get(id) !== fingerprint(current, mediaArtwork(id))) continue;
    if (staged.books[id]) db.books[id] = staged.books[id]; else db.manhwa[id] = staged.manhwa[id];
    adopted.push(id);
  }
  for (const id of result.removed) {
    const current = db.books[id] || db.manhwa[id];
    if (current && (snapshot.deleted?.includes(id) || before.get(id) === fingerprint(current, mediaArtwork(id)))) {
      deleteBookRecord(id, { cleanupManaged: true, remote: true });
    }
  }
  if (!desktopMirror) scheduleDesktopMirror();
  desktopMirror?.adoptRemote(adopted, result.removed);
  return { ...result, adopted, warnings };
}


let mainWindow;
let transcribeWindow;
let db;
let sourceHub;
let duplicateMediaIdsPendingCloudCleanup = [];
const libraryImportJobs = new Map();
const epubMemoryCache = new Map();
const smartSyncJobs = new Map();
const novelAcquisitionJobs = new Map();
const novelSearchUrls = new Set();
const SMART_SYNC_MODEL = 'faster-whisper:base';
const SMART_SYNC_ALGORITHM_VERSION = 'smart-sync-v1';
const SMART_SYNC_ALIGNMENT_VERSION = 'alignment-stub-v1';

// ── Data persistence (JSON) ─────────────────────────────────────────────────

function dbPath() {
  return path.join(app.getPath('userData'), 'sanctum-data.json');
}

function emptySanctumDb() {
  return { books: {}, playback: {}, bookmarks: {}, cloudBooks: {}, collections: {}, manhwa: {}, screens: {}, screenPlayback: {} };
}

function loadDb() {
  try {
    const file = dbPath();
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      return { ...emptySanctumDb(), ...data };
    }
  } catch (e) { console.error('Load error:', e); }
  return emptySanctumDb();
}

function saveDb({ sync = true } = {}) {
  try { safeWriteJsonAtomic(dbPath(), db); if (sync) scheduleDesktopMirror(); }
  catch (e) { console.error('Save error:', e); }
}

function scheduleDesktopMirror() {
  if (db) flushLocalMediaCleanup();
  if (!currentUser || !sanctumSync || !db) return;
  if (!desktopMirror) desktopMirror = new (require('./src/main/desktop-mirror').DesktopMirror)({
    file: path.join(app.getPath('userData'), 'desktop-mirror.json'), read: safeReadJson, write: safeWriteJsonAtomic,
    getUser: () => currentUser,
    getItems: () => Object.fromEntries([
      ...Object.entries(db.books || {}).filter(([, item]) => ['book','audiobook'].includes(inferMediaKind(item)) && (!item.cloudSource || item.cloudSource.userId === currentUser.id)),
      ...Object.entries(db.manhwa || {}).filter(([,item]) => !item.cloudSource || item.cloudSource.userId === currentUser.id).map(([id, item]) => [id, { ...item, mediaKind: 'manhwa' }]),
    ].map(([id,item]) => [id, { item, artwork: mediaArtwork(id) }])),
    publish: async (mediaId, userId) => {
      await withDesktopMediaLock(mediaId, async () => {
      if (currentUser?.id !== userId) throw Error('Account changed.');
      const item = db.books[mediaId] || db.manhwa?.[mediaId];
      if (!item) return { ok: false };
      await sanctumSync.pushLibraryItem({ mediaId, mediaKind: db.manhwa?.[mediaId] ? 'manhwa' : inferMediaKind(item), mediaTitle: item.title, creator: item.author || '', description: item.description || '', coverPath: item.coverUrl || null,
        externalIds: item.cloudSource?.externalIds || (item.sourceId ? { source: item.source, sourceId: item.sourceId } : {}),
        metadata: { ...(item.cloudSource?.metadata || {}), chapterCount: item.chapterCount || item.chapters?.length || 0, series: item.series || null, seriesOrder: item.seriesOrder || null, narrator: item.narrator || '', genres: item.genres || [], tags: item.tags || [] } });
      await sanctumSync.pushFavorite({ mediaId, mediaKind: db.manhwa?.[mediaId] ? 'manhwa' : inferMediaKind(item), favorite: Boolean(item.favorite) });
      for (const [slot, artwork] of Object.entries(mediaArtwork(mediaId))) {
        if (!ARTWORK_SLOTS.has(slot)) continue;
        await syncArtwork({ type: 'artwork', userId, mediaId, mediaKind: db.manhwa?.[mediaId] ? 'manhwa' : inferMediaKind(item), mediaTitle: item.title,
          slot, localPath: artwork.localPath, mimeType: artwork.localPath?.toLowerCase().endsWith('.png') ? 'image/png' : artwork.localPath?.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/jpeg',
          revision: require('./src/main/desktop-mirror').desktopFingerprint(item, { [slot]: artwork }), updatedAt: artwork.updatedAt });
      }
      });
      if (!db.books[mediaId] && !db.manhwa?.[mediaId]) return { ok: false, error: 'Title removed during publication.' };
      // Publish serialized, then verify this title, not the status of unrelated titles.
      const source = (db.books[mediaId] || db.manhwa?.[mediaId])?.cloudSource;
      if (source && !source.localContentDirty) return { ok: true };
      const result = await publishLocalSanctumAssets([mediaId]);
      return result?.failures?.some(failure => failure.mediaId === mediaId) ? { ok: false, error: result.failures.find(failure => failure.mediaId === mediaId).error } : { ok: !result?.skipped };
    },
    remove: (id, userId) => withDesktopMediaLock(id, () => currentUser?.id !== userId ? { ok: false } : (db.books[id] || db.manhwa?.[id]) ? { ok: true, stale: true } : sanctumSync.removeLibraryItem(id)),
    onError: error => setSyncStatus('offline', error.message),
  });
  desktopMirror.observe();
  clearTimeout(desktopMirrorTimer);
  desktopMirrorTimer = setTimeout(() => void desktopMirror.flush().then(() => {
    const pending = desktopMirror.pending();
    setSyncStatus(pending.length || offlineQueue.length ? 'offline' : 'synced', pending[0]?.error || '');
  }).catch(error => setSyncStatus('offline', error.message)), 1000);
}

function reportMediaPublication(mediaId, progress) {
  publicationEvents.emit(String(mediaId), progress);
  setSyncStatus('syncing', progress.message || 'Publishing library changes…');
}

async function finishDesktopMutation(mediaId, onProgress = () => {}) {
  if (!currentUser || !supabase) return { synced: false, localOnly: true };
  const owner = currentUser.id;
  publicationEvents.on(String(mediaId), onProgress);
  try {
    scheduleDesktopMirror();
    clearTimeout(desktopMirrorTimer);
    await desktopMirror.flush();
    if (currentUser?.id !== owner) return { synced: false, queued: true, error: 'Account changed during sync.' };
    const item = db.books[mediaId] || db.manhwa?.[mediaId], row = desktopMirror.state?.[owner]?.[mediaId];
    if (!item) return { synced: false, error: 'This title was removed during sync.' };
    const queued = Boolean(item.cloudSource?.localContentDirty || item.cloudSyncPending || row?.desired !== row?.published);
    return { synced: !queued, queued, error: queued ? row?.error || item.cloudSyncError || 'Library changes are waiting to sync.' : null };
  } catch (error) { return { synced: false, queued: true, error: error.message }; }
  finally { clearTimeout(desktopMirrorTimer); publicationEvents.off(String(mediaId), onProgress); }
}

function mediaArtwork(mediaId) {
  return db.artwork?.[currentUser?.id || 'local']?.[mediaId] || {};
}

function storeMediaArtwork(mediaId, slot, value, userId = currentUser?.id || 'local') {
  db.artwork ||= {};
  db.artwork[userId] ||= {};
  db.artwork[userId][mediaId] ||= {};
  db.artwork[userId][mediaId][slot] = value;
  saveDb();
}

async function syncArtwork(op) {
  if (op.userId !== currentUser?.id) return { ok: false, error: 'Artwork belongs to another account.' };
  // Probe before uploading; absent v2 remains queued, never reported as synced.
  const { error } = await supabase.from('sanctum_artwork').select('slot,storage_provider,bucket_id').limit(1);
  if (error) throw new Error(`${error.message}. Install sanctum_s3_media_v3.sql before syncing artwork.`);
  await sanctumSync.ensureMediaAndLibrary(sanctumSync.normalizeOperation(op));
  let objectPath = null;
  let bucketId = null;
  if (op.localPath) {
    objectPath = `${op.userId}/${op.mediaId}/artwork/${op.slot}/${op.revision}${path.extname(op.localPath)}`;
    const published = await uploadSanctumFileToS3(op.localPath, objectPath, op.mimeType);
    bucketId = published.bucketId;
  }
  const result = await sanctumSync.pushArtwork({
    ...op,
    objectPath,
    storageProvider: objectPath ? 's3' : null,
    bucketId,
  });
  const current = mediaArtwork(op.mediaId)[op.slot];
  if (current?.updatedAt === op.updatedAt) {
    storeMediaArtwork(op.mediaId, op.slot, { ...current, path: objectPath, storageProvider: objectPath ? 's3' : null, bucketId });
  }
  return result;
}

function normalizedMediaPath(value) {
  if (!value) return '';
  try { return path.resolve(String(value)).replace(/[\\/]+$/, '').toLowerCase(); }
  catch { return String(value).trim().toLowerCase(); }
}

function localBookIdentity(book = {}) {
  const kind = inferMediaKind(book);
  const sourcePath = kind === 'book'
    ? (book.epubPath || book.epubKey || '')
    : (book.folderPath || '');
  const normalizedPath = normalizedMediaPath(sourcePath);
  return normalizedPath ? `${kind}:path:${normalizedPath}` : null;
}

function reconcileDuplicateLocalBooks() {
  const groups = new Map();
  for (const [id, book] of Object.entries(db?.books || {})) {
    const identity = localBookIdentity(book);
    if (!identity) continue;
    const group = groups.get(identity) || [];
    group.push([id, book]);
    groups.set(identity, group);
  }
  const removed = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort((left, right) => {
      const leftTime = Date.parse(left[1].addedAt || '') || Number.MAX_SAFE_INTEGER;
      const rightTime = Date.parse(right[1].addedAt || '') || Number.MAX_SAFE_INTEGER;
      return leftTime - rightTime;
    });
    const [keeperId, keeper] = group[0];
    for (const [duplicateId, duplicate] of group.slice(1)) {
      const keeperPlayback = db.playback?.[keeperId];
      const duplicatePlayback = db.playback?.[duplicateId];
      if (!keeperPlayback || (Date.parse(duplicatePlayback?.updatedAt || '') || 0) > (Date.parse(keeperPlayback?.updatedAt || '') || 0)) {
        if (duplicatePlayback) db.playback[keeperId] = duplicatePlayback;
      }
      if ((!keeper.coverPath || !fs.existsSync(keeper.coverPath)) && duplicate.coverPath) keeper.coverPath = duplicate.coverPath;
      if ((!keeper.chapters?.length || keeper.chapters.length < (duplicate.chapters?.length || 0)) && duplicate.chapters?.length) {
        keeper.chapters = duplicate.chapters;
        keeper.chapterCount = duplicate.chapterCount || duplicate.chapters.length;
      }
      for (const collection of Object.values(db.collections || {})) {
        if (!Array.isArray(collection?.bookIds)) continue;
        collection.bookIds = [...new Set(collection.bookIds.map(id => String(id) === String(duplicateId) ? keeperId : id))];
      }
      delete db.books[duplicateId];
      delete db.playback[duplicateId];
      delete db.bookmarks[duplicateId];
      removed.push(duplicateId);
    }
  }
  if (removed.length) saveDb();
  return removed;
}

async function cleanupDuplicateCloudMedia(mediaIds = []) {
  if (!currentUser || !supabase || !mediaIds.length) return { removed: 0 };
  let removed = 0;
  for (const mediaId of [...new Set(mediaIds.map(String))]) {
    const { data: media } = await supabase.from('sanctum_media')
      .select('id,owner_id').eq('id', mediaId).maybeSingle();
    if (!media || media.owner_id !== currentUser.id) continue;
    const { data: assets, error: assetReadError } = await supabase.from('sanctum_assets')
      .select('bucket_id,object_path').eq('user_id', currentUser.id).eq('media_id', mediaId);
    if (assetReadError) throw assetReadError;
    const byBucket = new Map();
    for (const asset of assets || []) {
      const paths = byBucket.get(asset.bucket_id) || [];
      paths.push(asset.object_path);
      byBucket.set(asset.bucket_id, paths);
    }
    for (const [bucket, objectPaths] of byBucket) await removeStoredObjects(bucket, objectPaths);
    const { error } = await supabase.from('sanctum_media')
      .delete().eq('id', mediaId).eq('owner_id', currentUser.id);
    if (error) throw error;
    removed += 1;
  }
  return { removed };
}

async function remapForeignOwnedAudiobooks() {
  if (!currentUser || !supabase) return { skipped: true };
  const candidates = Object.entries(db.books || {})
    .filter(([, book]) => book.adoptedBySanctum || book.recoveredBySanctum);
  if (!candidates.length) return { ok: true, remapped: 0 };
  const ids = candidates.map(([mediaId]) => mediaId);
  const { data, error } = await supabase.from('sanctum_media')
    .select('id,owner_id').in('id', ids);
  if (error) throw error;
  const foreignIds = new Set((data || [])
    .filter(row => row.owner_id !== currentUser.id)
    .map(row => String(row.id)));
  let remapped = 0;
  for (const [oldId, book] of candidates) {
    if (!foreignIds.has(oldId)) continue;
    const newId = crypto.randomUUID();
    delete db.books[oldId];
    db.books[newId] = { ...book, id: newId, sourceCatalogId: null, catalogId: null };
    if (db.playback?.[oldId]) {
      db.playback[newId] = db.playback[oldId];
      delete db.playback[oldId];
    }
    await supabase.from('sanctum_library')
      .delete().eq('user_id', currentUser.id).eq('media_id', oldId);
    remapped += 1;
  }
  if (remapped) saveDb();
  return { ok: true, remapped };
}

async function recoverHollowRemoteAudiobooks() {
  if (!currentUser || !supabase) return { skipped: true };
  const { data: memberships, error: membershipError } = await supabase.from('sanctum_library')
    .select('media_id').eq('user_id', currentUser.id).is('deleted_at', null);
  if (membershipError) throw membershipError;
  const ids = (memberships || []).map(row => String(row.media_id));
  if (!ids.length) return { ok: true, recovered: 0 };
  const { data: media, error: mediaError } = await supabase.from('sanctum_media')
    .select('id,title,creator,kind').in('id', ids).eq('kind', 'audiobook');
  if (mediaError) throw mediaError;
  const downloads = app.getPath('downloads');
  const folders = fs.existsSync(downloads)
    ? fs.readdirSync(downloads, { withFileTypes: true }).filter(entry => entry.isDirectory())
    : [];
  const normalize = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const audioExtensions = new Set(['.mp3', '.m4a', '.m4b', '.aac', '.ogg', '.wav', '.flac', '.opus']);
  const imageExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp']);
  let recovered = 0;
  for (const item of media || []) {
    if (db.books?.[item.id]) continue;
    const titleKey = normalize(item.title);
    const match = folders.find(entry => {
      const folderKey = normalize(entry.name);
      return titleKey && (folderKey.includes(titleKey) || titleKey.includes(folderKey));
    });
    if (!match) continue;
    const folderPath = path.join(downloads, match.name);
    const files = fs.readdirSync(folderPath, { withFileTypes: true })
      .filter(entry => entry.isFile()).map(entry => path.join(folderPath, entry.name));
    const audioFiles = files.filter(file => audioExtensions.has(path.extname(file).toLowerCase()))
      .sort((a, b) => path.basename(a).localeCompare(path.basename(b), undefined, { numeric: true }));
    if (!audioFiles.length) continue;
    const coverPath = files.find(file => imageExtensions.has(path.extname(file).toLowerCase())) || null;
    db.books[item.id] = {
      id: item.id,
      title: item.title,
      author: item.creator || '',
      folderPath,
      coverPath,
      mediaType: 'audiobook',
      chapterCount: audioFiles.length,
      chapters: audioFiles.map((filepath, index) => ({
        id: index,
        filepath,
        filename: path.basename(filepath),
        title: `Chapter ${String(index + 1).padStart(3, '0')}`,
        duration: 0,
      })),
      addedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      recoveredBySanctum: true,
    };
    recovered += 1;
  }
  if (recovered) saveDb();
  return { ok: true, recovered };
}

function screenConfigPath() {
  return path.join(app.getPath('userData'), 'screen-config.json');
}

function loadScreenConfig() {
  try {
    if (fs.existsSync(screenConfigPath())) {
      const parsed = JSON.parse(fs.readFileSync(screenConfigPath(), 'utf8'));
      return { omdbApiKey: String(parsed?.omdbApiKey || '').trim() };
    }
  } catch {}
  return { omdbApiKey: String(process.env.OMDB_API_KEY || '').trim() };
}

function saveScreenConfig(config = {}) {
  const payload = { omdbApiKey: String(config.omdbApiKey || '').trim() };
  safeWriteJsonAtomic(screenConfigPath(), payload);
  return payload;
}

function normalizeOmdbRecord(record = {}) {
  const imdbId = String(record.imdbID || record.imdbId || '').trim();
  const type = String(record.Type || record.type || '').toLowerCase();
  const kind = type === 'series' ? 'show' : 'movie';
  const poster = record.Poster && record.Poster !== 'N/A' ? record.Poster : (record.poster || null);
  const value = key => {
    const raw = record[key] ?? record[key.charAt(0).toLowerCase() + key.slice(1)];
    return raw && raw !== 'N/A' ? String(raw) : '';
  };
  return {
    id: imdbId ? `omdb:${imdbId}` : `screen:${crypto.randomUUID()}`,
    imdbId,
    kind,
    title: value('Title') || 'Untitled',
    year: value('Year'),
    rated: value('Rated'),
    released: value('Released'),
    runtime: value('Runtime'),
    genre: value('Genre'),
    director: value('Director'),
    writer: value('Writer'),
    actors: value('Actors'),
    plot: value('Plot'),
    language: value('Language'),
    country: value('Country'),
    awards: value('Awards'),
    imdbRating: value('imdbRating'),
    imdbVotes: value('imdbVotes'),
    totalSeasons: Math.max(0, Number(record.totalSeasons) || 0),
    poster,
    addedAt: record.addedAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

async function omdbRequest(params = {}, keyOverride = '') {
  const apiKey = String(keyOverride || loadScreenConfig().omdbApiKey || '').trim();
  if (!apiKey) {
    const error = new Error('OMDb API key required.');
    error.code = 'OMDB_KEY_REQUIRED';
    throw error;
  }
  const query = new URLSearchParams({ apikey: apiKey, r: 'json', ...params });
  const response = await fetch(`https://www.omdbapi.com/?${query}`, {
    signal: AbortSignal.timeout(12000),
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`OMDb returned HTTP ${response.status}.`);
  const data = await response.json();
  if (String(data.Response).toLowerCase() === 'false') {
    const error = new Error(String(data.Error || 'OMDb could not complete the request.'));
    if (/api key/i.test(error.message)) error.code = 'OMDB_KEY_INVALID';
    throw error;
  }
  return data;
}

function screenSyncOperation(record) {
  return {
    type: 'library_item',
    mediaId: record.id,
    mediaKind: record.kind,
    mediaTitle: record.title,
    creator: record.director || record.writer || '',
    description: record.plot || '',
    coverPath: record.poster || null,
    externalIds: { imdb: record.imdbId || null },
    updatedAt: record.updatedAt || record.addedAt || new Date().toISOString(),
    metadata: {
      source: 'omdb',
      year: record.year || '',
      rated: record.rated || '',
      released: record.released || '',
      runtime: record.runtime || '',
      genre: record.genre || '',
      director: record.director || '',
      writer: record.writer || '',
      actors: record.actors || '',
      language: record.language || '',
      country: record.country || '',
      awards: record.awards || '',
      imdbRating: record.imdbRating || '',
      imdbVotes: record.imdbVotes || '',
      totalSeasons: Math.max(0, Number(record.totalSeasons) || 0),
    },
  };
}

function screenRecordFromCloud(media = {}, existing = {}) {
  const metadata = media.metadata && typeof media.metadata === 'object' ? media.metadata : {};
  return {
    ...existing,
    id: String(media.id),
    imdbId: media.external_ids?.imdb || existing.imdbId || '',
    kind: media.kind === 'show' ? 'show' : 'movie',
    title: media.title || existing.title || 'Untitled',
    year: metadata.year || existing.year || '',
    rated: metadata.rated || existing.rated || '',
    released: metadata.released || existing.released || '',
    runtime: metadata.runtime || existing.runtime || '',
    genre: metadata.genre || existing.genre || '',
    director: metadata.director || media.creator || existing.director || '',
    writer: metadata.writer || existing.writer || '',
    actors: metadata.actors || existing.actors || '',
    plot: media.description || existing.plot || '',
    language: metadata.language || existing.language || '',
    country: metadata.country || existing.country || '',
    awards: metadata.awards || existing.awards || '',
    imdbRating: metadata.imdbRating || existing.imdbRating || '',
    imdbVotes: metadata.imdbVotes || existing.imdbVotes || '',
    totalSeasons: Math.max(0, Number(metadata.totalSeasons ?? existing.totalSeasons) || 0),
    poster: media.cover_path || existing.poster || null,
    addedAt: existing.addedAt || media.created_at || new Date().toISOString(),
    updatedAt: media.updated_at || existing.updatedAt || new Date().toISOString(),
  };
}

function parseScreenUnit(filePath, media, ordinal) {
  const filename = path.basename(filePath);
  const stem = path.basename(filePath, path.extname(filePath));
  const episodeMatch = stem.match(/\bS(\d{1,2})[ ._-]*E(\d{1,3})\b/i)
    || stem.match(/\b(\d{1,2})x(\d{1,3})\b/i)
    || stem.match(/\bSeason[ ._-]*(\d{1,2})[ ._-]*(?:Episode|Ep)[ ._-]*(\d{1,3})\b/i);
  const seasonNumber = media.kind === 'show' ? Math.max(1, Number(episodeMatch?.[1]) || 1) : null;
  const episodeNumber = media.kind === 'show'
    ? Math.max(1, Number(episodeMatch?.[2]) || ordinal + 1)
    : null;
  const cleanTitle = stem
    .replace(/\bS\d{1,2}[ ._-]*E\d{1,3}\b/ig, '')
    .replace(/\b\d{1,2}x\d{1,3}\b/ig, '')
    .replace(/\b(2160|1080|720|480)p\b/ig, '')
    .replace(/\b(x264|x265|hevc|bluray|web[ ._-]?dl|webrip)\b/ig, '')
    .replace(/[._]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const title = cleanTitle || (media.kind === 'show'
    ? `Episode ${episodeNumber}`
    : media.title);
  const unitId = media.kind === 'show'
    ? `${media.id}:s${String(seasonNumber).padStart(2, '0')}e${String(episodeNumber).padStart(3, '0')}`
    : `${media.id}:feature:${ordinal}`;
  return {
    id: unitId,
    kind: media.kind === 'show' ? 'episode' : 'feature',
    ordinal,
    seasonNumber,
    episodeNumber,
    title,
    filename,
    filepath: filePath,
    extension: path.extname(filePath).slice(1).toLowerCase(),
    byteSize: fs.statSync(filePath).size,
  };
}

function screenUnitsForDevice(mediaId) {
  const download = getDeviceDownload(mediaId);
  const units = Array.isArray(download?.screenUnits) ? download.screenUnits : [];
  return units.filter(unit => unit?.filepath && fs.existsSync(unit.filepath));
}

async function hydrateScreenLibraryFromCloud() {
  if (!currentUser || !sanctumSync || !(await sanctumSync.probe())) return;
  const pulled = await sanctumSync.pull();
  if (!pulled?.ok) return;
  for (const entry of pulled.library || []) {
    const media = entry.media;
    if (!media || (media.kind !== 'movie' && media.kind !== 'show')) continue;
    db.screens[media.id] = screenRecordFromCloud(media, db.screens[media.id] || {});
  }
  saveDb();
}

// ── Device downloads store (per-device, not synced to Supabase) ──────────────

function deviceDownloadsPath() {
  return path.join(app.getPath('userData'), 'device-downloads.json');
}

function loadDeviceDownloads() {
  try {
    const file = deviceDownloadsPath();
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {}
  return {};
}

function saveDeviceDownloads(data) {
  try { fs.writeFileSync(deviceDownloadsPath(), JSON.stringify(data, null, 2)); } catch {}
}

function getDeviceDownload(bookId) {
  return loadDeviceDownloads()[String(bookId)] || null;
}

function setDeviceDownload(bookId, record) {
  const data = loadDeviceDownloads();
  data[String(bookId)] = record;
  saveDeviceDownloads(data);
}

function clearDeviceDownload(bookId) {
  const data = loadDeviceDownloads();
  delete data[String(bookId)];
  saveDeviceDownloads(data);
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function collectionCoverRootDir() {
  return path.join(app.getPath('userData'), 'collection-covers');
}

function normalizeCollectionRecord(collection) {
  return {
    id: collection.id,
    name: collection.name || 'Untitled Collection',
    mediaKind: collection.mediaKind || 'book',
    bookIds: Array.isArray(collection.bookIds) ? collection.bookIds.map(String) : [],
    coverPath: collection.coverPath || null,
    createdAt: collection.createdAt || new Date().toISOString(),
    updatedAt: collection.updatedAt || collection.createdAt || new Date().toISOString(),
  };
}

function migrateCollectionKinds() {
  let changed = false;
  for (const collection of Object.values(db.collections || {})) {
    if (collection.mediaKind) continue;
    const groups = new Map();
    for (const id of collection.bookIds || []) {
      const kind = db.books[id] ? inferMediaKind(db.books[id]) : 'book';
      if (!groups.has(kind)) groups.set(kind, []);
      groups.get(kind).push(id);
    }
    if (!groups.size) groups.set('book', []);
    let first = true;
    for (const [mediaKind, bookIds] of groups) {
      const id = first ? collection.id : crypto.randomUUID();
      db.collections[id] = { ...collection, id, mediaKind, bookIds };
      first = false;
    }
    changed = true;
  }
  if (changed) saveDb();
}

function collectionSort(a, b) {
  return String(a.name || '').localeCompare(String(b.name || '')) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
}

function saveCollectionRecord(collection) {
  const normalized = normalizeCollectionRecord(collection);
  db.collections[normalized.id] = normalized;
  saveDb();
  return normalized;
}

function removeCollectionCoverFile(collection) {
  const target = collection?.coverPath;
  if (!target || Object.values(db.collections || {}).some(other => other.id !== collection.id && other.coverPath === target)) return;
  try { if (fs.existsSync(target)) fs.unlinkSync(target); } catch {}
}

function managedLibraryRootDir() {
  return path.join(app.getPath('userData'), 'library');
}

function managedCatalogBookDir(bookId) {
  return path.join(managedLibraryRootDir(), String(bookId));
}

function catalogDownloadDir(bookId) {
  return path.join(app.getPath('userData'), 'Downloads', String(bookId));
}

function isPathInside(root, target) {
  try {
    const rel = path.relative(path.resolve(root), path.resolve(target));
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  } catch {
    return false;
  }
}

function isManagedCatalogBook(book, expectedBookId = null) {
  if (!book?.managedFolder) return false;
  const catalogId = String(book.sourceCatalogId || book.catalogId || book.id || '');
  if (!catalogId) return false;
  if (expectedBookId != null && catalogId !== String(expectedBookId)) return false;
  return isPathInside(managedLibraryRootDir(), book.folderPath || managedCatalogBookDir(catalogId));
}

function cleanupManagedCatalogBookFiles(bookId, book = db?.books?.[bookId]) {
  const managedDir = managedCatalogBookDir(bookId);
  if (fs.existsSync(managedDir) && isPathInside(managedLibraryRootDir(), managedDir)) {
    try { fs.rmSync(managedDir, { recursive: true, force: true }); } catch {}
  }

  const epubPath = path.join(app.getPath('userData'), 'epubs', `${bookId}.epub`);
  const epubCache = path.join(app.getPath('userData'), 'epub-cache', `${bookId}.json`);
  try { if (fs.existsSync(epubPath)) fs.unlinkSync(epubPath); } catch {}
  try { if (fs.existsSync(epubCache)) fs.unlinkSync(epubCache); } catch {}
}

function flushLocalMediaCleanup() {
  const file = path.join(app.getPath('userData'), 'local-media-deletions.json');
  const pending = safeReadJson(file, {});
  for (const [key, task] of Object.entries(pending)) {
    try {
      require('./src/main/library-cleanup').cleanupLibraryFiles({ ...task, directory: app.getPath('userData'),
        others: Object.values({ ...db.books, ...db.manhwa }).filter(item => item.id !== task.mediaId) });
      delete pending[key];
    } catch (error) { task.error = error.message; }
  }
  if (Object.keys(pending).length || fs.existsSync(file)) safeWriteJsonAtomic(file, pending);
}

function deleteBookRecord(bookId, { cleanupManaged = false, remote = false } = {}) {
  const book = db.books[bookId] || db.manhwa?.[bookId];
  if (cleanupManaged && book) {
    cloudMediaCache?.invalidate(book);
    const file = path.join(app.getPath('userData'), 'local-media-deletions.json');
    const pending = safeReadJson(file, {});
    const userId = book.cloudSource?.userId || currentUser?.id || 'local';
    pending[`${userId}:${bookId}`] = { mediaId: bookId, userId, item: book, artwork: mediaArtwork(bookId) };
    safeWriteJsonAtomic(file, pending);
  }
  delete db.books[bookId];
  if (db.manhwa) delete db.manhwa[bookId];
  delete db.playback[bookId];
  delete db.bookmarks[bookId];
  for (const filename of ['epub-reading-pos.json', 'epub-reader-state.json', 'manhwa-reader-state.json']) {
    const file = path.join(app.getPath('userData'), filename);
    const data = safeReadJson(file, {});
    let changed = false;
    for (const userState of Object.values(data || {})) {
      if (!userState || typeof userState !== 'object' || !(bookId in userState)) continue;
      delete userState[bookId];
      changed = true;
    }
    if (changed) {
      try { fs.writeFileSync(file, JSON.stringify(data), 'utf8'); } catch {}
    }
  }
  clearDeviceDownload(bookId);
  for (const account of Object.values(db.artwork || {})) delete account[bookId];
  offlineQueue = offlineQueue.filter(op => String(op.mediaId || op.bookId) !== String(bookId) || op.type === 'media_cleanup');
  saveQueue();
  for (const [collectionId, collection] of Object.entries(db.collections || {})) {
    if (!Array.isArray(collection?.bookIds)) continue;
    db.collections[collectionId].bookIds = collection.bookIds.filter(id => String(id) !== String(bookId));
  }
  saveDb();
  if (!remote) {
    // Persist intent before starting the network request, including app shutdown.
    enqueueOfflineOperation({ type: 'library_remove', mediaId: bookId });
    void flushQueue();
  }
  return true;
}

function safeReadJson(file, fallback = null) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function safeReadText(file, fallback = null) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return fallback;
  }
}

function safeWriteJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8');
}

function safeWriteJsonAtomic(file, value) {
  ensureDir(path.dirname(file));
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(temporary, file);
}

function transcriptRootDir() {
  return path.join(app.getPath('userData'), 'transcripts');
}

function transcriptCachePaths(bookId) {
  const dir = path.join(transcriptRootDir(), String(bookId));
  return {
    dir,
    transcript: path.join(dir, 'transcript.txt'),
    words: path.join(dir, 'words.json'),
    alignment: path.join(dir, 'alignment.json'),
    meta: path.join(dir, 'meta.json'),
    temp: path.join(dir, '.tmp'),
  };
}

function legacyTranscriptPaths(bookId) {
  const root = transcriptRootDir();
  return {
    transcript: path.join(root, `${bookId}_full.txt`),
    words: path.join(root, `${bookId}_words.json`),
  };
}

function statSignature(file) {
  try {
    const st = fs.statSync(file);
    return {
      path: path.resolve(file),
      size: st.size,
      mtimeMs: Math.round(st.mtimeMs),
    };
  } catch {
    return {
      path: path.resolve(file),
      missing: true,
    };
  }
}

function audioInvalidationSignature(book) {
  const hash = crypto.createHash('sha1');
  hash.update(JSON.stringify({
    bookId: book?.id || null,
    chapterCount: book?.chapterCount || book?.chapters?.length || 0,
    chapters: (book?.chapters || []).map((ch, i) => ({
      index: i,
      title: ch?.title || '',
      file: statSignature(ch?.filepath || ''),
    })),
  }));
  return hash.digest('hex');
}

function epubInvalidationSignature(book) {
  if (!book?.epubPath && !book?.epubKey) return null;
  const hash = crypto.createHash('sha1');
  hash.update(JSON.stringify({
    epubPath: book?.epubPath ? statSignature(book.epubPath) : null,
    epubKey: book?.epubKey || null,
  }));
  return hash.digest('hex');
}

function orderedChapterFilenames(chapters = []) {
  return (chapters || []).map(ch => String(ch?.filename || '').trim()).filter(Boolean);
}

function catalogStructureHashFromParts({ s3Prefix = null, chapterCount = 0, filenames = [] } = {}) {
  const raw = JSON.stringify({
    s3Prefix: s3Prefix || '',
    chapterCount: Number(chapterCount) || 0,
    filenames: filenames.map(name => String(name || '').trim()),
  });
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `struct-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function catalogStructurePayload({ s3Prefix = null, chapters = [], chapterCount = null, updatedAt = null } = {}) {
  const normalizedChapters = (chapters || []).map((chapter, index) => ({
    filename: String(chapter?.filename || '').trim(),
    title: String(chapter?.title || chapterTitle(chapter?.filename || `Chapter ${index + 1}`)),
    duration: normalizeOptionalNumber(chapter?.duration) ?? 0,
  })).filter(chapter => chapter.filename);
  const normalizedChapterCount = normalizeOptionalNumber(chapterCount) ?? normalizedChapters.length;
  return {
    updatedAt: updatedAt || new Date().toISOString(),
    s3Prefix: s3Prefix || null,
    chapterCount: normalizedChapterCount,
    chapters: normalizedChapters,
    filenames: orderedChapterFilenames(normalizedChapters),
    structureHash: catalogStructureHashFromParts({
      s3Prefix,
      chapterCount: normalizedChapterCount,
      filenames: orderedChapterFilenames(normalizedChapters),
    }),
  };
}

function catalogStructureFromRow(row = {}) {
  const payload = catalogStructurePayload({
    s3Prefix: row?.s3_prefix || row?.s3Prefix || null,
    chapterCount: row?.chapter_count ?? row?.chapterCount ?? null,
    chapters: row?.chapters || [],
    updatedAt: row?.updated_at || row?.updatedAt || null,
  });
  return {
    ...payload,
    structureHash: row?.structure_hash || row?.structureHash || payload.structureHash,
  };
}

function catalogDownloadRecordIsCurrent(record, catalogRow) {
  if (!record || !catalogRow) return false;
  const structure = catalogStructureFromRow(catalogRow);
  const storedFilenames = (record.chapter_filenames || []).map(name => String(name || '').trim()).filter(Boolean);
  return !!record.local_path
    && (record.structure_hash || null) === (structure.structureHash || null)
    && (record.s3_prefix || null) === (structure.s3Prefix || null)
    && Number(record.chapter_count || 0) === Number(structure.chapterCount || 0)
    && storedFilenames.length === structure.filenames.length
    && storedFilenames.every((filename, index) => filename === structure.filenames[index]);
}

function buildSmartSyncMeta(book, overrides = {}) {
  const now = new Date().toISOString();
  return {
    bookId: book.id,
    audioSignature: audioInvalidationSignature(book),
    epubSignature: epubInvalidationSignature(book),
    model: SMART_SYNC_MODEL,
    modelName: SMART_SYNC_MODEL,
    algorithmVersion: SMART_SYNC_ALGORITHM_VERSION,
    createdAt: overrides.createdAt || now,
    updatedAt: overrides.updatedAt || now,
    transcriptComplete: false,
    alignmentComplete: false,
    alignmentStatus: 'pending',
    ...overrides,
  };
}

function moveIfPossible(src, dest) {
  if (!fs.existsSync(src)) return false;
  if (fs.existsSync(dest)) return true;
  try {
    fs.renameSync(src, dest);
    return true;
  } catch {
    try {
      fs.copyFileSync(src, dest);
      return true;
    } catch {
      return false;
    }
  }
}

function migrateLegacyTranscriptCache(book) {
  const bookId = book?.id || book;
  const paths = transcriptCachePaths(bookId);
  const legacy = legacyTranscriptPaths(bookId);
  const legacyExists = fs.existsSync(legacy.transcript) || fs.existsSync(legacy.words);
  if (!legacyExists) return false;

  ensureDir(transcriptRootDir());
  ensureDir(paths.dir);

  const movedTranscript = moveIfPossible(legacy.transcript, paths.transcript);
  const movedWords = moveIfPossible(legacy.words, paths.words);
  const transcriptExists = fs.existsSync(paths.transcript);
  const wordsExists = fs.existsSync(paths.words);
  if (!transcriptExists && !wordsExists) return false;

  if (!fs.existsSync(paths.alignment)) {
    safeWriteJson(paths.alignment, {
      status: 'stub',
      version: SMART_SYNC_ALIGNMENT_VERSION,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      segments: [],
    });
  }

  const meta = safeReadJson(paths.meta) || buildSmartSyncMeta(
    typeof book === 'object' ? book : { id: bookId, chapters: [] },
    {
      transcriptComplete: transcriptExists || wordsExists,
      alignmentComplete: false,
      alignmentStatus: 'stub',
    }
  );
  safeWriteJson(paths.meta, meta);

  if (movedTranscript && fs.existsSync(legacy.transcript)) {
    try { fs.unlinkSync(legacy.transcript); } catch {}
  }
  if (movedWords && fs.existsSync(legacy.words)) {
    try { fs.unlinkSync(legacy.words); } catch {}
  }
  return true;
}

function readTranscriptCache(book) {
  migrateLegacyTranscriptCache(book);
  const paths = transcriptCachePaths(book.id);
  return {
    paths,
    transcript: safeReadText(paths.transcript),
    words: safeReadJson(paths.words),
    alignment: safeReadJson(paths.alignment),
    meta: safeReadJson(paths.meta),
  };
}

function isSmartSyncCacheValid(book, cache) {
  const meta = cache?.meta;
  if (!meta) return false;
  if (!meta.transcriptComplete) return false;
  if (!cache.transcript && !cache.words) return false;
  if ((meta.bookId || '') !== String(book.id)) return false;
  if ((meta.audioSignature || '') !== audioInvalidationSignature(book)) return false;
  if ((meta.epubSignature || null) !== epubInvalidationSignature(book)) return false;
  if ((meta.modelName || '') !== SMART_SYNC_MODEL) return false;
  if ((meta.algorithmVersion || '') !== SMART_SYNC_ALGORITHM_VERSION) return false;
  return true;
}

function publicJobState(job) {
  if (!job) return null;
  return {
    bookId: job.bookId,
    status: job.status,
    stage: job.stage,
    progress: job.progress,
    startedAt: job.startedAt,
    updatedAt: job.updatedAt,
    error: job.error || null,
    pid: job.pid || null,
    cacheHit: !!job.cacheHit,
  };
}

const chapterAnalyzers = new Map();
async function analyzeAudioChapters(bookId, options, event) {
  const resolved = await resolveAudioBook(bookId, { requireSingleFile: true });
  if (resolved.error) return { error: resolved.error };
  const book = resolved.book, owner = currentUser?.id, revision = book.cloudSource?.revision;
  let analyzer = chapterAnalyzers.get(bookId);
  if (!analyzer) {
    analyzer = new (require('./src/main/chapter-analysis').ChapterAnalyzer)({ directory: path.join(managedCatalogBookDir(bookId), 'analysis') });
    chapterAnalyzers.set(bookId, analyzer);
  }
  event.sender.send('split:progress', { type: 'detecting', message: 'Reading chapter markers and analyzing pauses…' });
  try {
    const result = await analyzer.analyze(book.chapters[0].filepath, { ...options,
      onProgress: progress => event.sender.send('split:progress', { type: 'detecting', ...progress }) });
    if (book.cloudSource && (currentUser?.id !== owner || db.books[bookId]?.cloudSource?.revision !== revision)) throw Error('The title changed during analysis. Please reopen it.');
    return result;
  } catch (error) { return { error: error.message }; }
}

async function resolveAudioBook(bookId, { requireSingleFile = false } = {}) {
  const localBook = db.books[bookId];
  if (localBook) {
    if (localBook.cloudSource && localBook.cloudSource.userId !== currentUser?.id) return { error: 'Connect the matching account to analyze this title.' };
    if (requireSingleFile && localBook.chapters?.length !== 1) {
      return { error: 'Book must have exactly one file' };
    }
    if (localBook.cloudSource && localBook.chapters?.some(chapter => !chapter.filepath || !fs.existsSync(chapter.filepath))) {
      try {
        const owner = currentUser?.id, revision = localBook.cloudSource.revision;
        const chapters = [];
        for (const [index, chapter] of localBook.chapters.entries()) {
          const filepath = chapter.filepath && fs.existsSync(chapter.filepath) ? chapter.filepath : await desktopCloudMedia().chapter(localBook, index);
          if (currentUser?.id !== owner || !db.books[bookId] || db.books[bookId].cloudSource?.revision !== revision) throw Error('The title changed or was deleted while preparing audio. Please reopen it.');
          chapters.push({ ...chapter, filepath, filename: path.basename(filepath) });
        }
        return { book: { ...localBook, chapters }, source: 'library' };
      } catch (error) { return { error: error.message || 'Could not prepare cloud audio.' }; }
    }
    return { book: localBook, source: 'library' };
  }

  const download = getDeviceDownload(bookId);
  const localPath = download?.local_path;
  if (!localPath || !fs.existsSync(localPath)) {
    return { error: 'Book not found' };
  }

  if (!supabase) {
    return { error: 'Catalog metadata unavailable' };
  }

  let catBook;
  try {
    const { data, error } = await supabase
      .from('catalog')
      .select('*')
      .eq('id', bookId)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('Catalog book not found');
    catBook = data;
  } catch (error) {
    return { error: error.message || 'Catalog book not found' };
  }

  const chapters = (catBook.chapters || []).map((ch, i) => ({
    id: i,
    filename: ch.filename,
    filepath: path.join(localPath, ch.filename),
    title: ch.title || `Chapter ${i + 1}`,
    duration: ch.duration || 0,
  }));

  if (requireSingleFile && chapters.length !== 1) {
    return { error: 'Book must have exactly one file' };
  }

  return {
    source: 'catalog-download',
    book: {
      id: catBook.id,
      title: catBook.title,
      author: catBook.author || '',
      folderPath: localPath,
      localPath,
      chapterCount: catBook.chapter_count || chapters.length,
      chapters,
      sourceCatalogId: catBook.id,
      isCatalog: true,
      downloadedLocally: true,
    },
    catalog: catBook,
    download,
  };
}

function sendTranscribeProgress(payload) {
  mainWindow?.webContents.send('transcribe:progress', {
    timestamp: new Date().toISOString(),
    ...payload,
  });
}

function updateSmartSyncJob(job, patch = {}) {
  Object.assign(job, patch, { updatedAt: new Date().toISOString() });
  smartSyncJobs.set(job.bookId, job);
  if (patch.event) {
    sendTranscribeProgress({
      bookId: job.bookId,
      event: patch.event,
      status: job.status,
      stage: job.stage,
      progress: job.progress || null,
      error: job.error || null,
      payload: patch.payload || null,
    });
  }
  return job;
}

// ── Debug logging ─────────────────────────────────────────────────────────────

const LOG_TAG = '[Sanctum]';
let _logStream = null;
function _getLogStream() {
  if (_logStream) return _logStream;
  try {
    const logPath = path.join(app.getPath('userData'), 'sanctum-debug.log');
    _logStream = fs.createWriteStream(logPath, { flags: 'a' });
  } catch {}
  return _logStream;
}
function dbg(...args) {
  const line = `${new Date().toISOString()} ${LOG_TAG} ${args.map(a => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ')}`;
  console.log(line);
  try { _getLogStream()?.write(line + '\n'); } catch {}
}

// ── Supabase helpers ──────────────────────────────────────────────────────────

function initSupabase() {
  try {
    const { createClient } = require('@supabase/supabase-js');
    supabase = createClient(SUPABASE_URL, SUPABASE_ANON, { auth: { persistSession: false, autoRefreshToken: true } });
    supabase.auth.onAuthStateChange((event, session) => {
      if (session && ['SIGNED_IN', 'TOKEN_REFRESHED'].includes(event)) saveSession(session);
    });
  } catch (e) { console.error('Supabase init failed:', e); }
}

function sessionFilePath()   { return path.join(app.getPath('userData'), 'auth-session.json'); }
function queueFilePath()     { return path.join(app.getPath('userData'), 'sync-queue.json'); }
function deviceFilePath()    { return path.join(app.getPath('userData'), 'sanctum-device.json'); }

const COMMENT_TEXT_COLUMNS = ['comment_text', 'text', 'content', 'body', 'comment'];
const REPLY_TEXT_COLUMNS = ['reply_text', 'text', 'content', 'body', 'reply'];
const COMMENT_SELECTION_COLUMNS = [
  { text: 'selected_text', chapter: 'epub_chapter_index', paragraph: 'epub_paragraph_index' },
  { text: 'epub_selected_text', chapter: 'epub_chapter_index', paragraph: 'epub_paragraph_index' },
  { text: 'selection_text', chapter: 'selection_chapter_index', paragraph: 'selection_paragraph_index' },
];

function saveSession(session) {
  try {
    fs.writeFileSync(sessionFilePath(), JSON.stringify({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    }), 'utf8');
  } catch {}
}

function clearSession() {
  try { if (fs.existsSync(sessionFilePath())) fs.unlinkSync(sessionFilePath()); } catch {}
}

async function loadSession() {
  if (!supabase) return null;
  try {
    if (!fs.existsSync(sessionFilePath())) {
      dbg('loadSession: no saved session file');
      return null;
    }
    const { access_token, refresh_token } = JSON.parse(fs.readFileSync(sessionFilePath(), 'utf8'));
    const { data, error } = await supabase.auth.setSession({ access_token, refresh_token });
    if (error || !data?.session) {
      dbg('loadSession: session restore failed -', error?.message);
      clearSession();
      return null;
    }
    currentUser = await hydrateAuthUser(data.session.user);
    dbg('loadSession: restored session | userId =', currentUser?.id, '| username =', currentUser?.username);
    saveSession(data.session);
    fetchAndCacheS3Config().catch(() => {});
    return data.session;
  } catch (e) {
    dbg('loadSession: exception -', e.message);
    clearSession();
    return null;
  }
}

function normalizeUsername(value) {
  return String(value || '').trim();
}

function validateUsername(value) {
  const username = normalizeUsername(value);
  if (!username) return { error: 'Username is required.' };
  if (username.length < 3) return { error: 'Username must be at least 3 characters.' };
  if (username.length > 32) return { error: 'Username must be 32 characters or fewer.' };
  if (!/^[A-Za-z0-9._-]+$/.test(username)) {
    return { error: 'Username can only use letters, numbers, dots, underscores, and hyphens.' };
  }
  return { value: username };
}

function usernameFromEmail(email) {
  const local = String(email || 'user').split('@')[0] || 'user';
  const sanitized = local.replace(/[^A-Za-z0-9._-]+/g, '').slice(0, 24);
  return sanitized || 'user';
}

function internalEmailForUsername(username) {
  return `${String(username || '').toLowerCase()}@grimoire.local`;
}

function publicUser(user = currentUser) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    username: user.username || usernameFromEmail(user.email),
  };
}

async function getUserProfileByUserId(userId) {
  if (!supabase || !userId) return null;
  const { data, error } = await supabase
    .from('user_profiles')
    .select('id, email, username')
    .eq('id', userId)
    .limit(1);
  if (error) throw new Error(error.message);
  return data?.[0] || null;
}

async function getUserProfileByUsername(username) {
  if (!supabase || !username) return null;
  const { value, error: usernameError } = validateUsername(username);
  if (usernameError) return null;

  const direct = await supabase
    .from('user_profiles')
    .select('id, email, username')
    .ilike('username', value)
    .limit(1);
  if (direct.error) throw new Error(direct.error.message);
  if (direct.data?.[0]) return direct.data[0];

  const legacy = await supabase
    .from('user_profiles')
    .select('id, email, username')
    .ilike('email', `${value}@%`)
    .limit(1);
  if (legacy.error) throw new Error(legacy.error.message);
  return legacy.data?.[0] || null;
}

async function ensureUniqueUsername(baseUsername, excludeUserId = null) {
  const seed = normalizeUsername(baseUsername).replace(/[^A-Za-z0-9._-]+/g, '') || 'user';
  const base = seed.slice(0, 24);
  for (let i = 0; i < 100; i++) {
    const suffix = i === 0 ? '' : String(i + 1);
    const candidate = `${base}${suffix}`.slice(0, 32);
    const existing = await getUserProfileByUsername(candidate);
    if (!existing || existing.id === excludeUserId) return candidate;
  }
  return `user${Date.now()}`.slice(0, 32);
}

async function upsertUserProfile({ userId, email, username }) {
  if (!supabase) throw new Error('Sync unavailable');
  const { data, error } = await supabase
    .from('user_profiles')
    .upsert({
      id: userId,
      email,
      username,
    }, { onConflict: 'id' })
    .select('id, email, username')
    .single();
  if (error) throw new Error(error.message);
  return data;
}

async function hydrateAuthUser(user, preferredUsername = null) {
  if (!user) return null;

  let profile = null;
  try {
    profile = await getUserProfileByUserId(user.id);
  } catch (error) {
    console.warn('Profile lookup failed:', error.message);
  }

  let username = profile?.username || preferredUsername || null;
  if (!profile) {
    try {
      profile = await upsertUserProfile({
        userId: user.id,
        email: user.email,
        username: preferredUsername || null,
      });
      username = profile?.username || preferredUsername || null;
    } catch (error) {
      console.warn('Profile upsert failed:', error.message);
    }
  }

  currentUser = {
    ...user,
    username: username || usernameFromEmail(user.email),
  };
  return currentUser;
}

function firstPresent(row, keys) {
  for (const key of keys) {
    if (row?.[key] != null && row[key] !== '') return row[key];
  }
  return null;
}

function normalizeOptionalNumber(value) {
  if (value == null || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

async function fetchProfilesByIds(userIds) {
  const ids = Array.from(new Set((userIds || []).filter(Boolean)));
  if (!supabase || !ids.length) return new Map();
  const { data, error } = await supabase
    .from('user_profiles')
    .select('id, email, username')
    .in('id', ids);
  if (error) throw new Error(error.message);
  return new Map((data || []).map(profile => [profile.id, profile]));
}

function normalizeReplyRow(row, profiles) {
  const userId = row?.user_id || null;
  const profile = profiles.get(userId) || null;
  return {
    id: row.id,
    commentId: row.comment_id,
    userId,
    username: profile?.username || usernameFromEmail(profile?.email),
    text: String(firstPresent(row, REPLY_TEXT_COLUMNS) || ''),
    createdAt: row.created_at || new Date().toISOString(),
  };
}

function normalizeCommentRow(row, profiles, repliesByComment) {
  const userId = row?.user_id || null;
  const profile = profiles.get(userId) || null;
  const selection = COMMENT_SELECTION_COLUMNS.find(columns => row?.[columns.text] != null) || null;
  return {
    id: row.id,
    bookId: row.book_id,
    chapterIndex: normalizeOptionalNumber(row.chapter_index) ?? 0,
    audioTimestampSeconds: normalizeOptionalNumber(row.audio_timestamp_seconds) ?? 0,
    userId,
    username: profile?.username || row?.username || usernameFromEmail(profile?.email) || 'Unknown',
    text: String(firstPresent(row, COMMENT_TEXT_COLUMNS) || ''),
    createdAt: row.created_at || new Date().toISOString(),
    selectedText: selection ? row[selection.text] : null,
    epubChapterIndex: selection ? normalizeOptionalNumber(row[selection.chapter]) : null,
    epubParagraphIndex: selection ? normalizeOptionalNumber(row[selection.paragraph]) : null,
    replies: repliesByComment.get(row.id) || [],
  };
}

function isUnknownColumnError(error) {
  const message = String(error?.message || '');
  return /column|schema cache|does not exist|Could not find/.test(message);
}

async function insertWithVariants(table, variants) {
  let lastError = null;
  for (const row of variants) {
    const { data, error } = await supabase.from(table).insert(row).select('*').single();
    if (!error) return data;
    lastError = error;
    if (!isUnknownColumnError(error)) break;
  }
  throw new Error(lastError?.message || `Failed to insert into ${table}.`);
}

function loadQueue() {
  try {
    if (fs.existsSync(queueFilePath())) {
      const loaded = JSON.parse(fs.readFileSync(queueFilePath(), 'utf8'));
      offlineQueue = Array.isArray(loaded) ? loaded.map(normalizeQueuedOperation).filter(Boolean) : [];
    }
  } catch { offlineQueue = []; }
}

function saveQueue() {
  try { fs.writeFileSync(queueFilePath(), JSON.stringify(offlineQueue), 'utf8'); } catch {}
}

function discardOrphanedMediaOperations() {
  const before = offlineQueue.length;
  offlineQueue = offlineQueue.filter(operation => {
    const mediaId = String(operation?.mediaId || operation?.bookId || '');
    if (!mediaId) return true;
    if (!['library_item', 'media_units', 'media_progress', 'progress'].includes(operation.type)) return true;
    return Boolean(db?.books?.[mediaId] || db?.manhwa?.[mediaId] || db?.screens?.[mediaId]);
  });
  if (offlineQueue.length !== before) saveQueue();
  return before - offlineQueue.length;
}

function normalizeQueuedOperation(operation) {
  if (!operation || typeof operation !== 'object' || !operation.type) return null;
  if (['progress','media_progress'].includes(operation.type) && !Object.prototype.hasOwnProperty.call(operation.metadata || {},'contentRevision')) {
    const item = db?.books?.[operation.mediaId || operation.bookId] || db?.manhwa?.[operation.mediaId || operation.bookId];
    operation = { ...operation, metadata: { ...operation.metadata, contentRevision: item?.cloudContentRevision || item?.cloudSource?.revision || null } };
  }
  return {
    ...operation,
    operationId: operation.operationId || crypto.randomUUID(),
    queuedAt: operation.queuedAt || new Date().toISOString(),
    attempts: Math.max(0, Number(operation.attempts) || 0),
    nextAttemptAt: operation.nextAttemptAt || null,
  };
}

function syncOperationKey(operation = {}) {
  const mediaId = String(operation.mediaId || operation.bookId || operation.media_id || operation.book_id || '');
  if (operation.type === 'progress' || operation.type === 'media_progress') return `${operation.type}:${mediaId}`;
  if (operation.type === 'artwork') return `artwork:${operation.userId}:${mediaId}:${operation.slot}`;
  if (operation.type === 'rating') return `rating:${mediaId}`;
  if (operation.type === 'favorite') return `favorite:${mediaId}`;
  if (operation.type === 'library_item') return `library:${mediaId}`;
  if (operation.type === 'library_remove') return `library:${mediaId}`;
  if (operation.type === 'media_cleanup') return `cleanup:${mediaId}`;
  if (operation.type === 'media_units') return `units:${mediaId}`;
  if (operation.type === 'preference') return `preference:${operation.namespace || ''}`;
  if (operation.type === 'bookmark_upsert') return `bookmark:${operation.id || ''}`;
  if (operation.type === 'bookmark_delete') return `bookmark:${operation.bookmarkId || ''}`;
  return operation.operationId || crypto.randomUUID();
}

function enqueueOfflineOperation(operation) {
  const queued = normalizeQueuedOperation(operation);
  if (!queued) return null;
  const key = syncOperationKey(queued);
  const newer = offlineQueue.find(existing => syncOperationKey(existing) === key);
  if (['progress','media_progress'].includes(queued.type) && newer && progressTimestamp(newer.updatedAt) > progressTimestamp(queued.updatedAt)) return newer;
  offlineQueue = offlineQueue.filter(existing => syncOperationKey(existing) !== key);
  offlineQueue.push(queued);
  saveQueue();
  return queued;
}

async function pushOrQueueSyncOperation(operation) {
  if (!currentUser) return { skipped: true, reason: 'signed-out' };
  operation = normalizeQueuedOperation(operation);
  const persistFirst = ['progress','media_progress'].includes(operation.type);
  if (persistFirst && enqueueOfflineOperation(operation).operationId !== operation.operationId) return { ok:true, stale:true };
  if (!supabase) {
    if (!persistFirst) enqueueOfflineOperation(operation);
    return { queued: true, reason: 'offline' };
  }
  setSyncStatus('syncing');
  const result = await doSync(operation);
  if (persistFirst && (result.ok && !result.skipped || result.permanent)) {
    offlineQueue = offlineQueue.filter(queued => queued.operationId !== operation.operationId);
    saveQueue();
  }
  if (result.ok && !result.skipped) {
    if (offlineQueue.length) flushQueue(); else setSyncStatus('synced');
    return result;
  }
  if (!result.permanent && !persistFirst) enqueueOfflineOperation(operation);
  setSyncStatus('offline', result.error || '');
  return result;
}

async function publishSanctumAsset({ mediaId, role, filePath, objectName, mimeType, metadata = {} }) {
  if (!supabase || !currentUser || !mediaId) throw Error('Media sync is not available.');
  if (!filePath || !fs.existsSync(filePath)) throw Error('A source file is missing on desktop.');
  const stat = await fs.promises.stat(filePath);
  if (!stat.isFile()) throw Error('The desktop source must be a file.');
  const owner = currentUser.id;
  const checksum = await new Promise((resolve, reject) => { const hash = crypto.createHash('sha256'); const input = fs.createReadStream(filePath); input.on('data', data => hash.update(data)); input.on('error', reject); input.on('end', () => resolve(hash.digest('hex'))); });
  if (currentUser?.id !== owner) throw Error('Account changed during publication.');
  const objectPath = `${owner}/${mediaId}/revisions/${checksum}/${objectName}`;
  const config = loadS3Config();
  const bucketId = s3BucketId(config.bucket);
  const sourceRevision = crypto.createHash('sha256').update(checksum + JSON.stringify(metadata)).digest('hex');
  const { data: existing, error: existingError } = await supabase
    .from('sanctum_assets')
    .select('id,byte_size,object_path,metadata')
    .eq('user_id', currentUser.id)
    .eq('bucket_id', bucketId)
    .eq('object_path', objectPath)
    .maybeSingle();
  if (existingError) throw existingError;
  if (!existing || Number(existing.byte_size) !== stat.size || existing.metadata?.sourceRevision !== sourceRevision) {
    await uploadSanctumFileToS3(filePath, objectPath, mimeType, config);
    if (currentUser?.id !== owner) throw Error('Account changed during publication.');
    const { error: assetError } = await supabase.from('sanctum_assets').upsert({
      ...(existing?.id ? { id: existing.id } : {}),
      user_id: currentUser.id,
      media_id: mediaId,
      role,
      bucket_id: bucketId,
      object_path: objectPath,
      mime_type: mimeType,
      byte_size: stat.size,
      metadata: { source: 'sanctum-desktop', storageProvider: 's3', ...metadata, sourceRevision },
    }, { onConflict: 'bucket_id,object_path' });
    if (assetError) {
      // S3 may finish after another device deletes the title. Cleanup-only
      // requests rescan an existing deletion; they never delete an active title.
      enqueueOfflineOperation({ type:'media_cleanup',mediaId,userId:owner });
      throw assetError;
    }
  }
  return objectPath;
}

let assetPublication = null;
function publishLocalSanctumAssets(mediaIds = null) {
  const result = (assetPublication || Promise.resolve()).catch(() => undefined)
    .then(() => publishLocalSanctumAssetsNow(mediaIds));
  assetPublication = result;
  void result.finally(() => { if (assetPublication === result) assetPublication = null; }).catch(() => undefined);
  return result;
}

async function publishLocalSanctumAssetsNow(mediaIds = null) {
  if (!currentUser || !supabase || !(await sanctumSync?.probe())) return { skipped: true };
  const owner = currentUser.id;
  const fingerprints = new Map();
  const fingerprint = mediaId => require('./src/main/desktop-mirror').desktopFingerprint(db.books[mediaId] || db.manhwa?.[mediaId] || {}, mediaArtwork(mediaId));
  const assertOwner = mediaId => {
    if (currentUser?.id !== owner) throw Error('Account changed during publication.');
    if (!db.books[mediaId] && !db.manhwa?.[mediaId]) throw Error('Title removed during publication.');
  };
  const commit = async (mediaId, units, paths) => {
    assertOwner(mediaId);
    if (fingerprints.get(mediaId) !== fingerprint(mediaId)) throw Error('Desktop changed during upload; the latest revision will retry.');
    const committedPaths = [...new Set(paths)].sort();
    const revision = crypto.createHash('sha256').update(JSON.stringify({
      paths: committedPaths.filter(value => !/\/cover\./i.test(value)),
      units: units?.map(unit => ({ id: unit.id, kind: unit.kind, ordinal: unit.ordinal, metadata: unit.metadata })),
    })).digest('hex');
    reportMediaPublication(mediaId, { phase: 'committing', message: 'Confirming the complete chapter structure in the cloud…' });
    await sanctumSync.commitDesktopMedia(mediaId, units, committedPaths, revision);
    const source = db.books[mediaId] || db.manhwa?.[mediaId];
    if (source) {
      source.cloudContentRevision = revision;
      if (source.cloudSource) {
        source.cloudSource.revision = revision;
      }
    }
    if (source?.desktopContentResetAt && source.desktopContentResetAt !== source.desktopContentResetPublishedAt) {
      const local = db.playback?.[mediaId];
      const resume = local && Date.parse(local.updatedAt) > Date.parse(source.desktopContentResetAt) ? local : null;
      const duration = source.chapters?.[resume?.chapterIndex || 0]?.duration || 0;
      await sanctumSync.pushProgress({ mediaId, mediaKind: inferMediaKind(source), unitIndex: resume?.chapterIndex || 0,
        positionMs: Math.round((resume?.position || 0) * 1000), playbackRate: resume?.speed || 1,
        fraction: resume && duration > 0 ? Math.min(1, resume.position / duration) : 0, completed: false,
        updatedAt: resume?.updatedAt || new Date().toISOString(), metadata: { source: 'desktop-chapter-replacement', contentRevision: revision } });
      source.desktopContentResetPublishedAt = source.desktopContentResetAt;
    }
    if (source?.cloudSource) source.cloudSource.localContentDirty = false;
    return revision;
  };
  let uploaded = 0;
  const failures = [];
  for (const [mediaId, book] of Object.entries(db?.books || {})) {
    if (book.cloudSource && !book.cloudSource.localContentDirty) continue;
    if (!['book','audiobook'].includes(inferMediaKind(book)) || (mediaIds && !mediaIds.includes(mediaId))) continue;
    fingerprints.set(mediaId, fingerprint(mediaId));
    try {
      assertOwner(mediaId);
      const paths = [];
      const publish = async payload => { assertOwner(mediaId); const objectPath = await publishSanctumAsset(payload); if (objectPath) paths.push(objectPath); return objectPath; };
      let units = null;
      await sanctumSync.ensureMediaAndLibrary(sanctumSync.normalizeOperation({ mediaId, mediaKind: inferMediaKind(book), mediaTitle: book.title }));
      await sanctumSync.prepareDesktopMedia(mediaId);
      let coverPath = null;
      if (book.coverPath) {
        const extension = path.extname(book.coverPath).toLowerCase();
        coverPath = await publish({
          mediaId, role: 'cover', filePath: book.coverPath,
          objectName: `cover${extension || '.jpg'}`,
          mimeType: extension === '.png' ? 'image/png' : extension === '.webp' ? 'image/webp' : 'image/jpeg',
        });
      }
      if (coverPath) {
        const { error } = await supabase.from('sanctum_media')
          .update({ cover_path: coverPath }).eq('id', mediaId).eq('owner_id', currentUser.id);
        if (error) throw error;
      }
      if (book.epubPath) {
        await publish({ mediaId, role: 'publication', filePath: book.epubPath, objectName: 'publication.epub', mimeType: 'application/epub+zip' });
      }
      if (inferMediaKind(book) === 'audiobook' && (!book.cloudSource || book.chapters?.length && book.chapters.every(chapter => chapter.filepath))) {
        units = await require('./src/main/audio-publication').publishAudioChapters({
          mediaId, book, cacheDirectory: path.join(app.getPath('userData'), 'audio-publish-cache'),
          publish: payload => {
            if (currentUser?.id !== owner) throw new Error('Account changed during audio publication.');
            return publish(payload);
          },
          onProgress: progress => reportMediaPublication(mediaId, progress),
        });

      } else if (inferMediaKind(book) === 'audiobook' && book.cloudSource) {
        // Attaching an EPUB preserves the already published audio and units.
        paths.push(...(book.cloudSource.assets || []).filter(asset => ['audio','chapter'].includes(asset.role)).map(asset => asset.objectPath));
        units = (book.cloudSource.units || []).map(unit => ({ id:unit.id,kind:unit.kind,ordinal:unit.ordinal,title:unit.title,durationMs:unit.duration_ms,metadata:unit.metadata }));
      }
      if (!book.coverPath) {
        const { data, error } = await supabase.from('sanctum_assets').select('object_path').eq('user_id', owner).eq('media_id', mediaId).eq('role', 'cover').order('updated_at', { ascending: false }).limit(1);
        if (error) throw error;
        paths.push(...(data || []).map(asset => asset.object_path));
      }
      if (inferMediaKind(book) === 'book' && !book.epubPath) {
        const { data, error } = await supabase.from('sanctum_assets').select('object_path').eq('user_id', owner).eq('media_id', mediaId).eq('role', 'publication');
        if (error) throw error;
        paths.push(...(data || []).map(asset => asset.object_path));
      }
      await commit(mediaId, units, paths);
      book.cloudSyncPending = false;
      delete book.cloudSyncError;
      uploaded += 1;
    } catch (error) {
      book.cloudSyncPending = true;
      book.cloudSyncError = error.message;
      failures.push({ mediaId, title: book.title, error: error.message });
      dbg(`sanctum-assets: ${book.title || mediaId} failed -`, error.message);
    }
  }
  for (const [mediaId, series] of Object.entries(db.manhwa || {})) {
    if (series.cloudSource && !series.cloudSource.localContentDirty) continue;
    if (mediaIds && !mediaIds.includes(mediaId)) continue;
    fingerprints.set(mediaId, fingerprint(mediaId));
    try {
      assertOwner(mediaId);
      const paths = (series.cloudSource?.assets || []).map(asset => asset.objectPath);
      const publish = async payload => {
        assertOwner(mediaId);
        const objectPath = await publishSanctumAsset(payload);
        if (objectPath) {
          if (series.cloudSource) {
            const replaced = series.cloudSource.assets.filter(asset => asset.role === payload.role &&
              (payload.role === 'cover' || asset.metadata?.unitId === payload.metadata?.unitId));
            for (const old of replaced) { const index = paths.indexOf(old.objectPath); if (index >= 0) paths.splice(index, 1); }
            series.cloudSource.assets = series.cloudSource.assets.filter(asset => !replaced.includes(asset));
            series.cloudSource.assets.push({ role: payload.role, objectPath, bucketId: `s3:${loadS3Config().bucket}`, metadata: payload.metadata || {}, updatedAt: new Date().toISOString() });
          }
          paths.push(objectPath);
        }
        return objectPath;
      };
      await sanctumSync.ensureMediaAndLibrary(sanctumSync.normalizeOperation({ mediaId, mediaKind: 'manhwa', mediaTitle: series.title, creator: series.author }));
      await sanctumSync.prepareDesktopMedia(mediaId);
      const chapters = series.chapters || [];
      const units = chapters.map((chapter, ordinal) => ({ id: chapter.id, kind: 'page-set', ordinal, title: chapter.title || chapter.name || `Chapter ${ordinal + 1}` }));
      if (series.coverPath) await publish({ mediaId, role: 'cover', filePath: series.coverPath, objectName: 'cover.jpg', mimeType: 'image/jpeg' });
      for (const [ordinal, chapter] of chapters.entries()) {
        if (!chapter.localPath) continue;
        if (series.cloudSource && !series.cloudSource.pendingChapterIds?.includes(chapter.id)) continue;
        if (!fs.existsSync(chapter.localPath)) throw Error(`The desktop file for ${chapter.title || chapter.id} is missing.`);
        await publish({ mediaId, role: 'chapter', filePath: chapter.localPath,
          objectName: `chapters/${safeManhwaFileToken(chapter.id)}.cbz`, mimeType: 'application/vnd.comicbook+zip',
          metadata: { ordinal, unitId: chapter.id, title: chapter.title || chapter.name || `Chapter ${ordinal + 1}` },
        });
      }
      const revision = await commit(mediaId, units, paths);
      if (series.cloudSource) {
        series.cloudSource.revision = revision;
        series.cloudSource.localContentDirty = false;
        series.cloudSource.pendingChapterIds = [];
      }
      uploaded += 1;
    } catch (error) {
      failures.push({ mediaId, title: series.title, error: error.message });
      dbg('Manhwa mobile publication failed:', error.message);
    }
  }
  saveDb({ sync: false });
  if (failures.length) setSyncStatus('offline', `${failures.length} titles need media publication: ${failures[0].error}`);
  return { ok: failures.length === 0, uploaded, failures };
}

async function bootstrapLocalMediaSync() {
  if (!currentUser || !sanctumSync || !(await sanctumSync.probe())) return { skipped: true };
  // Read deletion identities before any boot-time publication of local files.
  const snapshot = await sanctumSync.pull();
  if (snapshot.ok) { await restoreDesktopLibrary(snapshot, currentUser.id); saveDb(); }
  scheduleDesktopMirror();
  const libraryOperations = [];
  const operations = [];
  for (const [mediaId, book] of Object.entries(db?.books || {})) {
    if (book.cloudSource) continue;
    const mediaKind = inferMediaKind(book);
    if (!['book','audiobook'].includes(mediaKind)) continue;
    libraryOperations.push({
      type: 'library_item',
      mediaId,
      mediaTitle: book.title || 'Untitled',
      creator: book.author || '',
      description: book.description || '',
      mediaKind,
      updatedAt: book.updatedAt || book.addedAt || new Date().toISOString(),
      metadata: {
        chapterCount: Number(book.chapterCount) || (Array.isArray(book.chapters) ? book.chapters.length : 0),
        storageProvider: book.epubKey ? 's3' : 'local',
        epubKey: book.epubKey || null,
        coverKey: book.coverS3Key || null,
        cloudSyncPending: Boolean(book.cloudSyncPending),
      },
    });
    if (mediaKind === 'audiobook' && Array.isArray(book.chapters) && book.chapters.length) {
      operations.push({
        type: 'media_units',
        mediaId,
        units: book.chapters.map((chapter, index) => ({
          id: `${mediaId}:chapter:${index}`,
          kind: 'chapter',
          ordinal: index,
          title: chapter.title || `Chapter ${index + 1}`,
          durationMs: Math.max(0, Number(chapter.duration) || 0) * 1000,
          metadata: { filename: chapter.filename || path.basename(chapter.filepath || '') },
        })),
      });
    }
    const playback = db.playback?.[mediaId];
    if (playback && mediaKind === 'audiobook') {
      operations.push({
        type: 'media_progress',
        mediaId,
        mediaTitle: book.title || 'Untitled',
        creator: book.author || '',
        mediaKind: inferMediaKind(book),
        unitIndex: playback.chapterIndex || 0,
        position: playback.position || 0,
        playbackRate: playback.speed || 1,
        updatedAt: playback.updatedAt || new Date().toISOString(),
      });
    }
  }
  const readingPositions = safeReadJson(path.join(app.getPath('userData'), 'epub-reading-pos.json'), {})[currentUser.id] || {};
  for (const [mediaId, position] of Object.entries(readingPositions)) {
    const book = db.books[mediaId];
    if (!book || inferMediaKind(book) !== 'book') continue;
    operations.push({ type: 'media_progress', mediaId, mediaKind: 'book', mediaTitle: book.title,
      locationCfi: position.cfi, fraction: position.percentage || 0, updatedAt: position.updatedAt,
      completed: position.percentage >= .999,
    });
  }
  const panelStates = safeReadJson(manhwaReaderStatePath(), {})[currentUser.id] || {};
  for (const [mediaId, series] of Object.entries(db.manhwa || {})) {
    if (series.cloudSource) continue;
    libraryOperations.push({ type: 'library_item', mediaId, mediaKind: 'manhwa', mediaTitle: series.title,
      creator: series.author || '', description: series.description || '',
      updatedAt: series.updatedAt || series.addedAt || new Date().toISOString(),
      metadata: { chapterCount: series.chapters?.length || 0, source: series.source },
    });
    operations.push({ type: 'media_units', mediaId, units: (series.chapters || []).map((chapter, ordinal) => ({
      id: chapter.id, kind: 'page-set', ordinal, title: chapter.title || chapter.name || `Chapter ${ordinal + 1}`,
    })) });
    const state = panelStates[mediaId];
    const chapter = state?.chapters?.[state.currentChapterId];
    if (!chapter) continue;
    const unitIndex = Math.max(0, (series.chapters || []).findIndex(item => item.id === state.currentChapterId));
    operations.push({ type: 'media_progress', mediaId, mediaKind: 'manhwa', mediaTitle: series.title,
      unitId: state.currentChapterId, unitIndex, fraction: chapter.scrollFraction || 0,
      completed: Boolean(chapter.completed && unitIndex >= series.chapters.length - 1), updatedAt: chapter.updatedAt,
      metadata: { mode: state.mode || 'webtoon', page: chapter.page || 0, chapterCompleted: Boolean(chapter.completed) },
    });
  }

  let queued = 0;
  for (const operation of libraryOperations) {
    const result = await doSync(operation);
    if (!result.ok && !result.permanent) { enqueueOfflineOperation(operation); queued += 1; }
  }
  for (const operation of operations) {
    if (operation.type === 'media_units') continue;
    const result = await doSync(operation);
    if (!result.ok && !result.permanent) {
      enqueueOfflineOperation(operation);
      queued += 1;
    }
  }
  const assets = await publishLocalSanctumAssets().catch(error => {
    dbg('sanctum-assets: publication failed -', error.message);
    return { error: error.message };
  });
  return {
    ok: queued === 0 && assets.ok !== false && !assets.error,
    operations: libraryOperations.length + operations.length,
    libraryItems: libraryOperations.length,
    stateOperations: operations.length,
    queued,
    assets,
  };
}

function setSyncStatus(status, detail = '') {
  const pending = desktopMirror?.pending() || [];
  if (status === 'synced' && pending.length) { status = pending.some(row => row.error) ? 'offline' : 'syncing'; detail = pending.find(row => row.error)?.error || `${pending.length} desktop changes waiting to publish`; }
  syncStatus = status;
  mainWindow?.webContents.send('sync:status', { status, detail });
}

function progressTimestamp(value) {
  const ts = new Date(value || 0).getTime();
  return Number.isFinite(ts) ? ts : 0;
}

const MIN_PROGRESS_SPEED = 0.25;
const MAX_PROGRESS_SPEED = 4;

function normalizeProgressRecord(record, fallbackBookId = null) {
  if (!record) return null;

  const bookId = String(record.book_id ?? record.bookId ?? fallbackBookId ?? '');
  if (!bookId) return null;

  return {
    bookId,
    chapterIndex: normalizeOptionalNumber(record.chapter_index ?? record.chapterIndex) ?? 0,
    position: normalizeOptionalNumber(record.position) ?? 0,
    speed: normalizeOptionalNumber(record.speed) ?? 1,
    updatedAt: record.updated_at || record.updatedAt || new Date(0).toISOString(),
  };
}

function normalizePlaybackSavePayload(payload = {}) {
  const bookId = String(payload.bookId ?? payload.book_id ?? '').trim();
  const chapterIndex = normalizeOptionalNumber(payload.chapterIndex ?? payload.chapter_index);
  const position = normalizeOptionalNumber(payload.position);
  const speed = normalizeOptionalNumber(payload.speed) ?? 1;
  if (!bookId) return null;
  if (!Number.isInteger(chapterIndex) || chapterIndex < 0) return null;
  if (!Number.isFinite(position) || position < 0) return null;
  if (!Number.isFinite(speed) || speed < MIN_PROGRESS_SPEED || speed > MAX_PROGRESS_SPEED) return null;
  return { bookId, chapterIndex, position, speed };
}

function isValidProgressTimestamp(value) {
  return progressTimestamp(value) > 0;
}

function isValidProgressRecord(record) {
  if (!record?.bookId) return false;
  if (!Number.isFinite(record.chapterIndex) || record.chapterIndex < 0) return false;
  if (!Number.isInteger(record.chapterIndex)) return false;
  if (!Number.isFinite(record.position) || record.position < 0) return false;
  if (!Number.isFinite(record.speed) || record.speed < MIN_PROGRESS_SPEED || record.speed > MAX_PROGRESS_SPEED) return false;
  if (!isValidProgressTimestamp(record.updatedAt)) return false;
  return true;
}

function normalizeProgressWrite(op, { defaultUpdatedAt = false } = {}) {
  if (!currentUser?.id || !String(currentUser.id).trim()) {
    return { error: 'Cannot sync progress without a valid user id.' };
  }

  const bookId = String(op?.book_id ?? op?.bookId ?? '').trim();
  const rawChapterIndex = normalizeOptionalNumber(op?.chapter_index ?? op?.chapterIndex);
  const chapterIndex = Number.isInteger(rawChapterIndex) ? rawChapterIndex : null;
  const position = normalizeOptionalNumber(op?.position);
  const speed = normalizeOptionalNumber(op?.speed) ?? 1;
  const rawUpdatedAt = op?.updatedAt || op?.updated_at || (defaultUpdatedAt ? new Date().toISOString() : null);
  const progress = { bookId, chapterIndex, position, speed, updatedAt: rawUpdatedAt };

  if (!isValidProgressRecord(progress)) {
    return { error: 'Invalid progress payload.' };
  }

  return {
    progress,
    payload: {
      user_id: currentUser.id,
      book_id: progress.bookId,
      book_title: String(op?.bookTitle || op?.book_title || '').trim(),
      chapter_index: progress.chapterIndex,
      position: progress.position,
      speed: progress.speed,
      updated_at: progress.updatedAt,
    },
  };
}

function chooseNewestProgress(localRecord, remoteRecord, { preferRemoteOnEqual = false } = {}) {
  const local = normalizeProgressRecord(localRecord);
  const remote = normalizeProgressRecord(remoteRecord, local?.bookId);
  if (!isValidProgressRecord(local)) return isValidProgressRecord(remote) ? remote : null;
  if (!isValidProgressRecord(remote)) return local;
  const localTime = progressTimestamp(local.updatedAt);
  const remoteTime = progressTimestamp(remote.updatedAt);
  return localTime > remoteTime || (localTime === remoteTime && !preferRemoteOnEqual) ? local : remote;
}

function receiveAudioProgress(remote) {
  const bookId = String(remote?.bookId || '');
  const book = db.books[bookId];
  if (!book || inferMediaKind(book) !== 'audiobook' || book.cloudSource?.localContentDirty) return false;
  if (book.cloudSource?.userId && book.cloudSource.userId !== currentUser?.id) return false;
  const revision = book.cloudContentRevision || book.cloudSource?.revision;
  if (revision && remote.metadata?.contentRevision !== revision) return false;
  const incoming = normalizeProgressRecord(remote, bookId);
  if (!isValidProgressRecord(incoming) || progressTimestamp(incoming.updatedAt) <= progressTimestamp(db.playback[bookId]?.updatedAt)) return false;
  db.playback[bookId] = { chapterIndex: incoming.chapterIndex, position: incoming.position, speed: incoming.speed,
    updatedAt: incoming.updatedAt, deviceId: remote.deviceId || null };
  return true;
}

function resolveCatalogLibraryProgressTarget(localBookId, libraryBookIds) {
  const rawBookId = String(localBookId || '');
  if (!rawBookId) return null;

  if (libraryBookIds.has(rawBookId)) {
    return { bookId: rawBookId, book: db.books?.[rawBookId] || null };
  }

  const book = db.books?.[rawBookId] || null;
  const linkedBookId = String(book?.sourceCatalogId || book?.catalogId || '');
  if (
    linkedBookId
    && libraryBookIds.has(linkedBookId)
    && (book?.isCatalog || book?.managedFolder || book?.sourceCatalogId || book?.catalogId)
  ) {
    return { bookId: linkedBookId, book };
  }

  return null;
}

const desktopMediaLocks = new Map();
function withDesktopMediaLock(mediaId, action) {
  const result = (desktopMediaLocks.get(mediaId) || Promise.resolve()).catch(() => undefined).then(action);
  desktopMediaLocks.set(mediaId, result);
  void result.finally(() => { if (desktopMediaLocks.get(mediaId) === result) desktopMediaLocks.delete(mediaId); }).catch(() => undefined);
  return result;
}
function doSync(op) {
  if (['library_item','library_remove','media_cleanup','artwork'].includes(op.type)) return withDesktopMediaLock(op.mediaId || op.bookId, () => doSyncNow(op));
  return doSyncNow(op);
}
async function doSyncNow(op) {
  try {
    const mediaId = op.mediaId || op.bookId;
    const local = db?.books?.[mediaId] || db?.manhwa?.[mediaId] || db?.screens?.[mediaId];
    if (['library_item','media_units','media_progress','progress'].includes(op.type) && !local) return { ok: false, permanent: true, error: 'Title removed on desktop.' };
    if (op.type === 'library_item' && local) op = { ...op, mediaTitle: local.title, creator: local.author || local.creator || '', description: local.description || '' };
    const deleted = desktopMirror?.state?.[currentUser?.id]?.[mediaId]?.desired === null;
    if (deleted && !['library_remove','media_cleanup'].includes(op.type)) return { ok: false, permanent: true, error: 'Title removed on desktop.' };
    if (op.type === 'media_cleanup') {
      if (op.userId !== currentUser?.id) return { ok:false, error:'Connect the original account to finish cloud cleanup.' };
      const result = await supabase.functions.invoke('s3-media-delete',{body:{mediaId,cleanupOnly:true}});
      if (result.error) throw result.error;
      if (!result.data?.ok) throw Error(result.data?.failures?.[0]?.error || 'Cloud cleanup is waiting to retry.');
      return {ok:true};
    }
    if (op.type === 'library_remove' && local) return { ok: true, stale: true };
    if (op.type === 'favorite' && local) op = { ...op, favorite: Boolean(local.favorite) };
    if (op.type === 'artwork' && mediaArtwork(mediaId)[op.slot]?.updatedAt !== op.updatedAt) return { ok: true, stale: true };
    if (op.type === 'artwork') return await syncArtwork(op);
    if (op.type === 'progress') {
      if (!sanctumSync) return { ok: false, error: 'Cross-device sync is not initialized.' };
      const owner = currentUser?.id;
      const result = await sanctumSync.pushProgress(op);
      if (currentUser?.id === owner && result.progress && receiveAudioProgress(result.progress)) {
        saveDb({ sync: false });
        mainWindow?.webContents.send('sync:progress', { bookId: result.progress.bookId, ...db.playback[result.progress.bookId] });
      }
      return result.skipped ? { ...result, ok: false, error: 'Shared library sync is not available yet.' } : result;
    } else if (op.type === 'media_progress') {
      if (!sanctumSync) return { ok: false, error: 'Cross-device sync is not initialized.' };
      const result = await sanctumSync.pushProgress(op);
      return result.skipped ? { ...result, ok: false, error: 'Shared library sync is not available yet.' } : result;
    } else if (op.type === 'library_item') {
      if (!sanctumSync) return { ok: false, error: 'Cross-device sync is not initialized.' };
      const result = await sanctumSync.pushLibraryItem(op);
      return result.skipped ? { ...result, ok: false, error: 'Shared library sync is not available yet.' } : result;
    } else if (op.type === 'library_remove') {
      if (!sanctumSync) return { ok: false, error: 'Cross-device sync is not initialized.' };
      const result = await sanctumSync.removeLibraryItem(op.mediaId);
      return result.skipped ? { ...result, ok: false, error: 'Shared library sync is not available yet.' } : result;
    } else if (op.type === 'media_units') {
      if (local && ['book','audiobook','manhwa'].includes(db.manhwa?.[mediaId] ? 'manhwa' : inferMediaKind(local))) return await publishLocalSanctumAssets([mediaId]);
      if (!sanctumSync) return { ok: false, error: 'Cross-device sync is not initialized.' };
      const result = await sanctumSync.pushUnits(op.mediaId, op.units);
      return result.skipped ? { ...result, ok: false, error: 'Shared library sync is not available yet.' } : result;
    } else if (op.type === 'bookmark_upsert') {
      if (!sanctumSync) return { ok: false, error: 'Cross-device sync is not initialized.' };
      return await sanctumSync.pushBookmark(op);
    } else if (op.type === 'bookmark_delete') {
      if (!sanctumSync) return { ok: false, error: 'Cross-device sync is not initialized.' };
      return await sanctumSync.deleteBookmark(op.bookmarkId);
    } else if (op.type === 'rating') {
      if (!sanctumSync) return { ok: false, error: 'Cross-device sync is not initialized.' };
      return await sanctumSync.pushRating(op);
    } else if (op.type === 'favorite') {
      if (!sanctumSync) return { ok: false, error: 'Cross-device sync is not initialized.' };
      const result = await sanctumSync.pushFavorite(op);
      return result.skipped ? { ...result, ok: false, error: 'Shared library sync is not available yet.' } : result;
    } else if (op.type === 'preference') {
      if (!sanctumSync) return { ok: false, error: 'Cross-device sync is not initialized.' };
      let value = op.value;
      if (op.namespace === 'desktop-appearance' && op.desktopAppearance) {
        if (op.userId !== currentUser?.id) return { ok: false, permanent: true, error: 'Appearance belongs to another account.' };
        const file = path.join(app.getPath('userData'), 'appearance-published.json');
        const published = safeReadJson(file, {});
        value = await require('./src/main/desktop-appearance').publishDesktopAppearance(value, {
          userId: currentUser.id, directory: path.join(app.getPath('userData'), 'home-backgrounds'),
          upload: uploadSanctumFileToS3, published,
        });
        safeWriteJsonAtomic(file, published);
        if (op.userId !== currentUser?.id) return { ok: false, permanent: true, error: 'Account changed during appearance upload.' };
      }
      const result = await sanctumSync.pushPreference(op.namespace, value);
      return result.skipped ? { ...result, ok: false, error: 'Shared library sync is not available yet.' } : result;
    }
    return { ok: true };
  } catch (e) {
    const msg = e?.message || 'Unknown sync error';
    console.error('Sync op failed:', op.type, msg);
    return { ok: false, error: msg, permanent: Boolean(e.permanent) };
  }
}

let flushingQueue = false;
async function flushQueue() {
  if (flushingQueue || !offlineQueue.length || !currentUser || !supabase) return;
  flushingQueue = true;
  try {
  const snapshot = [...offlineQueue];
  const now = Date.now();
  const pending = offlineQueue.filter(op => !op.nextAttemptAt || new Date(op.nextAttemptAt).getTime() <= now);
  const retained = offlineQueue.filter(op => op.nextAttemptAt && new Date(op.nextAttemptAt).getTime() > now);
  let lastError = '';
  for (const op of pending) {
    const res = await doSync(op);
    if (!res.ok && !res.permanent) {
      const attempts = Math.max(0, Number(op.attempts) || 0) + 1;
      const retryDelay = Math.min(5 * 60_000, 2 ** Math.min(attempts, 8) * 1000);
      retained.push({
        ...op,
        attempts,
        nextAttemptAt: new Date(Date.now() + retryDelay).toISOString(),
        lastError: res.error || '',
      });
      lastError = res.error || '';
    }
    else if (!res.ok) { lastError = res.error || ''; }
  }
  offlineQueue = require('./src/main/sync-queue-merge').mergeFlushedQueue(snapshot, retained, offlineQueue, syncOperationKey);
  saveQueue();
  setSyncStatus(offlineQueue.length === 0 ? 'synced' : 'offline', lastError);
  } finally { flushingQueue = false; }
}

// ── Catalog cover cache (download once via Node, serve as local path) ─────────

function catalogCoverCacheDir() { return path.join(app.getPath('userData'), 'catalog-covers'); }

function catalogCoverCachePath(bookId) {
  return path.join(catalogCoverCacheDir(), `${bookId}.jpg`);
}

// Generate a presigned URL for an AWS S3 object. Supabase stores the pointer
// and synchronized state, never the audiobook binary.
async function catalogSignedUrl(bucket, s3Key, expiresIn) {
  const cfg = loadS3Config();
  if (!cfg?.accessKeyId || !cfg?.secretAccessKey) throw new Error('S3 is not configured');
  if (bucket && bucket !== cfg.bucket) throw new Error(`S3 bucket ${bucket} is not configured on this device.`);
  dbg('catalogSignedUrl: signing AWS S3 object | key =', s3Key);
  const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
  const { GetObjectCommand } = require('@aws-sdk/client-s3');
  const url = await getSignedUrl(
    createS3Client(cfg),
    new GetObjectCommand({ Bucket: cfg.bucket, Key: s3Key }),
    { expiresIn }
  );
  dbg('catalogSignedUrl: AWS SDK URL generated (first 80) =', url.slice(0, 80));
  return url;
}

// Returns a local file path to the cover, downloading it if not cached yet.
// Cover art is always public: https://grimoire-library.s3.us-east-1.amazonaws.com/catalog/{id}/cover.jpg
async function resolveCoverPath(bookId) {
  if (!bookId) return null;
  const cachePath = catalogCoverCachePath(bookId);
  if (fs.existsSync(cachePath)) {
    dbg('resolveCoverPath: cache hit | bookId =', bookId);
    return cachePath;
  }
  try {
    ensureDir(catalogCoverCacheDir());
    const publicUrl = `https://grimoire-library.s3.us-east-1.amazonaws.com/catalog/${bookId}/cover.jpg`;
    dbg('resolveCoverPath: downloading cover | bookId =', bookId);
    await downloadToFile(publicUrl, cachePath);
    dbg('resolveCoverPath: cover cached at', cachePath);
    return cachePath;
  } catch (e) {
    dbg('resolveCoverPath: failed -', e.message);
    return null;
  }
}

// ── S3 helpers ────────────────────────────────────────────────────────────────

function s3ConfigPath() { return path.join(app.getPath('userData'), 's3-config.json'); }

function loadS3Config() {
  // Start with file config as a base (may be stale/old)
  let fileCfg = {};
  try {
    if (fs.existsSync(s3ConfigPath())) {
      fileCfg = JSON.parse(fs.readFileSync(s3ConfigPath(), 'utf8'));
      dbg('loadS3Config: read file config | credentials present =', Boolean(fileCfg.accessKeyId));
    }
  } catch (e) {
    dbg('loadS3Config: file read error -', e.message);
  }

  // Env vars always override the saved file — this is the authoritative source
  const cfg = {
    region:          process.env.AWS_REGION          || fileCfg.region          || 'us-east-1',
    bucket:          process.env.AWS_BUCKET          || fileCfg.bucket          || 'grimoire-library',
    accessKeyId:     process.env.AWS_ACCESS_KEY_ID   || fileCfg.accessKeyId,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || fileCfg.secretAccessKey,
  };

  const source = process.env.AWS_ACCESS_KEY_ID ? 'env (.env file)' : (fileCfg.accessKeyId ? 'file (s3-config.json)' : 'none');
  dbg('loadS3Config: source =', source, '| credentials present =', Boolean(cfg.accessKeyId), '| bucket =', cfg.bucket, '| region =', cfg.region);
  return cfg;
}

function saveS3Config(cfg) {
  try { fs.writeFileSync(s3ConfigPath(), JSON.stringify(cfg, null, 2), 'utf8'); } catch {}
}

async function pushS3ConfigToSupabase(cfg) {
  if (!supabase || !currentUser) return;
  try {
    await supabase.from('app_config').upsert(
      { key: 'aws_s3_config', value: cfg, updated_at: new Date().toISOString() },
      { onConflict: 'key' }
    );
    dbg('pushS3ConfigToSupabase: synced');
  } catch (e) {
    dbg('pushS3ConfigToSupabase: error -', e.message);
  }
}

async function fetchAndCacheS3Config() {
  if (!supabase) return;
  const existing = loadS3Config();
  if (existing?.accessKeyId) return; // already have local creds
  try {
    const { data, error } = await supabase
      .from('app_config')
      .select('value')
      .eq('key', 'aws_s3_config')
      .maybeSingle();
    if (error || !data?.value) return;
    saveS3Config(data.value);
    dbg('fetchAndCacheS3Config: cached from Supabase');
  } catch (e) {
    dbg('fetchAndCacheS3Config: error -', e.message);
  }
}

function createS3Client(cfg) {
  const { S3Client } = require('@aws-sdk/client-s3');
  return new S3Client({
    region: cfg.region || 'us-east-1',
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
  });
}

function s3BucketId(bucket) {
  return `s3:${bucket}`;
}

function isS3BucketId(bucketId) {
  return String(bucketId || '').startsWith('s3:');
}

async function uploadSanctumFileToS3(filePath, objectPath, contentType, config = loadS3Config()) {
  if (!config?.accessKeyId || !config?.secretAccessKey || !config?.bucket) {
    return require('./src/main/cloud-upload').uploadCloudFile({ client: supabase, getUser: () => currentUser, filePath, objectPath, contentType });
  }
  const { PutObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');
  const client = createS3Client(config);
  const stat = await fs.promises.stat(filePath);
  await client.send(new PutObjectCommand({
    Bucket: config.bucket,
    Key: objectPath,
    Body: fs.createReadStream(filePath),
    ContentType: contentType || 'application/octet-stream',
  }));
  const verified = await client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: objectPath }));
  if (Number(verified.ContentLength) !== stat.size) {
    throw new Error(`S3 verification failed for ${objectPath}.`);
  }
  return { bucketId: s3BucketId(config.bucket), objectPath, byteSize: stat.size };
}

async function removeStoredObjects(bucketId, objectPaths) {
  const paths = [...new Set((objectPaths || []).filter(Boolean).map(String))];
  if (!paths.length) return;
  if (isS3BucketId(bucketId)) {
    const bucket = String(bucketId).slice(3);
    const config = loadS3Config();
    if (config.bucket !== bucket) throw new Error(`S3 bucket ${bucket} is not configured on this device.`);
    const { DeleteObjectsCommand } = require('@aws-sdk/client-s3');
    await createS3Client(config).send(new DeleteObjectsCommand({
      Bucket: bucket,
      Delete: { Objects: paths.map(Key => ({ Key })), Quiet: true },
    }));
    return;
  }
  const { error } = await supabase.storage.from(bucketId || 'sanctum-media').remove(paths);
  if (error) throw error;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function spawnAsync(bin, args) {
  return new Promise((resolve, reject) => {
    const { spawn } = require('child_process');
    const proc = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', d => { stderr += d.toString(); });
    proc.on('close', code => resolve({ code, stderr }));
    proc.on('error', reject);
  });
}

// Returns { exe, args } where `spawn(exe, [...args, scriptPath, ...scriptArgs])` works.
// Tries version-specific invocations first — faster-whisper's ctranslate2 has
// known compatibility issues with Python 3.12+.
async function findPython() {
  const candidates = [
    { exe: 'py',         args: ['-3.11'] },
    { exe: 'py',         args: ['-3.10'] },
    { exe: 'py',         args: ['-3.9']  },
    { exe: 'python3.11', args: []        },
    { exe: 'python',     args: []        },
    { exe: 'py',         args: []        },
  ];
  for (const c of candidates) {
    try {
      const { code } = await spawnAsync(c.exe, [...c.args, '--version']);
      if (code === 0) return c;
    } catch { /* not found — try next */ }
  }
  return null;
}

// Build a process.env copy with NVIDIA CUDA DLL directories prepended to PATH.
// This ensures ctranslate2 / cuDNN DLLs are found even when Electron's PATH
// doesn't include the Python site-packages nvidia subdirectories.
function cudaEnv() {
  const cudaDirs = [
    'C:\\Users\\void_\\AppData\\Local\\Programs\\Python\\Python311\\Lib\\site-packages\\nvidia\\cublas\\bin',
    'C:\\Users\\void_\\AppData\\Local\\Programs\\Python\\Python311\\Lib\\site-packages\\nvidia\\cudnn\\bin',
    'C:\\Users\\void_\\AppData\\Local\\Programs\\Python\\Python311\\Lib\\site-packages\\nvidia\\cuda_nvrtc\\bin',
  ];
  return {
    ...process.env,
    PATH: cudaDirs.join(path.delimiter) + path.delimiter + (process.env.PATH || ''),
  };
}

function naturalSort(a, b) {
  const na = parseInt((a.match(/(\d+)/) || [0, 0])[1], 10);
  const nb = parseInt((b.match(/(\d+)/) || [0, 0])[1], 10);
  if (na !== nb) return na - nb;
  return a.localeCompare(b);
}

// Author/series noise words that should NOT be stripped as part of the title
const TITLE_STOPWORDS = new Set([
  'The','A','An','Of','In','On','At','By','For','To','And','Or','Is','Its',
]);

function cleanTitle(raw) {
  let t = raw;

  // "Author - Title" → keep everything after the first " - "
  const dashIdx = t.indexOf(' - ');
  if (dashIdx > 0) t = t.slice(dashIdx + 3);

  // Strip series/volume suffixes
  t = t.replace(/\s*[,:]?\s*\bBook\s+(?:\d+|[IVXLCDM]+)\b.*/i, '');
  t = t.replace(/\s*[,:]?\s*\bPart\s+(?:\d+|[IVXLCDM]+)\b.*/i, '');
  t = t.replace(/\s*[,:]?\s*\bVol(?:ume)?\s*\.?\s*(?:\d+|[IVXLCDM]+)\b.*/i, '');
  t = t.replace(/\s+#\d+\s*$/, '');
  t = t.replace(/\s*\((?:Unabridged|Abridged|MP3|AAC|Audiobook)[^)]*\)/i, '');
  t = t.replace(/\s*\[(?:Unabridged|Abridged|MP3|AAC|Audiobook)[^\]]*\]/i, '');

  // Strip "Firstname Lastname" author prefix when followed by a capitalised title
  // Both name parts must be ≥2-char Title Case words that are not stopwords
  const m = t.match(/^([A-Z][a-z]{1,}\s+[A-Z][a-z]{1,})\s+(.+)$/);
  if (m) {
    const parts = m[1].split(/\s+/);
    const rest  = m[2];
    if (!TITLE_STOPWORDS.has(parts[0]) && !TITLE_STOPWORDS.has(parts[1]) && /^[A-Z]/.test(rest)) {
      t = rest;
    }
  }

  return t.trim();
}

function bookTitle(folderPath) {
  const raw = path.basename(folderPath)
    .replace(/[_]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleanTitle(raw) || raw;
}

function chapterTitle(filename) {
  const ext = path.extname(filename);
  let name = filename.slice(0, filename.length - ext.length);
  name = name.replace(/^(chapter\s+)?\d+[\s\-_.]+/i, '');
  name = name.replace(/[_-]/g, ' ').replace(/\s+/g, ' ').trim();
  return name || filename.replace(ext, '');
}

async function buildEmbeddedChapters(filePath, existingChapters = []) {
  const ext = path.extname(filePath || '').toLowerCase();
  if (!['.mp4', '.m4a', '.m4b'].includes(ext)) return null;
  try {
    const mm = require('music-metadata');
    const meta = await mm.parseFile(filePath, {
      skipCovers: true,
      duration: true,
      includeChapters: true,
    });
    const embedded = Array.isArray(meta?.format?.chapters) ? meta.format.chapters : [];
    const sampleRate = Number(meta?.format?.sampleRate) || 0;
    if (embedded.length <= 1 || sampleRate <= 0) return null;
    const totalDuration = Number(meta?.format?.duration) || 0;
    return embedded.map((chapter, index) => {
      const startTime = Math.max(0, Number(chapter.sampleOffset) / sampleRate);
      const next = embedded[index + 1];
      const endTime = next
        ? Math.max(startTime, Number(next.sampleOffset) / sampleRate)
        : Math.max(startTime, totalDuration);
      return {
        id: index,
        filename: path.basename(filePath),
        filepath: filePath,
        title: String(chapter.title || existingChapters[index]?.title || `Chapter ${index + 1}`),
        startTime,
        endTime,
        duration: Math.max(0, endTime - startTime),
      };
    });
  } catch (error) {
    console.warn('Embedded chapter parsing skipped:', error.message);
    return null;
  }
}

// ── EPUB helpers ─────────────────────────────────────────────────────────────

function probeContentLength(url, redirectsLeft = 5) {
  return new Promise(resolve => {
    if (!url || redirectsLeft < 0) { resolve(0); return; }
    const https = require('https');
    const http  = require('http');
    const mod   = url.startsWith('https') ? https : http;
    const req = mod.request(url, { method: 'HEAD' }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
        const next = res.headers.location;
        res.resume();
        if (!next) { resolve(0); return; }
        probeContentLength(next, redirectsLeft - 1).then(resolve);
        return;
      }
      const total = Math.max(0, Number(res.headers['content-length']) || 0);
      res.resume();
      resolve(total);
    });
    req.on('error', () => resolve(0));
    req.end();
  });
}

function downloadToFile(url, dest, opts = {}) {
  const { onProgress } = opts;
  return new Promise((resolve, reject) => {
    const https = require('https');
    const http  = require('http');
    const mod   = url.startsWith('https') ? https : http;
    ensureDir(path.dirname(dest));
    // Log first ~80 chars of URL (host + path prefix) for diagnostics
    const urlPreview = url.replace(/X-Amz-[^&]+/g, '…').slice(0, 120);
    dbg('downloadToFile: GET', urlPreview);
    const file  = fs.createWriteStream(dest);
    mod.get(url, res => {
      dbg('downloadToFile: status', res.statusCode, 'dest =', path.basename(dest));
      if (res.statusCode === 301 || res.statusCode === 302) {
        file.close();
        try { fs.unlinkSync(dest); } catch {}
        downloadToFile(res.headers.location, dest, opts).then(resolve).catch(reject);
        return;
      }
      if (res.statusCode !== 200) {
        // Capture error body for diagnostics (S3 returns XML with error code/message)
        let body = '';
        res.on('data', chunk => { body += chunk.toString(); });
        res.on('end', () => {
          file.close();
          try { fs.unlinkSync(dest); } catch {}
          const brief = body.slice(0, 400);
          dbg('downloadToFile: error body =', brief);
          reject(new Error(`Download failed with status ${res.statusCode} — ${brief}`));
        });
        res.on('error', err => { file.close(); try { fs.unlinkSync(dest); } catch {} reject(err); });
        return;
      }
      const total = Math.max(0, Number(res.headers['content-length']) || 0);
      let loaded = 0;
      if (onProgress) onProgress({ loaded, total });
      res.on('data', chunk => {
        loaded += chunk.length;
        if (onProgress) onProgress({ loaded, total });
      });
      res.pipe(file);
      file.on('finish', () => file.close(resolve));
      file.on('error', err => { try { fs.unlinkSync(dest); } catch {} reject(err); });
    }).on('error', err => { dbg('downloadToFile: net error', err.message); try { fs.unlinkSync(dest); } catch {} reject(err); });
  });
}

function decodeEpubEntities(str) {
  return str
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, '\u00a0').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function extractEpubParagraphs(html) {
  html = html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '');
  const paras = [];
  const re = /<(p|h[1-6]|li|blockquote|td|th)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const text = decodeEpubEntities(m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    if (text.length > 8) paras.push(text);
  }
  if (!paras.length) {
    decodeEpubEntities(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
      .split(/\n\n+/).map(s => s.trim()).filter(s => s.length > 8).forEach(p => paras.push(p));
  }
  return paras;
}

async function parseEpubFile(epubPath) {
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(fs.readFileSync(epubPath));

  const containerEntry = zip.file('META-INF/container.xml');
  if (!containerEntry) throw new Error('Not a valid EPUB: missing container.xml');
  const containerXml = await containerEntry.async('string');

  const opfMatch = containerXml.match(/full-path="([^"]+)"/);
  if (!opfMatch) throw new Error('Cannot find OPF path');
  const opfPath = opfMatch[1];
  const opfDir  = opfPath.includes('/') ? opfPath.split('/').slice(0, -1).join('/') : '';

  const opfEntry = zip.file(opfPath);
  if (!opfEntry) throw new Error('Cannot find OPF file: ' + opfPath);
  const opfXml = await opfEntry.async('string');

  // Build manifest id → href
  const manifest = {};
  let mm;
  const maniRe = /<item\b[^>]*>/gi;
  while ((mm = maniRe.exec(opfXml)) !== null) {
    const id   = mm[0].match(/\bid="([^"]+)"/)?.[1];
    const href = mm[0].match(/\bhref="([^"]+)"/)?.[1];
    if (id && href) manifest[id] = href;
  }

  // Spine order
  const spineIds = [];
  const spineRe = /<itemref\b[^>]*idref="([^"]+)"/gi;
  while ((mm = spineRe.exec(opfXml)) !== null) spineIds.push(mm[1]);

  const results = await Promise.all(spineIds.map(async id => {
    const href = manifest[id];
    if (!href) return null;
    // Resolve path within zip
    const parts = (opfDir ? opfDir + '/' + href : href).split('/').reduce((acc, p) => {
      if (p === '..') acc.pop(); else if (p !== '.') acc.push(p);
      return acc;
    }, []);
    const filePath = parts.join('/');
    const entry = zip.file(filePath) || zip.file(href);
    if (!entry) return null;
    try {
      const html = await entry.async('string');
      const paragraphs = extractEpubParagraphs(html);
      if (!paragraphs.length) return null;
      const title = (
        html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim() ||
        html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]+>/g,'')?.trim() ||
        html.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i)?.[1]?.replace(/<[^>]+>/g,'')?.trim() ||
        ''
      );
      return { title: decodeEpubEntities(title), paragraphs };
    } catch { return null; }
  }));

  return results.filter(Boolean);
}

function chunkArray(items, parts) {
  if (!Array.isArray(items) || !items.length || parts <= 0) return [];
  const out = [];
  for (let i = 0; i < parts; i++) {
    const start = Math.floor(i * items.length / parts);
    const end = Math.floor((i + 1) * items.length / parts);
    out.push(items.slice(start, end));
  }
  return out;
}

function chunkParagraphs(paragraphs, parts) {
  return chunkArray(paragraphs.filter(Boolean), Math.max(1, parts))
    .filter(group => group.length > 0);
}

function normalizeChapterMatchText(value, bookTitle = '') {
  let text = String(value || '').toLowerCase().replace(/&[^;\s]+;/g, ' ');
  text = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (bookTitle) {
    const normBook = String(bookTitle).toLowerCase().replace(/[^a-z0-9]/g, '');
    const normText = text.replace(/[^a-z0-9]/g, '');
    if (normBook && normText.startsWith(normBook)) {
      let matched = 0;
      let i = 0;
      while (i < text.length && matched < normBook.length) {
        if (/[a-z0-9]/i.test(text[i])) matched++;
        i++;
      }
      while (i < text.length && /[\s\-_:.,]/.test(text[i])) i++;
      text = text.slice(i).trim();
    }
  }
  return text.replace(/[^a-z0-9]+/g, '');
}

function romanToInt(value) {
  const roman = String(value || '').toUpperCase();
  if (!/^[IVXLCDM]+$/.test(roman)) return null;
  const map = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let total = 0;
  let prev = 0;
  for (let i = roman.length - 1; i >= 0; i--) {
    const cur = map[roman[i]] || 0;
    total += cur < prev ? -cur : cur;
    prev = cur;
  }
  return total || null;
}

function wordToInt(value) {
  const words = {
    one: 1, two: 2, three: 3, four: 4, five: 5,
    six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
    sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
    twentyone: 21, twentytwo: 22, twentythree: 23, twentyfour: 24, twentyfive: 25,
    twentysix: 26, twentyseven: 27, twentyeight: 28, twentynine: 29, thirty: 30,
  };
  const key = String(value || '').toLowerCase().replace(/[^a-z]/g, '');
  return words[key] || null;
}

function extractChapterNumber(value) {
  if (!value) return null;
  const arabic = String(value).match(/\d{1,4}/);
  if (arabic) return parseInt(arabic[0], 10);
  const roman = String(value).match(/\b([ivxlcdm]+)\b/i);
  if (roman) return romanToInt(roman[1]);
  const word = String(value).match(/\b([a-z]+(?:[\s-][a-z]+)?)\b/i);
  if (word) return wordToInt(word[1]);
  return null;
}

function buildChapterMatchMeta(title = '', paragraphs = [], bookTitle = '') {
  const textCandidates = [
    String(title || '').trim(),
    String(paragraphs?.[0] || '').trim(),
    String(paragraphs?.find(p => /\b(?:prologue|epilogue|chapter|part|ch\.)\b/i.test(p)) || '').trim(),
  ].filter(Boolean);
  const first = textCandidates[0] || '';
  const joined = textCandidates.join(' ');
  const lower = joined.toLowerCase();
  const key = normalizeChapterMatchText(first || joined, bookTitle);

  if (/\bprologue\b/i.test(lower)) {
    return { kind: 'prologue', number: 0, key: key || 'prologue' };
  }
  if (/\bepilogue\b/i.test(lower)) {
    return { kind: 'epilogue', number: Number.MAX_SAFE_INTEGER, key: key || 'epilogue' };
  }

  const chapterLike = joined.match(/\b(chapter|ch\.|part)\s+([a-z0-9ivxlcdm-]+)/i);
  if (chapterLike) {
    const number = extractChapterNumber(chapterLike[2]);
    if (number != null) {
      return { kind: chapterLike[1].toLowerCase().startsWith('part') ? 'part' : 'numbered', number, key: `chapter${number}` };
    }
  }

  const bareNumber = extractChapterNumber(first);
  if (bareNumber != null && /^(?:\d+|[ivxlcdm]+|[a-z\s-]+)$/i.test(first)) {
    return { kind: 'numbered', number: bareNumber, key: `chapter${bareNumber}` };
  }

  return { kind: 'named', number: null, key };
}

function scoreChapterMatch(sectionMeta, audioMeta, audioIndex) {
  if (!sectionMeta || !audioMeta) return 0;
  let score = 0;

  if (sectionMeta.kind === 'prologue' && audioMeta.kind === 'prologue') score += 14;
  if (sectionMeta.kind === 'epilogue' && audioMeta.kind === 'epilogue') score += 14;
  if (sectionMeta.number != null && audioMeta.number != null && sectionMeta.number === audioMeta.number) score += 14;

  if (sectionMeta.key && audioMeta.key) {
    if (sectionMeta.key === audioMeta.key) score += 10;
    else if (sectionMeta.key.includes(audioMeta.key) || audioMeta.key.includes(sectionMeta.key)) score += 6;
  }

  if (!score && sectionMeta.kind === 'numbered' && sectionMeta.number === audioIndex + 1) score += 8;
  return score;
}

function epubSectionStats(section, bookTitle = '') {
  const title = String(section?.title || '').trim();
  const paragraphs = Array.isArray(section?.paragraphs) ? section.paragraphs : [];
  const text = paragraphs.join(' ').replace(/\s+/g, ' ').trim();
  const words = text ? text.split(/\s+/).length : 0;
  const lower = text.toLowerCase();
  const titleLower = title.toLowerCase();
  const heading = `${title} ${paragraphs[0] || ''}`.toLowerCase();
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const metadataPatterns = [
    /all rights reserved/g,
    /\bcopyright\b/g,
    /\bisbn\b/g,
    /\bpublisher\b/g,
    /\bpublished by\b/g,
    /\blibrary of congress\b/g,
    /\bcover design\b/g,
    /\btext copyright\b/g,
    /\bebook\b/g,
    /\btable of contents\b/g,
    /\bcontents\b/g,
    /\bdedication\b/g,
    /\backnowledg(?:e)?ments?\b/g,
    /\bmap\b/g,
    /\billustration\b/g,
    /\bpreview\b/g,
    /\bexcerpt\b/g,
    /\bbonus\b/g,
    /\balso by\b/g,
    /\bpraise for\b/g,
    /\babout the author\b/g,
  ];
  const metadataHits = metadataPatterns.reduce((sum, re) => sum + ((lower.match(re) || []).length), 0);
  const sentenceHits = (text.match(/[.!?][\s"']+[A-Z]/g) || []).length;
  const dialogueHits = (text.match(/["“”]/g) || []).length;
  const shortParas = paragraphs.filter(p => p.trim().split(/\s+/).length <= 8).length;
  const titleRepeat = bookTitle && norm(title).startsWith(norm(bookTitle));
  const titleOnly = bookTitle && norm(text.slice(0, Math.min(text.length, 160))) === norm(bookTitle);

  let nonStoryScore = metadataHits * 3;
  if (titleRepeat) nonStoryScore += 3;
  if (titleOnly) nonStoryScore += 4;
  if (words < 40) nonStoryScore += 2;
  if (words < 18) nonStoryScore += 2;
  if (paragraphs.length && shortParas / paragraphs.length > 0.7) nonStoryScore += 2;
  if (/^(contents?|copyright|dedication|acknowledg(?:e)?ments?|map|preview|excerpt|bonus)/i.test(title)) nonStoryScore += 4;

  let storyScore = 0;
  if (words >= 120) storyScore += 3;
  if (sentenceHits >= 3) storyScore += 2;
  if (dialogueHits >= 2) storyScore += 1;
  if (paragraphs.length >= 3) storyScore += 1;
  if (/^chapter\b|^prologue\b|^epilogue\b|^part\b/i.test(titleLower)) storyScore += 2;

  return {
    title,
    paragraphs,
    words,
    metadataHits,
    nonStoryScore,
    storyScore,
    likelyNonStory: nonStoryScore >= 5 && storyScore <= 2,
    likelyStory: storyScore >= 3 && nonStoryScore <= 4,
    marker: buildChapterMatchMeta(title, paragraphs, bookTitle),
    text,
  };
}

function detectStoryBounds(sections, bookTitle = '', audioChapters = []) {
  if (!sections.length) return { start: 0, end: -1, stats: [] };
  const stats = sections.map(section => epubSectionStats(section, bookTitle));

  let start = 0;
  const firstAudioMeta = audioChapters.length
    ? buildChapterMatchMeta(audioChapters[0]?.title || `Chapter 1`, [], bookTitle)
    : null;
  if (firstAudioMeta) {
    for (let i = 0; i < Math.min(stats.length, 20); i++) {
      const here = stats[i];
      const matchScore = scoreChapterMatch(here.marker, firstAudioMeta, 0);
      const looksStoryish = here.likelyStory || here.storyScore >= here.nonStoryScore || here.words >= 80;
      if (matchScore >= 10 || (matchScore >= 6 && looksStoryish)) {
        start = i;
        break;
      }
    }
  }

  for (let i = 0; i < stats.length; i++) {
    if (i < start) continue;
    const here = stats[i];
    const next = stats[i + 1];
    const looksLikeStart = here.likelyStory || (
      here.storyScore >= here.nonStoryScore &&
      here.words >= 80 &&
      !(here.metadataHits >= 2 && here.words < 120)
    );
    const windowSupport = !next || next.likelyStory || next.storyScore >= next.nonStoryScore;
    if (looksLikeStart && windowSupport) {
      start = i;
      break;
    }
  }

  let end = stats.length - 1;
  for (let i = stats.length - 1; i >= start; i--) {
    const here = stats[i];
    const prev = stats[i - 1];
    const looksLikeTail = here.likelyNonStory && (
      i === stats.length - 1 ||
      (prev && prev.likelyNonStory)
    );
    if (looksLikeTail) {
      end = i - 1;
      continue;
    }
    break;
  }

  if (end < start) end = stats.length - 1;
  return { start, end, stats };
}

function buildSectionStartIndexes(totalSections, desired, anchors) {
  const starts = Array(desired).fill(0);
  const sorted = anchors
    .filter(a => a && a.audioIndex >= 0 && a.audioIndex < desired && a.sectionIndex >= 0 && a.sectionIndex < totalSections)
    .sort((a, b) => a.audioIndex - b.audioIndex || a.sectionIndex - b.sectionIndex)
    .filter((anchor, i, arr) => i === 0 || (anchor.audioIndex !== arr[i - 1].audioIndex && anchor.sectionIndex > arr[i - 1].sectionIndex));

  if (!sorted.length || sorted[0].audioIndex !== 0) {
    sorted.unshift({ audioIndex: 0, sectionIndex: 0 });
  }

  const last = sorted[sorted.length - 1];
  if (last.audioIndex !== desired - 1) {
    sorted.push({ audioIndex: desired - 1, sectionIndex: Math.max(0, totalSections - 1) });
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const left = sorted[i];
    const right = sorted[i + 1];
    const audioSpan = Math.max(1, right.audioIndex - left.audioIndex);
    const sectionSpan = Math.max(0, right.sectionIndex - left.sectionIndex);
    for (let step = 0; step <= audioSpan; step++) {
      const audioIndex = left.audioIndex + step;
      const offset = Math.floor(sectionSpan * step / audioSpan);
      starts[audioIndex] = Math.min(totalSections - 1, left.sectionIndex + offset);
    }
  }

  for (let i = 1; i < starts.length; i++) {
    starts[i] = Math.max(starts[i], starts[i - 1] + 1);
  }
  for (let i = starts.length - 2; i >= 0; i--) {
    starts[i] = Math.min(starts[i], starts[i + 1] - 1);
  }

  starts[0] = 0;
  for (let i = 1; i < starts.length; i++) {
    starts[i] = Math.max(i, Math.min(starts[i], totalSections - (desired - i)));
  }
  return starts;
}

function groupStorySectionsByAudioChapters(storySections, audioChapters) {
  const desired = Math.max(1, audioChapters.length);
  if (!storySections.length) return [];
  if (storySections.length === desired) {
    return storySections.map((ch, i) => ({
      title: audioChapters[i]?.title || ch.title || `Chapter ${i + 1}`,
      paragraphs: ch.paragraphs,
      sourceCount: 1,
    }));
  }
  if (storySections.length < desired) return null;

  const audioMeta = audioChapters.map((ch, i) => buildChapterMatchMeta(ch?.title || `Chapter ${i + 1}`));
  const anchors = [];

  for (let audioIndex = 0; audioIndex < desired; audioIndex++) {
    let best = null;
    for (let sectionIndex = 0; sectionIndex < storySections.length; sectionIndex++) {
      const section = storySections[sectionIndex];
      const meta = buildChapterMatchMeta(section.title, section.paragraphs);
      const score = scoreChapterMatch(meta, audioMeta[audioIndex], audioIndex);
      if (score >= 8 && (!best || score > best.score || (score === best.score && sectionIndex < best.sectionIndex))) {
        best = { audioIndex, sectionIndex, score };
      }
    }
    if (best) anchors.push(best);
  }

  const usableAnchors = [];
  let lastSectionIndex = -1;
  for (const anchor of anchors.sort((a, b) => a.audioIndex - b.audioIndex || a.sectionIndex - b.sectionIndex)) {
    if (anchor.sectionIndex <= lastSectionIndex) continue;
    usableAnchors.push(anchor);
    lastSectionIndex = anchor.sectionIndex;
  }

  if (!usableAnchors.length) return null;

  const starts = buildSectionStartIndexes(storySections.length, desired, usableAnchors);
  return starts.map((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1] : storySections.length;
    const group = storySections.slice(start, Math.max(start + 1, end));
    return {
      title: audioChapters[i]?.title || group.find(ch => ch.title)?.title || `Chapter ${i + 1}`,
      paragraphs: group.flatMap(ch => ch.paragraphs),
      sourceCount: group.length,
    };
  });
}

function mapStorySectionsToChapters(storySections, targetCount, audioChapters = []) {
  if (!storySections.length) return [];
  const desired = Math.max(1, parseInt(targetCount, 10) || storySections.length);

  if (audioChapters.length === desired) {
    const mapped = groupStorySectionsByAudioChapters(storySections, audioChapters);
    if (mapped?.length === desired) return mapped;
  }

  if (storySections.length > desired) {
    const grouped = chunkArray(storySections, desired).filter(group => group.length > 0);
    return grouped.map((group, i) => ({
      title: audioChapters[i]?.title || group.find(ch => ch.title)?.title || `Chapter ${i + 1}`,
      paragraphs: group.flatMap(ch => ch.paragraphs),
      sourceCount: group.length,
    }));
  }

  const allParagraphs = storySections.flatMap(ch => ch.paragraphs);
  const split = chunkParagraphs(allParagraphs, desired);
  return split.map((paragraphs, i) => ({
    title: audioChapters[i]?.title || storySections[i]?.title || `Chapter ${i + 1}`,
    paragraphs,
    sourceCount: 0,
  }));
}

function normalizeEpubChapters(parsed, targetCount, audioChapters = [], bookTitle = '') {
  const clean = (parsed || []).filter(ch => Array.isArray(ch.paragraphs) && ch.paragraphs.length);
  if (!clean.length) return { sections: [], storyStartIndex: 0, frontMatterCount: 0, storyCount: 0 };

  const { start, end, stats } = detectStoryBounds(clean, bookTitle, audioChapters);
  const frontMatter = clean.slice(0, start).map((section, i) => ({
    title: section.title || `Front Matter ${i + 1}`,
    paragraphs: section.paragraphs,
    kind: 'frontMatter',
    rawIndex: i,
    syncIndex: null,
    score: stats[i]?.nonStoryScore || 0,
  }));
  const storyRaw = clean.slice(start, end + 1);
  const backMatter = clean.slice(end + 1).map((section, i) => ({
    title: section.title || `Back Matter ${i + 1}`,
    paragraphs: section.paragraphs,
    kind: 'backMatter',
    rawIndex: end + 1 + i,
    syncIndex: null,
    score: stats[end + 1 + i]?.nonStoryScore || 0,
  }));
  const storyChapters = mapStorySectionsToChapters(storyRaw, targetCount, audioChapters).map((section, i) => ({
    title: audioChapters[i]?.title || section.title || `Chapter ${i + 1}`,
    paragraphs: section.paragraphs,
    kind: 'story',
    syncIndex: i,
  }));
  const sections = [...frontMatter, ...storyChapters, ...backMatter];
  const audioToEpub = Array.from({ length: storyChapters.length }, (_, i) => frontMatter.length + i);
  const epubToAudio = sections.map(section => section.kind === 'story' ? section.syncIndex : null);

  return {
    sections,
    audioToEpub,
    epubToAudio,
    storyStartIndex: frontMatter.length,
    frontMatterCount: frontMatter.length,
    backMatterCount: backMatter.length,
    storyCount: storyChapters.length,
  };
}

// ── App setup ────────────────────────────────────────────────────────────────

// Required on Windows for notifications to appear in the Action Center
// Dev: use execPath so Windows registers notifications under the electron process.
// Packaged: use the real app ID that matches the NSIS installer.
if (process.platform === 'win32') {
  app.setAppUserModelId(app.isPackaged ? 'com.sanctum.archive' : process.execPath);
}

// ── Auto-updater ──────────────────────────────────────────────────────────────
// Only active in packaged builds (electron-updater checks GitHub Releases).
// userData (AppData/Roaming/Grimoire) is NEVER touched by the installer or
// updater — electron-builder NSIS only writes to the app installation directory.

function initAutoUpdater() {
  if (!app.isPackaged) {
    dbg('autoUpdater: skipped in dev mode');
    return;
  }
  let autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (e) {
    dbg('autoUpdater: electron-updater not available -', e.message);
    return;
  }

  autoUpdater.autoDownload        = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.logger = { info: (...a) => dbg('[updater]', ...a), warn: (...a) => dbg('[updater]', ...a), error: (...a) => dbg('[updater]', ...a), debug: () => {} };

  autoUpdater.on('update-available', info => {
    dbg('autoUpdater: update available -', info.version);
    mainWindow?.webContents.send('update:available', { version: info.version });
  });

  autoUpdater.on('download-progress', progress => {
    mainWindow?.webContents.send('update:progress', {
      percent: Math.round(progress.percent),
      transferred: progress.transferred,
      total: progress.total,
      bytesPerSecond: progress.bytesPerSecond,
    });
  });

  autoUpdater.on('update-downloaded', info => {
    dbg('autoUpdater: download complete -', info.version);
    mainWindow?.webContents.send('update:downloaded', { version: info.version });
  });

  autoUpdater.on('error', err => {
    dbg('autoUpdater: error -', err.message);
    // Silent — don't surface update errors to the user
  });

  // Check once 4 seconds after launch so startup isn't blocked
  setTimeout(() => {
    autoUpdater.checkForUpdates().catch(e => dbg('autoUpdater: checkForUpdates failed -', e.message));
  }, 4000);

  ipcMain.handle('update:download', () =>
    autoUpdater.downloadUpdate().catch(e => ({ error: e.message }))
  );

  ipcMain.handle('update:install', () => {
    autoUpdater.quitAndInstall(false, true);
  });
}

app.whenReady().then(async () => {
  registerHomeBackgroundIPC();
  db = loadDb();
  migrateCollectionKinds();
  duplicateMediaIdsPendingCloudCleanup = reconcileDuplicateLocalBooks();
  initSupabase();
  deviceId = loadOrCreateDeviceId(deviceFilePath());
  sanctumSync = new SanctumSync({
    supabase,
    getUser: () => currentUser,
    getLocalMedia: mediaId => db?.books?.[mediaId] || (db?.manhwa?.[mediaId] ? { ...db.manhwa[mediaId], mediaKind: 'manhwa' } : db?.screens?.[mediaId]) || null,
    deviceId,
    log: (...args) => dbg('sanctum-sync:', ...args),
    onProgress: () => mainWindow?.webContents.send('sync:progress', null),
  });
  dbg('startup: packaged =', app.isPackaged, '| userData =', app.getPath('userData'));
  const s3cfgExists = fs.existsSync(s3ConfigPath());
  dbg('startup: s3-config.json present =', s3cfgExists);
  const _startCfg = loadS3Config();
  const _cfgSource  = process.env.AWS_ACCESS_KEY_ID ? 'env (.env file)' : (s3cfgExists ? 'file (s3-config.json)' : 'none');
  console.log('[Sanctum] Object storage config:', _cfgSource, '| configured:', Boolean(_startCfg.accessKeyId), '| bucket:', _startCfg.bucket);
  loadQueue();
  await loadSession();
  if (currentUser) {
    await cleanupDuplicateCloudMedia(duplicateMediaIdsPendingCloudCleanup)
      .then(result => dbg('sanctum-library: duplicate cloud cleanup', result))
      .catch(error => dbg('sanctum-library: duplicate cloud cleanup failed -', error.message));
    duplicateMediaIdsPendingCloudCleanup = [];
    await remapForeignOwnedAudiobooks()
      .then(result => dbg('sanctum-audio: ownership reconciliation', result))
      .catch(error => dbg('sanctum-audio: ownership reconciliation failed -', error.message));
    await recoverHollowRemoteAudiobooks()
      .then(result => dbg('sanctum-audio: local media recovery', result))
      .catch(error => dbg('sanctum-audio: local media recovery failed -', error.message));
    const discardedOperations = discardOrphanedMediaOperations();
    if (discardedOperations) dbg('sanctum-sync: discarded orphaned operations =', discardedOperations);
    const registerPromise = sanctumSync.registerDevice({
      name: require('os').hostname(),
      appVersion: app.getVersion(),
    }).catch(error => {
      dbg('sanctum-sync: device registration failed -', error.message);
      return { error: error.message };
    });
    const bootstrapPromise = (process.env.SANCTUM_SYNC_ONLY === '1' ? bootstrapLocalMediaSync() : Promise.resolve({ skipped: true, reason: 'manual-refresh' }))
      .then(result => dbg('sanctum-sync: bootstrap', result))
      .catch(error => dbg('sanctum-sync: bootstrap failed -', error.message));
    if (process.env.SANCTUM_SYNC_ONLY === '1') {
      await Promise.all([registerPromise, bootstrapPromise]);
      app.quit();
      return;
    }
  } else if (process.env.SANCTUM_SYNC_ONLY === '1') {
    dbg('sanctum-sync: headless sync skipped because no saved account session exists');
    app.quit();
    return;
  }
  createWindow();
  // The reader/source stack is archived on this branch. Keep its IPC surface
  // intact for the archived code, but do not start its Java service or jobs.
  sourceHub = new SourceHub({
    userDataPath: app.getPath('userData'),
    log: (...args) => dbg(...args),
  });
  sourceHub.on('progress', payload => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send('sourceHub:progress', payload);
    }
  });
  registerIPC();
  resumeNovelAcquisitions();
  initAutoUpdater();
  // Local edits schedule publication; retries run when the user refreshes.
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  sourceHub?.stop();
});

function createWindow() {
  mainWindow = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 960,
      minHeight: 640,
      frame: false,
      backgroundColor: '#0a0a0f',
      icon: path.join(__dirname, 'assets', 'sanctum-app-icon.ico'),
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        preload: path.join(__dirname, 'preload.js'),
      webSecurity: false,
    },
  });
  require('./src/main/app-zoom').installAppZoom(mainWindow, app.getPath('userData'));
  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));
}

function novelCrawlerRoot() {
  return path.join(app.getPath('userData'), 'novel-crawler');
}

function novelCrawlerPython() {
  return process.platform === 'win32'
    ? path.join(novelCrawlerRoot(), 'runtime-py311', 'Scripts', 'python.exe')
    : path.join(novelCrawlerRoot(), 'runtime-py311', 'bin', 'python');
}

function novelAcquisitionsRoot() {
  return path.join(novelCrawlerRoot(), 'acquisitions');
}

function novelJobStatePath(outputDir) {
  return path.join(outputDir, 'job.json');
}

function publicNovelJob(job) {
  if (!job) return null;
  const {
    controller, promise, childProcess, kill, lastPersistedAt, senderId, ...safe
  } = job;
  return safe;
}

function persistNovelJob(job, force = false) {
  const now = Date.now();
  if (!force && now - Number(job.lastPersistedAt || 0) < 400) return;
  job.lastPersistedAt = now;
  ensureDir(job.outputDir);
  const target = novelJobStatePath(job.outputDir);
  const temporary = `${target}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(publicNovelJob(job), null, 2), 'utf8');
  fs.renameSync(temporary, target);
}

function broadcastNovelJob(job) {
  const payload = publicNovelJob(job);
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) sendNovelProgress(window.webContents, payload);
  }
}

function updateNovelJob(job, patch, force = false) {
  Object.assign(job, patch, { updatedAt: new Date().toISOString() });
  persistNovelJob(job, force);
  broadcastNovelJob(job);
}

function loadPersistedNovelJobs() {
  const root = novelAcquisitionsRoot();
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => safeReadJson(novelJobStatePath(path.join(root, entry.name)), null))
    .filter(Boolean)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

function sendNovelProgress(sender, payload) {
  try { sender.send('novels:progress', payload); } catch {}
}

function stripAnsi(value) {
  return String(value || '').replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, '');
}

function safeNovelUrl(value) {
  try {
    const parsed = new URL(String(value || ''));
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function runNovelProcess(python, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(python, args, {
      cwd: options.cwd || novelCrawlerRoot(),
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUNBUFFERED: '1',
        NO_COLOR: '1',
        TERM: 'dumb',
        ...(options.env || {}),
      },
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timeoutMs = Math.max(1_000, Number(options.timeoutMs) || 10 * 60_000);
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      reject(new Error('The acquisition process timed out. Please try again or choose another source.'));
    }, timeoutMs);
    child.stdout?.on('data', chunk => {
      stdout += chunk.toString();
      options.onOutput?.(stripAnsi(chunk.toString()));
    });
    child.stderr?.on('data', chunk => {
      stderr += chunk.toString();
      options.onOutput?.(stripAnsi(chunk.toString()));
    });
    child.once('error', error => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(error);
    });
    child.once('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (code === 0) resolve({ stdout: stripAnsi(stdout), stderr: stripAnsi(stderr) });
      else reject(new Error(stripAnsi(stderr || stdout).trim() || `Crawler exited with code ${code}.`));
    });
    options.onSpawn?.(child);
  });
}

async function findNovelBootstrapPython() {
  const candidates = process.platform === 'win32'
    ? [
        { command: 'py', prefix: ['-3.11'] },
        { command: 'py', prefix: ['-3.12'] },
        { command: 'py', prefix: ['-3.13'] },
        { command: 'py', prefix: ['-3.10'] },
        { command: 'python', prefix: [] },
      ]
    : [{ command: 'python3', prefix: [] }, { command: 'python', prefix: [] }];
  for (const candidate of candidates) {
    try {
      await runNovelProcess(candidate.command, [
        ...candidate.prefix,
        '-c',
        'import sys; raise SystemExit(0 if (3, 9) <= sys.version_info[:2] < (3, 14) else 1)',
      ], { timeoutMs: 10_000 });
      return candidate;
    } catch {}
  }
  throw new Error('Python 3.9–3.13 is required. Install Python 3.11, then try again.');
}

async function findGeneratedEpub(root) {
  const entries = await fs.promises.readdir(root, { withFileTypes: true });
  const candidates = [];
  for (const entry of entries) {
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) candidates.push(...await findGeneratedEpub(fullPath));
    else if (entry.isFile() && path.extname(entry.name).toLowerCase() === '.epub') {
      const stat = await fs.promises.stat(fullPath);
      candidates.push({ path: fullPath, mtime: stat.mtimeMs, size: stat.size });
    }
  }
  return candidates.sort((a, b) => b.mtime - a.mtime)[0] || null;
}

function parseNovelSearchOutput(output) {
  const groups = [];
  let current = null;
  for (const rawLine of String(output || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    const title = line
      .replace(/^[^\p{L}\p{N}]+/u, '')
      .replace(/\s*\(\d+\s+results?\)\s*$/i, '')
      .trim();
    if (title && /\(\d+\s+results?\)\s*$/i.test(line)) {
      current = { id: crypto.randomUUID(), title: title.slice(0, 200), sources: [] };
      groups.push(current);
      continue;
    }
    const urlMatch = line.match(/https?:\/\/[^\s<>"']+/i);
    if (urlMatch) {
      const url = safeNovelUrl(urlMatch[0]);
      if (!url || !current) continue;
      current.sources.push({ url, domain: new URL(url).hostname.replace(/^www\./, ''), info: '' });
      novelSearchUrls.add(url);
      continue;
    }
    if (current?.sources.length && line && !/searching|source\/s|it\/s/i.test(line)) {
      current.sources[current.sources.length - 1].info = line.slice(0, 300);
      continue;
    }
  }
  return groups.filter(group => group.sources.length);
}

function normalizeNovelTitle(value) {
  return String(value || '').toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function novelResultScore(title, query) {
  const candidate = normalizeNovelTitle(title);
  const wanted = normalizeNovelTitle(query);
  if (candidate === wanted) return 1000;
  if (candidate.startsWith(wanted)) return 750;
  if (candidate.includes(wanted)) return 600;
  const words = wanted.split(' ').filter(Boolean);
  return words.reduce((score, word) => score + (candidate.includes(word) ? 40 : 0), 0);
}

async function fetchNovelResource(url, options = {}) {
  return sourceNetwork().fetch(url, options);
}

async function searchQuickNovelProviders(query, signal) {
  const results = await require('./src/main/novel-sources').searchSources(query, signal, fetchNovelResource);
  for (const result of results) for (const source of result.sources) novelSearchUrls.add(source.url);
  return results;
}

function mergeAndRankNovelResults(resultSets, query) {
  const merged = new Map();
  for (const results of resultSets) {
    for (const result of results || []) {
      const key = normalizeNovelTitle(result.title);
      if (!key) continue;
      const existing = merged.get(key) || { id: result.id || crypto.randomUUID(), title: result.title, sources: [] };
      for (const source of result.sources || []) {
        if (!existing.sources.some(item => item.url === source.url)) existing.sources.push(source);
      }
      merged.set(key, existing);
    }
  }
  return [...merged.values()]
    .sort((a, b) => novelResultScore(b.title, query) - novelResultScore(a.title, query) || b.sources.length - a.sources.length)
    .slice(0, 25);
}

function decodeNovelHtml(value) {
  return String(value || '')
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, decimal) => String.fromCodePoint(parseInt(decimal, 10)))
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>');
}

function extractHtmlMatch(html, pattern, fallback = '') {
  const match = String(html || '').match(pattern);
  return decodeNovelHtml(match?.[1] || fallback).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function cleanChapterHtml(html) {
  const document = String(html || '');
  const rootStart = document.search(/<div[^>]*class=["'][^"']*chapter-text[^"']*["'][^>]*>/i);
  if (rootStart < 0) throw new Error('The selected source returned an unreadable chapter.');
  const openingEnd = document.indexOf('>', rootStart);
  const remaining = document.slice(openingEnd + 1);
  const boundaryCandidates = [
    remaining.search(/<[^>]+class=["'][^"']*comments-section[^"']*["']/i),
    remaining.search(/<div[^>]+id=["']comments/i),
    remaining.search(/<div[^>]+id=["']commentModal/i),
    remaining.search(/<\/main>/i),
  ].filter(index => index >= 0);
  const bounded = remaining.slice(0, boundaryCandidates.length ? Math.min(...boundaryCandidates) : remaining.length);
  const paragraphs = [...bounded.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map(match => {
      const text = decodeNovelHtml(
        match[1]
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<[^>]+>/g, ''),
      ).replace(/\r/g, '').trim();
      return text ? `<p>${epubXml(text).replace(/\n/g, '<br/>')}</p>` : '';
    })
    .filter(Boolean);
  if (!paragraphs.length) throw new Error('The selected source returned an empty chapter.');
  return paragraphs.join('');
}

function epubXml(value) {
  return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

async function withNovelRetry(task, options = {}) {
  return withSourceRetry(task, options);
}

async function validateNovelEpub(epubPath, expectedChapterCount) {
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(await fs.promises.readFile(epubPath), { checkCRC32: true });
  const mimetype = await zip.file('mimetype')?.async('string');
  if (mimetype !== 'application/epub+zip') throw new Error('EPUB validation failed: invalid mimetype.');
  if (!zip.file('META-INF/container.xml') || !zip.file('OEBPS/content.opf') || !zip.file('OEBPS/nav.xhtml')) {
    throw new Error('EPUB validation failed: required package files are missing.');
  }
  const chapters = Object.keys(zip.files).filter(name => /^OEBPS\/chapter-\d+\.xhtml$/i.test(name));
  if (chapters.length !== expectedChapterCount) {
    throw new Error(`EPUB validation failed: expected ${expectedChapterCount} chapters, found ${chapters.length}.`);
  }
  for (const name of chapters) {
    const xhtml = await zip.file(name).async('string');
    if (!/<html\b[^>]*xmlns=["']http:\/\/www\.w3\.org\/1999\/xhtml["']/i.test(xhtml)
      || !/<body\b/i.test(xhtml) || !/<\/body>\s*<\/html>\s*$/i.test(xhtml)) {
      throw new Error(`EPUB validation failed: ${name} is malformed.`);
    }
  }
  return { chapterCount: chapters.length, size: (await fs.promises.stat(epubPath)).size };
}

async function buildLightNovelWorldEpub(options) {
  return require('./src/main/novel-lightnovelworld').downloadLightNovelWorld({ ...options,
    fetchResource: fetchNovelResource, packageEpub: packageNovelEpub, xml: epubXml,
    extract: extractHtmlMatch, clean: cleanChapterHtml,
  });
}

async function packageNovelEpub({ actualTitle, author, coverUrl, chapters, outputDir, signal, onProgress }) {
  const JSZip = require('jszip');
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', '<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const uuid = crypto.randomUUID();
  let coverName = null;
  if (coverUrl) {
    try {
      const cover = await withNovelRetry(
        () => fetchNovelResource(coverUrl, { signal, responseType: 'buffer', timeoutMs: 10_000 }),
        { signal, attempts: 2, label: 'Cover image' },
      );
      coverName = 'cover.jpg';
      zip.file(`OEBPS/${coverName}`, cover);
      await fs.promises.writeFile(path.join(outputDir, coverName), cover);
    } catch (error) { if (signal?.aborted) throw error; }
  }
  if (signal?.aborted) throw new DOMException('Acquisition cancelled.', 'AbortError');
  const chapterManifest = chapters.map((_, index) => `<item id="ch${index + 1}" href="chapter-${index + 1}.xhtml" media-type="application/xhtml+xml"/>`).join('');
  const chapterSpine = chapters.map((_, index) => `<itemref idref="ch${index + 1}"/>`).join('');
  const coverManifest = coverName ? `<item id="cover" href="${coverName}" media-type="image/jpeg" properties="cover-image"/>` : '';
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">urn:uuid:${uuid}</dc:identifier><dc:title>${epubXml(actualTitle)}</dc:title><dc:creator>${epubXml(author)}</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')}</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${coverManifest}${chapterManifest}</manifest><spine>${chapterSpine}</spine></package>`);
  zip.file('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Contents</title></head><body><nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops"><ol>${chapters.map((chapter, index) => `<li><a href="chapter-${index + 1}.xhtml">Chapter ${chapter.number}</a></li>`).join('')}</ol></nav></body></html>`);
  for (let index = 0; index < chapters.length; index++) {
    zip.file(`OEBPS/chapter-${index + 1}.xhtml`, await fs.promises.readFile(chapters[index].checkpoint));
  }
  onProgress?.(90, 'Binding the EPUB…');
  const epubPath = path.join(outputDir, `${actualTitle.replace(/[<>:"/\\|?*\x00-\x1F]/g, '').slice(0, 120) || 'novel'}.epub`);
  const temporaryEpub = `${epubPath}.part`;
  await fs.promises.writeFile(temporaryEpub, await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  }));
  await fs.promises.rename(temporaryEpub, epubPath);
  onProgress?.(96, 'Validating the completed volume…', {
    completed: chapters.length,
    total: chapters.length,
  });
  await validateNovelEpub(epubPath, chapters.length);
  return { epubPath, coverPath: coverName ? path.join(outputDir, coverName) : null, title: actualTitle, author, chapterCount: chapters.length };
}

async function buildChikariEpub(options) {
  return require('./src/main/novel-chikari').downloadChikari({ ...options,
    fetchResource: fetchNovelResource, packageEpub: packageNovelEpub, xml: epubXml,
  });
}

function isNativeNovelSource(source) {
  return ['chikari.moe', 'novelping.com', 'lightnovelworld.org'].includes(new URL(source.url).hostname);
}

async function buildNativeNovelJob(job, onWait) {
  const { normalize } = require('./src/main/novel-sources');
  const primary = { url: job.payload.url, provider: job.payload.provider };
  const current = job.activeSource || primary;
  const attempt = async source => {
    const alternate = source.url !== primary.url;
    const outputDir = alternate ? path.join(job.outputDir, 'alternate-' + crypto.createHash('sha256').update(source.url).digest('hex').slice(0, 16)) : job.outputDir;
    const options = { ...job.payload, url: source.url, outputDir, signal: job.controller.signal, onWait,
      expectedIdentity: alternate ? job.bookIdentity : null,
      fetchResource: fetchNovelResource, packageEpub: packageNovelEpub, xml: epubXml, clean: cleanChapterHtml,
      onIdentity: identity => {
        const changed = job.activeSource?.url && job.activeSource.url !== source.url;
        updateNovelJob(job, { bookIdentity: job.bookIdentity || identity, activeSource: source,
          ...(changed ? { completed: 0, total: 0, progress: 1 } : {}),
        }, true);
      },
      onProgress: (progress, message, detail = {}) => updateNovelJob(job, {
        status: 'running', stage: 'download', retryAt: null, progress, message,
        completed: detail.completed ?? job.completed ?? 0, total: detail.total ?? job.total ?? 0,
        currentChapter: detail.chapterNumber ?? job.currentChapter ?? null,
      }),
    };
    const host = new URL(source.url).hostname;
    const artifact = host === 'chikari.moe' ? await require('./src/main/novel-chikari').downloadChikari(options)
      : host === 'novelping.com' ? await require('./src/main/novel-novelbin').downloadNovelBin(options)
        : await buildLightNovelWorldEpub(options);
    return { ...artifact, sourceUrl: source.url };
  };
  try { return await attempt(current); }
  catch (error) {
    if (job.controller.signal.aborted || job.alternativesChecked || !job.bookIdentity?.author || (!isTemporarySourceError(error) && ![403, 404, 410].includes(error.status) && !error.permanent)) throw error;
    const tried = new Set([...(job.sourcesTried || []), current.url]);
    updateNovelJob(job, { sourcesTried: [...tried], message: 'Checking another source for the same book and author. Saved chapters are safe.' }, true);
    let results;
    try { results = await searchQuickNovelProviders(job.bookIdentity.title, job.controller.signal); }
    catch { throw error; }
    updateNovelJob(job, { alternativesChecked: true }, true);
    const candidates = results.filter(result => normalize(result.title) === normalize(job.bookIdentity.title))
      .flatMap(result => result.sources).filter(source => isNativeNovelSource(source) && !tried.has(source.url));
    for (const candidate of candidates) {
      tried.add(candidate.url);
      updateNovelJob(job, { sourcesTried: [...tried] }, true);
      try { return await attempt(candidate); }
      catch (alternateError) {
        if (job.controller.signal.aborted) throw alternateError;
        if (alternateError.identityMismatch) continue;
        if (job.activeSource?.url === candidate.url) throw alternateError;
      }
    }
    throw error;
  }
}

async function executeNovelAcquisition(job) {
  const { payload, outputDir, controller } = job;
  const { url, title, mode, count, provider } = payload;
  updateNovelJob(job, {
    status: 'running',
    stage: 'download',
    progress: Math.max(1, Number(job.progress) || 1),
    message: 'Inspecting the source…',
    error: null,
  }, true);
  const onWait = ({ retryAt, reason }) => updateNovelJob(job, {
    status: 'waiting', stage: 'waiting', error: null, retryAt,
    message: `${reason === 'rate-limit' ? 'Source is limiting requests' : 'Source connection interrupted'}. Saved chapters are safe; resuming automatically after ${new Date(retryAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`,
  }, true);
  try {
    await runResumableAcquisition({ signal: controller.signal, retryAt: Number(job.retryAt) || 0, onWait, run: async () => {
    let artifact;
    if (isNativeNovelSource(job.activeSource || payload)) {
      artifact = await buildNativeNovelJob(job, onWait);
    } else {
      const python = novelCrawlerPython();
      if (!fs.existsSync(python)) throw new Error('crawler-not-installed');
      const args = ['-m', 'lncrawl', 'crawl', url, '--noin', '-f', 'epub'];
      if (mode === 'first') args.push('--first', String(count));
      else if (mode === 'last') args.push('--last', String(count));
      else args.push('--all');
      await runNovelProcess(python, args, {
        cwd: outputDir,
        timeoutMs: 12 * 60 * 60_000,
        env: { LNCRAWL_DATA_PATH: outputDir },
        onSpawn: child => {
          job.childProcess = child;
        },
        onOutput: text => {
          const lower = text.toLowerCase();
          const progress = lower.includes('generat') || lower.includes('bind') ? 90
            : lower.includes('image') ? 72
              : lower.includes('chapter') ? 48 : 18;
          updateNovelJob(job, {
            progress,
            message: progress >= 90 ? 'Binding the volume…'
              : progress >= 72 ? 'Preserving its illustrations…'
                : progress >= 48 ? 'Gathering chapters…' : 'Inspecting the source…',
          });
        },
      });
      const generated = await findGeneratedEpub(outputDir);
      if (!generated || generated.size < 256) {
        throw new Error('The crawler completed without producing a valid EPUB.');
      }
      artifact = { epubPath: generated.path, title, sourceUrl: url };
    }
    const stat = await fs.promises.stat(artifact.epubPath);
    if (stat.size < 256) throw new Error('The source produced an invalid EPUB.');
    job.artifact = { ...artifact, sourceUrl: artifact.sourceUrl || url, size: stat.size };
    updateNovelJob(job, {
      status: 'completed',
      stage: 'completed',
      progress: 100,
      completed: artifact.chapterCount || job.completed || job.total || 0,
      total: artifact.chapterCount || job.total || 0,
      message: 'The volume is ready to shelve.',
      retryAt: null,
      artifact: job.artifact,
      finishedAt: new Date().toISOString(),
    }, true);
    } });
  } catch (error) {
    const cancelled = controller.signal.aborted || error?.name === 'AbortError';
    updateNovelJob(job, {
      status: cancelled ? 'cancelled' : 'failed',
      stage: cancelled ? 'cancelled' : 'failed',
      message: cancelled ? 'Acquisition cancelled.' : 'The acquisition needs attention.',
      error: cancelled ? null : error.message,
      retryAt: null,
      finishedAt: new Date().toISOString(),
    }, true);
  } finally {
    job.childProcess = null;
  }
}

function startNovelAcquisition(payload, existingState = null) {
  const jobId = existingState?.jobId || crypto.randomUUID();
  const outputDir = existingState?.outputDir || path.join(novelAcquisitionsRoot(), jobId);
  ensureDir(outputDir);
  const controller = new AbortController();
  const job = {
    kind: 'novel-download',
    jobId,
    outputDir,
    payload,
    title: payload.title,
    status: 'queued',
    stage: 'queued',
    progress: 0,
    completed: 0,
    total: 0,
    message: 'Acquisition queued.',
    error: null,
    artifact: null,
    imported: false,
    deferImport: process.env.SANCTUM_TEST_DEFER_NOVEL_IMPORT === '1',
    createdAt: existingState?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...existingState,
    controller,
    kill: () => {
      controller.abort();
      try { job.childProcess?.kill(); } catch {}
    },
  };
  novelAcquisitionJobs.set(jobId, job);
  persistNovelJob(job, true);
  broadcastNovelJob(job);
  job.promise = executeNovelAcquisition(job);
  return publicNovelJob(job);
}

function resumableNovelJobs() {
  return loadPersistedNovelJobs().filter(job =>
    job.kind === 'novel-download' && job.payload?.url && (
      ['queued', 'running', 'waiting'].includes(job.status) ||
      (job.status === 'failed' && isTemporarySourceError(new Error(job.error || '')))
    )
  );
}

function resumeNovelAcquisitions() {
  for (const saved of resumableNovelJobs()) {
    if (!novelAcquisitionJobs.has(saved.jobId)) startNovelAcquisition(saved.payload, saved);
  }
}

// ── Manhwa (MangaDex) ─────────────────────────────────────────────────────────

const MANGADEX_API = 'https://api.mangadex.org';
const manhwaAcquisitionJobs = new Map();
const manhwaBulkJobs = new Map();

function safeManhwaFileToken(value) {
  const raw = String(value || '');
  if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(raw)) return raw;
  const label = raw.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._-]+|[._-]+$/g, '').slice(0, 48) || 'item';
  const digest = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
  return `${label}-${digest}`;
}

function manhwaLibraryRootDir() {
  return path.join(app.getPath('userData'), 'manhwa-library');
}
function manhwaSeriesDir(seriesId) {
  return path.join(manhwaLibraryRootDir(), safeManhwaFileToken(seriesId));
}
function manhwaChapterCbzPath(seriesId, chapterId) {
  return path.join(manhwaSeriesDir(seriesId), `${safeManhwaFileToken(chapterId)}.cbz`);
}
function manhwaCacheDir(seriesId, chapterId) {
  return path.join(
    app.getPath('userData'),
    'manhwa-cache',
    safeManhwaFileToken(seriesId),
    safeManhwaFileToken(chapterId),
  );
}
function legacyManhwaCacheDir(chapterId) {
  return path.join(app.getPath('userData'), 'manhwa-cache', safeManhwaFileToken(chapterId));
}
function removeLegacyManhwaCache(seriesId, chapterId) {
  const legacy = legacyManhwaCacheDir(chapterId);
  const currentSeriesRoot = path.dirname(manhwaCacheDir(seriesId, chapterId));
  if (path.resolve(legacy) === path.resolve(currentSeriesRoot)) return;
  try { fs.rmSync(legacy, { recursive: true, force: true }); } catch {}
}
function manhwaCoverCacheDir() {
  return path.join(app.getPath('userData'), 'manhwa-covers');
}
function manhwaCoverCachePath(seriesId) {
  return path.join(manhwaCoverCacheDir(), `${safeManhwaFileToken(seriesId)}.jpg`);
}
function manhwaReaderStatePath() {
  return path.join(app.getPath('userData'), 'manhwa-reader-state.json');
}
function manhwaReaderSettingsPath() {
  return path.join(app.getPath('userData'), 'manhwa-reader-settings.json');
}
function manhwaDownloadJobsPath() {
  return path.join(app.getPath('userData'), 'manhwa-download-jobs.json');
}
function sendManhwaProgress(sender, payload) {
  try { sender.send('manhwa:progress', payload); } catch {}
}

function publicManhwaDownloadJob(job) {
  if (!job) return null;
  const { controller, promise, lastPersistedAt, ...safe } = job;
  return safe;
}

function persistManhwaDownloadJobs(force = false) {
  const now = Date.now();
  const jobs = [...manhwaBulkJobs.values()];
  if (!force && jobs.every(job => now - Number(job.lastPersistedAt || 0) < 350)) return;
  jobs.forEach(job => { job.lastPersistedAt = now; });
  safeWriteJsonAtomic(manhwaDownloadJobsPath(), jobs.map(publicManhwaDownloadJob));
}

function broadcastManhwaDownloadJob(job) {
  const payload = { kind: 'bulk-job', job: publicManhwaDownloadJob(job) };
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) sendManhwaProgress(window.webContents, payload);
  }
}

function updateManhwaDownloadJob(job, patch, force = false) {
  Object.assign(job, patch, { updatedAt: new Date().toISOString() });
  persistManhwaDownloadJobs(force);
  broadcastManhwaDownloadJob(job);
}

const MANHWA_DOWNLOAD_PROFILES = Object.freeze({
  gentle: Object.freeze({ chapterConcurrency: 1, pageConcurrency: 4 }),
  balanced: Object.freeze({ chapterConcurrency: 2, pageConcurrency: 6 }),
  fast: Object.freeze({ chapterConcurrency: 3, pageConcurrency: 10 }),
});

function manhwaDownloadProfile(mode) {
  const key = String(mode || '').toLowerCase();
  return { mode: MANHWA_DOWNLOAD_PROFILES[key] ? key : 'balanced', ...(MANHWA_DOWNLOAD_PROFILES[key] || MANHWA_DOWNLOAD_PROFILES.balanced) };
}

function manhwaHttpStatus(error) {
  return Number(error?.status || String(error?.message || '').match(/HTTP\s+(\d{3})/i)?.[1]) || 0;
}

function createManhwaPageLimiter(maxConcurrency) {
  const baseLimit = Math.max(1, Number(maxConcurrency) || 6);
  let limit = baseLimit;
  let active = 0;
  let penaltyUntil = 0;
  const waiting = [];

  const restoreIfReady = () => {
    if (penaltyUntil && Date.now() >= penaltyUntil) {
      limit = Math.min(baseLimit, limit + 1);
      penaltyUntil = limit < baseLimit ? Date.now() + 4_000 : 0;
    }
  };
  const drain = () => {
    restoreIfReady();
    while (active < limit && waiting.length) {
      active += 1;
      waiting.shift()();
    }
  };
  const acquire = signal => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Acquisition cancelled.', 'AbortError'));
    const grant = () => {
      signal?.removeEventListener?.('abort', abort);
      resolve();
    };
    const abort = () => {
      const index = waiting.indexOf(grant);
      if (index >= 0) waiting.splice(index, 1);
      reject(new DOMException('Acquisition cancelled.', 'AbortError'));
    };
    waiting.push(grant);
    signal?.addEventListener?.('abort', abort, { once: true });
    drain();
  });
  return {
    async run(task, signal) {
      await acquire(signal);
      try { return await task(); }
      finally { active = Math.max(0, active - 1); drain(); }
    },
    penalize(error) {
      const status = manhwaHttpStatus(error);
      if (![403, 429, 503].includes(status)) return;
      limit = Math.max(1, Math.floor(limit / 2));
      const retryAfterMs = Math.max(4_000, Number(error?.retryAfterMs) || 0);
      penaltyUntil = Math.max(penaltyUntil, Date.now() + Math.min(30_000, retryAfterMs));
      setTimeout(drain, Math.min(30_000, retryAfterMs));
    },
    get limit() { restoreIfReady(); return limit; },
    get baseLimit() { return baseLimit; },
  };
}

async function runManhwaDownloadJob(job) {
  if (!job || job.promise || ['complete', 'cancelled'].includes(job.status)) return job;
  const entry = db.manhwa?.[job.seriesId];
  if (!entry) {
    updateManhwaDownloadJob(job, { status: 'failed', error: 'This title is no longer in your library.' }, true);
    return job;
  }
  const controller = new AbortController();
  const profile = manhwaDownloadProfile(job.mode);
  job.mode = profile.mode;
  const pageLimiter = createManhwaPageLimiter(profile.pageConcurrency);
  job.controller = controller;
  job.promise = (async () => {
    updateManhwaDownloadJob(job, { status: 'running', error: null }, true);
    const completed = new Set(job.completedChapterIds || []);
    const failed = new Map();
    const chapterProgress = new Map();
    let cursor = 0;
    const chapterIds = job.chapterIds || [];
    const updateOverallProgress = (chapterId, progress, message) => {
      chapterProgress.set(chapterId, Math.max(0, Math.min(100, Number(progress) || 0)));
      const partial = [...chapterProgress.values()].reduce((sum, value) => sum + (value / 100), 0);
      const overall = ((completed.size + partial) / Math.max(1, chapterIds.length)) * 100;
      updateManhwaDownloadJob(job, {
        currentChapterId: chapterId,
        progress: Math.max(0, Math.min(100, Math.round(overall))),
        message,
        activeChapterIds: [...chapterProgress.keys()],
        effectivePageConcurrency: pageLimiter.limit,
      });
    };
    const workers = Array.from({ length: Math.min(profile.chapterConcurrency, chapterIds.length) }, async () => {
      while (cursor < chapterIds.length) {
      const chapterId = chapterIds[cursor++];
      if (controller.signal.aborted) throw new DOMException('Acquisition cancelled.', 'AbortError');
      const chapter = entry.chapters.find(item => item.id === chapterId);
      if (!chapter) continue;
      if (chapter.downloaded || completed.has(chapterId)) {
        completed.add(chapterId);
        job.completedChapterIds = [...completed];
        continue;
      }
      updateManhwaDownloadJob(job, {
        currentChapterId: chapterId,
        message: `Preparing chapter ${chapter.number ?? ''}…`,
      });
      const chapterJobId = `${job.seriesId}:${chapterId}`;
      const existingController = manhwaAcquisitionJobs.get(chapterJobId);
      if (existingController && existingController !== controller) {
        throw new Error(`Chapter ${chapter.number ?? ''} is already being downloaded.`);
      }
      manhwaAcquisitionJobs.set(chapterJobId, controller);
      try {
        await downloadManhwaChapter({
          seriesId: job.seriesId,
          chapterId,
          signal: controller.signal,
          pageLimiter,
          pageConcurrency: profile.pageConcurrency,
          onProgress: (chapterProgress, message) => {
            updateOverallProgress(chapterId, chapterProgress, message);
          },
        });
        completed.add(chapterId);
        job.completedChapterIds = [...completed];
        failed.delete(chapterId);
      } catch (error) {
        if (error?.name === 'AbortError' || controller.signal.aborted) throw error;
        failed.set(chapterId, error.message || 'Download failed.');
      } finally {
        if (manhwaAcquisitionJobs.get(chapterJobId) === controller) manhwaAcquisitionJobs.delete(chapterJobId);
        chapterProgress.delete(chapterId);
      }
      updateManhwaDownloadJob(job, {
        progress: Math.round((completed.size / Math.max(1, chapterIds.length)) * 100),
        failedChapterIds: [...failed.keys()],
        activeChapterIds: [...chapterProgress.keys()],
      }, true);
      }
    });
    const settled = await Promise.allSettled(workers);
    const aborted = settled.find(result => result.status === 'rejected');
    if (aborted) throw aborted.reason;
    if (failed.size) {
      const firstError = failed.values().next().value;
      throw new Error(`${failed.size} chapter${failed.size === 1 ? '' : 's'} could not be downloaded. ${firstError}`);
    }
    updateManhwaDownloadJob(job, {
      status: 'complete',
      progress: 100,
      currentChapterId: null,
      message: `${completed.size} chapter${completed.size === 1 ? '' : 's'} ready.`,
      completedAt: new Date().toISOString(),
      activeChapterIds: [],
      failedChapterIds: [],
    }, true);
  })().catch(error => {
    const cancelled = error?.name === 'AbortError' || controller.signal.aborted;
    updateManhwaDownloadJob(job, {
      status: cancelled ? 'cancelled' : 'failed',
      error: cancelled ? null : error.message,
      message: cancelled ? 'Download cancelled.' : error.message,
      currentChapterId: null,
    }, true);
  }).finally(() => {
    job.controller = null;
    job.promise = null;
    persistManhwaDownloadJobs(true);
    setImmediate(scheduleManhwaDownloadJobs);
  });
  return job;
}

function scheduleManhwaDownloadJobs() {
  const active = [...manhwaBulkJobs.values()].some(job => job.promise || job.status === 'running');
  if (active) return;
  const next = [...manhwaBulkJobs.values()]
    .filter(job => job.status === 'queued')
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))[0];
  if (next) runManhwaDownloadJob(next);
}

function resumeManhwaDownloadJobs() {
  const persisted = safeReadJson(manhwaDownloadJobsPath(), []);
  for (const raw of Array.isArray(persisted) ? persisted : []) {
    if (!raw?.id) continue;
    const job = { ...raw, controller: null, promise: null, lastPersistedAt: 0 };
    if (job.status === 'running' || job.status === 'queued') job.status = 'queued';
    manhwaBulkJobs.set(job.id, job);
  }
  scheduleManhwaDownloadJobs();
}

async function mangadexJson(pathAndQuery, { signal } = {}) {
  return withNovelRetry(
    () => manhwaFetch(`${MANGADEX_API}${pathAndQuery}`, { signal, responseType: 'json', timeoutMs: 8000 }),
    { signal, attempts: 2, label: 'MangaDex' },
  );
}

function mangadexCoverUrl(mangaId, fileName, size = 512) {
  if (!fileName) return null;
  return `https://uploads.mangadex.org/covers/${mangaId}/${fileName}.${size}.jpg`;
}

function mangadexBestTitle(titleObj = {}, altTitles = []) {
  const englishAlternate = altTitles
    .map(entry => entry?.en)
    .find(Boolean);
  return titleObj.en || englishAlternate || titleObj['ja-ro'] || titleObj.ko || titleObj['ko-ro']
    || Object.values(titleObj)[0]
    || altTitles.map(entry => Object.values(entry || {})[0]).find(Boolean)
    || 'Untitled';
}

// MangaDex hosts manga (Japanese), manhwa (Korean), and manhua (Chinese) alike,
// distinguished only by originalLanguage — surface that as a plain origin label.
function mangadexOriginLabel(originalLanguage) {
  const code = String(originalLanguage || '').toLowerCase();
  if (code === 'ko') return 'Manhwa';
  if (code === 'zh' || code === 'zh-hk') return 'Manhua';
  if (code === 'ja') return 'Manga';
  return code ? code.toUpperCase() : null;
}

const MANHWA_ORIGIN_LANGUAGES = {
  manhwa: ['ko'],
  manhua: ['zh', 'zh-hk'],
  manga: ['ja'],
};

function normalizeMangadexManga(item) {
  const attributes = item?.attributes || {};
  const coverRel = (item?.relationships || []).find(rel => rel.type === 'cover_art');
  const authorRel = (item?.relationships || []).find(rel => rel.type === 'author');
  const alternativeTitles = (attributes.altTitles || [])
    .flatMap(entry => Object.values(entry || {}))
    .filter(Boolean);
  return {
    sourceId: item.id,
    source: 'mangadex',
    sourceLabel: 'MangaDex',
    title: mangadexBestTitle(attributes.title, attributes.altTitles),
    alternativeTitles,
    author: authorRel?.attributes?.name || null,
    status: attributes.status || null,
    year: attributes.year || null,
    originalLanguage: attributes.originalLanguage || null,
    originLabel: mangadexOriginLabel(attributes.originalLanguage),
    description: attributes.description?.en || Object.values(attributes.description || {})[0] || '',
    tags: (attributes.tags || []).map(tag => tag.attributes?.name?.en).filter(Boolean),
    coverUrl: mangadexCoverUrl(item.id, coverRel?.attributes?.fileName),
  };
}

function compareManhwaChapters(a, b) {
  const an = Number(a.number);
  const bn = Number(b.number);
  if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
  return String(a.number).localeCompare(String(b.number), undefined, { numeric: true });
}

async function mangadexSearch(query, signal, origins = []) {
  const q = String(query || '').trim().slice(0, 100);
  if (!q) return [];
  const params = new URLSearchParams({ title: q, limit: '24', 'order[relevance]': 'desc' });
  ['safe', 'suggestive'].forEach(rating => params.append('contentRating[]', rating));
  const languages = [...new Set((origins || []).flatMap(origin => MANHWA_ORIGIN_LANGUAGES[origin] || []))];
  languages.forEach(lang => params.append('originalLanguage[]', lang));
  params.append('includes[]', 'cover_art');
  params.append('includes[]', 'author');
  const data = await mangadexJson(`/manga?${params.toString()}`, { signal });
  return (data?.data || []).map(normalizeMangadexManga);
}

async function mangadexGetChapterFeed(mangaId, { signal, language = 'en' } = {}) {
  const chapters = [];
  const limit = 100;
  let offset = 0;
  for (;;) {
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
      'order[chapter]': 'asc',
    });
    params.append('translatedLanguage[]', language);
    ['safe', 'suggestive'].forEach(rating => params.append('contentRating[]', rating));
    const data = await mangadexJson(`/manga/${mangaId}/feed?${params.toString()}`, { signal });
    const page = data?.data || [];
    for (const entry of page) {
      const attrs = entry?.attributes || {};
      // Some chapters are just pointers to an outside reader site (attrs.externalUrl) —
      // MangaDex hosts no page images for those, so they can never be downloaded here.
      if (attrs.externalUrl) continue;
      chapters.push({
        id: entry.id,
        number: attrs.chapter,
        title: attrs.title || null,
        language: attrs.translatedLanguage,
        volume: attrs.volume || null,
        pages: attrs.pages || 0,
        publishAt: attrs.publishAt || null,
      });
    }
    offset += limit;
    if (page.length < limit || offset >= (data?.total || 0) || offset > 5000) break;
  }
  // MangaDex lists one entry per scanlation group; keep only the first per chapter number.
  const seen = new Map();
  for (const chapter of chapters) {
    const key = chapter.number ?? chapter.id;
    if (!seen.has(key)) seen.set(key, chapter);
  }
  return [...seen.values()].sort(compareManhwaChapters);
}

async function mangadexGetChapterPages(chapterId, signal) {
  const data = await mangadexJson(`/at-home/server/${chapterId}`, { signal });
  const baseUrl = data?.baseUrl;
  const hash = data?.chapter?.hash;
  const files = data?.chapter?.data || [];
  if (!baseUrl || !hash || !files.length) throw new Error('This chapter has no pages available.');
  return files.map(name => `${baseUrl}/data/${hash}/${name}`);
}

// ── WeebCentral (second source) ─────────────────────────────────────────────
// Plain server-rendered HTML, no JS execution or bot-challenge in the way —
// verified directly against weebcentral.com. Endpoint shapes mirror the
// maintained keiyoushi/extensions-source WeebCentral.kt reader extension.

const WEEBCENTRAL_BASE = 'https://weebcentral.com';

async function weebCentralFetch(pathAndQuery, signal) {
  if (!String(pathAndQuery).startsWith('/') || String(pathAndQuery).startsWith('//')) throw new Error('Invalid WeebCentral path.');
  const result = await withNovelRetry(
    () => manhwaFetch(`${WEEBCENTRAL_BASE}${pathAndQuery}`, { signal, timeoutMs: 8000 }),
    { signal, attempts: pathAndQuery.startsWith('/search/') ? 1 : 2, label: 'WeebCentral' },
  );
  dbg('weebCentralFetch:', pathAndQuery, '-', result.length, 'bytes');
  return result;
}

async function weebCentralSearch(query, signal) {
  const q = String(query || '').trim().slice(0, 100);
  if (!q) return [];
  const params = new URLSearchParams({ text: q, limit: '32', offset: '0', display_mode: 'Full Display' });
  const html = await weebCentralFetch(`/search/data?${params.toString()}`, signal);
  const results = [];
  const anchorRe = /<a href="https:\/\/weebcentral\.com\/series\/([^"/]+)\/([^"]+)">/g;
  const matches = [...html.matchAll(anchorRe)];
  for (let i = 0; i < matches.length; i++) {
    const [full, id, slugRaw] = matches[i];
    const start = matches[i].index + full.length;
    const end = i + 1 < matches.length ? matches[i + 1].index : html.length;
    const chunk = html.slice(start, end);
    const altMatch = chunk.match(/alt="([^"]+?) cover"/);
    const slug = decodeURIComponent(slugRaw);
    const title = altMatch ? decodeNovelHtml(altMatch[1]) : slug.replace(/-/g, ' ');
    const coverMatch = chunk.match(/srcset="([^"]+\/normal\/[^"]+)"/) || chunk.match(/src="([^"]+\/fallback\/[^"]+)"/);
    results.push({
      sourceId: `/series/${id}/${slugRaw}`,
      source: 'weebcentral',
      sourceLabel: 'WeebCentral',
      title,
      author: null,
      status: null,
      year: null,
      originalLanguage: null,
      originLabel: 'WeebCentral',
      description: '',
      tags: [],
      coverUrl: coverMatch ? coverMatch[1] : null,
    });
  }
  const seen = new Map();
  for (const result of results) if (!seen.has(result.sourceId)) seen.set(result.sourceId, result);
  return [...seen.values()];
}

const manhwaFetch = (url, options = {}) => fetchManhwaResource((...args) => net.fetch(...args), url, {
  ...options, proxyOrigin: sourceHub?.baseUrl,
});
const mangaPill = createMangaPill(manhwaFetch);
const flameComics = createFlameComics(manhwaFetch);
const manhwaSearch = new ManhwaSearch(mode => {
  const providers = [{ id: 'MangaDex', timeoutMs: 8000, run: async (query, { signal }) => ({ results: await mangadexSearch(query, signal, mode === 'manga' ? ['manga'] : ['manhwa', 'manhua']) }) }];
  if (mode === 'manga') return providers;
  providers.unshift(
    { id: 'Flame Comics', timeoutMs: 8000, run: async (query, { signal }) => ({ results: await flameComics.search(query, signal) }) },
    { id: 'WeebCentral', timeoutMs: 8000, run: async (query, { signal }) => ({ results: await weebCentralSearch(query, signal) }) },
    { id: 'MangaPill', timeoutMs: 8000, run: async (query, { signal }) => ({ results: await mangaPill.search(query, signal) }) },
  );
  if (sourceHub) providers.push({ id: 'Extensions', timeoutMs: 10000, run: (query, { signal, onResults }) => sourceHub.searchAll(query, { language: 'en', concurrency: 5, deadlineMs: 9000, signal, onResults }) });
  return providers;
});
async function searchManhwaProviders(query, signal, onUpdate) {
  return manhwaSearch.search(query, { signal, onUpdate });
}
const manhwaSearchRequests = new Map();
function manhwaHandle(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    try {
      if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) return { error: 'Panels access is restricted to the main app window.' };
      const url = new URL(event.senderFrame.url);
      if (url.protocol !== 'file:' || path.resolve(require('url').fileURLToPath(url)) !== path.join(__dirname, 'src', 'index.html')) return { error: 'Panels access is restricted to the main app window.' };
      return handler(event, ...args);
    } catch (error) { return { error: error.message }; }
  });
}
const manhwaDetails = new Map();
async function getManhwaSourceDetail(item, signal) {
  if (!item || typeof item.sourceId !== 'string' || item.sourceId.length > 500) throw new Error('Invalid title identifier.');
  if (item.source === 'mangadex' && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(item.sourceId)) throw new Error('Invalid MangaDex identifier.');
  if (item.source === 'suwayomi' && !/^\d{1,12}$/.test(item.sourceId)) throw new Error('Invalid extension identifier.');
  const key = [item.source, item.sourceId, item.preferredScanlator || '', item.language || 'en'].join(':');
  const cached = manhwaDetails.get(key);
  if (cached && cached.expires > Date.now()) return structuredClone(await cached.promise);
  const promise = manhwaDeadline(async requestSignal => {
    if (item.source === 'suwayomi') return sourceHub.getSeries(item.sourceId, item, { signal: requestSignal });
    if (item.source === 'weebcentral') return { manga: item, chapters: await weebCentralGetChapterList(item.sourceId, requestSignal) };
    if (item.source === 'mangapill') return { manga: item, chapters: await mangaPill.chapters(item.sourceId, requestSignal) };
    if (item.source === 'flamecomics') return flameComics.detail(item.sourceId, requestSignal);
    if (item.source !== 'mangadex') throw new Error('Unknown source.');
    const [detail, chapters] = await Promise.all([
      mangadexJson('/manga/' + encodeURIComponent(item.sourceId) + '?includes[]=cover_art&includes[]=author', { signal: requestSignal }),
      mangadexGetChapterFeed(item.sourceId, { signal: requestSignal, language: item.language || 'en' }),
    ]);
    return { manga: normalizeMangadexManga(detail?.data), chapters };
  }, item.source === 'suwayomi' ? 30000 : 18000, signal);
  manhwaDetails.set(key, { promise, expires: Date.now() + 120000 });
  while (manhwaDetails.size > 60) manhwaDetails.delete(manhwaDetails.keys().next().value);
  try { return structuredClone(await promise); }
  catch (error) { if (manhwaDetails.get(key)?.promise === promise) manhwaDetails.delete(key); throw error; }
}

async function weebCentralGetChapterList(sourceId, signal) {
  if (!/^\/series\/[\w-]+(?:\/[\w%.-]+)?$/.test(String(sourceId))) throw new Error('Invalid WeebCentral title.');
  // sourceId is stored as /series/{id}/{slug}, but the chapter-list endpoint
  // 307-redirects to nothing if the slug is included — it wants /series/{id} only.
  const idMatch = String(sourceId || '').match(/^\/series\/([^/]+)/);
  const seriesPath = idMatch ? `/series/${idMatch[1]}` : sourceId;
  const html = await weebCentralFetch(`${seriesPath}/full-chapter-list`, signal);
  const chapters = [];
  const anchorRe = /<a\b[^>]*href=["'](?:https:\/\/weebcentral\.com)?\/chapters\/([^"'/?#]+)["'][^>]*>([\s\S]*?)<\/a>/g;
  let match;
  while ((match = anchorRe.exec(html))) {
    const [, id, block] = match;
    const nameMatch = block.match(/<span class="grow[^"]*">\s*<span[^>]*>([^<]+)<\/span>/);
    const dateMatch = block.match(/datetime="([^"]+)"/);
    const name = nameMatch ? decodeNovelHtml(nameMatch[1]).trim() : '';
    const numberMatch = name.match(/([\d.]+)/);
    chapters.push({
      id,
      number: numberMatch ? numberMatch[1] : name || id,
      title: name || null,
      language: 'en',
      pages: 0,
      publishAt: dateMatch ? dateMatch[1] : null,
    });
  }
  const seen = new Map();
  for (const chapter of chapters) if (!seen.has(chapter.id)) seen.set(chapter.id, chapter);
  if (!seen.size) throw new Error('WeebCentral returned no readable chapters. Try refreshing this title or choosing another source.');
  return [...seen.values()].sort(compareManhwaChapters);
}

async function weebCentralGetChapterPages(chapterId, signal) {
  if (!/^[\w-]+$/.test(String(chapterId))) throw new Error('Invalid WeebCentral chapter.');
  const html = await weebCentralFetch(
    `/chapters/${chapterId}/images?is_prev=False&reading_style=long_strip`, signal,
  );
  const urls = [...html.matchAll(/<img[^>]+src="([^"]+)"/g)].map(entry => entry[1]);
  if (!urls.length) throw new Error('This chapter has no pages available.');
  return urls;
}

function mergeManhwaChapterCatalog(entry, incomingChapters) {
  const existingById = new Map((entry.chapters || []).map(chapter => [chapter.id, chapter]));
  const existingByNumber = new Map();
  for (const chapter of entry.chapters || []) {
    const number = String(chapter.number ?? '');
    const current = existingByNumber.get(number);
    if (!current || (!current.downloaded && chapter.downloaded)) existingByNumber.set(number, chapter);
  }
  const incomingIds = new Set(incomingChapters.map(chapter => chapter.id));
  const merged = incomingChapters.map(chapter => {
    const existing = existingById.get(chapter.id) || existingByNumber.get(String(chapter.number ?? ''));
    if (!existing) {
      return { ...chapter, downloaded: false, localPath: null, pageCount: 0, downloadedAt: null };
    }
    const downloadState = {
      downloaded: !!existing.downloaded,
      localPath: existing.localPath || null,
      pageCount: Number(existing.pageCount) || 0,
      downloadedAt: existing.downloadedAt || null,
    };
    // A downloaded chapter remains tied to the exact release used to create
    // its CBZ. Undownloaded chapters may follow a newly selected scanlator.
    if (existing.downloaded) {
      return {
        ...chapter,
        releaseId: existing.releaseId || existing.id,
        scanlator: existing.scanlator || chapter.scanlator,
        title: existing.title || chapter.title,
        ...downloadState,
      };
    }
    return { ...chapter, ...downloadState };
  });
  // Keep a downloaded release even if an upstream source temporarily omits it.
  for (const existing of entry.chapters || []) {
    if (existing.downloaded && !incomingIds.has(existing.id)
      && !merged.some(chapter => String(chapter.number) === String(existing.number))) {
      merged.push(existing);
    }
  }
  merged.sort(compareManhwaChapters);
  entry.chapters = merged;
  return merged;
}

async function refreshManhwaChapters(entry, signal) {
  let chapters;
  if (entry.source === 'mangapill') chapters = await mangaPill.chapters(entry.sourceId, signal);
  else if (entry.source === 'flamecomics') chapters = (await flameComics.detail(entry.sourceId, signal)).chapters;
  else if (entry.source === 'weebcentral') chapters = await weebCentralGetChapterList(entry.sourceId, signal);
  else if (entry.source === 'suwayomi') {
    const detail = await sourceHub.getSeries(entry.sourceId, entry);
    chapters = detail.chapters;
    Object.assign(entry, {
      preferredScanlator: detail.manga.preferredScanlator,
      scanlatorOptions: detail.manga.scanlatorOptions,
      rawReleaseCount: detail.manga.rawReleaseCount,
      mainChapterCount: detail.manga.mainChapterCount,
      extraChapterCount: detail.manga.extraChapterCount,
    });
  }
  else chapters = await mangadexGetChapterFeed(entry.sourceId, { signal, language: entry.language || 'en' });
  const knownIds = new Set((entry.chapters || []).map(c => c.id));
  const knownNumbers = new Set((entry.chapters || []).map(c => String(c.number ?? '')));
  const fresh = chapters.filter(c => entry.source === 'suwayomi'
    ? !knownNumbers.has(String(c.number ?? ''))
    : !knownIds.has(c.id));
  if (entry.source === 'suwayomi') mergeManhwaChapterCatalog(entry, chapters);
  else if (fresh.length) {
    entry.chapters.push(...fresh.map(chapter => ({ ...chapter, downloaded: false, localPath: null, pageCount: 0, downloadedAt: null })));
    entry.chapters.sort(compareManhwaChapters);
  }
  if (fresh.length) {
    entry.hasNewChapters = true;
    entry.newChapterCount = Math.max(0, Number(entry.newChapterCount) || 0) + fresh.length;
  }
  entry.lastCheckedAt = new Date().toISOString();
  return fresh.length;
}

const manhwaActiveDownloads = new Set();
const manhwaAlternates = new Map();
async function downloadManhwaChapter(options) {
  const { seriesId, chapterId, signal, onProgress } = options;
  const key = seriesId + ':' + chapterId;
  if (manhwaActiveDownloads.has(key)) throw new Error('This chapter is already downloading.');
  manhwaActiveDownloads.add(key);
  try {
    const entry = db.manhwa?.[seriesId];
    const chapter = entry?.chapters.find(item => item.id === chapterId);
    if (!entry || !chapter) throw new Error('Chapter not found.');
    if (chapter.downloaded && chapter.localPath && fs.existsSync(chapter.localPath)) return { chapterId, pageCount: chapter.pageCount };
    let firstError;
    try { return await downloadManhwaChapterFromSource(options); }
    catch (error) { if (signal?.aborted) throw error; firstError = error; }
    // Never substitute an unknown-number chapter or mix pages between releases.
    const number = String(chapter.number ?? '').trim();
    if (!number || !Number.isFinite(Number(number))) throw firstError;
    onProgress?.(2, 'Source unavailable. Checking matching archives…');
    let alternates;
    const cached = manhwaAlternates.get(seriesId);
    try {
      if (cached?.expires > Date.now()) alternates = await cached.promise;
      else {
        const promise = manhwaSearch.search(entry.title, { signal }).then(result => result.results.filter(candidate =>
          !(candidate.source === entry.source && candidate.sourceId === entry.sourceId) && sameSeries(entry, candidate)).slice(0, 4));
        manhwaAlternates.set(seriesId, { promise, expires: Date.now() + 300000 });
        while (manhwaAlternates.size > 40) manhwaAlternates.delete(manhwaAlternates.keys().next().value);
        try { alternates = await promise; } catch (error) { manhwaAlternates.delete(seriesId); throw error; }
      }
    } catch { if (signal?.aborted) throw new DOMException('Download cancelled.', 'AbortError'); throw firstError; }
    for (const candidate of alternates) {
      if (signal?.aborted) throw new DOMException('Download cancelled.', 'AbortError');
      try {
        onProgress?.(3, 'Checking ' + candidate.sourceLabel + ' for chapter ' + number + '…');
        const detail = await getManhwaSourceDetail({ ...candidate, language: entry.language || 'en' }, signal);
        if (!sameSeries(entry, detail.manga)) continue;
        const matches = detail.chapters.filter(item => String(item.number ?? '').trim() && Number(item.number) === Number(number) && (!item.language || item.language === (entry.language || 'en')));
        // Multiple volumes at the same number require explicit user selection.
        if (matches.length !== 1 || (chapter.volume && matches[0].volume && String(chapter.volume) !== String(matches[0].volume))) continue;
        return await downloadManhwaChapterFromSource({ ...options, sourceEntry: detail.manga, sourceChapter: matches[0] });
      } catch (error) { if (signal?.aborted) throw error; dbg('Manhwa fallback failed:', candidate.sourceLabel, error.message); }
    }
    throw new Error(firstError.message + ' No matching chapter was available from the other sources.');
  } finally { manhwaActiveDownloads.delete(key); }
}

async function downloadManhwaChapterFromSource({ seriesId, chapterId, signal, onProgress, pageLimiter = null, pageConcurrency = 5, sourceEntry, sourceChapter }) {
  const entry = db.manhwa?.[seriesId];
  if (!entry) throw new Error('This manhwa is no longer in your library.');
  const chapter = entry.chapters.find(c => c.id === chapterId);
  if (!chapter) throw new Error('Chapter not found.');

  const origin = sourceEntry || entry;
  const release = sourceChapter || chapter;
  let pageUrls;
  if (origin.source === 'weebcentral') pageUrls = await weebCentralGetChapterPages(release.id, signal);
  else if (origin.source === 'mangapill') pageUrls = await mangaPill.pages(release.id, signal);
  else if (origin.source === 'flamecomics') pageUrls = await flameComics.pages(release.id, signal);
  else if (origin.source === 'suwayomi') pageUrls = await sourceHub.getChapterPages(release.releaseId || release.id, origin.upstreamSourceId, { signal });
  else pageUrls = await mangadexGetChapterPages(release.id, signal);
  if (!pageUrls.length || pageUrls.length > 1500) throw new Error('Source returned an invalid page count.');
  dbg('downloadManhwaChapter:', entry.source, chapterId, '-', pageUrls.length, 'pages');
  onProgress?.(8, `Locating ${pageUrls.length} pages…`);

  ensureDir(manhwaSeriesDir(seriesId));
  const workPrefix = `.${safeManhwaFileToken(chapterId)}-`;
  for (const name of fs.readdirSync(manhwaSeriesDir(seriesId))) {
    if (name.startsWith(workPrefix) && name.endsWith('.pages')) {
      try { fs.rmSync(path.join(manhwaSeriesDir(seriesId), name), { recursive: true, force: true }); } catch {}
    }
  }
  const workDir = path.join(
    manhwaSeriesDir(seriesId),
    `.${safeManhwaFileToken(chapterId)}-${crypto.randomUUID()}.pages`,
  );
  const finalPath = manhwaChapterCbzPath(seriesId, chapterId);
  const temporary = `${finalPath}.part`;
  ensureDir(workDir);
  const pageFiles = pageUrls.map((pageUrl, index) => {
    let ext = 'jpg';
    try {
      const candidate = path.extname(new URL(pageUrl).pathname).slice(1).toLowerCase();
      if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'].includes(candidate)) ext = candidate;
    } catch {}
    const name = `${String(index + 1).padStart(4, '0')}.${ext}`;
    return { name, path: path.join(workDir, name) };
  });

  try {
    let cursor = 0;
    let completed = 0;
    let totalBytes = 0;
    const pageController = new AbortController();
    const pageSignal = signal ? AbortSignal.any([signal, pageController.signal]) : pageController.signal;
    const limiter = pageLimiter || createManhwaPageLimiter(pageConcurrency);
    const workers = Array.from({ length: Math.min(Math.max(1, Number(pageConcurrency) || 5), pageUrls.length) }, async () => {
      while (cursor < pageUrls.length) {
        if (pageSignal.aborted) throw new DOMException('Acquisition cancelled.', 'AbortError');
        const index = cursor++;
        const buffer = await withNovelRetry(
          () => limiter.run(
            () => manhwaFetch(pageUrls[index], { signal: pageSignal, responseType: 'buffer', timeoutMs: 15000, referer: origin.source === 'mangapill' ? 'https://mangapill.com/' : origin.source === 'weebcentral' ? WEEBCENTRAL_BASE + '/' : undefined }),
            pageSignal,
          ).catch(error => {
            limiter.penalize(error);
            throw error;
          }),
          { signal: pageSignal, attempts: 2, label: `Page ${index + 1}` },
        );
        const extension = await manhwaImageExtension(buffer);
        totalBytes += buffer.length;
        if (totalBytes > 800 * 1024 * 1024) throw new Error('Chapter exceeds the 800 MB safety limit.');
        if (pageSignal.aborted) throw new DOMException('Download cancelled.', 'AbortError');
        pageFiles[index].name = String(index + 1).padStart(4, '0') + '.' + extension;
        pageFiles[index].path = path.join(workDir, pageFiles[index].name);
        await fs.promises.writeFile(pageFiles[index].path, buffer);
        completed += 1;
        onProgress?.(8 + Math.round((completed / pageUrls.length) * 82), `Gathering page ${completed} of ${pageUrls.length}…`);
      }
    });
    // Abort siblings on the first failure, then await them before deleting files.
    const settled = await Promise.allSettled(workers.map(worker => worker.catch(error => { pageController.abort(); throw error; })));
    const failure = settled.find(result => result.status === 'rejected' && result.reason?.name !== 'AbortError') || settled.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
    if (signal?.aborted) throw new DOMException('Download cancelled.', 'AbortError');

    const JSZip = require('jszip');
    const zip = new JSZip();
    pageFiles.forEach(page => zip.file(page.name, fs.createReadStream(page.path)));
    onProgress?.(94, 'Binding the volume…');
    const { pipeline } = require('stream/promises');
    await pipeline(
      zip.generateNodeStream({ type: 'nodebuffer', streamFiles: true, compression: 'STORE' }),
      fs.createWriteStream(temporary),
    );
    if (signal?.aborted) throw new DOMException('Download cancelled.', 'AbortError');
    await fs.promises.rename(temporary, finalPath);

    chapter.downloadSource = { source: origin.source, sourceId: origin.sourceId, sourceLabel: origin.sourceLabel, chapterId: release.id };
    chapter.downloaded = true;
    chapter.localPath = finalPath;
    chapter.pageCount = pageFiles.length;
    chapter.downloadedAt = new Date().toISOString();
    if (entry.cloudSource) {
      entry.cloudSource.localContentDirty = true;
      entry.cloudSource.pendingChapterIds = [...new Set([...(entry.cloudSource.pendingChapterIds || []), chapter.id])];
    }
    saveDb();
    void publishLocalSanctumAssets().catch(error => dbg('Chapter mobile sync failed:', error.message));
    onProgress?.(100, 'Ready to read.');
    return { chapterId, pageCount: pageFiles.length };
  } finally {
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
    if (!chapter.downloaded) {
      try { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); } catch {}
    }
  }
}

async function removeManhwaChapterFiles(seriesId, chapter) {
  if (!chapter) return { localRemoved: false, cloudObjectsRemoved: 0 };
  let localRemoved = false;
  try {
    if (chapter.localPath && fs.existsSync(chapter.localPath)) {
      fs.unlinkSync(chapter.localPath);
      localRemoved = true;
    }
  } catch {}
  try {
    const cacheDir = manhwaCacheDir(seriesId, chapter.id);
    if (fs.existsSync(cacheDir)) {
      fs.rmSync(cacheDir, { recursive: true, force: true });
      localRemoved = true;
    }
  } catch {}
  removeLegacyManhwaCache(seriesId, chapter.id);

  let cloudObjectsRemoved = 0;
  if (currentUser && supabase) {
    const { data: assets, error: readError } = await supabase.from('sanctum_assets')
      .select('id,bucket_id,object_path,unit_id,metadata')
      .eq('user_id', currentUser.id)
      .eq('media_id', seriesId)
      .eq('role', 'chapter');
    if (readError) throw readError;
    const chapterToken = safeManhwaFileToken(chapter.id).toLowerCase();
    const matches = (assets || []).filter(asset => {
      const metadataId = asset.metadata?.chapterId ?? asset.metadata?.chapter_id;
      return String(metadataId || '') === String(chapter.id)
        || String(asset.unit_id || '') === String(chapter.id)
        || String(asset.object_path || '').toLowerCase().includes(chapterToken);
    });
    const byBucket = new Map();
    for (const asset of matches) {
      const paths = byBucket.get(asset.bucket_id) || [];
      paths.push(asset.object_path);
      byBucket.set(asset.bucket_id, paths);
    }
    for (const [bucket, objectPaths] of byBucket) {
      await removeStoredObjects(bucket, objectPaths);
      cloudObjectsRemoved += objectPaths.length;
    }
    if (matches.length) {
      const { error } = await supabase.from('sanctum_assets')
        .delete().eq('user_id', currentUser.id).in('id', matches.map(asset => asset.id));
      if (error) throw error;
    }
  }

  const legacyKeys = [...new Set([
    chapter.s3Key,
    chapter.cloudKey,
    chapter.objectKey,
    chapter.cloudPath,
  ].filter(Boolean).map(String))];
  const s3Config = loadS3Config();
  if (legacyKeys.length && s3Config?.accessKeyId && s3Config?.bucket) {
    const { DeleteObjectsCommand } = require('@aws-sdk/client-s3');
    await createS3Client(s3Config).send(new DeleteObjectsCommand({
      Bucket: s3Config.bucket,
      Delete: { Objects: legacyKeys.map(Key => ({ Key })), Quiet: true },
    }));
    cloudObjectsRemoved += legacyKeys.length;
  }

  chapter.downloaded = false;
  chapter.localPath = null;
  chapter.pageCount = 0;
  chapter.downloadedAt = null;
  delete chapter.s3Key;
  delete chapter.cloudKey;
  delete chapter.objectKey;
  delete chapter.cloudPath;
  return { localRemoved, cloudObjectsRemoved };
}

// ── IPC ──────────────────────────────────────────────────────────────────────

// Tracks in-flight catalog downloads so they can be cancelled
const _downloadCancelRefs = new Map();

async function getEpubPublication(_event, { bookId, epubKey } = {}) {
  if (!bookId) return { error: 'No volume was selected.' };
  const cloudBook = db?.books?.[bookId];
  if (cloudBook?.cloudSource) {
    try {
      const file = await desktopCloudMedia().asset(cloudBook.cloudSource.publication, cloudBook.cloudSource.userId);
      const data = await fs.promises.readFile(file);
      return { data, size: data.length };
    } catch (error) { return { error: `The volume could not be retrieved: ${error.message}` }; }
  }
  let epubPath = null;
  if (db?.books?.[bookId]?.epubPath && fs.existsSync(db.books[bookId].epubPath)) {
    epubPath = db.books[bookId].epubPath;
  }
  const epubDir = path.join(app.getPath('userData'), 'epubs');
  const cachedEpub = path.join(epubDir, `${bookId}.epub`);
  if (!epubPath && fs.existsSync(cachedEpub)) epubPath = cachedEpub;
  if (!epubPath && epubKey) {
    const cfg = loadS3Config();
    if (!cfg?.accessKeyId) return { error: 'The Archive cannot reach its remote vault.' };
    try {
      const { GetObjectCommand } = require('@aws-sdk/client-s3');
      const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
      const url = await getSignedUrl(
        createS3Client(cfg),
        new GetObjectCommand({ Bucket: cfg.bucket, Key: epubKey }),
        { expiresIn: 900 }
      );
      if (!fs.existsSync(epubDir)) fs.mkdirSync(epubDir, { recursive: true });
      await downloadToFile(url, cachedEpub);
      epubPath = cachedEpub;
    } catch (error) {
      return { error: `The volume could not be retrieved: ${error.message}` };
    }
  }
  if (!epubPath) return { error: 'No EPUB file was found for this volume.' };
  try {
    const bytes = fs.readFileSync(epubPath);
    return { data: bytes, size: bytes.length };
  } catch (error) {
    return { error: `The volume could not be opened: ${error.message}` };
  }
}

function getEpubReadingPosition(_event, { bookId } = {}) {
  try {
    const file = path.join(app.getPath('userData'), 'epub-reading-pos.json');
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      return data[currentUser?.id || 'local']?.[bookId] || {};
    }
  } catch {}
  return {};
}

function saveEpubReadingPosition(_event, { bookId, position } = {}) {
  try {
    const file = path.join(app.getPath('userData'), 'epub-reading-pos.json');
    let data = {};
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    const key = currentUser?.id || 'local';
    if (!data[key]) data[key] = {};
    data[key][bookId] = { ...(position || {}), updatedAt: new Date().toISOString() };
    fs.writeFileSync(file, JSON.stringify(data), 'utf8');
  } catch {}
  if (currentUser && bookId) {
    const book = db?.books?.[bookId] || {};
    pushOrQueueSyncOperation({
      type: 'media_progress',
      mediaId: String(bookId),
      mediaKind: 'book',
      mediaTitle: book.title || 'Untitled',
      creator: book.author || '',
      unitIndex: Math.max(0, Number(position?.sectionIndex) || 0),
      positionMs: 0,
      locationCfi: position?.cfi || null,
      fraction: position?.percentage ?? position?.progress ?? null,
      playbackRate: 1,
      completed: Number(position?.percentage ?? position?.progress) >= 0.999,
      updatedAt: new Date().toISOString(),
      metadata: { readerMode: position?.mode || null },
    }).catch(error => dbg('sanctum-sync: EPUB progress failed -', error.message));
  }
  return { success: true };
}

async function getEpubSummary(_event, { bookId } = {}) {
  const book = db?.books?.[bookId];
  if (!book) return { error: 'Book not found.' };
  let epubPath = book.epubPath;
  if (!epubPath || !fs.existsSync(epubPath)) {
    const cached = path.join(app.getPath('userData'), 'epubs', `${bookId}.epub`);
    if (fs.existsSync(cached)) epubPath = cached;
  }
  if (!epubPath) {
    return { chapterCount: Number(book.chapterCount) || 0 };
  }
  try {
    const parsed = await parseEpubFile(epubPath);
    const chapterCount = Array.isArray(parsed)
      ? parsed.length
      : (parsed?.sections || parsed?.chapters || []).length;
    if (chapterCount && Number(book.chapterCount) !== chapterCount) {
      book.chapterCount = chapterCount;
      saveDb();
    }
    return { chapterCount };
  } catch (error) {
    return {
      chapterCount: Number(book.chapterCount) || 0,
      error: error.message,
    };
  }
}

function getEpubReaderSettings() {
  try {
    const file = path.join(app.getPath('userData'), 'epub-reader-settings.json');
    if (fs.existsSync(file)) {
      const all = JSON.parse(fs.readFileSync(file, 'utf8'));
      return all[currentUser?.id || 'local'] || null;
    }
  } catch {}
  return null;
}

function saveEpubReaderSettings(_event, settings) {
  try {
    const file = path.join(app.getPath('userData'), 'epub-reader-settings.json');
    let all = {};
    try { all = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    all[currentUser?.id || 'local'] = settings;
    fs.writeFileSync(file, JSON.stringify(all, null, 2), 'utf8');
  } catch {}
  if (currentUser) {
    pushOrQueueSyncOperation({
      type: 'preference',
      namespace: 'epub-reader',
      value: settings || {},
    }).catch(error => dbg('sanctum-sync: EPUB preferences failed -', error.message));
  }
  return { success: true };
}

function getEpubReaderState(_event, { bookId } = {}) {
  try {
    const file = path.join(app.getPath('userData'), 'epub-reader-state.json');
    if (fs.existsSync(file)) {
      const all = JSON.parse(fs.readFileSync(file, 'utf8'));
      return all[currentUser?.id || 'local']?.[bookId] || {};
    }
  } catch {}
  return {};
}

function saveEpubReaderState(_event, { bookId, state } = {}) {
  try {
    const file = path.join(app.getPath('userData'), 'epub-reader-state.json');
    let all = {};
    try { all = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    const key = currentUser?.id || 'local';
    if (!all[key]) all[key] = {};
    all[key][bookId] = state || {};
    fs.writeFileSync(file, JSON.stringify(all, null, 2), 'utf8');
  } catch {}
  return { success: true };
}

function registerHomeBackgroundIPC() {
  const backgroundConfigPath = path.join(app.getPath('userData'), 'home-backgrounds.json');
  const backgroundDirectory = path.join(app.getPath('userData'), 'home-backgrounds');
  const { BackgroundStore, MAX_BYTES } = require('./src/main/background-store');
  const store = new BackgroundStore({ directory: backgroundDirectory, configPath: backgroundConfigPath });
  const trusted = event => {
    try {
      if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) return false;
      const url = new URL(event.senderFrame.url);
      return url.protocol === 'file:' && require('url').fileURLToPath(url) === path.join(__dirname, 'src', 'index.html');
    } catch { return false; }
  };
  const handle = (channel, action) => ipcMain.handle(channel, async (event, data) => {
    if (!trusted(event)) return { error: 'Background access is restricted to the main app window.' };
    try { return await action(data); }
    catch (error) {
      const message = /^(Choose |This image |Another background |Image processing |The image processor |The background storage |Background )/.test(error.message)
        ? error.message : 'Could not save the background. Check free disk space and try again.';
      return { error: message };
    }
  });
  handle('homeBackground:get', () => store.get());
  let lastAppearance = '';
  let appearanceWork = Promise.resolve();
  handle('homeBackground:sync', async ({ mode } = {}) => {
    const { backgrounds: state, config: saved } = await store.get(mode, true);
    if (!currentUser) return { skipped: true };
    const value = { mode: saved.mode || 'nocturne', themes: {} };
    for (const theme of ['nocturne','ethereal']) {
      const layout = saved.layout?.[theme];
      value.themes[theme] = {
        file: state[theme] ? saved[theme] : null,
        tokens: state.appearance[theme]?.enabled ? state.appearance[theme].palette.tokens : null,
        position: { x: layout?.x ?? 50, y: layout?.y ?? 50 },
      };
    }
    const identity = JSON.stringify([currentUser.id, value]);
    if (identity === lastAppearance) return { unchanged: true };
    lastAppearance = identity;
    const operation = { type: 'preference', userId: currentUser.id, namespace: 'desktop-appearance', desktopAppearance: true, value };
    appearanceWork = appearanceWork.catch(() => {}).then(async () => {
      offlineQueue = offlineQueue.filter(op => !(op.type === 'preference' && op.namespace === 'desktop-appearance'));
      saveQueue();
      return pushOrQueueSyncOperation(operation);
    })
      .catch(error => { lastAppearance = ''; dbg('Appearance sync failed:', error.message); });
    return { queued: true };
  });

  handle('homeBackground:set', data => store.set(data));
  handle('homeBackground:layout', data => store.updateLayout(data));
  handle('homeBackground:appearance', data => store.appearance(data));
  let choosing = false;
  handle('homeBackground:choose', async ({ theme } = {}) => {
    if (!['nocturne', 'ethereal'].includes(theme)) return { error: 'Choose a valid theme.' };
    if (choosing) return { error: 'Another background change is in progress. Please wait.' };
    choosing = true;
    let file;
    try {
      const result = await dialog.showOpenDialog(mainWindow, { title: 'Choose a Home background', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] });
      if (result.canceled || !result.filePaths[0]) return { canceled: true };
      file = await fs.promises.open(result.filePaths[0], 'r');
      const stat = await file.stat();
      if (!stat.isFile() || !stat.size || stat.size > MAX_BYTES) return { error: 'Choose an image smaller than 50 MB.' };
      const bytes = Buffer.alloc(stat.size);
      let offset = 0;
      while (offset < bytes.length) {
        const read = await file.read(bytes, offset, bytes.length - offset, offset);
        if (!read.bytesRead) throw new Error('This image changed while it was being read. Choose it again.');
        offset += read.bytesRead;
      }
      return await store.set({ theme, filename: path.basename(result.filePaths[0]), imageData: bytes });
    } finally { await file?.close(); choosing = false; }
  });
}

function registerIPC() {
  // App version (always available, packaged or dev)
  ipcMain.handle('update:getVersion', () => app.getVersion());

  // Register the binary publication bridge first. The reader must remain
  // available even if a later, unrelated legacy IPC registration fails.
  ipcMain.handle('epub:getPublication', getEpubPublication);
  ipcMain.handle('epub:getReadingPos', getEpubReadingPosition);
  ipcMain.handle('epub:saveReadingPos', saveEpubReadingPosition);
  ipcMain.handle('epub:getSummary', getEpubSummary);
  ipcMain.handle('epub:getReaderSettings', getEpubReaderSettings);
  ipcMain.handle('epub:saveReaderSettings', saveEpubReaderSettings);
  ipcMain.handle('epub:getReaderState', getEpubReaderState);
  ipcMain.handle('epub:saveReaderState', saveEpubReaderState);

  ipcMain.handle('novels:status', async () => {
    const python = novelCrawlerPython();
    if (!fs.existsSync(python)) return { ready: true, version: 'Chikari catalogue' };
    try {
      const result = await runNovelProcess(python, ['-m', 'lncrawl', 'version']);
      return { ready: true, version: result.stdout.trim() || 'installed' };
    } catch (error) {
      return { ready: true, version: 'Chikari catalogue', crawlerWarning: error.message };
    }
  });

  ipcMain.handle('novels:setup', async event => {
    const root = novelCrawlerRoot();
    const venvDir = path.join(root, 'runtime-py311');
    ensureDir(root);
    sendNovelProgress(event.sender, { stage: 'setup', progress: 5, message: 'Preparing the acquisition engine…' });
    try {
      let crawlerReady = false;
      if (fs.existsSync(novelCrawlerPython())) {
        try {
          await runNovelProcess(novelCrawlerPython(), ['-c', 'import lncrawl'], { timeoutMs: 15_000 });
          crawlerReady = true;
        } catch {}
      }
      if (!crawlerReady) {
        const launcher = await findNovelBootstrapPython();
        await runNovelProcess(launcher.command, [...launcher.prefix, '-m', 'venv', '--clear', venvDir], {
          cwd: root,
          timeoutMs: 120_000,
          onOutput: text => sendNovelProgress(event.sender, { stage: 'setup', progress: 18, message: text.trim() || 'Preparing Python…' }),
        });
      }
      sendNovelProgress(event.sender, { stage: 'setup', progress: 25, message: 'Consulting the crawler registry…' });
      await runNovelProcess(novelCrawlerPython(), ['-m', 'pip', 'install', '--disable-pip-version-check', '--upgrade', 'lightnovel-crawler==4.13.1'], {
        cwd: root,
        timeoutMs: 10 * 60_000,
        onOutput: text => {
          const line = text.trim().split(/\r?\n/).pop();
          if (line) sendNovelProgress(event.sender, { stage: 'setup', progress: 55, message: line.slice(0, 180) });
        },
      });
      sendNovelProgress(event.sender, { stage: 'setup', progress: 100, message: 'The acquisition engine is ready.' });
      return { ready: true };
    } catch (error) {
      return { ready: false, error: `Crawler setup failed: ${error.message}` };
    }
  });

  ipcMain.handle('novels:search', async (event, payload) => {
    const query = String(payload?.query || '').trim().slice(0, 80);
    if (query.length < 2) return { error: 'Enter at least two characters.' };
    const jobId = crypto.randomUUID();
    novelSearchUrls.clear();
    sendNovelProgress(event.sender, { jobId, stage: 'search', progress: 8, message: 'Consulting the index…' });
    const controller = new AbortController();
    let childProcess = null;
    const python = novelCrawlerPython();
    novelAcquisitionJobs.set(jobId, {
      kill: () => {
        controller.abort();
        try { childProcess?.kill(); } catch {}
      },
    });
    try {
      let providerError = null;
      const quickNovelPromise = searchQuickNovelProviders(query, controller.signal).catch(error => {
        providerError = error;
        return [];
      });
      const crawlerPromise = fs.existsSync(python) ? runNovelProcess(python, [
        '-m', 'lncrawl', 'search', query,
        '--limit', '20', '--concurrency', '12', '--timeout', '45',
      ], {
        timeoutMs: 120_000,
        onSpawn: child => {
          childProcess = child;
        },
        onOutput: text => {
          const match = text.match(/(\d+)%/);
          sendNovelProgress(event.sender, {
            jobId,
            stage: 'search',
            progress: match ? Math.min(92, Number(match[1])) : 35,
            message: 'Searching the supported archives…',
          });
        },
      }).catch(error => ({ stdout: '', stderr: error.message })) : Promise.resolve({ stdout: '', stderr: '' });
      const quickResults = await quickNovelPromise;
      const hasExactProviderMatch = quickResults.some(result =>
        normalizeNovelTitle(result.title) === normalizeNovelTitle(query)
      );
      let crawlerResult = { stdout: '', stderr: '' };
      if (hasExactProviderMatch) {
        try { childProcess?.kill(); } catch {}
      } else {
        crawlerResult = await crawlerPromise;
      }
      novelAcquisitionJobs.delete(jobId);
      const results = mergeAndRankNovelResults(
        [quickResults, parseNovelSearchOutput(crawlerResult.stdout)],
        query,
      );
      if (!results.length && providerError) {
        throw new Error('Book search could not reach the catalogue: ' + providerError.message);
      }
      sendNovelProgress(event.sender, { jobId, stage: 'search', progress: 100, message: `${results.length} volumes found.` });
      return { jobId, results };
    } catch (error) {
      novelAcquisitionJobs.delete(jobId);
      return { jobId, error: error.message };
    }
  });

  ipcMain.handle('novels:download', async (event, payload) => {
    const url = safeNovelUrl(payload?.url);
    const title = String(payload?.title || '').trim().slice(0, 200);
    const mode = ['all', 'first', 'last'].includes(payload?.mode) ? payload.mode : 'all';
    const count = Math.max(1, Math.min(500, Number(payload?.count) || 10));
    if (!url || !novelSearchUrls.has(url)) return { error: 'Select a source returned by the current search.' };
    if (!title) return { error: 'The selected novel has no title.' };
    const duplicate = [...novelAcquisitionJobs.values()].find(job =>
      job.kind === 'novel-download'
      && ['queued', 'running', 'waiting'].includes(job.status)
      && job.payload?.url === url
      && job.payload?.mode === mode
      && (mode === 'all' || job.payload?.count === count)
    );
    if (duplicate) return { ...publicNovelJob(duplicate), alreadyRunning: true };
    return startNovelAcquisition({
      url,
      title,
      mode,
      count,
      provider: String(payload?.provider || ''),
    });
  });

  ipcMain.handle('novels:jobs', () => {
    const byId = new Map(loadPersistedNovelJobs().map(job => [job.jobId, job]));
    for (const [jobId, job] of novelAcquisitionJobs) {
      if (job.kind === 'novel-download') byId.set(jobId, publicNovelJob(job));
    }
    return [...byId.values()]
      .filter(job => job.kind === 'novel-download')
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  });

  ipcMain.handle('novels:resume', (_event, { jobId }) => {
    const id = String(jobId || '');
    const live = novelAcquisitionJobs.get(id);
    if (live && ['queued', 'running', 'waiting'].includes(live.status)) return publicNovelJob(live);
    const saved = loadPersistedNovelJobs().find(job => job.jobId === id);
    if (!saved?.payload?.url) return { error: 'The acquisition checkpoint could not be found.' };
    if (!['failed', 'cancelled', 'queued', 'running', 'waiting'].includes(saved.status)) {
      return { error: 'This acquisition cannot be resumed.' };
    }
    return startNovelAcquisition(saved.payload, {
      ...saved,
      status: 'queued',
      stage: 'queued',
      error: null,
      message: 'Resuming from saved chapters…',
      finishedAt: null,
    });
  });

  ipcMain.handle('novels:remove', (_event, { jobId }) => {
    const id = String(jobId || '');
    const live = novelAcquisitionJobs.get(id);
    const job = live || loadPersistedNovelJobs().find(item => item.jobId === id);
    if (!job) return { error: 'Acquisition job not found.' };
    if (['queued', 'running', 'waiting'].includes(job.status)) {
      return { error: 'Cancel the acquisition before removing it.' };
    }
    const root = path.resolve(novelAcquisitionsRoot());
    const outputDir = path.resolve(String(job.outputDir || ''));
    if (!outputDir || !isPathInside(root, outputDir) || outputDir === root) {
      return { error: 'The acquisition files could not be safely resolved.' };
    }
    novelAcquisitionJobs.delete(id);
    try {
      if (fs.existsSync(outputDir)) fs.rmSync(outputDir, { recursive: true, force: true });
    } catch (error) {
      return { error: `The acquisition files could not be removed: ${error.message}` };
    }
    return { success: true };
  });

  ipcMain.handle('novels:markImported', (_event, { jobId }) => {
    const id = String(jobId || '');
    const live = novelAcquisitionJobs.get(id);
    const job = live || loadPersistedNovelJobs().find(item => item.jobId === id);
    if (!job) return { error: 'Acquisition job not found.' };
    job.imported = true;
    job.importedAt = new Date().toISOString();
    job.updatedAt = job.importedAt;
    persistNovelJob(job, true);
    if (live) broadcastNovelJob(live);
    return { success: true };
  });

  ipcMain.handle('novels:cancel', (_event, { jobId }) => {
    const job = novelAcquisitionJobs.get(String(jobId || ''));
    if (!job) return false;
    try { job.kill?.(); } catch {}
    return true;
  });

  // Window controls
  ipcMain.on('window:minimize', event => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window && !window.isDestroyed()) window.minimize();
  });
  ipcMain.on('window:maximize', event => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || window.isDestroyed()) return;
    if (window.isMaximized()) window.unmaximize();
    else window.maximize();
  });
  ipcMain.on('window:expand', event => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window && !window.isDestroyed() && !window.isMaximized()) window.maximize();
  });
  ipcMain.on('window:close', event => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window && !window.isDestroyed()) window.close();
  });

  // Open folder picker
  ipcMain.handle('dialog:openFolder', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
      title: 'Select Audiobook Folder',
    });
    return canceled ? null : filePaths[0];
  });

  ipcMain.handle('dialog:openEpubFile', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      title: 'Choose an EPUB',
      filters: [{ name: 'EPUB Books', extensions: ['epub'] }],
    });
    return canceled ? null : filePaths[0];
  });
  ipcMain.handle('dialog:openEpubFiles', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile', 'multiSelections'], title: 'Choose EPUB books',
      filters: [{ name: 'EPUB books', extensions: ['epub'] }],
    });
    return canceled ? [] : filePaths;
  });
  ipcMain.handle('library:previewEpub', async (_event, sourcePath) => {
    try { return await require('./src/epub-metadata').previewEpub(sourcePath, path.join(app.getPath('userData'), 'import-previews')); }
    catch (error) { return { error: error.message }; }
  });

  // Open image file picker (for catalog cover art)
  ipcMain.handle('dialog:openImageFile', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      title: 'Select Cover Image',
      filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'] }],
    });
    return canceled ? null : filePaths[0];
  });

  ipcMain.handle('library:importEpub', async (event, { epubPath, title, author, coverPath }) => {
    const sourcePath = String(epubPath || '').trim();
    let metadata;
    try { metadata = await require('./src/epub-metadata').previewEpub(sourcePath, path.join(app.getPath('userData'), 'import-previews')); }
    catch (error) { return { error: error.message }; }
    title = title || metadata.title;
    author = author || metadata.author;
    coverPath = coverPath || metadata.coverPath;
    const cleanTitle = String(title || '').trim();
    const cleanAuthor = String(author || '').trim();
    if (!sourcePath || path.extname(sourcePath).toLowerCase() !== '.epub') {
      return { error: 'Sanctum only accepts .epub files in The Archive.' };
    }
    if (!fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isFile()) {
      return { error: 'The selected EPUB could not be found.' };
    }
    if (!cleanTitle) return { error: 'A title is required.' };
    const s3Config = loadS3Config();

    const allowedCoverExts = new Set(['.jpg', '.jpeg', '.png', '.webp']);
    if (coverPath && (!fs.existsSync(coverPath) || !allowedCoverExts.has(path.extname(coverPath).toLowerCase()))) {
      return { error: 'Cover art must be a JPG, PNG, or WebP image.' };
    }

    const existing = Object.values(db.books).find(book =>
      inferMediaKind(book) === 'book' && [book.epubPath, book.importSourcePath]
        .filter(Boolean)
        .some(candidate => path.resolve(candidate) === path.resolve(sourcePath))
    );
    const bookId = existing?.id || crypto.randomUUID();
    const bookDir = path.join(managedLibraryRootDir(), bookId);
    ensureDir(bookDir);
    const managedEpubPath = path.join(bookDir, 'book.epub');
    if (path.resolve(sourcePath) !== path.resolve(managedEpubPath)) {
      await fs.promises.copyFile(sourcePath, managedEpubPath);
    }

    let managedCoverPath = existing?.coverPath || null;
    if (coverPath) {
      const coversDir = path.join(app.getPath('userData'), 'covers');
      ensureDir(coversDir);
      managedCoverPath = path.join(coversDir, `${bookId}${path.extname(coverPath).toLowerCase()}`);
      if (path.resolve(coverPath) !== path.resolve(managedCoverPath)) {
        await fs.promises.copyFile(coverPath, managedCoverPath);
      }
    }

    const s3Prefix = `catalog/${bookId}/`;
    const epubKey = `${s3Prefix}book.epub`;
    const persistManagedBook = async ({
      cloudStored = false,
      cloudSyncError = null,
      coverS3Key = null,
    } = {}) => {
      const catalogId = cloudStored
        ? bookId
        : (existing?.sourceCatalogId || existing?.catalogId || null);
      const book = {
        ...(existing || {}),
        id: bookId,
        title: cleanTitle,
        author: cleanAuthor || existing?.author || '',
        folderPath: bookDir,
        epubPath: managedEpubPath,
        cloudSource: null,
        importSourcePath: sourcePath,
        hasEpub: true,
        coverPath: managedCoverPath,
        chapters: [],
        chapterCount: metadata.chapterCount,
        addedAt: existing?.addedAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        mediaType: 'book',
        epubFileSize: (await fs.promises.stat(managedEpubPath)).size,
        sourceCatalogId: catalogId,
        catalogId,
        epubKey: cloudStored ? epubKey : (existing?.epubKey || null),
        coverS3Key: cloudStored ? coverS3Key : (existing?.coverS3Key || null),
        managedFolder: true,
        cloudSyncPending: !cloudStored,
        cloudSyncError,
      };
      db.books[bookId] = book;
      saveDb();
      await pushOrQueueSyncOperation({
        type: 'library_item',
        mediaId: bookId,
        mediaKind: 'book',
        mediaTitle: book.title,
        creator: book.author,
        updatedAt: book.updatedAt,
        metadata: {
          chapterCount: book.chapterCount || 0,
          storageProvider: cloudStored ? 's3' : 'local',
          epubKey: book.epubKey || null,
          coverKey: book.coverS3Key || null,
          cloudSyncPending: book.cloudSyncPending,
        },
      }).catch(error => dbg('sanctum-sync: imported EPUB metadata failed -', error.message));
      publishLocalSanctumAssets()
        .catch(error => dbg('sanctum-assets: imported EPUB publication failed -', error.message));
      try {
        event.sender.send('archive:importProgress', {
          progress: 100,
          message: cloudStored ? 'Preserved' : 'Shelved locally',
        });
      } catch {}
      return { ...book, playback: db.playback[bookId] || null };
    };

    // The Archive is local-first. An account and S3 configuration enhance a
    // volume with cloud persistence, but must never prevent it being shelved.
    if (!supabase || !currentUser || !s3Config?.accessKeyId) {
      return persistManagedBook();
    }

    const { Upload } = require('@aws-sdk/lib-storage');
    const { PutObjectCommand, DeleteObjectsCommand } = require('@aws-sdk/client-s3');
    const s3 = createS3Client(s3Config);
    const uploadedKeys = [];
    let uploadedCoverS3Key = null;
    try {
      const epubUpload = new Upload({
        client: s3,
        params: {
          Bucket: s3Config.bucket,
          Key: epubKey,
          Body: fs.createReadStream(managedEpubPath),
          ContentType: 'application/epub+zip',
        },
      });
      epubUpload.on('httpUploadProgress', ({ loaded, total }) => {
        const progress = total ? Math.max(1, Math.min(94, Math.round(loaded / total * 94))) : 1;
        try { event.sender.send('archive:importProgress', { progress, message: `Preserving volume… ${progress}%` }); } catch {}
      });
      await epubUpload.done();
      uploadedKeys.push(epubKey);

      if (managedCoverPath) {
        try { event.sender.send('archive:importProgress', { progress: 96, message: 'Preserving cover… 96%' }); } catch {}
        const sharp = require('sharp');
        const coverBuffer = await sharp(managedCoverPath)
          .resize(800, 1200, { fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 88 })
          .toBuffer();
        uploadedCoverS3Key = `${s3Prefix}cover.jpg`;
        await s3.send(new PutObjectCommand({
          Bucket: s3Config.bucket,
          Key: uploadedCoverS3Key,
          Body: coverBuffer,
          ContentType: 'image/jpeg',
        }));
        uploadedKeys.push(uploadedCoverS3Key);
      }

      const structure = catalogStructurePayload({ s3Prefix, chapterCount: 0, chapters: [] });
      try { event.sender.send('archive:importProgress', { progress: 98, message: 'Indexing volume… 98%' }); } catch {}
      const { error: catalogError } = await supabase.from('catalog').insert({
        id: bookId,
        s3_prefix: s3Prefix,
        title: cleanTitle,
        author: cleanAuthor || null,
        chapter_count: 0,
        chapters: [],
        epub_key: epubKey,
        has_epub: true,
        cover_s3_key: uploadedCoverS3Key,
        uploaded_by: currentUser.id,
        updated_at: structure.updatedAt,
        structure_hash: structure.structureHash,
      });
      if (catalogError) throw new Error(`Catalog persistence failed: ${catalogError.message}`);

      const { error: libraryError } = await supabase.from('user_library').insert({
        user_id: currentUser.id,
        book_id: bookId,
      });
      if (libraryError) {
        await supabase.from('catalog').delete().eq('id', bookId);
        throw new Error(`Library persistence failed: ${libraryError.message}`);
      }
    } catch (cloudError) {
      if (uploadedKeys.length) {
        try {
          await s3.send(new DeleteObjectsCommand({
            Bucket: s3Config.bucket,
            Delete: { Objects: uploadedKeys.map(Key => ({ Key })), Quiet: true },
          }));
        } catch {}
      }
      return persistManagedBook({ cloudSyncError: cloudError.message });
    }

    return persistManagedBook({ cloudStored: true, coverS3Key: uploadedCoverS3Key });
  });

  // Import folder
  ipcMain.handle('library:import', async (_e, folderPath) => {
    const importKey = normalizedMediaPath(folderPath);
    if (libraryImportJobs.has(importKey)) return libraryImportJobs.get(importKey);
    const importPromise = (async () => {
    const audioExts = new Set(['.mp3', '.mp4', '.m4b', '.m4a', '.aac', '.ogg', '.wav', '.flac', '.opus']);
    let files;
    try {
      files = fs.readdirSync(folderPath)
        .filter(f => audioExts.has(path.extname(f).toLowerCase()))
        .sort(naturalSort);
    } catch (e) {
      return { error: 'Cannot read folder: ' + e.message };
    }
    if (files.length === 0) return { error: 'No audio files found in this folder.' };

    const existing = Object.values(db.books).find(b => inferMediaKind(b) === 'audiobook' && b.folderPath === folderPath);
    const bookId = existing ? existing.id : crypto.randomUUID();

    let chapters = files.map((filename, i) => ({
      id: i,
      filename,
      filepath: path.join(folderPath, filename),
      title: chapterTitle(filename),
      duration: existing?.chapters?.[i]?.duration || 0,
    }));

    if (files.length === 1) {
      const embeddedChapters = await buildEmbeddedChapters(path.join(folderPath, files[0]), existing?.chapters || []);
      if (embeddedChapters?.length) chapters = embeddedChapters;
    }

    // Try to extract cover art from ID3/MP4 tags if no cover is set yet
    let coverPath = existing?.coverPath || null;
    if (!coverPath) {
      try {
        const mm = require('music-metadata');
        const firstFile = path.join(folderPath, files[0]);
        const meta = await mm.parseFile(firstFile, { skipCovers: false, duration: false });
        const pic = mm.selectCover(meta.common.picture);
        if (pic?.data?.length) {
          const coversDir = path.join(app.getPath('userData'), 'covers');
          if (!fs.existsSync(coversDir)) fs.mkdirSync(coversDir, { recursive: true });
          const ext = (pic.format || 'image/jpeg').replace('image/', '') || 'jpg';
          const destPath = path.join(coversDir, `${bookId}_cover.${ext}`);
          fs.writeFileSync(destPath, pic.data);
          coverPath = destPath;
        }
      } catch (e) {
        // Non-fatal — cover art extraction failure shouldn't block import
        console.warn('Cover extraction skipped:', e.message);
      }
    }

    const book = {
      ...(existing || {}),
      id: bookId,
      mediaType: 'audiobook',
      title: existing?.title || bookTitle(folderPath),
      folderPath,
      chapterCount: chapters.length,
      addedAt: existing ? existing.addedAt : new Date().toISOString(),
      coverPath,
      chapters,
    };

    db.books[bookId] = book;
    saveDb();
    return { ...book, playback: db.playback[bookId] || null };
    })().finally(() => libraryImportJobs.delete(importKey));
    libraryImportJobs.set(importKey, importPromise);
    return importPromise;
  });

  // Get all books (with embedded playback state for progress bars)
  ipcMain.handle('library:getAll', () =>
    Object.values(db.books)
      .filter(book => !book.cloudSource || book.cloudSource.userId === currentUser?.id)
      .sort((a, b) => new Date(b.addedAt) - new Date(a.addedAt))
      .map(book => ({
        ...book,
        mediaType: inferMediaKind(book),
        artwork: mediaArtwork(book.id),
        epubFileSize: book.epubPath && fs.existsSync(book.epubPath)
          ? fs.statSync(book.epubPath).size
          : (book.epubFileSize || 0),
        playback: db.playback[book.id] || null,
      }))
  );

  // The Screen: metadata discovery and the user's movie/show collection.
  // OMDb is called only from the main process so its API key never reaches the renderer.
  ipcMain.handle('screen:getStatus', () => ({
    configured: Boolean(loadScreenConfig().omdbApiKey),
    provider: 'OMDb',
  }));

  ipcMain.handle('screen:setApiKey', async (_event, { apiKey } = {}) => {
    const cleanKey = String(apiKey || '').trim();
    if (!cleanKey) return { error: 'Enter an OMDb API key.' };
    try {
      await omdbRequest({ i: 'tt0133093', plot: 'short' }, cleanKey);
      saveScreenConfig({ omdbApiKey: cleanKey });
      return { success: true, provider: 'OMDb' };
    } catch (error) {
      return { error: error.message };
    }
  });

  ipcMain.handle('screen:search', async (_event, { query, type = '', page = 1 } = {}) => {
    const cleanQuery = String(query || '').trim();
    if (cleanQuery.length < 2) return { error: 'Enter at least two characters.' };
    const cleanType = type === 'movie' || type === 'series' ? type : '';
    try {
      const data = await omdbRequest({
        s: cleanQuery,
        ...(cleanType ? { type: cleanType } : {}),
        page: String(Math.max(1, Math.min(100, Number(page) || 1))),
      });
      return {
        results: (data.Search || []).map(normalizeOmdbRecord),
        total: Math.max(0, Number(data.totalResults) || 0),
        page: Math.max(1, Number(page) || 1),
      };
    } catch (error) {
      return { error: error.message, code: error.code || null };
    }
  });

  ipcMain.handle('screen:getLibrary', async () => {
    try {
      await hydrateScreenLibraryFromCloud();
    } catch (error) {
      dbg('screen: cloud hydration skipped -', error.message);
    }
    return Object.values(db.screens || {})
      .sort((a, b) => new Date(b.addedAt || 0) - new Date(a.addedAt || 0))
      .map(item => {
        const units = screenUnitsForDevice(item.id).map(({ filepath, ...unit }) => unit);
        return {
          ...item,
          units,
          localUnitCount: units.length,
          playback: db.screenPlayback?.[item.id] || null,
        };
      });
  });

  ipcMain.handle('screen:add', async (_event, { imdbId } = {}) => {
    const cleanId = String(imdbId || '').trim();
    if (!/^tt\d{7,10}$/i.test(cleanId)) return { error: 'A valid IMDb title id is required.' };
    try {
      const details = await omdbRequest({ i: cleanId, plot: 'full' });
      const record = normalizeOmdbRecord(details);
      db.screens[record.id] = {
        ...(db.screens[record.id] || {}),
        ...record,
        addedAt: db.screens[record.id]?.addedAt || new Date().toISOString(),
      };
      saveDb();
      const syncResult = await pushOrQueueSyncOperation(screenSyncOperation(db.screens[record.id]));
      return { item: db.screens[record.id], sync: syncResult };
    } catch (error) {
      return { error: error.message, code: error.code || null };
    }
  });

  ipcMain.handle('screen:remove', async (_event, { mediaId } = {}) => {
    const id = String(mediaId || '').trim();
    if (!id || !db.screens?.[id]) return { error: 'That title is not in The Theatre.' };
    delete db.screens[id];
    saveDb();
    const syncResult = await pushOrQueueSyncOperation({ type: 'library_remove', mediaId: id });
    return { success: true, sync: syncResult };
  });

  ipcMain.handle('screen:attachVideos', async (_event, { mediaId } = {}) => {
    const id = String(mediaId || '').trim();
    const media = db.screens?.[id];
    if (!media) return { error: 'Select a title before attaching video.' };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: media.kind === 'show' ? `Add episodes to ${media.title}` : `Add ${media.title}`,
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Video files', extensions: ['mp4', 'm4v', 'webm', 'mkv', 'mov'] },
      ],
    });
    if (result.canceled || !result.filePaths.length) return { canceled: true };
    try {
      const existing = screenUnitsForDevice(id);
      const byPath = new Map(existing.map(unit => [path.resolve(unit.filepath), unit]));
      for (const filePath of result.filePaths) {
        const resolved = path.resolve(filePath);
        if (!byPath.has(resolved)) byPath.set(resolved, { filepath: resolved });
      }
      const paths = [...byPath.keys()].sort((a, b) => path.basename(a).localeCompare(path.basename(b), undefined, {
        numeric: true,
        sensitivity: 'base',
      }));
      const units = paths.map((filePath, index) => parseScreenUnit(filePath, media, index))
        .sort((a, b) => (
          (a.seasonNumber || 0) - (b.seasonNumber || 0)
          || (a.episodeNumber || 0) - (b.episodeNumber || 0)
          || a.filename.localeCompare(b.filename, undefined, { numeric: true })
        ))
        .map((unit, index) => ({ ...unit, ordinal: index }));
      setDeviceDownload(id, {
        kind: 'screen',
        screenUnits: units,
        updatedAt: new Date().toISOString(),
      });
      media.updatedAt = new Date().toISOString();
      saveDb();
      const cloudUnits = units.map(({ filepath, byteSize, extension, ...unit }) => ({
        ...unit,
        metadata: { filename: unit.filename, byteSize, extension },
      }));
      const syncResult = await pushOrQueueSyncOperation({
        type: 'media_units',
        mediaId: id,
        units: cloudUnits,
      });
      return {
        success: true,
        units: units.map(({ filepath, ...unit }) => unit),
        sync: syncResult,
      };
    } catch (error) {
      return { error: error.message };
    }
  });

  ipcMain.handle('screen:getPlaybackSource', (_event, { mediaId, unitId } = {}) => {
    const units = screenUnitsForDevice(String(mediaId || ''));
    const unit = units.find(item => String(item.id) === String(unitId || '')) || units[0];
    if (!unit) return { error: 'This video is not available on this device.' };
    return {
      unit: { ...unit, filepath: undefined },
      url: pathToFileURL(unit.filepath).href,
      playback: db.screenPlayback?.[mediaId] || null,
    };
  });

  ipcMain.handle('screen:saveProgress', async (_event, data = {}) => {
    const mediaId = String(data.mediaId || '').trim();
    if (!mediaId || !db.screens?.[mediaId]) return { error: 'Unknown screen title.' };
    const units = screenUnitsForDevice(mediaId);
    const unitIndex = Math.max(0, units.findIndex(unit => String(unit.id) === String(data.unitId || '')));
    const record = {
      unitId: units[unitIndex]?.id || data.unitId || null,
      unitIndex,
      position: Math.max(0, Number(data.position) || 0),
      duration: Math.max(0, Number(data.duration) || 0),
      completed: Boolean(data.completed),
      updatedAt: new Date().toISOString(),
    };
    db.screenPlayback = db.screenPlayback || {};
    db.screenPlayback[mediaId] = record;
    saveDb();
    const syncResult = await pushOrQueueSyncOperation({
      type: 'media_progress',
      mediaId,
      mediaKind: db.screens[mediaId].kind,
      mediaTitle: db.screens[mediaId].title,
      unitId: record.unitId,
      unitIndex,
      position: record.position,
      fraction: record.duration > 0 ? record.position / record.duration : null,
      completed: record.completed,
      updatedAt: record.updatedAt,
      metadata: { duration: record.duration },
    });
    return { success: true, playback: record, sync: syncResult };
  });

  // Get single book
  ipcMain.handle('library:getBook', (_e, bookId) => {
    const book = db.books[bookId];
    if (!book || (book.cloudSource && book.cloudSource.userId !== currentUser?.id)) return null;
    return {
      ...book,
      mediaType: inferMediaKind(book),
      artwork: mediaArtwork(book.id),
      epubFileSize: book.epubPath && fs.existsSync(book.epubPath)
        ? fs.statSync(book.epubPath).size
        : (book.epubFileSize || 0),
      playback: db.playback[bookId] || null,
    };
  });

  // Delete book
  ipcMain.handle('library:delete', (_e, bookId) => deleteBookRecord(bookId, { cleanupManaged: true }));

  // Rename book title
  ipcMain.handle('library:rename', async (_e, { bookId, title }) => {
    const book = db.books[bookId];
    const cleanTitle = String(title || '').trim();
    if (!book || !cleanTitle) return { error: 'Book and title are required.' };
    const catalogId = book.sourceCatalogId || book.catalogId;
    if (catalogId && supabase && currentUser) {
      const { error } = await supabase.from('catalog')
        .update({ title: cleanTitle, updated_at: new Date().toISOString() })
        .eq('id', catalogId)
        .eq('uploaded_by', currentUser.id);
      if (error && !isSchemaUnavailable(error)) return { error: `The new title could not be preserved: ${error.message}` };
    }
    book.title = cleanTitle;
    book.updatedAt = new Date().toISOString();
    saveDb();
    void pushOrQueueSyncOperation({ type: 'library_item', mediaId: bookId, mediaKind: inferMediaKind(book), mediaTitle: book.title, creator: book.author || '', description: book.description || '', updatedAt: book.updatedAt });
    return { success: true, title: cleanTitle };
  });

  ipcMain.handle('library:updateMetadata', (_e, { bookId, author, description }) => {
    const book = db.books[bookId];
    if (!book) return { error: 'Audiobook not found.' };
    if (author !== undefined) book.author = String(author || '').trim();
    if (description !== undefined) book.description = String(description || '').trim();
    book.updatedAt = new Date().toISOString();
    saveDb();
    void pushOrQueueSyncOperation({ type: 'library_item', mediaId: bookId, mediaKind: inferMediaKind(book), mediaTitle: book.title, creator: book.author || '', description: book.description || '', updatedAt: book.updatedAt });
    return { success: true, author: book.author || '', description: book.description || '' };
  });

  ipcMain.handle('collections:getAll', () =>
    Object.values(db.collections || {})
      .map(normalizeCollectionRecord)
      .sort(collectionSort)
  );

  ipcMain.handle('collections:create', (_e, { name, mediaKind = 'book' }) => {
    if (!['book', 'audiobook'].includes(mediaKind)) return { error: 'Choose a collection media type.' };
    const trimmed = String(name || '').trim();
    if (!trimmed) return { error: 'Collection name is required.' };
    const collection = saveCollectionRecord({
      id: crypto.randomUUID(),
      name: trimmed,
      mediaKind,
      bookIds: [],
      coverPath: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    return { collection };
  });

  ipcMain.handle('collections:rename', (_e, { collectionId, name }) => {
    const existing = db.collections?.[collectionId];
    const trimmed = String(name || '').trim();
    if (!existing) return { error: 'Collection not found.' };
    if (!trimmed) return { error: 'Collection name is required.' };
    const collection = saveCollectionRecord({
      ...existing,
      name: trimmed,
      updatedAt: new Date().toISOString(),
    });
    return { collection };
  });

  ipcMain.handle('collections:delete', (_e, { collectionId }) => {
    const existing = db.collections?.[collectionId];
    if (!existing) return { error: 'Collection not found.' };
    removeCollectionCoverFile(existing);
    delete db.collections[collectionId];
    saveDb();
    return { success: true };
  });

  ipcMain.handle('collections:updateBooks', async (_e, { collectionId, bookIds }) => {
    const existing = db.collections?.[collectionId];
    if (!existing) return { error: 'Collection not found.' };
    const ids = Array.from(new Set((bookIds || []).map(String)));
    for (const id of ids) {
      let item = db.books[id];
      if (!item && supabase && currentUser) {
        const { data, error } = await supabase.from('sanctum_media').select('id,kind').eq('id', id).maybeSingle();
        if (error) return { error: error.message };
        item = data;
      }
      if (!item || inferMediaKind(item) !== existing.mediaKind) return { error: 'Collections can contain only their own media type.' };
    }
    const collection = saveCollectionRecord({
      ...existing,
      bookIds: ids,
      updatedAt: new Date().toISOString(),
    });
    return { collection };
  });

  ipcMain.handle('collections:setCover', (_e, { collectionId, sourcePath }) => {
    const existing = db.collections?.[collectionId];
    if (!existing) return { error: 'Collection not found.' };
    if (!sourcePath || !fs.existsSync(sourcePath)) return { error: 'Cover image not found.' };
    ensureDir(collectionCoverRootDir());
    const ext = path.extname(sourcePath) || '.png';
    const dest = path.join(collectionCoverRootDir(), `${collectionId}${ext}`);
    removeCollectionCoverFile(existing);
    fs.copyFileSync(sourcePath, dest);
    const collection = saveCollectionRecord({
      ...existing,
      coverPath: dest,
      updatedAt: new Date().toISOString(),
    });
    return { collection };
  });

  ipcMain.handle('collections:removeCover', (_e, { collectionId }) => {
    const existing = db.collections?.[collectionId];
    if (!existing) return { error: 'Collection not found.' };
    removeCollectionCoverFile(existing);
    const collection = saveCollectionRecord({
      ...existing,
      coverPath: null,
      updatedAt: new Date().toISOString(),
    });
    return { collection };
  });

  ipcMain.handle('book:setCover', async (_e, payload) => {
    const { bookId, slot = 'cover', reset = false, sourcePath = null } = typeof payload === 'string' ? { bookId: payload } : (payload || {});
    if (!ARTWORK_SLOTS.has(slot)) return { error: 'Unknown artwork slot.' };
    let book = db.books[bookId] || db.manhwa?.[bookId];
    if (!book && supabase && currentUser) {
      const { data, error } = await supabase.from('sanctum_media').select('id,kind,title').eq('id', bookId).maybeSingle();
      if (error) return { error: error.message };
      book = data;
    }
    if (!book) return { error: 'Media not found.' };
    const mediaKind = db.manhwa?.[bookId] ? 'manhwa' : inferMediaKind(book);
    const revision = crypto.randomUUID();
    let localPath = null;
    let mimeType = null;
    if (!reset) {
      let selectedPath = sourcePath ? path.resolve(sourcePath) : null;
      if (!selectedPath) {
        const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
          title: `Choose ${slot} artwork`, properties: ['openFile'],
          filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
        });
        if (canceled || !filePaths.length) return null;
        [selectedPath] = filePaths;
      }
      if (!fs.existsSync(selectedPath)) return { error: 'The selected image no longer exists.' };
      const extension = path.extname(selectedPath).toLowerCase();
      mimeType = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }[extension];
      if (!mimeType) return { error: 'Unsupported image format.' };
      const directory = path.join(app.getPath('userData'), 'artwork', currentUser?.id || 'local', mediaKind);
      fs.mkdirSync(directory, { recursive: true });
      localPath = path.join(directory, `${revision}${extension}`);
      await fs.promises.copyFile(selectedPath, localPath);
    }
    const updatedAt = new Date().toISOString();
    storeMediaArtwork(bookId, slot, { localPath, path: null, updatedAt });
    const sync = await pushOrQueueSyncOperation({ type: 'artwork', userId: currentUser?.id,
      mediaId: bookId, mediaKind, mediaTitle: book.title, slot, localPath, mimeType, revision, updatedAt });
    return { artwork: mediaArtwork(bookId), sync };
  });

  // Set background image — opens image picker, copies file into userData/backgrounds/
  ipcMain.handle('book:setBackground', async (_e, bookId) => {
    const book = db.books[bookId];
    if (!book) return { error: 'Book not found' };

    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Background Image',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
    });
    if (canceled || !filePaths.length) return null;

    const src = filePaths[0];
    const ext = path.extname(src).slice(1).toLowerCase();

    const bgsDir = path.join(app.getPath('userData'), 'backgrounds');
    if (!fs.existsSync(bgsDir)) fs.mkdirSync(bgsDir, { recursive: true });

    if (book.bgPath && book.bgPath.startsWith(bgsDir)) {
      try { fs.unlinkSync(book.bgPath); } catch {}
    }

    const dest = path.join(bgsDir, `${bookId}_bg.${ext}`);
    fs.copyFileSync(src, dest);

    book.bgPath = dest;
    saveDb();
    return dest;
  });

  // Save playback state
  ipcMain.handle('playback:save', (_e, payload) => {
    const normalized = normalizePlaybackSavePayload(payload);
    if (!normalized) return { error: 'Invalid playback payload' };
    const { bookId, chapterIndex, position, speed } = normalized;
    const updatedAt = isValidProgressTimestamp(payload.updatedAt) ? payload.updatedAt : new Date().toISOString();
    if (progressTimestamp(updatedAt) < progressTimestamp(db.playback[bookId]?.updatedAt)) {
      return { saved: false, playback: db.playback[bookId] };
    }
    db.playback[bookId] = { chapterIndex, position, speed, updatedAt, deviceId };
    saveDb();
    const book = db.books[bookId];
    if (currentUser && book && inferMediaKind(book) === 'audiobook' && (!book.cloudSource || book.cloudSource.userId === currentUser.id)) {
      const duration = Number(book.chapters?.[chapterIndex]?.duration) || 0;
      enqueueOfflineOperation({type:'progress',bookId,bookTitle:book.title,chapterIndex,position,speed,updatedAt:db.playback[bookId].updatedAt,
        fraction:duration>0?Math.min(1,position/duration):null,completed:duration>0&&chapterIndex===book.chapters.length-1&&position>=duration-1,
        metadata:{player:'sanctum-desktop',positionBasis:'chapter'}});
      void flushQueue();
    }
    return { saved: true, playback: db.playback[bookId] };
  });

  // Get playback state
  ipcMain.handle('playback:get', (_e, bookId) => db.playback[bookId] || null);
  ipcMain.handle('playback:reset', (_e, bookId) => {
    delete db.playback[bookId];
    saveDb();
    return true;
  });

  // Bookmarks
  ipcMain.handle('bookmarks:add', (_e, { bookId, chapterIndex, position, name }) => {
    if (!db.bookmarks[bookId]) db.bookmarks[bookId] = [];
    const bm = { id: crypto.randomUUID(), bookId, chapterIndex, position, name, createdAt: new Date().toISOString() };
    db.bookmarks[bookId].push(bm);
    saveDb();
    return bm;
  });

  ipcMain.handle('bookmarks:get', (_e, bookId) => db.bookmarks[bookId] || []);

  ipcMain.handle('bookmarks:delete', (_e, { bookId, bookmarkId }) => {
    if (db.bookmarks[bookId]) {
      db.bookmarks[bookId] = db.bookmarks[bookId].filter(b => b.id !== bookmarkId);
      saveDb();
    }
    return true;
  });

  ipcMain.handle('bookmarks:rename', (_e, { bookId, bookmarkId, name }) => {
    const bm = db.bookmarks[bookId]?.find(b => b.id === bookmarkId);
    if (bm) { bm.name = name; saveDb(); }
    return true;
  });

  // ── Transcription ──────────────────────────────────────────────────────────

  // Expose userData path to the transcription worker window
  ipcMain.handle('app:getUserDataPath', () => app.getPath('userData'));

  let transcribeWindowReady = false;

  async function getTranscribeWindow() {
    if (transcribeWindow && !transcribeWindow.isDestroyed()) {
      if (transcribeWindowReady) return transcribeWindow;
      // Still loading — wait for it
      await new Promise(r => transcribeWindow.webContents.once('did-finish-load', r));
      return transcribeWindow;
    }
    transcribeWindowReady = false;
    transcribeWindow = new BrowserWindow({
        show: false,
        icon: path.join(__dirname, 'assets', 'sanctum-app-icon.ico'),
        webPreferences: {
          nodeIntegration: true,
          contextIsolation: false,
          webSecurity: false,
        // .mjs preload: loaded by Node.js's ESM loader so bare npm specifiers
        // resolve correctly, while Worker runs in Chromium for blob: URL support.
        preload: path.join(__dirname, 'src', 'transcribe-preload.mjs'),
      },
    });
    await new Promise(r => {
      transcribeWindow.webContents.once('did-finish-load', () => {
        transcribeWindowReady = true;
        r();
      });
      transcribeWindow.loadFile(path.join(__dirname, 'src', 'transcribe.html'));
    });
    transcribeWindow.on('closed', () => { transcribeWindow = null; transcribeWindowReady = false; });
    return transcribeWindow;
  }

  function persistTranscriptArtifacts(book, transcriptText, wordsData, priorMeta = null) {
    const paths = transcriptCachePaths(book.id);
    ensureDir(transcriptRootDir());
    ensureDir(paths.dir);

    const transcriptTmp = path.join(paths.dir, `transcript.${process.pid}.tmp`);
    const wordsTmp = path.join(paths.dir, `words.${process.pid}.tmp`);

    fs.writeFileSync(transcriptTmp, transcriptText, 'utf8');
    fs.renameSync(transcriptTmp, paths.transcript);

    safeWriteJson(wordsTmp, wordsData || {});
    fs.renameSync(wordsTmp, paths.words);

    const currentMeta = safeReadJson(paths.meta) || priorMeta || buildSmartSyncMeta(book);
    const nextMeta = buildSmartSyncMeta(book, {
      ...currentMeta,
      createdAt: currentMeta.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      transcriptComplete: true,
      alignmentComplete: false,
      alignmentStatus: 'pending',
    });
    safeWriteJson(paths.meta, nextMeta);
    return nextMeta;
  }

  function persistAlignmentArtifacts(book, alignmentData, priorMeta = null) {
    const paths = transcriptCachePaths(book.id);
    ensureDir(transcriptRootDir());
    ensureDir(paths.dir);
    const currentMeta = safeReadJson(paths.meta) || priorMeta || buildSmartSyncMeta(book);
    const nextMeta = buildSmartSyncMeta(book, {
      ...currentMeta,
      createdAt: currentMeta.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      alignmentComplete: !!alignmentData?.complete,
      alignmentStatus: alignmentData?.status || (alignmentData?.complete ? 'complete' : 'stub'),
    });
    safeWriteJson(paths.alignment, alignmentData);
    safeWriteJson(paths.meta, nextMeta);
    return nextMeta;
  }

  function finalizeJob(job, result) {
    job.result = result;
    job.status = result?.cancelled ? 'cancelled' : (result?.error ? 'failed' : 'completed');
    job.stage = result?.error ? 'error' : 'done';
    job.error = result?.error || null;
    job.progress = result?.progress || job.progress || null;
    job.pid = null;
    job.proc = null;
    job.updatedAt = new Date().toISOString();
    smartSyncJobs.set(job.bookId, job);
    setTimeout(() => {
      const current = smartSyncJobs.get(job.bookId);
      if (current === job && (current.status === 'completed' || current.status === 'failed' || current.status === 'cancelled')) {
        smartSyncJobs.delete(job.bookId);
      }
    }, 5 * 60 * 1000);
    return result;
  }

  async function runSmartSyncJob(bookId) {
    const resolved = await resolveAudioBook(bookId);
    if (resolved.error) return { error: resolved.error };
    const book = resolved.book;

    const existing = smartSyncJobs.get(bookId);
    if (existing && (existing.status === 'queued' || existing.status === 'running')) {
      updateSmartSyncJob(existing, {
        event: 'queued',
        payload: { reused: true },
      });
      return existing.promise;
    }

    const job = {
      bookId,
      status: 'queued',
      stage: 'queue',
      progress: { current: 0, total: Math.max(1, book.chapterCount || book.chapters?.length || 1), percent: 0 },
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      error: null,
      pid: null,
      proc: null,
      cacheHit: false,
      cancelRequested: false,
      result: null,
      promise: null,
    };
    smartSyncJobs.set(bookId, job);
    updateSmartSyncJob(job, {
      event: 'queued',
      status: 'queued',
      stage: 'queue',
      payload: { chapterCount: book.chapterCount || book.chapters?.length || 0 },
    });

    job.promise = (async () => {
      const cache = readTranscriptCache(book);
      if (isSmartSyncCacheValid(book, cache)) {
        job.cacheHit = true;
        updateSmartSyncJob(job, {
          status: 'completed',
          stage: 'cache',
          progress: { current: 1, total: 1, percent: 100 },
          event: 'cache-hit',
          payload: {
            transcriptComplete: !!cache.meta?.transcriptComplete,
            alignmentComplete: !!cache.meta?.alignmentComplete,
          },
        });
        updateSmartSyncJob(job, {
          status: 'completed',
          stage: 'done',
          progress: { current: 1, total: 1, percent: 100 },
          event: 'completed',
          payload: {
            cacheHit: true,
            transcriptComplete: !!cache.meta?.transcriptComplete,
            alignmentComplete: !!cache.meta?.alignmentComplete,
          },
        });
        return finalizeJob(job, {
          bookId,
          cacheHit: true,
          transcript: cache.transcript,
          words: cache.words,
          alignment: cache.alignment,
          meta: cache.meta,
          progress: { current: 1, total: 1, percent: 100 },
        });
      }

      let ffmpegPath;
      try { ffmpegPath = require('@ffmpeg-installer/ffmpeg').path; }
      catch (e) { return finalizeJob(job, { error: 'ffmpeg not available: ' + e.message }); }

      const scriptPath = path.join(__dirname, 'scripts', 'detect_chapters.py');
      if (!fs.existsSync(scriptPath)) {
        return finalizeJob(job, { error: 'Transcription script not found. Reinstall Grimoire.' });
      }

      const python = await findPython();
      if (!python) {
        return finalizeJob(job, {
          error: 'Python 3 is not installed or not in PATH.\n\nTranscription requires Python 3.9–3.11 and faster-whisper.\nInstall: pip install faster-whisper',
        });
      }

      const chaptersArg = (book.chapters || []).map((ch, i) => ({
        index: i,
        title: ch.title,
        filepath: ch.filepath,
      }));

      updateSmartSyncJob(job, {
        status: 'running',
        stage: 'transcription',
        progress: { current: 0, total: chaptersArg.length || 1, percent: 0 },
        event: 'transcription-start',
        payload: { chapterCount: chaptersArg.length, modelName: SMART_SYNC_MODEL },
      });

      return new Promise((resolve) => {
        const { spawn } = require('child_process');
        const proc = spawn(python.exe, [
          ...python.args,
          scriptPath,
          '--mode', 'transcribe',
          '--chapters-json', JSON.stringify(chaptersArg),
          '--ffmpeg', ffmpegPath,
        ], { stdio: ['ignore', 'pipe', 'pipe'], env: cudaEnv() });

        job.proc = proc;
        job.pid = proc.pid;
        smartSyncJobs.set(bookId, job);

        let buf = '';
        let stderrBuf = '';
        let transcriptText = '';
        let wordsData = {};
        let alignmentData = null;
        let transcriptMeta = cache.meta || buildSmartSyncMeta(book);
        let handledClose = false;

        proc.stdout.on('data', chunk => {
          buf += chunk.toString();
          const lines = buf.split('\n');
          buf = lines.pop();
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const msg = JSON.parse(trimmed);
              if (msg.type === 'loading') {
                updateSmartSyncJob(job, {
                  status: 'running',
                  stage: 'transcription',
                  event: 'model-loading',
                  payload: { message: msg.message || '' },
                });
              } else if (msg.type === 'device') {
                updateSmartSyncJob(job, {
                  status: 'running',
                  stage: 'transcription',
                  event: 'transcription-start',
                  payload: {
                    chapterCount: chaptersArg.length,
                    modelName: SMART_SYNC_MODEL,
                    device: msg.device,
                    computeType: msg.compute_type,
                  },
                });
              } else if (msg.type === 'progress' && msg.phase === 'transcription') {
                const current = Math.max(0, parseInt(msg.current, 10) || 0);
                const total = Math.max(1, parseInt(msg.total, 10) || chaptersArg.length || 1);
                const percent = Math.max(0, Math.min(100, Math.round((current / total) * 100)));
                updateSmartSyncJob(job, {
                  status: 'running',
                  stage: 'transcription',
                  progress: { current, total, percent },
                  event: 'transcription-progress',
                  payload: {
                    chapterIndex: msg.chapterIndex,
                    chapterTitle: msg.chapterTitle || '',
                  },
                });
              } else if (msg.type === 'phase' && msg.phase === 'transcription' && msg.event === 'complete') {
                updateSmartSyncJob(job, {
                  status: 'running',
                  stage: 'transcription',
                  progress: { current: chaptersArg.length || 1, total: chaptersArg.length || 1, percent: 100 },
                  event: 'transcript-complete',
                  payload: { chapterCount: chaptersArg.length },
                });
              } else if (msg.type === 'chapter') {
                const current = (parseInt(msg.chapterIndex, 10) || 0) + 1;
                const total = Math.max(1, parseInt(msg.total, 10) || chaptersArg.length || 1);
                const percent = Math.max(0, Math.min(100, Math.round((current / total) * 100)));
                updateSmartSyncJob(job, {
                  status: 'running',
                  stage: 'transcription',
                  progress: { current, total, percent },
                  event: 'transcription-progress',
                  payload: {
                    chapterIndex: msg.chapterIndex,
                    chapterTitle: msg.chapterTitle || '',
                    text: msg.text || '',
                    words: msg.words || [],
                  },
                });
              } else if (msg.type === 'transcript') {
                transcriptText = String(msg.text || '');
                wordsData = msg.wordsByChapter || {};
                transcriptMeta = persistTranscriptArtifacts(book, transcriptText, wordsData, transcriptMeta);
                updateSmartSyncJob(job, {
                  status: 'running',
                  stage: 'transcription',
                  progress: { current: chaptersArg.length || 1, total: chaptersArg.length || 1, percent: 100 },
                  event: 'transcript-complete',
                  payload: {
                    chapterCount: chaptersArg.length,
                    transcriptComplete: true,
                  },
                });
              } else if (msg.type === 'phase' && msg.phase === 'alignment' && msg.event === 'start') {
                updateSmartSyncJob(job, {
                  status: 'running',
                  stage: 'alignment',
                  progress: { current: 0, total: 1, percent: 0 },
                  event: 'alignment-start',
                  payload: { mode: msg.mode || 'stub' },
                });
              } else if (msg.type === 'progress' && msg.phase === 'alignment') {
                const current = Math.max(0, parseInt(msg.current, 10) || 0);
                const total = Math.max(1, parseInt(msg.total, 10) || 1);
                const percent = Math.max(0, Math.min(100, Math.round((current / total) * 100)));
                updateSmartSyncJob(job, {
                  status: 'running',
                  stage: 'alignment',
                  progress: { current, total, percent },
                  event: 'alignment-progress',
                  payload: { message: msg.message || '', stub: !!msg.stub },
                });
              } else if (msg.type === 'alignment') {
                alignmentData = msg.data || null;
                transcriptMeta = persistAlignmentArtifacts(book, alignmentData, transcriptMeta);
                updateSmartSyncJob(job, {
                  status: 'running',
                  stage: 'alignment',
                  progress: { current: 1, total: 1, percent: 100 },
                  event: 'alignment-complete',
                  payload: {
                    alignmentComplete: !!alignmentData?.complete,
                    alignmentStatus: alignmentData?.status || 'stub',
                    stub: !!alignmentData?.stub,
                  },
                });
              } else if (msg.type === 'error') {
                stderrBuf += (msg.message || 'Unknown worker error');
              }
            } catch {}
          }
        });

        proc.stderr.on('data', chunk => { stderrBuf += chunk.toString(); });

        proc.on('close', code => {
          if (handledClose) return;
          handledClose = true;

          if (job.cancelRequested) {
            updateSmartSyncJob(job, {
              status: 'cancelled',
              stage: 'done',
              progress: job.progress,
              event: 'failed',
              payload: { cancelled: true },
            });
            return resolve(finalizeJob(job, {
              cancelled: true,
              error: 'Cancelled',
              progress: job.progress,
            }));
          }

          if (code === 0) {
            const cacheAfter = readTranscriptCache(book);
            updateSmartSyncJob(job, {
              status: 'completed',
              stage: 'done',
              progress: { current: 1, total: 1, percent: 100 },
              event: 'completed',
              payload: {
                cacheHit: false,
                transcriptComplete: !!cacheAfter.meta?.transcriptComplete,
                alignmentComplete: !!cacheAfter.meta?.alignmentComplete,
              },
            });
            return resolve(finalizeJob(job, {
              bookId,
              cacheHit: false,
              transcript: cacheAfter.transcript || transcriptText,
              words: cacheAfter.words || wordsData,
              alignment: cacheAfter.alignment || alignmentData,
              meta: cacheAfter.meta || transcriptMeta,
              progress: { current: 1, total: 1, percent: 100 },
            }));
          }

          const notInstalled = /No module named ['"]faster_whisper/i.test(stderrBuf)
            || /ModuleNotFoundError/i.test(stderrBuf);
          const error = notInstalled
            ? 'faster-whisper is not installed.\n\nRun: pip install faster-whisper'
            : (stderrBuf.slice(-600) || `Process exited with code ${code}`);
          updateSmartSyncJob(job, {
            status: 'failed',
            stage: 'error',
            error,
            event: 'failed',
            payload: { code },
          });
          resolve(finalizeJob(job, { error, progress: job.progress }));
        });

        proc.on('error', err => {
          updateSmartSyncJob(job, {
            status: 'failed',
            stage: 'error',
            error: err.message,
            event: 'failed',
          });
          resolve(finalizeJob(job, { error: err.message, progress: job.progress }));
        });
      });
    })();

    return job.promise;
  }

  ipcMain.handle('book:transcribe', async (_event, bookId) => runSmartSyncJob(bookId));

  ipcMain.handle('transcribe:getJob', (_e, bookId) => {
    const job = smartSyncJobs.get(bookId);
    return publicJobState(job);
  });

  ipcMain.handle('transcribe:cancel', (_e, bookId) => {
    const job = smartSyncJobs.get(bookId);
    if (!job) return { success: false, error: 'No active job for this book.' };
    if (!job.proc || job.status !== 'running') return { success: false, error: 'Job is not running.' };
    job.cancelRequested = true;
    try {
      job.proc.kill();
      updateSmartSyncJob(job, {
        status: 'cancelled',
        stage: 'done',
        event: 'failed',
        payload: { cancelled: true },
      });
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('book:transcribe:legacy', async (event, bookId) => {
    const resolved = await resolveAudioBook(bookId);
    if (resolved.error) return { error: resolved.error };
    const book = resolved.book;

    let ffmpegPath;
    try { ffmpegPath = require('@ffmpeg-installer/ffmpeg').path; }
    catch (e) { return { error: 'ffmpeg not available: ' + e.message }; }

    const scriptPath = path.join(__dirname, 'scripts', 'detect_chapters.py');
    if (!fs.existsSync(scriptPath)) {
      return { error: 'Transcription script not found. Reinstall Grimoire.' };
    }

    const python = await findPython();
    if (!python) {
      return { error: 'Python 3 is not installed or not in PATH.\n\nTranscription requires Python 3.9–3.11 and faster-whisper.\nInstall: pip install faster-whisper' };
    }

    const transcriptsDir = path.join(app.getPath('userData'), 'transcripts');
    if (!fs.existsSync(transcriptsDir)) fs.mkdirSync(transcriptsDir, { recursive: true });

    const chaptersArg = book.chapters.map((ch, i) => ({
      index: i,
      title: ch.title,
      filepath: ch.filepath,
    }));

    return new Promise((resolve) => {
      const { spawn } = require('child_process');
      const proc = spawn(python.exe, [
        ...python.args,
        scriptPath,
        '--mode',          'transcribe',
        '--chapters-json', JSON.stringify(chaptersArg),
        '--ffmpeg',        ffmpegPath,
      ], { stdio: ['ignore', 'pipe', 'pipe'], env: cudaEnv() });

      let buf = '';
      let stderrBuf = '';
      const parts = [];

      proc.stdout.on('data', chunk => {
        buf += chunk.toString();
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const msg = JSON.parse(trimmed);
            if (msg.type === 'loading') {
              event.sender.send('transcribe:progress', { bookId, type: 'model_load' });
            } else if (msg.type === 'device') {
              event.sender.send('transcribe:progress', {
                bookId, type: 'device',
                device: msg.device, compute_type: msg.compute_type,
              });
            } else if (msg.type === 'chapter') {
              // Chapter fully transcribed — persist and forward to renderer
              const entry = `=== Chapter ${msg.chapterIndex + 1}: ${msg.chapterTitle} ===\n\n${msg.text}`;
              parts[msg.chapterIndex] = entry;
              fs.writeFileSync(
                path.join(transcriptsDir, `${bookId}_${msg.chapterIndex}.txt`), entry, 'utf8'
              );
              // Persist word-timestamp data alongside the plain transcript
              if (Array.isArray(msg.words) && msg.words.length) {
                const wordsFile = path.join(transcriptsDir, `${bookId}_words.json`);
                let wordsData = {};
                try { wordsData = JSON.parse(fs.readFileSync(wordsFile, 'utf8')); } catch {}
                wordsData[String(msg.chapterIndex)] = msg.words;
                fs.writeFileSync(wordsFile, JSON.stringify(wordsData), 'utf8');
              }
              event.sender.send('transcribe:progress', {
                bookId,
                type:         'chapter',
                chapterIndex: msg.chapterIndex,
                total:        msg.total,
                chapterTitle: msg.chapterTitle,
                text:         msg.text,
                words:        msg.words || [],
              });
            }
            // 'progress' (before text is ready) and 'result' need no special handling
          } catch { /* malformed line */ }
        }
      });

      proc.stderr.on('data', chunk => { stderrBuf += chunk.toString(); });

      proc.on('close', code => {
        if (code === 0) {
          const fullTranscript = parts.filter(Boolean).join('\n\n---\n\n');
          fs.writeFileSync(path.join(transcriptsDir, `${bookId}_full.txt`), fullTranscript, 'utf8');
          resolve(fullTranscript);
        } else {
          const notInstalled = /No module named ['"]faster_whisper/i.test(stderrBuf)
            || /ModuleNotFoundError/i.test(stderrBuf);
          resolve({
            error: notInstalled
              ? 'faster-whisper is not installed.\n\nRun: pip install faster-whisper'
              : (stderrBuf.slice(-400) || `Process exited with code ${code}`),
          });
        }
      });

      proc.on('error', err => resolve({ error: err.message }));
    });
  });

  // ── Chapter splitting ────────────────────────────────────────────────────

  async function splitBookIntoChapterFolder(book, splitPoints, onProgress = null) {
    const sourceFile = book.chapters[0].filepath;
    const outDir = book.cloudSource
      ? path.join(managedCatalogBookDir(book.id), 'chapters-' + crypto.randomUUID())
      : path.join(path.dirname(sourceFile), path.basename(sourceFile, path.extname(sourceFile)) + ' - Chapters-' + crypto.randomUUID().slice(0, 8));
    try { return await require('./src/main/chapter-analysis').splitAudio({ file: sourceFile, outDir, splitPoints, onProgress }); }
    catch (error) { return { error: error.message }; }
  }

  async function uploadCatalogChapterFolder({ folderPath, s3Prefix, event }) {
    const cfg = loadS3Config();
    if (!cfg?.accessKeyId) return { error: 'S3 not configured' };

    const audioExts = new Set(['.mp3', '.mp4', '.m4b', '.m4a', '.aac', '.ogg', '.wav', '.flac', '.opus']);
    let files;
    try {
      files = fs.readdirSync(folderPath)
        .filter(f => audioExts.has(path.extname(f).toLowerCase()))
        .sort(naturalSort);
    } catch (e) { return { error: 'Cannot read folder: ' + e.message }; }
    if (!files.length) return { error: 'No audio files found in this folder.' };

    const { Upload } = require('@aws-sdk/lib-storage');
    const s3 = createS3Client(cfg);

    for (let i = 0; i < files.length; i++) {
      const filename = files[i];
      event?.sender.send('split:progress', {
        type: 'uploading',
        current: i,
        total: files.length,
        message: `Uploading ${filename}…`,
      });
      try {
        const uploader = new Upload({
          client: s3,
          params: { Bucket: cfg.bucket, Key: `${s3Prefix}${filename}`, Body: fs.createReadStream(path.join(folderPath, filename)) },
        });
        uploader.on('httpUploadProgress', ({ loaded, total }) => {
          const progress = total ? (i + (loaded / total)) : i;
          event?.sender.send('split:progress', {
            type: 'uploading',
            current: progress,
            total: files.length,
            message: `Uploading ${filename}…`,
          });
        });
        await uploader.done();
      } catch (e) {
        return { error: `Failed to upload ${filename}: ${e.message}` };
      }
    }

    return {
      files,
      chapters: files.map((filename, index) => ({ filename, title: chapterTitle(filename), duration: 0 })),
    };
  }

  async function verifyCatalogObjectsExist(s3Prefix, filenames = []) {
    const cfg = loadS3Config();
    if (!cfg?.accessKeyId) return { error: 'S3 not configured' };
    const { HeadObjectCommand } = require('@aws-sdk/client-s3');
    const s3 = createS3Client(cfg);
    for (const filename of filenames) {
      try {
        await s3.send(new HeadObjectCommand({ Bucket: cfg.bucket, Key: `${s3Prefix}${filename}` }));
      } catch (error) {
        return { error: `Uploaded file verification failed for ${filename}: ${error.message}` };
      }
    }
    return { success: true };
  }

  async function updateCatalogStructureRow(bookId, structure) {
    const { error } = await supabase.from('catalog').update({
      s3_prefix: structure.s3Prefix,
      chapter_count: structure.chapterCount,
      chapters: structure.chapters,
      updated_at: structure.updatedAt,
      structure_hash: structure.structureHash,
    }).eq('id', bookId);
    if (!error) return { success: true };
    if (isUnknownColumnError(error)) {
      return { error: 'Catalog schema is missing updated_at or structure_hash. Run the catalog structure migration first.' };
    }
    return { error: error.message };
  }

  ipcMain.handle('book:detectSilences', (event, { bookId, silenceDuration, noiseFloor }) => analyzeAudioChapters(bookId, { silenceDuration, noiseFloor }, event));

  ipcMain.handle('book:splitAtPoints', async (event, { bookId, splitPoints }) => {
    const resolved = await resolveAudioBook(bookId, { requireSingleFile: true });
    if (resolved.error) return { error: resolved.error };
    const book = resolved.book;
    const splitOwner = currentUser?.id, splitRevision = book.cloudSource?.revision;
    const splitResult = await splitBookIntoChapterFolder(book, splitPoints, data => event.sender.send('split:progress', data));
    if (splitResult.error) return splitResult;
    if (book.cloudSource && (currentUser?.id !== splitOwner || !db.books[bookId] || db.books[bookId].cloudSource?.revision !== splitRevision)) {
      if (isPathInside(managedLibraryRootDir(), splitResult.outDir)) fs.rmSync(splitResult.outDir, { recursive: true, force: true });
      return { error: 'The title changed or was deleted during splitting. Please reopen it.' };
    }

    event.sender.send('split:progress', { type: 'importing', message: 'Updating library...' });
    const { outDir, chapters } = splitResult;

    const storedBook = db.books[bookId] || {};
    const nextBook = {
      ...storedBook,
      id: bookId,
      title: storedBook.title || book.title,
      author: storedBook.author || book.author || '',
      folderPath: outDir,
      chapterCount: chapters.length,
      chapters,
      addedAt: storedBook.addedAt || new Date().toISOString(),
      sourceCatalogId: storedBook.sourceCatalogId || resolved.catalog?.id || book.sourceCatalogId || null,
      managedFolder: storedBook.managedFolder || false,
    };
    if (storedBook.coverPath) nextBook.coverPath = storedBook.coverPath;
    if (storedBook.bgPath) nextBook.bgPath = storedBook.bgPath;
    if (storedBook.epubPath) nextBook.epubPath = storedBook.epubPath;

    nextBook.desktopContentResetAt = new Date().toISOString();
    nextBook.cloudSyncPending = Boolean(currentUser);
    if (nextBook.cloudSource) {
      nextBook.cloudSource = { ...nextBook.cloudSource, localContentDirty: true };
      nextBook.isCloudOnly = false;
      nextBook.managedFolder = true;
    }
    db.books[bookId] = nextBook;
    delete db.playback[bookId];
    saveDb();

    const sync = await finishDesktopMutation(bookId, progress => {
      if (!event.sender.isDestroyed?.()) event.sender.send('split:progress', { ...progress,
        type: progress.phase === 'committing' ? 'publishing' : progress.phase === 'preparing' ? 'preparing' : 'uploading' });
    });
    const latest = db.books[bookId];
    if (!latest) return { error: 'This title was removed during sync.' };
    return { ...latest, playback: null, chaptersCreated: chapters.length, sync };
  });

  ipcMain.handle('catalog:splitReplaceChapters', async (event, { bookId, splitPoints }) => {
    if (!supabase || !currentUser) return { error: 'Not authenticated' };
    try {
      const catBook = await ensureCatalogOwnership(bookId);
      const resolved = await resolveAudioBook(bookId, { requireSingleFile: true });
      if (resolved.error) return { error: resolved.error };

      const splitResult = await splitBookIntoChapterFolder(resolved.book, splitPoints, data => event.sender.send('split:progress', data));
      if (splitResult.error) return splitResult;

      const replacementPrefix = `catalog/${bookId}/replace-${Date.now()}/`;
      event.sender.send('split:progress', { type: 'publishing', message: 'Preparing replacement catalog structure...' });

      const uploadResult = await uploadCatalogChapterFolder({
        folderPath: splitResult.outDir,
        s3Prefix: replacementPrefix,
        event,
      });
      if (uploadResult.error) return uploadResult;

      event.sender.send('split:progress', { type: 'publishing', message: 'Verifying uploaded chapter files...' });
      const verifyResult = await verifyCatalogObjectsExist(replacementPrefix, uploadResult.files);
      if (verifyResult.error) return verifyResult;

      const structure = catalogStructurePayload({
        s3Prefix: replacementPrefix,
        chapterCount: uploadResult.files.length,
        chapters: uploadResult.chapters,
      });

      event.sender.send('split:progress', { type: 'publishing', message: 'Updating catalog metadata...' });
      const updateResult = await updateCatalogStructureRow(bookId, structure);
      if (updateResult.error) return updateResult;

      let totalSize = 0;
      for (const chapter of splitResult.chapters) {
        try { totalSize += fs.statSync(chapter.filepath).size; } catch {}
      }
      const storedBook = db.books[bookId] || {};
      const existingDownload = getDeviceDownload(bookId) || {};
      const preservedCoverPath = storedBook.coverPath || existingDownload.cover_path || null;
      const preservedCoverUrl = storedBook.coverUrl || catalogCoverUrl(bookId);
      setDeviceDownload(bookId, {
        ...existingDownload,
        book_id: String(bookId),
        local_path: splitResult.outDir,
        downloaded_at: new Date().toISOString(),
        file_count: splitResult.chapters.length,
        total_size: totalSize,
        cover_path: preservedCoverPath,
        s3_prefix: structure.s3Prefix,
        structure_hash: structure.structureHash,
        chapter_count: structure.chapterCount,
        chapter_filenames: structure.filenames,
      });

      const localBook = {
        ...storedBook,
        id: String(bookId),
        title: catBook.title,
        author: catBook.author || storedBook.author || '',
        series: catBook.series || storedBook.series || null,
        seriesOrder: catBook.series_order || storedBook.seriesOrder || null,
        genres: Array.isArray(catBook.genres) ? catBook.genres : (storedBook.genres || []),
        folderPath: splitResult.outDir,
        chapterCount: splitResult.chapters.length,
        chapters: splitResult.chapters,
        addedAt: storedBook.addedAt || new Date().toISOString(),
        catalogId: String(bookId),
        sourceCatalogId: String(bookId),
        s3Prefix: structure.s3Prefix,
        structureHash: structure.structureHash,
        catalogUpdatedAt: structure.updatedAt,
        uploadedBy: catBook.uploaded_by || currentUser.id,
        coverPath: preservedCoverPath,
        coverUrl: preservedCoverUrl,
        isCatalog: false,
        isCloudOnly: false,
      };
      if (storedBook.bgPath) localBook.bgPath = storedBook.bgPath;
      if (storedBook.epubPath) localBook.epubPath = storedBook.epubPath;
      if (storedBook.epubKey) localBook.epubKey = storedBook.epubKey;
      if (storedBook.hasEpub != null) localBook.hasEpub = storedBook.hasEpub;
      localBook.desktopContentResetAt = new Date().toISOString();
      db.books[bookId] = localBook;
      delete db.playback[bookId];
      saveDb();

      return {
        success: true,
        chaptersCreated: splitResult.chapters.length,
        localBook: { ...localBook, playback: db.playback[bookId] || null },
        structureHash: structure.structureHash,
        updatedAt: structure.updatedAt,
      };
    } catch (error) {
      return { error: error.message };
    }
  });

  ipcMain.handle('transcript:get', (_e, bookId) => {
    const book = db.books[bookId] || { id: bookId, chapters: [] };
    return readTranscriptCache(book).transcript;
  });

  ipcMain.handle('transcript:exists', (_e, bookId) => {
    const legacy = legacyTranscriptPaths(bookId).transcript;
    if (fs.existsSync(legacy)) return { exists: true, source: 'legacy' };
    const book = db.books[bookId] || { id: bookId, chapters: [] };
    const cache = readTranscriptCache(book);
    return { exists: !!cache.transcript, source: cache.transcript ? 'cache' : null };
  });

  ipcMain.handle('transcript:getWords', (_e, bookId) => {
    const book = db.books[bookId] || { id: bookId, chapters: [] };
    return readTranscriptCache(book).words;
  });

  // AI chapter detection — sliding-window scan via detect_chapters.py
  // Transcribes a short clip every stepSeconds and checks for "chapter" in the text.
  ipcMain.handle('book:detectChaptersAI', async (event, { bookId, stepSeconds = 480 }) => {
    const resolved = await resolveAudioBook(bookId, { requireSingleFile: true });
    if (resolved.error) return { error: 'book_not_found', message: resolved.error };
    const book = resolved.book;

    let ffmpegPath;
    try { ffmpegPath = require('@ffmpeg-installer/ffmpeg').path; }
    catch (e) { return { error: 'no_ffmpeg', message: 'ffmpeg not available' }; }

    const scriptPath = path.join(__dirname, 'scripts', 'detect_chapters.py');
    if (!fs.existsSync(scriptPath)) {
      return { error: 'no_script', message: 'detect_chapters.py not found alongside main.js' };
    }

    const python = await findPython();
    if (!python) {
      return { error: 'no_python', message: 'Python 3 is not installed or not in PATH.' };
    }

    const audioPath = book.chapters[0].filepath;

    return new Promise((resolve) => {
      const { spawn } = require('child_process');
      const proc = spawn(python.exe, [
        ...python.args,
        scriptPath,
        '--mode',          'chapters',
        '--audio',         audioPath,
        '--step-seconds',  String(stepSeconds),
        '--clip-duration', '20',
        '--ffmpeg',        ffmpegPath,
      ], { stdio: ['ignore', 'pipe', 'pipe'], env: cudaEnv() });

      let stdoutBuf = '';
      let stderrBuf = '';
      let finalResult = null;

      proc.stdout.on('data', chunk => {
        stdoutBuf += chunk.toString();
        const lines = stdoutBuf.split('\n');
        stdoutBuf = lines.pop();
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const msg = JSON.parse(trimmed);
            if (msg.type === 'result' || msg.type === 'error') {
              finalResult = msg;
            } else {
              event.sender.send('ai:progress', msg);
            }
          } catch { /* malformed line — ignore */ }
        }
      });

      proc.stderr.on('data', chunk => { stderrBuf += chunk.toString(); });

      proc.on('close', code => {
        if (stdoutBuf.trim()) {
          try {
            const msg = JSON.parse(stdoutBuf.trim());
            if (msg.type === 'result' || msg.type === 'error') finalResult = msg;
          } catch { /* ignore */ }
        }

        if (finalResult) {
          if (finalResult.type === 'result') {
            resolve({ confirmed: finalResult.confirmed, totalDuration: finalResult.duration || 0 });
          } else {
            resolve({ error: finalResult.code || 'script_error', message: finalResult.message });
          }
          return;
        }

        const notInstalled = /No module named ['"]faster_whisper/i.test(stderrBuf)
          || /ModuleNotFoundError/i.test(stderrBuf);
        resolve({
          error: notInstalled ? 'not_installed' : 'process_failed',
          message: notInstalled
            ? 'faster-whisper is not installed. Run: pip install faster-whisper'
            : (stderrBuf.slice(-400) || `Process exited with code ${code}`),
        });
      });

      proc.on('error', err => resolve({ error: 'spawn_failed', message: err.message }));
    });
  });

  // Known chapter count — detect ALL silences, rank by duration, keep top N-1.
  ipcMain.handle('book:detectByCount', (event, { bookId, chapterCount }) => analyzeAudioChapters(bookId, { chapterCount }, event));

  // Book rating (0.5–5.0, null to clear)
  ipcMain.handle('book:setRating', (_e, { bookId, rating }) => {
    if (db.books[bookId]) {
      if (rating == null) delete db.books[bookId].rating;
      else db.books[bookId].rating = rating;
      saveDb();
    }
    return true;
  });

  ipcMain.handle('book:setFavorite', (_e, { bookId, favorite }) => {
    if (db.books[bookId]) {
      if (favorite) db.books[bookId].favorite = true;
      else delete db.books[bookId].favorite;
      saveDb();
    }
    if (currentUser) {
      pushOrQueueSyncOperation({
        type: 'favorite',
        bookId,
        favorite: Boolean(favorite),
        updatedAt: new Date().toISOString(),
      }).catch(error => dbg('sanctum-sync: favorite failed -', error.message));
    }
    return true;
  });

  // Update chapter duration (for accurate progress)
  ipcMain.handle('chapters:updateDuration', (_e, { bookId, chapterId, duration }) => {
    const book = db.books[bookId];
    if (book?.chapters?.[chapterId] !== undefined) {
      book.chapters[chapterId].duration = duration;
      saveDb();
    }
    return true;
  });

  // ── Auth ─────────────────────────────────────────────────────────────────────

  ipcMain.handle('auth:getSession', async () => {
    if (currentUser) return { user: publicUser(currentUser) };
    if (!app.isPackaged && process.env.SANCTUM_TEST_USER_DATA && process.env.SANCTUM_TEST_AUTH_REQUIRED !== '1') {
      return { testBypass: true };
    }
    return null;
  });

  ipcMain.handle('auth:login', async (_e, { email, password }) => {
    if (!supabase) return { error: 'Sync unavailable' };
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) return { error: error.message };
      // Explicitly set session so all subsequent requests carry the JWT
      await supabase.auth.setSession({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      });
      currentUser = await hydrateAuthUser(data.user);
      saveSession(data.session);
      sanctumSync?.registerDevice({
        name: require('os').hostname(),
        appVersion: app.getVersion(),
      }).catch(deviceError => dbg('sanctum-sync: device registration failed -', deviceError.message));
      setSyncStatus('idle', 'Refresh library to load cloud changes.');
      fetchAndCacheS3Config().catch(() => {});
      return { user: publicUser(currentUser) };
    } catch (e) { return { error: e.message }; }
  });

  ipcMain.handle('auth:signup', async (_e, { email, username, password }) => {
    if (!supabase) return { error: 'Sync unavailable' };
    try {
      const trimmedEmail = String(email || '').trim();
      if (!trimmedEmail) return { error: 'Email is required.' };
      const validated = validateUsername(username);
      if (validated.error) return { error: validated.error };

      const availability = await supabase.rpc('sanctum_username_available', {
        p_username: validated.value,
      });
      if (availability.error) return { error: availability.error.message };
      if (!availability.data) return { error: 'That username is already taken.' };

      const { data, error } = await supabase.auth.signUp({
        email: trimmedEmail,
        password,
        options: { data: { username: validated.value } },
      });
      if (error) return { error: error.message };
      if (data.session) {
        // Explicitly set session so all subsequent requests carry the JWT
        await supabase.auth.setSession({
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
        });
        currentUser = await hydrateAuthUser(data.user, validated.value);
        saveSession(data.session);
        sanctumSync?.registerDevice({
          name: require('os').hostname(),
          appVersion: app.getVersion(),
        }).catch(deviceError => dbg('sanctum-sync: device registration failed -', deviceError.message));
        setSyncStatus('idle', 'Refresh library to load cloud changes.');
        fetchAndCacheS3Config().catch(() => {});
        return { user: publicUser(currentUser) };
      }
      return { needsConfirmation: true };
    } catch (e) { return { error: e.message }; }
  });

  ipcMain.handle('auth:logout', async () => {
    try { if (supabase) await supabase.auth.signOut(); } catch {}
    sanctumSync?.stopProgressWatch?.();
    currentUser = null;
    clearSession();
    offlineQueue = [];
    saveQueue();
    setSyncStatus('idle');
    return true;
  });

  // ── Sync ─────────────────────────────────────────────────────────────────────

  ipcMain.handle('sync:push', async (_e, op) => {
    if (!currentUser) return { skipped: true };
    if (op.type === 'progress' || op.type === 'media_progress') {
      op = { ...op, updatedAt: op.updatedAt || new Date().toISOString() };
    }
    return pushOrQueueSyncOperation(op);
  });

  ipcMain.handle('sync:pull', async () => {
    if (!supabase || !currentUser) return { error: 'Not logged in' };
    setSyncStatus('syncing');
    try {
      for (const operation of offlineQueue) operation.nextAttemptAt = null;
      await flushQueue();
      scheduleDesktopMirror();
      clearTimeout(desktopMirrorTimer);
      await desktopMirror?.flush();
      const uid = currentUser.id;
      const auth = await supabase.auth.getSession();
      if (auth.error || auth.data?.session?.user.id !== uid) throw Error('Sign in again on this desktop to reconnect your shared library.');
      const [pRes, bRes, sRes, lRes] = await Promise.all([
        supabase.from('progress').select('*').eq('user_id', uid),
        supabase.from('bookmarks').select('*').eq('user_id', uid),
        supabase.from('book_settings').select('*').eq('user_id', uid),
        supabase.from('user_library').select('book_id').eq('user_id', uid),
      ]);
      for (const result of [pRes, bRes, sRes, lRes]) {
        if (result.error && !isSchemaUnavailable(result.error)) throw result.error;
        if (result.error) result.data = [];
      }
      const crossDevicePull = sanctumSync
        ? await sanctumSync.pull()
        : { skipped: true, reason: 'sync-not-initialized' };
      if (!crossDevicePull.ok) throw Error('Shared library sync is unavailable. Reconnect the account and check the backend schema.');
      if (currentUser?.id !== uid) throw Error('Account changed during sync.');

      const progressPushes = [];
      const remoteProgressBookIds = new Set((pRes.data || []).map(r => String(r.book_id)));
      const libraryBookIds = new Set((lRes.data || []).map(r => String(r.book_id)).filter(Boolean));
      for (const r of pRes.data || []) {
        const bookId = String(r.book_id);
        if (db.books[bookId]?.cloudSource?.localContentDirty) continue;
        const localProgress = normalizeProgressRecord(db.playback[bookId], bookId);
        const remoteProgress = normalizeProgressRecord(r, bookId);
        const resolvedProgress = chooseNewestProgress(localProgress, remoteProgress);

        if (resolvedProgress) {
          db.playback[bookId] = {
            chapterIndex: resolvedProgress.chapterIndex,
            position: resolvedProgress.position,
            speed: resolvedProgress.speed,
            updatedAt: resolvedProgress.updatedAt,
          };
        }

        if (
          localProgress
          && resolvedProgress
          && resolvedProgress.updatedAt === localProgress.updatedAt
          && progressTimestamp(localProgress.updatedAt) > progressTimestamp(remoteProgress?.updatedAt)
        ) {
    progressPushes.push({
            type: 'progress',
            bookId,
            bookTitle: db.books[bookId]?.title || r.book_title || '',
            chapterIndex: localProgress.chapterIndex,
            position: localProgress.position,
            speed: localProgress.speed,
            updatedAt: localProgress.updatedAt,
          });
        }
      }

      if (crossDevicePull?.ok) {
        const restoredLibrary = await restoreDesktopLibrary(crossDevicePull, uid);
        const mediaKinds = new Map((crossDevicePull.library || []).map(entry => [
          String(entry.media_id),
          entry.media?.kind || null,
        ]));
        for (const remoteProgress of crossDevicePull.progress || []) {
          const mediaId = String(remoteProgress.bookId || '');
          if (!mediaId) continue;
          if (db.books[mediaId]?.cloudSource?.localContentDirty) continue;
          const kind = mediaKinds.get(mediaId);
          if (kind === 'book') {
            const file = path.join(app.getPath('userData'), 'epub-reading-pos.json');
            const all = safeReadJson(file, {});
            const userPositions = all[uid] || {};
            const localPosition = userPositions[mediaId] || {};
            if (progressTimestamp(remoteProgress.updatedAt) >= progressTimestamp(localPosition.updatedAt)) {
              userPositions[mediaId] = {
                cfi: remoteProgress.cfi,
                percentage: remoteProgress.fraction ?? localPosition.percentage ?? 0,
                mode: remoteProgress.metadata?.readerMode || localPosition.mode || 'sanctum-rendition',
                updatedAt: remoteProgress.updatedAt,
              };
              all[uid] = userPositions;
              safeWriteJsonAtomic(file, all);
            }
            continue;
          }

          if (kind === 'manhwa') {
            const file = manhwaReaderStatePath();
            const all = safeReadJson(file, {});
            const userStates = all[uid] || {};
            const state = userStates[mediaId] || { chapters: {} };
            const chapterId = remoteProgress.unitId;
            const currentUpdatedAt = chapterId ? state.chapters?.[chapterId]?.updatedAt : null;
            if (chapterId && progressTimestamp(remoteProgress.updatedAt) >= progressTimestamp(currentUpdatedAt)) {
              state.mode = remoteProgress.metadata?.mode || state.mode || 'webtoon';
              state.currentChapterId = chapterId;
              state.chapters = state.chapters || {};
              state.chapters[chapterId] = {
                page: Math.max(0, Number(remoteProgress.metadata?.page) || 0),
                scrollFraction: remoteProgress.fraction || 0,
                completed: remoteProgress.metadata?.chapterCompleted ?? remoteProgress.completed,
                updatedAt: remoteProgress.updatedAt,
              };
              userStates[mediaId] = state;
              all[uid] = userStates;
              safeWriteJsonAtomic(file, all);
            }
            continue;
          }

          if (kind !== 'audiobook') continue;
          const localProgress = normalizeProgressRecord(db.playback[mediaId], mediaId);
          // This is the normalized chapter timeline. An older client may have
          // cached the same save as a part-relative legacy value at this time.
          const resolvedProgress = chooseNewestProgress(localProgress, remoteProgress, { preferRemoteOnEqual: true });
          if (resolvedProgress) {
            db.playback[mediaId] = {
              chapterIndex: resolvedProgress.chapterIndex,
              position: resolvedProgress.position,
              speed: resolvedProgress.speed,
              updatedAt: resolvedProgress.updatedAt,
            };
          }
        }

        for (const row of crossDevicePull.artwork || []) {
          if (!ARTWORK_SLOTS.has(row.slot)) continue;
          const local = mediaArtwork(row.media_id)[row.slot];
          if (local && progressTimestamp(local.updatedAt) >= progressTimestamp(row.client_updated_at)) continue;
          let localPath = null;
          if (row.object_path) {
            try { localPath = await desktopCloudMedia().asset({ bucketId: row.bucket_id || 'sanctum-media', objectPath: row.object_path, updatedAt: row.client_updated_at }, uid); }
            catch (error) { dbg('Artwork restore pending:', error.message); continue; }
          }
          if (currentUser?.id !== uid) throw Error('Account changed during artwork pull.');
          db.artwork ||= {}; db.artwork[uid] ||= {}; db.artwork[uid][row.media_id] ||= {};
          db.artwork[uid][row.media_id][row.slot] = {
            localPath,
            path: row.object_path,
            storageProvider: row.storage_provider || (isS3BucketId(row.bucket_id) ? 's3' : 'supabase'),
            bucketId: row.bucket_id || 'sanctum-media',
            updatedAt: row.client_updated_at,
          };
        }
        for (const preference of crossDevicePull.preferences || []) {
          const destinations = {
            'epub-reader': path.join(app.getPath('userData'), 'epub-reader-settings.json'),
            'manhwa-reader': manhwaReaderSettingsPath(),
          };
          const file = destinations[preference.namespace];
          if (!file) continue;
          const all = safeReadJson(file, {});
          all[uid] = preference.value || {};
          safeWriteJsonAtomic(file, all);
        }
        desktopMirror?.adoptRemote(restoredLibrary.adopted, restoredLibrary.removed);
      }

      const queuedProgressBookIds = new Set([...remoteProgressBookIds, ...(crossDevicePull.progress || []).map(row => row.bookId)]);
      for (const [localBookId, localRecord] of Object.entries(db.playback || {})) {
        const target = resolveCatalogLibraryProgressTarget(localBookId, libraryBookIds);
        if (!target || queuedProgressBookIds.has(target.bookId)) continue;

        const localProgress = normalizeProgressRecord(localRecord, target.bookId);
        if (!isValidProgressRecord(localProgress)) continue;

        progressPushes.push({
          type: 'progress',
          bookId: target.bookId,
          bookTitle: target.book?.title || db.books[target.bookId]?.title || '',
          chapterIndex: localProgress.chapterIndex,
          position: localProgress.position,
          speed: localProgress.speed,
          updatedAt: localProgress.updatedAt,
        });
        queuedProgressBookIds.add(target.bookId);
      }

      // Merge bookmarks: add remote entries missing locally
      for (const r of bRes.data || []) {
        if (!db.books[r.book_id]) continue;
        if (!db.bookmarks[r.book_id]) db.bookmarks[r.book_id] = [];
        if (!db.bookmarks[r.book_id].some(b => b.id === r.id)) {
          db.bookmarks[r.book_id].push({
            id: r.id, bookId: r.book_id, chapterIndex: r.chapter_index,
            position: r.position, name: r.name, createdAt: r.created_at,
          });
        }
      }
      for (const r of crossDevicePull?.bookmarks || []) {
        if (!db.books[r.media_id]) continue;
        if (!db.bookmarks[r.media_id]) db.bookmarks[r.media_id] = [];
        if (!db.bookmarks[r.media_id].some(bookmark => bookmark.id === r.id)) {
          db.bookmarks[r.media_id].push({
            id: r.id,
            bookId: r.media_id,
            chapterIndex: r.unit_index,
            position: Number(r.position_ms || 0) / 1000,
            name: r.label,
            createdAt: r.created_at,
          });
        }
      }
      // Merge ratings
      for (const r of sRes.data || []) {
        if (!db.books[r.book_id]) continue;
        if (r.rating != null) db.books[r.book_id].rating = r.rating;
        else delete db.books[r.book_id].rating;
      }
      for (const entry of crossDevicePull?.library || []) {
        const book = db.books[entry.media_id] || db.manhwa?.[entry.media_id];
        if (!book) continue;
        if (entry.rating != null) book.rating = entry.rating;
        if (entry.favorite) book.favorite = true;
        else if (book.cloudSource) book.favorite = false;
        else delete book.favorite;
      }

      saveDb();
      for (const op of progressPushes) {
        const res = await doSync(op);
        if (!res.ok && !res.permanent) {
          offlineQueue = offlineQueue.filter(q => !(q.type === 'progress' && q.bookId === op.bookId));
          offlineQueue.push(op);
        }
      }
      saveQueue();
      setSyncStatus('synced');
      return { success: true };
    } catch (e) {
      setSyncStatus('offline');
      return { error: e.message };
    }
  });

  let playbackPull = null;
  ipcMain.handle('sync:pullProgress', () => {
    if (!supabase || !currentUser || !sanctumSync) return { skipped: true };
    const owner = currentUser.id;
    if (playbackPull?.owner === owner) return playbackPull.promise;
    const promise = (async () => {
      const result = await sanctumSync.pullProgress();
      if (currentUser?.id !== owner) throw Error('Account changed during sync.');
      if (!result.ok) return result;
      let changed = false;
      const progress = [];
      for (const remote of result.progress) {
        changed = receiveAudioProgress(remote) || changed;
        if (db.books[remote.bookId] && inferMediaKind(db.books[remote.bookId]) === 'audiobook' && db.playback[remote.bookId]) {
          progress.push({ bookId: remote.bookId, ...db.playback[remote.bookId], fromThisDevice: db.playback[remote.bookId].deviceId === deviceId });
        }
      }
      if (changed) saveDb({ sync: false });
      return { success: true, progress, status: offlineQueue.length ? syncStatus : 'synced' };
    })().catch(error => ({ error: error.message })).finally(() => {
      if (playbackPull?.promise === promise) playbackPull = null;
    });
    playbackPull = { owner, promise };
    return promise;
  });

  ipcMain.handle('sync:getStatus', () => ({ status: syncStatus, detail: '' }));
  ipcMain.handle('sync:getCapabilities', async () => ({
    signedIn: Boolean(currentUser),
    crossDeviceSchema: currentUser && sanctumSync
      ? await sanctumSync.probe({ force: true }).catch(() => false)
      : false,
    schemaVersion: SCHEMA_VERSION,
    queuedOperations: offlineQueue.length,
  }));

  // ── S3 ────────────────────────────────────────────────────────────────────────

  ipcMain.handle('s3:getConfig', () => {
    const cfg = loadS3Config();
    // Never send secret back to renderer — just signal if it's set
    return { region: cfg.region, bucket: cfg.bucket, accessKeyId: cfg.accessKeyId, hasSecret: !!cfg.secretAccessKey };
  });

  ipcMain.handle('s3:saveConfig', async (_e, cfg) => {
    // cfg may omit secretAccessKey if user didn't re-enter it
    const existing = loadS3Config();
    const merged = { ...existing, ...cfg };
    if (!cfg.secretAccessKey) merged.secretAccessKey = existing.secretAccessKey;
    saveS3Config(merged);
    pushS3ConfigToSupabase(merged).catch(() => {});
    return true;
  });

  ipcMain.handle('s3:testConfig', async () => {
    const cfg = loadS3Config();
    if (!cfg?.accessKeyId) return { error: 'No S3 config saved' };
    try {
      const { HeadBucketCommand } = require('@aws-sdk/client-s3');
      await createS3Client(cfg).send(new HeadBucketCommand({ Bucket: cfg.bucket }));
      return { success: true };
    } catch (e) { return { error: e.message }; }
  });

  // ── User approval ─────────────────────────────────────────────────────────────

  ipcMain.handle('auth:checkApproval:legacy', async () => {
    if (!supabase || !currentUser) return { error: 'Not logged in' };
    // Admin always approved — short-circuit before any DB call
    currentUser = await hydrateAuthUser(currentUser);
    return { approved: true, user: publicUser(currentUser) };
    try {
      const { data, error } = await supabase
        .from('user_profiles')
        .select('approved')
        .eq('id', currentUser.id)
        .single();
      if (error?.code === 'PGRST116') {
        // Profile does not exist — create with approved=false
        await supabase.from('user_profiles').insert({
          id: currentUser.id,
          email: currentUser.email,
          approved: false,
        });
        return { approved: false };
      }
      if (error) return { error: error.message };
      return { approved: !!data.approved };
    } catch (e) { return { error: e.message }; }
  });

  // ── Marketplace ───────────────────────────────────────────────────────────────

  async function loadNormalizedCommentsForBook(bookId) {
    const { data: commentRows, error: commentError } = await supabase
      .from('comments')
      .select('*')
      .eq('book_id', bookId)
      .order('chapter_index', { ascending: true })
      .order('audio_timestamp_seconds', { ascending: true })
      .order('created_at', { ascending: true });
    if (commentError) throw new Error(commentError.message);

    const commentIds = (commentRows || []).map(row => row.id).filter(Boolean);
    let replyRows = [];
    if (commentIds.length) {
      const replyResult = await supabase
        .from('comment_replies')
        .select('*')
        .in('comment_id', commentIds)
        .order('created_at', { ascending: true });
      if (replyResult.error) throw new Error(replyResult.error.message);
      replyRows = replyResult.data || [];
    }

    const profiles = await fetchProfilesByIds([
      ...(commentRows || []).map(row => row.user_id),
      ...replyRows.map(row => row.user_id),
    ]);

    const repliesByComment = new Map();
    for (const row of replyRows) {
      const reply = normalizeReplyRow(row, profiles);
      if (!repliesByComment.has(reply.commentId)) repliesByComment.set(reply.commentId, []);
      repliesByComment.get(reply.commentId).push(reply);
    }

    return (commentRows || []).map(row => normalizeCommentRow(row, profiles, repliesByComment));
  }

  function buildCommentInsertVariants(payload) {
    const base = {
      user_id: currentUser.id,
      username: currentUser.username || null,
      book_id: payload.bookId,
      chapter_index: payload.chapterIndex,
      audio_timestamp_seconds: payload.audioTimestampSeconds,
      created_at: new Date().toISOString(),
    };
    const locationVariants = payload.selectedText
      ? [
          {
            text: payload.selectedText,
            chapter: payload.epubChapterIndex ?? null,
            paragraph: payload.epubParagraphIndex ?? null,
          },
          null,
        ]
      : [null];

    const variants = [];
    for (const textColumn of COMMENT_TEXT_COLUMNS) {
      for (const location of locationVariants) {
        if (location) {
          for (const columns of COMMENT_SELECTION_COLUMNS) {
            variants.push({
              ...base,
              [textColumn]: payload.text,
              [columns.text]: location.text,
              [columns.chapter]: location.chapter,
              [columns.paragraph]: location.paragraph,
            });
          }
        } else {
          variants.push({
            ...base,
            [textColumn]: payload.text,
          });
        }
      }
    }
    return variants;
  }

  function buildReplyInsertVariants(commentId, text) {
    return REPLY_TEXT_COLUMNS.map(column => ({
      comment_id: commentId,
      user_id: currentUser.id,
      [column]: text,
      created_at: new Date().toISOString(),
    }));
  }

  // Resolve to the canonical catalog ID so all users who own the same book
  // share the same comment thread, regardless of their local copy's UUID.
  function resolveCommentBookId(bookId) {
    const book = db.books[String(bookId)];
    return book?.sourceCatalogId || book?.catalogId || bookId;
  }

  ipcMain.handle('comments:getBook', async (_e, { bookId }) => {
    if (!supabase || !currentUser) return { error: 'Not logged in' };
    try {
      currentUser = await hydrateAuthUser(currentUser);
      return { comments: await loadNormalizedCommentsForBook(resolveCommentBookId(bookId)) };
    } catch (e) {
      return { error: e.message };
    }
  });

  ipcMain.handle('comments:create', async (_e, payload) => {
    if (!supabase || !currentUser) return { error: 'Not logged in' };
    const text = String(payload?.text || '').trim();
    if (!text) return { error: 'Comment cannot be empty.' };
    try {
      currentUser = await hydrateAuthUser(currentUser);
      const inserted = await insertWithVariants('comments', buildCommentInsertVariants({
        bookId: resolveCommentBookId(payload.bookId),
        chapterIndex: payload.chapterIndex,
        audioTimestampSeconds: payload.audioTimestampSeconds,
        text,
        selectedText: payload.selectedText || null,
        epubChapterIndex: payload.epubChapterIndex,
        epubParagraphIndex: payload.epubParagraphIndex,
      }));
      const profiles = await fetchProfilesByIds([inserted.user_id]);
      const comment = normalizeCommentRow(inserted, profiles, new Map());
      return { comment };
    } catch (e) {
      return { error: e.message };
    }
  });

  ipcMain.handle('comments:delete', async (_e, { commentId }) => {
    if (!supabase || !currentUser) return { error: 'Not logged in' };
    try {
      const { data, error } = await supabase
        .from('comments')
        .select('id, user_id')
        .eq('id', commentId)
        .limit(1);
      if (error) return { error: error.message };
      const comment = data?.[0];
      if (!comment) return { error: 'Comment not found.' };

      const { error: deleteError } = await supabase.from('comments').delete().eq('id', commentId);
      if (deleteError) return { error: deleteError.message };
      return { success: true };
    } catch (e) {
      return { error: e.message };
    }
  });

  ipcMain.on('comment:reached', (_e, data) => {
    console.log('[comment:reached] supported =', Notification.isSupported(), '| data =', JSON.stringify(data));
    if (!Notification.isSupported()) return;
    const { username, text, chapterIndex, audioTimestampSeconds } = data || {};
    const n = new Notification({
      title: 'Sanctum',
      body: `${username || 'Unknown'}: ${text || ''}`,
      silent: true,
    });
    n.on('click', () => {
      mainWindow?.focus();
      mainWindow?.webContents.send('comment:seekTo', {
        chapterIndex:          chapterIndex ?? 0,
        audioTimestampSeconds: audioTimestampSeconds ?? 0,
      });
    });
    n.show();
  });

  // Cover art is always served publicly — no signing required.
  function catalogCoverUrl(bookId) {
    if (!bookId) return null;
    return `https://grimoire-library.s3.us-east-1.amazonaws.com/catalog/${bookId}/cover.jpg`;
  }

  async function catalogObjectUrl(s3Key, cfg, expiresIn = 7200) {
    if (!s3Key) throw new Error('S3 key is required');
    const bucket = cfg?.bucket || 'grimoire-library';
    dbg('catalogObjectUrl: key =', s3Key, '| bucket =', bucket, '| expiresIn =', expiresIn);
    return catalogSignedUrl(bucket, s3Key, expiresIn);
  }

  async function fetchCatalogBookById(bookId) {
    const { data: catBook, error } = await supabase
      .from('catalog')
      .select('*')
      .eq('id', bookId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!catBook) throw new Error('Catalog book not found');
    return catBook;
  }

  async function ensureCatalogOwnership(bookId) {
    const book = await fetchCatalogBookById(bookId);
    if (!currentUser?.id) throw new Error('Not authenticated');
    if (book.uploaded_by !== currentUser.id) {
      throw new Error('Only the uploader can modify this marketplace book.');
    }
    return book;
  }

  async function localizeCatalogBook(catBook, opts = {}) {
    const { onProgress, cancelRef } = opts;
    const cfg = loadS3Config();
    const structure = catalogStructureFromRow(catBook);
    dbg('localizeCatalogBook: id =', catBook?.id, '| s3_prefix =', catBook?.s3_prefix,
      '| cover_s3_key =', catBook?.cover_s3_key, '| chapters =', catBook?.chapters?.length,
      '| cfg.accessKeyId =', cfg?.accessKeyId, '| cfg.bucket =', cfg?.bucket);
    if (!catBook?.s3_prefix) throw new Error('Catalog book is missing its storage path');

    const sourceChapters = Array.isArray(catBook?.chapters) ? catBook.chapters : [];
    if (!sourceChapters.length) throw new Error('Catalog book has no chapters to download');

    const existing = db.books[catBook.id] || null;
    const targetDir = managedCatalogBookDir(catBook.id);
    ensureDir(managedLibraryRootDir());
    ensureDir(targetDir);

    const total = sourceChapters.length;
    const chapterWeight = total > 0 ? (95 / total) : 95;
    const localChapters = [];
    for (let i = 0; i < total; i++) {
      if (cancelRef?.cancelled) throw new Error('Download cancelled');
      const sourceChapter = sourceChapters[i] || {};
      const sourceFilename = String(sourceChapter.filename || '').trim();
      const filename = path.basename(sourceFilename || `Chapter ${i + 1}.mp3`);
      const filepath = path.join(targetDir, filename);
      const basePercent = i * chapterWeight;
      onProgress?.({ type: 'chapter', chapterIndex: i, chapterCount: total, filename, percent: Math.round(basePercent) });
      if (!fs.existsSync(filepath)) {
        if (!sourceFilename) throw new Error(`Catalog chapter ${i + 1} is missing a filename`);
        const s3Key = `${catBook.s3_prefix}${sourceFilename}`;
        dbg('localizeCatalogBook: downloading chapter', i + 1, '| s3Key =', s3Key);
        const url = await catalogObjectUrl(s3Key, cfg);
        const expectedBytes = await probeContentLength(url);
        await downloadToFile(url, filepath, {
          onProgress: ({ loaded, total: byteTotal }) => {
            const effectiveTotal = byteTotal || expectedBytes || 0;
            const withinChapter = effectiveTotal > 0 ? Math.min(1, loaded / effectiveTotal) : 0;
            const percent = Math.min(95, Math.round(basePercent + (withinChapter * chapterWeight)));
            onProgress?.({
              type: 'chapter',
              chapterIndex: i,
              chapterCount: total,
              filename,
              loaded,
              totalBytes: effectiveTotal,
              percent,
            });
          },
        });
      }
      onProgress?.({ type: 'chapter', chapterIndex: i, chapterCount: total, filename, percent: Math.min(95, Math.round(basePercent + chapterWeight)) });
      localChapters.push({
        id: i,
        filename,
        filepath,
        title: sourceChapter.title || chapterTitle(filename),
        duration: sourceChapter.duration || existing?.chapters?.[i]?.duration || 0,
      });
    }

    onProgress?.({ type: 'cover', chapterIndex: total, chapterCount: total, filename: 'cover image', percent: 97 });
    let coverPath = existing?.coverPath && fs.existsSync(existing.coverPath) ? existing.coverPath : null;
    const keepExistingCover = coverPath && !isPathInside(targetDir, coverPath);
    if (!keepExistingCover) {
      const managedCoverPath = path.join(targetDir, 'cover.jpg');
      if (!fs.existsSync(managedCoverPath)) {
        dbg('localizeCatalogBook: downloading cover | bookId =', catBook.id);
        const publicUrl = `https://grimoire-library.s3.us-east-1.amazonaws.com/catalog/${catBook.id}/cover.jpg`;
        try { await downloadToFile(publicUrl, managedCoverPath); }
        catch (e) { dbg('localizeCatalogBook: cover download failed -', e.message); console.warn('Catalog cover download skipped:', e.message); }
      }
      if (fs.existsSync(managedCoverPath)) coverPath = managedCoverPath;
    }

    const localizedBook = {
      ...existing,
      id: catBook.id,
      title: catBook.title,
      author: catBook.author || existing?.author || '',
      series: catBook.series || existing?.series || null,
      seriesOrder: catBook.series_order || existing?.seriesOrder || null,
      genres: Array.isArray(catBook.genres) ? catBook.genres : (existing?.genres || []),
      folderPath: targetDir,
      chapterCount: catBook.chapter_count || localChapters.length,
      addedAt: existing?.addedAt || new Date().toISOString(),
      coverPath,
      chapters: localChapters,
      managedFolder: true,
      catalogId: catBook.id,
      sourceCatalogId: catBook.id,
      s3Prefix: catBook.s3_prefix || existing?.s3Prefix || null,
      structureHash: structure.structureHash,
      catalogUpdatedAt: structure.updatedAt,
      uploadedBy: catBook.uploaded_by || existing?.uploadedBy || null,
      hasEpub: !!(existing?.epubPath || existing?.hasEpub || catBook.has_epub),
      epubKey: catBook.epub_key || existing?.epubKey || null,
      isCatalog: false,
      isCloudOnly: false,
    };

    db.books[catBook.id] = localizedBook;
    saveDb();
    return localizedBook;
  }

  // ── New per-device download system ────────────────────────────────────────
  // Downloads catalog book files to userData/Downloads/{bookId}/ and tracks
  // state in device-downloads.json (never synced to Supabase).

  async function downloadCatalogFiles(catBook, opts = {}) {
    const { onProgress, cancelRef } = opts;
    const cfg = loadS3Config();
    const structure = catalogStructureFromRow(catBook);
    const bookId = String(catBook.id);
    const targetDir = catalogDownloadDir(bookId);
    ensureDir(path.join(app.getPath('userData'), 'Downloads'));
    ensureDir(targetDir);

    const sourceChapters = Array.isArray(catBook.chapters) ? catBook.chapters : [];
    if (!sourceChapters.length) throw new Error('Catalog book has no chapters to download');

    const total = sourceChapters.length;
    const chapterWeight = total > 0 ? (90 / total) : 90;
    const localChapters = [];
    let totalSize = 0;

    for (let i = 0; i < total; i++) {
      if (cancelRef?.cancelled) throw new Error('Download cancelled');
      const sourceChapter = sourceChapters[i] || {};
      const sourceFilename = String(sourceChapter.filename || '').trim();
      const filename = path.basename(sourceFilename || `Chapter ${i + 1}.mp3`);
      const filepath = path.join(targetDir, filename);
      const basePercent = Math.round(i * chapterWeight);

      onProgress?.({ type: 'chapter', chapterIndex: i, chapterCount: total, filename, loaded: 0, totalBytes: 0, percent: basePercent });

      if (!fs.existsSync(filepath)) {
        if (!sourceFilename) throw new Error(`Catalog chapter ${i + 1} is missing a filename`);
        const s3Key = `${catBook.s3_prefix}${sourceFilename}`;
        dbg('downloadCatalogFiles: chapter', i + 1, '| s3Key =', s3Key);
        const url = await catalogObjectUrl(s3Key, cfg);
        const expectedBytes = await probeContentLength(url);
        await downloadToFile(url, filepath, {
          onProgress: ({ loaded, total: byteTotal }) => {
            const effectiveTotal = byteTotal || expectedBytes || 0;
            const within = effectiveTotal > 0 ? Math.min(1, loaded / effectiveTotal) : 0;
            const percent = Math.min(90, Math.round(basePercent + within * chapterWeight));
            onProgress?.({ type: 'chapter', chapterIndex: i, chapterCount: total, filename, loaded, totalBytes: effectiveTotal, percent });
          },
        });
      }

      try { totalSize += fs.statSync(filepath).size; } catch {}
      onProgress?.({ type: 'chapter', chapterIndex: i, chapterCount: total, filename, percent: Math.min(90, Math.round(basePercent + chapterWeight)) });
      localChapters.push({ id: i, filename, filepath, title: sourceChapter.title || chapterTitle(filename), duration: sourceChapter.duration || 0 });
    }

    // Cover — always cover.jpg, served publicly from S3
    onProgress?.({ type: 'cover', chapterIndex: total, chapterCount: total, filename: 'cover image', percent: 95 });
    let coverPath = null;
    {
      const covDest = path.join(targetDir, 'cover.jpg');
      if (!fs.existsSync(covDest)) {
        try {
          const publicUrl = `https://grimoire-library.s3.us-east-1.amazonaws.com/catalog/${bookId}/cover.jpg`;
          await downloadToFile(publicUrl, covDest);
        } catch (e) { dbg('downloadCatalogFiles: cover download failed -', e.message); }
      }
      if (fs.existsSync(covDest)) coverPath = covDest;
    }

    setDeviceDownload(bookId, {
      book_id: bookId,
      local_path: targetDir,
      downloaded_at: new Date().toISOString(),
      file_count: localChapters.length,
      total_size: totalSize,
      cover_path: coverPath,
      s3_prefix: structure.s3Prefix,
      structure_hash: structure.structureHash,
      chapter_count: structure.chapterCount,
      chapter_filenames: structure.filenames,
    });

    dbg('downloadCatalogFiles: done | bookId =', bookId, '| files =', localChapters.length, '| totalSize =', totalSize);
    return { localPath: targetDir, fileCount: localChapters.length, totalSize, coverPath, chapters: localChapters };
  }

  ipcMain.handle('catalog:getAll', async () => {
    if (!supabase) return { error: 'Supabase unavailable' };
    dbg('catalog:getAll | packaged =', app.isPackaged, '| currentUser =', currentUser?.id || 'none');
    try {
      const { data: books, error } = await supabase
        .from('catalog').select('*')
        .order('series',       { ascending: true, nullsFirst: false })
        .order('series_order', { ascending: true, nullsFirst: true })
        .order('title',        { ascending: true });
      if (error) { dbg('catalog:getAll: supabase error =', error.message); return { error: error.message }; }
      dbg('catalog:getAll: fetched', books?.length ?? 0, 'books');
      const result = await Promise.all(books.map(async b => {
        dbg('catalog:getAll: book id =', b.id, '| s3_prefix =', b.s3_prefix);
        // Cover is always public — download to local cache for offline use.
        const coverPath = await resolveCoverPath(b.id);
        const dlRecord = getDeviceDownload(b.id);
        const downloadedLocally = !!(dlRecord?.local_path && fs.existsSync(dlRecord.local_path) && catalogDownloadRecordIsCurrent(dlRecord, b));
        const structure = catalogStructureFromRow(b);
        return {
          ...b,
          updated_at: b.updated_at || structure.updatedAt,
          structure_hash: b.structure_hash || structure.structureHash,
          genres: Array.isArray(b.genres) ? b.genres : [],
          coverPath,
          coverUrl: null,
          downloadedLocally,
        };
      }));
      return { books: result };
    } catch (e) { dbg('catalog:getAll: exception -', e.message); return { error: e.message }; }
  });

  ipcMain.handle('catalog:getUserLibrary', async () => {
    if (!supabase || !currentUser) return { error: 'Not logged in' };
    try {
      const { data: entries, error } = await supabase
        .from('user_library').select('book_id, added_at')
        .eq('user_id', currentUser.id);
      if (error) return { error: error.message };
      if (!entries.length) return { books: [] };

      const bookIds = entries.map(r => r.book_id);
      const { data: catBooks, error: bErr } = await supabase
        .from('catalog').select('*').in('id', bookIds);
      if (bErr) return { error: bErr.message };

      const result = await Promise.all(entries.map(async entry => {
        const cat = catBooks.find(b => b.id === entry.book_id);
        if (!cat) return null;
        const structure = catalogStructureFromRow(cat);

        // Check device-local download state
        const dlRecord = getDeviceDownload(entry.book_id);
        const downloadedLocally = !!(dlRecord?.local_path && fs.existsSync(dlRecord.local_path) && catalogDownloadRecordIsCurrent(dlRecord, cat));
        const localPath = downloadedLocally ? dlRecord.local_path : null;

        const chapters = (cat.chapters || []).map((ch, i) => {
          const base = {
            id: i, filename: ch.filename,
            title: ch.title || `Chapter ${i + 1}`,
            duration: ch.duration || 0,
          };
          if (downloadedLocally && localPath) {
            base.filepath = path.join(localPath, ch.filename);
          }
          return base;
        });

        // Cover: prefer local download copy, fall back to public S3 URL
        let coverUrl = null;
        let coverPath = null;
        if (downloadedLocally && dlRecord.cover_path && fs.existsSync(dlRecord.cover_path)) {
          coverPath = dlRecord.cover_path;
        } else {
          coverUrl = catalogCoverUrl(cat.id);
        }

        return {
          id:              cat.id,
          mediaType:       inferMediaKind(cat),
          artwork:         mediaArtwork(cat.id),
          title:           cat.title,
          author:          cat.author || '',
          series:          cat.series || null,
          seriesOrder:     cat.series_order || null,
          genres:          Array.isArray(cat.genres) ? cat.genres : [],
          s3Prefix:        cat.s3_prefix,
          chapters,
          chapterCount:    cat.chapter_count || chapters.length,
          coverUrl,        coverPath,
          isCloudOnly:     !downloadedLocally,
          isCatalog:       true,
          hasEpub:         cat.has_epub  || false,
          epubKey:         cat.epub_key  || null,
          uploadedBy:      cat.uploaded_by || null,
          addedAt:         entry.added_at,
          structureHash:   structure.structureHash,
          catalogUpdatedAt: structure.updatedAt,
          playback:        db.playback[cat.id] || null,
          downloadedLocally,
          localPath,
        };
      }));
      return { books: result.filter(Boolean) };
    } catch (e) { return { error: e.message }; }
  });

  ipcMain.handle('catalog:addToLibrary', async (event, { bookId }) => {
    dbg('catalog:addToLibrary: bookId =', bookId, '| currentUser =', currentUser?.id || 'none', '| packaged =', app.isPackaged);
    if (!supabase || !currentUser) return { error: 'Not logged in' };
    let insertedLibraryRow = false;
    const cancelRef = { cancelled: false };
    _downloadCancelRefs.set(bookId, cancelRef);
    try {
      const catBook = await fetchCatalogBookById(bookId);
      dbg('catalog:addToLibrary: catBook id =', catBook?.id, '| s3_prefix =', catBook?.s3_prefix, '| chapters =', catBook?.chapters?.length);

      const { data: existing } = await supabase
        .from('user_library').select('id')
        .eq('user_id', currentUser.id).eq('book_id', bookId).maybeSingle();

      if (!existing) {
        const { error } = await supabase.from('user_library').insert({
          user_id: currentUser.id, book_id: bookId,
        });
        if (error) return { error: error.message };
        insertedLibraryRow = true;
      }

      const result = await downloadCatalogFiles(catBook, {
        cancelRef,
        onProgress: (prog) => {
          try { event.sender.send('catalog:downloadProgress', { bookId, ...prog }); } catch {}
        },
      });

      event.sender.send('catalog:downloadProgress', { bookId, type: 'done', percent: 100 });
      return {
        success: true,
        alreadyAdded: !!existing,
        downloaded: true,
        localPath: result.localPath,
        chapters: result.chapters,
        coverPath: result.coverPath,
      };
    } catch (e) {
      if (cancelRef.cancelled) {
        if (insertedLibraryRow) {
          try { await supabase.from('user_library').delete().eq('user_id', currentUser.id).eq('book_id', bookId); } catch {}
        }
        // Clean up partial download
        const dir = catalogDownloadDir(bookId);
        if (fs.existsSync(dir)) try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
        clearDeviceDownload(bookId);
        return { cancelled: true };
      }
      if (insertedLibraryRow) {
        try { await supabase.from('user_library').delete().eq('user_id', currentUser.id).eq('book_id', bookId); } catch {}
      }
      return { error: e.message };
    } finally {
      _downloadCancelRefs.delete(bookId);
    }
  });

  ipcMain.handle('catalog:cancelDownload', (_e, { bookId }) => {
    const ref = _downloadCancelRefs.get(bookId);
    if (ref) ref.cancelled = true;
    return { ok: true };
  });

  // Download files for a book already in user_library
  ipcMain.handle('catalog:download', async (event, { bookId }) => {
    if (!supabase || !currentUser) return { error: 'Not logged in' };
    const cancelRef = { cancelled: false };
    _downloadCancelRefs.set(bookId, cancelRef);
    try {
      const catBook = await fetchCatalogBookById(bookId);
      const result = await downloadCatalogFiles(catBook, {
        cancelRef,
        onProgress: (prog) => {
          try { event.sender.send('catalog:downloadProgress', { bookId, ...prog }); } catch {}
        },
      });
      event.sender.send('catalog:downloadProgress', { bookId, type: 'done', percent: 100 });
      return { success: true, localPath: result.localPath, chapters: result.chapters, coverPath: result.coverPath };
    } catch (e) {
      if (cancelRef.cancelled) return { cancelled: true };
      return { error: e.message };
    } finally {
      _downloadCancelRefs.delete(bookId);
    }
  });

  // Delete local files for a downloaded catalog book (keeps Supabase user_library entry)
  ipcMain.handle('catalog:removeLocalFiles', (_e, { bookId }) => {
    try {
      const dir = catalogDownloadDir(bookId);
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
      clearDeviceDownload(bookId);
      return { success: true };
    } catch (e) {
      return { error: e.message };
    }
  });

  // Re-download: clear existing files then download fresh
  ipcMain.handle('catalog:redownload', async (event, { bookId }) => {
    // Clear existing local files first
    try {
      const dir = catalogDownloadDir(bookId);
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
    clearDeviceDownload(bookId);

    if (!supabase || !currentUser) return { error: 'Not logged in' };
    const cancelRef = { cancelled: false };
    _downloadCancelRefs.set(bookId, cancelRef);
    try {
      const catBook = await fetchCatalogBookById(bookId);
      const result = await downloadCatalogFiles(catBook, {
        cancelRef,
        onProgress: (prog) => {
          try { event.sender.send('catalog:downloadProgress', { bookId, ...prog }); } catch {}
        },
      });
      event.sender.send('catalog:downloadProgress', { bookId, type: 'done', percent: 100 });
      return { success: true, localPath: result.localPath, chapters: result.chapters, coverPath: result.coverPath };
    } catch (e) {
      if (cancelRef.cancelled) return { cancelled: true };
      return { error: e.message };
    } finally {
      _downloadCancelRefs.delete(bookId);
    }
  });

  // Return the device-local download record for a book
  ipcMain.handle('catalog:getDownloadState', (_e, { bookId }) => {
    return getDeviceDownload(bookId);
  });

  ipcMain.handle('catalog:removeFromLibrary', async (_e, { bookId }) => {
    try {
      const matches = Object.entries(db.books).filter(([id,item]) => id === bookId || item.sourceCatalogId === bookId || item.catalogId === bookId);
      for (const [id] of matches) deleteBookRecord(id, { cleanupManaged: true });
      if (!matches.some(([id]) => id === bookId)) deleteBookRecord(bookId, { cleanupManaged: true });
      // Old installations can still have a legacy membership. Its availability
      // must not prevent the durable shared-library deletion above.
      if (supabase && currentUser) {
        const result = await supabase.from('user_library').delete().eq('user_id', currentUser.id).eq('book_id', bookId);
        if (result.error && !isSchemaUnavailable(result.error)) dbg('Legacy library removal pending:',result.error.message);
      }
      return { success: true };
    } catch (e) { return { error: e.message }; }
  });

  ipcMain.handle('catalog:getPresignedUrl', async (_e, { s3Prefix, filename }) => {
    const cfg = loadS3Config();
    if (!cfg?.accessKeyId) return { error: 'S3 not configured' };
    try {
      const { GetObjectCommand } = require('@aws-sdk/client-s3');
      const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
      const url = await getSignedUrl(
        createS3Client(cfg),
        new GetObjectCommand({ Bucket: cfg.bucket, Key: `${s3Prefix}${filename}` }),
        { expiresIn: 3600 }
      );
      return { url };
    } catch (e) { return { error: e.message }; }
  });

  ipcMain.handle('catalog:upload', async (event, args) => {
    // Receive as plain object to avoid any destructuring issues
    const title       = String(args.title       || '').trim();
    const author      = String(args.author      || '').trim() || null;
    const series      = String(args.series      || '').trim() || null;
    const seriesOrder = args.seriesOrder ? parseInt(String(args.seriesOrder), 10) : null;
    const coverPath   = args.coverPath   || null;
    const folderPath  = args.folderPath  || '';
    console.log('[catalog:upload] received:', JSON.stringify({ title, author, series, seriesOrder, folderPath }));

    if (!title) return { error: 'Title is required' };
    if (!supabase || !currentUser) return { error: 'Not logged in' };
    const cfg = loadS3Config();
    if (!cfg?.accessKeyId) return { error: 'S3 not configured' };

    const audioExts = new Set(['.mp3', '.mp4', '.m4b', '.m4a', '.aac', '.ogg', '.wav', '.flac', '.opus']);
    let files;
    try {
      files = fs.readdirSync(folderPath)
        .filter(f => audioExts.has(path.extname(f).toLowerCase()))
        .sort(naturalSort);
    } catch (e) { return { error: 'Cannot read folder: ' + e.message }; }
    if (!files.length) return { error: 'No audio files found in this folder.' };

    const { Upload } = require('@aws-sdk/lib-storage');
    const { PutObjectCommand } = require('@aws-sdk/client-s3');
    const s3      = createS3Client(cfg);
    const bookId  = crypto.randomUUID();
    const s3Prefix = `catalog/${bookId}/`;

    event.sender.send('catalog:uploadProgress', { type: 'status', message: 'Starting upload…', progress: 0 });

    // Upload audio files
    for (let i = 0; i < files.length; i++) {
      const filename = files[i];
      event.sender.send('catalog:uploadProgress', {
        type: 'file', message: `Uploading ${filename}…`,
        fileIndex: i, fileCount: files.length,
        progress: Math.round(i / files.length * 88),
      });
      try {
        const uploader = new Upload({
          client: s3,
          params: { Bucket: cfg.bucket, Key: `${s3Prefix}${filename}`, Body: fs.createReadStream(path.join(folderPath, filename)) },
        });
        uploader.on('httpUploadProgress', ({ loaded, total: ft }) => {
          const fp = ft ? Math.round(loaded / ft * 100) : 0;
          event.sender.send('catalog:uploadProgress', {
            type: 'file', message: `Uploading ${filename}…`,
            fileIndex: i, fileCount: files.length,
            progress: Math.round((i + fp / 100) / files.length * 88),
          });
        });
        await uploader.done();
      } catch (e) { return { error: `Failed to upload ${filename}: ${e.message}` }; }
    }

    // Upload cover art — always convert to JPEG 500×500 max and upload as cover.jpg
    let coverS3Key = null;
    if (coverPath && fs.existsSync(coverPath)) {
      coverS3Key = `${s3Prefix}cover.jpg`;
      event.sender.send('catalog:uploadProgress', { type: 'status', message: 'Processing cover…', progress: 90 });
      try {
        const sharp = require('sharp');
        const coverBuffer = await sharp(coverPath)
          .resize(500, 500, { fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 85 })
          .toBuffer();
        event.sender.send('catalog:uploadProgress', { type: 'status', message: 'Uploading cover…', progress: 92 });
        await s3.send(new PutObjectCommand({
          Bucket: cfg.bucket, Key: coverS3Key,
          Body: coverBuffer,
          ContentType: 'image/jpeg',
        }));
      } catch (e) { console.error('Cover upload failed:', e.message); coverS3Key = null; }
    }

    // Insert catalog row
    event.sender.send('catalog:uploadProgress', { type: 'status', message: 'Saving to marketplace…', progress: 97 });
    const structure = catalogStructurePayload({
      s3Prefix,
      chapterCount: files.length,
      chapters: files.map((filename, i) => ({ filename, title: chapterTitle(filename), duration: 0 })),
    });
    const { error: insertErr } = await supabase.from('catalog').insert({
      id: bookId, s3_prefix: s3Prefix,
      title, author, series, series_order: seriesOrder,
      chapter_count: structure.chapterCount, chapters: structure.chapters,
      updated_at: structure.updatedAt,
      structure_hash: structure.structureHash,
      cover_s3_key: coverS3Key,
      uploaded_by: currentUser?.id || null,
    });
    if (insertErr) {
      if (isUnknownColumnError(insertErr)) {
        return { error: 'Catalog schema is missing updated_at or structure_hash. Run the catalog structure migration first.' };
      }
      return { error: 'Failed to save book: ' + insertErr.message };
    }

    event.sender.send('catalog:uploadProgress', { type: 'done', message: 'Upload complete!', progress: 100 });
    return { success: true, bookId, chapterCount: files.length };
  });

  ipcMain.handle('catalog:editBook', async (_e, { bookId, title, author, series, seriesOrder, genres }) => {
    if (!supabase || !currentUser) return { error: 'Not authenticated' };
    try {
      await ensureCatalogOwnership(bookId);
      const updates = {};
      if (title   !== undefined) updates.title        = String(title   || '').trim() || null;
      if (author  !== undefined) updates.author       = String(author  || '').trim() || null;
      if (series  !== undefined) updates.series       = String(series  || '').trim() || null;
      if (seriesOrder !== undefined) updates.series_order = seriesOrder ? parseInt(String(seriesOrder), 10) : null;
      if (genres !== undefined) {
        updates.genres = Array.isArray(genres)
          ? genres.map(g => String(g || '').trim()).filter(Boolean)
          : [];
      }
      if (!updates.title) return { error: 'Title is required' };
      const { error } = await supabase.from('catalog').update(updates).eq('id', bookId);
      if (error) {
        if (isUnknownColumnError(error)) {
          return { error: 'Catalog schema is missing the genres column. Add that column first, then try again.' };
        }
        return { error: error.message };
      }
      return { success: true };
    } catch (e) {
      return { error: e.message };
    }
  });

  ipcMain.handle('catalog:deleteBook', async (_e, { bookId }) => {
    if (!supabase || !currentUser) return { error: 'Not authenticated' };
    try {
      const book = await ensureCatalogOwnership(bookId);

      // Delete all S3 objects under the prefix
      const cfg = loadS3Config();
      if (cfg?.accessKeyId && book.s3_prefix) {
        const { ListObjectsV2Command, DeleteObjectsCommand } = require('@aws-sdk/client-s3');
        const s3 = createS3Client(cfg);
        const listed = await s3.send(new ListObjectsV2Command({ Bucket: cfg.bucket, Prefix: book.s3_prefix }));
        if (listed.Contents?.length) {
          await s3.send(new DeleteObjectsCommand({
            Bucket: cfg.bucket,
            Delete: { Objects: listed.Contents.map(o => ({ Key: o.Key })), Quiet: true },
          }));
        }
      }

      // Remove from user_library entries
      await supabase.from('user_library').delete().eq('book_id', bookId);
      // Delete catalog row
      const { error: delErr } = await supabase.from('catalog').delete().eq('id', bookId);
      if (delErr) return { error: delErr.message };
      return { success: true };
    } catch (e) {
      return { error: e.message };
    }
  });

  // ── EPUB ─────────────────────────────────────────────────────────────────────

  ipcMain.handle('epub:attachLocal', async (_e, { bookId, epubPath }) => {
    const book = db.books[bookId];
    if (!book) return { error: 'Book not found' };
    try {
      for (const key of epubMemoryCache.keys()) {
        if (key.includes(`"bookId":"${bookId}"`)) epubMemoryCache.delete(key);
      }
      const epubDir = path.join(app.getPath('userData'), 'epubs');
      if (!fs.existsSync(epubDir)) fs.mkdirSync(epubDir, { recursive: true });
      const dest = path.join(epubDir, `${bookId}.epub`);
      fs.copyFileSync(epubPath, dest);
      book.epubPath = dest;
      if (inferMediaKind(book) === 'book') delete book.cloudSource;
      else if (book.cloudSource) book.cloudSource.localContentDirty = true;
      book.hasEpub = true;
      saveDb();
      // Invalidate parse cache
      const cf = path.join(app.getPath('userData'), 'epub-cache', `${bookId}.json`);
      if (fs.existsSync(cf)) try { fs.unlinkSync(cf); } catch {}
      return { success: true };
    } catch (e) { return { error: e.message }; }
  });

  ipcMain.handle('epub:attachCatalog', async (event, { bookId, epubPath }) => {
    if (!supabase || !currentUser) return { error: 'Not logged in' };
    const cfg = loadS3Config();
    if (!cfg?.accessKeyId) return { error: 'S3 not configured' };
    try {
      await ensureCatalogOwnership(bookId);
      for (const key of epubMemoryCache.keys()) {
        if (key.includes(`"bookId":"${bookId}"`)) epubMemoryCache.delete(key);
      }
      const { Upload } = require('@aws-sdk/lib-storage');
      const s3 = createS3Client(cfg);
      const s3Key = `catalog/${bookId}/book.epub`;
      event.sender.send('epub:uploadProgress', { progress: 0, message: 'Uploading EPUB…' });
      const uploader = new Upload({
        client: s3,
        params: { Bucket: cfg.bucket, Key: s3Key, Body: fs.createReadStream(epubPath), ContentType: 'application/epub+zip' },
      });
      uploader.on('httpUploadProgress', ({ loaded, total }) => {
        if (total) event.sender.send('epub:uploadProgress', { progress: Math.round(loaded / total * 90) });
      });
      await uploader.done();
      const { error } = await supabase.from('catalog').update({ epub_key: s3Key, has_epub: true }).eq('id', bookId);
      if (error) return { error: error.message };
      // Cache a local copy and invalidate parse cache
      try {
        const epubDir = path.join(app.getPath('userData'), 'epubs');
        if (!fs.existsSync(epubDir)) fs.mkdirSync(epubDir, { recursive: true });
        fs.copyFileSync(epubPath, path.join(epubDir, `${bookId}.epub`));
        const cf = path.join(app.getPath('userData'), 'epub-cache', `${bookId}.json`);
        if (fs.existsSync(cf)) try { fs.unlinkSync(cf); } catch {}
      } catch {}
      event.sender.send('epub:uploadProgress', { progress: 100, message: 'Done!' });
      return { success: true, epubKey: s3Key };
    } catch (e) { return { error: e.message }; }
  });

  ipcMain.handle('epub:ensureAndParse', async (_e, { bookId, epubKey, chapterCount, audioChapters, bookTitle }) => {
    const cacheDir = path.join(app.getPath('userData'), 'epub-cache');
    const cacheFile = path.join(cacheDir, `${bookId}.json`);
    const cacheKey = JSON.stringify({
      bookId,
      bookTitle: bookTitle || '',
    });
    if (epubMemoryCache.has(cacheKey)) {
      return epubMemoryCache.get(cacheKey);
    }
    if (fs.existsSync(cacheFile)) {
      try {
        const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
        const meta = cached?.meta || null;
        const sections = Array.isArray(cached?.sections)
          ? cached.sections
          : (Array.isArray(cached?.chapters) ? cached.chapters : (Array.isArray(cached) ? cached : []));
        if (sections.length && (!meta || meta.mode === 'plain-reader')) {
          const normalized = { sections };
          epubMemoryCache.set(cacheKey, normalized);
          return normalized;
        }
      } catch {}
    }
    let epubPath = null;
    if (db.books[bookId]?.epubPath && fs.existsSync(db.books[bookId].epubPath))
      epubPath = db.books[bookId].epubPath;
    const epubDir = path.join(app.getPath('userData'), 'epubs');
    const cachedEpub = path.join(epubDir, `${bookId}.epub`);
    if (!epubPath && fs.existsSync(cachedEpub)) epubPath = cachedEpub;
    if (!epubPath && epubKey) {
      const cfg = loadS3Config();
      if (!cfg?.accessKeyId) return { error: 'S3 not configured' };
      try {
        const { GetObjectCommand } = require('@aws-sdk/client-s3');
        const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
        const url = await getSignedUrl(
          createS3Client(cfg),
          new GetObjectCommand({ Bucket: cfg.bucket, Key: epubKey }),
          { expiresIn: 900 }
        );
        if (!fs.existsSync(epubDir)) fs.mkdirSync(epubDir, { recursive: true });
        await downloadToFile(url, cachedEpub);
        epubPath = cachedEpub;
      } catch (e) { return { error: 'Failed to download EPUB: ' + e.message }; }
    }
    if (!epubPath) return { error: 'No EPUB file found. Attach one first via right-click.' };
    try {
      const parsed = await parseEpubFile(epubPath);
      const sections = (parsed || [])
        .filter(section => Array.isArray(section?.paragraphs) && section.paragraphs.length)
        .map((section, index) => ({
          title: section.title || `Section ${index + 1}`,
          paragraphs: section.paragraphs,
          kind: 'section',
          syncIndex: index,
        }));
      const normalized = { sections };
      if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(cacheFile, JSON.stringify({
        meta: {
          mode: 'plain-reader',
          bookTitle: bookTitle || '',
        },
        ...normalized,
        chapters: normalized.sections,
      }), 'utf8');
      epubMemoryCache.set(cacheKey, normalized);
      return normalized;
    } catch (e) { return { error: 'EPUB parse error: ' + e.message }; }
  });

  ipcMain.handle('s3:getPresignedUrl', async (_e, { bookId, chapterIndex, position = 0 }) => {
    const remoteBook = db.books[bookId];
    if (remoteBook?.cloudSource) {
      try { return await desktopCloudMedia().streamChapter(remoteBook, chapterIndex, Math.max(0,Number(position) || 0)); }
      catch (error) { return { error: error.message }; }
    }
    const s3Key =
      db.books[bookId]?.cloudPaths?.[String(chapterIndex)] ||
      db.cloudBooks?.[bookId]?.cloudPaths?.[String(chapterIndex)] ||
      db.cloudBooks?.[bookId]?.chapters?.[chapterIndex]?.s3Key;
    if (!s3Key) return { error: 'No S3 path for this chapter' };
    const cfg = loadS3Config();
    if (!cfg?.accessKeyId) return { error: 'S3 not configured' };
    try {
      const { GetObjectCommand } = require('@aws-sdk/client-s3');
      const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
      const url = await getSignedUrl(
        createS3Client(cfg),
        new GetObjectCommand({ Bucket: cfg.bucket, Key: s3Key }),
        { expiresIn: 3600 }
      );
      return { url };
    } catch (e) { return { error: e.message }; }
  });

  // ── Manhwa (The Cabinet) ──────────────────────────────────────────────────

  // 'manhwa' mode searches every compatible index. A title can be discovered on
  // MangaDex even if only some of its chapters are hosted there, while WeebCentral
  // often has the broader downloadable feed. One provider failing must not erase
  // valid results from the other.
  // 'manga' mode: MangaDex only, filtered to Japanese-origin titles.
  manhwaHandle('manhwa:search', async (event, { query, mode = 'manhwa', requestId } = {}) => {
    const id = String(requestId || crypto.randomUUID()).slice(0, 100);
    const previous = manhwaSearchRequests.get(event.sender.id);
    previous?.controller.abort();
    const controller = new AbortController();
    const request = { id, controller };
    manhwaSearchRequests.set(event.sender.id, request);
    try {
      return { ...await manhwaSearch.search(query, { mode: mode === 'manga' ? 'manga' : 'manhwa', signal: controller.signal,
        onUpdate: update => {
          if (!controller.signal.aborted && !event.sender.isDestroyed() && manhwaSearchRequests.get(event.sender.id) === request) event.sender.send('manhwa:searchUpdate', { ...update, requestId: id });
        },
      }), requestId: id };
    } catch (error) { return { error: error.message, cancelled: controller.signal.aborted, requestId: id }; }
    finally { if (manhwaSearchRequests.get(event.sender.id) === request) manhwaSearchRequests.delete(event.sender.id); }
  });
  manhwaHandle('manhwa:cancelSearch', (event, { requestId } = {}) => {
    const request = manhwaSearchRequests.get(event.sender.id);
    if (request && (!requestId || request.id === requestId)) request.controller.abort();
    return { cancelled: true };
  });

  manhwaHandle('manhwa:getSeries', async (_event, { sourceId, source = 'mangadex', language = 'en', manga } = {}) => {
    try { return await getManhwaSourceDetail({ ...manga, sourceId, source, language }); }
    catch (error) { return { error: error.message }; }
  });

  manhwaHandle('manhwa:add', async (_event, { sourceId, source = 'mangadex', language = 'en', manga: knownManga } = {}) => {
    try {
      const existing = Object.values(db.manhwa || {}).find(m => m.sourceId === sourceId && m.source === source);
      if (existing) return { manhwa: existing };
      const { manga, chapters } = await getManhwaSourceDetail({ ...knownManga, sourceId, source, language });
      const id = crypto.randomUUID();
      let coverPath = null;
      if (manga.coverUrl) {
        try {
          ensureDir(manhwaCoverCacheDir());
          const dest = manhwaCoverCachePath(id);
          // MangaDex's CDN 400s on requests with no User-Agent header, which the
          // generic downloadToFile() doesn't set — fetch via fetchNovelResource instead.
          const bytes = await manhwaFetch(manga.coverUrl, { responseType: 'buffer', timeoutMs: 10000, maxBytes: 12 * 1024 * 1024 });
          await manhwaImageExtension(bytes);
          await fs.promises.writeFile(dest, bytes);
          coverPath = dest;
        } catch {}
      }
      const entry = {
        ...manga,
        id,
        language,
        coverPath,
        addedAt: new Date().toISOString(),
        lastCheckedAt: new Date().toISOString(),
        hasNewChapters: false,
        newChapterCount: 0,
        chapters: chapters.map(chapter => ({ ...chapter, downloaded: false, localPath: null, pageCount: 0, downloadedAt: null })),
      };
      db.manhwa[id] = entry;
      saveDb();
      await pushOrQueueSyncOperation({
        type: 'library_item',
        mediaId: id,
        mediaKind: 'manhwa',
        mediaTitle: entry.title || 'Untitled',
        creator: entry.author || '',
        updatedAt: entry.addedAt,
        externalIds: { source: entry.source, sourceId: entry.sourceId },
        metadata: {
          chapterCount: entry.chapters.length,
          language: entry.language,
          source: entry.source,
        },
      }).catch(error => dbg('sanctum-sync: added manhwa metadata failed -', error.message));
      publishLocalSanctumAssets()
        .catch(error => dbg('sanctum-assets: added manhwa cover failed -', error.message));
      return { manhwa: entry };
    } catch (error) { return { error: error.message }; }
  });

  manhwaHandle('sourceHub:status', async () => {
    try { return await sourceHub.status(); }
    catch (error) { return { ready: false, error: error.message }; }
  });

  manhwaHandle('sourceHub:setup', async () => {
    try { return await sourceHub.setup(); }
    catch (error) { return { ready: false, error: error.message }; }
  });

  manhwaHandle('sourceHub:listExtensions', async (_event, options = {}) => {
    try { return { extensions: await sourceHub.listExtensions(options) }; }
    catch (error) { return { extensions: [], error: error.message }; }
  });

  manhwaHandle('sourceHub:updateExtension', async (_event, { pkgName, action } = {}) => {
    try {
      if (!pkgName) throw new Error('Choose an extension first.');
      return { extension: await sourceHub.updateExtension(pkgName, action) };
    } catch (error) { return { error: error.message }; }
  });

  manhwaHandle('sourceHub:listSources', async (_event, options = {}) => {
    try { return { sources: await sourceHub.listSources(options) }; }
    catch (error) { return { sources: [], error: error.message }; }
  });

  manhwaHandle('manhwa:getLibrary', () => Object.values(db.manhwa || {}).filter(item => !item.cloudSource || item.cloudSource.userId === currentUser?.id).map(item => ({ ...item, mediaType: 'manhwa', artwork: mediaArtwork(item.id) })));

  manhwaHandle('manhwa:getOne', async (_e, { seriesId } = {}) => {
    const item = db.manhwa?.[seriesId];
    if (!item || (item.cloudSource && item.cloudSource.userId !== currentUser?.id)) return null;
    if (item.cloudSource && !item.chapters.length && item.sourceId) {
      const userId = currentUser.id;
      try {
        const detail = await getManhwaSourceDetail(item);
        if (currentUser?.id !== userId) return null;
        item.chapters = (detail.chapters || []).map(chapter => ({ ...chapter, downloaded: false, localPath: null, pageCount: 0 }));
        item.chapterCount = item.chapters.length || item.chapterCount;
        saveDb();
      } catch (error) { dbg('Restored manhwa chapter list pending:', error.message); }
    }
    return item;
  });

  manhwaHandle('manhwa:setScanlator', async (_event, { seriesId, scanlator } = {}) => {
    const entry = db.manhwa?.[seriesId];
    if (!entry) return { error: 'This title is no longer in your library.' };
    if (entry.source !== 'suwayomi') return { error: 'This source does not provide alternate releases.' };
    const valid = (entry.scanlatorOptions || []).some(option => option.name === scanlator);
    if (!valid) return { error: 'That scanlation group is no longer available.' };
    const busy = [...manhwaBulkJobs.values()].some(job =>
      job.seriesId === seriesId && ['queued', 'running', 'waiting'].includes(job.status)
    ) || [...manhwaAcquisitionJobs.keys()].some(key => key.startsWith(`${seriesId}:`));
    if (busy) return { error: 'Wait for active chapter downloads to finish before changing translation.' };
    try {
      const hasReleaseCatalog = (entry.chapters || []).some(chapter =>
        Array.isArray(chapter.releases) && chapter.releases.length
      );
      if (!hasReleaseCatalog) {
        const detail = await sourceHub.getSeries(entry.sourceId, { ...entry, preferredScanlator: scanlator });
        entry.scanlatorOptions = detail.manga.scanlatorOptions;
        entry.rawReleaseCount = detail.manga.rawReleaseCount;
        entry.mainChapterCount = detail.manga.mainChapterCount;
        entry.extraChapterCount = detail.manga.extraChapterCount;
        mergeManhwaChapterCatalog(entry, detail.chapters);
      } else {
        entry.chapters = entry.chapters.map(chapter => {
          if (chapter.downloaded) return chapter;
          const selected = chapter.releases.find(release => release.scanlator === scanlator);
          if (!selected) return chapter;
          return {
            ...chapter,
            releaseId: selected.id,
            scanlator: selected.scanlator,
            title: selected.title || chapter.title,
            publishAt: selected.publishAt || chapter.publishAt,
            realUrl: selected.realUrl || chapter.realUrl,
          };
        });
      }
      entry.preferredScanlator = scanlator;
      entry.lastCheckedAt = new Date().toISOString();
      saveDb();
      return { manhwa: entry };
    } catch (error) {
      return { error: error.message };
    }
  });

  manhwaHandle('manhwa:markSeen', (_e, { seriesId } = {}) => {
    const entry = db.manhwa?.[seriesId];
    if (!entry) return { error: 'This title is no longer in your library.' };
    if (entry.hasNewChapters) {
      entry.hasNewChapters = false;
      entry.newChapterCount = 0;
      entry.lastSeenAt = new Date().toISOString();
      saveDb();
    }
    return { success: true };
  });

  ipcMain.handle('novels:markImportPending', (_event, { jobId, error }) => {
    const id = String(jobId || '');
    const live = novelAcquisitionJobs.get(id);
    const job = live || loadPersistedNovelJobs().find(item => item.jobId === id);
    if (!job?.artifact?.epubPath || !fs.existsSync(job.artifact.epubPath)) {
      return { error: 'The completed EPUB could not be found.' };
    }
    job.status = 'completed';
    job.stage = 'ready-to-shelve';
    job.deferImport = true;
    job.importError = String(error || '').slice(0, 500) || null;
    job.error = null;
    job.message = 'EPUB ready — select Shelve to try again.';
    job.updatedAt = new Date().toISOString();
    persistNovelJob(job, true);
    if (live) broadcastNovelJob(live);
    return publicNovelJob(job);
  });

  manhwaHandle('manhwa:listDownloadJobs', () =>
    [...manhwaBulkJobs.values()]
      .map(publicManhwaDownloadJob)
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
  );

  manhwaHandle('manhwa:queueDownloads', (_event, { seriesId, chapterIds, startChapter, endChapter, mode = 'balanced' } = {}) => {
    const entry = db.manhwa?.[seriesId];
    if (!entry) return { error: 'This title is no longer in your library.' };
    let validIds;
    try { validIds = selectChapterRange(entry.chapters, { chapterIds, startChapter, endChapter }); }
    catch (error) { return { error: error.message }; }
    if (!validIds.length) return { error: 'Every selected chapter is already available.' };
    const existing = [...manhwaBulkJobs.values()].find(job =>
      job.seriesId === seriesId
      && ['queued', 'running', 'waiting'].includes(job.status)
      && validIds.every(chapterId => job.chapterIds.includes(chapterId))
    );
    if (existing) return { job: publicManhwaDownloadJob(existing) };
    const now = new Date().toISOString();
    const profile = manhwaDownloadProfile(mode);
    const job = {
      id: crypto.randomUUID(),
      seriesId,
      title: entry.title || 'Untitled',
      chapterIds: validIds,
      mode: profile.mode,
      chapterConcurrency: profile.chapterConcurrency,
      pageConcurrency: profile.pageConcurrency,
      completedChapterIds: [],
      currentChapterId: null,
      status: 'queued',
      progress: 0,
      message: 'Waiting to begin…',
      error: null,
      createdAt: now,
      updatedAt: now,
      controller: null,
      promise: null,
      lastPersistedAt: 0,
    };
    manhwaBulkJobs.set(job.id, job);
    persistManhwaDownloadJobs(true);
    broadcastManhwaDownloadJob(job);
    scheduleManhwaDownloadJobs();
    return { job: publicManhwaDownloadJob(job) };
  });

  manhwaHandle('manhwa:cancelDownloadJob', (_event, { jobId } = {}) => {
    const job = manhwaBulkJobs.get(jobId);
    if (!job) return { success: true };
    job.controller?.abort();
    if (!job.promise) updateManhwaDownloadJob(job, { status: 'cancelled', message: 'Download cancelled.' }, true);
    return { success: true };
  });

  manhwaHandle('manhwa:resumeDownloadJob', (_event, { jobId } = {}) => {
    const job = manhwaBulkJobs.get(jobId);
    if (!job) return { error: 'That download is no longer available.' };
    if (!['failed', 'cancelled'].includes(job.status)) return { job: publicManhwaDownloadJob(job) };
    job.status = 'queued';
    job.error = null;
    job.message = 'Waiting to resume…';
    job.failedChapterIds = [];
    job.activeChapterIds = [];
    updateManhwaDownloadJob(job, {}, true);
    scheduleManhwaDownloadJobs();
    return { job: publicManhwaDownloadJob(job) };
  });

  manhwaHandle('manhwa:removeDownloadJob', (_event, { jobId } = {}) => {
    const job = manhwaBulkJobs.get(jobId);
    if (!job) return { success: true };
    if (['queued', 'running', 'waiting'].includes(job.status)) return { error: 'Cancel this download before removing it.' };
    manhwaBulkJobs.delete(jobId);
    persistManhwaDownloadJobs(true);
    broadcastManhwaDownloadJob({ ...job, removed: true });
    return { success: true };
  });

  manhwaHandle('manhwa:downloadChapter', async (event, { seriesId, chapterId } = {}) => {
    const jobId = `${seriesId}:${chapterId}`;
    if (manhwaAcquisitionJobs.has(jobId)) return { error: 'This chapter is already being downloaded.' };
    const controller = new AbortController();
    manhwaAcquisitionJobs.set(jobId, controller);
    try {
      const result = await downloadManhwaChapter({
        seriesId, chapterId, signal: controller.signal,
        onProgress: (progress, message) => sendManhwaProgress(event.sender, { jobId, seriesId, chapterId, stage: 'download', progress, message }),
      });
      return result;
    } catch (error) {
      return { error: error.name === 'AbortError' ? 'Download cancelled.' : error.message };
    } finally {
      manhwaAcquisitionJobs.delete(jobId);
    }
  });

  manhwaHandle('manhwa:downloadChapters', async (event, { seriesId, chapterIds } = {}) => {
    const results = [];
    for (const chapterId of chapterIds || []) {
      const jobId = `${seriesId}:${chapterId}`;
      if (manhwaAcquisitionJobs.has(jobId)) {
        results.push({ chapterId, error: 'This chapter is already being downloaded.' });
        continue;
      }
      const controller = new AbortController();
      manhwaAcquisitionJobs.set(jobId, controller);
      try {
        results.push(await downloadManhwaChapter({
          seriesId, chapterId, signal: controller.signal,
          onProgress: (progress, message) => sendManhwaProgress(event.sender, { jobId, seriesId, chapterId, stage: 'download', progress, message }),
        }));
      } catch (error) {
        results.push({ chapterId, error: error.name === 'AbortError' ? 'Download cancelled.' : error.message });
      } finally {
        manhwaAcquisitionJobs.delete(jobId);
      }
    }
    return { results };
  });

  manhwaHandle('manhwa:cancelDownload', (_e, { seriesId, chapterId } = {}) => {
    const jobId = `${seriesId}:${chapterId}`;
    const controller = manhwaAcquisitionJobs.get(jobId);
    if (!controller) return false;
    controller.abort();
    manhwaAcquisitionJobs.delete(jobId);
    return true;
  });

  manhwaHandle('manhwa:checkUpdates', async (_e, { seriesId } = {}) => {
    const entry = db.manhwa?.[seriesId];
    if (!entry) return { error: 'This manhwa is no longer in your library.' };
    try {
      const newChapters = await refreshManhwaChapters(entry);
      saveDb();
      return { newChapters, manhwa: entry };
    } catch (error) { return { error: error.message }; }
  });

  manhwaHandle('manhwa:checkAllUpdates', async () => {
    const summary = [];
    for (const seriesId of Object.keys(db.manhwa || {})) {
      const entry = db.manhwa[seriesId];
      try { summary.push({ seriesId, newChapters: await refreshManhwaChapters(entry) }); }
      catch (error) { summary.push({ seriesId, error: error.message }); }
    }
    saveDb();
    return { summary };
  });

  manhwaHandle('manhwa:removeChapter', async (_e, { seriesId, chapterId } = {}) => {
    const entry = db.manhwa?.[seriesId];
    const chapter = entry?.chapters.find(c => c.id === chapterId);
    if (!chapter) return { error: 'Chapter not found.' };
    try {
      const removed = await removeManhwaChapterFiles(seriesId, chapter);
      saveDb();
      return { success: true, removed: 1, ...removed };
    } catch (error) {
      return { error: `Chapter cleanup failed: ${error.message}` };
    }
  });

  ipcMain.handle('auth:recovery', async (_event, { email, link, password }) => {
    const client = require('@supabase/supabase-js').createClient(SUPABASE_URL, SUPABASE_ANON, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    try {
      if (!link) {
        const { error } = await client.auth.resetPasswordForEmail(String(email || '').trim());
        return { error: error?.message || null };
      }
      if (typeof password !== 'string' || password.length < 8) return { error: 'Use at least eight characters for your new password.' };
      const url = new URL(link);
      const token = url.searchParams.get('token_hash') || url.searchParams.get('token');
      if (url.searchParams.get('type') !== 'recovery' || !token) return { error: 'Copy the password-reset link from your email and paste it here.' };
      const verified = await client.auth.verifyOtp({ token_hash: token, type: 'recovery' });
      if (verified.error) return { error: verified.error.message };
      const { error } = await client.auth.updateUser({ password });
      await client.auth.signOut({ scope: 'local' });
      return { error: error?.message || null };
    } catch (error) { return { error: error.message }; }
  });

  manhwaHandle('manhwa:removeDownloadedChapters', async (_e, { seriesId, readOnly = false } = {}) => {
    const entry = db.manhwa?.[seriesId];
    if (!entry) return { error: 'This manhwa is no longer in your library.' };
    const readerData = safeReadJson(manhwaReaderStatePath(), {});
    const userState = readerData?.[currentUser?.id || 'guest']?.[seriesId]
      || Object.values(readerData || {}).map(value => value?.[seriesId]).find(Boolean)
      || {};
    const orderedChapters = [...(entry.chapters || [])].sort(compareManhwaChapters);
    const currentIndex = orderedChapters.findIndex(chapter => String(chapter.id) === String(userState.currentChapterId || ''));
    const chapters = (entry.chapters || []).filter(chapter =>
      chapter.downloaded && (!readOnly
        || Boolean(userState.chapters?.[chapter.id]?.completed)
        || (currentIndex > 0 && orderedChapters.findIndex(item => item.id === chapter.id) < currentIndex))
    );
    if (!chapters.length) return { success: true, removed: 0, cloudObjectsRemoved: 0 };
    let cloudObjectsRemoved = 0;
    try {
      for (const chapter of chapters) {
        const result = await removeManhwaChapterFiles(seriesId, chapter);
        cloudObjectsRemoved += result.cloudObjectsRemoved || 0;
      }
      saveDb();
      return { success: true, removed: chapters.length, cloudObjectsRemoved };
    } catch (error) {
      saveDb();
      return { error: `Chapter cleanup stopped: ${error.message}` };
    }
  });

  manhwaHandle('manhwa:delete', (_e, { seriesId } = {}) => {
    const entry = db.manhwa?.[seriesId];
    if (!entry) return { success: true };
    deleteBookRecord(seriesId, { cleanupManaged: true });
    return { success: true };
  });

  manhwaHandle('manhwa:openChapter', async (_e, { seriesId, chapterId } = {}) => {
    const entry = db.manhwa?.[seriesId];
    const chapter = entry?.chapters.find(c => c.id === chapterId);
    if (entry?.cloudSource && chapter?.cloudAsset && (!chapter.localPath || !fs.existsSync(chapter.localPath))) {
      try { chapter.localPath = await desktopCloudMedia().asset(chapter.cloudAsset, entry.cloudSource.userId); chapter.downloaded = true; }
      catch (error) { return { error: error.message }; }
    }
    if (!chapter?.downloaded || !chapter.localPath || !fs.existsSync(chapter.localPath)) {
      return { error: 'This chapter has not been downloaded yet.' };
    }
    try {
      const cacheDir = manhwaCacheDir(seriesId, chapterId);
      removeLegacyManhwaCache(seriesId, chapterId);
      const marker = path.join(cacheDir, '.complete');
      if (!fs.existsSync(marker)) {
        ensureDir(cacheDir);
        const JSZip = require('jszip');
        const zip = await JSZip.loadAsync(await fs.promises.readFile(chapter.localPath));
        const names = Object.keys(zip.files).filter(name => !zip.files[name].dir).sort();
        for (const name of names) {
          const buffer = await zip.files[name].async('nodebuffer');
          await fs.promises.writeFile(path.join(cacheDir, path.basename(name)), buffer);
        }
        fs.writeFileSync(marker, '1');
      }
      const files = fs.readdirSync(cacheDir).filter(name => name !== '.complete').sort();
      return {
        pages: files.map(name => pathToFileURL(path.join(cacheDir, name)).href),
        seriesTitle: entry.title,
        chapterNumber: chapter.number,
        chapterTitle: chapter.title,
      };
    } catch (error) { return { error: error.message }; }
  });

  manhwaHandle('manhwa:getReaderState', (_e, { seriesId } = {}) => {
    try {
      if (fs.existsSync(manhwaReaderStatePath())) {
        const data = JSON.parse(fs.readFileSync(manhwaReaderStatePath(), 'utf8'));
        return data[currentUser?.id || 'local']?.[seriesId] || {};
      }
    } catch {}
    return {};
  });

  manhwaHandle('manhwa:getAllReaderStates', () => {
    const data = safeReadJson(manhwaReaderStatePath(), {});
    return data?.[currentUser?.id || 'local'] || {};
  });

  manhwaHandle('manhwa:saveReaderState', (_e, { seriesId, state } = {}) => {
    try {
      let data = {};
      try { data = JSON.parse(fs.readFileSync(manhwaReaderStatePath(), 'utf8')); } catch {}
      const key = currentUser?.id || 'local';
      if (!data[key]) data[key] = {};
      data[key][seriesId] = state || {};
      safeWriteJsonAtomic(manhwaReaderStatePath(), data);
    } catch {}
    if (currentUser && seriesId) {
      const entry = db.manhwa?.[seriesId] || {};
      const chapters = Array.isArray(entry.chapters) ? entry.chapters : [];
      const chapterId = state?.currentChapterId || null;
      const unitIndex = Math.max(0, chapters.findIndex(chapter => String(chapter.id) === String(chapterId)));
      const chapterState = state?.chapters?.[chapterId] || {};
      pushOrQueueSyncOperation({
        type: 'media_progress',
        mediaId: String(seriesId),
        mediaKind: 'manhwa',
        mediaTitle: entry.title || 'Untitled',
        unitId: chapterId,
        unitIndex,
        positionMs: 0,
        fraction: chapterState.scrollFraction ?? null,
        completed: Boolean(chapterState.completed && unitIndex >= chapters.length - 1),
        updatedAt: chapterState.updatedAt || new Date().toISOString(),
        metadata: {
          mode: state?.mode || 'webtoon',
          chapterCompleted: Boolean(chapterState.completed),
          page: Math.max(0, Number(chapterState.page) || 0),
        },
      }).catch(error => dbg('sanctum-sync: manhwa progress failed -', error.message));
    }
    return { success: true };
  });

  manhwaHandle('manhwa:getReaderSettings', () => {
    try {
      if (fs.existsSync(manhwaReaderSettingsPath())) {
        const all = JSON.parse(fs.readFileSync(manhwaReaderSettingsPath(), 'utf8'));
        return all[currentUser?.id || 'local'] || null;
      }
    } catch {}
    return null;
  });

  manhwaHandle('manhwa:saveReaderSettings', (_e, settings) => {
    try {
      let all = {};
      try { all = JSON.parse(fs.readFileSync(manhwaReaderSettingsPath(), 'utf8')); } catch {}
      all[currentUser?.id || 'local'] = settings;
      safeWriteJsonAtomic(manhwaReaderSettingsPath(), all);
    } catch {}
    if (currentUser) {
      pushOrQueueSyncOperation({
        type: 'preference',
        namespace: 'manhwa-reader',
        value: settings || {},
      }).catch(error => dbg('sanctum-sync: manhwa preferences failed -', error.message));
    }
    return { success: true };
  });

}

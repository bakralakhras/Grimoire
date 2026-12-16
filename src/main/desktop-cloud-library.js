'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const assetRef = asset => asset && ({ bucketId: asset.bucket_id || 'sanctum-media', objectPath: asset.object_path,
  updatedAt: asset.updated_at || '', metadata: asset.metadata || {} });
function cloudItemVisible(item, userId) { return !item.cloudSource || item.cloudSource.userId === userId; }

// Restore catalog identities before applying positions. Remote files stay remote
// until opened; merely discovering a title must never publish an empty manifest.
function mergeCloudLibrary(db, snapshot, userId, { dirty = () => false } = {}) {
  db.books ||= {}; db.manhwa ||= {};
  const assets = new Map(), units = new Map();
  for (const row of snapshot.assets || []) { const list = assets.get(row.media_id) || []; list.push(row); assets.set(row.media_id, list); }
  for (const row of snapshot.units || []) { const list = units.get(row.media_id) || []; list.push(row); units.set(row.media_id, list); }
  const active = new Set(), adopted = [], removed = [];
  const deleted = new Set([...(snapshot.deleted || []), ...(snapshot.library || []).filter(entry => entry.deleted_at).map(entry => String(entry.media_id))]);
  for (const entry of snapshot.library || []) {
    const media = entry.media, id = String(entry.media_id || '');
    if (!id || !media || !['book', 'audiobook', 'manhwa'].includes(media.kind) || entry.deleted_at || entry.status === 'archived') continue;
    active.add(id);
    const store = media.kind === 'manhwa' ? db.manhwa : db.books;
    const previous = store[id];
    if (previous && !previous.cloudSource) continue; // Original local source files remain authoritative.
    if (previous && (previous.cloudSource.userId !== userId || dirty(id))) continue;
    const manifest = entry.metadata?.desktopManifest;
    const files = (assets.get(id) || []).filter(asset => !manifest || manifest.assetPaths?.includes(asset.object_path));
    const orderedUnits = (units.get(id) || []).sort((a,b) => Number(a.ordinal) - Number(b.ordinal));
    const publication = files.find(asset => asset.role === 'publication');
    const cover = files.find(asset => asset.role === 'cover');
    const remoteTime = entry.updated_at || media.updated_at || entry.added_at || new Date(0).toISOString();
    const source = { userId, revision: manifest?.contentRevision || hash(files.map(file => [file.object_path, file.updated_at])),
      metadata: media.metadata || {}, externalIds: media.external_ids || {}, updatedAt: remoteTime,
      publication: assetRef(publication), cover: assetRef(cover) || (media.cover_path?.startsWith('http') ? { objectPath: media.cover_path, bucketId: '' } : null),
      assets: files.map(file => ({ ...assetRef(file), role: file.role })), units: orderedUnits };
    const sameRevision = previous?.cloudSource.revision === source.revision;
    const common = { ...(previous || {}), id, title: entry.user_title || media.title || 'Untitled', author: media.creator || '',
      description: media.description || '', favorite: Boolean(entry.favorite), rating: entry.rating ?? null,
      addedAt: previous?.addedAt || entry.added_at || remoteTime, updatedAt: remoteTime,
      mediaType: media.kind, cloudSource: source, cloudSyncPending: false, status: entry.status || 'unstarted',
      coverPath: sameRevision ? previous?.coverPath || null : null,
      series: media.metadata?.series || null, seriesOrder: media.metadata?.seriesOrder || null,
      genres: media.metadata?.genres || [], tags: media.metadata?.tags || [],
    };
    if (media.kind === 'manhwa') {
      const chapterAssets = files.filter(asset => asset.role === 'chapter');
      const chapterRows = orderedUnits.length ? orderedUnits : chapterAssets.length ? chapterAssets.map(asset => ({ id: asset.metadata?.unitId,
        ordinal: asset.metadata?.ordinal || 0, title: asset.metadata?.title })) : previous?.chapters || [];
      const chapters = chapterRows.map((unit, index) => {
        const asset = chapterAssets.find(asset => asset.metadata?.unitId === unit.id || Number(asset.metadata?.ordinal) === Number(unit.ordinal));
        const old = sameRevision && previous?.chapters?.find(chapter => chapter.id === unit.id);
        return { ...(old || {}), id: unit.id || `${id}:chapter:${index}`, number: unit.number ?? unit.metadata?.number ?? index + 1,
          title: unit.title || `Chapter ${index + 1}`, downloaded: Boolean(asset || old?.localPath), localPath: old?.localPath || null,
          cloudAsset: assetRef(asset), pageCount: old?.pageCount || 0, ordinal: Number(unit.ordinal ?? index) };
      });
      store[id] = { ...common, source: media.external_ids?.source || media.metadata?.source || '', sourceId: media.external_ids?.sourceId || '',
        language: media.metadata?.language || 'en', chapters, chapterCount: Math.max(chapters.length, Number(media.metadata?.chapterCount) || 0) };
    } else if (media.kind === 'book') {
      store[id] = { ...common, hasEpub: Boolean(publication), isCatalog: false, isCloudOnly: true,
        chapterCount: Number(media.metadata?.chapterCount) || 0, chapters: previous?.chapters || [] };
    } else {
      const audio = files.filter(asset => ['audio','chapter'].includes(asset.role)).sort((a,b) => Number(a.metadata?.ordinal || 0) - Number(b.metadata?.ordinal || 0));
      const indexes = audio.map(asset => Number(asset.metadata?.chapterIndex ?? asset.metadata?.ordinal ?? 0));
      const total = audio.length ? Math.max(...indexes) + 1 : Number(media.metadata?.chapterCount) || orderedUnits.length;
      const chapters = Array.from({ length: total }, (_, index) => {
        const parts = audio.filter((asset, ordinal) => indexes[ordinal] === index).sort((a,b) => Number(a.metadata?.partIndex || 0) - Number(b.metadata?.partIndex || 0));
        const durations = parts.map(asset => Number(asset.metadata?.durationMs || orderedUnits.find(unit => unit.metadata?.objectPath === asset.object_path)?.duration_ms || 0));
        return { id: index, title: parts[0]?.metadata?.title || orderedUnits.find(unit => Number(unit.metadata?.chapterIndex ?? unit.ordinal) === index)?.title || `Chapter ${index + 1}`,
          duration: durations.reduce((sum, value) => sum + value, 0) / 1000, cloudParts: parts.map(assetRef) };
      });
      store[id] = { ...common, chapters, chapterCount: chapters.length, isCloudOnly: true, isCatalog: false };
    }
    adopted.push(id);
  }
  for (const store of [db.books, db.manhwa]) for (const [id, item] of Object.entries(store)) {
    if ((deleted.has(id) && (!item.cloudSource || item.cloudSource.userId === userId)) ||
        (item.cloudSource?.userId === userId && !active.has(id) && !dirty(id))) { delete store[id]; removed.push(id); }
  }
  return { adopted, removed, active: active.size };
}

class CloudMediaCache {
  constructor({ directory, getUser, client, download, ffmpeg = require('@ffmpeg-installer/ffmpeg').path }) {
    Object.assign(this, { directory, getUser, client, download, ffmpeg }); this.pending = new Map();
    this.revokedAssets = new Set(); this.revokedBooks = new Set();
  }
  assetKey(asset, userId) { return JSON.stringify([userId, asset?.bucketId, asset?.objectPath]); }
  invalidate(book) {
    const source = book.cloudSource;
    if (!source) return;
    this.revokedBooks.add(JSON.stringify([source.userId,book.id]));
    for (const asset of [...(source.assets || []),source.publication,source.cover, ...(book.chapters || []).flatMap(chapter => chapter.cloudParts || [])].filter(Boolean)) {
      this.revokedAssets.add(this.assetKey(asset,source.userId));
    }
  }
  owner(userId) { if (!userId || this.getUser()?.id !== userId) throw Error('Connect the matching account to open this file.'); }
  async sign(asset) {
    if (/^https?:\/\//i.test(asset.objectPath)) return asset.objectPath;
    if (asset.bucketId.startsWith('s3:')) {
      const { data, error } = await this.client.functions.invoke('s3-media-url', { body: { objects: [{ bucketId: asset.bucketId, objectPath: asset.objectPath }] } });
      if (error) throw error;
      const url = data?.urls?.find(row => row.bucketId === asset.bucketId && row.objectPath === asset.objectPath)?.url;
      if (!url) throw Error('This file is still waiting for cloud publication.');
      return url;
    }
    const { data, error } = await this.client.storage.from(asset.bucketId).createSignedUrl(asset.objectPath, 3600);
    if (error) throw error;
    return data.signedUrl;
  }
  once(key, work) { if (!this.pending.has(key)) this.pending.set(key, work().finally(() => this.pending.delete(key))); return this.pending.get(key); }
  target(asset, userId) {
    const extension = path.extname(asset.objectPath).toLowerCase().split('?')[0];
    return path.join(this.directory, hash(userId), hash([asset.bucketId,asset.objectPath,asset.updatedAt]) + (/^\.[a-z0-9]{1,6}$/.test(extension) ? extension : '.bin'));
  }
  async streamChapter(book, index, position = 0) {
    const source = book.cloudSource; this.owner(source?.userId);
    if (this.revokedBooks.has(JSON.stringify([source.userId,book.id]))) throw Error('This title has been deleted.');
    const parts = book.chapters?.[index]?.cloudParts;
    if (!parts?.length) throw Error('The audio for this chapter has not been uploaded yet.');
    const timeline = []; let offset = 0;
    for (const part of parts) {
      const unit = source.units?.find(unit => unit.metadata?.objectPath === part.objectPath);
      const duration = Number(part.metadata?.durationMs || unit?.duration_ms || 900000) / 1000;
      const start = Number(part.metadata?.startMs ?? offset * 1000) / 1000;
      timeline.push({ part, start, end: start + duration }); offset = start + duration;
    }
    const selected = timeline.find(part => position < part.end) || timeline.at(-1);
    const target = this.target(selected.part,source.userId);
    const url = fs.existsSync(target) ? pathToFileURL(target).href : await this.sign(selected.part);
    this.owner(source.userId);
    if (this.revokedBooks.has(JSON.stringify([source.userId,book.id]))) throw Error('This title has been deleted.');
    // Cache one part while streaming; never wait for the whole book to download.
    void this.asset(selected.part,source.userId).catch(() => {});
    return { url, cloudStream: true, partStart: selected.start, partEnd: selected.end, hasNextPart: selected !== timeline.at(-1) };
  }
  async asset(asset, userId) {
    this.owner(userId);
    const available = () => { this.owner(userId); if (this.revokedAssets.has(this.assetKey(asset,userId))) throw Error('This title has been deleted.'); };
    available();
    if (!asset?.objectPath) throw Error('This file has not been uploaded yet.');
    const target = this.target(asset,userId);
    return this.once(target, async () => {
      this.owner(userId);
      if (fs.existsSync(target)) return target;
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      try {
        const url = await this.sign(asset); this.owner(userId);
        await this.download(url, target + '.download'); available();
        await fs.promises.rename(target + '.download', target);
        try { available(); } catch (error) { await fs.promises.unlink(target).catch(() => {}); throw error; }
        return target;
      } catch (error) { await fs.promises.unlink(target + '.download').catch(() => {}); throw error; }
    });
  }
  async chapter(book, index) {
    const source = book.cloudSource; this.owner(source?.userId);
    const available = () => { this.owner(source.userId); if (this.revokedBooks.has(JSON.stringify([source.userId,book.id]))) throw Error('This title has been deleted.'); };
    available();
    const parts = book.chapters?.[index]?.cloudParts;
    if (!parts?.length) throw Error('The audio for this chapter has not been uploaded yet.');
    if (parts.length === 1) return this.asset(parts[0], source.userId);
    const extension = parts.every(part => /\.mp3$/i.test(part.objectPath)) ? '.mp3' : '.m4a';
    const target = path.join(this.directory, hash(source.userId), 'chapters', hash([book.id, source.revision, index, parts]) + extension);
    return this.once(target, async () => {
      if (fs.existsSync(target)) return target;
      const files = [];
      for (const part of parts) files.push(await this.asset(part, source.userId));
      this.owner(source.userId); await fs.promises.mkdir(path.dirname(target), { recursive: true });
      const list = target + '.concat';
      await fs.promises.writeFile(list, files.map(file => "file '" + file.replaceAll('\\', '/').replaceAll("'", "'\\''") + "'").join('\n'));
      const temporary = target + '.download' + extension;
      try {
        await new Promise((resolve, reject) => {
          const child = spawn(this.ffmpeg, ['-hide_banner','-loglevel','error','-y','-f','concat','-safe','0','-i',list,'-c','copy',temporary], { windowsHide: true });
          let detail = ''; child.stderr.on('data', chunk => { detail = (detail + chunk).slice(-1000); });
          child.once('error', reject); child.once('close', code => code === 0 ? resolve() : reject(Error('Could not prepare this chapter: ' + detail)));
        });
        available(); await fs.promises.rename(temporary, target); return target;
      } finally { await fs.promises.unlink(list).catch(() => {}); await fs.promises.unlink(temporary).catch(() => {}); }
    });
  }
}
module.exports = { mergeCloudLibrary, cloudItemVisible, CloudMediaCache, assetRef };

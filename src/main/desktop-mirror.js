'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function fileIdentity(file) {
  if (!file) return null;
  try { const stat = fs.statSync(file); return [file, stat.size, stat.mtimeMs]; }
  catch { return [file, 'missing']; }
}

function desktopFingerprint(item, artwork = {}) {
  return crypto.createHash('sha256').update(JSON.stringify({
    contentResetAt: item.desktopContentResetAt,
    title: item.title, author: item.author, creator: item.creator, description: item.description,
    kind: item.mediaType || item.mediaKind, favorite: item.favorite,
    series: item.series, seriesOrder: item.seriesOrder, narrator: item.narrator, genres: item.genres, tags: item.tags,
    cover: fileIdentity(item.coverPath), epub: fileIdentity(item.epubPath),
    epubKey: item.epubKey, coverUrl: item.coverUrl, coverS3Key: item.coverS3Key,
    chapters: (item.chapters || []).map(chapter => ({ ...chapter,
      file: fileIdentity(chapter.filepath || chapter.localPath || (item.folderPath && chapter.filename ? path.join(item.folderPath, chapter.filename) : null)),
    })), artwork: Object.fromEntries(Object.entries(artwork).map(([slot, value]) => [slot, { local: fileIdentity(value.localPath), updatedAt: value.updatedAt }])),
  })).digest('hex');
}

// Persist observations before networking. Only IDs actually observed on this
// desktop can become removals; a partial installation never wipes cloud titles.
class DesktopMirror {
  constructor({ file, read, write, getUser, getItems, publish, remove, onError = () => {} }) {
    Object.assign(this, { file, read, write, getUser, getItems, publish, remove, onError });
    this.state = read(file, {});
    this.running = null;
  }
  observe() {
    const userId = this.getUser()?.id;
    if (!userId) return;
    const account = this.state[userId] ||= {};
    const items = this.getItems();
    for (const [id, { item, artwork }] of Object.entries(items)) {
      const fingerprint = desktopFingerprint(item, artwork);
      if (account[id]?.desired !== fingerprint) account[id] = { ...account[id], desired: fingerprint };
    }
    for (const id of Object.keys(account)) if (!items[id]) account[id].desired = null;
    this.write(this.file, this.state);
  }
  pending() {
    return Object.values(this.state[this.getUser()?.id] || {}).filter(row => row.desired !== row.published);
  }
  adoptRemote(ids = [], removed = []) {
    const userId = this.getUser()?.id;
    if (!userId) return;
    const account = this.state[userId] ||= {};
    const items = this.getItems();
    for (const id of ids) {
      if (!items[id]) continue;
      const fingerprint = desktopFingerprint(items[id].item, items[id].artwork);
      account[id] = { desired: fingerprint, published: fingerprint };
    }
    for (const id of removed) delete account[id];
    this.write(this.file, this.state);
  }
  flush() {
    this.observe();
    if (this.running) return this.running;
    const owner = this.getUser()?.id, attempted = new Map();
    this.running = Promise.resolve().then(async () => {
      // Drain edits made during an upload before declaring the library synced.
      // A failed revision is attempted once per flush, without a retry timer.
      while (owner && this.getUser()?.id === owner) {
        const account = this.state[owner] || {};
        if (!Object.entries(account).some(([id, row]) => row.desired !== row.published && attempted.get(id) !== row.desired)) break;
        await this.drain(attempted);
        this.observe();
      }
    }).finally(() => { this.running = null; });
    return this.running;
  }
  async drain(attempted = new Map()) {
    const userId = this.getUser()?.id;
    if (!userId) return;
    const account = this.state[userId];
    for (const [id, row] of Object.entries(account)) {
      if (this.getUser()?.id !== userId) return;
      if (row.desired === row.published) continue;
      const revision = row.desired;
      if (attempted.get(id) === revision) continue;
      attempted.set(id, revision);
      try {
        const result = revision === null ? await this.remove(id, userId) : await this.publish(id, userId);
        if (!result?.ok || result.skipped) throw Error(result?.error || 'Desktop changes are waiting to sync.');
        if (this.getUser()?.id !== userId) return;
        // Mark only the captured revision; edits made during upload remain dirty.
        if (account[id]) { account[id].published = revision; delete account[id].error; }
      } catch (error) { if (account[id]) account[id].error = error.message; this.onError(error, id); }
      this.write(this.file, this.state);
    }
  }
}
module.exports = { DesktopMirror, desktopFingerprint };

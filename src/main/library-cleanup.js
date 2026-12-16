'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const inside = (root, target) => { const relative = path.relative(path.resolve(root), path.resolve(target)); return relative && !relative.startsWith('..') && !path.isAbsolute(relative); };
const sourceFiles = item => [item.epubPath, item.coverPath, ...(item.chapters || []).flatMap(chapter => [
  chapter.filepath, chapter.localPath, item.folderPath && chapter.filename ? path.join(item.folderPath, chapter.filename) : null,
])].filter(Boolean);

// Delete recorded source files individually. Imported folders can contain
// unrelated files, so recursive deletion is restricted to app-owned subtrees.
function cleanupLibraryFiles({ directory, mediaId, userId, item = {}, artwork = {}, others = [] }) {
  if (!mediaId || /[\\/]/.test(mediaId) || mediaId === '.' || mediaId === '..') throw Error('Invalid library identity.');
  const protectedFiles = new Set(others.flatMap(sourceFiles).map(file => path.resolve(file).toLowerCase()));
  const files = new Set([...sourceFiles(item), ...Object.values(artwork).map(row => row.localPath).filter(Boolean)]);
  const failures = [];
  const remove = (target, recursive = false) => {
    try {
      if (!target || protectedFiles.has(path.resolve(target).toLowerCase())) return;
      if (fs.existsSync(target)) fs.rmSync(target, { recursive, force: true });
    } catch (error) { failures.push(`${target}: ${error.message}`); }
  };
  for (const file of files) remove(file);
  for (const rootName of ['library', 'Downloads', 'audio-publish-cache', 'manhwa-library', 'manhwa-cache']) {
    const root = path.join(directory, rootName), target = path.join(root, mediaId);
    if (inside(root, target) && ![...protectedFiles].some(file => inside(target, file))) remove(target, true);
  }
  for (const [rootName, suffix] of [['epubs','.epub'],['epub-cache','.json'],['catalog-covers','.jpg'],['manhwa-covers','.jpg']]) remove(path.join(directory, rootName, mediaId + suffix));
  const source = item.cloudSource;
  if (source && source.userId === userId) {
    const root = path.join(directory, 'synced-media', hash(userId));
    const assets = [...(source.assets || []), source.publication, source.cover].filter(Boolean);
    for (const asset of assets) {
      const extension = path.extname(asset.objectPath).toLowerCase().split('?')[0];
      const target = path.join(root, hash([asset.bucketId,asset.objectPath,asset.updatedAt]) + (/^\.[a-z0-9]{1,6}$/.test(extension) ? extension : '.bin'));
      remove(target); remove(target + '.download');
    }
    for (const [index, chapter] of (item.chapters || []).entries()) if (chapter.cloudParts?.length > 1) {
      const extension = chapter.cloudParts.every(part => /\.mp3$/i.test(part.objectPath)) ? '.mp3' : '.m4a';
      remove(path.join(root,'chapters', hash([mediaId,source.revision,index,chapter.cloudParts]) + extension));
    }
  }
  if (failures.length) throw Error(failures.join('\n'));
}
module.exports = { cleanupLibraryFiles };

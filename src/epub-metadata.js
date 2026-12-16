'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const JSZip = require('jszip');
const { DOMParser } = require('@xmldom/xmldom');

// Read package metadata without executing publication content or extracting ZIP paths.
async function previewEpub(sourcePath, cacheDir) {
  if (path.extname(sourcePath).toLowerCase() !== '.epub') throw new Error('Choose an EPUB file.');
  const zip = await JSZip.loadAsync(await fs.promises.readFile(sourcePath));
  const parse = text => new DOMParser().parseFromString(text, 'application/xml');
  const container = zip.file('META-INF/container.xml');
  if (!container) throw new Error('This file is missing its EPUB container.');
  const roots = parse(await container.async('string')).getElementsByTagName('rootfile');
  const opfPath = roots[0]?.getAttribute('full-path');
  const entry = opfPath && zip.file(opfPath);
  if (!entry) throw new Error('This EPUB is missing its package metadata.');
  const doc = parse(await entry.async('string'));
  const tags = name => Array.from(doc.getElementsByTagName('*')).filter(el => el.localName === name);
  const title = tags('title')[0]?.textContent?.trim() || path.basename(sourcePath, '.epub');
  const author = tags('creator').map(el => el.textContent.trim()).filter(Boolean).join(', ');
  const coverId = tags('meta').find(el => el.getAttribute('name') === 'cover')?.getAttribute('content');
  const cover = tags('item').find(el => el.getAttribute('properties').split(/\s+/).includes('cover-image'))
    || tags('item').find(el => coverId && el.getAttribute('id') === coverId);
  let coverPath = null;
  if (cover) {
    const href = decodeURIComponent(cover.getAttribute('href'));
    const image = zip.file(path.posix.normalize(path.posix.join(path.posix.dirname(opfPath), href)));
    const extension = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }[cover.getAttribute('media-type')];
    if (image && extension) {
      const data = await image.async('nodebuffer');
      if (data.length <= 20 * 1024 * 1024) {
        await fs.promises.mkdir(cacheDir, { recursive: true });
        coverPath = path.join(cacheDir, crypto.createHash('sha256').update(data).digest('hex') + extension);
        await fs.promises.writeFile(coverPath, data);
      }
    }
  }
  return { title, author, coverPath, chapterCount: tags('itemref').length };
}

module.exports = { previewEpub };

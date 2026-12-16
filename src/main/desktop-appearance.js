'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');

// Publish a phone-sized derivative; local Windows paths never enter preferences.
async function publishDesktopAppearance(snapshot, { userId, directory, upload, published = {} }) {
  const themes = {};
  for (const mode of ['nocturne', 'ethereal']) {
    const theme = snapshot.themes[mode];
    let background = null;
    if (theme.file) {
      const bytes = await sharp(theme.file).autoOrient().resize({ width: 2560, height: 2560, fit: 'inside', withoutEnlargement: true }).webp({ quality: 94 }).toBuffer();
      const hash = crypto.createHash('sha256').update(bytes).digest('hex');
      const key = `${userId}/appearance/${hash}.webp`;
      if (!published[key]) {
        fs.mkdirSync(directory, { recursive: true });
        const file = path.join(directory, `mobile-${hash}.webp`);
        await fs.promises.writeFile(file, bytes);
        const result = await upload(file, key, 'image/webp');
        published[key] = { objectPath: key, bucketId: result.bucketId };
      }
      background = published[key];
    }
    themes[mode] = { background, tokens: theme.tokens || null, position: theme.position || { x: 50, y: 50 } };
  }
  return { version: 1, mode: snapshot.mode, themes };
}
module.exports = { publishDesktopAppearance };

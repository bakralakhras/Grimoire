const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
sharp.cache(false);
const { publishDesktopAppearance } = require('../src/main/desktop-appearance');
const { mergeFlushedQueue } = require('../src/main/sync-queue-merge');

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-appearance-'));
  try {
    const file = path.join(directory, 'original.png');
    await sharp({ create: { width: 3000, height: 1700, channels: 3, background: '#31445c' } }).png().toFile(file);
    const published = {};
    let uploads = 0;
    const options = { userId: 'owner', directory, published, upload: async (local, key, mime) => {
      assert(key.startsWith('owner/appearance/'));
      assert.equal(mime, 'image/webp');
      assert.equal((await sharp(local).metadata()).width, 2560);
      uploads++; return { bucketId: 's3:test' };
    } };
    const snapshot = { mode: 'nocturne', themes: { nocturne: { file, tokens: { '--design-accent': '#789abc' }, position: { x: 15, y: 70 } }, ethereal: { file: null } } };
    const cloud = await publishDesktopAppearance(snapshot, options);
    assert.equal(cloud.mode, 'nocturne');
    assert.equal(cloud.themes.nocturne.tokens['--design-accent'], '#789abc');
    assert.deepEqual(cloud.themes.nocturne.position, { x: 15, y: 70 });
    assert(!JSON.stringify(cloud).includes(directory), 'Never send desktop paths to the phone');
    await publishDesktopAppearance(snapshot, options);
    assert.equal(uploads, 1, 'Unchanged backgrounds must not upload repeatedly');
    await publishDesktopAppearance(snapshot, { ...options, userId: 'other', upload: async () => { uploads++; return { bucketId: 's3:test' }; } });
    assert.equal(uploads, 2, 'A different account needs its own object');
    const old = { operationId: 'old', key: 'appearance' }, next = { operationId: 'new', key: 'appearance' }, other = { operationId: 'progress', key: 'progress' };
    const key = op => op.key;
    assert.deepEqual(mergeFlushedQueue([old], [old], [old, next, other], key), [next, other]);
    assert.deepEqual(mergeFlushedQueue([old], [], [old, other], key), [other]);
    assert.deepEqual(mergeFlushedQueue([old], [old], [], key), []);
    console.log('Appearance derivatives, palette/position, private paths, upload deduplication, account isolation, and concurrent queue edits passed.');
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const sharp = require('sharp');
const crc32 = require('jszip/lib/crc32');
const { BackgroundStore, runImageJob, MAX_BYTES } = require('../src/main/background-store');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-background-store-'));
  const directory = path.join(root, 'home-backgrounds'), configPath = path.join(root, 'home-backgrounds.json');
  let jobs = 0;
  const options = { directory, configPath, runJob: data => { jobs++; return runImageJob(data); } };
  let store = new BackgroundStore(options);
  const fileCount = () => fs.readdirSync(directory).length;
  const set = (imageData, theme = 'nocturne', filename = 'source.png') => store.set({ theme, imageData, filename });
  try {
    // Fine edges and non-16:9 content must survive import without another crop,
    // downsample, sharpen, or lossy encode.
    const source = await sharp(Buffer.from('<svg width="3840" height="2400"><defs><pattern id="p" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="#25446a"/><path d="M0 0L16 16M16 0L0 16" stroke="#e9d9b3" stroke-width="1"/></pattern></defs><rect width="3840" height="2400" fill="url(#p)"/></svg>')).jpeg({ quality: 96 }).toBuffer();
    const first = (await set(source, 'nocturne', 'fine-detail.jpg')).backgrounds;
    const original = fileURLToPath(first.originals.nocturne), display = fileURLToPath(first.nocturne);
    assert.deepEqual(fs.readFileSync(original), source, 'Keep the actual original bytes');
    assert.deepEqual(await sharp(display).removeAlpha().raw().toBuffer(), await sharp(source).removeAlpha().raw().toBuffer(), 'Native-resolution display pixels must equal the decoded original');
    assert.equal((await sharp(display).metadata()).format, 'png');
    assert.equal(first.layout.nocturne.width, 3840); assert.equal(first.layout.nocturne.height, 2400);
    assert.equal(first.layout.nocturne.framed, false);
    const count = jobs;
    const framed = (await store.updateLayout({ theme: 'nocturne', fit: 'landscape', x: 13, y: 91, shade: .15 })).backgrounds;
    assert.equal(jobs, count, 'Changing crop, fit, or shading must not decode or resample the image');
    assert.equal(framed.nocturne, first.nocturne);
    assert.equal(framed.layout.nocturne.x, 13);
    store = new BackgroundStore(options);
    assert.equal((await store.get()).layout.nocturne.shade, .15, 'Shading and placement survive restart');

    const before = fs.readFileSync(configPath), beforeFiles = fileCount();
    const invalid = [Buffer.from('not an image'), Buffer.from('<svg width="10" height="10"><script>alert(1)</script></svg>'), Buffer.from([255, 216, 255, 0, 1, 2])];
    for (const bytes of invalid) await assert.rejects(set(bytes), /could not be opened|processor/i);
    await assert.rejects(set(Buffer.alloc(MAX_BYTES + 1)), /50 MB/);
    await assert.rejects(set(source, 'nocturne', '../escape.png'), /JPG/);
    await assert.rejects(set(source, '__proto__'), /valid theme/);
    await assert.rejects(store.updateLayout({ theme: 'nocturne', x: NaN }), /valid background/);
    await assert.rejects(store.updateLayout({ theme: 'nocturne', shade: 1 }), /valid background/);
    assert.deepEqual(fs.readFileSync(configPath), before, 'Invalid files/settings leave the working background untouched');
    assert.equal(fileCount(), beforeFiles, 'Failed imports leave no staged files');

    const bomb = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#112233' } }).png().toBuffer();
    bomb.writeUInt32BE(100000, 16); bomb.writeUInt32BE(100000, 20); bomb.writeUInt32BE(crc32(bomb.subarray(12, 29)) >>> 0, 29);
    await assert.rejects(set(bomb), /megapixels|dimensions|could not be opened/);
    assert.deepEqual(fs.readFileSync(configPath), before);
    assert.equal(fileCount(), beforeFiles);

    const small = await sharp({ create: { width: 300, height: 500, channels: 3, background: '#457e61' } }).png().toBuffer();
    const failing = new BackgroundStore({ ...options, commit: async () => { throw new Error('simulated disk full'); } });
    await assert.rejects(failing.set({ theme: 'nocturne', imageData: small, filename: 'new.png' }), /disk full/);
    await assert.rejects(failing.updateLayout({ theme: 'nocturne', quality: '2x' }), /disk full/);
    assert.deepEqual(fs.readFileSync(configPath), before, 'A failed commit must retain the old manifest');
    assert.equal(fileCount(), beforeFiles, 'A failed commit must remove only uncommitted assets');
    assert.equal(fs.existsSync(display), true);
    const timingOut = new BackgroundStore({ directory, configPath, runJob: data => runImageJob(data, { timeoutMs: 1 }) });
    await assert.rejects(timingOut.set({ theme: 'nocturne', imageData: small, filename: 'timeout.png' }), /too long/);
    assert.deepEqual(fs.readFileSync(configPath), before);
    assert.equal(fileCount(), beforeFiles, 'An interrupted processor must release its files and leave the old image usable');
    const incomplete = new BackgroundStore({ directory, configPath, runJob: async data => { fs.writeFileSync(data.asset, ''); throw new Error('interrupted output'); } });
    await assert.rejects(incomplete.set({ theme: 'nocturne', imageData: small, filename: 'incomplete.png' }), /interrupted/);
    assert.equal(fileCount(), beforeFiles, 'Zero-byte partial outputs must also be removed');

    const oriented = await sharp({ create: { width: 600, height: 400, channels: 3, background: '#39537b' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const second = (await set(oriented, 'ethereal', 'phone.jpg')).backgrounds;
    const orientedMeta = await sharp(fileURLToPath(second.ethereal)).metadata();
    assert.equal(orientedMeta.width, 400); assert.equal(orientedMeta.height, 600);
    assert.equal(orientedMeta.exif, undefined); assert.equal(orientedMeta.orientation, undefined);
    assert.ok(orientedMeta.icc, 'Use an explicit display color profile without EXIF location metadata');
    assert.equal((await store.get()).nocturne, first.nocturne, 'The other theme must remain intact');

    // Concurrent theme/position/mode changes serialize into one durable state.
    await Promise.all([store.updateLayout({ theme: 'nocturne', x: 22 }), store.appearance({ theme: 'ethereal', enabled: true }), store.get('ethereal')]);
    const current = store.read();
    assert.equal(current.layout.nocturne.x, 22); assert.equal(current.appearance.ethereal.enabled, true); assert.equal(current.mode, 'ethereal');
    const queued = [store.get(), store.get(), store.get()];
    await assert.rejects(store.get(), /in progress/);
    await Promise.all(queued);
    const low = (await set(small)).backgrounds;
    assert.equal(low.layout.nocturne.width, 300); assert.equal(low.layout.nocturne.height, 500, 'Original quality must not silently invent 1080p/4K pixels');
    const enlarged = (await store.updateLayout({ theme: 'nocturne', quality: '4k' })).backgrounds;
    assert.equal(Math.max(enlarged.layout.nocturne.width, enlarged.layout.nocturne.height), 3840);
    assert.ok(enlarged.layout.nocturne.scale > 1);
    assert.deepEqual(fs.readFileSync(fileURLToPath(enlarged.originals.nocturne)), small);
    const other = enlarged.ethereal;
    await store.set({ theme: 'nocturne', reset: true });
    assert.equal((await store.get()).nocturne, null); assert.equal((await store.get()).ethereal, other);

    const foreign = path.join(root, 'outside.png'); fs.writeFileSync(foreign, small);
    fs.writeFileSync(configPath, JSON.stringify({ nocturne: foreign }));
    assert.equal((await store.get()).nocturne, null, 'A tampered manifest cannot expose an arbitrary file');
    await store.set({ theme: 'nocturne', reset: true });
    assert.deepEqual(fs.readFileSync(foreign), small, 'Cleanup cannot delete a file outside managed storage');

    // Old installations migrate from their untouched source, not a blurry,
    // permanently cropped intermediate.
    const legacy = path.join(directory, 'nocturne-legacy.png'); fs.writeFileSync(legacy, small);
    const oldRender = path.join(directory, 'nocturne-layout-old.png'); fs.writeFileSync(oldRender, small);
    fs.writeFileSync(configPath, JSON.stringify({ nocturne: legacy, layout: { nocturne: { fit: 'cover', x: 12, y: 80, quality: '4x', rendered: oldRender } } }));
    const migrated = await store.get();
    assert.equal(migrated.layout.nocturne.width, 300); assert.equal(migrated.layout.nocturne.height, 500);
    assert.equal(migrated.layout.nocturne.quality, 'auto', 'Old crop enlargement must migrate to original detail');
    assert.equal(migrated.layout.nocturne.y, 80); assert.equal(fs.existsSync(legacy), true); assert.equal(fs.existsSync(oldRender), false);
    fs.writeFileSync(fileURLToPath(migrated.nocturne), 'damaged derivative');
    const recovered = await store.get();
    assert.notEqual(recovered.nocturne, migrated.nocturne);
    assert.deepEqual(await sharp(fileURLToPath(recovered.nocturne)).raw().toBuffer(), await sharp(small).raw().toBuffer(), 'A damaged derivative is rebuilt from the original');
    console.log('Background store: native pixels, original bytes, EXIF/color handling, cheap framing, restart/migration, invalid files, pixel bombs, commit rollback, concurrency, theme isolation, bounded enlargement, and safe cleanup passed.');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });

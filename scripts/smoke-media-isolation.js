const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright');
const { inferMediaKind, artworkPath } = require('../src/media-contract');
const { SanctumSync, normalizeProgressOperation } = require('../src/main/sanctum-sync');

(async () => {
  assert.equal(inferMediaKind({ mediaType: 'audiobook', chapters: [], hasEpub: true }), 'audiobook');
  assert.equal(inferMediaKind({ mediaType: 'book', chapters: [{ filename: 'companion.mp3' }] }), 'book');
  assert.equal(inferMediaKind({ hasEpub: true, chapters: [{ filepath: 'audio.mp3' }] }), 'audiobook');
  assert.equal(artworkPath({ coverPath: 'cover.jpg' }, 'shelf'), null);
  assert.equal(artworkPath({ coverPath: 'cover.jpg', artwork: { gallery: { localPath: 'gallery.jpg' } } }, 'list'), 'cover.jpg');
  const writes = [];
  const sync = new SanctumSync({ getUser: () => ({ id: 'user' }), getLocalMedia: () => ({ mediaType: 'book' }),
    supabase: { from: () => ({ select() { return this; }, eq() { return this; },
      maybeSingle: async () => ({ data: { id: 'same-id', kind: 'audiobook' } }),
      insert: async value => { writes.push(value); return {}; } }) } });
  assert.equal(sync.normalizeOperation({ bookId: 'book', rating: 3 }).mediaKind, 'book');
  await assert.rejects(sync.ensureMediaAndLibrary(sync.normalizeOperation({ bookId: 'same-id' })), /cannot be reused/);
  assert.equal(writes.length, 0);
  assert.equal(normalizeProgressOperation({ mediaId: 'book', coverPath: 'C:\\covers\\one.jpg' }).coverPath, null);
  const bulkWrites = [];
  const bulk = new SanctumSync({ getUser: () => ({ id: 'user' }),
    supabase: { from: () => ({ select() { return this; }, in: async () => ({ data: [] }),
      insert: async value => { bulkWrites.push(value); return {}; } }) } });
  bulk.probe = async () => true;
  await assert.rejects(bulk.pushLibraryItems([
    { mediaId: 'reused', mediaKind: 'book' }, { mediaId: 'reused', mediaKind: 'audiobook' },
  ]), /cannot be reused/);
  assert.equal(bulkWrites.length, 0);

  const root = path.resolve(__dirname, '..');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-media-isolation-'));
  const fixtureCover = path.join(root, 'assets', 'no-cover.jpg');
  const book = { id: 'book', title: 'Same title', author: 'Same author', mediaType: 'book', hasEpub: true, chapters: [], coverPath: fixtureCover };
  const audio = { id: 'audio', title: 'Same title', author: 'Same author', mediaType: 'audiobook', chapters: [], coverPath: fixtureCover };
  const panels = { id: 'panels', title: 'Same title', mediaType: 'manhwa', chapters: [], coverPath: fixtureCover };
  fs.writeFileSync(path.join(profile, 'sanctum-data.json'), JSON.stringify({ books: { book, audio }, manhwa: { panels },
    collections: { mixed: { id: 'mixed', name: 'Mixed legacy collection', bookIds: ['book', 'audio'] } } }));
  const env = { ...process.env, SANCTUM_TEST_USER_DATA: profile }; delete env.ELECTRON_RUN_AS_NODE;
  let app;
  try {
    app = await _electron.launch({ args: [root], env });
    const page = await app.firstWindow();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.waitForSelector('#design-nav');
    await page.locator('#design-nav [data-nav="books"]').click();
    assert.equal(await page.locator('#design-library-books .library-card').count(), 1);
    const merged = await page.evaluate(() => mergeVisibleLibraryBooks(
      [{ id: 'b', mediaType: 'book', title: 'Same title', author: 'Same author' }],
      [{ id: 'a', mediaType: 'audiobook', title: 'Same title', author: 'Same author', isCatalog: true }],
    ));
    assert.equal(merged.length, 2);
    const collections = await page.evaluate(() => api.collections.getAll());
    assert.equal(collections.length, 2);
    assert.deepEqual(collections.map(c => c.mediaKind).sort(), ['audiobook', 'book']);
    const bookCollection = collections.find(c => c.mediaKind === 'book');
    const invalid = await page.evaluate(id => api.collections.updateBooks({ collectionId: id, bookIds: ['audio'] }), bookCollection.id);
    assert.match(invalid.error, /only their own media type/);
    await page.locator('#design-toolbar-books [data-view]').selectOption('shelf');
    assert.equal(await page.locator('.archive-spine-cover').count(), 0);
    await page.locator('.archive-spine').click({ button: 'right' });
    await page.locator('#ctx-set-cover').click();
    assert.equal(await page.locator('#design-artwork-slot').inputValue(), 'shelf');
    await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, fixtureCover);
    await page.locator('#design-artwork-choose').click();
    await page.waitForFunction(() => document.getElementById('design-artwork-status').textContent === 'Image saved.');
    assert.equal(await page.locator('.archive-spine-cover').count(), 1);
    let items = await page.evaluate(() => api.getLibrary());
    assert.equal(items.find(i => i.id === 'book').coverPath, fixtureCover);
    assert.ok(items.find(i => i.id === 'book').artwork.shelf.localPath);
    assert.deepEqual(items.find(i => i.id === 'audio').artwork, {});
    await page.locator('#design-artwork-reset').click();
    await page.waitForFunction(() => !document.querySelector('.archive-spine-cover'));
    await page.keyboard.press('Escape');
    await page.locator('#design-nav [data-nav="audiobooks"]').click();
    assert.equal(await page.locator('#design-library-audiobooks .library-card').count(), 1);
    await page.evaluate(() => SanctumDesign.editArtwork('audiobooks', S.books.find(b => b.id === 'audio')));
    await page.locator('#design-artwork-slot').selectOption('list');
    await page.locator('#design-artwork-choose').click();
    await page.waitForFunction(() => document.getElementById('design-artwork-status').textContent === 'Image saved.');
    const imageSlots = await page.evaluate(() => { const a = S.books.find(b => b.id === 'audio'); return { list: mediaArtworkUrl(a, 'list'), gallery: mediaArtworkUrl(a, 'gallery'), cover: mediaArtworkUrl(a) }; });
    assert.notEqual(imageSlots.list, imageSlots.cover);
    assert.equal(imageSlots.gallery, imageSlots.cover);
    await page.keyboard.press('Escape');
    await page.locator('#design-nav [data-nav="manhwa"]').click();
    assert.equal(await page.locator('#design-library-manhwa .library-card').count(), 1);
    assert.deepEqual(errors, []);
    await app.close(); app = null;
    const saved = JSON.parse(fs.readFileSync(path.join(profile, 'sanctum-data.json'), 'utf8'));
    assert.equal(saved.artwork.local.book.shelf.localPath, null);
    assert.ok(saved.artwork.local.audio.list.localPath);
    assert.equal(saved.books.book.coverPath, fixtureCover);
    console.log('Media isolation passed: same-name formats, chapterless audio, scoped collections, shelf/list editing, reset, and persistence.');
  } finally {
    await app?.close();
    // Only this test's verified temporary profile is removed.
    if (path.dirname(profile) === os.tmpdir() && path.basename(profile).startsWith('sanctum-media-isolation-')) fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

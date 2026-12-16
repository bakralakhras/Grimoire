const { _electron: electron } = require('playwright');
const JSZip = require('jszip');
const fs = require('fs');
const os = require('os');
const path = require('path');

const launchEnv = { ...process.env };
delete launchEnv.ELECTRON_RUN_AS_NODE;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-search-'));
launchEnv.SANCTUM_TEST_USER_DATA = profile;
const testEpub = path.join(profile, 'search-volume.epub');
fs.writeFileSync(path.join(profile, 'sanctum-data.json'), JSON.stringify({
  books: {
    lordlife: {
      id: 'lordlife',
      title: 'In This Life, I Will Be The Lord',
      author: 'Roah Kim',
      series: 'Florentia',
      tags: ['reincarnation'],
      hasEpub: true,
      epubPath: testEpub,
      epubFileSize: 4096,
      addedAt: '2026-06-30T00:00:00.000Z',
    },
    dune: {
      id: 'dune',
      title: 'Dune Messiah',
      author: 'Frank Herbert',
      series: 'Dune Chronicles',
      tags: ['science fiction'],
      hasEpub: true,
      epubFileSize: 2048,
      addedAt: '2026-07-01T00:00:00.000Z',
    },
    creme: {
      id: 'creme',
      title: 'Crème Brûlée Archive',
      author: 'Anaïs Nin',
      series: 'Café Letters',
      tags: ['memoir'],
      hasEpub: true,
      epubFileSize: 1024,
      addedAt: '2026-07-02T00:00:00.000Z',
    },
    kings: {
      id: 'kings',
      title: 'The Way of Kings',
      author: 'Brandon Sanderson',
      series: 'The Stormlight Archive',
      tags: ['epic fantasy'],
      hasEpub: true,
      epubFileSize: 4096,
      addedAt: '2026-07-03T00:00:00.000Z',
    },
  },
  playback: {},
  bookmarks: {},
  cloudBooks: {},
  collections: {},
  manhwa: {
    ghost: {
      id: 'ghost',
      title: 'Even If I Fall Into a Ghost Story, I Still Have to Go to Work',
      author: 'Nozo',
      artist: 'Mango',
      source: 'suwayomi',
      sourceLabel: 'Comix',
      alternativeTitles: ['Got Dropped into a Ghost Story, Still Gotta Work'],
      tags: ['horror', 'office'],
      chapters: [
        { id: 'ghost-1', number: 1, title: 'Chapter 1', downloaded: false },
        { id: 'ghost-2', number: 2, title: 'Chapter 2', downloaded: false },
      ],
      addedAt: '2026-07-03T00:00:00.000Z',
    },
    solo: {
      id: 'solo',
      title: 'Solo Leveling',
      author: 'Chugong',
      source: 'mangadex',
      sourceLabel: 'MangaDex',
      alternativeTitles: ['I Alone Level Up'],
      tags: ['action'],
      chapters: [{ id: 'solo-1', number: 1, title: 'Chapter 1', downloaded: false }],
      addedAt: '2026-07-04T00:00:00.000Z',
    },
  },
}, null, 2));

(async () => {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', `<?xml version="1.0"?>
    <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
      <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
    </container>`);
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?>
    <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
        <dc:identifier id="id">sanctum-search-fixture</dc:identifier>
        <dc:title>In This Life, I Will Be The Lord</dc:title>
        <dc:language>en</dc:language>
      </metadata>
      <manifest>
        <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
        <item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/>
      </manifest>
      <spine><itemref idref="chapter"/></spine>
    </package>`);
  zip.file('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="UTF-8"?>
    <html xmlns="http://www.w3.org/1999/xhtml"><body><nav xmlns:epub="http://www.idpf.org/2007/ops" epub:type="toc">
      <ol><li><a href="chapter.xhtml">The Return</a></li></ol>
    </nav></body></html>`);
  zip.file('OEBPS/chapter.xhtml', `<?xml version="1.0" encoding="UTF-8"?>
    <html xmlns="http://www.w3.org/1999/xhtml"><head><title>The Return</title></head><body>
      <h1>The Return</h1><p>Florentia returned to the old estate carrying a secret only she remembered.</p>
      <p>The family archive waited beneath the quiet northern tower.</p>
    </body></html>`);
  fs.writeFileSync(testEpub, await zip.generateAsync({
    type: 'nodebuffer',
    mimeType: 'application/epub+zip',
  }));

  const failures = [];
  const app = await electron.launch({
    args: [path.resolve(__dirname, '..')],
    env: launchEnv,
  });
  const page = await app.firstWindow();
  page.on('pageerror', error => failures.push(`page: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') failures.push(`console: ${message.text()}`);
  });
  page.on('dialog', async dialog => {
    failures.push(`unexpected dialog: ${dialog.message()}`);
    await dialog.dismiss().catch(() => {});
  });

  const state = {};
  try {
    await page.waitForLoadState('domcontentloaded');

    // A single click enters the Archive.
    await page.locator('.realm-tab[data-media="books"]').click();
    await page.locator('#archive-realm:not(.hidden)').waitFor({ timeout: 10_000 });
    await page.waitForFunction(() => document.querySelectorAll('#archive-shelves .archive-spine').length === 4);

    await page.keyboard.press('Control+K');
    state.archiveFocused = await page.locator('#archive-local-search-input').evaluate(
      input => input === document.activeElement,
    );
    await page.locator('#archive-local-search-input').fill('stormlight brandon');
    state.archiveMultiTokenCount = await page.locator('#archive-shelves .archive-spine').count();
    state.archiveMultiTokenLabel = await page.locator('#archive-local-search-count').textContent();
    await page.locator('#archive-local-search-input').fill('creme brulee');
    state.archiveAccentCount = await page.locator('#archive-shelves .archive-spine').count();
    await page.keyboard.press('Escape');
    state.archiveClearedCount = await page.locator('#archive-shelves .archive-spine').count();
    await page.keyboard.press('Escape');
    state.archiveSearchClosed = await page.locator('#archive-local-search').evaluate(
      panel => panel.classList.contains('hidden'),
    );

    await page.keyboard.press('Control+K');
    await page.locator('#archive-local-search-input').fill('this life lord');
    const readableSpine = page.locator('#archive-shelves .archive-spine').first();
    await readableSpine.click();
    await readableSpine.click();
    await page.locator('#reading-chamber:not(.hidden)').waitFor({ timeout: 15_000 });
    await page.keyboard.press('Control+F');
    await page.waitForFunction(
      () => document.activeElement === document.getElementById('reading-search-input'),
    );
    state.readerSearchFocused = await page.locator('#reading-search-input').evaluate(
      input => input === document.activeElement,
    );
    await page.locator('#reading-search-input').fill('Florentia');
    await page.waitForFunction(
      () => /PASSAGES FOUND$/.test(document.getElementById('reading-search-status')?.textContent || ''),
      null,
      { timeout: 15_000 },
    );
    state.readerSearchStatus = await page.locator('#reading-search-status').textContent();
    state.readerSearchResultCount = await page.locator('#reading-search-results button').count();
    await page.locator('#reading-search-mode').selectOption('whole');
    await page.waitForFunction(
      () => /PASSAGES FOUND$/.test(document.getElementById('reading-search-status')?.textContent || ''),
      null,
      { timeout: 15_000 },
    );
    state.readerWholeWordCount = await page.locator('#reading-search-results button').count();
    await page.keyboard.press('Escape');
    state.readerSearchClosed = await page.locator('#reading-search').evaluate(
      panel => panel.classList.contains('hidden'),
    );
    await page.locator('#reading-back').click();

    await page.locator('#archive-home').click();
    await page.locator('#sanctum-gateway:not(.hidden)').waitFor({ timeout: 5_000 });

    // A single click enters the Panels.
    await page.locator('.realm-tab[data-media="manhwa"]').click();
    await page.locator('#manhwa-realm:not(.hidden)').waitFor({ timeout: 10_000 });
    await page.waitForFunction(() => document.querySelectorAll('#manhwa-wall .case').length === 2);

    await page.keyboard.press('Control+K');
    await page.waitForFunction(
      () => document.activeElement === document.getElementById('manhwa-local-search-input'),
    );
    state.panelsFocused = await page.locator('#manhwa-local-search-input').evaluate(
      input => input === document.activeElement,
    );
    await page.locator('#manhwa-local-search-input').fill('dropped work');
    state.panelsAliasCount = await page.locator('#manhwa-wall .case').count();
    state.panelsAliasLabel = await page.locator('#manhwa-local-search-count').textContent();
    await page.locator('#manhwa-local-search-input').fill('comix horror');
    state.panelsMetadataCount = await page.locator('#manhwa-wall .case').count();
    await page.locator('#manhwa-local-search-input').fill('missing title');
    state.panelsEmptyVisible = await page.locator('#manhwa-empty').isVisible();
    state.panelsEmptyHeading = await page.locator('#manhwa-empty h2').textContent();
    await page.locator('#manhwa-local-search-clear').click();
    state.panelsClearedCount = await page.locator('#manhwa-wall .case').count();

    await page.evaluate(() => {
      document.getElementById('manhwa-realm').classList.add('hidden');
      document.getElementById('body').classList.remove('hidden');
      showView('library');
    });
    await page.keyboard.press('Control+K');
    state.libraryFocused = await page.locator('#search-input').evaluate(
      input => input === document.activeElement,
    );
    await page.locator('#search-input').fill('stormlight brandon');
    state.libraryMultiTokenCount = await page.locator('#book-grid .book-card').count();
    await page.locator('#nav-catalog').click();
    await page.keyboard.press('Control+K');
    state.catalogFocused = await page.locator('#catalog-search-input').evaluate(
      input => input === document.activeElement,
    );

    state.normalizationScore = await page.evaluate(
      () => searchRecordScore(['Crème Brûlée', 'Anaïs Nin'], 'creme brulee'),
    );
  } catch (error) {
    state.stepError = error.message;
  }

  const assertions = {
    archiveFocused: state.archiveFocused === true,
    archiveMultiToken: state.archiveMultiTokenCount === 1 && state.archiveMultiTokenLabel === '01 FOUND',
    archiveAccent: state.archiveAccentCount === 1,
    archiveEscape: state.archiveClearedCount === 4 && state.archiveSearchClosed === true,
    readerSearch: state.readerSearchFocused === true
      && state.readerSearchResultCount > 0
      && state.readerWholeWordCount > 0
      && state.readerSearchClosed === true,
    panelsFocused: state.panelsFocused === true,
    panelsAlias: state.panelsAliasCount === 1 && state.panelsAliasLabel === '01 FOUND',
    panelsMetadata: state.panelsMetadataCount === 1,
    panelsEmpty: state.panelsEmptyVisible === true && state.panelsEmptyHeading === 'No matching panels.',
    panelsClear: state.panelsClearedCount === 2,
    librarySearch: state.libraryFocused === true && state.libraryMultiTokenCount === 1,
    catalogShortcut: state.catalogFocused === true,
    normalized: Number(state.normalizationScore) > 0,
  };
  console.log(JSON.stringify({ state, assertions, failures }, null, 2));
  await page.screenshot({ path: path.join(profile, 'search-smoke.png') }).catch(() => {});
  await app.close().catch(() => {});
  fs.rmSync(profile, { recursive: true, force: true });
  if (state.stepError || failures.length || Object.values(assertions).some(value => !value)) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  fs.rmSync(profile, { recursive: true, force: true });
  process.exitCode = 1;
});

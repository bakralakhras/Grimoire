'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const JSZip = require('jszip');
const { chromium } = require('playwright');

const workspace = path.resolve(__dirname, '..');
const root = process.env.SANCTUM_READER_APP_DIR ? path.resolve(process.env.SANCTUM_READER_APP_DIR) : workspace;
const output = path.join(workspace, 'dist', root === workspace ? 'novel-reader' : 'novel-reader-release');
fs.mkdirSync(output, { recursive: true });

async function fixtureEpub() {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const titles = ['The City Beneath the Rain', 'A Door Left Open', 'The Last Light'];
  zip.file('OEBPS/content.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">novel-reader-fixture</dc:identifier><dc:title>The Rainkeeper</dc:title><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${titles.map((_, i) => `<item id="chapter-${i + 1}" href="chapter-${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${titles.map((_, i) => `<itemref idref="chapter-${i + 1}"/>`).join('')}</spine></package>`);
  zip.file('OEBPS/nav.xhtml', `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol>${titles.map((title, i) => `<li><a href="chapter-${i + 1}.xhtml">Chapter ${i + 1}: ${title}</a></li>`).join('')}</ol></nav></body></html>`);
  titles.forEach((title, chapter) => {
    zip.file(`OEBPS/chapter-${chapter + 1}.xhtml`, `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title><style>body{margin:0 auto;max-width:42em}h1{font-size:2.2em;font-weight:400;margin:2em 0 1.3em}p{margin:0 0 1.2em;text-align:left}</style></head><body><h1>Chapter ${chapter + 1}<br/>${title}</h1>${Array.from({ length: 22 }, (_, i) => `<p>${i === 21 ? `End of chapter ${chapter + 1}. ` : ''}Rain settled over the old city like a memory. Mara followed the narrow street toward the library, where a single lamp still burned. Behind every window was another story, and somewhere among them was the one she had come to find.</p>`).join('')}</body></html>`);
  });
  return [...await zip.generateAsync({ type: 'uint8array' })];
}

async function main() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const errors = [];
  const report = {};
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
    page.on('pageerror', error => errors.push(error.stack));
    // Run the real desktop reader and EPUB engine without booting unrelated
    // services or displaying an Electron window. Only the IPC boundary is stubbed.
    await page.route('**/renderer.js', route => route.fulfill({
      contentType: 'text/javascript',
      body: fs.readFileSync(path.join(root, 'src/renderer.js'), 'utf8').replace("document.addEventListener('DOMContentLoaded', init);", ''),
    }));
    await page.addInitScript(() => {
      window.__readerPositions = {};
      window.__readerStates = {};
      window.__readerSettings = { sanctum: { flow: 'paginated', spread: 'none' } };
      window.api = {
        epub: {
          getPublication: async () => ({ data: window.__epubBytes }),
          getReadingPos: async ({ bookId }) => window.__readerPositions[bookId] || {},
          getReaderSettings: async () => window.__readerSettings,
          getReaderState: async ({ bookId }) => window.__readerStates[bookId] || {},
          saveReadingPos: async ({ bookId, position }) => { window.__readerPositions[bookId] = position; },
          saveReaderSettings: async value => { window.__readerSettings = value; },
          saveReaderState: async ({ bookId, state }) => { window.__readerStates[bookId] = state; },
        },
      };
    });
    await page.goto(pathToFileURL(path.join(root, 'src/index.html')).href);
    await page.evaluate(bytes => {
      window.__epubBytes = bytes;
      document.body.classList.add('design-refined');
      setupReadingChamber();
      window.SanctumDesign = { readerProgress(book, position) { document.getElementById('design-reading-progress').textContent = `${Math.round(position.percentage * 100)}% read`; } };
    }, await fixtureEpub());

    const novel = { id: 'fixture-novel', title: 'The Rainkeeper', importSourcePath: 'C:\\sanctum\\novel-crawler\\acquisitions\\fixture.epub' };
    await page.evaluate(book => openSanctumReader(book), novel);
    await page.waitForFunction(() => SANCTUM_READER.chapterIndex === 0);
    assert.equal(await page.evaluate(() => SANCTUM_READER.settings.flow), 'scrolled-doc');
    assert.equal(await page.locator('#reading-prev-chapter').isDisabled(), true);
    assert.equal(await page.locator('#reading-next-chapter').isEnabled(), true);
    await page.screenshot({ path: path.join(output, 'novel-continuous.png') });
    report.novelDefaultsToContinuous = true;

    await page.locator('#reading-view').hover();
    for (let i = 0; i < 36; i++) {
      if (await page.evaluate(() => SANCTUM_READER.chapterIndex >= 1)) break;
      await page.mouse.wheel(0, 520);
      await page.waitForTimeout(120);
    }
    await page.waitForFunction(() => SANCTUM_READER.chapterIndex === 1);
    assert.match(await page.locator('#reading-chapter-title').textContent(), /Door Left Open/);
    report.wheelContinuesIntoNextChapter = true;
    await page.screenshot({ path: path.join(output, 'novel-next-chapter.png') });

    await page.locator('#reading-next-chapter').click();
    await page.waitForFunction(() => SANCTUM_READER.chapterIndex === 2 && !SANCTUM_READER.chapterNavigation);
    assert.equal(await page.locator('#reading-next-chapter').isDisabled(), true);
    assert.match(await page.locator('#reading-next-chapter-title').textContent(), /End of book/);
    await page.locator('#reading-prev-chapter').click();
    await page.waitForFunction(() => SANCTUM_READER.chapterIndex === 1 && !SANCTUM_READER.chapterNavigation);
    report.chapterButtonsAndBookBoundaries = true;

    // Preloading must not alter the current heading.
    await page.evaluate(() => SANCTUM_READER.rendition.manager.check(undefined, 20000));
    await page.waitForTimeout(150);
    assert.match(await page.locator('#reading-chapter-title').textContent(), /Door Left Open/);
    report.preloadingKeepsCurrentHeading = true;

    await page.locator('#reading-search-toggle').click();
    await page.locator('#reading-search-input').fill('a name with spaces');
    await page.locator('#reading-search-input').press('Space');
    assert.equal(await page.locator('#reading-search-input').inputValue(), 'a name with spaces ');
    await page.locator('#reading-search-close').click();
    report.searchTypingDoesNotTurnPages = true;

    await page.locator('#reading-mode-toggle').click();
    await page.waitForFunction(() => SANCTUM_READER.settings.flow === 'paginated' && !SANCTUM_READER.restoring);
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => __readerSettings.sanctum.flow), 'paginated');
    assert.equal(await page.evaluate(() => __readerStates['fixture-novel'].readingFlow), 'paginated');
    await page.evaluate(() => addSanctumBookmark());
    assert.equal(await page.evaluate(() => __readerStates['fixture-novel'].readingFlow), 'paginated');
    await page.screenshot({ path: path.join(output, 'novel-pages.png') });
    report.novelModeDoesNotChangeBooks = true;

    await page.evaluate(book => openSanctumReader(book), novel);
    assert.equal(await page.evaluate(() => SANCTUM_READER.settings.flow), 'paginated');
    assert.equal(await page.evaluate(() => SANCTUM_READER.chapterIndex), 1);
    assert.equal(await page.evaluate(() => SANCTUM_READER.bookmarks.length), 1);
    report.explicitNovelModeSurvivesReopening = true;
    report.savedChapterRestores = true;
    report.bookmarksPreserveReadingMode = true;
    await page.locator('#reading-mode-toggle').click();
    await page.waitForFunction(() => SANCTUM_READER.settings.flow === 'scrolled-doc' && !SANCTUM_READER.restoring);
    await page.waitForTimeout(400);

    await page.setViewportSize({ width: 960, height: 640 });
    await page.waitForTimeout(300);
    report.compactHeader = await page.locator('.reading-header').evaluate(header => {
      const buttons = [...header.querySelectorAll('.reading-actions button, .reading-back')];
      return buttons.every(button => { const b = button.getBoundingClientRect(); return b.x >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= header.getBoundingClientRect().bottom; });
    });
    assert.equal(report.compactHeader, true);
    await page.screenshot({ path: path.join(output, 'novel-compact.png') });

    await page.setViewportSize({ width: 1280, height: 820 });
    await page.evaluate(() => document.documentElement.classList.add('sanctum-theme-ethereal'));
    await page.screenshot({ path: path.join(output, 'novel-light.png') });
    await page.locator('#reading-focus-toggle').click();
    assert.equal(await page.locator('.reading-header').isVisible(), false);
    assert.equal(await page.locator('.reading-navigation').isVisible(), false);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.reading-header').isVisible(), true);
    report.focusMode = true;

    await page.evaluate(() => openSanctumReader({ id: 'fixture-book', title: 'A Regular Book', importSourcePath: 'C:\\Books\\regular.epub' }));
    assert.equal(await page.evaluate(() => SANCTUM_READER.settings.flow), 'paginated');
    report.regularBooksRetainPages = true;

    // Exercise the actual size control, iframe shortcuts, reflow and persistence
    // above the old 180% limit in both continuous and paginated reading.
    await page.evaluate(book => openSanctumReader(book), novel);
    const paragraphSize = () => page.locator('#reading-view iframe').first().contentFrame().locator('p').first().evaluate(p => parseFloat(getComputedStyle(p).fontSize));
    const originalSize = await paragraphSize();
    await page.locator('#reading-settings-toggle').click();
    await page.locator('#reading-font-size').press('End');
    assert.equal(await page.locator('#reading-font-size-output').textContent(), '400%');
    await page.locator('#reading-settings-close').click();
    await page.waitForTimeout(350);
    assert.equal(await page.evaluate(() => SANCTUM_READER.settings.fontSize), 400);
    assert.ok(await paragraphSize() >= originalSize * 3.9, 'The rendered text really grows to 400%');
    assert.equal(await page.locator('#reading-view iframe').first().contentFrame().locator('body').evaluate(body => body.scrollWidth <= body.ownerDocument.documentElement.clientWidth + 2), true, 'Enlarged text wraps within the page');
    await page.screenshot({ path: path.join(output, 'novel-zoom-400.png') });
    await page.keyboard.press('Control++');
    assert.equal(await page.evaluate(() => SANCTUM_READER.settings.fontSize), 400);
    await page.keyboard.press('Control+-');
    assert.equal(await page.evaluate(() => SANCTUM_READER.settings.fontSize), 395);
    await page.locator('#reading-view').hover();
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -120);
    await page.keyboard.up('Control');
    await page.waitForFunction(() => SANCTUM_READER.settings.fontSize === 400);
    await page.waitForTimeout(300);
    await page.evaluate(book => openSanctumReader(book), novel);
    assert.equal(await page.evaluate(() => SANCTUM_READER.settings.fontSize), 400);
    await page.locator('#reading-mode-toggle').click();
    await page.waitForFunction(() => SANCTUM_READER.settings.flow === 'paginated' && !SANCTUM_READER.restoring);
    assert.ok(await paragraphSize() >= originalSize * 3.9, '400% text also works in page mode');
    await page.keyboard.press('Control+0');
    assert.equal(await page.evaluate(() => SANCTUM_READER.settings.fontSize), 100);
    await page.locator('#reading-mode-toggle').click();
    await page.waitForFunction(() => SANCTUM_READER.settings.flow === 'scrolled-doc' && !SANCTUM_READER.restoring);
    await page.waitForTimeout(250);
    report.zoom = { maximum: '400%', slider: true, shortcuts: true, controlWheel: true, textReflows: true, continuousAndPages: true, savedAfterReopening: true, resetTo100: true };

    if (process.argv.includes('--local')) {
      const loadLocalEpub = async file => page.evaluate(encoded => {
        const raw = atob(encoded);
        const bytes = new Uint8Array(raw.length);
        for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index);
        window.__epubBytes = bytes;
      }, fs.readFileSync(file).toString('base64'));
      const profile = path.join(process.env.APPDATA, 'sanctum');
      const library = JSON.parse(fs.readFileSync(path.join(profile, 'sanctum-data.json'), 'utf8'));
      const books = Object.values(library.books || {});
      const localNovel = books.find(book => /[\\/]novel-crawler[\\/]/i.test(book.importSourcePath || '') && fs.existsSync(book.epubPath || ''));
      const localBook = books.find(book => book.mediaType === 'book' && !/[\\/]novel-crawler[\\/]/i.test(book.importSourcePath || '') && fs.existsSync(book.epubPath || ''));
      assert.ok(localNovel, 'A downloaded novel is available for read-only verification');
      await loadLocalEpub(localNovel.epubPath);
      await page.evaluate(book => openSanctumReader(book), localNovel);
      await page.waitForFunction(() => SANCTUM_READER.chapterIndex === 0);
      assert.equal(await page.evaluate(() => SANCTUM_READER.settings.flow), 'scrolled-doc');
      await page.evaluate(() => document.documentElement.classList.remove('sanctum-theme-ethereal'));
      await page.screenshot({ path: path.join(output, 'local-novel.png') });
      const firstHeading = await page.locator('#reading-chapter-title').textContent();
      await page.locator('#reading-view').hover();
      for (let i = 0; i < 100; i++) {
        if (await page.evaluate(() => SANCTUM_READER.chapterIndex >= 1)) break;
        await page.mouse.wheel(0, 850);
        await page.waitForTimeout(100);
      }
      await page.waitForFunction(() => SANCTUM_READER.chapterIndex >= 1);
      await page.waitForTimeout(250);
      assert.notEqual(await page.locator('#reading-chapter-title').textContent(), firstHeading);
      report.localScrollPosition = await page.evaluate(() => ({
        chapterIndex: SANCTUM_READER.chapterIndex,
        viewportTop: SANCTUM_READER.rendition.manager.container.getBoundingClientRect().top,
        sections: SANCTUM_READER.rendition.manager.views.displayed().map(view => ({ index: view.section.index, top: view.position().top, bottom: view.position().bottom })),
      }));
      await page.screenshot({ path: path.join(output, 'local-novel-scrolled.png') });
      await page.locator('#reading-next-chapter').click();
      await page.waitForFunction(() => SANCTUM_READER.chapterIndex >= 2 && !SANCTUM_READER.chapterNavigation);
      await page.locator('#reading-prev-chapter').click();
      await page.waitForFunction(() => SANCTUM_READER.chapterIndex === 1 && !SANCTUM_READER.chapterNavigation);
      report.localNovel = { title: localNovel.title, chapters: await page.evaluate(() => SANCTUM_READER.chapters.length), continuousScroll: true, chapterButtons: true };
      if (localBook) {
        await loadLocalEpub(localBook.epubPath);
        await page.evaluate(book => openSanctumReader(book), localBook);
        assert.equal(await page.evaluate(() => SANCTUM_READER.settings.flow), 'paginated');
        assert.equal(await page.locator('#reading-loading').isHidden(), true);
        await page.screenshot({ path: path.join(output, 'local-book.png') });
        report.localBook = { title: localBook.title, retainsPages: true };
      }
    }
    report.errors = errors;
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(output, 'verification.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

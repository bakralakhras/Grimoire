'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const JSZip = require('jszip');
const { launch, openEditor, choose, saveLayout, revealNavigation } = require('./background-test-utils');

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-manhwa-pipeline-'));
  const chapter = number => ({ id: `chapter-${number}`, number: String(number), language: 'en', downloaded: number === 1 });
  const series = { id: 'pipeline-series', title: 'Test Series', source: 'weebcentral', sourceId: '/series/main/test-series', sourceLabel: 'WeebCentral', chapters: [chapter(1), chapter(2), chapter(2.5), chapter(3)], addedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(profile, 'sanctum-data.json'), JSON.stringify({ books: {}, playback: {}, bookmarks: {}, cloudBooks: {}, collections: {}, manhwa: { [series.id]: series } }));
  const image = await sharp({ create: { width: 120, height: 320, channels: 3, background: '#286195' } }).png().toBuffer();
  let app;
  try {
    const launched = await launch(profile); app = launched.app; const { page, errors } = launched;
    await app.evaluate(({ net }, base64) => {
      const originalNodeFetch = global.fetch;
      global.fetch = (url, options) => String(url).startsWith('http://127.0.0.1:4568/') ? Promise.reject(new Error('No extension engine in fixture')) : originalNodeFetch(url, options);
      const originalFetch = net.fetch.bind(net);
      const bytes = Buffer.from(base64, 'base64');
      global.__manhwaRequests = [];
      const pause = (ms, signal) => new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(new DOMException('Cancelled', 'AbortError'));
        const abort = () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
        signal?.addEventListener('abort', abort, { once: true });
      });
      net.fetch = async (value, options = {}) => {
        const url = new URL(value);
        if (!['weebcentral.com', 'mangapill.com', 'api.mangadex.org', 'cdn.readdetectiveconan.com', 'flamecomics.xyz'].includes(url.hostname)) return originalFetch(value, options);
        global.__manhwaRequests.push(url.href);
        if (url.hostname === 'flamecomics.xyz') return new Response('<script id="__NEXT_DATA__">{"props":{"pageProps":{"series":[]}}}</script>');
        if (url.hostname === 'api.mangadex.org') { await pause(650, options.signal); return new Response(JSON.stringify({ data: [] })); }
        if (url.pathname.startsWith('/search')) {
          const query = url.searchParams.get('text') || url.searchParams.get('q');
          await pause(query === 'old query' ? 1600 : url.hostname === 'weebcentral.com' ? 40 : 350, options.signal);
          if (url.hostname === 'weebcentral.com') return new Response('<a href="https://weebcentral.com/series/main/test-series"><img alt="Test Series cover" src="https://weebcentral.com/fallback/cover.jpg"></a>');
          return new Response('<a href="/manga/123/test-series"><img data-src="https://cdn.readdetectiveconan.com/cover.jpg"></a><a href="/manga/123/test-series"><div class="line-clamp-2">Test Series</div></a>');
        }
        if (url.pathname === '/series/main/full-chapter-list') return new Response([1, 2, 2.5, 3].map(n => `<a href="/chapters/chapter-${n}"><span>Chapter ${n}</span></a>`).join(''));
        if (url.hostname === 'weebcentral.com' && url.pathname.includes('/images')) return new Response('<img src="https://cdn.readdetectiveconan.com/bad.jpg">');
        if (url.pathname === '/bad.jpg') return new Response('<html>Not an image</html>');
        if (url.pathname === '/manga/123/test-series') return new Response('<div id="chapters">' + [2, 2.5, 3].map(n => `<a href="/chapters/123-${String(n).replace('.', '')}/test-series-chapter-${n}">Chapter ${n}</a>`).join('') + '</div>');
        if (url.pathname.startsWith('/chapters/123-')) return new Response('<picture><img data-src="https://cdn.readdetectiveconan.com/page-a.png"></picture><picture><img data-src="https://cdn.readdetectiveconan.com/page-b.png"></picture>');
        if (url.pathname.startsWith('/page-')) {
          if (global.__slowPages) { global.__slowPageStarted = true; await pause(2000, options.signal); }
          return new Response(bytes);
        }
        return new Response('Not found', { status: 404 });
      };
    }, image.toString('base64'));
    await revealNavigation(page);
    await page.locator('[data-nav="manhwa"]').click();
    await page.locator('#manhwa-acquire').click();
    assert(await page.locator('#manhwa-query').evaluate(input => input === document.activeElement));
    const inputBounds = await page.locator('#manhwa-query').boundingBox();
    const buttonBounds = await page.locator('#manhwa-query-form button').boundingBox();
    assert(buttonBounds.x - inputBounds.x - inputBounds.width >= 15);
    await page.locator('#manhwa-query').fill('Test Series');
    await page.locator('#manhwa-query-form button').click();
    const first = page.locator('#manhwa-results .novel-result').first();
    await first.waitFor();
    assert((await page.locator('#manhwa-search-status').textContent()).includes('Checking more sources'));
    const box = await first.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.waitForTimeout(750); await page.mouse.up();
    await page.locator('#manhwa-acquire-panel:not(.hidden)').waitFor();
    assert.equal(await page.locator('#manhwa-acquire-title').textContent(), 'Test Series');
    await page.waitForFunction(() => !document.querySelector('#manhwa-bind').disabled);
    assert.equal(await page.locator('#manhwa-results .novel-result').count(), 2);
    await page.waitForFunction(() => document.querySelector('#manhwa-results').getAttribute('aria-busy') === 'false');
    await page.locator('#manhwa-acquire-back').click();
    await page.screenshot({ path: path.resolve('dist/manhwa-review/search-fixture.png') });
    await page.locator('#manhwa-query').fill('old query'); await page.locator('#manhwa-query').press('Enter');
    await page.locator('#manhwa-query').fill('Test Series'); await page.locator('#manhwa-query').press('Enter');
    await page.waitForFunction(() => document.querySelector('#manhwa-search-status').textContent.includes('From recent search'));
    await page.locator('#manhwa-search-close').click();
    await page.evaluate(() => openManhwaDetail('pipeline-series'));
    await page.locator('#design-download-toggle').click();
    await page.locator('#manhwa-bulk-count').fill('2.5'); await page.locator('#manhwa-bulk-end').fill('3');
    assert((await page.locator('#manhwa-range-status').textContent()).includes('2 missing chapters'));
    // Bypass the scheduler only for inspecting the real IPC range validation.
    await app.evaluate(({ ipcMain }) => {
      const handler = ipcMain._invokeHandlers.get('manhwa:queueDownloads');
      global.__realQueueHandler = handler;
      ipcMain.removeHandler('manhwa:queueDownloads');
      ipcMain.handle('manhwa:queueDownloads', (_event, args) => { global.__queuedRange = args; return { job: { id: 'fixture', status: 'queued', chapterIds: args.chapterIds, title: 'Test Series' } }; });
    });
    await page.locator('#manhwa-bulk-download-range').click();
    const queued = await app.evaluate(async () => {
      for (let attempt = 0; attempt < 50 && !global.__queuedRange; attempt++) await new Promise(resolve => setTimeout(resolve, 20));
      return global.__queuedRange;
    });
    assert(queued, JSON.stringify({ errors, ui: await page.evaluate(() => ({ id: MANHWA.detailId, library: MANHWA.library.length, start: $('manhwa-bulk-count').value, end: $('manhwa-bulk-end').value, status: $('manhwa-range-status').textContent, button: $('manhwa-bulk-download-range').outerHTML })) }));
    assert.deepEqual(queued.chapterIds, ['chapter-2.5', 'chapter-3']); assert.equal(queued.startChapter, 2.5); assert.equal(queued.endChapter, 3);
    await app.evaluate(({ ipcMain }) => { ipcMain.removeHandler('manhwa:queueDownloads'); ipcMain.handle('manhwa:queueDownloads', global.__realQueueHandler); });
    const invalid = await page.evaluate(() => api.manhwa.queueDownloads({ seriesId: 'pipeline-series', startChapter: 4, endChapter: 2 }));
    assert.match(invalid.error, /valid chapter range/);
    await page.screenshot({ path: path.resolve('dist/manhwa-review/chapter-range.png') });
    const downloaded = await page.evaluate(() => api.manhwa.downloadChapter({ seriesId: 'pipeline-series', chapterId: 'chapter-2' }));
    assert(!downloaded.error, downloaded.error);
    const fresh = await page.evaluate(() => api.manhwa.getOne({ seriesId: 'pipeline-series' }));
    const savedChapter = fresh.chapters.find(item => item.id === 'chapter-2');
    assert.equal(savedChapter.downloadSource.source, 'mangapill'); assert.equal(savedChapter.pageCount, 2);
    const zip = await JSZip.loadAsync(fs.readFileSync(savedChapter.localPath));
    assert.deepEqual(Object.keys(zip.files), ['0001.png', '0002.png']);
    assert.deepEqual(await zip.file('0001.png').async('nodebuffer'), image);
    assert(!fs.readdirSync(path.dirname(savedChapter.localPath)).some(name => name.endsWith('.pages') || name.endsWith('.part')));
    await app.evaluate(() => { global.__slowPages = true; });
    const cancelling = page.evaluate(() => api.manhwa.downloadChapter({ seriesId: 'pipeline-series', chapterId: 'chapter-3' }));
    const started = await app.evaluate(async () => {
      for (let attempt = 0; attempt < 200 && !global.__slowPageStarted; attempt++) await new Promise(resolve => setTimeout(resolve, 20));
      return global.__slowPageStarted;
    });
    assert(started, 'Cancellation is exercised while page workers are active');
    await page.evaluate(() => api.manhwa.cancelDownload({ seriesId: 'pipeline-series', chapterId: 'chapter-3' }));
    assert.match((await cancelling).error, /cancelled/);
    assert(!fs.readdirSync(path.dirname(savedChapter.localPath)).some(name => name.endsWith('.pages') || name.endsWith('.part')));
    await app.evaluate(() => { global.__slowPages = false; });
    const realQueue = await page.evaluate(() => api.manhwa.queueDownloads({ seriesId: 'pipeline-series', startChapter: 3, endChapter: 3 }));
    assert.deepEqual(realQueue.job.chapterIds, ['chapter-3']);
    await page.waitForFunction(async jobId => {
      const jobs = await api.manhwa.listDownloadJobs();
      const job = jobs.find(item => item.id === jobId);
      if (job?.status === 'failed') throw Error(job.error);
      return job?.status === 'complete';
    }, realQueue.job.id);
    const afterQueue = await page.evaluate(() => api.manhwa.getOne({ seriesId: 'pipeline-series' }));
    assert(afterQueue.chapters.find(item => item.id === 'chapter-3').downloaded);
    assert(!afterQueue.chapters.find(item => item.id === 'chapter-2.5').downloaded);
    // A foreign renderer cannot invoke even a read handler or cancel a search.
    const denied = await app.evaluate(async ({ BrowserWindow }) => {
      const foreign = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false } });
      await foreign.loadURL('about:blank');
      const result = await foreign.webContents.executeJavaScript("require('electron').ipcRenderer.invoke('manhwa:search',{query:'test'})"); foreign.destroy(); return result;
    });
    assert.match(denied.error, /restricted/);
    await page.locator('#manhwa-detail-close').click();
    const photo = path.join(profile, 'portrait.png'); fs.writeFileSync(photo, image);
    await openEditor(page); await choose(app, page, photo);
    await page.waitForFunction(() => document.querySelector('#design-background-status').textContent === 'Background saved.');
    const preview = await page.locator('.design-background-preview').boundingBox();
    const x = preview.x + preview.width / 2, y = preview.y + preview.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 24, y, { steps: 6 }); await page.mouse.up();
    await saveLayout(page);
    const background = await page.evaluate(() => api.homeBackground.get());
    assert(background.layout.nocturne.x < 50); assert(background.layout.nocturne.zoom > 1);
    assert.equal(background.layout.nocturne.width, 120);
    await page.screenshot({ path: path.resolve('dist/manhwa-review/background-horizontal.png') });
    assert.deepEqual(errors, []);
    await app.close(); app = null;
    const restarted = await launch(profile); app = restarted.app;
    const restored = await restarted.page.evaluate(() => api.homeBackground.get());
    assert.equal(restored.layout.nocturne.zoom, background.layout.nocturne.zoom);
    assert.equal(restored.layout.nocturne.x, background.layout.nocturne.x);
    assert.equal(restored.nocturne, background.nocturne);
    assert.deepEqual(restarted.errors, []);
    console.log('Manhwa UI/download: first results before slow source, click held during updates, cached/replaced search, spacing/focus, decimal ranges, IPC validation, real fallback to a matching source, validated lossless CBZ, cleanup, foreign-renderer denial, and horizontal background drag passed in a temporary profile.');
  } finally { if (app) await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

const { _electron: electron } = require('playwright');
const path = require('path');

const launchEnv = { ...process.env };
delete launchEnv.ELECTRON_RUN_AS_NODE;

(async () => {
  const failures = [];
  const mainLog = [];
  const app = await electron.launch({ args: [path.resolve(__dirname, '..')], env: launchEnv });
  app.process().stdout?.on('data', chunk => mainLog.push(chunk.toString()));
  app.process().stderr?.on('data', chunk => mainLog.push(chunk.toString()));
  const page = await app.firstWindow();
  page.on('pageerror', error => failures.push(`pageerror: ${error.message}`));
  page.on('console', msg => { if (msg.type() === 'error') failures.push(`console: ${msg.text()}`); });
  page.on('dialog', async dialog => {
    failures.push(`dialog(${dialog.type()}): ${dialog.message()}`);
    await dialog.accept().catch(() => {});
  });

  const state = {};
  try {
    await page.waitForLoadState('domcontentloaded');
    await page.locator('.realm-tab[data-media="manhwa"]').click();
    await page.locator('#realm-enter').click();
    await page.locator('#manhwa-realm:not(.hidden)').waitFor({ timeout: 15_000 });

    await page.locator('#manhwa-acquire').click();
    await page.locator('#manhwa-search-modal:not(.hidden)').waitFor();
    // Default mode is 'manhwa' -> WeebCentral only, already confirmed reliable.
    const query = process.env.SANCTUM_TEST_QUERY || 'Solo Leveling';
    await page.locator('#manhwa-query').fill(query);
    await page.locator('#manhwa-query').press('Enter');
    await page.locator('.novel-result').first().waitFor({ timeout: 20_000 });
    state.resultCount = await page.locator('.novel-result').count();

    await page.locator('.novel-result').first().click();
    await page.locator('#manhwa-acquire-panel:not(.hidden)').waitFor({ timeout: 5_000 });
    await page.locator('#manhwa-chapter-picker').filter({ hasText: /chapters available|No downloadable/i }).waitFor({ timeout: 20_000 });
    state.chapterSummary = await page.locator('#manhwa-chapter-picker').textContent();

    await page.locator('#manhwa-bind').click();
    await page.locator('#manhwa-detail:not(.hidden)').waitFor({ timeout: 20_000 });
    state.chapterCount = await page.locator('#manhwa-detail-ledger .row').count();

    // Chapters render newest-first; grab the LAST row (chapter 1/earliest) to keep the download small.
    const firstChapterRow = page.locator('#manhwa-detail-ledger .row').last();
    await firstChapterRow.click();
    await page.locator('#manhwa-reader:not(.hidden)').waitFor({ timeout: 120_000 });
    state.readerOpened = true;
    await page.waitForTimeout(1200);

    state.initialMode = await page.evaluate(() => document.getElementById('manhwa-reader-mode-toggle')?.textContent);
    if (state.initialMode !== 'WEBTOON') {
      await page.locator('#manhwa-reader-mode-toggle').click();
      await page.waitForTimeout(300);
    }
    state.webtoonImageOk = await page.evaluate(() => {
      const img = document.querySelector('#manhwa-reader-webtoon img');
      return !!img && img.complete && img.naturalWidth > 0;
    });
    state.webtoonImageCount = await page.evaluate(() => document.querySelectorAll('#manhwa-reader-webtoon img').length);

    // Scroll the webtoon container and confirm progress bar reacts.
    await page.evaluate(() => {
      const host = document.getElementById('manhwa-reader-webtoon');
      host.scrollTop = Math.floor(host.scrollHeight * 0.4);
      host.dispatchEvent(new Event('scroll'));
    });
    await page.waitForTimeout(300);
    state.progressAfterScroll = await page.evaluate(() =>
      document.getElementById('manhwa-reader-progress-bar')?.style.width);

    // Toggle to paged mode and confirm a page image renders.
    await page.locator('#manhwa-reader-page').click({ position: { x: 400, y: 250 } }); // reveal chrome
    if (await page.locator('#manhwa-reader-mode-toggle').textContent() !== 'PAGED') {
      await page.locator('#manhwa-reader-mode-toggle').click();
    }
    await page.waitForTimeout(300);
    state.pagedMode = await page.evaluate(() => document.getElementById('manhwa-reader-mode-toggle')?.textContent);
    state.pagedImageOk = await page.evaluate(() => {
      const img = document.getElementById('manhwa-reader-paged');
      return !!img && !img.classList.contains('hidden') && img.complete && img.naturalWidth > 0;
    });
    state.pageCountLabel = await page.evaluate(() => document.getElementById('manhwa-reader-page-count')?.textContent);

    // Advance a page via the next button, then close and confirm we land back on the Panels wall.
    await page.locator('#manhwa-reader-next').click();
    await page.waitForTimeout(200);
    state.pageCountAfterNext = await page.evaluate(() => document.getElementById('manhwa-reader-page-count')?.textContent);

    await page.locator('#manhwa-reader-close').click();
    await page.locator('#manhwa-realm:not(.hidden)').waitFor({ timeout: 5_000 });
    state.closedBackToRealm = true;

    // Reopen the same chapter and confirm the saved position/mode actually persisted.
    await firstChapterRow.click();
    await page.locator('#manhwa-reader:not(.hidden)').waitFor({ timeout: 10_000 });
    await page.waitForTimeout(500);
    state.reopenedMode = await page.evaluate(() => document.getElementById('manhwa-reader-mode-toggle')?.textContent);
    state.reopenedPageCount = await page.evaluate(() => document.getElementById('manhwa-reader-page-count')?.textContent);
    await page.locator('#manhwa-reader-close').click();
  } catch (error) {
    state.stepError = error.message;
  }

  console.log(JSON.stringify({ ...state, failures }, null, 2));
  console.log('=== main process log (errors only) ===');
  console.log(mainLog.join('').split('\n').filter(l => /error|Error|fail/i.test(l)).join('\n'));
  try { await page.screenshot({ path: path.join(__dirname, '..', 'manhwa-reader-smoke.png') }); } catch {}
  try { await app.close(); } catch {}
  if (state.stepError || failures.length || !state.webtoonImageOk || !state.pagedImageOk) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

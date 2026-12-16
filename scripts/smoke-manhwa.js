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
  page.on('pageerror', error => failures.push(error.message));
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

    const query = process.env.SANCTUM_TEST_QUERY || 'Solo Leveling';
    await page.locator('#manhwa-query').fill(query);
    await page.locator('#manhwa-query').press('Enter');
    await page.waitForTimeout(500);
    await page.locator('.novel-result').first().waitFor({ timeout: 30_000 }).catch(() => {});
    state.searchError = await page.locator('#manhwa-search-error').textContent();
    state.resultCount = await page.locator('.novel-result').count();
    if (!state.resultCount) state.resultsHtml = await page.locator('#manhwa-results').innerHTML();

    if (state.resultCount > 0) {
      await page.locator('.novel-result').first().click();
      await page.locator('#manhwa-acquire-panel:not(.hidden)').waitFor({ timeout: 5_000 });
      state.acquireTitle = await page.locator('#manhwa-acquire-title').textContent();
      await page.locator('#manhwa-chapter-picker').filter({ hasText: /chapters available|error/i }).waitFor({ timeout: 20_000 });
      state.chapterSummary = await page.locator('#manhwa-chapter-picker').textContent();

      await page.locator('#manhwa-bind').click();
      await page.locator('#manhwa-detail:not(.hidden)').waitFor({ timeout: 20_000 });
      state.detailTitle = await page.locator('#manhwa-detail-title').textContent();
      state.chapterCount = await page.locator('#manhwa-detail-ledger .row').count();

      if (state.chapterCount > 0) {
        const firstRow = page.locator('#manhwa-detail-ledger .row').first();
        await firstRow.click();
        await page.locator('#manhwa-reader:not(.hidden)').waitFor({ timeout: 120_000 }).catch(() => {});
        state.readerOpened = await page.locator('#manhwa-reader').isVisible().catch(() => false);
        if (state.readerOpened) {
          await page.waitForTimeout(1500);
          state.readerImageOk = await page.evaluate(() => {
            const paged = document.getElementById('manhwa-reader-paged');
            const webtoonImg = document.querySelector('#manhwa-reader-webtoon img');
            const img = (paged && !paged.classList.contains('hidden')) ? paged : webtoonImg;
            return !!img && img.complete && img.naturalWidth > 0;
          });
          await page.locator('#manhwa-reader-close').click();
          await page.locator('#manhwa-realm:not(.hidden)').waitFor({ timeout: 5_000 });
        }
      }
    }
  } catch (error) {
    state.stepError = error.message;
  }

  console.log(JSON.stringify({ ...state, failures }, null, 2));
  console.log('=== main process log ===');
  console.log(mainLog.join(''));
  try { await page.screenshot({ path: path.join(__dirname, '..', 'manhwa-smoke.png') }); } catch {}
  try { await app.close(); } catch {}
  if (state.stepError || failures.length || !state.resultCount || !state.detailTitle) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

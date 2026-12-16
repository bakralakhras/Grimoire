const { _electron: electron } = require('playwright');
const path = require('path');

const launchEnv = { ...process.env };
delete launchEnv.ELECTRON_RUN_AS_NODE;

(async () => {
  const failures = [];
  const app = await electron.launch({ args: [path.resolve(__dirname, '..')], env: launchEnv });
  const page = await app.firstWindow();
  page.on('pageerror', error => failures.push(error.message));
  await page.waitForLoadState('domcontentloaded');
  await page.locator('.realm-tab[data-media="books"]').click();
  await page.locator('#realm-enter').click();
  await page.locator('#archive-realm:not(.hidden)').waitFor({ timeout: 15_000 });
  await page.locator('#archive-find-novel').click();
  await page.locator('#novel-search-modal:not(.hidden)').waitFor();
  const state = await page.locator('#novel-engine-state').textContent();
  const dialog = await page.locator('.novel-search-dialog').boundingBox();
  const setupVisible = await page.locator('#novel-setup').isVisible();
  let searchResults = null;
  let firstTitle = null;
  let download = null;
  if (process.env.SANCTUM_TEST_INSTALL === '1') {
    if (setupVisible) {
      await page.locator('#novel-setup-button').click();
      await page.locator('#novel-engine-state.ready').waitFor({ timeout: 240_000 });
    }
    await page.locator('#novel-query').fill(process.env.SANCTUM_TEST_QUERY || 'Shadow Slave');
    await page.locator('#novel-query-form').press('Enter');
    await page.locator('.novel-result').first().waitFor({ timeout: 180_000 });
    searchResults = await page.locator('.novel-result').count();
    firstTitle = await page.locator('.novel-result strong').first().textContent();
    if (process.env.SANCTUM_TEST_DOWNLOAD === '1') {
      download = await page.evaluate(async () => {
        const search = await window.api.novelSearch.search({ query: 'Shadow Slave' });
        const result = search.results?.find(item => item.title === 'Shadow Slave') || search.results?.[0];
        const source = result?.sources?.[0];
        if (!source) return { error: 'No source to test.' };
        return window.api.novelSearch.download({
          title: result.title,
          url: source.url,
          provider: source.provider,
          mode: 'first',
          count: 2,
        });
      });
    }
  }
  console.log(JSON.stringify({ state, setupVisible, searchResults, firstTitle, download, dialog, failures }, null, 2));
  await page.screenshot({ path: path.join(__dirname, '..', 'novel-search-smoke.png') });
  await app.close();
  if (!dialog || failures.length || (process.env.SANCTUM_TEST_INSTALL === '1' && !searchResults)) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

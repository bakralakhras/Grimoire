const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const launchEnv = { ...process.env };
delete launchEnv.ELECTRON_RUN_AS_NODE;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-acquisition-search-'));
launchEnv.SANCTUM_TEST_USER_DATA = profile;
fs.writeFileSync(path.join(profile, 'sanctum-data.json'), JSON.stringify({
  books: {},
  playback: {},
  bookmarks: {},
  cloudBooks: {},
  collections: {},
  manhwa: {},
}));

(async () => {
  const failures = [];
  const state = {};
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

  try {
    await page.waitForLoadState('domcontentloaded');
    await page.locator('.realm-tab[data-media="books"]').click();
    await page.locator('#archive-realm:not(.hidden)').waitFor({ timeout: 10_000 });
    await page.locator('#archive-find-novel').click();
    await page.locator('#novel-search-modal:not(.hidden)').waitFor();
    await page.locator('#novel-query').fill('Shadow Slave');
    await page.locator('#novel-query').press('Enter');
    await page.locator('.novel-result').first().waitFor({ timeout: 150_000 });
    state.novelResultCount = await page.locator('#novel-results .novel-result').count();
    state.novelFirstTitle = await page.locator('#novel-results .novel-result strong').first().textContent();
    await page.keyboard.press('Escape');
    state.novelModalClosed = await page.locator('#novel-search-modal').evaluate(
      modal => modal.classList.contains('hidden'),
    );

    await page.locator('#archive-home').click();
    await page.locator('#sanctum-gateway:not(.hidden)').waitFor({ timeout: 5_000 });
    await page.locator('.realm-tab[data-media="manhwa"]').click();
    await page.locator('#manhwa-realm:not(.hidden)').waitFor({ timeout: 10_000 });
    await page.locator('#manhwa-acquire').click();
    await page.locator('#manhwa-query').fill('Got Dropped into a Ghost Story Still Gotta Work');
    await page.locator('#manhwa-query').press('Enter');
    await page.locator('#manhwa-results .novel-result').first().waitFor({ timeout: 150_000 });
    state.manhwaResultCount = await page.locator('#manhwa-results .novel-result').count();
    state.manhwaFirstTitle = await page.locator('#manhwa-results .novel-result strong').first().textContent();
    state.manhwaFirstMeta = await page.locator('#manhwa-results .novel-result small').first().textContent();
    await page.keyboard.press('Escape');
    state.manhwaModalClosed = await page.locator('#manhwa-search-modal').evaluate(
      modal => modal.classList.contains('hidden'),
    );
  } catch (error) {
    state.stepError = error.message;
    state.novelError = await page.locator('#novel-search-error').textContent().catch(() => '');
    state.manhwaError = await page.locator('#manhwa-search-error').textContent().catch(() => '');
  }

  const assertions = {
    novelExactFirst: /shadow slave/i.test(state.novelFirstTitle || ''),
    novelEscape: state.novelModalClosed === true,
    manhwaExactFirst: /ghost story/i.test(state.manhwaFirstTitle || ''),
    manhwaCoverage: /\b27 main chapters\b/i.test(state.manhwaFirstMeta || ''),
    manhwaEscape: state.manhwaModalClosed === true,
  };
  console.log(JSON.stringify({ state, assertions, failures }, null, 2));
  await app.close().catch(() => {});
  fs.rmSync(profile, { recursive: true, force: true });
  if (state.stepError || failures.length || Object.values(assertions).some(value => !value)) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  fs.rmSync(profile, { recursive: true, force: true });
  process.exitCode = 1;
});

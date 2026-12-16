const { _electron: electron } = require('playwright');
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { revealNavigation } = require('./background-test-utils');

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-manhwa-options-'));
  const series = { id: 'test-series', title: 'Test Series', source: 'weebcentral', sourceId: '/series/test/Test', chapters: [], addedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(profile, 'sanctum-data.json'), JSON.stringify({ books: {}, playback: {}, bookmarks: {}, cloudBooks: {}, collections: {}, manhwa: { [series.id]: series } }));
  const env = { ...process.env, SANCTUM_TEST_USER_DATA: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [path.resolve(__dirname, '..')], env });
  try {
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.waitForSelector('#design-nav');
    await revealNavigation(page);
    await page.locator('[data-nav="manhwa"]').click();
    await page.locator('[data-item="test-series"] [data-menu]').click();
    await page.locator('#design-item-menu:not(.hidden)').waitFor();
    await page.locator('[data-item-action="artwork"]').click();
    await page.locator('#design-artwork:not(.hidden)').waitFor();
    await page.locator('#design-artwork [data-design-close]').click();
    await page.locator('[data-item="test-series"] [data-menu]').click();
    page.once('dialog', dialog => dialog.dismiss());
    await page.locator('[data-item-action="delete"]').click();
    assert.equal(await page.locator('[data-item="test-series"]').count(), 1);
    await page.locator('[data-item="test-series"] [data-menu]').click();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('[data-item-action="delete"]').click();
    await page.locator('[data-item="test-series"]').waitFor({ state: 'detached' });
    assert.equal((await page.evaluate(() => api.manhwa.getLibrary())).length, 0);
    assert(!JSON.parse(fs.readFileSync(path.join(profile, 'sanctum-data.json'))).manhwa['test-series']);
    assert.deepEqual(errors, []);
    console.log('Options, artwork, cancelled deletion, and persisted deletion passed in a temporary library.');
  } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-gateway-theme-'));
const launchEnv = { ...process.env, SANCTUM_TEST_USER_DATA: profile };
delete launchEnv.ELECTRON_RUN_AS_NODE;

fs.writeFileSync(path.join(profile, 'sanctum-data.json'), JSON.stringify({
  books: {},
  playback: {},
  bookmarks: {},
  cloudBooks: {},
  collections: {},
  manhwa: {},
  screens: {},
  screenPlayback: {},
}));

(async () => {
  const failures = [];
  const state = {};
  const app = await electron.launch({ args: [root], env: launchEnv });
  const page = await app.firstWindow();
  page.on('pageerror', error => failures.push(`page: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') failures.push(`console: ${message.text()}`);
  });

  try {
    await page.waitForLoadState('domcontentloaded');
    const toggle = page.locator('#gateway-theme-toggle');
    const nocturneHero = page.locator('.sanctum-keeper-current');
    const etherealHero = page.locator('.sanctum-keeper-ethereal');
    await Promise.all([nocturneHero, etherealHero].map(locator =>
      locator.evaluate(image => image.complete
        ? true
        : new Promise(resolve => image.addEventListener('load', () => resolve(true), { once: true })))));

    state.initialLabel = (await toggle.locator('span').textContent())?.trim();
    state.initialTheme = await page.locator('#sanctum-gateway').getAttribute('data-theme');
    state.nocturneHeroSource = await nocturneHero.getAttribute('src');
    state.heroSource = await etherealHero.getAttribute('src');
    await page.screenshot({ path: path.join(root, 'sanctum-nocturne-smoke.png'), fullPage: true });

    await toggle.click();
    await page.waitForTimeout(1250);
    state.awakenedLabel = (await toggle.locator('span').textContent())?.trim();
    state.awakenedPressed = await toggle.getAttribute('aria-pressed');
    state.awakenedClass = await page.locator('html').evaluate(element =>
      element.classList.contains('sanctum-theme-ethereal'));
    state.savedTheme = await page.evaluate(() => localStorage.getItem('sanctum-theme'));
    state.awakenedOpacity = Number(await etherealHero.evaluate(element =>
      getComputedStyle(element).opacity));
    state.nocturneOpacity = Number(await page.locator('.sanctum-keeper-current').evaluate(element =>
      getComputedStyle(element).opacity));
    await page.screenshot({ path: path.join(root, 'sanctum-ethereal-smoke.png'), fullPage: true });

    await page.reload({ waitUntil: 'domcontentloaded' });
    state.persistedLabel = (await page.locator('#gateway-theme-toggle span').textContent())?.trim();
    state.persistedClass = await page.locator('html').evaluate(element =>
      element.classList.contains('sanctum-theme-ethereal'));

    await page.locator('#gateway-theme-toggle').click();
    await page.waitForTimeout(1250);
    state.returnedLabel = (await page.locator('#gateway-theme-toggle span').textContent())?.trim();
    state.returnedTheme = await page.locator('#sanctum-gateway').getAttribute('data-theme');
  } catch (error) {
    state.stepError = error.message;
  } finally {
    await app.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }

  const assertions = {
    startsNocturne: state.initialLabel === 'Nocturne' && state.initialTheme === 'nocturne',
    usesNocturneFlorals: /sanctum-nocturne-florals-v1\.png/i.test(state.nocturneHeroSource || ''),
    usesFloralHero: /sanctum-ethereal-lilies-v1\.png/i.test(state.heroSource || ''),
    awakens: state.awakenedLabel === 'Ethereal'
      && state.awakenedPressed === 'true'
      && state.awakenedClass === true,
    crossfades: state.awakenedOpacity > 0.95 && state.nocturneOpacity < 0.05,
    savesPreference: state.savedTheme === 'ethereal',
    survivesReload: state.persistedLabel === 'Ethereal' && state.persistedClass === true,
    returnsNocturne: state.returnedLabel === 'Nocturne' && state.returnedTheme === 'nocturne',
    noRuntimeErrors: failures.length === 0,
  };
  console.log(JSON.stringify({ state, assertions, failures }, null, 2));
  if (!Object.values(assertions).every(Boolean)) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

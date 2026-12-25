const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-screen-seal-'));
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
    const tab = page.locator('.realm-tab[data-media="screen"]');
    await tab.hover();
    state.ariaDisabled = await tab.getAttribute('aria-disabled');
    state.sealAsset = await tab.evaluate(element =>
      getComputedStyle(element, '::after').backgroundImage,
    );
    state.enterLabel = await page.locator('#realm-enter span').textContent();
    state.enterDisabled = await page.locator('#realm-enter').isDisabled();
    await tab.dispatchEvent('click');
    await page.waitForTimeout(750);
    state.gatewayVisible = await page.locator('#sanctum-gateway').isVisible();
    state.screenHidden = await page.locator('#screen-realm').evaluate(
      element => element.classList.contains('hidden'),
    );
    await page.screenshot({ path: path.join(root, 'screen-sealed-smoke.png'), fullPage: true });
  } catch (error) {
    state.stepError = error.message;
  } finally {
    await app.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }

  const assertions = {
    markedSealed: state.ariaDisabled === 'true',
    chainsRendered: /sanctum-chains\.png/i.test(state.sealAsset || ''),
    entryDisabled: state.enterDisabled === true && /wing sealed/i.test(state.enterLabel || ''),
    gatewayRemains: state.gatewayVisible === true,
    routeClosed: state.screenHidden === true,
    noRuntimeErrors: failures.length === 0,
  };
  console.log(JSON.stringify({ state, assertions, failures }, null, 2));
  if (!Object.values(assertions).every(Boolean)) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

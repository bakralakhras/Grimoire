const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-ethereal-archive-'));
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
    await page.locator('#gateway-theme-toggle').click();
    await page.locator('.realm-tab[data-media="books"]').click();
    await page.locator('#archive-realm').waitFor({ state: 'visible' });

    await page.evaluate(() => {
      const shelves = document.getElementById('archive-shelves');
      document.getElementById('archive-empty')?.classList.add('hidden');
      shelves.className = 'archive-shelves archive-shelves-single';
      shelves.style.setProperty('--archive-shelf-height', 'min(62vh, 560px)');
      shelves.style.setProperty('--archive-spine-width', '68px');
      shelves.style.setProperty('--archive-spine-height', '310px');
      shelves.innerHTML = `
        <div class="archive-shelf archive-shelf-sparse" data-shelf="1">
          <span class="archive-vault-index" data-ethereal-label="CURRENT 01 / WRITTEN WORLDS">VAULT 01 / WRITTEN WORLDS</span>
          <span class="archive-vault-keystone" aria-hidden="true"><i></i></span>
          <div class="archive-spines">
            <button class="archive-spine" style="--spine-shift:0px">
              <span class="archive-spine-cover" style="background:
                linear-gradient(90deg,rgba(255,255,255,.18),transparent 22%,rgba(0,0,0,.2)),
                linear-gradient(180deg,#102d5f,#225fa0 42%,#071b41)"></span>
            </button>
            <button class="archive-spine selected" style="--spine-shift:0px">
              <span class="archive-spine-cover" style="background:
                linear-gradient(90deg,rgba(255,255,255,.16),transparent 20%,rgba(0,0,0,.18)),
                linear-gradient(180deg,#dbe9f7,#789fcb 46%,#173d72)"></span>
            </button>
            <button class="archive-spine" style="--spine-shift:0px">
              <span class="archive-spine-cover" style="background:
                linear-gradient(90deg,rgba(255,255,255,.12),transparent 26%,rgba(0,0,0,.22)),
                linear-gradient(180deg,#14243d,#632d42 50%,#111d38)"></span>
            </button>
            <button class="archive-spine" style="--spine-shift:0px">
              <span class="archive-spine-cover" style="background:
                linear-gradient(90deg,rgba(255,255,255,.16),transparent 24%,rgba(0,0,0,.2)),
                linear-gradient(180deg,#e8edf4,#8aa7c9 50%,#3f5f83)"></span>
            </button>
          </div>
          <div class="archive-shelf-edge">
            <span data-ethereal-label="HORIZON 01">RELIQUARY 01</span>
            <b>SANCTUM / PRIVATE ARCHIVE / MMXXVI</b>
          </div>
        </div>`;
      shelves.classList.remove('hidden');
    });

    await page.waitForTimeout(850);
    state.theme = await page.locator('html').evaluate(element =>
      element.classList.contains('sanctum-theme-ethereal'));
    state.archiveVisible = await page.locator('#archive-realm').isVisible();
    state.keystoneHidden = await page.locator('.archive-vault-keystone').evaluate(element =>
      getComputedStyle(element).display === 'none');
    state.shelfBackground = await page.locator('.archive-shelf').evaluate(element =>
      getComputedStyle(element).backgroundImage);
    state.edgeShape = await page.locator('.archive-shelf-edge').evaluate(element =>
      getComputedStyle(element).clipPath);
    state.horizonLabel = await page.locator('.archive-shelf-edge span').evaluate(element =>
      getComputedStyle(element, '::after').content);
    state.archiveColor = await page.locator('#archive-realm').evaluate(element =>
      getComputedStyle(element).color);
    state.bodyBackground = await page.locator('body').evaluate(element =>
      getComputedStyle(element).backgroundColor);
    await page.screenshot({
      path: path.join(root, 'sanctum-ethereal-archive-smoke.png'),
      fullPage: true,
    });
  } catch (error) {
    state.stepError = error.message;
  } finally {
    await app.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }

  const assertions = {
    opensFreshTheme: state.theme === true && state.archiveVisible === true,
    removesDarkVault: state.keystoneHidden === true && state.shelfBackground === 'none',
    usesHorizonPlinth: /polygon/i.test(state.edgeShape || '') && /HORIZON 01/i.test(state.horizonLabel || ''),
    usesDeepBlueInk: state.archiveColor === 'rgb(6, 38, 84)',
    usesAirBackground: state.bodyBackground === 'rgb(220, 232, 245)',
    noRuntimeErrors: failures.length === 0,
  };
  console.log(JSON.stringify({ state, assertions, failures }, null, 2));
  if (!Object.values(assertions).every(Boolean)) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

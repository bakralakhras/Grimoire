const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-auth-entry-'));
const launchEnv = {
  ...process.env,
  SANCTUM_TEST_USER_DATA: profile,
  SANCTUM_TEST_AUTH_REQUIRED: '1',
};
delete launchEnv.ELECTRON_RUN_AS_NODE;

(async () => {
  const failures = [];
  const app = await electron.launch({ args: [root], env: launchEnv });
  const page = await app.firstWindow();
  page.on('pageerror', error => failures.push(error.message));
  try {
    await page.locator('#auth-form-wrap:not(.hidden)').waitFor({ state: 'visible' });
    const state = await page.evaluate(() => ({
      overlayVisible: getComputedStyle(document.querySelector('#auth-overlay')).display !== 'none',
      emailVisible: document.querySelector('#auth-email').getBoundingClientRect().width > 0,
      passwordVisible: document.querySelector('#auth-password').getBoundingClientRect().width > 0,
      submitLabel: document.querySelector('#auth-submit').textContent.trim(),
      openingClass: document.body.classList.contains('sanctum-opening'),
    }));
    await page.evaluate(() => localStorage.setItem('sanctum-theme', 'ethereal'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#auth-form-wrap:not(.hidden)').waitFor({ state: 'visible' });
    Object.assign(state, await page.evaluate(() => ({
      etherealTitleColor: getComputedStyle(document.querySelector('#auth-overlay .auth-title')).color,
      etherealSubtitleColor: getComputedStyle(document.querySelector('#auth-overlay .auth-subtitle')).color,
      etherealButtonBackground: getComputedStyle(document.querySelector('#auth-submit')).backgroundColor,
      etherealButtonColor: getComputedStyle(document.querySelector('#auth-submit')).color,
    })));
    await page.locator('#design-show-password').click();
    state.passwordVisibleOnRequest = await page.locator('#auth-password').getAttribute('type') === 'text';
    await page.locator('#design-forgot-password').click();
    state.recoveryVisible = await page.locator('#design-recovery').isVisible();
    await page.keyboard.press('Escape');
    state.recoveryCloses = await page.locator('#design-recovery').isHidden();
    const assertions = {
      visibleOverOpening: state.overlayVisible && state.openingClass,
      fieldsReachable: state.emailVisible && state.passwordVisible,
      recoveryControls: state.passwordVisibleOnRequest && state.recoveryVisible && state.recoveryCloses,
      signInReady: state.submitLabel === 'Sign In',
      etherealContrast:
        state.etherealTitleColor === 'rgb(6, 38, 84)'
        && state.etherealSubtitleColor === 'rgb(93, 118, 149)'
        && state.etherealButtonBackground === 'rgb(34, 101, 162)'
        && state.etherealButtonColor === 'rgb(255, 255, 255)',
      noRuntimeErrors: failures.length === 0,
    };
    console.log(JSON.stringify({ state, assertions, failures }, null, 2));
    if (!Object.values(assertions).every(Boolean)) process.exitCode = 1;
  } finally {
    await app.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

const { _electron: electron } = require('playwright');
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { revealNavigation } = require('./background-test-utils');

(async () => {
  const env = { ...process.env, SANCTUM_TEST_USER_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-copy-')) };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [path.resolve(__dirname, '..')], env });
  try {
    const page = await app.firstWindow();
    await page.waitForSelector('#design-nav');
    await revealNavigation(page);
    await page.locator('[data-nav="home"]').click();
    const copy = page.locator('.gateway-overline');
    const before = await copy.textContent();
    const heading = await page.locator('.gateway-title-lockup h1').boundingBox();
    await page.waitForFunction(initial => document.querySelector('.gateway-overline').textContent !== initial, before);
    await page.waitForTimeout(700);
    const after = await page.locator('.gateway-title-lockup h1').boundingBox();
    assert.equal(after.y, heading.y, 'Rotating copy must not shift the heading');
    assert.equal(await page.locator('.gateway-manifesto br').count(), 1);
    await revealNavigation(page);
    await page.locator('[data-nav="books"]').click();
    const paused = await copy.textContent();
    await page.waitForTimeout(7000);
    assert.equal(await copy.textContent(), paused, 'Copy should pause away from home');
    console.log('Home copy rotates in pairs, keeps layout stable, and pauses away from home.');
  } finally {
    await app.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

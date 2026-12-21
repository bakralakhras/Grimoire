'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright');
const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-zoom-'));
let app;
async function launch() {
  const env = { ...process.env, SANCTUM_TEST_USER_DATA: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ args: [root], env });
  const page = await app.firstWindow();
  await page.waitForFunction(() => Boolean(window.api?.zoom));
  return page;
}
async function factor() { return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/src/index.html')).webContents.getZoomFactor()); }
async function expected(page, value) {
  let actual = await factor();
  for (let i = 0; i < 50 && Math.abs(actual - value) >= .00001; i++) {
    await new Promise(resolve => setTimeout(resolve, 20)); actual = await factor();
  }
  assert.ok(Math.abs(actual - value) < .00001, `Zoom must change the actual Chromium page scale: expected ${value}, got ${actual}`);
  assert.ok(Math.abs(await page.evaluate(() => api.zoom.get()) - value) < .00001, 'App zoom state must match the displayed scale');
}
(async () => {
  let page = await launch();
  await expected(page, 1);
  await page.mouse.move(500, 350);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expected(page, Math.exp(.12));
  const wheelFactor = await factor();
  await page.mouse.wheel(0, 100);
  assert.equal(await factor(), wheelFactor, 'Scrolling without Ctrl must not zoom');
  await page.keyboard.press('Control+0');
  await expected(page, 1);

  await page.evaluate(() => { const input = document.createElement('input'); document.body.append(input); input.focus(); });
  await page.keyboard.press('Control+=');
  await expected(page, 1.1);
  await page.keyboard.press('Control+-');
  await expected(page, 1);
  await page.keyboard.press('Control+Shift+=');
  await expected(page, 1.1);
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/src/index.html')).webContents;
    contents.sendInputEvent({ type: 'keyDown', keyCode: '0', modifiers: ['control'] });
    contents.sendInputEvent({ type: 'keyUp', keyCode: '0', modifiers: ['control'] });
  });
  await expected(page, 1);
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/src/index.html')).webContents;
    contents.sendInputEvent({ type: 'keyDown', keyCode: '=', modifiers: ['control'] });
    contents.sendInputEvent({ type: 'keyUp', keyCode: '=', modifiers: ['control'] });
  });
  await expected(page, 1.1);

  await page.evaluate(() => {
    for (let i = 0; i < 24; i++) window.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -240, bubbles: true, cancelable: true }));
  });
  await expected(page, 5);
  assert.equal(await page.locator('#app-zoom-status').textContent(), '500% · Ctrl + 0 to reset');
  await page.keyboard.press('Control+0');
  await expected(page, 1);
  await page.evaluate(() => {
    for (let i = 0; i < 24; i++) window.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: 240, bubbles: true, cancelable: true }));
  });
  await expected(page, .25);
  await page.keyboard.press('Control+0');
  await expected(page, 1);
  await page.keyboard.press('Control+=');
  await expected(page, 1.1);
  await app.close(); app = null;
  assert.ok(Math.abs(JSON.parse(fs.readFileSync(path.join(profile, 'app-zoom.json'), 'utf8')).factor - 1.1) < .00001);
  page = await launch();
  await expected(page, 1.1);
  await page.keyboard.press('Control+0');
  await expected(page, 1);
  console.log('Native app zoom: real Ctrl+wheel, normal scrolling, keyboard/input shortcuts, 25–500% range, reset at both limits, and restart persistence passed.');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (app) await app.close();
  const resolved = path.resolve(profile);
  if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith('sanctum-zoom-')) fs.rmSync(resolved, { recursive: true, force: true });
});

'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { launch, revealNavigation, openEditor, choose } = require('./background-test-utils');

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-hover-navigation-'));
  const image = path.join(profile, 'wallpaper.png');
  await sharp({ create: { width: 1920, height: 1200, channels: 3, background: '#2c4357' } }).png().toFile(image);
  const { app, page, errors } = await launch(profile);
  const hidden = () => page.waitForFunction(() => {
    const header = document.querySelector('#design-window-header');
    return !header.classList.contains('is-revealed') && Number(getComputedStyle(header).opacity) < .01;
  });
  const shown = () => page.waitForFunction(() => document.querySelector('#design-window-header').classList.contains('is-revealed') && Number(getComputedStyle(document.querySelector('#design-window-header')).opacity) > .99);
  try {
    await page.mouse.move(500, 400); await hidden();
    assert.equal(await page.locator('#design-nav-reveal').getAttribute('aria-expanded'), 'false');
    const hitAtOldRow = await page.evaluate(() => document.elementFromPoint(400, 50)?.closest('#design-nav')?.id || null);
    assert.equal(hitAtOldRow, null, 'A concealed panel cannot intercept Home clicks');
    assert.equal(await page.evaluate(() => document.elementFromPoint(innerWidth - 23, 14)?.closest('#design-window-header')?.id || null), null, 'Hidden window controls cannot intercept artwork');
    await revealNavigation(page);
    assert(await page.locator('#btn-close').evaluate(button => {
      const rect = button.getBoundingClientRect();
      return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest('button') === button;
    }), 'The close button is clickable after revealing the whole header');
    await page.locator('#btn-maximize').hover(); await page.waitForTimeout(350); await shown();
    await page.locator('[data-nav="books"]').hover();
    await page.waitForTimeout(300); await shown();
    await page.locator('[data-nav="books"]').click();
    await page.locator('#archive-realm:not(.hidden)').waitFor();
    assert.equal(await page.locator('#archive-realm').evaluate(element => getComputedStyle(element).paddingTop), '0px');
    assert.equal(await page.locator('#design-window-header').evaluate(header => header.classList.contains('is-revealed')), false, 'Selecting a library releases its top action buttons immediately');
    await page.mouse.move(500, 400); await hidden();
    // Mouse clicks must not leave the panel pinned through retained focus.
    assert.equal(await page.locator('[data-nav="books"]').evaluate(button => button === document.activeElement), true);
    await page.keyboard.press('F6'); await shown();
    assert.equal(await page.locator('[data-nav="home"]').evaluate(button => button === document.activeElement), true);
    await page.keyboard.press('Tab'); await shown();
    await page.keyboard.press('Escape'); await hidden();
    await page.locator('#design-nav-reveal').focus();
    await page.keyboard.press('Enter'); await shown();
    await page.keyboard.press('Enter'); // Home button
    await page.locator('#sanctum-gateway:not(.hidden)').waitFor();
    await page.keyboard.press('Escape'); await hidden();
    await revealNavigation(page);
    await page.locator('#design-preferences-open').click();
    await page.locator('#design-preferences:not(.hidden)').waitFor();
    await page.mouse.move(500, 400); await hidden();
    const focused = await page.evaluate(() => document.activeElement.id);
    await page.keyboard.press('F6');
    assert.equal(await page.evaluate(() => document.activeElement.id), focused, 'F6 must not move focus behind an open dialog');
    await page.locator('#design-preferences [data-design-close]').click();
    await openEditor(page); await choose(app, page, image);
    await page.waitForFunction(() => document.querySelector('#design-background-status').textContent === 'Background saved.');
    await page.locator('#design-background [data-design-close]').click();
    await page.mouse.move(500, 400); await hidden();
    const frame = () => page.locator('.sanctum-keeper-current').evaluate(image => {
      const box = image.getBoundingClientRect();
      return { top: box.top, width: box.width, height: box.height, position: image.style.objectPosition };
    });
    const before = await frame();
    assert.equal(before.top, 0, 'Artwork fills the entire window, including the former title bar');
    await page.screenshot({ path: path.join(profile, 'home-panel-hidden.png') });
    await revealNavigation(page); assert.deepEqual(await frame(), before, 'Hovering must not resize or reposition the background');
    await page.screenshot({ path: path.join(profile, 'home-panel-revealed.png') });
    const windowState = state => app.evaluate(async ({ BrowserWindow }, state) => {
      const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('index.html'));
      for (let attempt = 0; attempt < 50; attempt++) {
        const matches = state === 'maximized' ? window.isMaximized() : state === 'minimized' ? window.isMinimized() : !window.isMinimized() && !window.isMaximized();
        if (matches) return true;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      return false;
    }, state);
    await page.locator('#btn-maximize').click(); assert(await windowState('maximized'));
    await revealNavigation(page); await page.locator('#btn-maximize').click(); assert(await windowState('normal'));
    await revealNavigation(page); await page.locator('#btn-minimize').click(); assert(await windowState('minimized'));
    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('index.html'));
      window.restore(); window.show(); window.focus();
    });
    assert(await windowState('normal'));
    await revealNavigation(page);
    await app.evaluate(({ ipcMain }) => {
      global.__headerCloseListeners = ipcMain.listeners('window:close');
      ipcMain.removeAllListeners('window:close');
      ipcMain.on('window:close', () => { global.__headerCloseInvoked = true; });
    });
    await page.locator('#btn-close').click();
    assert(await app.evaluate(async () => {
      for (let attempt = 0; attempt < 50 && !global.__headerCloseInvoked; attempt++) await new Promise(resolve => setTimeout(resolve, 20));
      return global.__headerCloseInvoked;
    }), 'Close sends the real window-close command');
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeAllListeners('window:close');
      for (const listener of global.__headerCloseListeners) ipcMain.on('window:close', listener);
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert(await page.locator('#design-window-header').evaluate(header => parseFloat(getComputedStyle(header).transitionDuration) < .001));
    // The existing reader/auth shell owns whether main navigation is available.
    await page.evaluate(() => { document.querySelector('#reading-chamber').classList.remove('hidden'); });
    await page.waitForFunction(() => document.querySelector('#design-nav').classList.contains('hidden'));
    await page.mouse.move(500, 400); await hidden(); await page.keyboard.press('F6'); await shown();
    assert.equal(await page.locator('#design-nav').isVisible(), false);
    assert.equal(await page.locator('#btn-minimize').evaluate(button => button === document.activeElement), true, 'Window controls remain keyboard-accessible in readers');
    await page.keyboard.press('Escape'); await hidden();
    await page.evaluate(() => { document.querySelector('#reading-chamber').classList.add('hidden'); });
    await page.waitForFunction(() => !document.querySelector('#design-nav-reveal').classList.contains('hidden'));
    assert.deepEqual(errors, []);
    fs.mkdirSync(path.resolve('dist/hover-navigation-review'), { recursive: true });
    for (const filename of ['home-panel-hidden.png', 'home-panel-revealed.png']) fs.copyFileSync(path.join(profile, filename), path.resolve('dist/hover-navigation-review', filename));
    console.log('Full header: all chrome hides, edge reveal, working maximize/restore/minimize/close, keyboard/F6/Escape, dialog focus, zero reserved space, stable background crop, reduced motion, and reader window controls passed.');
  } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

'use strict';

const { _electron: electron } = require('playwright');
const path = require('path');

async function launch(profile, scale = 1) {
  const env = { ...process.env, SANCTUM_TEST_USER_DATA: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  const packaged = process.env.SANCTUM_TEST_EXECUTABLE;
  const app = await electron.launch(packaged
    ? { executablePath: path.resolve(packaged), args: [`--user-data-dir=${profile}`, `--force-device-scale-factor=${scale}`], cwd: profile, env }
    : { args: [path.resolve(__dirname, '..'), `--force-device-scale-factor=${scale}`], env });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  if (packaged) {
    // Isolated fixture only. The main process has no authenticated account.
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('auth:getSession');
      ipcMain.handle('auth:getSession', () => ({ testBypass: true }));
    });
    await page.reload();
  }
  page.setDefaultTimeout(15000);
  await page.waitForSelector('#design-nav');
  return { app, page, errors };
}

async function openEditor(page) {
  await revealNavigation(page);
  await page.locator('[data-nav="home"]').click();
  await page.locator('#sanctum-gateway:not(.hidden)').waitFor();
  const point = await page.evaluate(() => ({ x: innerWidth * .86, y: innerHeight * .4 }));
  await page.mouse.move(point.x, point.y);
  await page.mouse.down({ button: 'right' });
  await page.waitForTimeout(850);
  await page.mouse.up({ button: 'right' });
  await page.locator('#design-background:not(.hidden)').waitFor();
}

async function choose(app, page, file) {
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: !file, filePaths: file ? [file] : [] });
  }, file);
  await page.locator('#design-background-choose').click();
}

async function saveLayout(page) {
  await page.locator('#design-background-position').click();
  await page.waitForFunction(() => document.querySelector('#design-background-status').textContent === 'Image layout saved.');
}

async function revealNavigation(page) {
  await page.mouse.move(12, 10);
  await page.waitForFunction(() => {
    const header = document.querySelector('#design-window-header');
    return header.classList.contains('is-revealed') && Number(getComputedStyle(header).opacity) > .99;
  });
}

module.exports = { launch, openEditor, choose, saveLayout, revealNavigation };

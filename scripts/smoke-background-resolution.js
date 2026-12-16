'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const sharp = require('sharp');
const { launch } = require('./background-test-utils');

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-background-resolution-'));
  const { app, page, errors } = await launch(profile);
  try {
    const source = await sharp(Buffer.from('<svg width="3840" height="2160"><defs><pattern id="p" width="32" height="32" patternUnits="userSpaceOnUse"><rect width="32" height="32" fill="#275683"/><path d="M0 0L32 32M32 0L0 32" stroke="white" stroke-width="1"/></pattern></defs><rect width="3840" height="2160" fill="url(#p)"/></svg>')).jpeg({ quality: 95 }).toBuffer();
    const result = await page.evaluate(bytes => api.homeBackground.set({ theme: 'nocturne', filename: 'source.jpg', imageData: new Uint8Array(bytes) }), [...source]);
    assert.ok(!result.error, result.error);
    const file = fileURLToPath(result.backgrounds.nocturne);
    const metadata = await sharp(file).metadata();
    assert.equal(metadata.width, 3840); assert.equal(metadata.height, 2160); assert.equal(metadata.format, 'png');
    assert.deepEqual(await sharp(file).removeAlpha().raw().toBuffer(), await sharp(source).removeAlpha().raw().toBuffer(), '4K pixels are preserved without a second lossy encode or sharpening');
    assert.deepEqual(fs.readFileSync(fileURLToPath(result.backgrounds.originals.nocturne)), source);
    const config = path.join(profile, 'home-backgrounds.json'); const before = fs.readFileSync(config);
    // All calls from another renderer are rejected before a dialog, disk read,
    // image job, or reset can occur, even with the real preload bridge.
    const denied = await app.evaluate(async ({ BrowserWindow }, preload) => {
      const child = new BrowserWindow({ show: false, webPreferences: { preload, contextIsolation: true, nodeIntegration: false } });
      try {
        await child.loadURL('about:blank');
        return await child.webContents.executeJavaScript('Promise.all([api.homeBackground.get(),api.homeBackground.choose({theme:"nocturne"}),api.homeBackground.set({theme:"nocturne",reset:true}),api.homeBackground.layout({theme:"nocturne",x:0}),api.homeBackground.appearance({theme:"nocturne",enabled:true}),api.homeBackground.sync({mode:"ethereal"})])');
      } finally { child.destroy(); }
    }, path.resolve(__dirname, '../preload.js'));
    assert.equal(denied.length, 6); for (const response of denied) assert.match(response.error, /restricted/);
    assert.deepEqual(fs.readFileSync(config), before);
    const spoofed = await app.evaluate(async ({ ipcMain, BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().startsWith('file:'));
      return await ipcMain._invokeHandlers.get('homeBackground:get')({ sender: window.webContents, senderFrame: { url: window.webContents.getURL() } });
    });
    assert.match(spoofed.error, /restricted/, 'A matching URL alone cannot impersonate the main frame');
    const small = await sharp({ create: { width: 400, height: 700, channels: 3, background: '#526a8c' } }).jpeg().toBuffer();
    const native = await page.evaluate(bytes => api.homeBackground.set({ theme: 'nocturne', filename: 'small.jpg', imageData: new Uint8Array(bytes) }), [...small]);
    assert.ok(!native.error, native.error); assert.equal(native.backgrounds.layout.nocturne.width, 400);
    const enlarged = await page.evaluate(() => api.homeBackground.layout({ theme: 'nocturne', quality: '4k' }));
    assert.ok(!enlarged.error, enlarged.error);
    const upscaled = await sharp(fileURLToPath(enlarged.backgrounds.nocturne)).metadata();
    assert.equal(Math.max(upscaled.width, upscaled.height), 3840);
    assert.deepEqual(errors, []);
    console.log('Background IPC: pixel-exact native 4K, immutable upload, explicit enlargement, and rejection of all six operations from foreign/spoofed frames passed.');
  } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

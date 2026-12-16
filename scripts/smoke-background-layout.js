'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const sharp = require('sharp');
const { launch, openEditor, choose, saveLayout } = require('./background-test-utils');

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-background-layout-'));
  const image = path.join(profile, 'portrait.png');
  const stripe = await sharp({ create: { width: 600, height: 150, channels: 3, background: '#ff0000' } }).png().toBuffer();
  await sharp({ create: { width: 600, height: 1400, channels: 3, background: '#007744' } }).composite([{ input: stripe, top: 0, left: 0 }, { input: stripe, top: 1250, left: 0 }]).png().toFile(image);
  const original = fs.readFileSync(image);
  let app;
  try {
    let result = await launch(profile); app = result.app; let page = result.page;
    await openEditor(page); await choose(app, page, image);
    await page.waitForFunction(() => document.querySelector('#design-background-status').textContent === 'Background saved.');
    const frame = page.locator('.design-background-preview');
    const drag = async (dx, dy) => {
      await frame.scrollIntoViewIfNeeded(); const bounds = await frame.boundingBox();
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2); await page.mouse.down();
      await page.mouse.move(bounds.x + bounds.width / 2 + dx, bounds.y + bounds.height / 2 + dy, { steps: 8 }); await page.mouse.up();
    };
    await drag(0, 55);
    const unchanged = await page.evaluate(() => api.homeBackground.get());
    assert.equal(unchanged.layout.nocturne.y, 50, 'Dragging previews without committing half-finished positions');
    await saveLayout(page);
    const positioned = await page.evaluate(() => api.homeBackground.get());
    assert(positioned.layout.nocturne.y < 50);
    assert.equal(positioned.nocturne, unchanged.nocturne, 'A pan must not replace or crop the full-resolution asset');
    await page.locator('#design-background-fit').selectOption('landscape'); await saveLayout(page);
    assert.equal(await page.locator('.sanctum-keeper-current').evaluate(image => getComputedStyle(image).objectFit), 'contain');
    await drag(55, 0); await saveLayout(page);
    const saved = await page.evaluate(() => api.homeBackground.get());
    assert(saved.layout.nocturne.x > 50, 'Dragging in full-image mode repositions the whole portrait');
    assert.equal(saved.layout.nocturne.width, 600); assert.equal(saved.layout.nocturne.height, 1400);
    await page.locator('#design-background-shade').press('Home'); await saveLayout(page);
    assert.equal(await page.locator('#sanctum-gateway > .design-home-image-shade').evaluate(element => getComputedStyle(element).opacity), '0');
    const footer = await page.locator('#design-background-position').boundingBox();
    assert(footer.y >= 0 && footer.y + footer.height <= await page.evaluate(() => innerHeight), 'Save stays visible without scrolling through advanced controls');
    for (const [width, height] of [[1024, 768], [1920, 1080], [2560, 1080], [1200, 1000]]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(() => {
        const frame = document.querySelector('.design-background-preview').getBoundingClientRect();
        const home = document.querySelector('.sanctum-keeper-current').getBoundingClientRect();
        return Math.abs(frame.width / frame.height - home.width / home.height) < .01;
      });
      const presentation = await page.evaluate(() => {
        const home = document.querySelector('.sanctum-keeper-current'), preview = document.querySelector('#design-background-preview');
        return { home: [home.src, getComputedStyle(home).objectFit, getComputedStyle(home).objectPosition], preview: [preview.src, getComputedStyle(preview).objectFit, getComputedStyle(preview).objectPosition], filter: getComputedStyle(home).filter, transform: getComputedStyle(home).transform };
      });
      assert.deepEqual(presentation.preview, presentation.home);
      assert.equal(presentation.filter, 'none'); assert.equal(presentation.transform, 'none');
    }
    assert.deepEqual(fs.readFileSync(image), original);
    assert.deepEqual(result.errors, []);
    await app.close();
    result = await launch(profile, 2); app = result.app; page = result.page;
    await page.waitForFunction(() => document.querySelector('.sanctum-keeper-current').classList.contains('custom-home-background'));
    assert.equal(await page.evaluate(() => devicePixelRatio), 2);
    assert.equal((await page.evaluate(() => api.homeBackground.get())).layout.nocturne.x, saved.layout.nocturne.x);
    await openEditor(page); await page.locator('#design-background-center').click(); await saveLayout(page);
    assert.equal((await page.evaluate(() => api.homeBackground.get())).layout.nocturne.x, 50);
    await page.locator('#design-background-fit').selectOption('cover'); await saveLayout(page);
    assert.equal(await page.locator('.sanctum-keeper-current').evaluate(image => getComputedStyle(image).objectFit), 'cover');
    assert.deepEqual(result.errors, []);
    console.log('Background UI: draft/save, full portrait, dragging, shading, visible Save, matching preview/Home at four aspect ratios, source preservation, 2x DPI, and restart persistence passed.');
  } finally { await app?.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

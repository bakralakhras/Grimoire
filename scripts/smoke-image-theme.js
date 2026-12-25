const { launch: launchApp, openEditor, choose, revealNavigation } = require('./background-test-utils');
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-image-theme-'));
  const image = path.join(profile, 'forest.png');
  const invalidImage = path.join(profile, 'invalid.png');
  fs.writeFileSync(invalidImage, 'not an image');
  await require('sharp')({ create: { width: 200, height: 120, channels: 3, background: '#247440' } }).png().toFile(image);
  let app;
  const launch = async () => { const result = await launchApp(profile); app = result.app; return result.page; };
  const backgroundColor = page => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--design-bg').trim());
  const checkHomeAccents = async page => {
    const colors = await page.evaluate(() => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--design-brass)';
      document.body.append(probe);
      const expected = getComputedStyle(probe).color;
      probe.remove();
      return {
        expected,
        line: getComputedStyle(document.querySelector('.realm-tab.active'), '::before').backgroundColor,
        number: getComputedStyle(document.querySelector('#realm-current')).color,
        label: getComputedStyle(document.querySelector('#realm-type')).color,
        arrow: getComputedStyle(document.querySelector('#realm-enter i')).color,
      };
    });
    for (const key of ['line', 'number', 'label', 'arrow']) assert.equal(colors[key], colors.expected, `${key} must follow the image palette`);
  };
  try {
    let page = await launch();
    await openEditor(page);
    assert(await page.locator('#design-background-adapt').isDisabled());
    await choose(app, page, null);
    await page.waitForFunction(() => document.querySelector('#design-background-status').textContent === 'Current background kept.');
    assert(await page.locator('#design-background-choose').isEnabled(), 'Cancellation must leave the button usable');
    await choose(app, page, invalidImage);
    await page.waitForFunction(() => document.querySelector('#design-background-status').textContent.includes('could not be opened'));
    assert(await page.locator('#design-background-choose').isEnabled(), 'An invalid file must allow retry');
    await choose(app, page, image);
    await page.waitForFunction(() => document.querySelector('#design-background-status').textContent === 'Background saved.');
    const original = await backgroundColor(page);
    await page.locator('#design-background-adapt').check();
    assert.equal(await backgroundColor(page), original, 'Preview must not apply the palette');
    await page.screenshot({ path: path.join(profile, 'palette-preview.png') });
    await page.locator('#design-background-apply').click();
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-image-nocturne'), null, { timeout: 15_000 });
    const adaptive = await backgroundColor(page);
    await checkHomeAccents(page);
    assert.notEqual(adaptive, original);
    assert.equal((await page.evaluate(() => api.homeBackground.get())).appearance.nocturne.enabled, true);
    await app.close();
    page = await launch();
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-image-nocturne'), null, { timeout: 15_000 });
    assert.equal(await backgroundColor(page), adaptive, 'Palette must persist across restart');
    await revealNavigation(page); await page.locator('#design-appearance').click();
    assert.equal(await backgroundColor(page), '#f0f4f8', 'Ethereal must keep its own palette');
    await openEditor(page);
    await choose(app, page, image);
    await page.waitForFunction(() => document.querySelector('#design-background-status').textContent === 'Background saved.');
    await page.locator('#design-background-adapt').check();
    await page.locator('#design-background-apply').click();
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-image-ethereal'));
    assert.notEqual(await backgroundColor(page), '#f0f4f8');
    await checkHomeAccents(page);
    await page.locator('#design-background [data-design-close]').click();
    await revealNavigation(page); await page.locator('#design-appearance').click();
    assert.equal(await backgroundColor(page), adaptive, 'Nocturne must retain its palette');
    await openEditor(page);
    await page.locator('#design-background-adapt').uncheck();
    await page.locator('#design-background-apply').click();
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-image-nocturne'));
    assert.equal(await backgroundColor(page), original);
    assert((await page.evaluate(() => api.homeBackground.get())).nocturne, 'Disabling adaptation must keep the image');
    await page.locator('#design-background-reset').click();
    await page.waitForFunction(() => document.querySelector('#design-background-status').textContent === 'Default background restored.');
    assert(await page.locator('#design-background-adapt').isDisabled());
    assert.equal((await page.evaluate(() => api.homeBackground.get())).appearance.ethereal.enabled, true, 'Reset must not change the other theme');
    console.log('Native picker flow, cancel, invalid-image retry, palette preview/apply, restart persistence, theme isolation, and reset passed.');
    console.log('Preview screenshot:', path.join(profile, 'palette-preview.png'));
  } finally { await app?.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require('assert/strict');
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const ts = require('../mobile/node_modules/typescript');
const JSZip = require('jszip');
const sharp = require('sharp');
const { chromium } = require('playwright');

function load(file) {
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { exports: module.exports, module, require: name => load(path.join(path.dirname(file), name + '.ts')) });
  return module.exports;
}
(async () => {
  const { panelDocument } = load(path.resolve('mobile/src/reader/panels.ts'));
  const zip = new JSZip();
  for (const index of [10, 2, 1]) zip.file(`${index}.png`, await sharp({ create: { width: 200, height: 600, channels: 3, background: '#334455' } }).png().toBuffer());
  zip.file('ignored.html', '<script>window.bad=true</script>');
  const encoded = await zip.generateAsync({ type: 'base64' });
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 700 } });
    await page.addInitScript(() => { window.messages = []; window.ReactNativeWebView = { postMessage: value => window.messages.push(JSON.parse(value)) }; });
    // setContent does not run init scripts, so inject the bridge explicitly.
    await page.evaluate(() => { window.messages = []; window.ReactNativeWebView = { postMessage: value => window.messages.push(JSON.parse(value)) }; });
    await page.setContent(panelDocument(encoded, .7, '#121313'));
    await page.waitForFunction(() => window.messages.some(message => message.type === 'ready'));
    assert.equal(await page.locator('img').count(), 3);
    assert.equal(await page.evaluate(() => window.bad), undefined);
    const resumed = await page.evaluate(() => scrollY / (document.documentElement.scrollHeight - innerHeight));
    assert(Math.abs(resumed - .7) < .01, 'Must resume the saved chapter position');
    await page.evaluate(() => scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * .5));
    await page.waitForTimeout(500);
    const progress = await page.evaluate(() => window.messages.filter(message => message.type === 'progress').at(-1));
    assert(Math.abs(progress.fraction - .5) < .01);
    await page.setContent(panelDocument('not-a-zip', 0, '#121313'));
    await page.waitForFunction(() => window.messages.some(message => message.type === 'error'));
    console.log('Mobile panels: CBZ pages, saved-position resume, scroll progress, non-image exclusion, and invalid chapter errors passed.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

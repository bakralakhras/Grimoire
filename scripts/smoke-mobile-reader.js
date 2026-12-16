'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('../mobile/node_modules/typescript');
const JSZip = require('jszip');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-mobile-reader-'));

function compile(source, target) {
  const code = fs.readFileSync(source, 'utf8');
  const result = ts.transpileModule(code, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  fs.writeFileSync(target, result.outputText);
}

async function fixtureEpub() {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', `<?xml version="1.0"?>
    <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
      <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
    </container>`);
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?>
    <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">sanctum-test</dc:identifier><dc:title>Sanctum Reader Test</dc:title><dc:language>en</dc:language></metadata>
      <manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest>
      <spine><itemref idref="chapter"/></spine>
    </package>`);
  zip.file('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc" id="toc"><h1>Contents</h1><ol><li><a href="chapter.xhtml">Chapter One</a></li></ol></nav></body></html>`);
  zip.file('OEBPS/chapter.xhtml', `<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter One</title></head><body><h1>Chapter One</h1><p>The mobile reader opened this publication.</p></body></html>`);
  return zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
}

(async () => {
  compile(path.join(root, 'mobile/src/reader/runtime.ts'), path.join(temporary, 'runtime.js'));
  compile(path.join(root, 'mobile/src/reader/document.ts'), path.join(temporary, 'document.js'));
  const { readerDocument } = require(path.join(temporary, 'document.js'));
  const encoded = await fixtureEpub();
  const html = readerDocument({ encoded, cfi: null, paper: '#ffffff', ink: '#111111', saved: '{}' })
    .replace('</head>', `<script>
      window.__sanctumMessages = [];
      window.ReactNativeWebView = { postMessage(value) { window.__sanctumMessages.push(JSON.parse(value)); } };
    </script></head>`);
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await page.setContent(html, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#status', { state: 'detached', timeout: 20_000 });
    await page.waitForFunction(() => window.__sanctumMessages.some((message) => message.type === 'progress'));
    assert.ok(page.frames().some((frame) => frame !== page.mainFrame()), 'EPUB rendition frame was created.');

    await page.getByRole('button', { name: 'Contents' }).click();
    await page.getByRole('button', { name: 'Chapter One' }).click();
    await page.getByRole('button', { name: 'Aa' }).click();
    await page.getByRole('slider', { name: 'Text size' }).evaluate(input => { input.value = '130'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Bookmarks' }).click();
    await page.getByRole('button', { name: 'Bookmark this page' }).click();
    await page.getByRole('button', { name: 'Remove bookmark' }).waitFor();

    await page.getByRole('button', { name: 'Close', exact: true }).click();
    const paragraph = () => page.frameLocator('#viewer iframe').first().getByText('The mobile reader opened this publication.', { exact: true });
    await paragraph().dblclick();
    await page.waitForFunction(() => document.body.classList.contains('focus-reading'));
    assert.equal(await page.locator('#tools').isVisible(), false);
    assert.equal(await page.locator('#progress').isVisible(), false);
    assert.equal(await page.evaluate(() => document.querySelector('#viewer').clientHeight), 844);
    await paragraph().dblclick();
    await page.waitForFunction(() => !document.body.classList.contains('focus-reading'));
    await page.getByRole('button', { name: 'Enter distraction-free reading' }).click();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.body.classList.contains('focus-reading'));
    // Real touch sequences: double-tap enters; a scroll-sized move must not toggle.
    await paragraph().evaluate(element => {
      for (let i = 0; i < 2; i++) {
        element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', isPrimary: true, clientX: 30, clientY: 30 }));
        element.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'touch', clientX: 30, clientY: 30 }));
      }
    });
    await page.waitForFunction(() => document.body.classList.contains('focus-reading'));
    await paragraph().evaluate(element => {
      element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', clientX: 30, clientY: 30 }));
      element.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch', clientX: 30, clientY: 120 }));
    });
    assert.equal(await page.evaluate(() => document.body.classList.contains('focus-reading')), true);
    await page.evaluate(() => window.sanctumSetFocus(false));
    assert.equal(await page.locator('#tools').isVisible(), true);
    const messages = await page.evaluate(() => window.__sanctumMessages);
    assert.ok(messages.some((message) => message.type === 'settings' && message.value.includes('"size":130')));
    assert.ok(messages.some((message) => message.type === 'progress' && typeof message.cfi === 'string'));
    assert.ok(!messages.some((message) => message.type === 'error'), JSON.stringify(messages));
    assert.ok(messages.some(message => message.type === 'focus' && message.focused === true));
    assert.ok(messages.some(message => message.type === 'focus' && message.focused === false));
    const originalSize = await paragraph().evaluate(element => parseFloat(getComputedStyle(element).fontSize));
    await page.getByRole('button', { name: 'Increase text size' }).click();
    assert.equal(await page.locator('#zoom-level').textContent(), '140%');
    await paragraph().evaluate(element => {
      const touch = (identifier, x) => new Touch({ identifier, target: element, clientX: x, clientY: 60 });
      element.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [touch(1, 100), touch(2, 200)] }));
      element.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [touch(1, 50), touch(2, 250)] }));
    });
    await page.waitForFunction(() => document.getElementById('zoom-level').textContent === '280%');
    await paragraph().evaluate(element => element.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [] })));
    assert.ok(await paragraph().evaluate(element => parseFloat(getComputedStyle(element).fontSize)) > originalSize * 2);
    assert.equal(await page.evaluate(() => window.visualViewport.scale), 1, 'Pinching enlarges text without enlarging the interface');
    assert.equal(await page.evaluate(() => document.body.classList.contains('focus-reading')), false, 'Pinching must not toggle focus');
    // Drive trusted browser touch input across the real iframe, rather than
    // relying only on synthetic events dispatched by the document.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 100, y: 240, id: 1 }, { x: 200, y: 240, id: 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 110, y: 240, id: 1 }, { x: 190, y: 240, id: 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 125, y: 240, id: 1 }, { x: 175, y: 240, id: 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(() => document.getElementById('zoom-level').textContent === '140%');
    assert.equal(await page.evaluate(() => window.visualViewport.scale), 1);
    await page.getByRole('button', { name: 'Aa', exact: true }).click();
    await page.getByRole('slider', { name: 'Text size' }).press('End');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(await page.locator('#zoom-level').textContent(), '400%');
    assert.equal(await page.getByRole('button', { name: 'Increase text size' }).isDisabled(), true);
    assert.equal(await paragraph().evaluate(element => element.ownerDocument.documentElement.scrollWidth <= element.ownerDocument.documentElement.clientWidth + 2), true);
    const preferences = await page.evaluate(() => window.__sanctumMessages.filter(message => message.type === 'settings').at(-1).value);
    const restored = readerDocument({ encoded, cfi: null, paper: '#ffffff', ink: '#111111', saved: preferences })
      .replace('</head>', '<script>window.ReactNativeWebView={postMessage(){}};</script></head>');
    const restoredPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await restoredPage.setContent(restored, { waitUntil: 'domcontentloaded' });
    await restoredPage.waitForSelector('#status', { state: 'detached' });
    assert.equal(await restoredPage.locator('#zoom-level').textContent(), '400%');
    fs.mkdirSync(path.join(root, 'dist/mobile-reader'), { recursive: true });
    await restoredPage.screenshot({ path: path.join(root, 'dist/mobile-reader/text-zoom-400.png') });
    console.log('Mobile reader passed: EPUB, progress, contents, bookmarks, focus, scroll safety, A+/A−, text pinch, 400% reflow and saved zoom.');
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  if (path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith('sanctum-mobile-reader-')) {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});

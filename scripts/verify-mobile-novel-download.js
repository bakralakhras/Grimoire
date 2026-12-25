'use strict';
// Read-only verification of the user's published EPUB through the same private
// signing endpoint and cache code used by Android. No library writes or uploads.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { fileURLToPath, pathToFileURL } = require('node:url');
const ts = require('../mobile/node_modules/typescript');
const JSZip = require('jszip');
const { chromium } = require('playwright');
const { connect } = require('./lib/live-sync');
const root = path.resolve(__dirname, '..');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-phone-novel-'));
const values = new Map(), modules = new Map();
let requests = 0, offline = false;
const native = location => fileURLToPath(location);

async function main() {
  const { client, user } = await connect();
  const { data: rows, error } = await client.from('sanctum_assets')
    .select('media_id,bucket_id,object_path,byte_size,updated_at')
    .eq('user_id', user.id).eq('media_id', '13d6ad46-75f9-4df7-98b1-9b102d534189').eq('role', 'publication').order('updated_at', { ascending: false });
  if (error) throw error;
  assert.ok(rows?.length, 'RI publication is accessible to the signed-in library owner');
  const asset = rows[0];
  const network = {
    from: (...args) => { assert.equal(offline, false, 'Offline cache must not query the server'); return client.from(...args); },
    functions: { invoke: (...args) => { assert.equal(offline, false, 'Offline cache must not request a signed URL'); requests++; return client.functions.invoke(...args); } },
  };
  const filesystem = {
    documentDirectory: pathToFileURL(directory + path.sep).href, EncodingType: { Base64: 'base64' },
    getInfoAsync: async uri => { try { const info = fs.statSync(native(uri)); return { exists: true, size: info.size }; } catch { return { exists: false }; } },
    makeDirectoryAsync: async uri => fs.mkdirSync(native(uri), { recursive: true }),
    readDirectoryAsync: async uri => fs.readdirSync(native(uri)),
    deleteAsync: async uri => fs.rmSync(native(uri), { force: true }),
    moveAsync: async ({ from, to }) => fs.renameSync(native(from), native(to)),
    readAsStringAsync: async (uri, options) => fs.readFileSync(native(uri)).subarray(options.position, options.position + options.length).toString('base64'),
    createDownloadResumable: (uri, target, options, progress) => ({ downloadAsync: async () => {
      assert.equal(offline, false);
      const response = await fetch(uri, { signal: AbortSignal.timeout(60000) });
      const chunks = []; let total = 0;
      for await (const value of response.body) { chunks.push(value); total += value.length; progress({ totalBytesWritten: total, totalBytesExpectedToWrite: Number(response.headers.get('content-length')) }); }
      fs.writeFileSync(native(target), Buffer.concat(chunks));
      return { status: response.status, uri: target };
    } }),
  };
  function load(relative) {
    if (modules.has(relative)) return modules.get(relative);
    const module = { exports: {} };
    const code = ts.transpileModule(fs.readFileSync(path.join(root, 'mobile/src', relative + '.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    new Function('module', 'exports', 'require', code)(module, module.exports, name => {
      if (name === '@/lib/supabase') return { supabase: network };
      if (name === 'expo-file-system/legacy') return filesystem;
      if (name === 'expo-sqlite/kv-store') return { getItem: async key => values.get(key) || null };
      if (name.startsWith('@/')) return load(name.slice(2));
      if (name.startsWith('./')) return load(path.posix.join(path.posix.dirname(relative), name));
      throw Error('Unexpected module: ' + name);
    });
    modules.set(relative, module.exports); return module.exports;
  }
  const cache = load('data/media-cache');
  let lastProgress = 0;
  const target = await cache.cachePublication(user.id, asset.media_id,
    'https://expired.invalid/book.epub?X-Amz-Signature=expired', asset.updated_at,
    { onProgress: written => { lastProgress = written; } });
  assert.equal(fs.statSync(native(target)).size, Number(asset.byte_size));
  assert.equal(lastProgress, Number(asset.byte_size));
  const zip = await JSZip.loadAsync(fs.readFileSync(native(target)), { checkCRC32: true });
  const chapters = Object.keys(zip.files).filter(name => /chapter-\d+\.xhtml$/i.test(name));
  assert.ok(chapters.length >= 2334, 'The full novel downloads');
  const signedBefore = requests;
  offline = true;
  assert.equal(await cache.cachePublication(user.id, asset.media_id, null, asset.updated_at), target);
  assert.equal(requests, signedBefore);
  const runtime = load('reader/document');
  const html = runtime.readerDocument({ publicationUri: target, cfi: null, paper: '#fbf8f0', ink: '#262623', saved: '{}' })
    .replace('</head>', '<script>window.__messages=[];window.ReactNativeWebView={postMessage(value){window.__messages.push(JSON.parse(value))}};</script></head>');
  assert.ok(html.length < Number(asset.byte_size) / 4, 'The WebView document does not embed the large EPUB');
  const htmlFile = path.join(directory, 'ri-reader.html');
  fs.writeFileSync(htmlFile, html);
  const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--allow-file-access-from-files'] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await page.goto(pathToFileURL(htmlFile).href);
    await page.waitForSelector('#status', { state: 'detached', timeout: 45000 });
    await page.waitForFunction(() => window.__messages.some(message => message.type === 'progress' && message.cfi));
    await page.getByRole('button', { name: 'Increase text size' }).click();
    assert.equal(await page.locator('#zoom-level').textContent(), '122%');
    const firstFrame = page.frameLocator('#viewer iframe').first();
    assert.ok((await firstFrame.locator('body').innerText()).includes('Fang Yuan'));
    await page.getByRole('button', { name: 'Contents', exact: true }).click();
    assert.equal(await page.locator('#panel button').count(), 2335);
    await page.getByRole('button', { name: 'Chapter 2', exact: true }).click();
    await page.waitForTimeout(300);
    fs.mkdirSync(path.join(root, 'dist/mobile-reader'), { recursive: true });
    await page.screenshot({ path: path.join(root, 'dist/mobile-reader/reverend-insanity-phone.png') });
    assert.ok(!await page.evaluate(() => window.__messages.some(message => message.type === 'error')));
  } finally { await browser.close(); }
  const report = { title: 'Reverend Insanity', bytes: Number(asset.byte_size), chapters: chapters.length,
    oldDownloadLinkRenewed: true, fullZipVerified: true, downloadProgress: true, opensOffline: true,
    readsFromDeviceFile: true, textZoom: true, chapterNavigation: true };
  fs.writeFileSync(path.join(root, 'dist/mobile-reader/ri-download-verification.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => {
  if (path.dirname(directory) === os.tmpdir() && path.basename(directory).startsWith('sanctum-phone-novel-')) fs.rmSync(directory, { recursive: true, force: true });
});

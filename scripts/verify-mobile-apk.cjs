'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const JSZip = require('jszip');
const root = path.resolve(__dirname, '..');
const app = JSON.parse(fs.readFileSync(path.join(root, 'mobile/app.json'), 'utf8')).expo;
const apk = path.resolve(process.argv[2] || path.join(root, `mobile/dist/Sanctum-Android-${app.version}.apk`));
const previous = path.join(root, 'mobile/dist/Sanctum-Android-1.0.6.apk');
const tools = 'C:\\Android\\Sdk\\build-tools\\37.0.0';
const env = { ...process.env, JAVA_HOME: 'C:\\Program Files\\Microsoft\\jdk-21.0.12.101-hotspot' };
function certificate(file) {
  const result = execFileSync(path.join(env.JAVA_HOME, 'bin/java.exe'), ['-jar', path.join(tools, 'lib/apksigner.jar'), 'verify', '--print-certs', file], { env, encoding: 'utf8', windowsHide: true });
  const match = result.match(/certificate SHA-256 digest:\s*([0-9a-f]+)/i);
  assert.ok(match, 'Android package signature verifies'); return match[1];
}
(async () => {
  assert.equal(certificate(apk), certificate(previous), 'The update uses the same signing key as the previous phone release');
  const manifest = execFileSync(path.join(tools, 'aapt.exe'), ['dump', 'badging', apk], { encoding: 'utf8', windowsHide: true });
  assert.ok(manifest.includes(`name='${app.android.package}'`));
  assert.ok(manifest.includes(`versionName='${app.version}'`));
  assert.ok(manifest.includes(`versionCode='${app.android.versionCode}'`));
  const zip = await JSZip.loadAsync(fs.readFileSync(apk));
  const bundle = await zip.file('assets/index.android.bundle').async('nodebuffer');
  for (const text of ['Increase text size', 'pinch.value', 'Could not refresh this EPUB download.']) {
    assert.ok(bundle.includes(Buffer.from(text)) || bundle.includes(Buffer.from(text, 'utf16le')), `The signed APK contains the current reader: ${text}`);
  }
  assert.ok(Object.keys(zip.files).some(name => name.startsWith('lib/arm64-v8a/')));
  assert.ok(Object.keys(zip.files).some(name => name.startsWith('lib/armeabi-v7a/')));
  const result = { version: app.version, versionCode: app.android.versionCode, package: app.android.package,
    bytes: fs.statSync(apk).size, sha256: crypto.createHash('sha256').update(fs.readFileSync(apk)).digest('hex'),
    signedWithExistingKey: true, readerChangesInApk: true, architectures: ['arm64-v8a', 'armeabi-v7a'] };
  const report = path.join(root, 'dist/mobile-reader/apk-verification.json');
  fs.mkdirSync(path.dirname(report), { recursive: true }); fs.writeFileSync(report, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
})().catch(error => { console.error(error.message); process.exitCode = 1; });

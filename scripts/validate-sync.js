'use strict';
const { spawnSync } = require('node:child_process');
const cases = [
  'test-sync-roundtrip', 'test-desktop-progress-queue', 'test-desktop-playback-handoff', 'test-library-deletion', 'test-desktop-streaming', 'test-split-publish-contract', 'test-audio-publication', 'test-desktop-mirror', 'test-desktop-cloud-library', 'test-desktop-asset-revisions',
  'test-mobile-desktop-authority', 'test-mobile-progress-queue', 'test-mobile-asset-urls',
  'test-mobile-offline-login', 'test-mobile-port-sync', 'test-mobile-full-library', 'test-mobile-manual-sync', 'test-chapter-analysis', 'test-cloud-upload', 'smoke-cross-device-sync', 'smoke-mobile-audio', 'test-mobile-audio-runtime', 'smoke-desktop-pull',
];
let failures = 0;
for (const name of cases) {
  const result = spawnSync(process.execPath, [`scripts/${name}.js`], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  const passed = result.status === 0 && !result.error;
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name}`);
  if (!passed) { failures++; console.error(result.error?.message || result.stderr || result.stdout); }
}
console.log(`${cases.length - failures}/${cases.length} sync checks passed. This suite uses isolated fixtures; live backend verification is separate.`);
process.exitCode = failures ? 1 : 0;

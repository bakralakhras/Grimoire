'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('../mobile/node_modules/typescript');
const source = fs.readFileSync('mobile/src/lib/library-presentation.ts', 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
const result = { exports: {} };
new Function('exports', compiled.outputText)(result.exports);
const { hasContent, progressPercent, progressLabel, availabilityLabel } = result.exports;
const base = { kind: 'book', audioTracks: [], mediaUri: null, fraction: 0, status: 'unstarted' };
assert.equal(hasContent(base), false);
assert.equal(hasContent({ ...base, mediaUri: 'publication' }), true);
assert.equal(hasContent({ ...base, kind: 'audiobook', mediaUri: 'cover', audioTracks: [] }), false);
assert.equal(hasContent({ ...base, kind: 'audiobook', audioTracks: [{ uri: 'audio' }] }), true);
assert.equal(hasContent({ ...base, kind: 'manhwa', panelChapters: [{ uri: null }] }), false);
assert.equal(hasContent({ ...base, kind: 'manhwa', panelChapters: [{ uri: 'chapter' }] }), true);
assert.equal(progressLabel(base), 'Not started');
assert.equal(progressLabel({ ...base, fraction: .36 }), '36% read');
assert.equal(progressLabel({ ...base, kind: 'audiobook', fraction: .8, overallFraction: .25 }), '25% listened');
assert.equal(progressLabel({ ...base, completed: true }), 'Completed');
assert.equal(progressLabel({ ...base, status: 'in_progress' }), 'In progress');
for (const [fraction, expected] of [[-1, 0], [2, 100], [NaN, 0], [Infinity, 0]]) {
  assert.equal(progressPercent({ ...base, fraction }), expected);
}
assert.equal(availabilityLabel(base), 'Waiting for desktop');
console.log('Mobile availability and progress: all media kinds, missing files, new/completed titles, and invalid progress passed.');

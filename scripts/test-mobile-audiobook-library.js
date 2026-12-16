'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('../mobile/node_modules/typescript');
function load(file) {
  const exports = {};
  const compiled = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  new Function('exports', 'require', compiled.outputText)(exports, name => {
    if (name === '@/lib/library-presentation') return load('mobile/src/lib/library-presentation.ts');
    throw new Error(`Unexpected import ${name}`);
  });
  return exports;
}
const { selectAudiobooks, continueListening } = load('mobile/src/lib/audiobook-library.ts');
const base = { id: 'new', kind: 'audiobook', title: 'A Quiet World', creator: 'Zora Vale', status: 'unstarted', completed: false,
  favorite: false, positionMs: 0, unitIndex: 0, fraction: 0, updatedAt: '2026-11-20', audioTracks: [{ uri: 'audio' }] };
const books = [base,
  { ...base, id: 'started', title: 'The Long Night', creator: 'Ada Vale', unitIndex: 3, updatedAt: '2026-10-01', lastPlayedAt: '2026-12-01' },
  { ...base, id: 'pending', title: 'Pending Audio', audioTracks: [], status: 'in_progress', lastPlayedAt: '2026-12-02' },
  { ...base, id: 'done', completed: true, status: 'in_progress', fraction: 1, favorite: true },
  { ...base, id: 'done-status', status: 'completed', positionMs: 1000 },
  { ...base, id: 'favorite', favorite: true, fraction: .3, lastPlayedAt: '2026-11-30' },
  { ...base, id: 'archived', status: 'archived' },
  { ...base, id: 'epub', kind: 'book', status: 'in_progress' },
  { ...base, id: 'manhwa', kind: 'manhwa' },
];
const original = JSON.stringify(books);
const ids = options => selectAudiobooks(books, options).map(book => book.id);
assert.equal(ids().length, 6, 'Only active audiobooks reach the phone shelves');
assert.deepEqual(ids({ filter: 'unstarted' }), ['new']);
assert.deepEqual(new Set(ids({ filter: 'in_progress' })), new Set(['started', 'favorite', 'pending']));
assert.deepEqual(new Set(ids({ filter: 'completed' })), new Set(['done', 'done-status']));
assert.deepEqual(new Set(ids({ filter: 'favorites' })), new Set(['done', 'favorite']));
assert.deepEqual(ids({ query: '  LONG  ada  ' }), ['started'], 'Search matches title and author together, case-insensitively');
assert.deepEqual(ids({ query: 'missing' }), []);
assert.equal(ids({ query: '   ' }).length, 6);
assert.equal(ids({ sort: 'creator' })[0], 'started');
assert.equal(selectAudiobooks([{ ...base, id: 'z', title: 'Zebra' }, { ...base, id: 'a', title: 'A Quiet World' }], { sort: 'title' })[0].id, 'a');
assert.deepEqual(continueListening(books).map(book => book.id), ['started', 'favorite'], 'Resume uses last listening time, includes chapter-only positions, and excludes finished or unavailable audio');
assert.equal(JSON.stringify(books), original, 'Filtering never mutates shared cached records or removes historical formats');
console.log('Audiobook phone library: media isolation, all five filters, search, sorting, chapter-only resume, availability, and immutable cached records passed.');

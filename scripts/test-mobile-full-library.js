'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('../mobile/node_modules/typescript');

let cached = [], offline = false, signingOffline = false, published;
const user = 'library-owner';
const revision = 'current';
const membership = (id, paths, status = 'unstarted') => ({ user_id: user, media_id: id, deleted_at: null, status, favorite: id === 'novel',
  updated_at: '2026-12-02', metadata: { desktopManifest: { contentRevision: revision, assetPaths: paths } } });
const asset = (id, role, object_path, metadata = {}) => ({ user_id: user, media_id: id, role, object_path, bucket_id: 's3:private', updated_at: '2026-12-02', metadata });
const progress = (id, index, fraction) => ({ user_id: user, media_id: id, unit_index: index, fraction, position_ms: id === 'audio' ? 12000 : 0,
  location_cfi: id === 'novel' ? 'epubcfi(/6/4!/4/2)' : null, client_updated_at: '2026-12-02', metadata: { contentRevision: revision } });
const tables = {
  sanctum_library: [membership('book', ['book.epub']), membership('novel', ['novel.epub'], 'in_progress'), membership('panels', ['chapter-0.cbz', 'chapter-1.cbz'], 'in_progress'),
    membership('audio', ['audio.mp3'], 'in_progress'), membership('pending', []), membership('deleted', [], 'archived'), { ...membership('removed', []), deleted_at: '2026-12-02' }],
  sanctum_media: [ ['book', 'book', 'A Written World'], ['novel', 'book', 'Shadow Slave'], ['panels', 'manhwa', 'Solo Leveling'],
    ['audio', 'audiobook', 'The Night Archive'], ['pending', 'manhwa', 'A New Series'], ['deleted', 'book', 'Archived'], ['removed', 'book', 'Removed'] ]
    .map(([id, kind, title]) => ({ id, kind, title, creator: 'Author Vale', metadata: { chapterCount: 2 } })),
  sanctum_assets: [asset('book', 'publication', 'book.epub'), asset('novel', 'publication', 'novel.epub'), asset('novel', 'publication', 'staged.epub'),
    asset('panels', 'chapter', 'chapter-1.cbz', { unitId: 'unit-1', ordinal: 1, title: 'Chapter 2' }),
    asset('panels', 'chapter', 'chapter-0.cbz', { unitId: 'unit-0', ordinal: 0, title: 'Chapter 1' }),
    asset('audio', 'audio', 'audio.mp3', { ordinal: 0, chapterIndex: 0, partIndex: 0, durationMs: 120000 })],
  sanctum_progress: [progress('novel', 0, .35), progress('panels', 1, .4), progress('audio', 0, .1)],
  sanctum_units: [{ media_id: 'panels', ordinal: 0 }, { media_id: 'panels', ordinal: 1 }],
};
const supabase = { auth: { getSession: async () => ({ data: { session: { user: { id: user } } } }) }, from(table) {
  const conditions = []; let start = 0, end = 499;
  const query = { select: () => query, order: () => query,
    eq: (key, value) => { conditions.push(row => row[key] === value); return query; },
    neq: (key, value) => { conditions.push(row => row[key] !== value); return query; },
    is: (key, value) => { conditions.push(row => (row[key] ?? null) === value); return query; },
    in: (key, values) => { conditions.push(row => values.includes(row[key])); return query; },
    range: (a, b) => { start = a; end = b; return query; },
    then(resolve, reject) { return Promise.resolve(offline ? { data: null, error: Error('Offline') } :
      { data: (tables[table] || []).filter(row => conditions.every(test => test(row))).slice(start, end + 1), error: null }).then(resolve, reject); },
  }; return query;
} };
const modules = new Map();
function load(relative) {
  if (modules.has(relative)) return modules.get(relative);
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync('mobile/src/' + relative + '.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function('module', 'exports', 'require', code)(module, module.exports, name => {
    if (name === '@/lib/supabase') return { supabase };
    if (name === '@/data/database') return { readCachedBooks: async () => structuredClone(cached), replaceCachedBooks: async (_, books) => { cached = structuredClone(books); } };
    if (name === '@/data/progress-sync') return { flushQueuedProgress: async () => {} };
    if (name === '@/data/library-deletions') return { flushLibraryDeletions: async () => null, reconcileLibraryDeletions: async (_, ids) => new Set(ids), retryCloudMediaCleanup: async () => {} };
    if (name === '@/data/library-events') return { publishLibrary: snapshot => { published = snapshot; } };
    if (name === '@/data/asset-urls') return { createAssetResolver: () => ({ warnings: new Set(), signOne: async path => path && !signingOffline ? 'https://private/' + path : null,
      signMany: async assets => assets.map(asset => signingOffline ? null : 'https://private/' + asset.objectPath) }) };
    if (name.startsWith('@/')) return load(name.slice(2));
    throw Error('Unexpected module: ' + name);
  });
  modules.set(relative, module.exports); return module.exports;
}
(async () => {
  const { loadBooks } = load('data/library');
  const { selectLibrary, continueReading } = load('lib/library-collection');
  const { hasContent } = load('lib/library-presentation');
  const result = await loadBooks(user);
  assert.equal(result.source, 'cloud', result.warning);
  assert.equal(result.books.length, 5, 'Every supported format reaches one collection, excluding removed/archived titles');
  assert.equal(published.books.length, 5, 'The shared cache and reader events retain all formats');
  const find = id => result.books.find(book => book.id === id);
  assert.equal(find('book').mediaUri, 'https://private/book.epub');
  assert.equal(find('novel').mediaUri, 'https://private/novel.epub', 'Staged uploads are not exposed');
  assert.equal(find('novel').locationCfi, 'epubcfi(/6/4!/4/2)', 'Light novels retain their exact reading position');
  assert.deepEqual(find('panels').panelChapters.map(chapter => chapter.id), ['unit-0', 'unit-1']);
  assert.equal(find('panels').unitIndex, 1);
  assert.equal(find('panels').overallFraction, .7, 'Panel resume uses chapter plus scroll position');
  assert.equal(find('audio').audioTracks[0].uri, 'https://private/audio.mp3');
  assert.equal(hasContent(find('pending')), false, 'A title awaiting uploaded files remains visible without a false ready state');
  assert.equal(selectLibrary(result.books, { kind: 'book' }).length, 2, 'Books and light novels share EPUB format');
  assert.equal(selectLibrary(result.books, { kind: 'manhwa' }).length, 2);
  assert.equal(selectLibrary(result.books, { kind: 'audiobook' }).length, 1);
  assert.deepEqual(selectLibrary(result.books, { query: '  SHADOW   vale  ' }).map(book => book.id), ['novel']);
  assert.equal(selectLibrary(result.books, { filter: 'favorites' })[0].id, 'novel');
  assert.equal(selectLibrary(result.books, { filter: 'in_progress', kind: 'manhwa' })[0].id, 'panels');
  assert.deepEqual(new Set(continueReading(result.books).map(book => book.id)), new Set(['novel', 'panels']));
  assert.equal(continueReading([{ ...find('novel'), status: 'unstarted', fraction: null, overallFraction: null }]).length, 1, 'An existing EPUB CFI is sufficient to resume even without percentage metadata');
  assert.equal(selectLibrary([{ ...find('book'), status: 'completed' }], { filter: 'completed' }).length, 1);
  const snapshot = JSON.stringify(result.books);
  selectLibrary(result.books, { sort: 'title' });
  assert.equal(JSON.stringify(result.books), snapshot, 'Screens must not mutate cached records');
  signingOffline = true;
  const signingOutage = await loadBooks(user);
  assert.equal(signingOutage.books.find(book => book.id === 'panels').panelChapters[0].uri, 'https://private/chapter-0.cbz', 'Signing outages retain unchanged cached chapters');
  tables.sanctum_library.find(row => row.media_id === 'panels').metadata.desktopManifest.contentRevision = 'replacement';
  const replaced = await loadBooks(user);
  assert.equal(hasContent(replaced.books.find(book => book.id === 'panels')), false, 'A new desktop revision cannot reuse old chapter URLs');
  offline = true;
  const saved = await loadBooks(user);
  assert.equal(saved.source, 'cache');
  assert.equal(saved.books.length, 5, 'Offline fallback retains every format');
  assert.equal(saved.books.find(book => book.id === 'novel').locationCfi, find('novel').locationCfi);
  console.log('Full phone library: desktop EPUB/light-novel, CBZ and audio assets, chapter order, saved positions, format/status filters, search, pending uploads, deletion and offline cache passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });

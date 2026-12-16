'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('../mobile/node_modules/typescript');

(async () => {
  let cached = [], emitted = [], data = {}, ranges = [], membershipReads = 0;
  let cloudUser = 'owner';
  let heartbeat = false;
  const client = { auth: { getSession: async () => ({ data: { session: cloudUser ? { user: { id: cloudUser } } : null }, error: null }) }, from(table) {
    let start = 0, end = 499, ids, idField;
    const builder = {
      select: () => builder, eq: () => builder, is: () => builder, neq: () => builder,
      in: (field, values) => { assert.ok(values.length <= 100, 'Bound the URL size for large libraries'); ids = values; idField = field; return builder; }, order: () => builder,
      range: (a,b) => { start = a; end = b; ranges.push([table,a,b]); return builder; },
      then(resolve, reject) {
        if (table === 'sanctum_library') membershipReads++;
        const rows=structuredClone((data[table] || []).filter(row => !ids || ids.includes(row[idField])).slice(start,end+1));
        if(table==='sanctum_library'&&heartbeat)for(const row of rows)row.updated_at=String(membershipReads);
        return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
      },
    }; return builder;
  }};
  let filesOffline = false;
  const resolver = { warnings: new Set(), signOne: async path => path && !filesOffline ? 'https://files/' + path : null,
    signMany: async assets => assets.map(asset => filesOffline ? null : 'https://files/' + asset.objectPath) };
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync('mobile/src/data/library.ts','utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports: module.exports, module, Map, Set, Promise,
    require(name) {
      if (name.endsWith('/audio-position')) {
        const target = { exports: {} };
        const compiled = ts.transpileModule(fs.readFileSync('mobile/src/lib/audio-position.ts','utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
        vm.runInNewContext(compiled, { exports: target.exports, module: target });
        return target.exports;
      }
      if (name.endsWith('/database')) return { readCachedBooks: async () => cached, replaceCachedBooks: async (_, books) => { cached = structuredClone(books); } };
      if (name.endsWith('/progress-sync')) return { flushQueuedProgress: async () => {} };
      if (name.endsWith('/library-deletions')) return { flushLibraryDeletions: async () => null, reconcileLibraryDeletions: async (_, ids) => new Set(ids), retryCloudMediaCleanup: async () => {} };
      if (name.endsWith('/asset-urls')) return { createAssetResolver: () => resolver };
      if (name.endsWith('/library-events')) return { publishLibrary: snapshot => emitted.push(snapshot) };
      return { supabase: client };
    },
  });
  const { loadBooks } = module.exports;
  const membership = { media_id: 'book', status: 'in_progress', favorite: false, user_title: 'Desktop title', updated_at: '1',
    metadata: { desktopManifest: { assetPaths: ['new.epub','new-cover.jpg'], contentRevision: 'v2' } } };
  const asset = (role, object_path) => ({ media_id: 'book', role, object_path, bucket_id: 's3:test', updated_at: '2026-10-24', metadata: {} });
  data = {
    sanctum_library: [membership], sanctum_media: [{ id: 'book', kind: 'book', title: 'Old title', creator: 'Desktop creator', metadata: {}, cover_path: 'old-cover.jpg' }],
    sanctum_assets: [asset('publication','old.epub'),asset('publication','new.epub'),asset('cover','old-cover.jpg'),asset('cover','new-cover.jpg'),asset('publication','staged.epub')],
    sanctum_progress: [{ media_id: 'book', unit_index: 9, fraction: .9, metadata: { contentRevision: 'v1' }, client_updated_at: '2099' }],
  };
  cached = [{ id:'book', kind:'book', contentRevision:'v1', fraction:.95, lastPlayedAt:'2099' }];
  let result = await loadBooks('owner');
  assert.equal(result.books[0].title, 'Desktop title');
  assert.equal(result.books[0].coverUri, 'https://files/new-cover.jpg');
  assert.equal(result.books[0].mediaUri, 'https://files/new.epub', 'Staged/obsolete files must not be selected');
  assert.equal(result.books[0].fraction, null, 'Old progress must not attach to replaced content');
  heartbeat=true;
  assert.equal((await loadBooks('owner')).source,'cloud','Legacy progress heartbeats must not force the phone back to a stale cache');
  heartbeat=false;
  data.sanctum_artwork = [{ media_id:'book',slot:'cover',object_path:'custom.jpg',bucket_id:'s3:test' }];
  result = await loadBooks('owner');
  assert.equal(result.books[0].coverUri,'https://files/custom.jpg');
  data.sanctum_artwork[0].object_path = null;
  result = await loadBooks('owner');
  assert.equal(result.books[0].coverUri,'https://files/new-cover.jpg','Reset artwork returns to desktop default');
  filesOffline = true;
  result = await loadBooks('owner');
  assert.equal(result.books[0].mediaUri, 'https://files/new.epub', 'A signing outage must not disable an unchanged cached publication');
  assert.equal(result.books[0].coverUri, 'https://files/new-cover.jpg');
  filesOffline = false;
  data.sanctum_library = [];
  result = await loadBooks('owner');
  assert.equal(result.books.length,0); assert.equal(cached.length,0,'Remote deletion removes cached membership');
  assert.equal(emitted.at(-1).books.length,0,'Readers/player receive deletion');
  const assets = Array.from({length:1201},(_,i)=>({...asset('audio',`part-${i}`),metadata:{ordinal:i,chapterIndex:i,title:`Split ${i}`}}));
  membership.metadata.desktopManifest = { contentRevision:'split', assetPaths:assets.map(a=>a.object_path) };
  data.sanctum_library = [membership]; data.sanctum_media[0].kind='audiobook'; data.sanctum_assets=assets;
  ranges=[]; membershipReads=0;
  const [audio, books] = await Promise.all([loadBooks('owner','audiobook'),loadBooks('owner','book')]);
  assert.equal(audio.books[0].audioTracks.length,1201,'Pagination must preserve every chapter beyond API row limits');
  assert.equal(books.books.length,0); assert.equal(membershipReads,2,'Concurrent screen refreshes share one pull plus confirmation');
  assert.ok(ranges.some(([table,start])=>table==='sanctum_assets'&&start===1000));
  data.sanctum_library = Array.from({ length: 151 }, (_,i) => ({ ...membership, media_id: 'book-' + i }));
  data.sanctum_media = data.sanctum_library.map(row => ({ id: row.media_id, kind: 'book', title: row.media_id }));
  data.sanctum_assets = []; cached = [];
  result = await loadBooks('owner');
  if (result.books.length !== 151) console.log(result.warning);
  assert.equal(result.books.length,151, 'Large libraries use bounded ID batches without dropping titles');
  cloudUser = null;
  data.sanctum_library = [];
  result = await loadBooks('owner');
  assert.equal(result.books.length,151, 'Expired cloud credentials must not mistake anonymous empty rows for desktop deletions');
  cloudUser = 'other';
  result = await loadBooks('owner');
  assert.equal(result.books.length,151, 'A different cloud account cannot clear this account cache');
  console.log('Desktop authority on mobile: exact title/cover/reset, staged-file exclusion, revision-safe progress, deletion/cache/player events, 1,201 chapters and concurrent pulls passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});

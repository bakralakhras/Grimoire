'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('../mobile/node_modules/typescript');
const { SanctumSync, isSchemaUnavailable } = require('../src/main/sanctum-sync');
const { ARTWORK_SLOTS } = require('../src/media-contract');

const owner = '00000000-0000-4000-8000-000000000001';
const revision = 'roundtrip-v1';
const tables = {
  sanctum_library: [{ user_id: owner, media_id: 'audio', media: { id: 'audio', kind: 'audiobook' }, metadata: { desktopManifest: { contentRevision: revision } }, deleted_at: null }],
  sanctum_progress: [{ user_id: owner, media_id: 'audio', unit_index: 1, position_ms: 120000, playback_rate: 1.25,
    client_updated_at: '2026-12-02T10:00:00Z', metadata: { player: 'sanctum-android', trackOrdinal: 3, contentRevision: revision,
      positionBasis: 'part', chapterOffsetMs: 900123, chapterPositionMs: 1020123 } }],
  sanctum_units: [{ media_id: 'audio', ordinal: 2, metadata: { chapterIndex: 1, partIndex: 0, startMs: 0 }, duration_ms: 900123 },
    { media_id: 'audio', ordinal: 3, metadata: { chapterIndex: 1, partIndex: 1, startMs: 900123 }, duration_ms: 400000 }],
};
let offline = false, heartbeat = false, libraryReads = 0;
const ranges = [];
const client = {
  auth: { getSession: async () => ({ data: { session: { user: { id: owner } } } }) },
  from(table) {
    const filters = []; let start = 0, end = 999;
    const query = {
      select: () => query, order: () => query,
      eq: (key, value) => { filters.push(row => row[key] === value); return query; },
      is: (key, value) => { filters.push(row => (row[key] ?? null) === value); return query; },
      in: (key, values) => { filters.push(row => values.includes(row[key])); return query; },
      limit: count => { end = count - 1; return query; },
      range: (a, b) => { start = a; end = b; ranges.push([table, a, b]); return query; },
      then(resolve, reject) {
        const rows=structuredClone((tables[table] || []).filter(row => filters.every(filter => filter(row))).slice(start, end + 1));
        if(table==='sanctum_library'&&heartbeat)for(const row of rows)row.updated_at=String(++libraryReads);
        return Promise.resolve(offline ? { data: null, error: Error('Offline') } : { data: rows, error: null }).then(resolve, reject);
      },
    };
    return query;
  },
  async rpc(name, payload) {
    assert.equal(name, 'sanctum_upsert_progress');
    if (offline) return { error: Error('Offline') };
    const existing = tables.sanctum_progress.find(row => row.media_id === payload.p_media_id);
    if (payload.p_metadata.contentRevision !== revision || existing?.client_updated_at > payload.p_client_updated_at) return { data: existing, error: null };
    const row = { user_id: owner, media_id: payload.p_media_id, unit_index: payload.p_unit_index, position_ms: payload.p_position_ms,
      playback_rate: payload.p_playback_rate, completed: payload.p_completed, fraction: payload.p_fraction, client_updated_at: payload.p_client_updated_at, metadata: payload.p_metadata };
    tables.sanctum_progress = tables.sanctum_progress.filter(item => item.media_id !== row.media_id).concat(row);
    return { data: row, error: null };
  },
};

function phoneModule(file, overrides = {}) {
  const module = { exports: {} };
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  vm.runInNewContext(compiled, { module, exports: module.exports, require(name) {
    if (overrides[name]) return overrides[name];
    if (name === '@/lib/supabase') return { supabase: client };
    throw Error(`Unexpected import ${name}`);
  } });
  return module.exports;
}

function desktopHandler(sync, extras = {}) {
  const main = fs.readFileSync('main.js', 'utf8');
  const ast = ts.createSourceFile('main.js', main, ts.ScriptTarget.Latest, true);
  const names = new Set(['normalizeOptionalNumber', 'progressTimestamp', 'normalizeProgressRecord', 'isValidProgressTimestamp',
    'isValidProgressRecord', 'chooseNewestProgress', 'resolveCatalogLibraryProgressTarget']);
  const functions = ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.has(node.name?.text)).map(node => node.getText(ast)).join('\n');
  const db = { books: { audio: { title: 'Fixture', chapters: [{}, {}] } }, playback: {}, bookmarks: {} };
  let handler, saves = 0, status;
  const context = { db, currentUser: { id: owner }, supabase: client, sanctumSync: sync, ARTWORK_SLOTS,
    restoreDesktopLibrary: async (snapshot, userId) => require('../src/main/desktop-cloud-library').mergeCloudLibrary(db, snapshot, userId), desktopMirror: null,
    flushQueue: async () => {}, scheduleDesktopMirror: () => {}, clearTimeout: () => {}, desktopMirrorTimer: null,
    MIN_PROGRESS_SPEED: .25, MAX_PROGRESS_SPEED: 4, isSchemaUnavailable,
    ipcMain: { handle: (name, fn) => { if (name === 'sync:pull') handler = fn; } }, setSyncStatus: value => { status = value; },
    saveDb: () => { saves++; }, saveQueue: () => {}, offlineQueue: [], doSync: async () => ({ ok: true }), ...extras,
  };
  vm.createContext(context);
  const start = main.indexOf("ipcMain.handle('sync:pull'");
  const end = main.indexOf("ipcMain.handle('sync:getStatus'", start);
  vm.runInContext(functions + '\n' + main.slice(start, end), context);
  return { db, pull: () => handler(), get saves() { return saves; }, get status() { return status; } };
}

(async () => {
  const sync = new SanctumSync({ supabase: client, getUser: () => ({ id: owner }) });
  let pulled = await sync.pull();
  assert.equal((await sync.pullProgress()).progress[0].position, 1020.123, 'Lightweight laptop refresh uses the same exact chapter timeline');
  heartbeat=true;
  assert.equal((await sync.pull()).progress[0].position,1020.123,'Legacy playback heartbeats must not starve desktop library pulls');
  heartbeat=false;
  assert.equal(pulled.progress[0].position, 1020.123, 'Phone part position must become chapter position on desktop');
  const originalMetadata = structuredClone(tables.sanctum_progress[0].metadata);
  tables.sanctum_progress[0].metadata = { player: 'sanctum-android', trackOrdinal: 3, contentRevision: revision };
  assert.equal((await sync.pull()).progress[0].position, 1020.123, 'Existing phone clients resolve timing from published units');
  for (const unit of tables.sanctum_units) delete unit.metadata.startMs;
  assert.equal((await sync.pull()).progress[0].position, 1020.123, 'Measured part durations recover offsets without an explicit start');
  const durations = tables.sanctum_units.map(unit => unit.duration_ms);
  for (const unit of tables.sanctum_units) delete unit.duration_ms;
  assert.equal((await sync.pull()).progress[0].position, 1020, 'Original fifteen-minute publications retain compatible offsets');
  tables.sanctum_units.forEach((unit, index) => { unit.duration_ms = durations[index]; });
  tables.sanctum_bookmarks = [{ id: 'mark', user_id: owner, media_id: 'audio', unit_index: 1, position_ms: 120000,
    metadata: { player: 'sanctum-android', trackOrdinal: 3 } }];
  assert.equal((await sync.pull()).bookmarks[0].position_ms, 1020123, 'Phone bookmarks use the same chapter timeline on desktop');
  tables.sanctum_bookmarks = [];
  tables.sanctum_progress[0].metadata = originalMetadata;
  const desktop = desktopHandler(sync);
  assert.equal((await desktop.pull()).success, true);
  assert.equal(desktop.db.playback.audio.position, 1020.123, 'Actual desktop IPC handler stores the complete chapter position');
  assert.equal(desktop.db.playback.audio.speed, 1.25);
  desktop.db.playback.audio.position = 120;
  assert.equal((await desktop.pull()).success, true);
  assert.equal(desktop.db.playback.audio.position, 1020.123, 'Normalized chapter timing repairs a cached part-relative save with the same timestamp');
  desktop.db.playback.audio = { chapterIndex: 1, position: 1100, speed: 1.5, updatedAt: '2026-12-02T11:00:00Z' };
  await desktop.pull();
  assert.equal(desktop.db.playback.audio.position, 1100, 'Older phone progress cannot replace newer desktop playback');
  offline = true;
  const before = JSON.stringify(desktop.db);
  assert.match((await desktop.pull()).error, /Offline/);
  assert.equal(JSON.stringify(desktop.db), before, 'Failed pulls preserve the local library');
  offline = false;

  const { audioProgressMetadata, resolveAudioPosition } = phoneModule('mobile/src/lib/audio-position.ts');
  const tracks = [{ ordinal: 2, chapterIndex: 1, partIndex: 0, startMs: 0, durationMs: 900123 },
    { ordinal: 3, chapterIndex: 1, partIndex: 1, startMs: 900123, durationMs: 400000 }];
  const resumed = resolveAudioPosition(tracks, { unit_index: 1, position_ms: 1020123, metadata: { positionBasis: 'chapter' } });
  assert.equal(resumed.trackIndex, 1, 'Desktop chapter time selects the correct phone part');
  assert.equal(resumed.positionMs, 120000);
  const boundary = resolveAudioPosition(tracks, { unit_index: 1, position_ms: 900123, metadata: {} });
  assert.equal(boundary.trackIndex, 1); assert.equal(boundary.positionMs, 0);
  const storage = new Map();
  const progress = phoneModule('mobile/src/data/progress-sync.ts', { 'expo-sqlite/kv-store': {
    getItem: async key => storage.get(key) || null, setItem: async (key, value) => storage.set(key, value), removeItem: async key => storage.delete(key),
  } });
  const update = { mediaId: 'audio', unitIndex: 1, positionMs: 140000, locationCfi: null, playbackRate: 1.75, completed: false,
    fraction: .35, clientUpdatedAt: '2026-12-02T12:00:00Z', metadata: { ...audioProgressMetadata(tracks[1], 140), contentRevision: revision } };
  offline = true;
  await progress.persistProgress(owner, update);
  assert.equal((await progress.getQueuedProgressStatus(owner)).count, 1);
  offline = false;
  await progress.flushQueuedProgress(owner);
  assert.equal((await progress.getQueuedProgressStatus(owner)).count, 0);
  await desktop.pull();
  assert.equal(desktop.db.playback.audio.position, 1040.123, 'Queued phone progress arrives at the exact desktop position after reconnect');
  assert.equal(desktop.db.playback.audio.speed, 1.75);
  tables.sanctum_progress[0].metadata.contentRevision = 'obsolete';
  pulled = await sync.pull(); assert.equal(pulled.progress.length, 0, 'Obsolete chapter revisions are excluded before desktop merge');
  tables.sanctum_progress = Array.from({ length: 1201 }, (_, index) => ({ user_id: owner, media_id: `large-${index}`,
    unit_index: 0, position_ms: index, client_updated_at: '2026-12-02T12:00:00Z', metadata: {} }));
  tables.sanctum_library = tables.sanctum_progress.map(row => ({ user_id: owner, media_id: row.media_id, media: { kind: 'audiobook' }, deleted_at: null }));
  pulled = await sync.pull();
  assert.equal(pulled.progress.length, 1201, 'Desktop pulls must include rows beyond the API page limit');
  assert.ok(ranges.some(([table, start]) => table === 'sanctum_progress' && start >= 1000));
  let userReads = 0;
  const changingAccount = new SanctumSync({ supabase: client, getUser: () => ({ id: ++userReads <= 2 ? owner : 'other' }) });
  await assert.rejects(changingAccount.pull(), /Account changed/);
  console.log('Phone → RPC → desktop pull: exact split-part resume, return-to-phone seek, chapter boundary, speed, offline retry, timestamp conflicts, revision rejection, failure preservation and 1,201-row pagination passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });

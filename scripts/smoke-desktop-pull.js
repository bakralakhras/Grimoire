'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright');

const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-desktop-pull-'));
const bootstrap = path.join(profile, 'validation-bootstrap.cjs');
const entry = path.join(root, 'main.js');
// Add an in-memory test hook after main.js is loaded. The shipped source and
// the real account/profile stay untouched, and no signed-in startup runs.
fs.writeFileSync(bootstrap, `const Module=require('module'),fs=require('fs');
const original=Module._extensions['.js'];
Module._extensions['.js']=function(module,file){
  if(file!==${JSON.stringify(entry)})return original(module,file);
  const source=fs.readFileSync(file,'utf8')+'\\nmodule.exports.__installSyncValidation=(client,user)=>{supabase=client;currentUser=user;sanctumSync=new SanctumSync({supabase:client,getUser:()=>currentUser});};';
  module._compile(source,file);
  global.__installSyncValidation=module.exports.__installSyncValidation;
};`);
fs.writeFileSync(path.join(profile, 'sanctum-data.json'), JSON.stringify({
  books: { fixture: { id: 'fixture', title: 'Isolated sync fixture', chapters: [{ title: 'One',filepath:path.join(profile,'import.mp3') }, { title: 'Two' }] } },
  playback: {}, bookmarks: {}, artwork: {}, cloudBooks: {}, collections: {}, manhwa: {}, screens: {}, screenPlayback: {},
}));
fs.writeFileSync(path.join(profile,'import.mp3'),'isolated source file');

(async () => {
  const env = { ...process.env, SANCTUM_TEST_USER_DATA: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['-r', bootstrap, root], env });
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(() => Boolean(window.api?.sync?.pull));
    await app.evaluate((_, mainPath) => {
      const fixture = { offline: false };
      global.__pullFixture = fixture;
      const user = { id: '00000000-0000-4000-8000-000000000001' };
      const progressTime = new Date(Date.now() - 60000).toISOString();
      const tables = {
        progress: [{ book_id: 'fixture', user_id: user.id, chapter_index: 1, position: 120, speed: 1.25, updated_at: progressTime }],
        sanctum_library: [
          { media_id: 'fixture', user_id: user.id, deleted_at: null, media: { kind: 'audiobook' }, metadata: { desktopManifest: { contentRevision: 'v1' } } },
          { media_id: 'remote-book', user_id: user.id, deleted_at: null, media: { id: 'remote-book', kind: 'book', title: 'Restored light novel', metadata: { chapterCount: 50 } } },
          { media_id: 'remote-panels', user_id: user.id, deleted_at: null, media: { id: 'remote-panels', kind: 'manhwa', title: 'Restored manhwa', external_ids: { source: 'weebcentral', sourceId: 'series' } } },
        ],
        sanctum_progress: [{ media_id: 'fixture', user_id: user.id, unit_index: 1, position_ms: 120000, playback_rate: 1.25,
          client_updated_at: progressTime, metadata: { player: 'sanctum-android', positionBasis: 'part', chapterPositionMs: 1020123, contentRevision: 'v1' } }],
      };
      const client = { auth: { getSession: async () => ({ data: { session: fixture.expired ? null : { user } } }) }, from(table) {
        let start = 0, end = 999;
        const query = { select: () => query, eq: () => query, is: () => query, order: () => query, in: () => query,
          limit: count => { end = count - 1; return query; }, range: (a, b) => { start = a; end = b; return query; },
          then(resolve, reject) { return Promise.resolve(fixture.offline ? { data: null, error: Error('Validation offline') } :
            { data: (tables[table] || []).map(row=>table==='sanctum_library'&&row.media_id==='fixture'&&fixture.deleted?{...row,deleted_at:'2026-12-06T12:00:00Z'}:row).slice(start, end + 1), error: null }).then(resolve, reject); },
        }; return query;
      } };
      global.__installSyncValidation(client, user);
    }, entry);
    const result = await page.evaluate(async () => ({ pull: await window.api.sync.pull(), playback: await window.api.getPlayback('fixture') }));
    assert.equal(result.pull.success, true, result.pull.error);
    assert.equal(result.playback.chapterIndex, 1);
    assert.equal(result.playback.position, 1020.123);
    assert.equal(result.playback.speed, 1.25);
    const disk = JSON.parse(fs.readFileSync(path.join(profile, 'sanctum-data.json'), 'utf8'));
    assert.equal(disk.playback.fixture.position, 1020.123, 'Native desktop pull persists the whole-chapter position');
    const collection = await page.evaluate(async () => ({ books: await window.api.getLibrary(), panels: await window.api.manhwa.getLibrary() }));
    assert.ok(collection.books.some(book => book.id === 'remote-book' && book.mediaType === 'book'));
    assert.equal(collection.panels[0].id,'remote-panels');
    assert.equal(disk.books['remote-book'].cloudSource.userId,'00000000-0000-4000-8000-000000000001');
    await app.evaluate(() => { global.__pullFixture.offline = true; });
    const failed = await page.evaluate(async () => ({ pull: await window.api.sync.pull(), playback: await window.api.getPlayback('fixture') }));
    assert.match(failed.pull.error, /Validation offline/);
    assert.equal(failed.playback.position, 1020.123);
    await app.evaluate(() => { global.__pullFixture.offline = false; global.__pullFixture.expired = true; });
    const expired = await page.evaluate(async () => ({ pull: await window.api.sync.pull(), books: await window.api.getLibrary() }));
    assert.match(expired.pull.error,/Sign in again/);
    assert.equal(expired.books.length,collection.books.length,'Expired credentials cannot erase the cached collection');
    await app.evaluate(()=>{global.__pullFixture.expired=false;global.__pullFixture.deleted=true;});
    const deleted=await page.evaluate(async()=>({pull:await window.api.sync.pull(),books:await window.api.getLibrary(),playback:await window.api.getPlayback('fixture')}));
    assert.equal(deleted.pull.success,true,deleted.pull.error);
    assert.ok(!deleted.books.some(book=>book.id==='fixture'),'Cloud deletion removes an original desktop import');
    assert.equal(deleted.playback,null);
    assert.equal(fs.existsSync(path.join(profile,'import.mp3')),false,'Native deletion physically removes the imported audio file');
    console.log('Native Electron IPC pull: phone part → chapter resume, chapter index, speed, on-disk persistence, and offline preservation passed in an isolated profile.');
  } finally {
    await app.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  const resolved = path.resolve(profile);
  if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith('sanctum-desktop-pull-')) fs.rmSync(resolved, { recursive: true, force: true });
});

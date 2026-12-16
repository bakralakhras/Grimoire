'use strict';
const assert = require('node:assert/strict');
const { DesktopMirror, desktopFingerprint } = require('../src/main/desktop-mirror');

(async () => {
  let disk = {}, user = { id: 'owner' }, items = {}, fail = false, duringUpload;
  const calls = [];
  const options = {
    file: 'in-memory', read: () => structuredClone(disk), write: (_, state) => { disk = structuredClone(state); },
    getUser: () => user, getItems: () => items,
    publish: async id => { calls.push(['publish', id]); if (duringUpload) { const action = duringUpload; duringUpload = null; action(); } return { ok: !fail }; },
    remove: async id => { calls.push(['remove', id]); return { ok: !fail }; },
  };
  let mirror = new DesktopMirror(options);
  await mirror.flush();
  assert.equal(calls.length, 0, 'An empty installation cannot erase unseen cloud titles');
  items.one = { item: { title: 'First', chapters: [{ title: 'One' }] }, artwork: {} };
  fail = true; await mirror.flush();
  assert.equal(mirror.pending().length, 1);
  mirror = new DesktopMirror(options);
  fail = false; await mirror.flush();
  assert.equal(mirror.pending().length, 0, 'Failed publication survives restart');
  const before = calls.length; await mirror.flush();
  assert.equal(calls.length, before, 'Progress-only saves do not republish');
  items.one.item.title = 'Renamed';
  duringUpload = () => { items.one.item.description = 'Edited during upload'; mirror.observe(); };
  await mirror.flush(); assert.equal(mirror.pending().length, 0,'A change made during upload is drained before the original sync completes');
  delete items.one; fail = true; await mirror.flush();
  mirror = new DesktopMirror(options); fail = false; await mirror.flush();
  assert.deepEqual(calls.at(-1), ['remove', 'one']);
  assert.equal(mirror.pending().length, 0, 'Offline deletion survives restart');
  user = { id: 'other' }; await mirror.flush();
  assert.equal(mirror.pending().length, 0, 'Journals are account scoped');
  const book = { title: 'Same', chapters: [{ title: 'One' }] };
  assert.notEqual(desktopFingerprint(book), desktopFingerprint({ ...book, chapters: [] }), 'Chapter replacement changes revision');
  assert.notEqual(desktopFingerprint(book), desktopFingerprint({ ...book, author: 'New creator' }));
  assert.notEqual(desktopFingerprint(book, { cover: { localPath: null, updatedAt: '1' } }), desktopFingerprint(book, { cover: { localPath: null, updatedAt: '2' } }));
  assert.equal(desktopFingerprint(book), desktopFingerprint({ ...book, cloudSyncPending: true }), 'Sync bookkeeping cannot trigger a publication loop');
  console.log('Desktop mirror: restart retries, offline deletion, account isolation, edit-during-upload, chapter changes, artwork reset and no publication loops passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });

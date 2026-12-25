'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const ts = require('../mobile/node_modules/typescript');

// Run the shipped renderer persistence/controller and native IPC handlers in
// two isolated app contexts against one ordered cloud checkpoint.
const main = fs.readFileSync('main.js', 'utf8');
const renderer = fs.readFileSync('src/renderer.js', 'utf8');
function functions(source, names) {
  const ast = ts.createSourceFile('fixture.js', source, ts.ScriptTarget.Latest, true);
  return ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text)).map(node => node.getText(ast)).join('\n');
}
function handler(source, start, end) { return source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start))); }
const epoch = Date.parse('2026-12-21T10:00:00Z');
let now = 10, cloud = null, requests = 0;
const timestamp = seconds => new Date(epoch + seconds * 1000).toISOString();
class Clock extends Date { constructor(value) { super(value === undefined ? epoch + now * 1000 : value); } static now() { return epoch + now * 1000; } }
class Audio {
  constructor() { this.paused = true; this.currentTime = 0; this.events = {}; }
  addEventListener(name, callback) { (this.events[name] ||= []).push(callback); }
  fire(name) { for (const callback of this.events[name] || []) callback(); }
  play() { this.paused = false; this.fire('play'); return Promise.resolve(); }
  pause() { if (!this.paused) { this.paused = true; this.fire('pause'); } }
}
function laptop(device) {
  const book = { id: 'audio', title: 'Fixture', mediaType: 'audiobook', chapters: [{ duration: 3600 }] };
  const handlers = new Map();
  let listener, delaySave;
  const native = {
    Date: Clock, crypto, db: { books: { audio: book }, playback: {}, manhwa: {} }, deviceId: device,
    currentUser: { id: 'owner' }, supabase: {}, offlineQueue: [], desktopMirror: null, MIN_PROGRESS_SPEED: .25, MAX_PROGRESS_SPEED: 4,
    inferMediaKind: () => 'audiobook', saveDb() {}, saveQueue() {}, setSyncStatus() {},
    mainWindow: { webContents: { send: (_name, progress) => listener?.(progress) } },
    ipcMain: { handle: (name, callback) => handlers.set(name, callback) },
    sanctumSync: {
      async pushProgress(operation) {
        requests++;
        if (!cloud || Date.parse(operation.updatedAt) > Date.parse(cloud.updatedAt)) cloud = {
          bookId: operation.bookId, chapterIndex: operation.chapterIndex, position: operation.position,
          speed: operation.speed, updatedAt: operation.updatedAt, deviceId: device, metadata: {},
        };
        return { ok: true, progress: structuredClone(cloud) };
      },
      async pullProgress() { return { ok: true, progress: cloud ? [structuredClone(cloud)] : [] }; },
    },
  };
  vm.createContext(native);
  vm.runInContext(functions(main, ['normalizeOptionalNumber', 'progressTimestamp', 'normalizePlaybackSavePayload', 'normalizeProgressRecord',
    'isValidProgressRecord', 'isValidProgressTimestamp', 'receiveAudioProgress', 'normalizeQueuedOperation', 'syncOperationKey',
    'enqueueOfflineOperation', 'doSync', 'doSyncNow', 'withDesktopMediaLock']) + '\nconst desktopMediaLocks = new Map();\n'
    + handler(main, "ipcMain.handle('playback:save'", '// Get playback state') + '\n'
    + handler(main, 'let playbackPull = null;', "ipcMain.handle('sync:getStatus'"), native);
  native.flushQueue = async () => {
    const pending = native.offlineQueue.splice(0);
    for (const operation of pending) await native.doSync(operation);
  };
  const audio = new Audio();
  const state = { books: [structuredClone(book)], currentBook: null, chapterIndex: 0, speed: 1, isPlaying: false, progressDirty: false };
  state.currentBook = state.books[0];
  const events = {};
  const timers = [];
  const view = {
    Date: Clock, console, S: state, audio, authUser: { id: 'owner' }, navigator: { onLine: true },
    document: { visibilityState: 'visible', addEventListener: (name, callback) => { events[name] = callback; } },
    window: { addEventListener: (name, callback) => { events[name] = callback; } },
    api: {
      async savePlayback(payload) {
        const result = structuredClone(handlers.get('playback:save')(null, payload));
        if (delaySave) await new Promise(resolve => { delaySave = resolve; });
        return result;
      },
      sync: { pullProgress: () => handlers.get('sync:pullProgress')(), onProgress: callback => { listener = callback; } },
    },
    setInterval: (callback, duration) => { timers.push({ callback, duration }); return timers.length; },
    clearInterval() {}, clearTimeout() {}, _progressPushTimer: null,
    normalizeChapterIndex: (_book, index) => index,
    normalizeProgressForBook: (_book, progress) => ({ ...progress, bookId: 'audio' }),
    buildPlaybackClock: (_book, chapterIndex, _audio, position) => ({ chapterIndex, chapterPosition: position }),
    getCurrentPlaybackSnapshot: () => ({ bookId: 'audio', chapterIndex: state.chapterIndex, chapterPosition: audio.currentTime }),
    updatePlayButton() {}, playbackDebug() {}, debugProgress() {}, updateSyncDot(status) { if (status.detail) throw Error(status.detail); }, enqueueTimedComments() {},
    advanceEmbeddedChapterIfNeeded: () => false, $: () => ({ value: '' }),
    async controllerPlayChapter(index, position, play) {
      state.chapterIndex = index; audio.currentTime = position;
      if (play) await audio.play();
    },
  };
  vm.createContext(view);
  const ast = ts.createSourceFile('renderer.js', renderer, ts.ScriptTarget.Latest, true);
  const controller = ast.statements.find(node => ts.isVariableStatement(node) && node.declarationList.declarations.some(d => d.name.getText(ast) === 'PlaybackController'));
  vm.runInContext('let playbackProgressRefresh=null;\n' + functions(renderer, ['saveCanonicalProgress', 'acceptPlaybackProgress', 'refreshPlaybackProgress', 'applySharedPlayback', 'bindPlaybackSync'])
    + '\n' + controller.getText(ast) + '\nthis.controller=PlaybackController; PlaybackController.render=()=>{}; PlaybackController.bindAudioEvents();', view);
  view.controller.loadBook = (fresh, progress) => { state.currentBook = fresh; state.chapterIndex = progress.chapterIndex; state.speed = progress.speed; state.progressDirty = false; return progress; };
  view.controller.getSnapshot = () => ({ bookId: 'audio', chapterIndex: state.chapterIndex, chapterPosition: audio.currentTime, speed: state.speed });
  return {
    native, view, audio, events, timers,
    async edit(position, options = {}) {
      audio.currentTime = position; state.progressDirty = true;
      return view.saveCanonicalProgress({ reason: 'seek', ...options });
    },
    refresh: () => view.refreshPlaybackProgress(),
    idleSave: () => view.saveCanonicalProgress({ reason: 'beforeunload' }),
    delayNextSave() { delaySave = true; },
    finishSave() { const resolve = delaySave; delaySave = null; resolve(); },
  };
}

(async () => {
  const a = laptop('laptop-a'), b = laptop('laptop-b');
  await a.edit(100);
  now = 20; await b.edit(200);
  const beforeIdle = requests;
  now = 21; await a.idleSave();
  assert.equal(requests, beforeIdle, 'Closing an idle laptop never re-timestamps or uploads its old position');
  await a.refresh();
  assert.equal(a.audio.currentTime, 200, 'A paused player adopts the latest position automatically');
  assert.equal(a.view.S.currentBook.playback.updatedAt, timestamp(20));
  assert.equal(requests, beforeIdle, 'Receiving progress never echoes it back as a new local action');

  now = 30; await a.edit(50); await b.refresh();
  assert.equal(b.audio.currentTime, 50, 'A later deliberate rewind wins over a larger playback position');
  const stale = { type: 'progress', bookId: 'audio', chapterIndex: 0, position: 25, speed: 1, updatedAt: timestamp(25) };
  now = 40; await b.edit(220);
  await a.native.doSync(stale);
  assert.equal(cloud.position, 220, 'An offline retry cannot overwrite the later laptop checkpoint');
  assert.equal(a.native.db.playback.audio.position, 220, 'Rejected retries immediately adopt the checkpoint returned by the server');
  const old = a.native.db.playback.audio;

  now = 50; a.delayNextSave();
  const saving = a.edit(260);
  await Promise.resolve(); await Promise.resolve();
  now = 60; await b.edit(300); await a.refresh();
  a.finishSave(); await saving;
  assert.equal(a.view.S.books[0].playback.position, 300, 'A late IPC response cannot roll back the library after a newer remote update');
  assert.equal(a.view.S.currentBook.playback.position, 300);
  assert.ok(Date.parse(old.updatedAt) < Date.parse(cloud.updatedAt));

  now = 70; await b.edit(350);
  now = 80; await a.view.controller.play();
  assert.equal(a.audio.currentTime, 350, 'Pressing Play fetches the latest checkpoint before starting the audio');
  assert.equal(a.audio.paused, false);
  await a.native.flushQueue();
  now = 90; await b.edit(400); await a.refresh();
  assert.equal(a.audio.paused, true, 'A newer device checkpoint pauses the obsolete active player without saving its stale position');
  assert.equal(a.audio.currentTime, 400);
  assert.equal(cloud.position, 400);
  const unchanged = requests;
  now = 100; await a.idleSave(); await a.refresh();
  assert.equal(cloud.updatedAt, timestamp(90), 'Idle refresh and close preserve the real action timestamp');
  assert.equal(requests, unchanged);
  now = 85; await a.edit(425);
  assert.equal(cloud.position, 425, 'A laptop with an earlier clock can advance the checkpoint it just received');
  assert.ok(Date.parse(cloud.updatedAt) > Date.parse(timestamp(90)));
  a.view.bindPlaybackSync();
  assert.ok(a.events.focus && a.events.online && a.events.visibilitychange, 'Wake, focus and reconnection refresh progress');
  assert.ok(a.timers.some(timer => timer.duration === 3000), 'Polling repairs missed realtime notifications');
  console.log('Two-laptop handoff: latest resume, idle-close protection, rewind, offline retry rejection, delayed IPC, active takeover, clock skew and automatic refresh passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });

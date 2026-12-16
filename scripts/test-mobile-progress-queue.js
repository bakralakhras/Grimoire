const assert = require('assert/strict');
const fs = require('fs');
const vm = require('vm');
const ts = require('../mobile/node_modules/typescript');

(async () => {
  const values = new Map();
  const storage = { getItem: async key => values.get(key) || null, setItem: async (key, value) => values.set(key, value), removeItem: async key => values.delete(key) };
  let account = 'owner', requests = 0, resolveRequest;
  const supabase = { auth: { getSession: async () => ({ data: { session: { user: { id: account } } } }) },
    rpc: async () => { requests++; return new Promise(resolve => { resolveRequest = resolve; }); } };
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync('mobile/src/data/progress-sync.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  vm.runInNewContext(code, { exports: module.exports, module, require: name => name.includes('kv-store') ? storage : { supabase } });
  const api = module.exports;
  const update = { mediaId: 'book', unitIndex: 0, positionMs: 0, locationCfi: 'cfi', fraction: .4, playbackRate: 1, completed: false, clientUpdatedAt: '2026-10-20T12:00:00Z', metadata: {} };
  const sending = api.persistProgress('owner', update);
  while (!resolveRequest) await new Promise(resolve => setImmediate(resolve));
  assert.equal(JSON.parse(values.get('sanctum.progress.queue:owner')).book.fraction, .4, 'Progress must be on disk before network finishes');
  resolveRequest({ error: new Error('Offline') }); await sending;
  assert.equal((await api.getQueuedProgressStatus('owner')).count, 1);
  const flushing = api.flushQueuedProgress('owner');
  resolveRequest = null;
  while (!resolveRequest) await new Promise(resolve => setImmediate(resolve));
  resolveRequest({ error: null }); await flushing;
  assert.equal((await api.getQueuedProgressStatus('owner')).count, 0);
  account = 'other';
  const before = requests;
  await api.persistProgress('owner', update);
  assert.equal(requests, before, 'Never send another account\'s queued progress');
  assert.equal((await api.getQueuedProgressStatus('owner')).count, 1);
  console.log('Progress saved before requests, offline retention, reconnect flush, and account isolation passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });

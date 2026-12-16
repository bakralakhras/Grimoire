'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-asset-revisions-'));
  try {
    const rows = new Map(), uploads = [], cleanup = []; let rejectAsset = false;
    const supabase = { from: () => {
      const filters = {};
      const query = { select: () => query, eq: (key,value) => { filters[key] = value; return query; },
        maybeSingle: async () => ({ data: rows.get(filters.object_path) || null, error: null }),
        upsert: async row => { if (rejectAsset) return {error:Error('This title has been deleted')}; rows.set(row.object_path,row); return { error: null }; },
      }; return query;
    }};
    const main = fs.readFileSync('main.js','utf8');
    const start = main.indexOf('async function publishSanctumAsset(');
    const end = main.indexOf('let assetPublication = null;',start);
    const context = { fs, crypto, supabase, currentUser: { id:'owner' },
      loadS3Config: () => ({ accessKeyId:'test',secretAccessKey:'test',bucket:'test' }),
      s3BucketId: bucket => 's3:' + bucket,
      uploadSanctumFileToS3: async (file,key) => uploads.push([key,fs.readFileSync(file,'utf8')]),
      enqueueOfflineOperation: op => cleanup.push(op),
    };
    vm.createContext(context); vm.runInContext(main.slice(start,end) + ';this.publish = publishSanctumAsset;',context);
    const file = path.join(directory,'cover.jpg');
    fs.writeFileSync(file,'FIRST');
    const options = { mediaId:'book',role:'cover',filePath:file,objectName:'cover.jpg',mimeType:'image/jpeg' };
    const first = await context.publish(options);
    assert.equal(await context.publish(options),first); assert.equal(uploads.length,1,'Unchanged bytes are not reuploaded');
    fs.writeFileSync(file,'OTHER');
    const second = await context.publish(options);
    assert.notEqual(first,second,'Same-size cover changes need a different cache identity');
    assert.equal(uploads.length,2); assert.equal(uploads[0][1],'FIRST'); assert.equal(uploads[1][1],'OTHER');
    assert.equal(rows.size,2,'New bytes do not overwrite an active old revision');
    rejectAsset = true; fs.writeFileSync(file,'THIRD');
    await assert.rejects(context.publish(options),/deleted/);
    assert.equal(cleanup[0].type,'media_cleanup','An upload finishing after deletion retains a cloud cleanup retry');
    assert.equal(cleanup[0].userId,'owner'); rejectAsset = false;
    await assert.rejects(context.publish({ ...options,filePath:path.join(directory,'missing') }),/source file is missing/);
    // Per-title metadata/deletion ordering survives failed requests without
    // holding up edits to other titles.
    const lockStart = main.indexOf('const desktopMediaLocks = new Map();');
    const lockEnd = main.indexOf('function doSync(op)',lockStart);
    vm.runInContext(main.slice(lockStart,lockEnd) + ';this.lock = withDesktopMediaLock;',context);
    const order = []; let release;
    const adding = context.lock('book',async()=>{order.push('add');await new Promise(resolve=>{release=resolve});throw Error('retry');});
    const deleting = context.lock('book',async()=>{order.push('delete');});
    await context.lock('other',async()=>{order.push('other');});
    assert.deepEqual(order,['add','other']); release(); await adding.catch(()=>{}); await deleting;
    assert.deepEqual(order,['add','other','delete']);
    console.log('Desktop assets: same-size cover replacement, immutable cache identity, deduplication, missing files and add/delete ordering passed.');
  } finally {
    const resolved = path.resolve(directory);
    if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith('sanctum-asset-revisions-')) fs.rmSync(resolved,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});

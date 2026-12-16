'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('../mobile/node_modules/typescript');
const {mergeCloudLibrary} = require('../src/main/desktop-cloud-library');
const {cleanupLibraryFiles} = require('../src/main/library-cleanup');

const values = new Map(), files = new Map(), modules = new Map();
const storage = { getItem: async key=>values.get(key)||null, setItem: async(key,value)=>{values.set(key,value)},removeItem:async key=>{values.delete(key)} };
let failNetwork = true, finishDownload, delayDownload = false, cached = [], events = [], calls = [];
const filesystem = {
  EncodingType: { Base64: 'base64' },
  documentDirectory:'file:///phone/',
  getInfoAsync:async target=>({exists:files.has(target)||[...files.keys()].some(file=>file.startsWith(target)),size:files.get(target)?.length||0}),
  makeDirectoryAsync:async()=>{},
  readDirectoryAsync:async directory=>[...files.keys()].filter(file=>file.startsWith(directory)).map(file=>file.slice(directory.length)),
  deleteAsync:async target=>{files.delete(target)},
  moveAsync:async({from,to})=>{files.set(to,files.get(from));files.delete(from)},
  readAsStringAsync:async(target,options)=>files.get(target).subarray(options.position,options.position+options.length).toString('base64'),
  downloadAsync:async(uri,target)=>{
    if(delayDownload)await new Promise(resolve=>{finishDownload=resolve});
    files.set(target,uri==='https://book'?Buffer.from([0x50,0x4b,0x03,0x04,1,2,3,4]):Buffer.from(uri));return {status:200,uri:target};
  },
};
const client = {auth:{getSession:async()=>({data:{session:{user:{id:'owner'}}}})},
  rpc:async(name,payload)=>{calls.push([name,payload]);return {error:failNetwork?Error('Offline'):null}},
  functions:{invoke:async()=>({data:{ok:!failNetwork},error:failNetwork?Error('Offline'):null})},
};
function load(relative) {
  if(modules.has(relative))return modules.get(relative);
  const module={exports:{}};
  const code=ts.transpileModule(fs.readFileSync('mobile/src/'+relative+'.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  new Function('module','exports','require',code)(module,module.exports,name=>{
    if(name==='expo-sqlite/kv-store')return storage;
    if(name==='expo-file-system/legacy')return filesystem;
    if(name==='@/lib/supabase')return {supabase:client};
    if(name==='@/data/database')return {readCachedBooks:async()=>cached,replaceCachedBooks:async(_,books)=>{cached=books}};
    if(name==='@/data/library-events')return {publishLibrary:snapshot=>events.push(snapshot)};
    if(name.startsWith('@/'))return load(name.slice(2));
    throw Error('Unexpected module '+name);
  });
  modules.set(relative,module.exports);return module.exports;
}
(async()=>{
  let cache=load('data/media-cache');
  const track={ordinal:0,objectPath:'audio.mp3',updatedAt:'v1',uri:'https://audio'};
  await cache.cacheAudioTrack('owner','title',track);
  await cache.cachePublication('owner','title','https://book','v1');
  await cache.cachePanelChapter('owner','title',{id:'chapter',updatedAt:'v1',uri:'https://chapter'});
  await cache.cacheAudioTrack('other','title',track);
  assert.equal(files.size,4);
  await cache.purgeCachedMedia('owner','title',false);
  assert.equal(files.size,1,'Remove download frees every local format and preserves other accounts');
  await cache.cacheAudioTrack('owner','title',track);
  delayDownload=true;
  const pending=cache.cacheAudioTrack('owner','late',{...track,updatedAt:'late'});
  while(!finishDownload)await new Promise(resolve=>setImmediate(resolve));
  await cache.purgeCachedMedia('owner','late');finishDownload();
  await assert.rejects(pending,/removed/);
  assert.ok(![...files.keys()].some(file=>file.includes('owner-late-')),'Late downloads cannot resurrect deleted local files');
  delayDownload=false;
  cached=[{id:'title'},{id:'kept'}];
  const progress=load('data/progress-sync');
  await progress.persistProgress('owner',{mediaId:'title',unitIndex:0,positionMs:1000,locationCfi:null,fraction:.1,playbackRate:1,completed:false,clientUpdatedAt:new Date().toISOString(),metadata:{}});
  assert.equal((await progress.getQueuedProgressStatus('owner')).count,1);
  let deletions=load('data/library-deletions');
  assert.match(await deletions.deleteLibraryItem('owner','title'),/saved/);
  assert.equal((await deletions.getLibraryDeletionStatus('owner')).count,1,'Sync health includes queued deletions');
  assert.deepEqual(cached.map(book=>book.id),['kept']);
  assert.equal(events.at(-1).books.length,1,'The active player and library receive immediate deletion');
  assert.equal((await progress.getQueuedProgressStatus('owner')).count,0,'Deleted progress is discarded before reconnect');
  assert.ok(![...files.keys()].some(file=>file.includes('owner-title-')));
  modules.clear();failNetwork=false;
  deletions=load('data/library-deletions');
  assert.equal(await deletions.flushLibraryDeletions('owner'),null,'Queued global deletion survives a process restart');
  assert.deepEqual(JSON.parse(values.get('sanctum.library.deletions:owner')).pending,[]);
  assert.equal((await deletions.getLibraryDeletionStatus('owner')).count,0);
  const hidden=await deletions.reconcileLibraryDeletions('owner',[]);
  assert.equal(hidden.has('title'),true,'An obsolete cloud response cannot resurrect a locally deleted title');
  cache=load('data/media-cache');await assert.rejects(cache.cacheAudioTrack('owner','title',track),/removed/,'The deleted-file guard also survives restart');

  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'sanctum-cleanup-'));
  try {
    const source=path.join(directory,'import.mp3'),shared=path.join(directory,'shared.jpg'),unrelated=path.join(directory,'unrelated.txt');
    for(const file of [source,shared,unrelated])fs.writeFileSync(file,'fixture');
    const item={id:'original',title:'Original import',chapters:[{filepath:source}],coverPath:shared};
    const db={books:{original:item},manhwa:{}};
    const result=mergeCloudLibrary(db,{library:[],deleted:['original']},'owner',{dirty:()=>true});
    assert.deepEqual(result.removed,['original'],'An explicit cloud deletion overrides dirty original desktop records');
    cleanupLibraryFiles({directory,mediaId:'original',userId:'owner',item,others:[{coverPath:shared}]});
    assert.equal(fs.existsSync(source),false,'Delete removes imported source audio');
    assert.equal(fs.existsSync(shared),true,'Another title retains its shared cover');
    assert.equal(fs.existsSync(unrelated),true,'Unrelated files in an imported folder remain intact');
    assert.throws(()=>cleanupLibraryFiles({directory,mediaId:'../escape',userId:'owner'}),/Invalid/);
  } finally {
    if(path.dirname(path.resolve(directory))===path.resolve(os.tmpdir())&&path.basename(directory).startsWith('sanctum-cleanup-'))fs.rmSync(directory,{recursive:true,force:true});
  }
  console.log('Global deletion: desktop originals, shared-file protection, all phone formats, offline queue/restart, progress removal, account isolation and in-flight download races passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});

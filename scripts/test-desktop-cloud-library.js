'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { mergeCloudLibrary, cloudItemVisible, CloudMediaCache } = require('../src/main/desktop-cloud-library');
const { DesktopMirror } = require('../src/main/desktop-mirror');
const userId = 'owner';
const member = (id, kind, metadata = {}) => ({ media_id: id, status: 'in_progress', favorite: true, updated_at: '2026-12-02',
  metadata: { desktopManifest: { contentRevision: 'v1', assetPaths: [] } }, media: { id, kind, title: id, creator: 'An Author', metadata } });
const file = (id, role, object_path, metadata = {}) => ({ media_id: id, role, bucket_id: 's3:private', object_path, updated_at: '2026-12-02', metadata });
(async () => {
  const library = [member('book', 'book', { chapterCount: 42 }), member('novel', 'book'), member('audio', 'audiobook'), member('panels', 'manhwa'), member('pending', 'manhwa')];
  library.find(row => row.media_id === 'panels').media.external_ids = { source: 'weebcentral', sourceId: '/series/example' };
  const assets = [file('book','publication','book.epub'), file('novel','publication','novel.epub'), file('panels','chapter','chapter.cbz',{ unitId:'panel-one',ordinal:0 }),
    file('audio','audio','part0.mp3',{chapterIndex:0,partIndex:0,ordinal:0,durationMs:500}), file('audio','audio','part1.mp3',{chapterIndex:0,partIndex:1,ordinal:1,startMs:500,durationMs:700}),
    file('book','publication','staged.epub')];
  for (const row of library) row.metadata.desktopManifest.assetPaths = assets.filter(asset => asset.media_id === row.media_id && asset.object_path !== 'staged.epub').map(asset => asset.object_path);
  const units = [{ id:'panel-one',media_id:'panels',ordinal:0,title:'Chapter 1' }];
  const local = { id:'local',title:'Private local original',epubPath:'existing-source.epub' };
  const db = { books: {local}, manhwa: {} };
  const snapshot = { library, assets, units };
  const restored = mergeCloudLibrary(db,snapshot,userId);
  assert.equal(restored.adopted.length,5,'A blank desktop restores every cloud library identity');
  assert.equal(db.books.book.hasEpub,true); assert.equal(db.books.novel.mediaType,'book');
  assert.equal(db.books.book.cloudSource.publication.objectPath,'book.epub','Staged files remain hidden');
  assert.equal(db.books.audio.chapters.length,1,'Streamed parts retain one logical desktop chapter');
  assert.equal(db.books.audio.chapters[0].cloudParts.length,2);
  assert.equal(db.books.audio.chapters[0].duration,1.2);
  assert.equal(db.manhwa.panels.chapters[0].downloaded,true,'Published CBZ chapters can open directly');
  assert.equal(db.manhwa.panels.sourceId,'/series/example','Manhwa provider identity survives restoration');
  assert.equal(db.manhwa.pending.chapters.length,0,'Metadata-only series are not reported as having files');
  assert.equal(db.books.local,local,'Original local source files are preserved');
  assert.equal(cloudItemVisible(db.books.book,'other'),false,'Cloud caches are account scoped');
  let writes=0,calls=[];
  const mirror = new DesktopMirror({file:'memory',read:()=>({}),write:()=>{writes++},getUser:()=>({id:userId}),
    getItems:()=>Object.fromEntries(Object.entries({...db.books,...db.manhwa}).map(([id,item])=>[id,{item,artwork:{}}])),
    publish:async id=>{calls.push(['publish',id]);return {ok:true}},remove:async id=>{calls.push(['remove',id]);return {ok:true}}});
  mirror.adoptRemote(Object.keys({...db.books,...db.manhwa}));await mirror.flush();
  assert.equal(calls.length,0,'Restoring cloud metadata must never republish empty local manifests');
  db.books.book.title='A local rename'; mirror.observe();
  mergeCloudLibrary(db,snapshot,userId,{dirty:id=>mirror.state[userId][id]?.desired!==mirror.state[userId][id]?.published});
  assert.equal(db.books.book.title,'A local rename','Pending edits survive a simultaneous remote pull');
  await mirror.flush();assert.deepEqual(calls,[['publish','book']]);
  const withoutNovel={...snapshot,library:library.filter(row=>row.media_id!=='novel')};
  const removed=mergeCloudLibrary(db,withoutNovel,userId);mirror.adoptRemote(removed.adopted,removed.removed);await mirror.flush();
  assert.equal(db.books.novel,undefined);assert.equal(calls.length,1,'Remote deletion does not create another deletion/upload loop');
  assert.equal(db.books.local,local);assert.ok(writes>0);

  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'sanctum-cloud-cache-'));
  try {
    const newChapter = path.join(directory,'new.cbz'); fs.writeFileSync(newChapter,'new pages');
    const series = { id:'restored',title:'Restored series',chapters:[{id:'one',title:'One'},{id:'two',title:'Two',localPath:newChapter}],
      cloudSource:{userId,localContentDirty:true,pendingChapterIds:['two'],assets:[{role:'chapter',objectPath:'existing-one.cbz',metadata:{unitId:'one'}}]} };
    const commits=[];
    const main=fs.readFileSync('main.js','utf8');
    const body=main.slice(main.indexOf('async function publishLocalSanctumAssetsNow('),main.indexOf('async function bootstrapLocalMediaSync('));
    const context={db:{books:{},manhwa:{restored:series}},currentUser:{id:userId},fs,path,crypto,app:{getPath:()=>directory},
      supabase:{},require:name=>require(path.resolve(name)),mediaArtwork:()=>({}),saveDb:()=>{},setSyncStatus:()=>{},dbg:()=>{},reportMediaPublication:()=>{},
      safeManhwaFileToken:value=>value,loadS3Config:()=>({bucket:'private'}),publishSanctumAsset:async()=> 'new-two.cbz',
      sanctumSync:{probe:async()=>true,normalizeOperation:value=>value,ensureMediaAndLibrary:async()=>{},prepareDesktopMedia:async()=>{},
        commitDesktopMedia:async(id,units,paths,revision)=>commits.push({id,units,paths:[...paths],revision})}};
    vm.createContext(context);vm.runInContext(body+';this.publishNow=publishLocalSanctumAssetsNow;',context);
    assert.equal((await context.publishNow()).ok,true);
    assert.deepEqual([...commits[0].paths],['existing-one.cbz','new-two.cbz'],'Adding a restored-series chapter preserves already published chapters');
    assert.equal(series.cloudSource.revision,commits[0].revision);
    assert.equal(series.cloudSource.localContentDirty,false);
    await context.publishNow();assert.equal(commits.length,1,'Cached/restored sources do not republish after a successful addition');
    const ffmpeg=require('@ffmpeg-installer/ffmpeg').path;
    const bytes=new Map([['book.epub',Buffer.from('publication')],['chapter.cbz',Buffer.from('panels')]]);
    for(const [name,duration] of [['part0.mp3','0.5'],['part1.mp3','0.7']]) {
      const target=path.join(directory,name);const result=spawnSync(ffmpeg,['-hide_banner','-loglevel','error','-f','lavfi','-i',`sine=frequency=440:duration=${duration}`,'-c:a','libmp3lame',target],{windowsHide:true});
      assert.equal(result.status,0,result.stderr?.toString());bytes.set(name,fs.readFileSync(target));
    }
    let current=userId,downloads=0,offline=false,changeOwner=false;
    const client={functions:{invoke:async(_,{body})=>({data:{urls:body.objects.map(asset=>({...asset,url:'https://fixture/'+asset.objectPath}))}})}};
    const cache=new CloudMediaCache({directory:path.join(directory,'cache'),getUser:()=>({id:current}),client,ffmpeg,
      download:async(url,dest)=>{downloads++;if(offline)throw Error('Offline');fs.writeFileSync(dest,bytes.get(new URL(url).pathname.slice(1)));if(changeOwner)current='other'}});
    const publication=db.books.book.cloudSource.publication;
    const [one,two]=await Promise.all([cache.asset(publication,userId),cache.asset(publication,userId)]);
    assert.equal(one,two);assert.equal(downloads,1,'Concurrent opens share one atomic file download');
    offline=true;assert.equal(await cache.asset(publication,userId),one,'An opened book remains available offline');offline=false;
    const audio=await cache.chapter(db.books.audio,0);
    const {format}=await require('music-metadata').parseFile(audio,{duration:true});
    assert.ok(format.duration>1 && format.duration<1.5,'Split audio becomes one playable chapter with the same timeline');
    const count=downloads;assert.equal(await cache.chapter(db.books.audio,0),audio);assert.equal(downloads,count,'Cached chapters do not redownload parts');
    current='other';await assert.rejects(cache.asset(publication,userId),/matching account/);current=userId;
    changeOwner=true;await assert.rejects(cache.asset({bucketId:'s3:private',objectPath:'chapter.cbz',updatedAt:'new'},userId),/matching account/);
    current=userId;changeOwner=false;
    const panel=await cache.asset({bucketId:'s3:private',objectPath:'chapter.cbz',updatedAt:'new'},userId);
    assert.equal(fs.readFileSync(panel,'utf8'),'panels','Account changes cannot leave a partially committed cache file');
    assert.equal(downloads,count+2);
  } finally { fs.rmSync(directory,{recursive:true,force:true}); }
  console.log('Desktop cloud library: complete collection restore, source identities, grouped audio, EPUB/CBZ access, real split-audio concatenation, safe mirror adoption, pending edits, deletion, offline cache and account isolation passed.');
})().catch(error=>{console.error(error);process.exitCode=1});

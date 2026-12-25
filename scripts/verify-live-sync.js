'use strict';
// This intentionally uses the signed-in account and real cloud services. Only
// newly generated verification IDs and their S3 prefixes are written/deleted.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {createClient} = require('@supabase/supabase-js');
const {S3Client,PutObjectCommand,HeadObjectCommand} = require('@aws-sdk/client-s3');
const ts = require('../mobile/node_modules/typescript');
const {connect} = require('./lib/live-sync');
const {SanctumSync} = require('../src/main/sanctum-sync');
const {mergeCloudLibrary} = require('../src/main/desktop-cloud-library');
const {DesktopMirror} = require('../src/main/desktop-mirror');
const unwrap = result => {if(result.error)throw result.error;return result.data};
const report = {checks:[],library:[]};
const checked = label => {report.checks.push(label);console.log('PASS '+label)};
(async()=>{
  const {client,user,url,key,session}=await connect();
  const phone=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  unwrap(await phone.auth.setSession({access_token:session.access_token,refresh_token:session.refresh_token}));
  const s3=new S3Client({region:process.env.AWS_REGION,credentials:{accessKeyId:process.env.AWS_ACCESS_KEY_ID,secretAccessKey:process.env.AWS_SECRET_ACCESS_KEY}});
  const kinds=['audiobook','book','manhwa'];
  const items=Object.fromEntries(kinds.map(kind=>{
    const id='sync-verification-'+crypto.randomUUID();return [id,{id,mediaType:kind,title:'Sync verification '+kind,author:'Temporary verification',chapters:[]}];
  }));
  const ids=Object.keys(items),originalKeys=[];
  const sync=new SanctumSync({supabase:client,getUser:()=>user,getLocalMedia:id=>items[id]});
  const audioId=ids[0],bookId=ids[1],panelsId=ids[2];
  const revision='verification-'+crypto.randomUUID();
  const clock=Date.now()-120000;
  let cached=[],offline=false;
  const kv=new Map(),moduleCache=new Map();
  const phoneNetwork={auth:phone.auth,functions:{invoke:async(...args)=>offline?{error:Error('Offline')}:phone.functions.invoke(...args)},
    rpc:async(...args)=>offline?{error:Error('Offline')}:phone.rpc(...args),from:(...args)=>{if(offline)throw Error('Offline');return phone.from(...args)}};
  const disk=new Map();
  const downloadFile=async(uri,target,progress)=>{const response=await fetch(uri);if(response.ok){const value=Buffer.from(await response.arrayBuffer());disk.set(target,value);progress?.({totalBytesWritten:value.length,totalBytesExpectedToWrite:value.length})}return {status:response.status,uri:target}};
  function load(relative){
    if(moduleCache.has(relative))return moduleCache.get(relative);
    const module={exports:{}};
    const code=ts.transpileModule(fs.readFileSync('mobile/src/'+relative+'.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
    new Function('module','exports','require',code)(module,module.exports,name=>{
      if(name==='@/lib/supabase')return {supabase:phoneNetwork};
      if(name==='expo-sqlite/kv-store')return {getItem:async k=>kv.get(k)||null,setItem:async(k,v)=>{kv.set(k,v)},removeItem:async k=>{kv.delete(k)}};
      if(name==='@/data/database')return {readCachedBooks:async()=>structuredClone(cached),replaceCachedBooks:async(_,books)=>{cached=structuredClone(books)}};
      if(name==='@/data/library-events')return {publishLibrary:()=>{}};
      if(name==='expo-file-system/legacy')return {documentDirectory:'file:///phone/',EncodingType:{Base64:'base64'},getInfoAsync:async target=>({exists:disk.has(target)||[...disk.keys()].some(file=>file.startsWith(target)),size:disk.get(target)?.length||0}),
        makeDirectoryAsync:async()=>{},readDirectoryAsync:async dir=>[...disk.keys()].filter(file=>file.startsWith(dir)).map(file=>file.slice(dir.length)),
        deleteAsync:async target=>{disk.delete(target)},moveAsync:async({from,to})=>{disk.set(to,disk.get(from));disk.delete(from)},
        readAsStringAsync:async(uri,options)=>disk.get(uri).subarray(options.position,options.position+options.length).toString('base64'),
        createDownloadResumable:(uri,target,options,progress)=>({downloadAsync:()=>downloadFile(uri,target,progress)}),downloadAsync:downloadFile};
      if(name.startsWith('@/'))return load(name.slice(2));
      throw Error('Unexpected phone module '+name);
    });moduleCache.set(relative,module.exports);return module.exports;
  }
  const library=load('data/library'),progress=load('data/progress-sync'),deletions=load('data/library-deletions'),mediaCache=load('data/media-cache');
  try{
    for(const [id,item]of Object.entries(items)){
      await sync.pushLibraryItem({mediaId:id,mediaKind:item.mediaType,mediaTitle:item.title});
      const roles=item.mediaType==='audiobook'?['audio','audio']:item.mediaType==='book'?['publication']:['chapter'];
      const units=[],paths=[];
      for(const [ordinal,role]of roles.entries()){
        const objectPath=`${user.id}/${id}/revisions/verification/${ordinal}.${role==='audio'?'mp3':role==='publication'?'epub':'cbz'}`;
        const archive=role==='publication'?new(require('jszip'))():null;
        if(archive){archive.file('mimetype','application/epub+zip');archive.file('chapter.xhtml','<html><body>Sanctum sync verification</body></html>')}
        const bytes=archive?await archive.generateAsync({type:'nodebuffer'}):Buffer.from(`Sanctum sync verification ${id} ${ordinal}`);
        await s3.send(new PutObjectCommand({Bucket:process.env.AWS_BUCKET,Key:objectPath,Body:bytes}));originalKeys.push(objectPath);paths.push(objectPath);
        const unitId=`${id}:stream:${ordinal}`;
        const metadata={ordinal,chapterIndex:0,partIndex:ordinal,startMs:ordinal*900123,durationMs:ordinal?400000:900123,title:'Verification chapter',unitId};
        unwrap(await client.from('sanctum_assets').insert({user_id:user.id,media_id:id,role,bucket_id:`s3:${process.env.AWS_BUCKET}`,object_path:objectPath,byte_size:bytes.length,metadata}));
        units.push({id:unitId,kind:item.mediaType==='manhwa'?'page-set':item.mediaType==='book'?'chapter':'episode',ordinal,title:'Verification chapter',durationMs:metadata.durationMs,metadata:{...metadata,objectPath}});
      }
      await sync.commitDesktopMedia(id,units,paths,revision);
    }
    let mobile=await library.loadBooks(user.id);
    assert.equal(mobile.source,'cloud',mobile.warning);
    for(const id of ids)assert.ok(mobile.books.some(book=>book.id===id));
    const mobileAudio=mobile.books.find(book=>book.id===audioId);
    const signed=mobileAudio.audioTracks[0].uri;assert.ok(signed);
    const ranged=await fetch(signed,{headers:{Range:'bytes=0-6'}});assert.equal(ranged.status,206);assert.equal(await ranged.text(),'Sanctum');
    checked('desktop publication → real S3 signed URLs → phone library and range streaming');
    items[audioId].title='Renamed sync verification';
    await sync.pushLibraryItem({mediaId:audioId,mediaKind:'audiobook',mediaTitle:items[audioId].title,creator:'Updated verification author',description:'Updated shared description'});
    await sync.pushFavorite({mediaId:audioId,mediaKind:'audiobook',favorite:true});
    mobile=await library.loadBooks(user.id);
    const edited=mobile.books.find(book=>book.id===audioId);
    assert.equal(edited.title,items[audioId].title);assert.equal(edited.creator,'Updated verification author');assert.equal(edited.description,'Updated shared description');assert.equal(edited.favorite,true);
    checked('shared title, author, description and favorites reach the phone');

    await sync.pushProgress({mediaId:audioId,mediaKind:'audiobook',unitIndex:0,positionMs:1020123,playbackRate:1.25,updatedAt:new Date(clock).toISOString(),metadata:{contentRevision:revision}});
    mobile=await library.loadBooks(user.id);
    let audio=mobile.books.find(book=>book.id===audioId);
    if (mobile.source !== 'cloud' || audio.trackOrdinal !== 1) console.log(JSON.stringify({source:mobile.source,warning:mobile.warning,trackOrdinal:audio.trackOrdinal,positionMs:audio.positionMs,tracks:audio.audioTracks.map(track=>({ordinal:track.ordinal,startMs:track.startMs,chapterIndex:track.chapterIndex})),progress:unwrap(await client.from('sanctum_progress').select('unit_index,position_ms,metadata,client_updated_at').eq('user_id',user.id).eq('media_id',audioId).maybeSingle())}));
    assert.equal(mobile.source,'cloud',mobile.warning);
    assert.equal(audio.trackOrdinal,1);assert.equal(audio.positionMs,120000);assert.equal(audio.playbackRate,1.25);
    const {audioProgressMetadata}=load('lib/audio-position');
    const update={mediaId:audioId,unitIndex:0,positionMs:140000,locationCfi:null,fraction:.35,playbackRate:1.75,completed:false,
      clientUpdatedAt:new Date(clock+1000).toISOString(),metadata:{...audioProgressMetadata(audio.audioTracks[1],140),contentRevision:revision}};
    assert.equal(await progress.persistProgress(user.id,update),null);
    let pulled=await sync.pull();
    assert.equal(pulled.progress.find(row=>row.bookId===audioId).position,1040.123);
    assert.equal(pulled.progress.find(row=>row.bookId===audioId).speed,1.75);
    const membership=unwrap(await client.from('sanctum_library').select('status').eq('user_id',user.id).eq('media_id',audioId).single());assert.equal(membership.status,'in_progress');
    checked('exact split-chapter progress and playback speed sync in both directions');

    offline=true;
    await progress.persistProgress(user.id,{...update,positionMs:150000,clientUpdatedAt:new Date(clock+2000).toISOString(),metadata:{...audioProgressMetadata(audio.audioTracks[1],150),contentRevision:revision}});
    assert.equal((await progress.getQueuedProgressStatus(user.id)).count,1);
    offline=false;await progress.flushQueuedProgress(user.id);
    assert.equal((await sync.pull()).progress.find(row=>row.bookId===audioId).position,1050.123);
    await progress.persistProgress(user.id,update);
    assert.equal((await sync.pull()).progress.find(row=>row.bookId===audioId).position,1050.123,'Old saves must not rewind newer listening');
    await progress.persistProgress(user.id,{...update,positionMs:1,clientUpdatedAt:new Date(clock+3000).toISOString(),metadata:{contentRevision:'obsolete'}});
    assert.equal((await sync.pull()).progress.find(row=>row.bookId===audioId).position,1050.123);
    await sync.pushProgress({mediaId:audioId,mediaKind:'audiobook',unitIndex:0,positionMs:1300123,fraction:1,completed:true,updatedAt:new Date(clock+4000).toISOString(),metadata:{contentRevision:revision}});
    mobile=await library.loadBooks(user.id);
    assert.equal(mobile.books.find(book=>book.id===audioId).completed,true);
    assert.equal(mobile.books.find(book=>book.id===audioId).status,'completed');
    checked('offline progress retry, timestamp conflicts and obsolete-content rejection');

    for(const [id,kind]of [[bookId,'book'],[panelsId,'manhwa']]){
      await sync.pushProgress({mediaId:id,mediaKind:kind,unitIndex:0,locationCfi:kind==='book'?'epubcfi(/6/4!/4/2)':null,fraction:.42,unitId:kind==='manhwa'?`${id}:stream:0`:null,
        updatedAt:new Date(clock).toISOString(),metadata:{contentRevision:revision,page:7,mode:'webtoon'}});
      mobile=await library.loadBooks(user.id);const book=mobile.books.find(item=>item.id===id);assert.equal(book.fraction,.42);
      if(kind==='book')assert.equal(book.locationCfi,'epubcfi(/6/4!/4/2)');
      await progress.persistProgress(user.id,{mediaId:id,unitId:kind==='manhwa'?`${id}:stream:0`:undefined,unitIndex:0,positionMs:0,locationCfi:kind==='book'?'epubcfi(/6/8!/4/4)':null,
        fraction:.63,playbackRate:1,completed:false,clientUpdatedAt:new Date(clock+1000).toISOString(),metadata:{contentRevision:revision,page:9,mode:'webtoon'}});
      const received=(await sync.pull()).progress.find(row=>row.bookId===id);assert.equal(received.fraction,.63);
      if(kind==='book')assert.equal(received.cfi,'epubcfi(/6/8!/4/4)');else assert.equal(received.metadata.page,9);
    }
    checked('EPUB CFI and comic chapter/scroll progress sync in both directions');

    await mediaCache.cacheAudioTrack(user.id,audioId,audio.audioTracks[0]);assert.ok(disk.size);
    const desktop={books:{},manhwa:{}};mergeCloudLibrary(desktop,await sync.pull(),user.id);
    assert.ok(desktop.books[audioId]);
    offline=true;assert.match(await deletions.deleteLibraryItem(user.id,audioId),/saved/);
    assert.ok(!cached.some(book=>book.id===audioId));assert.ok(![...disk.keys()].some(file=>file.includes(audioId)));
    offline=false;assert.equal(await deletions.flushLibraryDeletions(user.id),null);
    pulled=await sync.pull();assert.ok(pulled.deleted.includes(audioId));mergeCloudLibrary(desktop,pulled,user.id,{dirty:()=>true});assert.ok(!desktop.books[audioId]);
    await assert.rejects(sync.pushLibraryItem({mediaId:audioId,mediaKind:'audiobook',mediaTitle:'Stale restore'}),/removed|deleted/i);
    const restored=await client.from('sanctum_library').update({deleted_at:null}).eq('user_id',user.id).eq('media_id',audioId);assert.ok(restored.error,'The server must reject stale-client resurrection');
    const denied=unwrap(await phone.functions.invoke('s3-media-url',{body:{objects:[{bucketId:`s3:${process.env.AWS_BUCKET}`,objectPath:originalKeys[0]}]}}));assert.equal(denied.urls.length,0);
    await assert.rejects(s3.send(new HeadObjectCommand({Bucket:process.env.AWS_BUCKET,Key:originalKeys[0]})),error=>error.$metadata?.httpStatusCode===404);
    const lateKey=`${user.id}/${audioId}/late-upload.mp3`;
    await s3.send(new PutObjectCommand({Bucket:process.env.AWS_BUCKET,Key:lateKey,Body:Buffer.from('late upload fixture')}));
    const cleanup=await client.functions.invoke('s3-media-delete',{body:{mediaId:audioId,cleanupOnly:true}});
    if(cleanup.error)throw cleanup.error;assert.equal(cleanup.data.ok,true);
    await assert.rejects(s3.send(new HeadObjectCommand({Bucket:process.env.AWS_BUCKET,Key:lateKey})),error=>error.$metadata?.httpStatusCode===404);
    checked('offline phone deletion → cloud/S3 cleanup → desktop removal, including stale-client protection');

    let mirrorState={};const mirror=new DesktopMirror({file:'memory',read:()=>mirrorState,write:(_,state)=>{mirrorState=state},getUser:()=>user,
      getItems:()=>({}),publish:async()=>({ok:true}),remove:id=>sync.removeLibraryItem(id)});
    mirrorState[user.id]={[bookId]:{desired:null,published:'old-revision'}};
    await mirror.flush();assert.equal(mirror.pending().length,0);
    mobile=await library.loadBooks(user.id);assert.ok(!mobile.books.some(book=>book.id===bookId));
    const late=await client.from('sanctum_assets').insert({user_id:user.id,media_id:bookId,role:'publication',bucket_id:`s3:${process.env.AWS_BUCKET}`,object_path:`${user.id}/${bookId}/late.epub`});assert.ok(late.error);
    checked('desktop deletion → phone removal and rejection of late uploads');

    report.library=mobile.books.filter(book=>!ids.includes(book.id)).map(book=>({id:book.id,title:book.title,kind:book.kind,audioParts:book.audioTracks.length,hasPublication:Boolean(book.mediaUri),chapters:book.panelChapters?.length||0}));
  }finally{
    for(const id of ids){try{await sync.removeLibraryItem(id)}catch(error){console.error('Verification cleanup pending for '+id+': '+error.message)}}
  }
  report.finishedAt=new Date().toISOString();
  fs.mkdirSync('dist',{recursive:true});fs.writeFileSync(path.join('dist','live-sync-verification.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({passed:report.checks.length,library:report.library}));
})().catch(error=>{console.error(error.stack || error.message);process.exitCode=1;});

'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {spawnSync}=require('node:child_process'),{_electron:electron}=require('playwright');
const root=path.resolve(__dirname,'..'),profile=fs.mkdtempSync(path.join(os.tmpdir(),'sanctum-split-contract-'));
let app,server,failUpload=false;
function configure(origin,sourceFile){
  currentUser={id:'owner'};let assets=[],units=[],release,commits=0;
  const state={uploads:0,committing:false,committed:false};
  const book={id:'contract',title:'Publication contract',mediaType:'audiobook',chapters:[{id:0,title:'Original',filepath:sourceFile,duration:4}],
    cloudSource:{userId:'owner',revision:'original',assets:[],metadata:{},externalIds:{}}};
  db.books={contract:book};db.manhwa={};db.playback={};db.artwork={};
  supabase={functions:{invoke:async(name,{body})=>{
    if(name!=='s3-media-upload')throw Error('Unexpected cloud function '+name);
    const url=origin+'/'+encodeURIComponent(body.objectPath);state.uploads++;
    return {data:{uploadUrl:url,verifyUrl:url,bucketId:'s3:fixture',headers:{'Content-Type':body.contentType,'x-amz-checksum-sha256':body.checksum}}};
  }},from:table=>{
    const filters=[];
    const query={select:()=>query,eq:(key,value)=>{filters.push(row=>row[key]===value);return query;},order:()=>query,limit:()=>query,
      upsert:async value=>{assets.push({...value,id:String(assets.length),updated_at:new Date().toISOString()});return {error:null};},
      update:()=>query,maybeSingle:async()=>({data:(table==='sanctum_assets'?assets:[]).find(row=>filters.every(filter=>filter(row)))||null,error:null}),
      then:(resolve,reject)=>Promise.resolve({data:(table==='sanctum_assets'?assets:[]).filter(row=>filters.every(filter=>filter(row))),error:null}).then(resolve,reject)};
    return query;
  }};
  loadS3Config=()=>({bucket:'fixture'});
  sanctumSync={probe:async()=>true,normalizeOperation:value=>value,ensureMediaAndLibrary:async()=>{},prepareDesktopMedia:async()=>{},
    pushLibraryItem:async()=>({ok:true}),pushFavorite:async()=>({ok:true}),pushProgress:async()=>({ok:true}),
    commitDesktopMedia:async(_id,nextUnits,paths,revision)=>{
      state.committing=true;await new Promise(resolve=>{release=resolve;});units=nextUnits;commits++;state.committed=true;
      state.revision=revision;state.paths=paths;
    }};
  desktopMirror=null;scheduleDesktopMirror();desktopMirror.adoptRemote(['contract']);clearTimeout(desktopMirrorTimer);
  global.__contract={get:()=>({...state,commits,assets:assets.length,units:units.length,pending:db.books.contract.cloudSyncPending,dirty:db.books.contract.cloudSource.localContentDirty}),release:()=>release()};
}
(async()=>{
  const file=path.join(profile,'source.m4a');
  const generated=spawnSync(require('@ffmpeg-installer/ffmpeg').path,['-hide_banner','-loglevel','error','-f','lavfi','-i','sine=frequency=440:duration=4','-c:a','aac',file],{windowsHide:true});assert.equal(generated.status,0,generated.stderr?.toString());
  const objects=new Map();server=http.createServer(async(request,response)=>{
    if(request.method==='PUT'){
      const chunks=[];for await(const chunk of request)chunks.push(chunk);
      if(failUpload){response.writeHead(503);response.end();return;}
      objects.set(request.url,Buffer.concat(chunks));response.writeHead(200);response.end();return;
    }
    const bytes=objects.get(request.url);response.writeHead(bytes?200:404,{'Content-Length':bytes?.length||0});response.end();
  });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port,entry=path.join(root,'main.js'),bootstrap=path.join(profile,'bootstrap.cjs');
  fs.writeFileSync(path.join(profile,'sanctum-data.json'),JSON.stringify({books:{},playback:{},bookmarks:{}}));
  fs.writeFileSync(bootstrap,'const Module=require("module"),fs=require("fs"),original=Module._extensions[".js"];Module._extensions[".js"]=function(module,file){if(file!=='+JSON.stringify(entry)+')return original(module,file);module._compile(fs.readFileSync(file,"utf8")+"\\n;global.__configure="+'+JSON.stringify(configure.toString())+',file);};');
  const env={...process.env,SANCTUM_TEST_USER_DATA:profile};delete env.ELECTRON_RUN_AS_NODE;
  app=await electron.launch({args:['-r',bootstrap,root],env});const page=await app.firstWindow();
  await page.waitForFunction(()=>window.SanctumDesign&&typeof runSplitOperation==='function');
  await app.evaluate((_,value)=>global.__configure(value.origin,value.file),{origin,file});
  const start=()=>page.evaluate(async()=>{
    hide($('auth-overlay'));S.books=await api.getLibrary();openSplitModal('contract');SPLIT.splitPoints=[2];SPLIT.totalDuration=4;
    window.__splitFinished=false;window.__splitTask=runSplitOperation().then(()=>{window.__splitFinished=true;});
  });
  await start();
  await page.waitForFunction(()=>$('split-split-msg').textContent.includes('Confirming'));
  let state=await app.evaluate(()=>global.__contract.get());assert.equal(state.committing,true);assert.equal(state.pending,true);assert.equal(state.committed,false);
  assert.equal(await page.locator('#split-done-state').isVisible(),false,'Done must remain hidden until the cloud commits');assert.equal(await page.evaluate(()=>window.__splitFinished),false);
  await app.evaluate(()=>global.__contract.release());await page.waitForFunction(()=>window.__splitFinished);
  state=await app.evaluate(()=>global.__contract.get());assert.equal(state.committed,true);assert.equal(state.commits,1);assert.equal(state.units,2);assert.equal(state.assets,2);assert.equal(state.pending,false);assert.equal(state.dirty,false);
  assert.match(await page.locator('#split-done-msg').innerText(),/2 chapters created and synced/);
  assert.equal(await page.evaluate(()=>S.books.find(book=>book.id==='contract').cloudSource.revision),state.revision,'The desktop player receives the committed revision for subsequent progress saves');
  failUpload=true;await app.evaluate((_,value)=>global.__configure(value.origin,value.file),{origin,file});await start();await page.waitForFunction(()=>window.__splitFinished);
  state=await app.evaluate(()=>global.__contract.get());assert.equal(state.commits,0);assert.equal(state.pending,true);assert.equal(state.dirty,true);
  assert.match(await page.locator('#split-done-msg').innerText(),/Cloud sync is pending/,'Failed uploads cannot claim cross-device completion');
  assert.doesNotMatch(await page.locator('#split-done-msg').innerText(),/created and synced/);
  console.log('Native split publication contract: real split/PUT/HEAD pipeline, upload progress, delayed atomic commit gating Done, current revision returned, and durable pending state on failure passed.');
})().catch(error=>{console.error(error);process.exitCode=1}).finally(async()=>{
  if(app)await app.close();if(server)await new Promise(resolve=>server.close(resolve));
  if(path.dirname(profile)===os.tmpdir()&&path.basename(profile).startsWith('sanctum-split-contract-'))fs.rmSync(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100});
});

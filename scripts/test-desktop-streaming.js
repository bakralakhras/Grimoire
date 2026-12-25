'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {spawnSync}=require('node:child_process');
const {_electron:electron}=require('playwright');
const {parseFile}=require('music-metadata');
const vm=require('node:vm'),crypto=require('node:crypto'),ts=require('../mobile/node_modules/typescript');
const root=path.resolve(__dirname,'..'),profile=fs.mkdtempSync(path.join(os.tmpdir(),'sanctum-streaming-'));
let app,server;
(async()=>{
  const parts=[];
  for(let index=0;index<2;index++){
    const file=path.join(profile,`part${index}.mp3`);
    const result=spawnSync(require('@ffmpeg-installer/ffmpeg').path,['-hide_banner','-loglevel','error','-f','lavfi','-i','sine=frequency=440:duration=3','-c:a','libmp3lame',file],{windowsHide:true});
    assert.equal(result.status,0,result.stderr?.toString());
    const metadata=await parseFile(file,{duration:true});parts.push({file,duration:metadata.format.duration});
  }
  const requests=[];
  server=http.createServer((request,response)=>{
    const index=Number(new URL(request.url,'http://fixture').pathname.match(/part(\d)/)?.[1]);
    if(!parts[index]){response.writeHead(404);response.end();return;}
    requests.push(index);const bytes=fs.readFileSync(parts[index].file),range=request.headers.range?.match(/bytes=(\d+)-(\d*)/);
    const start=range?Number(range[1]):0,end=range&&range[2]?Math.min(Number(range[2]),bytes.length-1):bytes.length-1;
    response.writeHead(range?206:200,{'Content-Type':'audio/mpeg','Accept-Ranges':'bytes','Content-Length':end-start+1,...(range?{'Content-Range':`bytes ${start}-${end}/${bytes.length}`}:{})});
    response.end(bytes.subarray(start,end+1));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  const book={id:'stream-fixture',title:'Cloud stream verification',mediaType:'audiobook',isCloudOnly:true,
    chapters:[{id:0,title:'One logical chapter',duration:parts.reduce((sum,part)=>sum+part.duration,0),cloudParts:parts.map((part,index)=>({bucketId:'s3:fixture',objectPath:`part${index}.mp3`,updatedAt:'v1',metadata:{durationMs:part.duration*1000,startMs:index?parts[0].duration*1000:0}}))}],cloudSource:{userId:'owner',revision:'v1',assets:[]}};
  fs.writeFileSync(path.join(profile,'sanctum-data.json'),JSON.stringify({books:{[book.id]:book},playback:{},bookmarks:{},cloudBooks:{},collections:{},manhwa:{}}));
  const entry=path.join(root,'main.js'),bootstrap=path.join(profile,'bootstrap.cjs');
  fs.writeFileSync(bootstrap,`const Module=require('module'),fs=require('fs');const original=Module._extensions['.js'];
Module._extensions['.js']=function(module,file){if(file!==${JSON.stringify(entry)})return original(module,file);
module._compile(fs.readFileSync(file,'utf8')+'\\nmodule.exports.__streamFixture=()=>{currentUser={id:"owner"};supabase={functions:{invoke:async(_,{body})=>({data:{urls:body.objects.map(asset=>({...asset,url:${JSON.stringify(origin)}+"/"+asset.objectPath}))}})}};sanctumSync={pushProgress:async()=>({ok:true})};desktopMirror={state:{},observe(){},pending(){return []},flush:async()=>{}};};',file);global.__streamFixture=module.exports.__streamFixture;};`);
  const env={...process.env,SANCTUM_TEST_USER_DATA:profile};delete env.ELECTRON_RUN_AS_NODE;
  app=await electron.launch({args:['-r',bootstrap,root],env});const page=await app.firstWindow();
  await page.waitForFunction(()=>Boolean(window.api?.getLibrary)&&typeof controllerPlayChapter==='function');
  await app.evaluate(()=>global.__streamFixture());
  await page.evaluate(async()=>{S.books=await api.getLibrary();PlaybackController.loadBook(S.books.find(book=>book.id==='stream-fixture'),{chapterIndex:0,position:0,speed:1});await controllerPlayChapter(0,0);});
  await page.waitForFunction(()=>S.cloudStream?.partStart===0&&!audio.paused&&audio.currentTime>.05);
  assert.equal(requests.includes(1),false,'Playback starts without downloading the rest of the chapter');
  await page.evaluate(()=>{audio.pause();controllerSeekTo(4);});
  await page.waitForFunction(()=>S.cloudStream?.partStart>0&&!S.isChapterTransition&&audio.paused);
  let snapshot=await page.evaluate(()=>PlaybackController.getSnapshot());
  assert.ok(Math.abs(snapshot.chapterPosition-4)<.1,'Cross-part seeking preserves whole-chapter time');
  assert.equal(snapshot.chapterIndex,0);assert.equal(snapshot.mediaMode,'cloud-part');
  await page.evaluate(async()=>{
    S.currentBook.playback={chapterIndex:0,position:4,speed:1,updatedAt:'2026-01-01T00:00:00Z'};
    await applySharedPlayback({...S.currentBook,playback:{chapterIndex:0,position:1,speed:1.25,updatedAt:'2026-12-06T12:00:00Z'}});
  });
  await page.waitForFunction(()=>S.cloudStream?.partStart===0&&!S.isChapterTransition&&audio.paused);
  snapshot=await page.evaluate(()=>PlaybackController.getSnapshot());
  assert.ok(Math.abs(snapshot.chapterPosition-1)<.1,'A paused desktop adopts newer phone progress');
  assert.equal(snapshot.speed,1.25);
  await page.evaluate(async start=>{await controllerPlayChapter(0,start);},parts[0].duration-.35);
  await page.waitForFunction(()=>S.cloudStream?.partStart>0&&!audio.paused&&!S.isChapterTransition,{timeout:12000});
  snapshot=await page.evaluate(()=>PlaybackController.getSnapshot());
  assert.equal(snapshot.chapterIndex,0,'A part boundary must not advance the logical chapter');
  assert.ok(snapshot.chapterPosition>=parts[0].duration);
  await page.evaluate(()=>PlaybackController.saveProgress('stream-verification',{syncMode:'immediate'}));
  const playback=await page.evaluate(()=>api.getPlayback('stream-fixture'));
  assert.ok(playback.position>=parts[0].duration,'Desktop stores chapter time rather than the current part offset');
  await page.evaluate(async()=>{audio.pause();hide($('auth-overlay'));await window.SanctumDesign.navigate('audiobooks');});
  await page.locator('[data-item="stream-fixture"] [data-menu]').click();
  for(const action of ['split','transcribe','transcript','smart-sync','attach-epub','reset-progress'])assert.equal(await page.locator(`[data-item-action="${action}"]`).count(),1,'Restored audio tool '+action);
  await page.locator('[data-item-action="split"]').click();
  assert.equal(await page.locator('#split-modal').isVisible(),true);
  assert.equal(await page.locator('#split-modal [data-method]').count(),2,'Known count and silence methods remain available');
  assert.equal(await page.locator('#split-modal [data-method="count"]').evaluate(node=>node.classList.contains('active')),true,'Known Count is the default');
  fs.mkdirSync(path.join(root,'dist'),{recursive:true});
  const energy=await page.evaluate(()=>api.detectByCount('stream-fixture',2));assert.equal(energy.error,undefined,energy.error);
  assert.equal(energy.waveform.length,960,'Native analysis returns the real waveform envelope');
  await page.evaluate(result=>{SPLIT.waveform=result.waveform;SPLIT.totalDuration=result.totalDuration;SPLIT.analysisSource=result.source;SPLIT.splitPoints=[2];showPreview();},energy);
  const wave=await page.locator('#split-waveform').boundingBox(),marker=await page.locator('#split-waveform [data-boundary]').first().boundingBox();
  await page.mouse.move(marker.x+marker.width/2,marker.y+30);await page.mouse.down();await page.mouse.move(marker.x+marker.width/2+wave.width*.08,marker.y+30,{steps:5});await page.mouse.up();
  assert.ok(await page.evaluate(()=>SPLIT.splitPoints[0]>2),'Waveform markers can be dragged');
  await page.locator('[data-boundary-input="0"]').fill('1.75');await page.locator('[data-boundary-input="0"]').dispatchEvent('change');
  assert.equal(await page.evaluate(()=>SPLIT.splitPoints[0]),1.75,'Exact chapter times can be edited');
  for(const light of [false,true]){
    await page.evaluate(light=>document.documentElement.classList.toggle('sanctum-theme-ethereal',light),light);
    for(const section of ['split-cfg','split-preview-state','split-detecting','split-ai-state','split-warn-state','split-error-state','split-splitting-state','split-done-state']){
      await page.evaluate(section=>{showSplitSection(section);$('split-warn-msg').textContent='Review the chapter boundaries';$('split-error-msg').textContent='Audio analysis unavailable';$('split-error-sub').textContent='Adjust the settings and try again.';$('split-done-msg').textContent='Chapters created';},section);
      const colors=await page.evaluate(()=>[...$('split-modal').querySelectorAll('button,input,.split-sens-desc,.split-sens-label,.split-subtext,.split-center-msg,.split-preview-chnum,.split-preview-dur,.split-error-sub')].filter(element=>element.offsetWidth&&element.offsetHeight&&!element.disabled).map(element=>{
        let parent=element,background='';while(parent){background=getComputedStyle(parent).backgroundColor;if(!/rgba\([^)]*,\s*0\)$/.test(background)&&background!=='transparent')break;parent=parent.parentElement;}
        return {label:element.id||element.className,color:getComputedStyle(element).color,background};
      }));
      const lum=value=>value.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
      for(const color of colors){const values=[lum(color.color),lum(color.background)].sort((a,b)=>a-b);assert.ok((values[1]+.05)/(values[0]+.05)>=4.5,JSON.stringify({light,section,...color}));}
    }
    await page.evaluate(()=>showSplitSection('split-cfg'));await page.screenshot({path:path.join(root,'dist',`split-theme-${light?'ethereal':'nocturne'}.png`)});
    await page.evaluate(()=>showSplitSection('split-preview-state'));await page.screenshot({path:path.join(root,'dist',`split-waveform-${light?'ethereal':'nocturne'}.png`)});
  }
  await page.evaluate(()=>document.documentElement.classList.remove('sanctum-theme-ethereal'));
  await page.evaluate(()=>closeSplitModal());
  const contrast=await page.evaluate(()=>{
    const results=[];
    for(const light of [false,true]){
      document.documentElement.classList.toggle('sanctum-theme-ethereal',light);
      const select=$('design-toolbar-audiobooks').querySelector('[data-sort]'),option=getComputedStyle(select.options[1]);
      results.push({color:option.color,background:option.backgroundColor,scheme:getComputedStyle(select).colorScheme});
    }
    document.documentElement.classList.remove('sanctum-theme-ethereal');return results;
  });
  const luminance=color=>color.match(/\d+/g).slice(0,3).map(Number).map(value=>value/255).map(value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4).reduce((sum,value,index)=>sum+value*[.2126,.7152,.0722][index],0);
  for(const [index,item] of contrast.entries()){
    const values=[luminance(item.color),luminance(item.background)].sort((a,b)=>a-b);
    assert.ok((values[1]+.05)/(values[0]+.05)>=4.5,'Dropdown labels have readable contrast in both themes');assert.equal(item.scheme,index?'light':'dark');
  }
  await page.waitForSelector('#design-mini-player:not(.hidden)');
  const mini=await page.locator('#design-mini-player').boundingBox();
  await page.mouse.move(mini.x+80,mini.y+25);await page.mouse.down();await page.mouse.move(mini.x+220,mini.y+25,{steps:10});await page.mouse.up();
  await page.waitForFunction(()=>!S.currentBook&&audio.paused&&$('design-mini-player').classList.contains('hidden'));
  const dismissed=await page.evaluate(()=>api.getPlayback('stream-fixture'));assert.ok(dismissed.position>0,'Dismissing preserves resume position');
  await page.evaluate(async()=>{PlaybackController.loadBook(S.books.find(book=>book.id==='stream-fixture'),{chapterIndex:0,position:1,speed:1});await controllerPlayChapter(0,1);audio.pause();});
  await page.locator('#design-mini-dismiss').click();await page.waitForFunction(()=>!S.currentBook);
  const split=await page.evaluate(()=>api.splitAtPoints('stream-fixture',[2]));assert.equal(split.error,undefined,split.error);
  assert.equal(split.id,book.id);assert.equal(split.chapters.length,2);assert.equal(split.cloudSource.localContentDirty,true);assert.equal(split.isCloudOnly,false);
  for(const chapter of split.chapters){assert.ok(fs.statSync(chapter.filepath).size>0);assert.ok(chapter.filepath.startsWith(profile));}
  // Exercise the real publication path with isolated storage and captured commits.
  const source=fs.readFileSync(entry,'utf8'),ast=ts.createSourceFile('main.js',source,ts.ScriptTarget.Latest,true);
  const publication=ast.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='publishLocalSanctumAssetsNow').getText(ast);
  const commits=[],uploads=[],positions=[];
  const query={select:()=>query,eq:()=>query,order:()=>query,limit:async()=>({data:[],error:null})};
  const context={require:name=>name.startsWith('./src/')?require(path.join(root,name)):require(name),fs,path,crypto,db:{books:{[book.id]:split},manhwa:{}},currentUser:{id:'owner'},
    app:{getPath:()=>profile},supabase:{from:()=>query},mediaArtwork:()=>({}),inferMediaKind:()=> 'audiobook',saveDb(){},setSyncStatus(){},dbg(){},reportMediaPublication(){},
    publishSanctumAsset:async payload=>{uploads.push(payload);return 'owner/'+book.id+'/'+payload.objectName;},
    sanctumSync:{probe:async()=>true,normalizeOperation:value=>value,ensureMediaAndLibrary:async()=>{},prepareDesktopMedia:async()=>{},
      commitDesktopMedia:async(...args)=>commits.push(args),pushProgress:async value=>positions.push(value)}};
  vm.createContext(context);vm.runInContext(publication+';this.publish=publishLocalSanctumAssetsNow;',context);
  const result=await context.publish([book.id]);assert.equal(result.ok,true,JSON.stringify(result.failures));
  assert.equal(commits.length,1);assert.equal(commits[0][1].length,2);assert.equal(uploads.filter(asset=>asset.role==='audio').length,2);
  assert.equal(positions[0].positionMs,0);assert.equal(split.cloudSource.localContentDirty,false);assert.equal(split.cloudSource.revision,commits[0][3]);
  split.cloudSource.localContentDirty=true;delete split.desktopContentResetPublishedAt;
  context.db.playback={[book.id]:{chapterIndex:1,position:1.5,speed:1.5,updatedAt:new Date(Date.parse(split.desktopContentResetAt)+1000).toISOString()}};
  const retried=await context.publish([book.id]);assert.equal(retried.ok,true,JSON.stringify(retried.failures));
  assert.equal(positions.at(-1).positionMs,1500,'Retrying publication preserves listening done after a local split');
  assert.equal(positions.at(-1).unitIndex,1);assert.equal(positions.at(-1).metadata.contentRevision,commits[1][3]);
  assert.equal(commits[0][3],commits[1][3],'Parallel upload completion order cannot change the content revision');
  const {mergeCloudLibrary}=require('../src/main/desktop-cloud-library');
  const restored={books:{}};mergeCloudLibrary(restored,{library:[{media_id:book.id,media:{id:book.id,kind:'audiobook',title:book.title},metadata:{desktopManifest:{contentRevision:commits[0][3],assetPaths:commits[0][2]}}}],
    assets:uploads.map(asset=>({media_id:book.id,role:asset.role,object_path:'owner/'+book.id+'/'+asset.objectName,metadata:asset.metadata})),units:[]},'owner');
  assert.equal(restored.books[book.id].chapters.length,2,'A second device restores the split chapter structure');
  console.log('Native desktop: cloud playback and resume, readable dropdowns in both themes, restored chapter tools, swipe/close dismissal, real cloud chapter splitting, publication, and second-device restoration passed.');
})().catch(error=>{console.error(error);process.exitCode=1}).finally(async()=>{
  if(app)await app.close();if(server)await new Promise(resolve=>server.close(resolve));
  if(path.dirname(path.resolve(profile))===path.resolve(os.tmpdir())&&path.basename(profile).startsWith('sanctum-streaming-'))fs.rmSync(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100});
});

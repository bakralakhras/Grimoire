'use strict';
// Only the newly generated verification title is changed or removed.
const assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const ts=require('../mobile/node_modules/typescript');
const {createClient}=require('@supabase/supabase-js');
const {connect}=require('./lib/live-sync');
const {SanctumSync}=require('../src/main/sanctum-sync');
const modules=new Map();
function load(relative){
  if(modules.has(relative))return modules.get(relative);
  const module={exports:{}};
  const code=ts.transpileModule(fs.readFileSync('mobile/src/'+relative+'.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function('module','exports','require',code)(module,module.exports,name=>{
    if(name==='@/lib/supabase')return {supabase:{}};
    if(name==='@/data/database'||name==='@/data/library')return {};
    if(name.startsWith('@/'))return load(name.slice(2));
    throw Error(name);
  });modules.set(relative,module.exports);return module.exports;
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(test,label){const end=Date.now()+15000;while(!test()){if(Date.now()>end)throw Error('Timed out: '+label);await sleep(100);}}
(async()=>{
  const {client,user,url,key,session}=await connect();
  const phone=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const auth=await phone.auth.setSession(session);if(auth.error)throw auth.error;
  const id='realtime-verification-'+crypto.randomUUID(),revision='fixture-'+crypto.randomUUID();
  const sync=new SanctumSync({supabase:client,getUser:()=>user});
  let stop,controller,requests=0,patches=0;
  let book={id,kind:'book',title:'Temporary realtime verification',contentRevision:revision,assetPaths:[],audioTracks:[],favorite:false,positionMs:0,totalUnits:1};
  try{
    await sync.pushLibraryItem({mediaId:id,mediaKind:'book',mediaTitle:book.title});await sync.commitDesktopMedia(id,[],[],revision);
    const {createLibrarySync}=load('data/library-sync'),{mergeLibraryProgress}=load('lib/library-progress');
    let subscribed=false;
    const network={auth:phone.auth,removeChannel:channel=>phone.removeChannel(channel),channel:name=>{
      const channel=phone.channel(name),original=channel.subscribe.bind(channel);
      channel.subscribe=callback=>original(status=>{if(status==='SUBSCRIBED')subscribed=true;callback(status);});return channel;
    }};
    controller=createLibrarySync(user.id,{client:network,cached:async()=>[book],load:async()=>{
      requests++;const result=await phone.from('sanctum_media').select('title').eq('id',id).single();if(result.error)throw result.error;
      book={...book,title:result.data.title};return {books:[book],source:'cloud',warning:null};
    },progress:async(_,row)=>{if(row.media_id!==id)return null;const next=mergeLibraryProgress(book,row);if(next){patches++;book=next;}return next;}});
    stop=controller.start();await until(()=>subscribed&&controller.getSnapshot().source==='cloud','authenticated realtime subscription');
    await sleep(1500);const baseline=requests;
    for(let index=1;index<=3;index++){
      await sync.pushProgress({mediaId:id,mediaKind:'book',unitIndex:0,locationCfi:`epubcfi(/6/${index*2})`,fraction:index/10,
        updatedAt:new Date().toISOString(),metadata:{contentRevision:revision}});
      await until(()=>controller.getSnapshot().books[0]?.locationCfi===`epubcfi(/6/${index*2})`,'progress event '+index);
    }
    await sleep(1500);assert.equal(requests,baseline,'Real progress events must not reload the catalog');assert.equal(patches,3);
    await sync.pushLibraryItem({mediaId:id,mediaKind:'book',mediaTitle:'Renamed realtime verification'});
    await until(()=>controller.getSnapshot().books[0]?.title==='Renamed realtime verification','structural refresh');
    assert.equal(requests,baseline+1,'Structural events are coalesced into one refresh');
    const report={version:'1.0.5',subscribed:true,progressEvents:patches,progressCatalogReads:0,renameCatalogReads:1,physicalAndroidDevice:false,verifiedAt:new Date().toISOString()};
    fs.writeFileSync('dist/live-realtime-verification.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
  }finally{
    stop?.();await phone.removeAllChannels();await sync.removeLibraryItem(id);
  }
})().catch(error=>{console.error(error.stack||error.message);process.exitCode=1;});

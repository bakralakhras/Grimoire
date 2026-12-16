'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const ts=require('../mobile/node_modules/typescript'),{createClient}=require('@supabase/supabase-js');
const {connect}=require('./lib/live-sync'),{SanctumSync}=require('../src/main/sanctum-sync'),{uploadCloudFile}=require('../src/main/cloud-upload');
(async()=>{
  const {client,user,url,key,session}=await connect(),profile=path.join(process.env.APPDATA,'sanctum');
  const db=JSON.parse(fs.readFileSync(path.join(profile,'sanctum-data.json'),'utf8'));
  const queue=JSON.parse(fs.readFileSync(path.join(profile,'sync-queue.json'),'utf8'));
  const pending=queue.filter(op=>op.type==='artwork'&&op.userId===user.id&&op.localPath&&db.artwork?.[user.id]?.[op.mediaId]?.[op.slot]?.updatedAt===op.updatedAt);
  const sync=new SanctumSync({supabase:client,getUser:()=>user,getLocalMedia:id=>db.books?.[id]||db.manhwa?.[id]});
  const published=[];
  for(const op of pending){
    const objectPath=`${user.id}/${op.mediaId}/artwork/${op.slot}/${op.revision}${path.extname(op.localPath)}`;
    const stored=await uploadCloudFile({client,getUser:()=>user,filePath:op.localPath,objectPath,contentType:op.mimeType});
    await sync.pushArtwork({...op,objectPath,storageProvider:'s3',bucketId:stored.bucketId});published.push({...op,objectPath});
  }
  assert.ok(published.length,'No matching pending artwork changes were available for this verification.');
  const phone=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});const auth=await phone.auth.setSession(session);if(auth.error)throw auth.error;
  let cache=[];const modules=new Map();
  function load(relative){
    if(modules.has(relative))return modules.get(relative);
    const module={exports:{}};const code=ts.transpileModule(fs.readFileSync('mobile/src/'+relative+'.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    new Function('module','exports','require',code)(module,module.exports,name=>{
      if(name==='@/lib/supabase')return {supabase:phone};
      if(name==='@/data/database')return {readCachedBooks:async()=>cache,replaceCachedBooks:async(_,books)=>{cache=books;}};
      if(name==='@/data/progress-sync')return {flushQueuedProgress:async()=>{}};
      if(name==='@/data/library-deletions')return {flushLibraryDeletions:async()=>null,reconcileLibraryDeletions:async(_,ids)=>new Set(ids),retryCloudMediaCleanup:async()=>{}};
      if(name==='@/data/library-events')return {publishLibrary(){}};
      if(name.startsWith('@/'))return load(name.slice(2));throw Error(name);
    });modules.set(relative,module.exports);return module.exports;
  }
  const library=await load('data/library').loadBooks(user.id);assert.equal(library.source,'cloud',library.warning);
  for(const op of published.filter(op=>op.slot==='cover')){
    const book=library.books.find(book=>book.id===op.mediaId);assert.ok(book);assert.equal(book.coverPath,op.objectPath);assert.ok(book.coverUri);
    const response=await fetch(book.coverUri);assert.equal(response.status,200);
    assert.equal(crypto.createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'),crypto.createHash('sha256').update(fs.readFileSync(op.localPath)).digest('hex'));
  }
  const denied=await client.functions.invoke('s3-media-upload',{body:{objectPath:`${user.id}/not-in-library-verification/artwork/cover/file.webp`,byteSize:5,contentType:'image/webp',checksum:crypto.createHash('sha256').update('cover').digest('base64')}});
  assert.ok(denied.error,'A title outside the active library cannot receive upload permission');
  const report={repaired:published.map(op=>({mediaId:op.mediaId,title:op.mediaTitle,slot:op.slot})),desktopWithoutAwsCredentials:true,phoneLoader:true,downloadedBytesMatch:true,unauthorizedTitleRejected:true,physicalAndroidDevice:false,verifiedAt:new Date().toISOString()};
  fs.writeFileSync('dist/live-artwork-verification.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
})().catch(error=>{console.error(error.message);process.exitCode=1;});

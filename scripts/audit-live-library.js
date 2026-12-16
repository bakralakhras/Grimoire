'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {S3Client,ListObjectsV2Command}=require('@aws-sdk/client-s3');
const {connect}=require('./lib/live-sync');
const {SanctumSync}=require('../src/main/sanctum-sync');
(async()=>{
  const {client,user}=await connect();
  const snapshot=await new SanctumSync({supabase:client,getUser:()=>user}).pull();
  const s3=new S3Client({region:process.env.AWS_REGION,credentials:{accessKeyId:process.env.AWS_ACCESS_KEY_ID,secretAccessKey:process.env.AWS_SECRET_ACCESS_KEY}});
  const stored=new Map();let token;
  do{const page=await s3.send(new ListObjectsV2Command({Bucket:process.env.AWS_BUCKET,ContinuationToken:token}));for(const object of page.Contents||[])stored.set(object.Key,object.Size);token=page.IsTruncated?page.NextContinuationToken:undefined;}while(token);
  for(const asset of snapshot.assets){
    assert.equal(asset.bucket_id,`s3:${process.env.AWS_BUCKET}`,'A media asset still uses another storage provider.');
    assert.ok(stored.has(asset.object_path),`Missing S3 file: ${asset.object_path}`);
    if(asset.byte_size)assert.equal(stored.get(asset.object_path),Number(asset.byte_size),`Wrong file size: ${asset.object_path}`);
  }
  for(const artwork of snapshot.artwork)if(artwork.object_path&&artwork.bucket_id===`s3:${process.env.AWS_BUCKET}`)assert.ok(stored.has(artwork.object_path),`Missing artwork: ${artwork.object_path}`);
  const objects=[...new Map([...snapshot.assets,...snapshot.artwork.filter(row=>row.object_path)].map(row=>[`${row.bucket_id}:${row.object_path}`,{bucketId:row.bucket_id,objectPath:row.object_path}])).values()];
  const urls=new Map();
  for(let start=0;start<objects.length;start+=100){
    const batch=objects.slice(start,start+100);
    const signed=await client.functions.invoke('s3-media-url',{body:{objects:batch}});if(signed.error)throw signed.error;
    for(const row of signed.data?.urls||[])urls.set(`${row.bucketId}:${row.objectPath}`,row.url);
    for(const object of batch)assert.ok(urls.has(`${object.bucketId}:${object.objectPath}`),`Cannot authorize ${object.objectPath}`);
  }
  const library=[];
  for(const membership of snapshot.library){
    const assets=snapshot.assets.filter(asset=>asset.media_id===membership.media_id);
    const manifest=membership.metadata?.desktopManifest;
    if(manifest)for(const path of manifest.assetPaths)assert.ok(assets.some(asset=>asset.object_path===path),`Unpublished manifest path: ${path}`);
    const audio=assets.filter(asset=>asset.role==='audio').sort((a,b)=>a.metadata.ordinal-b.metadata.ordinal);
    const chapterOffsets=new Map();
    for(const [ordinal,part]of audio.entries()){
      assert.equal(part.metadata.ordinal,ordinal,'An audiobook has missing parts.');
      assert.ok(part.metadata.durationMs>0,'A part has no measured duration.');
      const chapter=part.metadata.chapterIndex,start=chapterOffsets.get(chapter)||0;
      assert.equal(part.metadata.startMs,start,'Chapter timing contains a gap or overlap.');
      chapterOffsets.set(chapter,start+part.metadata.durationMs);
    }
    const content=membership.media.kind==='audiobook'?audio:assets.filter(asset=>asset.role===(membership.media.kind==='book'?'publication':'chapter'));
    library.push({id:membership.media_id,title:membership.media.title,kind:membership.media.kind,files:content.length,chapters:audio.length?chapterOffsets.size:null,ready:content.length>0});
    if(content.length){
      const first=content[0];
      const url=urls.get(`${first.bucket_id}:${first.object_path}`);assert.ok(url,`Cannot authorize ${membership.media.title}`);
      const response=await fetch(url,{headers:{Range:'bytes=0-1'}});assert.equal(response.status,206,`Cannot stream ${membership.media.title}`);await response.arrayBuffer();
    }
  }
  const report={finishedAt:new Date().toISOString(),titles:library.length,verifiedAssetFiles:snapshot.assets.length,authorizedFiles:urls.size,audioParts:library.filter(book=>book.kind==='audiobook').reduce((sum,book)=>sum+book.files,0),library};
  fs.mkdirSync('dist',{recursive:true});fs.writeFileSync('dist/live-library-audit.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
})().catch(error=>{console.error(error.message);process.exitCode=1});

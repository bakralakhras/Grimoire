'use strict';
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {S3Client,PutObjectCommand,HeadObjectCommand}=require('@aws-sdk/client-s3');
const {connect}=require('./lib/live-sync');
const {SanctumSync}=require('../src/main/sanctum-sync');
(async()=>{
  const {client,user}=await connect();
  const id='sync-verification-'+crypto.randomUUID(),sync=new SanctumSync({supabase:client,getUser:()=>user});
  const s3=new S3Client({region:process.env.AWS_REGION,credentials:{accessKeyId:process.env.AWS_ACCESS_KEY_ID,secretAccessKey:process.env.AWS_SECRET_ACCESS_KEY}});
  try{
    await sync.pushLibraryItem({mediaId:id,mediaKind:'audiobook',mediaTitle:'Temporary deletion race verification'});
    let result=await client.functions.invoke('s3-media-delete',{body:{mediaId:id,cleanupOnly:true}});
    if(result.error)throw result.error;assert.equal(result.data.ok,true);
    const active=await client.from('sanctum_library').select('deleted_at').eq('user_id',user.id).eq('media_id',id).single();
    if(active.error)throw active.error;assert.equal(active.data.deleted_at,null,'Cleanup retries must never delete an active title');
    await sync.removeLibraryItem(id);
    const key=`${user.id}/${id}/late-upload.mp3`;
    await s3.send(new PutObjectCommand({Bucket:process.env.AWS_BUCKET,Key:key,Body:Buffer.from('late upload verification')}));
    const registration=await client.from('sanctum_assets').insert({user_id:user.id,media_id:id,role:'audio',bucket_id:`s3:${process.env.AWS_BUCKET}`,object_path:key});
    assert.ok(registration.error,'Late asset registration must be rejected');
    result=await client.functions.invoke('s3-media-delete',{body:{mediaId:id,cleanupOnly:true}});
    if(result.error)throw result.error;assert.equal(result.data.ok,true,JSON.stringify(result.data.failures));
    await assert.rejects(s3.send(new HeadObjectCommand({Bucket:process.env.AWS_BUCKET,Key:key})),error=>error.$metadata?.httpStatusCode===404);
    console.log('PASS live deletion race: active-title safety, rejected stale registration, and cleanup of an S3 upload finishing after deletion completed.');
  }finally{await sync.removeLibraryItem(id);}
})().catch(error=>{console.error(error.message);process.exitCode=1});

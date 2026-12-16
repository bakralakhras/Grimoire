'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { S3Client,ListObjectsV2Command,GetObjectCommand } = require('@aws-sdk/client-s3');
const { parseBuffer } = require('music-metadata');
const {connect} = require('./lib/live-sync');
const {SanctumSync,progressRowToLegacy} = require('../src/main/sanctum-sync');
const arg = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length+3);
const titleKey = value => String(value).toLowerCase().replace(/\(unabridged\)|[^a-z0-9]/g,'');
const unwrap = result => { if(result.error) throw result.error; return result.data; };
(async()=>{
  const mediaId = arg('media-id'), prefix = arg('source-prefix');
  assert.match(mediaId || '',/^[a-f0-9-]{36}$/i);
  assert.match(prefix || '',/^[a-f0-9-]{36}\/[a-f0-9-]{36}\/$/i);
  const {client,user} = await connect();
  const media = unwrap(await client.from('sanctum_media').select('*').eq('id',mediaId).single());
  assert.equal(media.owner_id,user.id); assert.equal(media.kind,'audiobook');
  const membership = unwrap(await client.from('sanctum_library').select('*').eq('user_id',user.id).eq('media_id',mediaId).single());
  assert.equal(membership.deleted_at,null);
  const existingUnits = unwrap(await client.from('sanctum_units').select('*').eq('media_id',mediaId).order('ordinal'));
  const chapterCount = Number(media.metadata?.chapterCount) || new Set(existingUnits.map(unit=>unit.metadata?.chapterIndex ?? unit.ordinal)).size;
  const previous = unwrap(await client.from('sanctum_progress').select('*').eq('user_id',user.id).eq('media_id',mediaId).maybeSingle());
  const s3 = new S3Client({region:process.env.AWS_REGION,credentials:{accessKeyId:process.env.AWS_ACCESS_KEY_ID,secretAccessKey:process.env.AWS_SECRET_ACCESS_KEY}});
  const objects=[];let token;
  do {const page=await s3.send(new ListObjectsV2Command({Bucket:process.env.AWS_BUCKET,Prefix:prefix+'audio/',ContinuationToken:token}));
    objects.push(...(page.Contents||[]));token=page.IsTruncated?page.NextContinuationToken:undefined;
  }while(token);
  objects.sort((a,b)=>a.Key.localeCompare(b.Key));
  assert.ok(objects.length,'No legacy audio exists at this prefix.');
  const tracks=[];
  for(let offset=0;offset<objects.length;offset+=8) {
    tracks.push(...await Promise.all(objects.slice(offset,offset+8).map(async(object,index)=>{
      const ordinal=offset+index;
      const extension=object.Key.endsWith('.mp3')?'.mp3':'.m4a';
      assert.ok(object.Key.endsWith(`/${String(ordinal).padStart(4,'0')}${extension}`),'Missing or unrecognized audio segment.');
      const part=await s3.send(new GetObjectCommand({Bucket:process.env.AWS_BUCKET,Key:object.Key,Range:extension==='.mp3'?'bytes=0-262143':'bytes=-262144'}));
      let bytes=Buffer.from(await part.Body.transformToByteArray());
      if(extension==='.m4a') {
        let start=bytes.indexOf(Buffer.from('moov'))-4;
        if(start<0) {
          const tail=await s3.send(new GetObjectCommand({Bucket:process.env.AWS_BUCKET,Key:object.Key,Range:'bytes=-1048576'}));
          bytes=Buffer.from(await tail.Body.transformToByteArray());start=bytes.indexOf(Buffer.from('moov'))-4;
        }
        assert.ok(start>=0,'Audio timing metadata is unavailable.');
        const length=bytes.readUInt32BE(start);assert.ok(start+length<=bytes.length,'Incomplete audio metadata.');
        bytes=bytes.subarray(start,start+length);
      }
      const metadata=await parseBuffer(bytes,{mimeType:extension==='.mp3'?'audio/mpeg':'audio/mp4',size:extension==='.mp3'?object.Size:bytes.length},{duration:false,skipCovers:true});
      assert.ok(titleKey(metadata.common.album).includes(titleKey(media.title)),'Embedded album does not match this library title.');
      assert.ok(metadata.format.duration>0,'Segment timing is unavailable.');
      const existing = existingUnits.find(unit=>unit.metadata?.objectPath===object.Key);
      const chapterIndex=chapterCount===1?0:existing?.metadata?.chapterIndex ?? (Number(metadata.common.track.no)>0?Number(metadata.common.track.no)-1:null);
      assert.ok(chapterIndex===null||(Number.isInteger(chapterIndex)&&chapterIndex>=0&&chapterIndex<chapterCount),'Chapter tags do not match the current book.');
      return {ordinal,chapterIndex,durationMs:Math.round(metadata.format.duration*1000),objectPath:object.Key,byteSize:object.Size};
    })));
  }
  // Old bootstraps overwrote some streamed-unit metadata with original-file
  // rows. Recover those boundaries from the measured fifteen-minute segments,
  // checking every surviving chapter tag/manifest anchor and the total count.
  if(tracks.some(track=>track.chapterIndex===null)) {
    let chapter=0;
    for(const track of tracks) {
      if(track.chapterIndex!==null)assert.equal(track.chapterIndex,chapter,'Measured chapter boundaries disagree with the surviving manifest.');
      else track.chapterIndex=chapter;
      if(track.durationMs<899500)chapter++;
    }
    assert.equal(chapter,chapterCount,'Measured chapter boundaries do not cover the original chapter count.');
  }
  const offsets=new Map(),parts=new Map();
  const assets=tracks.map(track=>{
    const startMs=offsets.get(track.chapterIndex)||0,partIndex=parts.get(track.chapterIndex)||0;
    offsets.set(track.chapterIndex,startMs+track.durationMs);parts.set(track.chapterIndex,partIndex+1);
    return {user_id:user.id,media_id:mediaId,role:'audio',bucket_id:`s3:${process.env.AWS_BUCKET}`,object_path:track.objectPath,
      byte_size:track.byteSize,mime_type:track.objectPath.endsWith('.mp3')?'audio/mpeg':'audio/mp4',metadata:{source:'verified-legacy-audio-recovery',storageProvider:'s3',ordinal:track.ordinal,
        chapterIndex:track.chapterIndex,partIndex,startMs,durationMs:track.durationMs,title:existingUnits.find(unit=>unit.kind==='chapter'&&unit.ordinal===track.chapterIndex)?.title||existingUnits.find(unit=>unit.metadata?.chapterIndex===track.chapterIndex)?.title||`Chapter ${track.chapterIndex+1}`}};
  });
  assert.equal(offsets.size,chapterCount,'Recovery would omit a chapter.');
  console.log(JSON.stringify({title:media.title,mediaId,segments:assets.length,chapters:offsets.size,durationMs:[...offsets.values()].reduce((a,b)=>a+b,0),apply:process.argv.includes('--apply')}));
  if(!process.argv.includes('--apply'))return;
  for(let offset=0;offset<assets.length;offset+=100)unwrap(await client.from('sanctum_assets').upsert(assets.slice(offset,offset+100),{onConflict:'bucket_id,object_path'}));
  const covers=unwrap(await client.from('sanctum_assets').select('object_path').eq('user_id',user.id).eq('media_id',mediaId).eq('role','cover'));
  const paths=[...assets.map(asset=>asset.object_path),...covers.map(asset=>asset.object_path)];
  const units=assets.map(asset=>({id:`${mediaId}:stream:${asset.metadata.ordinal}`,kind:'episode',ordinal:asset.metadata.ordinal,
    title:asset.metadata.title,durationMs:asset.metadata.durationMs,metadata:{chapterIndex:asset.metadata.chapterIndex,partIndex:asset.metadata.partIndex,startMs:asset.metadata.startMs,objectPath:asset.object_path}}));
  const revision=crypto.createHash('sha256').update(JSON.stringify({paths,units})).digest('hex');
  const sync=new SanctumSync({supabase:client,getUser:()=>user});
  await sync.commitDesktopMedia(mediaId,units,paths,revision);
  if(previous) {
    const position=progressRowToLegacy(previous,existingUnits);
    unwrap(await client.rpc('sanctum_upsert_progress',{p_media_id:mediaId,p_unit_id:null,p_unit_index:position.chapterIndex,p_position_ms:Math.round(position.position*1000),
      p_location_cfi:previous.location_cfi,p_fraction:previous.fraction,p_playback_rate:previous.playback_rate,p_completed:previous.completed,p_device_id:null,
      p_client_updated_at:previous.client_updated_at,p_metadata:{...previous.metadata,chapterIndex:position.chapterIndex,positionBasis:'chapter',contentRevision:revision}}));
  }
  console.log('Verified S3 audio restored to the shared library; saved progress retained.');
})().catch(error=>{console.error(error.message);process.exitCode=1;});

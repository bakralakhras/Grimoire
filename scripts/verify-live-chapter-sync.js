'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createClient}=require('@supabase/supabase-js');
const {connect}=require('./lib/live-sync'),{mobileLibrary}=require('./lib/mobile-library');
(async()=>{
  const {client,user,url,key,session}=await connect();
  const db=JSON.parse(fs.readFileSync(path.join(process.env.APPDATA,'sanctum','sanctum-data.json'),'utf8'));
  const desktop=Object.values(db.books||{}).find(book=>book.id===process.argv[2]||!process.argv[2]&&book.desktopContentResetAt);
  assert.ok(desktop,'No split title found on this desktop');assert.equal(Boolean(desktop.cloudSource?.localContentDirty),false,'Desktop publication is still pending');
  const phone=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const auth=await phone.auth.setSession(session);if(auth.error)throw auth.error;
  const result=await mobileLibrary(phone).loadBooks(user.id);assert.equal(result.source,'cloud',result.warning);
  const book=result.books.find(book=>book.id===desktop.id);assert.ok(book);assert.equal(book.totalUnits,desktop.chapters.length);
  assert.equal(book.contentRevision,desktop.cloudSource.revision);
  assert.deepEqual([...new Set(book.audioTracks.map(track=>track.chapterIndex))].sort((a,b)=>a-b),desktop.chapters.map((_,index)=>index));
  const membership=await client.from('sanctum_library').select('metadata').eq('user_id',user.id).eq('media_id',book.id).single();if(membership.error)throw membership.error;
  assert.equal(membership.data.metadata.desktopManifest.contentRevision,book.contentRevision);
  let cursor=0,verified=0;
  await Promise.all(Array.from({length:4},async()=>{
    while(cursor<book.audioTracks.length){const track=book.audioTracks[cursor++];assert.ok(track.uri);assert.ok(track.durationMs>0);
      const response=await fetch(track.uri,{headers:{Range:'bytes=0-15'}});assert.equal(response.status,206,'Playable signed audio part '+track.ordinal);
      assert.equal((await response.arrayBuffer()).byteLength,16);verified++;
    }
  }));
  const report={title:book.title,mediaId:book.id,desktopChapters:desktop.chapters.length,phoneChapters:book.totalUnits,
    phoneAudioParts:book.audioTracks.length,verifiedPlayableParts:verified,matchingContentRevision:book.contentRevision,
    productionPhoneLoader:true,physicalAndroidDevice:false,verifiedAt:new Date().toISOString()};
  fs.writeFileSync('dist/live-chapter-sync-verification.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
})().catch(error=>{console.error(error.message);process.exitCode=1;});

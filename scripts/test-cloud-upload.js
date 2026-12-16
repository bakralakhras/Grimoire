'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),http=require('node:http'),vm=require('node:vm');
const ts=require('../mobile/node_modules/typescript'),{uploadCloudFile}=require('../src/main/cloud-upload');
let handler,authorized=true,active=true,owned=true;const signed=[],queries=[];
const client={auth:{getUser:async()=>({data:{user:authorized?{id:'owner'}:null},error:null})},from:table=>{
  const query={select:()=>query,eq:(key,value)=>{queries.push([table,key,value]);return query;},is:()=>query,maybeSingle:async()=>({data:(table==='sanctum_media'?owned:active)?{id:'media'}:null,error:null})};return query;
}};
const code=ts.transpileModule(fs.readFileSync('supabase/functions/s3-media-upload/index.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
vm.runInNewContext(code,{exports:{},Request,Response,Map,Set,Deno:{serve:fn=>{handler=fn;},env:{get:name=>({AWS_BUCKET:'fixture',AWS_ACCESS_KEY_ID:'key',AWS_SECRET_ACCESS_KEY:'secret',AWS_REGION:'test'}[name]||'config')}},require:name=>{
  if(name.includes('supabase'))return {createClient:()=>client};
  if(name.includes('s3-request-presigner'))return {getSignedUrl:async(_,command,options)=>{signed.push({input:command.input,options});return 'https://fixture/signed';}};
  return {S3Client:class{},HeadObjectCommand:class{constructor(input){this.input=input;}},PutObjectCommand:class{constructor(input){this.input=input;}}};
}});
const checksum=crypto.createHash('sha256').update('cover').digest('base64');
const valid={objectPath:'owner/media/artwork/cover/revision.webp',contentType:'image/webp',byteSize:5,checksum};
const request=(body=valid,headers={Authorization:'Bearer token'})=>handler(new Request('https://fixture/upload',{method:'POST',headers,body:JSON.stringify(body)}));
let server,directory;
(async()=>{
  assert.equal((await request(valid,{})).status,401);authorized=false;assert.equal((await request()).status,401);authorized=true;
  for(const body of [{...valid,objectPath:'other/media/artwork/cover/file.webp'},{...valid,objectPath:'owner/../artwork/cover/file.webp'},{...valid,byteSize:0},{...valid,checksum:'invalid'}])assert.equal((await request(body)).status,400);
  owned=false;assert.equal((await request()).status,403);owned=true;active=false;assert.equal((await request()).status,403);active=true;
  const result=await request();assert.equal(result.status,200);assert.equal((await result.json()).bucketId,'s3:fixture');
  assert.ok(queries.some(query=>query[1]==='owner_id'&&query[2]==='owner'));assert.equal(signed[0].input.ChecksumSHA256,checksum);assert.equal(signed[0].input.ContentLength,5);assert.equal(signed[0].options.expiresIn,300);assert.equal(signed[0].options.unhoistableHeaders.has('x-amz-checksum-sha256'),true,'Checksum header must be signed rather than hoisted into the URL');
  directory=fs.mkdtempSync(path.join(os.tmpdir(),'sanctum-cloud-upload-'));const file=path.join(directory,'cover.webp');fs.writeFileSync(file,'cover');
  let uploaded=false;
  server=http.createServer(async(request,response)=>{
    if(request.method==='HEAD'){response.writeHead(uploaded?200:404,{'Content-Length':'5'});response.end();return;}
    const chunks=[];for await(const chunk of request)chunks.push(chunk);const bytes=Buffer.concat(chunks);
    assert.equal(bytes.toString(),'cover');assert.equal(request.headers['x-amz-checksum-sha256'],checksum);assert.equal(request.headers['content-length'],'5');uploaded=true;response.writeHead(200);response.end();
  });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url='http://127.0.0.1:'+server.address().port;
  let user={id:'owner'};
  const remote={functions:{invoke:async(name,{body})=>{assert.equal(name,'s3-media-upload');assert.equal(body.checksum,checksum);return {data:{uploadUrl:url,verifyUrl:url,bucketId:'s3:fixture',headers:{'Content-Type':body.contentType,'x-amz-checksum-sha256':body.checksum}}};}}};
  const sent=await uploadCloudFile({client:remote,getUser:()=>user,filePath:file,objectPath:valid.objectPath,contentType:'image/webp'});
  assert.equal(sent.byteSize,5);assert.equal(sent.bucketId,'s3:fixture');
  await assert.rejects(uploadCloudFile({client:remote,getUser:()=>user,filePath:file,objectPath:'other/media/cover.webp'}),/matching account/);
  const changed={functions:{invoke:async(...args)=>{const result=await remote.functions.invoke(...args);user={id:'other'};return result;}}};
  await assert.rejects(uploadCloudFile({client:changed,getUser:()=>user,filePath:file,objectPath:valid.objectPath,contentType:'image/webp'}),/Account changed/);
  console.log('Cloud upload: authenticated ownership/deletion checks, namespace and size validation, signed checksum, real streaming PUT/HEAD verification, and account-change isolation passed.');
})().catch(error=>{console.error(error);process.exitCode=1}).finally(async()=>{if(server)await new Promise(resolve=>server.close(resolve));if(directory&&path.dirname(directory)===os.tmpdir())fs.rmSync(directory,{recursive:true,force:true});});

'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const crypto=require('node:crypto');
const ts=require('../mobile/node_modules/typescript');
const source=fs.readFileSync('main.js','utf8'),ast=ts.createSourceFile('main.js',source,ts.ScriptTarget.Latest,true);
const names=new Set(['normalizeQueuedOperation','syncOperationKey','enqueueOfflineOperation','pushOrQueueSyncOperation','progressTimestamp']);
const functions=ast.statements.filter(node=>ts.isFunctionDeclaration(node)&&names.has(node.name?.text)).map(node=>node.getText(ast)).join('\n');
let disk=[],finish;
const context={crypto,db:{books:{audio:{cloudSource:{revision:'v1'}}}},currentUser:{id:'owner'},supabase:{},offlineQueue:[],
  saveQueue:()=>{disk=structuredClone(context.offlineQueue)},setSyncStatus:()=>{},flushQueue:()=>{},doSync:()=>new Promise(resolve=>{finish=resolve})};
vm.createContext(context);vm.runInContext(functions+';this.push=pushOrQueueSyncOperation;this.enqueue=enqueueOfflineOperation;',context);
(async()=>{
  const first={type:'progress',bookId:'audio',chapterIndex:0,position:10,updatedAt:'2026-12-06T10:00:00Z'};
  const pending=context.push(first);
  assert.equal(disk.length,1,'Desktop progress is durable before networking starts');
  assert.equal(disk[0].metadata.contentRevision,'v1','Queued positions retain their original content identity');
  context.enqueue({...first,position:20,updatedAt:'2026-12-06T10:00:01Z'});
  finish({ok:true});await pending;
  assert.equal(disk[0].position,20,'Acknowledging an older request cannot remove a newer queued save');
  const retry=context.push({...first,position:30,updatedAt:'2026-12-06T10:00:02Z'});
  context.enqueue({...first,position:40,updatedAt:'2026-12-06T10:00:03Z'});
  finish({ok:false,error:'Offline'});await retry;
  assert.equal(disk[0].position,40,'An older failed request cannot overwrite newer offline progress');
  const old=await context.push(first);assert.equal(old.stale,true);assert.equal(disk[0].position,40);
  console.log('Desktop progress: persisted before requests, revision capture, shutdown durability, and concurrent success/failure ordering passed.');
})().catch(error=>{console.error(error);process.exitCode=1});

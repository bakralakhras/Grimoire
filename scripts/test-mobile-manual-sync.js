'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const ts=require('../mobile/node_modules/typescript'),modules=new Map();
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function load(relative){
  if(modules.has(relative))return modules.get(relative);
  const module={exports:{}};
  const code=ts.transpileModule(fs.readFileSync('mobile/src/'+relative+'.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(code,{module,exports:module.exports,Error,setTimeout:()=>{throw Error('Manual library sync cannot schedule a timer.');},setInterval:()=>{throw Error('Manual library sync cannot poll.');},require:name=>{
    if(name==='@/data/database'||name==='@/data/library')return {};
    if(name.startsWith('@/'))return load(name.slice(2));throw Error(name);
  }});modules.set(relative,module.exports);return module.exports;
}
(async()=>{
  let loads=0,companions=0,release,hold=false,offline=false;
  const saved={id:'book',title:'Saved copy',positionMs:100},remote={...saved,title:'Cloud edit',positionMs:200};
  const {createLibrarySync}=load('data/library-sync'),events=load('data/library-events');
  const controller=createLibrarySync('owner',{cached:async()=>[saved],companion:async()=>{companions++;},load:async()=>{
    loads++;if(hold)await new Promise(resolve=>{release=resolve;});if(offline)throw Error('Offline');return {books:[{...remote}],source:'cloud',warning:null};
  }});
  let stop=controller.start();const unsubscribe=controller.subscribe(()=>{});await settle();
  assert.equal(loads,0,'Starting or reopening the app reads only the local cache');assert.equal(controller.getSnapshot().books[0].title,'Saved copy');
  hold=true;const refresh=controller.refresh(),same=controller.refresh();assert.equal(refresh,same,'Simultaneous refresh gestures share one request');
  assert.equal(loads,1);release();await refresh;assert.equal(controller.getSnapshot().books[0].title,'Cloud edit');assert.equal(companions,1,'Appearance refreshes with the collection');
  events.publishLibraryProgress({userId:'owner',book:{...remote,positionMs:300}});
  assert.equal(controller.getSnapshot().books[0].positionMs,300);assert.equal(loads,1,'Local progress updates do not read the cloud');
  events.publishLibraryProgress({userId:'other',book:{...remote,positionMs:900}});assert.equal(controller.getSnapshot().books[0].positionMs,300);
  offline=true;hold=false;await controller.refresh();assert.match(controller.getSnapshot().warning,/Offline/);assert.equal(controller.getSnapshot().books[0].positionMs,300,'Failed refresh preserves the saved state');
  const before=loads;await settle();assert.equal(loads,before,'An error schedules no retry');
  hold=true;offline=false;const stale=controller.refresh();const oldRelease=release;stop();hold=false;stop=controller.start();await settle();
  oldRelease();await stale;assert.equal(controller.getSnapshot().books[0].title,'Saved copy','An old account session cannot overwrite the restarted cache');
  assert.equal(loads,before+1,'Restart cannot request a catalog update');stop();unsubscribe();
  for(const file of ['mobile/src/data/library-sync.ts','mobile/src/providers/theme-provider.tsx','mobile/src/providers/library-sync-provider.tsx'])assert.doesNotMatch(fs.readFileSync(file,'utf8'),/setInterval|setTimeout|postgres_changes|onAuthStateChange|addEventListener/,'Manual sync has no timed or background triggers: '+file);
  const renderer=fs.readFileSync('src/renderer.js','utf8');assert.doesNotMatch(renderer,/setInterval\([^\n]*refreshSharedLibrary/);
  assert.doesNotMatch(fs.readFileSync('main.js','utf8'),/setInterval\((?:flushQueue|[^\n]*scheduleDesktopMirror)/);
  console.log('Manual sync: cache-only startup, zero timers/subscriptions, one shared user refresh, appearance refresh, local progress, offline preservation, and restart/account isolation passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});

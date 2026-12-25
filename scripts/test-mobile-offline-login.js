'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('../mobile/node_modules/typescript');

const compile = file => ts.transpileModule(fs.readFileSync(file,'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
function load(file, requireMock, globals = {}) {
  const module = { exports: {} };
  vm.runInNewContext(compile(file), { module, exports: module.exports, require: requireMock, ...globals });
  return module.exports;
}
(async () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key) || null, setItem: (key,value) => values.set(key,value) };
  const { createOfflineAccountStore } = load('mobile/src/lib/offline-account.ts',()=>({}));
  const store = createOfflineAccountStore(storage,'account','auth');
  const owner = { user: { id:'11111111-1111-4111-8111-111111111111',email:'reader@example.test' },access_token:'private',refresh_token:'private' };
  values.set('auth',JSON.stringify(owner));
  assert.equal(store.read().user.id,owner.user.id,'Existing installation migrates its account pointer without a network');
  assert.equal(values.get('account').includes('private'),false,'Offline identity does not duplicate tokens');
  let states=[], cursor=0, mount=true, effects=[], authEvent, getSessionCalls=0;
  const react = {
    createContext: () => ({ Provider:'provider' }),
    useState: initial => { const index=cursor++; if (!(index in states)) states[index]=typeof initial==='function'?initial():initial; return [states[index],value=>{states[index]=typeof value==='function'?value(states[index]):value;}]; },
    useEffect: effect => { if(mount) effects.push(effect); }, useMemo: fn=>fn(), useCallback: fn=>fn,
  };
  let nextUser=owner;
  const supabase={ auth: {
    getSession:()=>{getSessionCalls++;return new Promise(()=>{});},
    onAuthStateChange:callback=>{authEvent=callback;return {data:{subscription:{unsubscribe(){}}}};},
    signOut:async()=>{throw Error('offline');},
    signInWithPassword:async()=>({data:{session:nextUser},error:null}),
    signUp:async()=>({data:{session:null},error:null}),
  }};
  const api=load('mobile/src/providers/session-provider.tsx',name=>{
    if(name==='react')return react;
    if(name==='react/jsx-runtime')return {jsx:(type,props)=>({type,props})};
    if(name==='react-native')return {AppState:{addEventListener:()=>({remove(){}})}};
    return {offlineAccount:store,supabase};
  });
  const render=()=>{cursor=0;const output=api.SessionProvider({children:null});mount=false;return output.props.value;};
  let context=render();
  assert.equal(context.loading,false);assert.equal(context.session.user.id,owner.user.id);assert.equal(getSessionCalls,0);
  for(const effect of effects)effect();
  assert.equal(getSessionCalls,1);
  authEvent('SIGNED_OUT',null);context=render();
  assert.equal(context.session.user.id,owner.user.id,'Expired cloud auth must not discard local access');
  assert.equal(context.needsSignIn,true);
  const validSignIn = supabase.auth.signInWithPassword;
  supabase.auth.signInWithPassword = async () => ({ data: { session: null }, error: { message: 'Invalid login credentials' } });
  assert.equal((await context.signIn('other@example.test','wrong')).error,'Invalid login credentials');
  assert.equal(render().session.user.id,owner.user.id,'Failed reauthentication cannot change the cached account');
  supabase.auth.signInWithPassword = validSignIn;
  await context.signOut();context=render();
  assert.equal(context.session,null);assert.equal(store.blocked(),true);
  authEvent('TOKEN_REFRESHED',owner);assert.equal(render().session,null,'Late refresh cannot undo explicit sign-out');
  const reopened=createOfflineAccountStore(storage,'account','auth');
  assert.equal(reopened.read(),null,'Offline restart stays signed out even if SDK credentials linger');
  nextUser={user:{id:'22222222-2222-4222-8222-222222222222',email:'other@example.test'}};
  await context.signIn('other@example.test','password');context=render();
  assert.equal(context.session.user.id,nextUser.user.id);assert.equal(context.needsSignIn,false);
  assert.equal(store.read().user.id,nextUser.user.id,'Successful account switch updates cache scope');
  values.set('account','broken');values.set('auth','broken');assert.equal(store.read(),null);
  const {createBoundedFetch}=load('mobile/src/lib/network-fetch.ts',()=>({}),{AbortController,Request,setTimeout,clearTimeout});
  const hanging=(_input,init)=>new Promise((_resolve,reject)=>{
    if(init.signal.aborted)reject(Error('aborted'));
    else init.signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true});
  });
  await assert.rejects(createBoundedFetch(hanging,10)('https://test.invalid'),/aborted/);
  const cancellation=new AbortController();cancellation.abort();
  await assert.rejects(createBoundedFetch(hanging,1000)('https://test.invalid',{signal:cancellation.signal}),/aborted/);
  console.log('Offline login: immediate cached startup with hanging auth, migration, expired session, explicit logout/restart, late refresh, account switch, corrupt storage and bounded requests passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});

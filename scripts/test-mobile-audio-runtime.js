'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('../mobile/node_modules/typescript');
const moduleObject = { exports: {} };
const code = ts.transpileModule(fs.readFileSync('mobile/src/lib/audio-capabilities.ts','utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
vm.runInNewContext(code,{ module:moduleObject,exports:moduleObject.exports });
const { audioCapabilities, createLockScreenControls } = moduleObject.exports;
const go = audioCapabilities('android','storeClient');
assert.equal(go.backgroundPlayback,false);assert.equal(go.lockScreenControls,false);
for (const environment of ['bare','standalone']) {
  assert.equal(audioCapabilities('android',environment).backgroundPlayback,true);
  assert.equal(audioCapabilities('android',environment).lockScreenControls,true);
}
assert.equal(audioCapabilities('ios','storeClient').lockScreenControls,true);
const calls=[];
const player={setActiveForLockScreen:(...args)=>calls.push(['activate',...args]),clearLockScreenControls:()=>calls.push(['clear'])};
const metadata={title:'Chapter One',albumTitle:'My book'};
const preview=createLockScreenControls(player,go.lockScreenControls);
preview.activate(metadata);preview.clear();preview.activate(metadata);
assert.equal(calls.length,0,'Expo Go must never bind or clear the missing Android service');
const installed=createLockScreenControls(player,true);
installed.activate(metadata);installed.clear();
assert.equal(calls[0][1],true);assert.equal(calls[0][2].title,'Chapter One');
assert.equal(calls[0][3].showSeekForward,true);assert.equal(calls[1][0],'clear');
let attempts=0, played=false;
const broken=createLockScreenControls({setActiveForLockScreen:()=>{attempts++;throw Error('service unavailable');},clearLockScreenControls:()=>{throw Error('service unavailable');}},true);
assert.doesNotThrow(()=>{broken.activate(metadata);played=true;});
broken.activate(metadata);broken.clear();assert.equal(attempts,1);assert.equal(played,true);
const provider=fs.readFileSync('mobile/src/providers/audio-playback-provider.tsx','utf8');
assert.doesNotMatch(provider,/player\.(setActiveForLockScreen|clearLockScreenControls)\(/,'All native service access goes through the capability guard');
const config=JSON.parse(fs.readFileSync('mobile/app.json','utf8'));
const audioPlugin=config.expo.plugins.find(plugin=>Array.isArray(plugin)&&plugin[0]==='expo-audio')[1];
assert.equal(audioPlugin.enableBackgroundPlayback,true);
assert.equal(audioPlugin.enableBackgroundRecording,false);
assert.match(fs.readFileSync('mobile/android/app/src/main/AndroidManifest.xml','utf8'),/expo\.modules\.audio\.service\.AudioControlsService/);
const ast=ts.createSourceFile('provider.tsx',provider,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let dismissCallback;
function find(node){if(ts.isVariableDeclaration(node)&&node.name.getText(ast)==='dismiss')dismissCallback=node.initializer.arguments[0].getText(ast);ts.forEachChild(node,find);}
find(ast);assert.ok(dismissCallback);
const dismissalCalls=[],ref=value=>({current:value});
const context={bookRef:ref({id:'audio'}),statusRef:ref({isLoaded:true,currentTime:42}),trackIndexRef:ref(3),userIdRef:ref('owner'),
  shouldAutoPlay:ref(true),pendingSeek:ref(9),loadedTrackKey:ref('track'),loadedTrackIdentity:ref('identity'),
  persist:(index,seconds)=>{assert.equal(context.bookRef.current.id,'audio');dismissalCalls.push(['save',index,seconds]);},
  player:{pause:()=>dismissalCalls.push(['pause']),replace:value=>dismissalCalls.push(['unload',value])},
  lockScreenControls:{clear:()=>dismissalCalls.push(['clear'])},setBook:value=>dismissalCalls.push(['book',value]),setSleepEndsAt:()=>{},setAudioError:()=>{},
  Storage:{removeItem:async()=>{}},sleepKey:id=>'sleep:'+id};
vm.createContext(context);vm.runInContext('this.dismiss='+dismissCallback,context);context.dismiss();
assert.deepEqual(dismissalCalls[0],['save',3,42],'Save resume before unloading the player');
assert.equal(context.bookRef.current,null);assert.equal(context.shouldAutoPlay.current,false);assert.equal(context.loadedTrackKey.current,null);
assert.ok(dismissalCalls.some(call=>call[0]==='unload'&&call[1]===null));assert.ok(dismissalCalls.some(call=>call[0]==='clear'));
let gestures,dismissals=0;
const offset={setValue(){},getTranslateTransform:()=>[]};
const mobileAudio={dismiss:()=>dismissals++,book:{id:'audio',title:'Title'},chapters:[],chapterIndex:0,duration:10,currentTime:2,loaded:true};
const component={exports:{}},componentCode=ts.transpileModule(fs.readFileSync('mobile/src/components/mini-player.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
vm.runInNewContext(componentCode,{module:component,exports:component.exports,require:name=>{
  if(name==='react')return {useMemo:fn=>fn(),useState:fn=>[fn()]};
  if(name==='react/jsx-runtime')return {jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};
  if(name==='react-native')return {StyleSheet:{create:value=>value},useWindowDimensions:()=>({width:400}),
    PanResponder:{create:value=>{gestures=value;return {panHandlers:{}};}},Animated:{View:'animated',ValueXY:class{constructor(){return offset;}},
      timing:()=>({start:fn=>fn?.()}),spring:()=>({start:()=>{}})}};
  if(name.includes('audio-playback-provider'))return {useAudioPlayback:()=>mobileAudio};
  if(name.includes('theme-provider'))return {useSanctumTheme:()=>({palette:{}})};
  if(name.includes('theme/sanctum'))return {typography:{}};
  return {};
}});
component.exports.MiniPlayer({onOpen(){}});
assert.equal(gestures.onMoveShouldSetPanResponder(null,{dx:4,dy:2}),false,'Taps remain available to player controls');
assert.equal(gestures.onMoveShouldSetPanResponder(null,{dx:-30,dy:2}),true);
assert.equal(gestures.onMoveShouldSetPanResponder(null,{dx:2,dy:30}),true);
gestures.onPanResponderRelease(null,{dx:20,dy:0});assert.equal(dismissals,0,'Short swipes snap back');
gestures.onPanResponderRelease(null,{dx:-100,dy:0});gestures.onPanResponderRelease(null,{dx:0,dy:60});assert.equal(dismissals,2,'Horizontal and downward swipes dismiss');
console.log('Audio runtime: service guards, optional failures, Android swipe thresholds, and dismissal saving resume before unloading audio/lock-screen controls passed.');

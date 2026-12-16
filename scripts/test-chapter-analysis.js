'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {ChapterAnalyzer,chooseCountBoundaries,metadataChapters,splitAudio}=require('../src/main/chapter-analysis');
const ffmpeg=require('@ffmpeg-installer/ffmpeg').path;
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'sanctum-chapter-analysis-'));
const generate=args=>{const result=spawnSync(ffmpeg,['-hide_banner','-loglevel','error',...args],{windowsHide:true});assert.equal(result.status,0,result.stderr?.toString());};
(async()=>{
  const gap=(midpoint,duration)=>({midpoint,duration,start:midpoint-duration/2,end:midpoint+duration/2});
  const candidates=[gap(1,15),gap(890,2),gap(910,12),gap(945,11),gap(1800,4),gap(2700,3),gap(3599,12)];
  const balanced=chooseCountBoundaries(candidates,3600,4);
  assert.equal(balanced.length,3);assert.ok(balanced[0]>=890&&balanced[0]<=945);assert.equal(balanced[1],1800);assert.equal(balanced[2],2700,'Clustered long pauses cannot consume every chapter boundary');
  assert.deepEqual(chooseCountBoundaries([gap(2,1)],100,4),[],'Never manufacture cuts without enough pause candidates');
  assert.throws(()=>chooseCountBoundaries([],100,501),/2 to 500/);
  // Compare the linear-time hull implementation with an exhaustive DP oracle.
  for(let seed=1;seed<20;seed++){
    const gaps=Array.from({length:18},(_,index)=>gap((index+1)*50,1+(index*seed%17)));
    const count=4,duration=1000,expected=duration/count,minimum=Math.min(60,expected*.15),lambda=.65;
    let states=[{position:0,score:0,points:[]}];
    for(let stage=1;stage<count;stage++)states=gaps.map(item=>{
      let best={score:-Infinity};for(const previous of states){if(item.midpoint-previous.position<minimum)continue;
        const score=previous.score+Math.min(6,Math.log1p(item.duration/.3))-lambda*((item.midpoint-previous.position)/expected-1)**2;
        if(score>best.score)best={position:item.midpoint,score,points:[...(previous.points||[]),item.midpoint]};}return best;
    }).filter(state=>Number.isFinite(state.score));
    const score=points=>{let total=0,previous=0;for(const point of points){total+=Math.min(6,Math.log1p(gaps.find(g=>g.midpoint===point).duration/.3))-lambda*((point-previous)/expected-1)**2;previous=point;}return total-lambda*((duration-previous)/expected-1)**2;};
    const exact=Math.max(...states.map(state=>state.score-lambda*((duration-state.position)/expected-1)**2));
    const chosen=chooseCountBoundaries(gaps,duration,count);
    assert.ok(Math.abs(score(chosen)-exact)<1e-8,'Convex hull selection matches exhaustive global optimization '+JSON.stringify({seed,chosen,score:score(chosen),exact}));
  }
  const source=path.join(directory,'pauses.m4a');
  generate(['-f','lavfi','-i','sine=frequency=440:duration=12','-af',"volume=0:enable='between(t,2,3)+between(t,5,6)+between(t,8,9)'",'-c:a','aac',source]);
  const analyzer=new ChapterAnalyzer({directory:path.join(directory,'cache')});
  const first=await analyzer.analyze(source,{chapterCount:4});
  assert.equal(first.splitPoints.length,3);assert.equal(first.waveform.length,960);assert.ok(first.waveform.every(Number.isFinite));assert.ok(first.waveform.some(value=>value>0));
  for(const [index,point]of first.splitPoints.entries())assert.ok(Math.abs(point-[2.5,5.5,8.5][index])<.15,'Cuts are centered inside real pauses');
  const second=await analyzer.analyze(source,{chapterCount:3});assert.equal(second.cached,true,'Changing only the count reuses the scan');assert.equal(second.splitPoints.length,2);
  const started=performance.now(),split=await splitAudio({file:source,outDir:path.join(directory,'chapters'),splitPoints:first.splitPoints});
  assert.equal(split.chapters.length,4);assert.ok(split.chapters.every(chapter=>chapter.duration>0));
  const onePassMs=Math.round(performance.now()-started);
  await assert.rejects(splitAudio({file:source,outDir:path.join(directory,'invalid'),splitPoints:[4,2]}),/ordered/);
  const metadata=';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=4000\ntitle=One\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=4000\nEND=8000\ntitle=Two\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=8000\nEND=12000\ntitle=Three\n';
  const metadataFile=path.join(directory,'chapters.ffmeta');fs.writeFileSync(metadataFile,metadata);
  assert.equal(metadataChapters(metadata)[1].start,4);
  const embedded=path.join(directory,'embedded.m4b');generate(['-i',source,'-i',metadataFile,'-map_metadata','1','-map_chapters','1','-c','copy',embedded]);
  const markers=await analyzer.analyze(embedded,{chapterCount:3});assert.equal(markers.source,'embedded');assert.deepEqual(markers.splitPoints,[4,8]);
  const large=Array.from({length:30000},(_,index)=>gap(10+index*10,1+index%9));
  const selectionStart=performance.now();assert.equal(chooseCountBoundaries(large,300020,200).length,199);
  const selectionMs=Math.round(performance.now()-selectionStart);
  fs.mkdirSync('dist',{recursive:true});fs.writeFileSync('dist/chapter-analysis-verification.json',JSON.stringify({embeddedMarkers:true,realPauses:true,cachedCountChange:true,globalOptimizationOracle:true,onePassChapters:4,onePassMs,largeCandidates:30000,largeChapterCount:200,selectionMs},null,2));
  console.log('Chapter analysis: embedded markers, real FFmpeg pauses/waveform, cached count changes, global optimization oracle, one-pass playable splits and large-input performance passed. '+JSON.stringify({onePassMs,selectionMs}));
})().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>{if(path.dirname(directory)===os.tmpdir()&&path.basename(directory).startsWith('sanctum-chapter-analysis-'))fs.rmSync(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100});});

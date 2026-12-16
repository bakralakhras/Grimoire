const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const { publishAudioChapters } = require('../src/main/audio-publication');
const ffmpeg = require('@ffmpeg-installer/ffmpeg').path;
(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-audio-publish-'));
  try {
    const source = path.join(directory, 'fixture.m4a');
    const generated = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:a', 'aac', source], { windowsHide: true });
    assert.equal(generated.status, 0, generated.stderr?.toString());
    const published = [];
    const options = { mediaId: 'media', book: { chapters: [{ filepath: source, title: 'First chapter' }] }, cacheDirectory: directory, segmentSeconds: 1,
      publish: async asset => { assert(fs.statSync(asset.filePath).size > 0); published.push(asset); return 'owner/media/' + asset.objectName; },
    };
    const units = await publishAudioChapters(options);
    assert(units.length >= 3);
    assert.equal(units.length, published.length);
    assert.equal(units[0].metadata.chapterIndex, 0);
    assert.equal(units[1].metadata.partIndex, 1);
    assert.equal(published[0].metadata.startMs, 0);
    assert.equal(published[1].metadata.startMs, units[0].durationMs, 'Part starts use measured duration, not a nominal segment size');
    for (let index = 0; index < units.length; index++) {
      assert.ok(units[index].durationMs > 0);
      assert.equal(published[index].metadata.durationMs, units[index].durationMs);
    }
    assert(units[0].metadata.objectPath.startsWith('owner/media/audio/'));
    let active = 0, peak = 0; const completed = [];
    const concurrent = await publishAudioChapters({ ...options, concurrency: 3, onProgress: value => completed.push(value), publish: async asset => {
      active++; peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, asset.metadata.ordinal === 0 ? 40 : 5));
      active--; return 'owner/media/' + asset.objectName;
    }});
    assert.equal(peak,3,'Audio uploads use bounded parallel requests');
    assert.deepEqual(concurrent.map(unit=>unit.ordinal),units.map(unit=>unit.ordinal),'Concurrent completion cannot reorder chapters');
    const progress=completed.filter(value=>value.phase==='uploading');
    assert.equal(progress.at(-1).current,units.length);assert.ok(progress.every((value,index)=>value.current===index),'Progress advances only for completed uploads');
    let failedActive=0;
    await assert.rejects(publishAudioChapters({...options,concurrency:3,publish:async asset=>{
      failedActive++;await new Promise(resolve=>setTimeout(resolve,asset.metadata.ordinal===0?5:30));failedActive--;
      if(asset.metadata.ordinal===0)throw Error('Upload failed');return 'fixture';
    }}),/Upload failed/);
    assert.equal(failedActive,0,'A failed publication waits for in-flight uploads to settle before retrying');
    // A second pass must use cached segments without invoking ffmpeg again.
    await publishAudioChapters({ ...options, ffmpeg: 'nonexistent-ffmpeg' });
    await assert.rejects(publishAudioChapters({ ...options, book: { chapters: [{ filepath: path.join(directory, 'missing.mp3') }] } }), /missing/);
    console.log('Real audio segmented, published with chapter/part metadata, cached on retry, and missing-file errors verified.');
  } finally { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
})().catch(error => { console.error(error); process.exitCode = 1; });

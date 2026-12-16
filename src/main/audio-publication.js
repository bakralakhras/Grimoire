'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

function run(ffmpeg, args) {
  return new Promise((resolve, reject) => {
    const process = spawn(ffmpeg, args, { windowsHide: true });
    let error = '';
    process.stderr.on('data', chunk => { error = (error + chunk).slice(-1500); });
    process.once('error', reject);
    process.once('close', code => code === 0 ? resolve() : reject(Error(`Audio preparation failed: ${error}`)));
  });
}

async function publishAudioChapters({ mediaId, book, cacheDirectory, publish, ffmpeg = require('@ffmpeg-installer/ffmpeg').path, segmentSeconds = 900, concurrency = 3, onProgress = () => {} }) {
  const chapters = book.chapters || [];
  if (!chapters.length) throw Error('Audio files are not available on this desktop yet.');
  const tracks = [];
  onProgress({ phase: 'preparing', current: 0, total: chapters.length, message: 'Preparing audio for your other devices…' });
  for (const [chapterIndex, chapter] of chapters.entries()) {
    const file = chapter.filepath || (book.folderPath && chapter.filename ? path.join(book.folderPath, chapter.filename) : null);
    if (!file || !fs.existsSync(file)) throw Error(`The audio file for chapter ${chapterIndex + 1} is missing on this desktop.`);
    const stat = await fs.promises.stat(file);
    const revision = crypto.createHash('sha256').update(`${path.resolve(file)}:${stat.size}:${stat.mtimeMs}:${segmentSeconds}`).digest('hex');
    const directory = path.join(cacheDirectory, String(mediaId).replace(/[^a-z0-9-]/gi, '-'), revision);
    const marker = path.join(directory, 'complete.json');
    const extension = path.extname(file).toLowerCase() === '.mp3' ? '.mp3' : '.m4a';
    let names;
    try {
      names = JSON.parse(await fs.promises.readFile(marker, 'utf8'));
      if (!names.length || !names.every(name => path.basename(name) === name && fs.existsSync(path.join(directory, name)))) names = null;
    } catch {}
    if (!names) {
      await fs.promises.mkdir(directory, { recursive: true });
      const codec = ['.mp3', '.m4a', '.m4b', '.mp4', '.aac'].includes(path.extname(file).toLowerCase()) ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '128k'];
      await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-map', '0:a:0', ...codec,
        '-f', 'segment', '-segment_time', String(segmentSeconds), '-reset_timestamps', '1', path.join(directory, `part-%04d${extension}`)]);
      names = (await fs.promises.readdir(directory)).filter(name => name.startsWith('part-') && name.endsWith(extension)).sort();
      if (!names.length) throw Error('No playable audio parts were prepared.');
      await fs.promises.writeFile(marker, JSON.stringify(names));
    }
    let startMs = 0;
    for (const [partIndex, name] of names.entries()) {
      const file = path.join(directory, name);
      const { format } = await require('music-metadata').parseFile(file, { duration: true });
      const durationMs = Math.round(Number(format.duration) * 1000);
      if (!Number.isFinite(durationMs) || durationMs <= 0) throw Error('An audio part has no readable duration.');
      tracks.push({ chapterIndex, partIndex, file, revision, startMs, durationMs, title: chapter.title || `Chapter ${chapterIndex + 1}` });
      startMs += durationMs;
    }
    onProgress({ phase: 'preparing', current: chapterIndex + 1, total: chapters.length, message: `Preparing chapter ${chapterIndex + 1} of ${chapters.length}…` });
  }
  let cursor = 0, completed = 0, failure = null;
  onProgress({ phase: 'uploading', current: 0, total: tracks.length, message: `Uploading ${tracks.length} audio files…` });
  await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), tracks.length) }, async () => {
    while (cursor < tracks.length && !failure) {
      const ordinal = cursor++, track = tracks[ordinal];
      try {
        track.objectPath = await publish({ mediaId, role: 'audio', filePath: track.file, objectName: `audio/${String(ordinal).padStart(4, '0')}${path.extname(track.file)}`,
      mimeType: track.file.endsWith('.mp3') ? 'audio/mpeg' : 'audio/mp4', metadata: { ordinal, chapterIndex: track.chapterIndex,
        partIndex: track.partIndex, startMs: track.startMs, durationMs: track.durationMs, title: track.title, sourceRevision: `${track.revision}:${track.partIndex}` },
        });
        onProgress({ phase: 'uploading', current: ++completed, total: tracks.length, message: `Uploaded ${completed} of ${tracks.length} audio files` });
      } catch (error) { failure ||= error; }
    }
  }));
  if (failure) throw failure;
  return tracks.map((track, ordinal) => ({ id: `${mediaId}:stream:${ordinal}`, kind: 'episode', ordinal, title: track.title, durationMs: track.durationMs,
    // Keep timing in the asset metadata and duration column. Adding timing to
    // the unit identity would change existing content revisions and hide resume.
    metadata: { chapterIndex: track.chapterIndex, partIndex: track.partIndex, objectPath: track.objectPath },
  }));
}
module.exports = { publishAudioChapters };

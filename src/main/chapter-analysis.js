'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const VERSION = 1;
const durationFrom = text => {
  const match = text.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : 0;
};

function metadataChapters(text) {
  return text.split('[CHAPTER]').slice(1).map(section => {
    const values = Object.fromEntries(section.split(/\r?\n/).flatMap(line => {
      const index = line.indexOf('='); return index < 0 ? [] : [[line.slice(0, index), line.slice(index + 1)]];
    }));
    const [num, den] = (values.TIMEBASE || '1/1000000000').split('/').map(Number);
    return { start: Number(values.START) * num / den, end: Number(values.END) * num / den,
      title: (values.title || '').replace(/\\([=;#\\])/g, '$1') };
  }).filter(chapter => Number.isFinite(chapter.start) && Number.isFinite(chapter.end) && chapter.start >= 0 && chapter.end > chapter.start)
    .sort((a, b) => a.start - b.start);
}

function run(ffmpeg, args, onLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, args, { windowsHide: true });
    let stdout = '', stderr = '', pending = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => {
      stderr = (stderr + chunk).slice(-1000000);
      pending += chunk; const lines = pending.split(/\r?\n/); pending = lines.pop();
      for (const line of lines) onLine?.(line);
    });
    child.once('error', reject);
    child.once('close', code => {
      if (pending) onLine?.(pending);
      code === 0 ? resolve({ stdout, stderr }) : reject(Error('Audio analysis failed: ' + stderr.slice(-600)));
    });
  });
}

// Exact-count dynamic programming. A monotone convex hull makes the spacing
// cost O(chapters * candidates), rather than comparing every pair of pauses.
function chooseCountBoundaries(silences, duration, chapterCount) {
  const count = Number(chapterCount);
  if (!Number.isInteger(count) || count < 2 || count > 500) throw Error('Enter a chapter count from 2 to 500.');
  const expected = duration / count, minimum = Math.min(60, expected * .15);
  let gaps = silences.filter(gap => gap.start > 0 && gap.end < duration && gap.midpoint >= minimum && duration - gap.midpoint >= minimum);
  if (gaps.length > 10000) {
    const strongest = [...gaps].sort((a, b) => b.duration - a.duration).slice(0, 5000);
    const bins = new Map();
    for (const gap of gaps) {
      const bin = Math.floor(gap.midpoint / duration * 5000), previous = bins.get(bin);
      if (!previous || gap.duration > previous.duration) bins.set(bin, gap);
    }
    gaps = [...new Set([...strongest, ...bins.values()])];
  }
  gaps.sort((a, b) => a.midpoint - b.midpoint);
  const needed = count - 1, length = gaps.length + 1, positions = [0, ...gaps.map(gap => gap.midpoint)];
  if (gaps.length < needed || !(duration > 0)) return [];
  const lambda = .65;
  let previous = new Float64Array(length).fill(-Infinity); previous[0] = 0;
  const predecessors = [];
  const evaluate = (line, x) => line.m * x + line.b;
  for (let stage = 1; stage <= needed; stage++) {
    const scores = new Float64Array(length).fill(-Infinity), parents = new Int32Array(length).fill(-1);
    const hull = []; let head = 0, cursor = 0;
    const add = index => {
      if (!Number.isFinite(previous[index])) return;
      const center = positions[index] / expected + 1;
      const line = { m: 2 * lambda * center, b: previous[index] - lambda * center * center, index };
      while (hull.length - head >= 2) {
        const a = hull[hull.length - 2], b = hull[hull.length - 1];
        if ((a.b - b.b) * (line.m - b.m) < (b.b - line.b) * (b.m - a.m)) break;
        hull.pop();
      }
      hull.push(line);
    };
    for (let index = 1; index < length; index++) {
      const position = positions[index], x = position / expected;
      while (cursor < index && positions[cursor] <= position - minimum) add(cursor++);
      if (hull.length === head || position < stage * minimum || duration - position < (count - stage) * minimum) continue;
      while (hull.length - head >= 2 && evaluate(hull[head + 1], x) >= evaluate(hull[head], x)) head++;
      const best = hull[head];
      scores[index] = evaluate(best, x) - lambda * x * x + Math.min(6, Math.log1p(gaps[index - 1].duration / .3));
      parents[index] = best.index;
    }
    predecessors.push(parents); previous = scores;
  }
  let best = -Infinity, index = -1;
  for (let candidate = 1; candidate < length; candidate++) {
    const score = previous[candidate] - lambda * ((duration - positions[candidate]) / expected - 1) ** 2;
    if (score > best) { best = score; index = candidate; }
  }
  if (index < 0) return [];
  const selected = [];
  for (let stage = needed - 1; stage >= 0; stage--) { selected.push(positions[index]); index = predecessors[stage][index]; }
  return selected.reverse();
}

class ChapterAnalyzer {
  constructor({ directory, ffmpeg = require('@ffmpeg-installer/ffmpeg').path, execute = run }) {
    Object.assign(this, { directory, ffmpeg, execute }); this.pending = new Map();
  }
  async probe(file) {
    const result = await this.execute(this.ffmpeg, ['-hide_banner', '-nostdin', '-i', file, '-f', 'ffmetadata', 'pipe:1']);
    const chapters = metadataChapters(result.stdout), duration = durationFrom(result.stderr) || chapters.at(-1)?.end || 0;
    return { chapters: chapters.filter(chapter => chapter.start < duration), duration };
  }
  async scan(file, { noiseFloor = -30, onProgress } = {}) {
    if (!Number.isFinite(noiseFloor) || noiseFloor < -80 || noiseFloor > -10) throw Error('Invalid silence threshold.');
    const stat = await fs.promises.stat(file);
    const key = crypto.createHash('sha256').update(JSON.stringify([VERSION, path.resolve(file), stat.size, stat.mtimeMs, noiseFloor])).digest('hex');
    const target = path.join(this.directory, key + '.json');
    try { const cached = JSON.parse(await fs.promises.readFile(target, 'utf8')); if (cached.version === VERSION) return { ...cached, cached: true }; } catch {}
    if (this.pending.has(key)) return this.pending.get(key);
    const work = (async () => {
      const info = await this.probe(file);
      if (!(info.duration > 0)) throw Error('The audio duration could not be read.');
      const silences = [], waveform = new Array(960).fill(0);
      let silenceStart = null, sampleTime = 0, lastProgress = -1;
      await this.execute(this.ffmpeg, ['-hide_banner', '-nostdin', '-nostats', '-i', file, '-map', '0:a:0', '-vn', '-sn', '-dn',
        '-af', `aresample=8000,silencedetect=noise=${noiseFloor}dB:d=0.25,asetnsamples=n=8000:p=1,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level`, '-f', 'null', '-'], line => {
        let match = line.match(/silence_start:\s*([\d.]+)/);
        if (match) silenceStart = Number(match[1]);
        match = line.match(/silence_end:\s*([\d.]+)/);
        if (match && silenceStart != null) {
          const end = Math.min(info.duration, Number(match[1]));
          silences.push({ start: silenceStart, end, duration: end - silenceStart, midpoint: (silenceStart + end) / 2 }); silenceStart = null;
        }
        match = line.match(/pts_time:([\d.]+)/); if (match) sampleTime = Number(match[1]);
        match = line.match(/RMS_level=(-?inf|[-\d.]+)/);
        if (match) {
          const bin = Math.min(959, Math.floor(sampleTime / info.duration * 960));
          const level = Number(match[1]);
          const amplitude = Number.isFinite(level) ? Math.max(0, Math.min(1, (level + 60) / 60)) : 0;
          const endBin = Math.min(959, Math.ceil((sampleTime + 1) / info.duration * 960));
          for (let index = bin; index <= endBin; index++) waveform[index] = Math.max(waveform[index], amplitude);
          const percent = Math.min(100, Math.floor(sampleTime / info.duration * 100));
          if (percent !== lastProgress) { lastProgress = percent; onProgress?.({ percent, message: `Analyzing pauses… ${percent}%` }); }
        }
      });
      if (silenceStart != null) silences.push({ start: silenceStart, end: info.duration, duration: info.duration - silenceStart, midpoint: (silenceStart + info.duration) / 2 });
      const after = await fs.promises.stat(file);
      if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) throw Error('Audio changed during analysis. Analyze it again.');
      const result = { version: VERSION, ...info, silences, waveform, cached: false };
      await fs.promises.mkdir(this.directory, { recursive: true });
      const temporary = target + '.' + crypto.randomUUID(); await fs.promises.writeFile(temporary, JSON.stringify(result)); await fs.promises.rename(temporary, target);
      return result;
    })().finally(() => this.pending.delete(key));
    this.pending.set(key, work); return work;
  }
  async analyze(file, { chapterCount, silenceDuration = 2, noiseFloor = -30, onProgress } = {}) {
    // Metadata inspection never decodes the recording.
    const info = await this.probe(file);
    const markers = info.chapters.map(chapter => chapter.start).filter(start => start > .05 && start < info.duration - .05);
    if (markers.length && (chapterCount == null || markers.length + 1 === Number(chapterCount))) {
      return { splitPoints: markers, totalDuration: info.duration, source: 'embedded', waveform: [], cached: false };
    }
    const scan = await this.scan(file, { noiseFloor, onProgress });
    let splitPoints;
    if (chapterCount != null) splitPoints = chooseCountBoundaries(scan.silences, scan.duration, chapterCount);
    else {
      const minimum = Math.min(90, scan.duration / 20), selected = [];
      for (const gap of scan.silences.filter(gap => gap.duration >= silenceDuration && gap.start > 0 && gap.end < scan.duration).sort((a, b) => b.duration - a.duration)) {
        if (gap.midpoint >= minimum && scan.duration - gap.midpoint >= minimum && selected.every(point => Math.abs(point - gap.midpoint) >= minimum)) selected.push(gap.midpoint);
      }
      splitPoints = selected.sort((a, b) => a - b);
    }
    return { splitPoints, totalDuration: scan.duration, waveform: scan.waveform, source: 'pauses', cached: scan.cached,
      warning: chapterCount != null && splitPoints.length !== Number(chapterCount) - 1 ? 'Not enough well-spaced pauses for that chapter count. Try fewer chapters or Silence Only.' : undefined };
  }
}

async function splitAudio({ file, outDir, splitPoints, ffmpeg = require('@ffmpeg-installer/ffmpeg').path, onProgress, execute = run }) {
  if (!Array.isArray(splitPoints) || !splitPoints.length || splitPoints.length > 499 || splitPoints.some((value, index) => !Number.isFinite(value) || value <= 0 || index && value <= splitPoints[index - 1])) throw Error('Chapter boundaries must be positive, ordered times.');
  if (fs.existsSync(outDir)) throw Error('Choose a new chapter folder.');
  await fs.promises.mkdir(outDir, { recursive: true });
  const extension = path.extname(file), pattern = path.join(outDir, 'Chapter %03d' + extension), total = splitPoints.length + 1;
  onProgress?.({ type: 'splitting', current: 1, total, message: `Splitting ${total} chapters in one pass…` });
  await execute(ffmpeg, ['-hide_banner', '-nostdin', '-nostats', '-i', file, '-map', '0:a:0', '-map_chapters', '-1', '-c:a', 'copy',
    '-f', 'segment', '-segment_times', splitPoints.join(','), '-segment_start_number', '1', '-reset_timestamps', '1', pattern], line => {
    const match = line.match(/Opening .*Chapter (\d+)/);
    if (match) onProgress?.({ type: 'splitting', current: Number(match[1]), total, message: `Splitting chapter ${Number(match[1])} of ${total}…` });
  });
  const names = (await fs.promises.readdir(outDir)).filter(name => /^Chapter \d+\./.test(name)).sort();
  if (names.length !== total) throw Error('The split did not produce the expected chapter count.');
  return { outDir, chapters: await Promise.all(names.map(async (filename, index) => {
    const filepath = path.join(outDir, filename), metadata = await require('music-metadata').parseFile(filepath, { duration: true });
    return { id: index, filename, filepath, title: `Chapter ${String(index + 1).padStart(3, '0')}`, duration: metadata.format.duration || 0 };
  })) };
}
module.exports = { ChapterAnalyzer, chooseCountBoundaries, metadataChapters, splitAudio };

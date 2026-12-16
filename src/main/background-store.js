'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Worker } = require('worker_threads');
const { pathToFileURL } = require('url');

const THEMES = ['nocturne', 'ethereal'];
const MAX_BYTES = 50 * 1024 * 1024;
const DEFAULT_LAYOUT = { fit: 'cover', rotation: 0, x: 50, y: 50, zoom: 1, quality: 'auto', detail: 'natural', shade: .3 };

function runImageJob(job, { timeoutMs = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'background-image-worker.js'), { workerData: job, resourceLimits: { maxOldGenerationSizeMb: 128 } });
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      // Wait for termination before removing failed outputs on Windows.
      void worker.terminate().finally(() => error ? reject(error) : resolve(result));
    };
    const timer = setTimeout(() => finish(new Error('Image processing took too long. Try a smaller image.')), timeoutMs);
    worker.once('message', message => finish(message.error ? new Error(message.error) : null, message.result));
    worker.once('error', () => finish(new Error('The image processor could not open this file. Try another image.')));
    worker.once('exit', () => { if (!settled) finish(new Error('Image processing stopped. Your previous background is safe.')); });
  });
}

class BackgroundStore {
  constructor({ directory, configPath, runJob = runImageJob, commit }) {
    this.directory = path.resolve(directory);
    this.configPath = configPath;
    this.runJob = runJob;
    this.commitOverride = commit;
    this.tail = Promise.resolve();
    this.pending = 0;
  }

  queue(work) {
    if (this.pending >= 3) return Promise.reject(new Error('Another background change is in progress. Please wait.'));
    this.pending++;
    const result = this.tail.then(work).finally(() => { this.pending--; });
    this.tail = result.catch(() => {});
    return result;
  }

  read() {
    try {
      const stat = fs.lstatSync(this.configPath);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) return {};
      const value = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    } catch { return {}; }
  }

  managed(file, allowEmpty = false) {
    if (typeof file !== 'string' || path.dirname(path.resolve(file)) !== this.directory) return false;
    try {
      if (fs.lstatSync(this.directory).isSymbolicLink()) return false;
      const stat = fs.lstatSync(file); return stat.isFile() && (allowEmpty || stat.size > 0) && !stat.isSymbolicLink();
    } catch { return false; }
  }

  async commit(value) {
    if (this.commitOverride) return this.commitOverride(value);
    const temporary = `${this.configPath}.${crypto.randomUUID()}.tmp`;
    let handle;
    try {
      handle = await fs.promises.open(temporary, 'wx', 0o600);
      await handle.writeFile(JSON.stringify({ ...value, schemaVersion: 3 }, null, 2));
      await handle.sync(); await handle.close(); handle = null;
      await fs.promises.rename(temporary, this.configPath);
    } finally {
      await handle?.close().catch(() => {});
      await fs.promises.unlink(temporary).catch(() => {});
    }
  }

  layout(value = {}) {
    const result = { ...DEFAULT_LAYOUT };
    for (const key of ['fit', 'rotation', 'x', 'y', 'zoom', 'quality', 'detail', 'shade']) if (value[key] !== undefined) result[key] = value[key];
    if (!['cover', 'landscape'].includes(result.fit) || ![0, 90, 180, 270].includes(result.rotation)
      || ![result.x, result.y].every(number => Number.isFinite(number) && number >= 0 && number <= 100)
      || !['auto', '4k', '2x', '4x'].includes(result.quality) || !['natural', 'crisp', 'soft'].includes(result.detail)
      || !Number.isFinite(result.zoom) || result.zoom < 1 || result.zoom > 3
      || !Number.isFinite(result.shade) || result.shade < 0 || result.shade > .7) throw new Error('Choose a valid background layout.');
    return result;
  }

  paths(theme) {
    const id = crypto.randomUUID();
    return { asset: path.join(this.directory, `${theme}-display-${id}.png`), backdrop: path.join(this.directory, `${theme}-fill-${id}.png`) };
  }

  async discard(files, retained = this.read()) {
    const key = file => typeof file === 'string' ? (process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file)) : file;
    const referenced = new Set(THEMES.flatMap(theme => [retained[theme], retained.layout?.[theme]?.asset, retained.layout?.[theme]?.backdrop, retained.layout?.[theme]?.rendered]).map(key));
    for (const file of files) {
      if (!referenced.has(key(file)) && this.managed(file, true)) await fs.promises.unlink(file).catch(() => {});
    }
  }

  state(saved = this.read()) {
    const state = { layout: {}, appearance: {}, originals: {}, backdrops: {} };
    for (const theme of THEMES) {
      state[theme] = null;
      if (!this.managed(saved[theme])) continue;
      const layout = saved.layout?.[theme];
      if (!this.managed(layout?.asset)) continue;
      state[theme] = pathToFileURL(layout.asset).href;
      state.originals[theme] = pathToFileURL(saved[theme]).href;
      state.backdrops[theme] = this.managed(layout.backdrop) ? pathToFileURL(layout.backdrop).href : null;
      state.layout[theme] = { ...this.layout(layout), width: layout.width, height: layout.height, sourceWidth: layout.sourceWidth, sourceHeight: layout.sourceHeight, scale: layout.scale, framed: false };
      const appearance = saved.appearance?.[theme];
      state.appearance[theme] = { enabled: Boolean(appearance?.enabled), palette: appearance?.palette };
    }
    return state;
  }

  async prepare(saved, theme, layout) {
    const files = this.paths(theme);
    try {
      const result = await this.runJob({ source: saved[theme], ...files, theme, ...layout });
      const { palette, ...dimensions } = result;
      return { layout: { ...layout, ...dimensions, ...files }, palette };
    } catch (error) { await this.discard(Object.values(files), saved); throw error; }
  }

  get(mode, withConfig = false) {
    return this.queue(async () => {
      const saved = this.read();
      const modeChanged = THEMES.includes(mode) && saved.mode !== mode;
      if (modeChanged) saved.mode = mode;
      const staged = [], obsolete = [];
      let repaired = false;
      try {
        for (const theme of THEMES) {
          if (!this.managed(saved[theme])) continue;
          const previous = saved.layout?.[theme];
          let layout;
          try { layout = this.layout(previous); } catch { layout = { ...DEFAULT_LAYOUT }; repaired = true; }
          // The old 2x/4x settings enlarged an already cropped landscape frame.
          // Migrate to native detail rather than inheriting that double resample.
          // Explicit enlargement remains available in the new editor.
          if (saved.schemaVersion !== 3) layout.quality = 'auto';
          const intact = (file, size) => this.managed(file) && (!size || fs.statSync(file).size === size);
          if (intact(previous?.asset, previous?.assetBytes) && intact(previous?.backdrop, previous?.backdropBytes)) {
            if (repaired) saved.layout[theme] = { ...previous, ...layout };
            continue;
          }
          const prepared = await this.prepare(saved, theme, layout);
          staged.push(prepared.layout.asset, prepared.layout.backdrop);
          obsolete.push(previous?.rendered, previous?.asset, previous?.backdrop);
          saved.layout = { ...saved.layout, [theme]: prepared.layout };
          saved.appearance = { ...saved.appearance, [theme]: { enabled: Boolean(saved.appearance?.[theme]?.enabled), palette: saved.appearance?.[theme]?.palette?.version === 2 ? saved.appearance[theme].palette : prepared.palette } };
        }
        if (staged.length || modeChanged || repaired) await this.commit(saved);
        await this.discard(obsolete, saved);
        const backgrounds = this.state(saved);
        return withConfig ? { backgrounds, config: saved } : backgrounds;
      } catch (error) { await this.discard(staged, this.read()); throw error; }
    });
  }

  set({ theme, reset = false, imageData, filename } = {}) {
    if (!THEMES.includes(theme) || typeof reset !== 'boolean') return Promise.reject(new Error('Choose a valid theme.'));
    if (!reset && (!(imageData instanceof Uint8Array) || !imageData.length || imageData.length > MAX_BYTES)) return Promise.reject(new Error('Choose an image smaller than 50 MB.'));
    if (!reset && (typeof filename !== 'string' || filename.length > 255 || path.basename(filename) !== filename
      || !['.jpg', '.jpeg', '.png', '.webp'].includes(path.extname(filename).toLowerCase()))) return Promise.reject(new Error('Choose a JPG, PNG, or WebP image.'));
    return this.queue(async () => {
      const saved = this.read();
      const previous = [saved[theme], saved.layout?.[theme]?.asset, saved.layout?.[theme]?.backdrop, saved.layout?.[theme]?.rendered];
      const staged = [];
      try {
        if (reset) {
          delete saved[theme];
          if (saved.layout) delete saved.layout[theme];
          if (saved.appearance) delete saved.appearance[theme];
        } else {
          await fs.promises.mkdir(this.directory, { recursive: true, mode: 0o700 });
          if ((await fs.promises.lstat(this.directory)).isSymbolicLink()) throw new Error('The background storage folder is not available.');
          const source = path.join(this.directory, `${theme}-source-${crypto.randomUUID()}${path.extname(filename).toLowerCase()}`);
          await fs.promises.writeFile(source, imageData, { flag: 'wx', mode: 0o600 }); staged.push(source);
          saved[theme] = source;
          const prepared = await this.prepare(saved, theme, { ...DEFAULT_LAYOUT });
          staged.push(prepared.layout.asset, prepared.layout.backdrop);
          saved.layout = { ...saved.layout, [theme]: prepared.layout };
          saved.appearance = { ...saved.appearance, [theme]: { enabled: Boolean(saved.appearance?.[theme]?.enabled), palette: prepared.palette } };
        }
        await this.commit(saved);
        await this.discard(previous, saved);
        return { backgrounds: this.state(saved) };
      } catch (error) { await this.discard(staged, this.read()); throw error; }
    });
  }

  updateLayout({ theme, ...values } = {}) {
    if (!THEMES.includes(theme)) return Promise.reject(new Error('Choose a valid theme.'));
    return this.queue(async () => {
      const saved = this.read();
      if (!this.managed(saved[theme]) || !this.managed(saved.layout?.[theme]?.asset)) throw new Error('Choose a background image first.');
      const previous = saved.layout[theme];
      const layout = this.layout({ ...previous, ...values });
      const changed = ['rotation', 'quality', 'detail'].some(key => layout[key] !== previous[key]);
      const prepared = changed ? await this.prepare(saved, theme, layout) : { layout: { ...previous, ...layout } };
      try {
        saved.layout[theme] = prepared.layout;
        if (prepared.palette) saved.appearance[theme].palette = prepared.palette;
        await this.commit(saved);
        if (changed) await this.discard([previous.asset, previous.backdrop], saved);
        return { backgrounds: this.state(saved) };
      } catch (error) { if (changed) await this.discard([prepared.layout.asset, prepared.layout.backdrop], this.read()); throw error; }
    });
  }

  appearance({ theme, enabled } = {}) {
    if (!THEMES.includes(theme) || typeof enabled !== 'boolean') return Promise.reject(new Error('Choose a valid theme.'));
    return this.queue(async () => {
      const saved = this.read();
      if (!this.managed(saved[theme]) || !saved.appearance?.[theme]?.palette) throw new Error('Choose a background image first.');
      saved.appearance[theme].enabled = enabled;
      await this.commit(saved);
      return { backgrounds: this.state(saved) };
    });
  }
}

module.exports = { BackgroundStore, runImageJob, DEFAULT_LAYOUT, MAX_BYTES };

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const EventEmitter = require('events');
const { withDeadline } = require('./manhwa-search');

const SUWAYOMI_RELEASE_API = 'https://api.github.com/repos/Suwayomi/Suwayomi-Server/releases/latest';
const DEFAULT_EXTENSION_STORE = 'https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.min.json';
const DEFAULT_PORT = 4568;

function ensureDirectory(directory) {
  fs.mkdirSync(directory, { recursive: true });
}

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, value) {
  ensureDirectory(path.dirname(file));
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2), 'utf8');
  try {
    fs.renameSync(temporary, file);
  } catch (error) {
    if (!['EEXIST', 'EPERM'].includes(error.code)) throw error;
    fs.unlinkSync(file);
    fs.renameSync(temporary, file);
  }
}

function safeIsoTimestamp(value) {
  let timestamp = Number(value);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  if (timestamp < 1_000_000_000_000) timestamp *= 1000;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const input = fs.createReadStream(file);
    input.on('error', reject);
    input.on('data', chunk => hash.update(chunk));
    input.on('end', () => resolve(hash.digest('hex')));
  });
}

function logicalChapterNumber(value) {
  const raw = String(value ?? '').trim();
  const numeric = Number(raw);
  if (raw && Number.isFinite(numeric)) return String(numeric);
  return raw || 'unknown';
}

function collapseChapterReleases(chapters, mangaId, requestedScanlator = null) {
  const groups = new Map();
  for (const chapter of chapters) {
    const number = logicalChapterNumber(chapter.number);
    if (!groups.has(number)) groups.set(number, []);
    groups.get(number).push({ ...chapter, number });
  }

  const coverage = new Map();
  const mainGroups = [...groups.entries()]
    .filter(([number]) => Number.isInteger(Number(number)) && Number(number) >= 1)
    .map(([, releases]) => releases);
  for (const releases of mainGroups.length ? mainGroups : groups.values()) {
    const represented = new Set(releases.map(release => release.scanlator).filter(Boolean));
    for (const scanlator of represented) coverage.set(scanlator, (coverage.get(scanlator) || 0) + 1);
  }
  const scanlatorOptions = [...coverage.entries()]
    .map(([name, chapterCount]) => ({ name, chapterCount }))
    .sort((a, b) => b.chapterCount - a.chapterCount || a.name.localeCompare(b.name));
  const preferredScanlator = scanlatorOptions.some(option => option.name === requestedScanlator)
    ? requestedScanlator
    : scanlatorOptions[0]?.name || null;

  const rankRelease = release => {
    const preferredPenalty = preferredScanlator && release.scanlator !== preferredScanlator ? 1 : 0;
    const previewPenalty = /\b(?:preview|pre[\s-]?release|trailer)\b/i.test(release.title || '') ? 1 : 0;
    const timestamp = Date.parse(release.publishAt || '') || 0;
    return { preferredPenalty, previewPenalty, timestamp };
  };

  const collapsed = [...groups.entries()].map(([number, releases]) => {
    const ordered = [...releases].sort((a, b) => {
      const ar = rankRelease(a);
      const br = rankRelease(b);
      return ar.preferredPenalty - br.preferredPenalty
        || ar.previewPenalty - br.previewPenalty
        || br.timestamp - ar.timestamp
        || String(a.scanlator || '').localeCompare(String(b.scanlator || ''));
    });
    const selected = ordered[0];
    const numeric = Number(number);
    const isExtra = !Number.isInteger(numeric) || numeric < 1;
    return {
      ...selected,
      id: `extension:${mangaId}:${encodeURIComponent(number)}`,
      releaseId: selected.id,
      isExtra,
      releaseCount: releases.length,
      releases: ordered.map(release => ({
        id: release.id,
        title: release.title,
        scanlator: release.scanlator,
        publishAt: release.publishAt,
        realUrl: release.realUrl,
      })),
    };
  }).sort((a, b) => Number(a.number) - Number(b.number));

  return {
    chapters: collapsed,
    preferredScanlator,
    scanlatorOptions,
    rawReleaseCount: chapters.length,
    mainChapterCount: collapsed.filter(chapter => !chapter.isExtra).length,
    extraChapterCount: collapsed.filter(chapter => chapter.isExtra).length,
  };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 30_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const signal = options.signal
    ? AbortSignal.any([options.signal, controller.signal])
    : controller.signal;
  try {
    const response = await fetch(url, {
      ...options,
      signal,
      headers: {
        'User-Agent': 'Sanctum-Source-Hub/1.0',
        Accept: 'application/json',
        ...(options.headers || {}),
      },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).hostname}`);
    return response;
  } finally {
    clearTimeout(timer);
  }
}

function javaMajor(versionOutput) {
  const match = String(versionOutput || '').match(/version\s+"(?:1\.)?(\d+)/i);
  return match ? Number(match[1]) : 0;
}

function javaCandidates() {
  const candidates = [];
  if (process.env.JAVA_HOME) candidates.push(path.join(process.env.JAVA_HOME, 'bin', 'java.exe'));
  candidates.push('java');
  if (process.platform === 'win32') {
    for (const root of [
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Eclipse Adoptium'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Java'),
    ]) {
      try {
        for (const name of fs.readdirSync(root)) {
          if (/^(?:jdk|jre)[-_]?(?:2[1-9]|[3-9]\d)/i.test(name)) {
            candidates.push(path.join(root, name, 'bin', 'java.exe'));
          }
        }
      } catch {}
    }
  }
  return [...new Set(candidates)];
}

function findJava21() {
  let best = null;
  for (const candidate of javaCandidates()) {
    const result = spawnSync(candidate, ['-version'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8_000,
    });
    const output = `${result.stdout || ''}\n${result.stderr || ''}`;
    const major = javaMajor(output);
    if (!result.error && result.status === 0 && major >= 21 && (!best || major > best.major)) {
      best = { path: candidate, major, version: output.trim().split(/\r?\n/)[0] };
    }
  }
  return best;
}

class SourceHub extends EventEmitter {
  constructor({ userDataPath, log = () => {} } = {}) {
    super();
    this.log = log;
    this.root = path.join(userDataPath, 'source-hub');
    this.runtimeDir = path.join(this.root, 'runtime');
    this.dataDir = path.join(this.root, 'data');
    this.manifestPath = path.join(this.runtimeDir, 'manifest.json');
    this.baseUrl = `http://127.0.0.1:${DEFAULT_PORT}`;
    this.graphqlUrl = `${this.baseUrl}/api/graphql`;
    this.process = null;
    this.ownedProcess = false;
    this.startPromise = null;
    this.setupPromise = null;
    this.phase = 'idle';
    this.lastError = null;
    this.logs = [];
    this.sourceCache = null;
    this.sourceHealth = new Map();
  }

  emitProgress(phase, message, progress = null) {
    this.phase = phase;
    this.emit('progress', { phase, message, progress });
  }

  appendLog(chunk) {
    const value = String(chunk || '').trim();
    if (!value) return;
    this.logs.push(value);
    if (this.logs.length > 80) this.logs.splice(0, this.logs.length - 80);
    this.log('[source-hub]', value);
  }

  manifest() {
    return readJson(this.manifestPath, null);
  }

  jarPath() {
    const manifest = this.manifest();
    if (!manifest?.jarName) return null;
    const candidate = path.join(this.runtimeDir, path.basename(manifest.jarName));
    return fs.existsSync(candidate) ? candidate : null;
  }

  async graphql(query, variables = {}, { timeoutMs = 90_000, signal } = {}) {
    return withDeadline(async requestSignal => {
    const response = await fetchWithTimeout(this.graphqlUrl, {
      signal: requestSignal,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    }, timeoutMs);
    const payload = await response.json();
    if (payload.errors?.length) {
      throw new Error(payload.errors.map(error => error.message).join(' · '));
    }
    return payload.data;
    }, timeoutMs, signal);
  }

  async health() {
    try {
      const data = await this.graphql(
        'query SanctumSourceHubHealth { aboutServer { name version } }',
        {},
        { timeoutMs: 4_000 },
      );
      return data?.aboutServer || null;
    } catch {
      return null;
    }
  }

  async status({ includeCounts = true } = {}) {
    const manifest = this.manifest();
    const java = findJava21();
    const server = await this.health();
    let sourceCount = 0;
    let extensionCount = 0;
    let installedExtensionCount = 0;
    if (server && includeCounts) {
      try {
        const data = await this.graphql(`
          query SanctumSourceHubStatus {
            sources { totalCount }
            extensions { totalCount nodes { isInstalled } }
          }
        `, {}, { timeoutMs: 12_000 });
        sourceCount = Number(data?.sources?.totalCount) || 0;
        extensionCount = Number(data?.extensions?.totalCount) || 0;
        installedExtensionCount = (data?.extensions?.nodes || []).filter(item => item.isInstalled).length;
      } catch {}
    }
    return {
      installed: !!this.jarPath(),
      ready: !!server,
      phase: server ? 'ready' : this.phase,
      version: server?.version || manifest?.version || null,
      java,
      sourceCount,
      extensionCount,
      installedExtensionCount,
      port: DEFAULT_PORT,
      error: this.lastError,
    };
  }

  async downloadAsset(url, destination, expectedBytes, onProgress) {
    const temporary = `${destination}.${crypto.randomUUID()}.part`;
    const response = await fetchWithTimeout(url, {}, 60_000);
    const total = Number(response.headers.get('content-length')) || Number(expectedBytes) || 0;
    let transferred = 0;
    const meter = new Transform({
      transform(chunk, _encoding, callback) {
        transferred += chunk.byteLength;
        onProgress?.(transferred, total);
        callback(null, chunk);
      },
    });
    ensureDirectory(path.dirname(destination));
    try {
      await pipeline(
        Readable.fromWeb(response.body),
        meter,
        fs.createWriteStream(temporary, { flags: 'wx' }),
      );
      if (fs.existsSync(destination)) fs.unlinkSync(destination);
      fs.renameSync(temporary, destination);
    } catch (error) {
      try { fs.unlinkSync(temporary); } catch {}
      throw error;
    }
  }

  async setup() {
    if (this.setupPromise) return this.setupPromise;
    this.setupPromise = this.performSetup().finally(() => {
      this.setupPromise = null;
    });
    return this.setupPromise;
  }

  async performSetup() {
    this.lastError = null;
    try {
      this.emitProgress('checking-java', 'Locating a Java 21 runtime…', 2);
      const java = findJava21();
      if (!java) {
        throw new Error('Java 21 or newer is required for extension sources. Install a current JDK, then try again.');
      }

      this.emitProgress('checking-release', 'Checking the verified source runtime release…', 5);
      const release = await (await fetchWithTimeout(SUWAYOMI_RELEASE_API)).json();
      const jarAsset = (release.assets || []).find(asset => /\.jar$/i.test(asset.name));
      const checksumAsset = (release.assets || []).find(asset => /^Checksums\.sha256$/i.test(asset.name));
      if (!release.tag_name || !jarAsset || !checksumAsset) {
        throw new Error('The source runtime release is missing its JAR or checksum manifest.');
      }

      const checksumText = await (await fetchWithTimeout(checksumAsset.browser_download_url, {
        headers: { Accept: 'text/plain' },
      })).text();
      const checksumLine = checksumText.split(/\r?\n/).find(line => line.includes(jarAsset.name));
      const expectedHash = checksumLine?.match(/\b[a-f0-9]{64}\b/i)?.[0]?.toLowerCase();
      if (!expectedHash) throw new Error('Could not verify the source runtime checksum manifest.');

      ensureDirectory(this.runtimeDir);
      ensureDirectory(this.dataDir);
      const destination = path.join(this.runtimeDir, path.basename(jarAsset.name));
      const currentManifest = this.manifest();
      const manifestMatches = fs.existsSync(destination)
        && currentManifest?.sha256 === expectedHash
        && currentManifest?.version === release.tag_name;
      const alreadyCurrent = manifestMatches
        && await sha256File(destination) === expectedHash;

      if (!alreadyCurrent) {
        this.emitProgress('downloading', `Downloading source runtime ${release.tag_name}…`, 7);
        await this.downloadAsset(
          jarAsset.browser_download_url,
          destination,
          jarAsset.size,
          (received, total) => {
            const fraction = total ? received / total : 0;
            this.emitProgress(
              'downloading',
              `Downloading source runtime… ${Math.round(fraction * 100)}%`,
              Math.round(7 + fraction * 72),
            );
          },
        );
        this.emitProgress('verifying', 'Verifying the downloaded runtime…', 82);
        const actualHash = await sha256File(destination);
        if (actualHash !== expectedHash) {
          try { fs.unlinkSync(destination); } catch {}
          throw new Error('The downloaded source runtime failed checksum verification.');
        }
        writeJsonAtomic(this.manifestPath, {
          version: release.tag_name,
          jarName: path.basename(destination),
          sha256: expectedHash,
          releaseUrl: release.html_url,
          installedAt: new Date().toISOString(),
        });
      }

      this.emitProgress('starting', 'Starting the local extension engine…', 88);
      await this.start({ java });
      this.emitProgress('configuring', 'Registering the extension catalogue…', 95);
      await this.ensureExtensionStore(DEFAULT_EXTENSION_STORE);
      await this.refreshExtensions();
      this.emitProgress('ready', 'Extension sources are ready.', 100);
      return await this.status();
    } catch (error) {
      this.phase = 'failed';
      this.lastError = error.message;
      this.emit('progress', { phase: 'failed', message: error.message, progress: null });
      throw error;
    }
  }

  async start({ java = null } = {}) {
    const healthy = await this.health();
    if (healthy) {
      this.phase = 'ready';
      return healthy;
    }
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.performStart(java).finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  async performStart(knownJava) {
    const jar = this.jarPath();
    if (!jar) throw new Error('The source runtime has not been prepared yet.');
    const java = knownJava || findJava21();
    if (!java) throw new Error('Java 21 or newer could not be found.');
    ensureDirectory(this.dataDir);
    const root = this.dataDir.replace(/\\/g, '/');
    const args = [
      `-Dsuwayomi.tachidesk.config.server.rootDir=${root}`,
      '-Dsuwayomi.tachidesk.config.server.ip=127.0.0.1',
      `-Dsuwayomi.tachidesk.config.server.port=${DEFAULT_PORT}`,
      '-Dsuwayomi.tachidesk.config.server.systemTrayEnabled=false',
      '-Dsuwayomi.tachidesk.config.server.initialOpenInBrowserEnabled=false',
      '-Dsuwayomi.tachidesk.config.server.webUIEnabled=false',
      '-Dsuwayomi.tachidesk.config.server.kcefEnabled=true',
      '-jar',
      jar,
    ];
    this.process = spawn(java.path, args, {
      cwd: this.runtimeDir,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.ownedProcess = true;
    this.process.stdout?.on('data', chunk => this.appendLog(chunk));
    this.process.stderr?.on('data', chunk => this.appendLog(chunk));
    this.process.once('exit', code => {
      this.appendLog(`Runtime exited with code ${code}.`);
      this.process = null;
      this.ownedProcess = false;
      if (this.phase !== 'stopping') this.phase = 'stopped';
    });
    this.process.once('error', error => {
      this.lastError = error.message;
      this.appendLog(error.message);
    });

    const startedAt = Date.now();
    while (Date.now() - startedAt < 120_000) {
      const server = await this.health();
      if (server) {
        this.phase = 'ready';
        return server;
      }
      if (!this.process || this.process.exitCode != null) {
        throw new Error(this.logs.slice(-4).join(' ') || 'The source runtime stopped during startup.');
      }
      await new Promise(resolve => setTimeout(resolve, 750));
    }
    throw new Error('The source runtime did not become ready within two minutes.');
  }

  stop() {
    if (!this.process || !this.ownedProcess) return;
    this.phase = 'stopping';
    try { this.process.kill(); } catch {}
    this.process = null;
    this.ownedProcess = false;
  }

  async resumeIfInstalled() {
    if (!this.jarPath()) return;
    try {
      await this.start();
    } catch (error) {
      this.lastError = error.message;
      this.phase = 'failed';
      this.appendLog(error.message);
    }
  }

  async ensureReady() {
    if (await this.health()) return;
    if (!this.jarPath()) {
      throw new Error('Prepare Source Extensions first.');
    }
    await this.start();
  }

  async ensureExtensionStore(indexUrl = DEFAULT_EXTENSION_STORE) {
    const stores = await this.graphql(`
      query SanctumExtensionStores {
        extensionStores { nodes { indexUrl name } }
      }
    `);
    if ((stores?.extensionStores?.nodes || []).some(store => store.indexUrl === indexUrl)) return;
    await this.graphql(`
      mutation SanctumAddExtensionStore($input: AddExtensionStoreInput!) {
        addExtensionStore(input: $input) { extensionStore { indexUrl name } }
      }
    `, { input: { indexUrl } }, { timeoutMs: 60_000 });
  }

  async refreshExtensions() {
    await this.ensureReady();
    const data = await this.graphql(`
      mutation SanctumRefreshExtensions {
        fetchExtensions(input: {}) {
          extensions {
            pkgName name lang versionName iconUrl contentWarning
            isInstalled isObsolete hasUpdate extensionLib storeIndexUrl
          }
        }
      }
    `, {}, { timeoutMs: 120_000 });
    return data?.fetchExtensions?.extensions || [];
  }

  async listExtensions({ refresh = false, language = 'en' } = {}) {
    await this.ensureReady();
    let extensions;
    if (refresh) extensions = await this.refreshExtensions();
    else {
      const data = await this.graphql(`
        query SanctumExtensions {
          extensions(first: 5000) {
            nodes {
              pkgName name lang versionName iconUrl contentWarning
              isInstalled isObsolete hasUpdate extensionLib storeIndexUrl
            }
          }
        }
      `);
      extensions = data?.extensions?.nodes || [];
    }
    return extensions
      .filter(extension => !language || extension.lang === language || extension.lang === 'all')
      .sort((a, b) => Number(b.isInstalled) - Number(a.isInstalled) || a.name.localeCompare(b.name));
  }

  async updateExtension(pkgName, action) {
    if (!['install', 'uninstall', 'update'].includes(action)) throw new Error('Unsupported extension action.');
    await this.ensureReady();
    const data = await this.graphql(`
      mutation SanctumUpdateExtension($input: UpdateExtensionInput!) {
        updateExtension(input: $input) {
          extension {
            pkgName name lang versionName iconUrl contentWarning
            isInstalled isObsolete hasUpdate extensionLib storeIndexUrl
          }
        }
      }
    `, { input: { id: pkgName, patch: { [action]: true } } }, { timeoutMs: 120_000 });
    this.sourceCache = null;
    this.sourceHealth.clear();
    return data?.updateExtension?.extension || null;
  }

  async listSources({ language = 'en' } = {}) {
    if (this.sourceCache?.expires > Date.now()) return this.sourceCache.sources.filter(source => !language || source.lang === language || source.lang === 'all');
    await this.ensureReady();
    const data = await this.graphql(`
      query SanctumSources {
        sources {
          nodes {
            id name displayName lang iconUrl contentWarning
            extension { pkgName }
          }
        }
      }
    `);
    this.sourceCache = { sources: data?.sources?.nodes || [], expires: Date.now() + 45000 };
    return this.sourceCache.sources
      .filter(source => !language || source.lang === language || source.lang === 'all')
      .sort((a, b) => (a.displayName || a.name).localeCompare(b.displayName || b.name));
  }

  absoluteAssetUrl(value) {
    if (!value) return null;
    try { return new URL(value, `${this.baseUrl}/`).toString(); } catch { return value; }
  }

  normalizeManga(manga, source) {
    return {
      sourceId: String(manga.id),
      source: 'suwayomi',
      upstreamSourceId: String(source.id),
      sourceLabel: source.displayName || source.name || 'Extension',
      title: manga.title || 'Untitled',
      author: manga.author || null,
      status: manga.status || null,
      year: null,
      originalLanguage: source.lang || null,
      originLabel: 'Extension',
      description: manga.description || '',
      tags: manga.genre || [],
      coverUrl: this.absoluteAssetUrl(manga.thumbnailUrl),
    };
  }

  async searchSource(source, query, page = 1, { timeoutMs = 6500, signal } = {}) {
    const data = await this.graphql(`
      mutation SanctumSearchSource($input: FetchSourceMangaInput!) {
        fetchSourceManga(input: $input) {
          hasNextPage
          mangas {
            id title thumbnailUrl inLibrary initialized sourceId
          }
        }
      }
    `, {
      input: {
        source: String(source.id),
        type: 'SEARCH',
        query,
        page,
        filters: [],
      },
    }, { timeoutMs, signal });
    return (data?.fetchSourceManga?.mangas || []).map((manga, sourceRank) => ({
      ...this.normalizeManga(manga, source),
      sourceRank,
      sourcePriority: /comix/i.test(source.displayName || source.name || '') ? 0 : 1,
    }));
  }

  async searchAll(query, {
    language = 'en',
    concurrency = 5,
    deadlineMs = 9000,
    signal,
    onResults,
  } = {}) {
    if (!this.jarPath() && !await this.health()) {
      return { results: [], warnings: [], inactive: true };
    }
    await this.ensureReady();
    if (signal?.aborted) throw new DOMException('Search cancelled.', 'AbortError');
    const sources = (await this.listSources({ language }))
      .sort((a, b) => {
        const aPrimary = this.sourceHealth.get(String(a.id))?.latency ?? 2000;
        const bPrimary = this.sourceHealth.get(String(b.id))?.latency ?? 2000;
        return aPrimary - bPrimary
          || (a.displayName || a.name).localeCompare(b.displayName || b.name);
      });
    if (!sources.length) return { results: [], warnings: [], inactive: false };
    const results = [];
    const warnings = [];
    const deadline = Date.now() + Math.max(1000, Number(deadlineMs) || 9000);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, sources.length) }, async () => {
      while (cursor < sources.length && Date.now() < deadline && !signal?.aborted) {
        const source = sources[cursor++];
        const health = this.sourceHealth.get(String(source.id));
        if (health?.retryAt > Date.now()) { warnings.push({ source: source.displayName || source.name, message: 'Temporarily cooling down after repeated failures.' }); continue; }
        const began = Date.now();
        try {
          const remaining = Math.max(1_000, deadline - Date.now());
          const batch = await this.searchSource(source, query, 1, { timeoutMs: Math.min(6500, remaining), signal });
          if (signal?.aborted) break;
          this.sourceHealth.set(String(source.id), { latency: Date.now() - began, failures: 0 });
          results.push(...batch); onResults?.(batch);
        } catch (error) {
          if (signal?.aborted) break;
          const failures = (health?.failures || 0) + 1;
          this.sourceHealth.set(String(source.id), { failures, latency: 10000, retryAt: failures >= 2 ? Date.now() + 60000 : 0 });
          warnings.push({
            source: source.displayName || source.name || String(source.id),
            message: String(error.message).split(/\r?\n/)[0].slice(0, 300),
          });
        }
      }
    });
    await Promise.all(workers);
    if (cursor < sources.length) {
      warnings.push({
        source: 'extension catalogue',
        message: `${sources.length - cursor} source${sources.length - cursor === 1 ? '' : 's'} skipped after the search deadline.`,
      });
    }
    return { results, warnings, inactive: false };
  }

  async getSeries(mangaId, knownManga = null, { signal } = {}) {
    await this.ensureReady();
    const data = await this.graphql(`
      mutation SanctumFetchSeries($id: Int!) {
        fetchMangaAndChapters(input: { id: $id, fetchManga: true, fetchChapters: true }) {
          manga {
            id title thumbnailUrl sourceId author artist description status genre
            source { id name displayName lang }
          }
          chapters {
            id name scanlator sourceOrder chapterNumber uploadDate realUrl
          }
        }
      }
    `, { id: Number(mangaId) }, { timeoutMs: 28000, signal });
    const payload = data?.fetchMangaAndChapters;
    if (!payload?.manga) throw new Error('The extension did not return this title.');
    const source = payload.manga.source || {
      id: knownManga?.upstreamSourceId,
      displayName: knownManga?.sourceLabel,
      lang: 'en',
    };
    const manga = {
      ...this.normalizeManga(payload.manga, source),
      ...knownManga,
      sourceId: String(payload.manga.id),
      source: 'suwayomi',
      upstreamSourceId: String(source.id),
      sourceLabel: source.displayName || source.name || knownManga?.sourceLabel || 'Extension',
      title: payload.manga.title || knownManga?.title || 'Untitled',
      author: payload.manga.author || payload.manga.artist || knownManga?.author || null,
      description: payload.manga.description || knownManga?.description || '',
      status: payload.manga.status || knownManga?.status || null,
      tags: payload.manga.genre || knownManga?.tags || [],
    };
    const rawChapters = (payload.chapters || []).map(chapter => ({
      id: String(chapter.id),
      number: Number.isFinite(Number(chapter.chapterNumber))
        ? String(chapter.chapterNumber).replace(/\.0+$/, '')
        : String(chapter.sourceOrder ?? chapter.id),
      title: chapter.name || null,
      language: source.lang || 'en',
      pages: 0,
      publishAt: safeIsoTimestamp(chapter.uploadDate),
      scanlator: chapter.scanlator || null,
      realUrl: chapter.realUrl || null,
    }));
    const releases = collapseChapterReleases(
      rawChapters,
      payload.manga.id,
      knownManga?.preferredScanlator,
    );
    Object.assign(manga, {
      preferredScanlator: releases.preferredScanlator,
      scanlatorOptions: releases.scanlatorOptions,
      rawReleaseCount: releases.rawReleaseCount,
      mainChapterCount: releases.mainChapterCount,
      extraChapterCount: releases.extraChapterCount,
    });
    return { manga, chapters: releases.chapters };
  }

  async getChapterPages(chapterId, sourceId = null, { signal } = {}) {
    await this.ensureReady();
    const data = await this.graphql(`
      mutation SanctumFetchChapterPages($input: FetchChapterPagesInput!) {
        fetchChapterPages(input: $input) { pages }
      }
    `, { input: { chapterId: Number(chapterId) } }, { timeoutMs: 25000, signal });
    const pages = data?.fetchChapterPages?.pages || [];
    if (!pages.length) throw new Error('The extension returned no readable pages for this chapter.');
    return pages.map(pageUrl => {
      const absolute = this.absoluteAssetUrl(pageUrl);
      if (!sourceId) return absolute;
      try {
        const url = new URL(absolute);
        if (!url.searchParams.has('sourceId')) url.searchParams.set('sourceId', String(sourceId));
        return url.toString();
      } catch {
        return absolute;
      }
    });
  }
}

module.exports = {
  SourceHub,
  DEFAULT_EXTENSION_STORE,
};

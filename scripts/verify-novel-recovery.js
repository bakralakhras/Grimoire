// Repair a failed source job without importing/deleting any library item.
// Stops after proving that the next missing chapter can be saved; the app resumes
// the remaining download on launch with the new checkpoint-aware implementation.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { NovelNetwork } = require('../src/main/novel-network');
const { downloadChikari } = require('../src/main/novel-chikari');
const { atomicWrite, validChapter } = require('../src/main/novel-checkpoints');
const profile = path.resolve(process.argv[2] || '');
const id = process.argv[3];
if (!id || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('Provide the profile directory and acquisition job ID.');
const jobFile = path.join(profile, 'novel-crawler', 'acquisitions', id, 'job.json');
const original = fs.readFileSync(jobFile, 'utf8');
const job = JSON.parse(original);
if (job.status !== 'failed' || !/HTTP 429/.test(job.error || '') || job.payload.provider !== 'chikari') throw new Error('Only the specified failed Chikari rate-limit job can be repaired by this script.');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const chapterDir = path.join(job.outputDir, 'chapters');
const before = Object.fromEntries(fs.readdirSync(chapterDir).filter(name => name.endsWith('.xhtml')).map(name => [name, hash(path.join(chapterDir, name))]));
if (!fs.existsSync(jobFile + '.before-source-recovery')) fs.writeFileSync(jobFile + '.before-source-recovery', original);
const healthFile = path.join(profile, 'novel-crawler/source-health.json');
const network = new NovelNetwork({ fetch, readState: () => { try { return JSON.parse(fs.readFileSync(healthFile)); } catch { return {}; } }, saveState: data => { fs.writeFileSync(healthFile + '.tmp', JSON.stringify(data)); fs.renameSync(healthFile + '.tmp', healthFile); } });
const controller = new AbortController();
const requested = [];
const xml = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
(async () => {
  try {
    await downloadChikari({ ...job.payload, outputDir: job.outputDir, signal: controller.signal, xml,
      fetchResource: async (address, options) => { requested.push(address); return network.fetch(address, options); },
      packageEpub: async () => { throw new Error('Verification should stop before packaging.'); },
      onIdentity: identity => { job.bookIdentity = identity; },
      onWait: detail => console.log('Source cooldown until ' + new Date(detail.retryAt).toISOString()),
      onProgress: (progress, message, detail) => {
        Object.assign(job, { progress, completed: detail.completed, total: detail.total, currentChapter: detail.chapterNumber });
        if (detail.completed > Object.keys(before).length) controller.abort();
      },
    });
  } catch (error) { if (error.name !== 'AbortError') throw error; }
  for (const [name, expected] of Object.entries(before)) if (hash(path.join(chapterDir, name)) !== expected) throw new Error('A previously saved chapter changed: ' + name);
  const newFiles = fs.readdirSync(chapterDir).filter(name => name.endsWith('.xhtml') && !before[name]);
  if (!newFiles.length || newFiles.some(name => !validChapter(fs.readFileSync(path.join(chapterDir, name), 'utf8')))) throw new Error('No valid new chapter was saved.');
  const readRequests = requested.filter(address => address.endsWith('/read'));
  if (readRequests.some(address => Number(address.match(/chapters\/([^/]+)/)[1]) <= Object.keys(before).length)) throw new Error('A saved chapter was downloaded again.');
  Object.assign(job, { status: 'queued', stage: 'queued', error: null, finishedAt: null, retryAt: null, message: 'Source recovered. Resuming from verified saved chapters on launch.', updatedAt: new Date().toISOString() });
  await atomicWrite(jobFile, JSON.stringify(job, null, 2));
  const report = { jobId: id, title: job.title, previousChaptersPreserved: Object.keys(before).length, newlySavedChapters: newFiles.length, completed: job.completed, total: job.total, readRequests, checkpointResumeVerified: true, status: job.status };
  await atomicWrite(path.join(__dirname, '../dist/novel-source-live-verification.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });

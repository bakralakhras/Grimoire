const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { getEventListeners } = require('node:events');
const { NovelNetwork, retryAfterMs, withSourceRetry, runResumableAcquisition, sleep } = require('../src/main/novel-network');
const { downloadChikari } = require('../src/main/novel-chikari');
const { downloadNovelBin } = require('../src/main/novel-novelbin');
const { searchSources, verifyIdentity } = require('../src/main/novel-sources');
const { validChapter } = require('../src/main/novel-checkpoints');
const xml = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const temporary = status => Object.assign(new Error('Source temporarily unavailable'), { status });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-novel-recovery-'));
let passed = 0;
async function test(name, run) { await run(); passed++; console.log('PASS ' + name); }
(async () => {
  await test('Retry-After handles seconds, HTTP dates, zero and invalid input', async () => {
    assert.equal(retryAfterMs('90', 0), 90_000);
    assert.equal(retryAfterMs('Thu, 01 Jan 1970 00:02:00 GMT', 30_000), 90_000);
    assert.equal(retryAfterMs(null, 0), 0); assert.equal(retryAfterMs('bad', 0), 0);
  });
  await test('Concurrent books serialize and share a persisted 429 cooldown', async () => {
    let now = 0, active = 0, peak = 0, saved, calls = 0;
    const times = [], waits = [];
    const network = new NovelNetwork({ now: () => now, wait: async ms => { waits.push(ms); now += ms; }, saveState: state => { saved = JSON.parse(JSON.stringify(state)); }, fetch: async () => {
      active++; peak = Math.max(peak, active); times.push(now); await Promise.resolve(); active--;
      return ++calls === 1 ? new Response('', { status: 429, headers: { 'retry-after': '120' } }) : new Response('{}');
    } });
    const results = await Promise.allSettled([network.fetch('https://chikari.moe/book1'), network.fetch('https://chikari.moe/book2'), network.fetch('https://chikari.moe/search')]);
    assert.equal(peak, 1); assert.equal(results[0].reason.status, 429);
    assert(times[1] >= 120_000); assert(times[2] - times[1] >= 3750); assert.equal(saved['https://chikari.moe'].cooldownUntil, 120_000);
    now = 1000;
    const restarted = new NovelNetwork({ now: () => now, wait: async ms => { now += ms; }, readState: () => saved, fetch: async () => new Response('{}') });
    await restarted.fetch('https://chikari.moe/book3'); assert(now >= 120_000);
  });
  await test('Search skips a cooling source and returns the healthy source without a timer poll', async () => {
    let requests = 0;
    const network = new NovelNetwork({ now: () => 0, readState: () => ({ 'https://chikari.moe': { cooldownUntil: 120_000 } }), fetch: async address => {
      requests++; assert(address.includes('novelping.com'));
      return new Response(JSON.stringify({ items: [{ novel_id: 'test', novel_name: 'Test' }] }));
    } });
    const result = await searchSources('Test', undefined, (address, options) => network.fetch(address, options));
    assert.equal(result.length, 1); assert.equal(requests, 1);
  });
  await test('Cancelling a queued request is immediate without releasing the next request early', async () => {
    let releaseFirst, calls = 0, now = 100_000;
    const network = new NovelNetwork({ wait: async ms => { now += ms; }, now: () => now, fetch: async () => { if (++calls === 1) await new Promise(resolve => { releaseFirst = resolve; }); return new Response('ok'); } });
    const first = network.fetch('https://example.com/a');
    await new Promise(setImmediate);
    const controller = new AbortController();
    const second = network.fetch('https://example.com/b', { signal: controller.signal });
    const third = network.fetch('https://example.com/c');
    controller.abort(); await assert.rejects(second, { name: 'AbortError' }); assert.equal(calls, 1);
    releaseFirst(); await Promise.all([first, third]); assert.equal(calls, 2);
  });
  await test('Retries preserve server delays and permanent errors fail immediately', async () => {
    let calls = 0; const delays = [];
    assert.equal(await withSourceRetry(async () => { if (++calls === 1) throw Object.assign(temporary(429), { retryAfterMs: 90_000 }); return 'ok'; }, { wait: async ms => delays.push(ms), random: () => 0 }), 'ok');
    assert.deepEqual(delays, [90_000]); calls = 0;
    await assert.rejects(withSourceRetry(async () => { calls++; throw temporary(404); }, { wait: async () => assert.fail('404 must not retry') }), error => error.status === 404);
    assert.equal(calls, 1);
    await assert.rejects(withSourceRetry(async () => { throw Object.assign(temporary(503), { retryAfterMs: 80_000 }); }, { attempts: 1 }), error => error.status === 503 && error.retryAfterMs === 80_000);
  });
  await test('Wait timers remove abort listeners on success and cancellation', async () => {
    const controller = new AbortController();
    for (let index = 0; index < 20; index++) await sleep(1, controller.signal);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    const waiting = sleep(60_000, controller.signal); controller.abort();
    await assert.rejects(waiting, { name: 'AbortError' }); assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  });
  await test('Temporary errors become recoverable waits across attempts and restarts', async () => {
    let now = 0, calls = 0; const waits = [], events = [];
    const result = await runResumableAcquisition({ retryAt: 2000, now: () => now, wait: async ms => { waits.push(ms); now += ms; }, onWait: detail => events.push(detail), run: async () => { if (++calls < 4) throw temporary(429); return 'done'; } });
    assert.equal(result, 'done'); assert.deepEqual(waits, [2000, 60_000, 120_000, 240_000]); assert.equal(events.length, 4);
    const controller = new AbortController();
    await assert.rejects(runResumableAcquisition({ signal: controller.signal, run: async () => { throw temporary(503); }, onWait: () => controller.abort() }), { name: 'AbortError' });
  });
  await test('Interrupted Chikari downloads reuse catalogues and chapters; corruption refetches only the damaged chapter', async () => {
    const outputDir = path.join(root, 'resume'); const fetched = []; let offline = false;
    let controller = new AbortController();
    const options = { url: 'https://chikari.moe/novels/test', mode: 'all', outputDir, xml, packageEpub: async args => args,
      fetchResource: async address => { fetched.push(address); if (offline) throw temporary(503); if (address.endsWith('/read')) return { title: 'Chapter ' + address.match(/chapters\/([^/]+)/)[1], body: 'A complete paragraph.\n\nAnother paragraph.' }; if (address.includes('/chapters?')) return { items: [{ number: 1 }, { number: 2 }, { number: 2.5 }], total: 3 }; return { title: 'Test', authors: [{ name: 'Author' }] }; },
    };
    await assert.rejects(downloadChikari({ ...options, signal: controller.signal, onProgress: (_, __, detail) => { if (detail.completed === 2) controller.abort(); } }), { name: 'AbortError' });
    const prior = fetched.length;
    const result = await downloadChikari(options);
    assert.equal(result.chapters.length, 3); assert.deepEqual(fetched.slice(prior).map(address => address.match(/chapters\/([^/]+)/)?.[1]), ['2.5']);
    offline = true; await downloadChikari(options); assert.equal(fetched.length, prior + 1, 'A complete checkpoint set must package offline');
    offline = false;
    fs.writeFileSync(result.chapters[1].checkpoint, '<html>truncated');
    await downloadChikari(options); assert(fetched.at(-1).includes('/chapters/2/read')); assert.equal(fetched.length, prior + 2);
    assert(validChapter(fs.readFileSync(result.chapters[1].checkpoint, 'utf8')));
  });
  await test('Legacy checkpoints are adopted only when their embedded chapter number matches', async () => {
    const outputDir = path.join(root, 'legacy'); fs.mkdirSync(path.join(outputDir, 'chapters'), { recursive: true });
    fs.writeFileSync(path.join(outputDir, 'chapters/chapter-0.xhtml'), '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter 1 - One</title></head><body><p>Previously saved.</p></body></html>');
    fs.writeFileSync(path.join(outputDir, 'chapters/chapter-1.xhtml'), '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter 99</title></head><body><p>Wrong chapter.</p></body></html>');
    const read = [];
    await downloadChikari({ url: 'https://chikari.moe/novels/test', mode: 'all', outputDir, xml, packageEpub: async args => args, fetchResource: async address => {
      if (address.endsWith('/read')) { read.push(address); return { title: 'Chapter 2', body: 'Correct chapter.' }; }
      return address.includes('/chapters?') ? { items: [{ number: 1 }, { number: 2 }], total: 2 } : { title: 'Test' };
    } });
    assert.equal(read.length, 1); assert(read[0].includes('/chapters/2/read'));
  });
  await test('Source search returns healthy providers when another is offline', async () => {
    const results = await searchSources('Test', undefined, async address => { if (address.includes('chikari')) throw temporary(429); return { items: [{ novel_id: 'test', novel_name: 'Test', novel_author: 'Author' }] }; });
    assert.equal(results.length, 1); assert.equal(results[0].sources[0].provider, 'quicknovel-novelbin');
    assert.throws(() => verifyIdentity({ title: 'Test: Fan Fiction', author: 'Author' }, { title: 'Test', author: 'Author' }), error => error.identityMismatch);
    assert.throws(() => verifyIdentity({ title: 'Test', author: 'Other' }, { title: 'Test', author: 'Author' }), error => error.identityMismatch);
    verifyIdentity({ title: 'Test', author: 'Gu Zhen Ren' }, { title: 'Test', author: 'Gu zhen ren' });
  });
  await test('Second provider handles nested catalogues and never silently skips locked chapters', async () => {
    const options = { url: 'https://novelping.com/novel/test', mode: 'all', outputDir: path.join(root, 'alternate'), xml, clean: () => '<p>Complete chapter.</p>', packageEpub: async args => args,
      expectedIdentity: { title: 'Test', author: 'Author' }, fetchResource: async address => address.includes('?sort=') ? { items: [[{ chapter_id: 'chapter-1', chapter_name: 'Chapter 1' }, { chapter_id: 'chapter-2', chapter_name: 'Chapter 2', premium_content: true }]], pagination: { total: 2 } } : address.includes('/chapters/') ? { item: { chapterInfo: { chapter_name: 'Chapter 1', chapter_content: '<p>Complete chapter.</p>' } } } : { item: { novelInfo: { novel_name: 'Test', novel_author: 'Author' } } },
    };
    await assert.rejects(downloadNovelBin(options), /locked/);
    assert(fs.existsSync(path.join(options.outputDir, 'chapters/chapter-0.xhtml')));
  });
  await test('Production fallback verifies author, keeps source files separate, and resumes the chosen source offline', async () => {
    const vm = require('vm');
    const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
    const crypto = require('crypto');
    const { createRequire } = require('module');
    const job = { payload: { url: 'https://chikari.moe/novels/test', title: 'Test', mode: 'all' }, outputDir: path.join(root, 'fallback'), controller: new AbortController() };
    let calls = 0, offline = false;
    const context = { require: createRequire(path.join(__dirname, '../main.js')), URL, path, crypto,
      updateNovelJob: (job, patch) => Object.assign(job, patch), isTemporarySourceError: require('../src/main/novel-network').isTemporarySourceError,
      epubXml: xml, cleanChapterHtml: () => '<p>Complete alternate chapter.</p>',
      packageNovelEpub: async args => ({ chapters: args.chapters, outputDir: args.outputDir }),
      fetchNovelResource: async address => {
        calls++; if (offline) throw new Error('Must not access the source when checkpoints are complete.');
        if (address.includes('/api/novels/search')) return [{ title: 'Test', slug: 'test' }];
        if (address.includes('/api-web/novels?')) return { items: [{ novel_name: 'Test', novel_id: 'test', novel_author: 'Author' }] };
        if (address.includes('chikari')) {
          if (address.endsWith('/read')) throw temporary(404);
          return address.includes('/chapters?') ? { items: [{ number: 1 }], total: 1 } : { title: 'Test', authors: [{ name: 'Author' }] };
        }
        return address.includes('/chapters?') ? { items: [{ chapter_id: 'chapter-1', chapter_name: 'Chapter 1' }], pagination: { total: 1 } } : address.includes('/chapters/') ? { item: { chapterInfo: { chapter_name: 'Chapter 1', chapter_content: '<p>Complete chapter.</p>' } } } : { item: { novelInfo: { novel_name: 'Test', novel_author: 'Author' } } };
      },
    };
    context.searchQuickNovelProviders = (query, signal) => searchSources(query, signal, context.fetchNovelResource);
    vm.createContext(context);
    vm.runInContext(main.slice(main.indexOf('function isNativeNovelSource('), main.indexOf('async function executeNovelAcquisition(')), context);
    const artifact = await context.buildNativeNovelJob(job, () => {});
    assert.equal(job.activeSource.provider, 'quicknovel-novelbin');
    assert(artifact.outputDir.startsWith(job.outputDir + path.sep + 'alternate-'));
    assert.equal(artifact.chapters.length, 1); const prior = calls;
    offline = true; await context.buildNativeNovelJob(job, () => {}); assert.equal(calls, prior);
  });
  console.log(`${passed} novel resilience checks passed.`);
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => fs.rmSync(root, { recursive: true, force: true }));

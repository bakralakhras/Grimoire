const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');
const mainRequire = createRequire(path.join(__dirname, '..', 'main.js'));

const source = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
function load(name, next, context) {
  const start = source.indexOf(`async function ${name}(`);
  const end = source.indexOf(`\n${next}`, start);
  assert(start >= 0 && end > start);
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);
  return context[name];
}

(async () => {
  const urls = new Set();
  const context = { require: mainRequire, URLSearchParams, encodeURIComponent, novelSearchUrls: urls,
    fetchNovelResource: async () => [
      { medium: 'novel', title: 'Test Book', slug: 'test-book', chapter_count: 3 },
      { medium: 'comic', title: 'Comic', slug: 'comic' },
    ],
  };
  const search = load('searchQuickNovelProviders', 'function mergeAndRankNovelResults', context);
  const results = await search('test');
  assert.equal(results.length, 1);
  assert.equal(results[0].sources[0].provider, 'chikari');
  assert(urls.has(results[0].sources[0].url));
  context.fetchNovelResource = async () => { throw Error('offline'); };
  await assert.rejects(search('test'), /offline/);

  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-chapter-test-'));
  const requests = [];
  const buildContext = { require: mainRequire, URL, URLSearchParams, encodeURIComponent, fs, path,
    ensureDir: dir => fs.mkdirSync(dir, { recursive: true }),
    epubXml: text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;'),
    withNovelRetry: task => task(),
    packageNovelEpub: async args => args,
    fetchNovelResource: async url => {
      requests.push(url);
      if (url.endsWith('/read')) return { title: 'Final Chapter', body: 'First paragraph.\n\nSecond paragraph.' };
      if (url.includes('/chapters?')) return { items: [{ number: 10.5 }], total: 1000 };
      return { title: 'Test Book' };
    },
  };
  const build = load('buildChikariEpub', 'async function executeNovelAcquisition', buildContext);
  const args = { url: 'https://chikari.moe/novels/test-book', mode: 'last', count: 1, outputDir };
  const artifact = await build(args);
  assert.equal(artifact.chapters.length, 1);
  assert.equal(artifact.chapters[0].number, 10.5);
  assert.equal(requests.length, 3, 'A one-chapter request must not fetch the full catalogue');
  assert(requests[1].includes('order=desc'));
  assert(fs.readFileSync(artifact.chapters[0].checkpoint, 'utf8').includes('<p>Second paragraph.</p>'));
  buildContext.fetchNovelResource = async url => url.endsWith('/read')
    ? { locked: true, body: '' }
    : url.includes('/chapters?') ? { items: [{ number: 1 }], total: 1 } : { title: 'Test Book' };
  await assert.rejects(build({ ...args, outputDir: fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-locked-test-')) }), /locked or unavailable/);
  const { ManhwaSearch } = require('../src/main/manhwa-search');
  let online = false;
  const searchEngine = new ManhwaSearch(() => [
    { id: 'weebcentral', run: async () => { if (!online) throw Error('offline'); return { results: [{ source: 'weebcentral', sourceId: '1', title: 'Test' }] }; } },
    { id: 'mangadex', run: async () => { throw Error('offline'); } },
  ]);
  await assert.rejects(searchEngine.search('test'), /temporarily unavailable/);
  online = true;
  const partial = await searchEngine.search('test');
  assert.equal(partial.results.length, 1);
  assert.equal(partial.warnings.length, 1);
  const chapterContext = {
    weebCentralFetch: async () => '<a href="/chapters/relative-id" class="chapter"><span class="grow"><span>Chapter 1</span></span><time datetime="2026-10-18"></time></a>'
      + '<a href="https://weebcentral.com/chapters/absolute-id"><span class="grow"><span>Chapter 2</span></span></a>',
    decodeNovelHtml: text => text,
    compareManhwaChapters: (a, b) => Number(a.number) - Number(b.number),
  };
  const chapterList = load('weebCentralGetChapterList', 'async function weebCentralGetChapterPages', chapterContext);
  const chapters = await chapterList('/series/test/Test');
  assert.equal(chapters.length, 2);
  assert.equal(chapters[0].id, 'relative-id');
  assert.equal(chapters[1].number, '2');
  chapterContext.weebCentralFetch = async () => '<html>Source unavailable</html>';
  await assert.rejects(chapterList('/series/test/Test'), /no readable chapters/);
  console.log('Search errors, chapter selection, partial results, and relative/absolute chapter links passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });

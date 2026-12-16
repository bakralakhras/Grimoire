const path = require('path');
const { cachedResource, savedChapter, saveChapter } = require('./novel-checkpoints');
const { withSourceRetry } = require('./novel-network');
const { verifyIdentity } = require('./novel-sources');
async function downloadChikari({ url, title, mode = 'all', count = 10, outputDir, signal, onProgress, onWait, onIdentity, expectedIdentity, fetchResource, packageEpub, xml }) {
  const slug = new URL(url).pathname.split('/').filter(Boolean)[1];
  if (!slug) throw new Error('Invalid Chikari book address.');
  const api = 'https://chikari.moe/api/novels/' + encodeURIComponent(decodeURIComponent(slug));
  count = Math.max(1, Math.floor(Number(count) || 10));
  const get = (endpoint, label) => withSourceRetry(
    () => fetchResource(api + endpoint, { signal, onWait, responseType: 'json', timeoutMs: 30_000 }),
    { signal, attempts: 3, label, onWait },
  );
  const meta = await cachedResource(outputDir, api, () => get('', 'Book details'), data => !!data?.title);
  const author = meta.authors?.map(a => a.name).filter(Boolean).join(', ') || meta.author || '';
  const identity = { title: meta.title, author };
  verifyIdentity(identity, expectedIdentity); onIdentity?.(identity);
  const catalogueKey = api + '#catalogue:' + mode + ':' + (mode === 'all' ? 'all' : count);
  const selected = await cachedResource(outputDir, catalogueKey, async () => {
    const all = [];
    const limit = mode === 'all' ? 100 : Math.min(100, count);
    let expected = 0;
    for (let offset = 0; ; offset += limit) {
      const endpoint = '/chapters?' + new URLSearchParams({ limit: String(limit), offset: String(offset), order: mode === 'last' ? 'desc' : 'asc' });
      const page = await cachedResource(outputDir, api + endpoint, () => get(endpoint, 'Chapter index'), data =>
        Array.isArray(data?.items) && Number.isInteger(data.total) && data.total >= 0 &&
        data.items.every(ch => Number.isFinite(ch.number) && ch.number >= 0) &&
        data.items.length === Math.min(limit, Math.max(0, data.total - offset)));
      if (!offset) expected = mode === 'all' ? page.total : Math.min(count, page.total);
      all.push(...page.items);
      if (all.length >= expected) break;
    }
    const chapters = all.slice(0, expected).sort((a, b) => a.number - b.number);
    if (new Set(chapters.map(ch => ch.number)).size !== expected) {
      throw new Error('The chapter index contains duplicate or missing chapters.');
    }
    return chapters;
  }, data => Array.isArray(data) && data.length > 0 && data.every(ch => Number.isFinite(ch.number)));
  const chapters = [];
  for (let index = 0; index < selected.length; index++) {
    if (signal?.aborted) throw new DOMException('Acquisition cancelled.', 'AbortError');
    const chapter = selected[index];
    const checkpoint = path.join(outputDir, 'chapters', 'chapter-' + index + '.xhtml');
    const identity = api + '#' + chapter.number;
    if (!await savedChapter(checkpoint, identity, { allowLegacy: true })) {
      const body = await get('/chapters/' + encodeURIComponent(chapter.number) + '/read', 'Chapter ' + chapter.number);
      if (body.locked || body.club_block || !String(body.body || '').trim()) {
        const error = new Error('Chapter ' + chapter.number + ' is locked or unavailable from this source.');
        error.permanent = true; throw error;
      }
      const chapterTitle = body.title || 'Chapter ' + chapter.number;
      const content = String(body.body).split(/\r?\n\s*\r?\n/).filter(p => p.trim())
        .map(p => '<p>' + xml(p).replace(/\r?\n/g, '<br/>') + '</p>').join('');
      await saveChapter(checkpoint, '<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>' + xml(chapterTitle) + '</title></head><body><h1>' + xml(chapterTitle) + '</h1>' + content + '</body></html>', identity);
    }
    chapters.push({ number: chapter.number, checkpoint });
    onProgress?.(15 + Math.round(chapters.length / selected.length * 68), 'Saved ' + chapters.length + ' of ' + selected.length + ' chapters', { completed: chapters.length, total: selected.length, chapterNumber: chapter.number });
  }
  return packageEpub({ actualTitle: meta.title || title, author, coverUrl: meta.cover_url, chapters, outputDir, signal, onProgress });
}
module.exports = { downloadChikari };

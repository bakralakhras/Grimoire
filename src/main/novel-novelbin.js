const path = require('path');
const { cachedResource, savedChapter, saveChapter } = require('./novel-checkpoints');
const { withSourceRetry } = require('./novel-network');
const { verifyIdentity } = require('./novel-sources');
async function downloadNovelBin({ url, mode, count, outputDir, signal, onProgress, onWait, onIdentity, expectedIdentity, fetchResource, packageEpub, xml, clean }) {
  const slug = new URL(url).pathname.split('/').filter(Boolean)[1];
  const api = 'https://novelping.com/api-web/novels/' + encodeURIComponent(decodeURIComponent(slug));
  const get = (address, label) => withSourceRetry(() => fetchResource(address, { signal, onWait, responseType: 'json', timeoutMs: 30_000 }), { signal, attempts: 3, label, onWait });
  const meta = await cachedResource(outputDir, api, () => get(api, 'Book details'), data => !!data?.item?.novelInfo?.novel_name);
  const info = meta.item.novelInfo;
  const identity = { title: info.novel_name, author: info.novel_author || '' };
  verifyIdentity(identity, expectedIdentity); onIdentity?.(identity);
  const selected = await cachedResource(outputDir, api + '#catalogue:' + mode + ':' + (mode === 'all' ? 'all' : count), async () => {
    const all = [];
    let expected;
    for (let page = 1; ; page++) {
      const address = api + '/chapters?sort=asc&page=' + page;
      const data = await cachedResource(outputDir, address, () => get(address, 'Chapter index'), value => Array.isArray(value?.items) && Number.isInteger(value?.pagination?.total));
      expected ??= data.pagination.total;
      const items = data.items.flat();
      if (!items.length && all.length < expected) { const error = new Error('Incomplete chapter index.'); error.status = 502; throw error; }
      all.push(...items);
      if (all.length >= expected) break;
    }
    if (!expected || all.length !== expected || new Set(all.map(ch => ch.chapter_id)).size !== expected) throw new Error('Invalid chapter index.');
    const numbered = all.map((ch, index) => ({ ...ch, number: Number(ch.chapter_name?.match(/chapter\s+(\d+(?:\.\d+)?)/i)?.[1]) || index + 1 }));
    return mode === 'first' ? numbered.slice(0, count) : mode === 'last' ? numbered.slice(-count) : numbered;
  }, items => Array.isArray(items) && items.length > 0 && items.every(ch => !!ch.chapter_id));
  const chapters = [];
  for (let index = 0; index < selected.length; index++) {
    if (signal?.aborted) throw new DOMException('Acquisition cancelled.', 'AbortError');
    const ch = selected[index];
    const checkpoint = path.join(outputDir, 'chapters', 'chapter-' + index + '.xhtml');
    const chapterIdentity = api + '#' + ch.chapter_id;
    if (!await savedChapter(checkpoint, chapterIdentity)) {
      if (ch.premium_content || ch.platinum_content || ch.coin_price > 0) { const error = new Error(ch.chapter_name + ' is locked at this source.'); error.permanent = true; throw error; }
      const data = await get(api + '/chapters/' + encodeURIComponent(ch.chapter_id), ch.chapter_name);
      const body = data.item?.chapterInfo;
      if (!body?.chapter_content || body.premium_content || body.platinum_content) { const error = new Error(ch.chapter_name + ' is unavailable from this source.'); error.permanent = true; throw error; }
      const chapterTitle = body.chapter_name || ch.chapter_name;
      const content = clean('<div class="chapter-text">' + body.chapter_content + '</div></main>');
      await saveChapter(checkpoint, '<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>' + xml(chapterTitle) + '</title></head><body><h1>' + xml(chapterTitle) + '</h1>' + content + '</body></html>', chapterIdentity);
    }
    chapters.push({ number: ch.number, checkpoint });
    onProgress?.(15 + Math.round(chapters.length / selected.length * 68), `Saved ${chapters.length} of ${selected.length} chapters`, { completed: chapters.length, total: selected.length, chapterNumber: ch.number });
  }
  return packageEpub({ actualTitle: identity.title, author: identity.author, coverUrl: 'https://images.novelarrow.com/novel_164_245/' + encodeURIComponent(slug) + '.jpg', chapters, outputDir, signal, onProgress });
}
module.exports = { downloadNovelBin };

const path = require('path');
const { cachedResource, savedChapter, saveChapter } = require('./novel-checkpoints');
const { withSourceRetry } = require('./novel-network');
const { verifyIdentity } = require('./novel-sources');
async function downloadLightNovelWorld({ url, title, mode, count, outputDir, signal, onProgress, onWait, onIdentity, expectedIdentity, fetchResource, packageEpub, xml, extract, clean }) {
  const cleanUrl = url.replace(/\/+$/, '');
  const get = (address, label) => withSourceRetry(() => fetchResource(address, { signal, onWait, timeoutMs: 30_000 }), { signal, attempts: 3, label, onWait });
  const html = await cachedResource(outputDir, cleanUrl, () => get(cleanUrl, 'Book details'), value => typeof value === 'string' && /novel-title/.test(value));
  const actualTitle = extract(html, /<h1[^>]*class=["'][^"']*novel-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i, title) || title;
  const author = extract(html, /<p[^>]*class=["'][^"']*novel-author[^"']*["'][^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i, '');
  const identity = { title: actualTitle, author };
  verifyIdentity(identity, expectedIdentity); onIdentity?.(identity);
  const cover = html.match(/<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i)?.[1];
  const catalogueKey = cleanUrl + '#catalogue:' + mode + ':' + (mode === 'all' ? 'all' : count);
  const selected = await cachedResource(outputDir, catalogueKey, async () => {
    const firstUrl = cleanUrl + '/chapters/?page=1';
    const first = await cachedResource(outputDir, firstUrl, () => get(firstUrl, 'Chapter index'), text => /chapter-number/.test(text));
    const pages = [...first.matchAll(/<option[^>]*>(\d+)<\/option>/gi)].map(match => Number(match[1]));
    const lastPage = Math.max(1, ...pages);
    const lastUrl = cleanUrl + '/chapters/?page=' + lastPage;
    const last = lastPage === 1 ? first : await cachedResource(outputDir, lastUrl, () => get(lastUrl, 'Final chapter index'), text => /chapter-number/.test(text));
    const total = Math.max(0, ...[...last.matchAll(/class=["'][^"']*chapter-number[^"']*["'][^>]*>\s*(\d+)/gi)].map(match => Number(match[1])));
    if (!total || total > 100_000) throw new Error('The source did not reveal a valid chapter count.');
    let numbers = Array.from({ length: total }, (_, index) => index + 1);
    if (mode === 'first') numbers = numbers.slice(0, count);
    if (mode === 'last') numbers = numbers.slice(Math.max(0, total - count));
    return numbers;
  }, numbers => Array.isArray(numbers) && numbers.length > 0 && numbers.every(Number.isFinite));
  const chapters = [];
  for (let index = 0; index < selected.length; index++) {
    if (signal?.aborted) throw new DOMException('Acquisition cancelled.', 'AbortError');
    const number = selected[index];
    const checkpoint = path.join(outputDir, 'chapters', `${String(index + 1).padStart(5, '0')}-${number}.xhtml`);
    const identity = cleanUrl + '#' + number;
    if (!await savedChapter(checkpoint, identity, { allowLegacy: true })) {
      const text = await get(`${cleanUrl}/chapter/${number}`, `Chapter ${number}`);
      await saveChapter(checkpoint, `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter ${number}</title></head><body><h1>Chapter ${number}</h1>${clean(text)}</body></html>`, identity);
    }
    chapters.push({ number, checkpoint });
    onProgress?.(15 + Math.round(chapters.length / selected.length * 68), `Saved ${chapters.length} of ${selected.length} chapters`, { completed: chapters.length, total: selected.length, chapterNumber: number });
  }
  return packageEpub({ actualTitle, author, coverUrl: cover ? new URL(cover, cleanUrl).href : null, chapters, outputDir, signal, onProgress });
}
module.exports = { downloadLightNovelWorld };

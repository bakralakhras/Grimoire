'use strict';

function normalizeTitle(value) {
  return String(value || '').normalize('NFKD').replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('en').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function titleRank(result, query) {
  const wanted = normalizeTitle(query);
  if (!wanted) return 4;
  const titles = [result.title, ...(result.alternativeTitles || [])].map(normalizeTitle).filter(Boolean);
  if (titles.includes(wanted)) return 0;
  if (titles.some(title => title.startsWith(wanted))) return 1;
  if (titles.some(title => title.includes(wanted))) return 2;
  const words = wanted.split(' ');
  if (titles.some(title => words.every(word => title.split(' ').includes(word)))) return 3;
  return 4;
}

function rankResults(results, query) {
  const seen = new Set();
  return results.filter(result => {
    const key = `${result.source}:${result.sourceId}`;
    if (!result.title || !result.sourceId || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => titleRank(a, query) - titleRank(b, query)
    || Number(a.sourcePriority ?? 1) - Number(b.sourcePriority ?? 1)
    || Number(b.mainChapterCount || 0) - Number(a.mainChapterCount || 0)
    || String(a.title).localeCompare(String(b.title))).slice(0, 160);
}

function sameSeries(a, b) {
  const titles = item => [item.title, ...(item.alternativeTitles || [])].map(normalizeTitle).filter(Boolean);
  if (!titles(a).some(title => titles(b).includes(title))) return false;
  if (a.year && b.year && String(a.year) !== String(b.year)) return false;
  const authors = value => String(value || '').split(/[,;&/|]|\band\b/i)
    .map(name => normalizeTitle(name.replace(/\([^)]*\)/g, ''))).filter(name => name && !['unknown', 'n a'].includes(name));
  const left = authors(a.author), right = authors(b.author);
  if (left.length && right.length && !left.some(name => right.includes(name))) return false;
  return true;
}

function abortError() { return new DOMException('Search cancelled.', 'AbortError'); }

// Bounds the entire operation, including response bodies and extension startup.
async function withDeadline(run, timeoutMs, signal) {
  if (signal?.aborted) throw abortError();
  const controller = new AbortController();
  let timer, rejectAbort;
  const cancelled = new Promise((_, reject) => { rejectAbort = reject; });
  const abort = () => { controller.abort(); rejectAbort(abortError()); };
  signal?.addEventListener('abort', abort, { once: true });
  timer = setTimeout(() => {
    controller.abort();
    rejectAbort(new Error(`Source did not answer within ${Math.ceil(timeoutMs / 1000)} seconds.`));
  }, timeoutMs);
  try { return await Promise.race([Promise.resolve().then(() => run(controller.signal)), cancelled]); }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}

class ManhwaSearch {
  constructor(providers) { this.providers = providers; this.cache = new Map(); }

  async search(query, { mode = 'manhwa', signal, onUpdate } = {}) {
    query = String(query || '').trim().slice(0, 100);
    if (query.length < 2) throw new Error('Enter at least two characters.');
    if (signal?.aborted) throw abortError();
    const key = `${mode}:${normalizeTitle(query)}`;
    const cached = this.cache.get(key);
    if (cached && cached.expires > Date.now()) {
      this.cache.delete(key); this.cache.set(key, cached);
      const result = structuredClone(cached.value);
      onUpdate?.({ ...result, done: true, cached: true });
      return { ...result, cached: true };
    }
    const combined = [], warnings = [];
    let answered = 0, completed = 0;
    const providers = this.providers(mode);
    const snapshot = () => ({ results: rankResults(combined, query), warnings: [...warnings] });
    await Promise.all(providers.map(async provider => {
      try {
        const value = await withDeadline(async providerSignal => provider.run(query, {
          signal: providerSignal,
          onResults: batch => {
            if (providerSignal.aborted || signal?.aborted) return;
            combined.push(...batch);
            onUpdate?.({ ...snapshot(), done: false, completed, total: providers.length });
          },
        }), provider.timeoutMs || 8000, signal);
        if (signal?.aborted) return;
        if (!value.inactive) answered++;
        combined.push(...(value.results || []));
        warnings.push(...(value.warnings || []));
      } catch (error) {
        if (!signal?.aborted) warnings.push({ source: provider.id, message: String(error.message).split(/\r?\n/)[0].slice(0, 300) });
      } finally {
        completed++;
        if (!signal?.aborted) onUpdate?.({ ...snapshot(), done: completed === providers.length, completed, total: providers.length });
      }
    }));
    if (signal?.aborted) throw abortError();
    const value = snapshot();
    if (!value.results.length && !answered) throw new Error('The sources are temporarily unavailable. Please try again.');
    // Empty and failed responses must not mask a source recovering.
    if (value.results.length) {
      this.cache.set(key, { value: structuredClone(value), expires: Date.now() + (warnings.length ? 30000 : 300000) });
      while (this.cache.size > 80) this.cache.delete(this.cache.keys().next().value);
    }
    return value;
  }
}

function selectChapterRange(chapters, { chapterIds, startChapter, endChapter } = {}) {
  const hasStart = startChapter !== undefined && startChapter !== '';
  const hasEnd = endChapter !== undefined && endChapter !== '';
  const start = hasStart ? Number(startChapter) : 0;
  const end = hasEnd ? Number(endChapter) : Infinity;
  if ((hasStart && (!Number.isFinite(start) || start < 0))
    || (hasEnd && (!Number.isFinite(end) || end < start))) throw new Error('Choose a valid chapter range.');
  if (chapterIds !== undefined && !Array.isArray(chapterIds)) throw new Error('Choose chapters to download.');
  const wanted = chapterIds ? new Set(chapterIds) : null;
  return chapters.filter(chapter => !chapter.downloaded && (!wanted || wanted.has(chapter.id))
    && (!hasStart && !hasEnd || (String(chapter.number).trim() !== '' && Number.isFinite(Number(chapter.number))
      && Number(chapter.number) >= start && Number(chapter.number) <= end)))
    .sort((a, b) => Number(a.number) - Number(b.number)).map(chapter => chapter.id);
}

module.exports = { ManhwaSearch, normalizeTitle, titleRank, rankResults, sameSeries, withDeadline, selectChapterRange };

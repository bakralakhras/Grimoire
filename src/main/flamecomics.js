'use strict';
const { normalizeTitle } = require('./manhwa-search');
const BASE = 'https://flamecomics.xyz';
const CDN = 'https://cdn.flamecomics.xyz/uploads/images/series';
function readData(html) {
  const text = html.match(/<script\b[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
  if (!text) throw new Error('Flame Comics returned no readable catalog data.');
  const data = JSON.parse(text)?.props?.pageProps;
  if (!data || typeof data !== 'object') throw new Error('Flame Comics returned invalid catalog data.');
  return data;
}
function normalizeSeries(item) {
  if (!Number.isSafeInteger(Number(item.series_id)) || Number(item.series_id) < 1 || !item.title) throw new Error('Invalid Flame Comics title.');
  return {
    source: 'flamecomics', sourceId: String(item.series_id), sourceLabel: 'Flame Comics', title: String(item.title),
    alternativeTitles: Array.isArray(item.altTitles) ? item.altTitles.map(String) : [],
    author: Array.isArray(item.author) ? item.author.join(', ') : item.author || null,
    status: item.status || null, tags: item.tags || [], description: String(item.description || '').replace(/<[^>]*>/g, ''),
    originLabel: item.type || 'Flame Comics',
    coverUrl: item.cover ? `${CDN}/${item.series_id}/${encodeURIComponent(item.cover)}` : null,
  };
}
function seriesId(id) { if (!/^\d{1,10}$/.test(String(id))) throw new Error('Invalid Flame Comics identifier.'); return id; }
function chapterPath(id) { if (!/^\/series\/\d{1,10}\/[\w-]{1,120}$/.test(String(id))) throw new Error('Invalid Flame Comics chapter.'); return id; }
function normalizeChapters(items, id) {
  return (items || []).filter(item => item.token && Number.isFinite(Number(item.chapter)) && !item.isLocked).map(item => {
    const path = chapterPath(`/series/${seriesId(id)}/${item.token}`);
    const date = Number(item.release_date) * 1000;
    return { id: path, number: String(Number(item.chapter)), title: item.title || null, language: 'en', isExtra: Number(item.chapter) % 1 !== 0, publishAt: Number.isFinite(date) && date > 0 && date < 8640000000000000 ? new Date(date).toISOString() : null };
  }).sort((a, b) => Number(a.number) - Number(b.number));
}
function chapterPages(item) {
  if (!item?.images || typeof item.images !== 'object') throw new Error('Flame Comics returned no pages.');
  const id = seriesId(item.series_id);
  chapterPath(`/series/${id}/${item.token}`);
  const pages = Object.values(item.images).map(image => {
    if (!image?.name || /[\\/]/.test(image.name)) throw new Error('Invalid page filename.');
    return `${CDN}/${id}/${encodeURIComponent(item.token)}/${encodeURIComponent(image.name)}`;
  });
  if (!pages.length) throw new Error('Flame Comics returned no pages.');
  return pages;
}
function createFlameComics(fetchResource) {
  let catalog, expires = 0, loading;
  async function browse(signal) {
    if (catalog && expires > Date.now()) return catalog;
    if (loading) return loading;
    loading = (async () => {
      // This shared catalog request serves the next query too if the user types
      // again. Its own short deadline bounds it independently of any one search.
      const data = readData(await fetchResource(`${BASE}/browse`, { timeoutMs: 7500 }));
      if (!Array.isArray(data.series)) throw new Error('Flame Comics returned an invalid catalog.');
      catalog = data.series.filter(item => item.series_id && !/novel/i.test(item.type || '')).map(normalizeSeries);
      expires = Date.now() + 15 * 60000;
      return catalog;
    })();
    try { return await loading; } finally { loading = null; }
  }
  return {
    async search(query, signal) {
      const wanted = normalizeTitle(query);
      return (await browse(signal)).filter(item => [item.title, ...item.alternativeTitles].some(title => {
        const value = normalizeTitle(title);
        return value.includes(wanted) || wanted.split(' ').every(word => value.includes(word));
      })).slice(0, 40);
    },
    async detail(id, signal) {
      const data = readData(await fetchResource(`${BASE}/series/${seriesId(id)}`, { signal, timeoutMs: 15000 }));
      return { manga: normalizeSeries(data.series), chapters: normalizeChapters(data.chapters, id) };
    },
    async pages(id, signal) {
      return chapterPages(readData(await fetchResource(`${BASE}${chapterPath(id)}`, { signal, timeoutMs: 15000 })).chapter);
    },
  };
}
module.exports = { createFlameComics, readData, normalizeSeries, normalizeChapters, chapterPages };

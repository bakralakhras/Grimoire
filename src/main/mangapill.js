'use strict';

// Static HTML only. No remote scripts or reader code are executed.
const BASE = 'https://mangapill.com';
function decode(value) {
  return String(value || '').replace(/<[^>]*>/g, '').replace(/&(?:amp|quot|apos|lt|gt|nbsp|ndash|mdash|rsquo|lsquo|hellip|#39|#x[\da-f]+|#\d+);/gi, entity => {
    entity = entity.toLowerCase();
    const known = { '&amp;': '&', '&quot;': '"', '&apos;': "'", '&#39;': "'", '&lt;': '<', '&gt;': '>', '&nbsp;': ' ', '&ndash;': '–', '&mdash;': '—', '&rsquo;': '’', '&lsquo;': '‘', '&hellip;': '…' };
    if (known[entity]) return known[entity];
    const number = parseInt(entity.slice(entity[2] === 'x' ? 3 : 2, -1), entity[2] === 'x' ? 16 : 10);
    return number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : '';
  }).replace(/\s+/g, ' ').trim();
}
function validatePath(value, chapter = false) {
  const pattern = chapter ? /^\/chapters\/[\w-]+(?:\/[\w-]+)?$/ : /^\/manga\/\d+\/[\w-]+$/;
  if (!pattern.test(String(value))) throw new Error('Invalid MangaPill identifier.');
  return value;
}
function parseSearch(html) {
  const results = new Map();
  const anchors = [...html.matchAll(/<a\b[^>]*href=["'](\/manga\/\d+\/[\w-]+)["'][^>]*>([\s\S]*?)<\/a>/g)];
  const cards = anchors.filter((match, index) => !index || anchors[index - 1][1] !== match[1]);
  for (const [index, match] of cards.entries()) {
    const nearby = html.slice(match.index, cards[index + 1]?.index ?? html.length);
    // MangaPill also indexes prose novels; they have no panel pages.
    if (/class=["'][^"']*bg-purple[^"']*["']>\s*novel\s*</i.test(nearby)) continue;
    const titles = [...nearby.matchAll(/<div\b[^>]*class=["'][^"']*line-clamp-2[^"']*["'][^>]*>([\s\S]*?)<\/div>/g)].map(entry => decode(entry[1]));
    const title = titles[0] || decode(match[2]);
    if (!title) continue;
    const cover = nearby.match(/<img\b[^>]*data-src=["']([^"']+)["'][^>]*>/)?.[1] || null;
    results.set(match[1], { source: 'mangapill', sourceId: match[1], sourceLabel: 'MangaPill', title, alternativeTitles: titles.slice(1), coverUrl: cover, tags: [], originLabel: 'MangaPill' });
  }
  return [...results.values()];
}
function parseChapters(html) {
  const section = html.split(/id=["']chapters["']/i)[1] || '';
  const chapters = new Map();
  for (const match of section.matchAll(/<a\b[^>]*href=["'](\/chapters\/[\w-]+(?:\/[\w-]+)?)["'][^>]*>([\s\S]*?)<\/a>/g)) {
    const title = decode(match[2]);
    const number = title.match(/chapter\s+(\d+(?:\.\d+)?)/i)?.[1];
    if (number === undefined || chapters.has(number)) continue;
    chapters.set(number, { id: match[1], number, title, isExtra: Number(number) % 1 !== 0, language: 'en' });
  }
  return [...chapters.values()].sort((a, b) => Number(a.number) - Number(b.number));
}
function parsePages(html) {
  return [...html.matchAll(/<picture\b[^>]*>([\s\S]*?)<\/picture>/g)].flatMap(match => {
    const url = match[1].match(/<img\b[^>]*data-src=["']([^"']+)["']/)?.[1];
    return url ? [decode(url)] : [];
  });
}
function createMangaPill(fetchResource) {
  return {
    async search(query, signal) { return parseSearch(await fetchResource(`${BASE}/search?q=${encodeURIComponent(query)}`, { signal, timeoutMs: 7000 })); },
    async chapters(id, signal) { return parseChapters(await fetchResource(`${BASE}${validatePath(id)}`, { signal, timeoutMs: 15000 })); },
    async pages(id, signal) {
      const pages = parsePages(await fetchResource(`${BASE}${validatePath(id, true)}`, { signal, timeoutMs: 15000 }));
      if (!pages.length) throw new Error('MangaPill returned no chapter pages.');
      return pages;
    },
  };
}
module.exports = { createMangaPill, parseSearch, parseChapters, parsePages, validatePath };

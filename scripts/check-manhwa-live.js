'use strict';
// Explicit network check; isolated profile, no source installs or account writes.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch } = require('./background-test-utils');
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-manhwa-live-'));
  const { app, page, errors } = await launch(profile);
  try {
    const report = [];
    for (const query of ['Solo Leveling', 'One Piece', 'Solo Leveling']) {
      const result = await page.evaluate(async query => {
        const began = performance.now(); let firstMs = null;
        const off = api.manhwa.onSearchUpdate(update => { if (update.results?.length && firstMs === null) firstMs = Math.round(performance.now() - began); });
        const response = await api.manhwa.search({ query, requestId: 'live-' + query }); off();
        const cachedAt = performance.now(); const cached = await api.manhwa.search({ query });
        return { query, firstMs, totalMs: Math.round(cachedAt - began), cacheMs: Math.round(performance.now() - cachedAt), cached: cached.cached, ...response };
      }, query);
      console.log(JSON.stringify({ query, firstMs: result.firstMs, totalMs: result.totalMs, cacheMs: result.cacheMs, cached: result.cached, count: result.results?.length, sources: [...new Set(result.results?.map(item => item.sourceLabel))], warnings: result.warnings?.map(item => ({ source: item.source, message: item.message.split(/\r?\n/)[0] })), error: result.error }));
      report.push(result);
    }
    const flame = report[0].results?.find(item => item.source === 'flamecomics' && item.title.toLowerCase() === 'solo leveling');
    if (flame) {
      const detail = await page.evaluate(item => api.manhwa.getSeries({ ...item, manga: item }), flame);
      console.log(JSON.stringify({ source: 'Flame Comics', chapters: detail.chapters?.length, first: detail.chapters?.[0], error: detail.error }));
      report.push({ flameCatalog: detail });
      if (process.argv.includes('--download') && detail.chapters?.length) {
        const added = await page.evaluate(item => api.manhwa.add({ ...item, manga: item }), flame);
        const downloaded = await page.evaluate(({ seriesId, chapterId }) => api.manhwa.downloadChapter({ seriesId, chapterId }), { seriesId: added.manhwa.id, chapterId: detail.chapters[0].id });
        console.log(JSON.stringify({ flameDownload: downloaded })); report.push({ flameDownload: downloaded });
      }
    }
    const selected = report[1].results?.find(item => item.source === 'mangapill' && item.title === 'One Piece');
    if (selected) {
      const detail = await page.evaluate(item => api.manhwa.getSeries({ ...item, manga: item }), selected);
      console.log(JSON.stringify({ source: 'MangaPill', chapters: detail.chapters?.length, first: detail.chapters?.[0], error: detail.error }));
      report.push({ mangaPillCatalog: detail });
      if (process.argv.includes('--download') && detail.chapters?.length) {
        const added = await page.evaluate(item => api.manhwa.add({ ...item, manga: item }), selected);
        const downloaded = await page.evaluate(({ seriesId, chapterId }) => api.manhwa.downloadChapter({ seriesId, chapterId }), { seriesId: added.manhwa.id, chapterId: detail.chapters[0].id });
        console.log(JSON.stringify({ liveDownload: downloaded })); report.push({ liveDownload: downloaded });
      }
    }
    fs.writeFileSync(path.resolve('dist/manhwa-review/live-results.json'), JSON.stringify({ report, errors, profile }, null, 2));
    if (errors.length) throw Error(errors.join('\n'));
  } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

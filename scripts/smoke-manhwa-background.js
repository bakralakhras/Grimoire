const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const sourceProfile = path.join(process.env.APPDATA || '', 'sanctum');
const sourceDb = JSON.parse(fs.readFileSync(path.join(sourceProfile, 'sanctum-data.json'), 'utf8'));
const launchEnv = { ...process.env };
delete launchEnv.ELECTRON_RUN_AS_NODE;

function prepareFixture() {
  const candidates = Object.values(sourceDb.manhwa || {})
    .map(series => ({
      series,
      chapter: (series.chapters || []).find(chapter => !chapter.downloaded) || (series.chapters || [])[0],
    }))
    .filter(item => item.chapter && ['weebcentral', 'mangadex'].includes(item.series.source));
  if (!candidates.length) throw new Error('A title with an undownloaded chapter is required.');
  const picked = candidates[0];
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-manhwa-bg-'));
  const series = JSON.parse(JSON.stringify(picked.series));
  series.chapters = [{ ...picked.chapter, downloaded: false, localPath: null, pageCount: 0, downloadedAt: null }];
  if (series.coverPath && fs.existsSync(series.coverPath)) {
    const coverDir = path.join(profile, 'manhwa-covers');
    fs.mkdirSync(coverDir, { recursive: true });
    const copiedCover = path.join(coverDir, `${series.id}.jpg`);
    fs.copyFileSync(series.coverPath, copiedCover);
    series.coverPath = copiedCover;
  }
  fs.writeFileSync(path.join(profile, 'sanctum-data.json'), JSON.stringify({
    books: {},
    playback: {},
    bookmarks: {},
    cloudBooks: {},
    collections: {},
    manhwa: { [series.id]: series },
  }, null, 2));
  return { profile, series, chapter: series.chapters[0] };
}

async function launch(profile, failures) {
  const app = await electron.launch({ args: [`--user-data-dir=${profile}`, root], env: launchEnv });
  const page = await app.firstWindow();
  page.on('pageerror', error => failures.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') failures.push(`console: ${message.text()}`);
  });
  page.on('dialog', async dialog => {
    failures.push(`dialog(${dialog.type()}): ${dialog.message()}`);
    await dialog.dismiss().catch(() => {});
  });
  await page.waitForLoadState('domcontentloaded');
  await page.evaluate(() => document.getElementById('auth-overlay')?.classList.add('hidden'));
  await page.locator('.realm-tab[data-media="manhwa"]').click();
  await page.locator('#realm-enter').click();
  await page.locator('#manhwa-realm:not(.hidden)').waitFor({ timeout: 15_000 });
  return { app, page };
}

(async () => {
  const fixture = prepareFixture();
  const state = {
    title: fixture.series.title,
    chapter: fixture.chapter.number,
  };
  const failures = [];
  let first;
  let second;
  try {
    first = await launch(fixture.profile, failures);
    await first.page.locator('.case').click();
    await first.page.locator('#manhwa-detail:not(.hidden)').waitFor();
    await first.page.locator('#manhwa-bulk-download-all').click();
    await first.page.locator('#manhwa-download-dock:not(.hidden)').waitFor();
    state.initialJobText = await first.page.locator('.novel-job-entry p').textContent();
    await first.page.locator('[data-job-action="cancel"]').click();
    await first.page.locator('[data-job-action="resume"]').waitFor({ timeout: 15_000 });
    state.cancelledText = await first.page.locator('.novel-job-entry p').textContent();
    await first.page.locator('[data-job-action="resume"]').click();
    await first.page.locator('[data-job-action="cancel"]').waitFor({ timeout: 15_000 });
    await first.page.waitForTimeout(150);
    await first.app.close();
    first = null;

    const persisted = JSON.parse(fs.readFileSync(path.join(fixture.profile, 'manhwa-download-jobs.json'), 'utf8'));
    state.persistedStatus = persisted[0]?.status;

    second = await launch(fixture.profile, failures);
    await second.page.locator('#manhwa-download-dock:not(.hidden)').waitFor({ timeout: 15_000 });
    await second.page.locator('.novel-job-entry.completed').waitFor({ timeout: 180_000 });
    state.completedText = await second.page.locator('.novel-job-entry.completed p').textContent();

    await second.page.locator('.case').click();
    await second.page.locator('#manhwa-detail:not(.hidden)').waitFor();
    const row = second.page.locator('#manhwa-detail-ledger .row').first();
    state.rowClass = await row.getAttribute('class');
    await row.click();
    await second.page.locator('#manhwa-reader:not(.hidden)').waitFor({ timeout: 20_000 });
    await second.page.locator('#manhwa-reader-webtoon img, #manhwa-reader-paged').first().waitFor();
    state.readerOpened = true;
    await second.page.screenshot({ path: path.join(root, 'manhwa-background-smoke.png') });
  } catch (error) {
    state.stepError = error.message;
  } finally {
    try { await first?.app.close(); } catch {}
    try { await second?.app.close(); } catch {}
    try { fs.rmSync(fixture.profile, { recursive: true, force: true }); } catch {}
  }
  const checks = {
    jobWasPersisted: ['queued', 'running'].includes(state.persistedStatus),
    cancellationWasVisible: /cancelled/i.test(state.cancelledText || ''),
    jobResumedAndCompleted: /ready/i.test(state.completedText || ''),
    chapterBecameAvailable: !String(state.rowClass || '').includes('not-downloaded'),
    readerOpened: state.readerOpened === true,
  };
  console.log(JSON.stringify({ ...state, checks, failures }, null, 2));
  if (state.stepError || failures.length || Object.values(checks).some(value => !value)) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

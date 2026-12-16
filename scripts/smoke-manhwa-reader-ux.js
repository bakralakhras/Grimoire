const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const sourceProfile = path.join(process.env.APPDATA || '', 'sanctum');
const sourceDbPath = path.join(sourceProfile, 'sanctum-data.json');
const launchEnv = { ...process.env };
delete launchEnv.ELECTRON_RUN_AS_NODE;

function compareChapters(a, b) {
  const an = Number(a.number);
  const bn = Number(b.number);
  if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
  return String(a.number).localeCompare(String(b.number), undefined, { numeric: true });
}

function safeFileToken(value) {
  return String(value || '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._-]+|[._-]+$/g, '') || 'chapter';
}

function prepareFixture() {
  if (!fs.existsSync(sourceDbPath)) throw new Error('The local Sanctum profile was not found.');
  const sourceDb = JSON.parse(fs.readFileSync(sourceDbPath, 'utf8'));
  const candidates = Object.values(sourceDb.manhwa || {})
    .map(series => ({
      series,
      chapters: (series.chapters || [])
        .filter(chapter => chapter.downloaded && chapter.localPath && fs.existsSync(chapter.localPath))
        .sort(compareChapters),
    }))
    .filter(candidate => candidate.chapters.length >= 3)
    .sort((a, b) => b.chapters.length - a.chapters.length);
  if (!candidates.length) throw new Error('Three downloaded chapters are required for the isolated UX smoke test.');

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-manhwa-ux-'));
  const picked = candidates[0];
  const series = JSON.parse(JSON.stringify(picked.series));
  series.hasNewChapters = true;
  series.newChapterCount = 4;
  const selected = picked.chapters.slice(0, 3);
  const seriesDir = path.join(profile, 'manhwa-library', series.id);
  fs.mkdirSync(seriesDir, { recursive: true });
  const copied = new Map(selected.map(chapter => {
    const localPath = path.join(seriesDir, `${safeFileToken(chapter.id)}.cbz`);
    fs.copyFileSync(chapter.localPath, localPath);
    return [chapter.id, { ...chapter, downloaded: true, localPath }];
  }));
  series.chapters = (series.chapters || []).map(chapter =>
    copied.get(chapter.id)
    || { ...chapter, downloaded: false, localPath: null, pageCount: 0, downloadedAt: null });
  if (series.coverPath && fs.existsSync(series.coverPath)) {
    const coverDir = path.join(profile, 'manhwa-covers');
    fs.mkdirSync(coverDir, { recursive: true });
    const coverPath = path.join(coverDir, `${series.id}.jpg`);
    fs.copyFileSync(series.coverPath, coverPath);
    series.coverPath = coverPath;
  }
  fs.writeFileSync(path.join(profile, 'sanctum-data.json'), JSON.stringify({
    books: {},
    playback: {},
    bookmarks: {},
    cloudBooks: {},
    collections: {},
    manhwa: { [series.id]: series },
  }, null, 2));
  fs.writeFileSync(path.join(profile, 'manhwa-reader-settings.json'), JSON.stringify({
    local: { mode: 'webtoon', readingWidth: 820 },
  }, null, 2));
  fs.writeFileSync(path.join(profile, 'manhwa-reader-state.json'), JSON.stringify({ local: {} }, null, 2));
  return { profile, series, selected: selected.map(chapter => copied.get(chapter.id)) };
}

(async () => {
  const fixture = prepareFixture();
  const failures = [];
  const state = { fixtureTitle: fixture.series.title, fixtureChapters: fixture.selected.length };
  let app;
  let page;
  try {
    app = await electron.launch({
      args: [`--user-data-dir=${fixture.profile}`, root],
      env: launchEnv,
    });
    page = await app.firstWindow();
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
    await page.locator('#manhwa-realm:not(.hidden)').waitFor({ timeout: 15_000 });
    const seriesCard = page.locator('.case').filter({ hasText: fixture.series.title });
    state.initialPanelTrack = await seriesCard.locator('.case-meta p').textContent();
    state.newChapterBadge = await seriesCard.locator('.case-new-count').textContent();
    state.newGlossAnimation = await seriesCard.locator('.cover').evaluate(element =>
      getComputedStyle(element, '::after').animationName);
    await page.screenshot({ path: path.join(root, 'manhwa-new-release.png') });
    await seriesCard.click();
    await page.locator('#manhwa-detail:not(.hidden)').waitFor();
    state.sourceLabel = await page.locator('#manhwa-detail-source').textContent();
    state.cleanupControls = await page.locator('#manhwa-clear-read, #manhwa-clear-all').count();
    state.downloadOnwardLabel = await page.locator('#manhwa-bulk-download-range').textContent();
    state.downloadMode = await page.locator('#manhwa-download-mode').inputValue();
    state.downloadModeOptions = await page.locator('#manhwa-download-mode option').allTextContents();
    state.chapterStatus = await page.locator('#manhwa-detail-chapter-count').textContent();
    state.newBadgeClearedAfterInspect = await seriesCard.locator('.case-new-count').count() === 0;
    state.ledgerMetrics = await page.locator('#manhwa-detail-ledger').evaluate(element => ({
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      before: element.scrollTop,
    }));
    await page.locator('#manhwa-detail-ledger').hover();
    await page.mouse.wheel(0, 620);
    await page.waitForTimeout(250);
    state.ledgerScrollTop = await page.locator('#manhwa-detail-ledger').evaluate(element => Math.round(element.scrollTop));
    await page.screenshot({ path: path.join(root, 'manhwa-ledger-ux.png') });

    const firstChapter = fixture.selected[0];
    const firstRow = page.locator(`#manhwa-detail-ledger .row[data-chapter-id="${firstChapter.id}"]`);
    await firstRow.click();
    await page.locator('#manhwa-reader:not(.hidden)').waitFor({ timeout: 20_000 });
    if (await page.locator('#manhwa-reader-mode-toggle').textContent() !== 'WEBTOON') {
      await page.locator('#manhwa-reader-mode-toggle').click();
    }
    await page.locator('#manhwa-reader-webtoon img').first().waitFor();
    await page.waitForFunction(() => {
      const images = [...document.querySelectorAll('#manhwa-reader-webtoon img')];
      return images.length > 0 && images.slice(0, 3).every(image => image.complete && image.naturalWidth > 0);
    });

    state.canvas = await page.evaluate(() => {
      const image = document.querySelector('#manhwa-reader-webtoon img');
      return {
        viewportWidth: window.innerWidth,
        imageWidth: Math.round(image.getBoundingClientRect().width),
        configuredWidth: document.getElementById('manhwa-reader-width-label').textContent,
      };
    });

    const readerImage = page.locator('#manhwa-reader-webtoon img').first();
    if (!(await page.locator('#manhwa-reader-chrome').evaluate(element => element.classList.contains('visible')))) {
      await readerImage.click({ position: { x: 200, y: 250 } });
    }
    await readerImage.click({ position: { x: 200, y: 250 } });
    state.controlsHiddenAfterImageClick = !(await page.locator('#manhwa-reader-chrome')
      .evaluate(element => element.classList.contains('visible')));
    await page.mouse.move(700, 420);
    await page.waitForTimeout(500);
    state.controlsStayedHidden = !(await page.locator('#manhwa-reader-chrome')
      .evaluate(element => element.classList.contains('visible')));
    await page.screenshot({ path: path.join(root, 'manhwa-reader-immersive.png') });
    await readerImage.click({ position: { x: 200, y: 250 } });
    state.controlsRestoredByImageClick = await page.locator('#manhwa-reader-chrome')
      .evaluate(element => element.classList.contains('visible'));
    state.windowControlCount = await page.locator('.manhwa-reader-window-controls button').count();
    const maximizedBefore = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized());
    await page.locator('#manhwa-reader-window-maximize').click();
    await page.waitForTimeout(350);
    const maximizedAfter = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized());
    await page.locator('#manhwa-reader-window-maximize').click();
    await page.waitForTimeout(350);
    const maximizedRestored = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized());
    state.maximizeToggled = maximizedAfter !== maximizedBefore && maximizedRestored === maximizedBefore;

    await page.locator('#manhwa-reader-help').click();
    state.shortcutRows = await page.locator('#manhwa-reader-shortcuts div').count();
    await page.keyboard.press('Escape');

    const beforeWidth = Number(await page.locator('#manhwa-reader-width-label').textContent());
    await page.locator('#manhwa-reader-webtoon').hover();
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -120);
    await page.keyboard.up('Control');
    const afterWidth = Number(await page.locator('#manhwa-reader-width-label').textContent());
    state.ctrlWheelWidthChanged = afterWidth > beforeWidth;

    await page.locator('#manhwa-reader-webtoon').evaluate(element => { element.scrollTop = 0; });
    await page.keyboard.press('Space');
    await page.waitForTimeout(700);
    state.spaceScrollTop = await page.locator('#manhwa-reader-webtoon').evaluate(element => Math.round(element.scrollTop));

    await page.locator('#manhwa-reader-webtoon').evaluate(element => {
      element.style.scrollBehavior = 'auto';
      element.scrollTop = (element.scrollHeight - element.clientHeight) * 0.46;
      element.dispatchEvent(new Event('scroll'));
    });
    await page.waitForTimeout(650);
    const savedFraction = await page.locator('#manhwa-reader-webtoon').evaluate(element =>
      element.scrollTop / Math.max(1, element.scrollHeight - element.clientHeight));
    await page.locator('#manhwa-reader-close').click();
    await firstRow.click();
    await page.locator('#manhwa-reader:not(.hidden)').waitFor();
    await page.waitForFunction(() => {
      const images = [...document.querySelectorAll('#manhwa-reader-webtoon img')];
      return images.length > 0 && images.every(image => image.complete);
    });
    await page.waitForTimeout(250);
    const restoredFraction = await page.locator('#manhwa-reader-webtoon').evaluate(element =>
      element.scrollTop / Math.max(1, element.scrollHeight - element.clientHeight));
    state.restorationDelta = Number(Math.abs(savedFraction - restoredFraction).toFixed(3));

    await page.keyboard.press('m');
    await page.waitForTimeout(250);
    state.modeAfterShortcut = await page.locator('#manhwa-reader-mode-toggle').textContent();
    state.mappedPage = await page.locator('#manhwa-reader-page-count').textContent();
    const pageBeforeWheel = await page.locator('#manhwa-reader-page-count').textContent();
    await page.locator('#manhwa-reader-page').hover();
    await page.mouse.wheel(0, 180);
    await page.waitForTimeout(350);
    const pageAfterWheel = await page.locator('#manhwa-reader-page-count').textContent();
    state.pagedWheelAdvanced = pageBeforeWheel !== pageAfterWheel;

    await page.locator('#manhwa-reader-next-chapter').click();
    await page.waitForFunction(expected =>
      document.getElementById('manhwa-reader-chapter')?.textContent.includes(expected),
    String(fixture.selected[1].number), { timeout: 15_000 });
    state.nextChapterLabel = await page.locator('#manhwa-reader-chapter').textContent();
    state.nextChapterTransitioned = state.nextChapterLabel.includes(String(fixture.selected[1].number));

    if (!(await page.locator('#manhwa-reader-chrome').evaluate(element => element.classList.contains('visible')))) {
      await page.locator('#manhwa-reader-page').click({ position: { x: 500, y: 300 } });
    }
    await page.screenshot({ path: path.join(root, 'manhwa-reader-ux.png') });
    await page.locator('#manhwa-reader-close').click();
    state.panelTrackAfterReading = await page.locator('.case').filter({ hasText: fixture.series.title })
      .locator('.case-meta p').textContent();
    state.cleanupResult = await page.evaluate(seriesId => window.api.manhwa.removeDownloadedChapters({
      seriesId,
      readOnly: true,
    }), fixture.series.id);
    const preserved = await page.evaluate(async seriesId => ({
      series: await window.api.manhwa.getOne({ seriesId }),
      progress: await window.api.manhwa.getReaderState({ seriesId }),
    }), fixture.series.id);
    state.cleanupPreservedCard = Boolean(preserved.series?.id);
    state.cleanupPreservedProgress = Boolean(preserved.progress?.currentChapterId);
    state.downloadedAfterCleanup = preserved.series?.chapters?.filter(chapter => chapter.downloaded).length;
  } catch (error) {
    state.stepError = error.message;
  } finally {
    try { await app?.close(); } catch {}
    try { fs.rmSync(fixture.profile, { recursive: true, force: true }); } catch {}
  }

  const checks = {
    sourceIsAccurate: /^Acquired from\s+\S+/i.test(state.sourceLabel || ''),
    cleanupControlsVisible: state.cleanupControls === 2,
    downloadOnwardVisible: /Download onward/i.test(state.downloadOnwardLabel || ''),
    downloadModesVisible: state.downloadMode === 'balanced' && state.downloadModeOptions.length === 3,
    initialChapterTrackIsVisible: state.initialPanelTrack === `0 / ${fixture.series.chapters.length}`,
    chapterStatusIsVisible: new RegExp(`\\d+\\s*\\/\\s*${fixture.series.chapters.length}`, 'i').test(state.chapterStatus || ''),
    exactNewCountIsVisible: state.newChapterBadge === '+4 NEW',
    newReleaseGlossIsActive: state.newGlossAnimation === 'manhwa-new-gloss',
    inspectingClearsNewState: state.newBadgeClearedAfterInspect === true,
    panelTrackAdvances: state.panelTrackAfterReading === `2 / ${fixture.series.chapters.length}`,
    ledgerIsScrollable: state.ledgerMetrics?.scrollHeight > state.ledgerMetrics?.clientHeight && state.ledgerScrollTop > 0,
    canvasIsConstrained: state.canvas?.imageWidth <= 1120 && state.canvas?.imageWidth < state.canvas?.viewportWidth,
    imageClickHidesControls: state.controlsHiddenAfterImageClick === true,
    immersionPersists: state.controlsStayedHidden === true,
    imageClickRestoresControls: state.controlsRestoredByImageClick === true,
    windowControlsVisible: state.windowControlCount === 3,
    maximizeRestoreWorks: state.maximizeToggled === true,
    shortcutsDiscoverable: state.shortcutRows >= 7,
    ctrlWheelWorks: state.ctrlWheelWidthChanged === true,
    keyboardScrollWorks: state.spaceScrollTop > 0,
    restorationIsStable: state.restorationDelta <= 0.03,
    modeShortcutWorks: state.modeAfterShortcut === 'PAGED',
    pagedWheelWorks: state.pagedWheelAdvanced === true,
    chapterFlowWorks: state.nextChapterTransitioned === true,
    cleanupRemovedReadFiles: Number(state.cleanupResult?.removed || 0) > 0
      && state.downloadedAfterCleanup < fixture.selected.length,
    cleanupPreservesCard: state.cleanupPreservedCard === true,
    cleanupPreservesProgress: state.cleanupPreservedProgress === true,
  };
  console.log(JSON.stringify({ ...state, checks, failures }, null, 2));
  if (state.stepError || failures.length || Object.values(checks).some(value => !value)) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

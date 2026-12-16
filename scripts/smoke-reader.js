const { _electron: electron } = require('playwright');
const path = require('path');

const launchEnv = { ...process.env };
delete launchEnv.ELECTRON_RUN_AS_NODE;
const appPath = path.resolve(__dirname, '..');

async function launchSanctum(failures) {
  const app = await electron.launch({ args: [appPath], env: launchEnv });
  const page = await app.firstWindow();
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().includes('Blocked script execution in')) {
      failures.push(`console: ${message.text()}`);
    }
  });
  page.on('pageerror', error => failures.push(`page: ${error.message}`));
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

async function openBook(page) {
  await page.locator('.realm-tab[data-media="books"]').click();
  await page.locator('#archive-realm:not(.hidden)').waitFor({ timeout: 15_000 });
  await page.locator('.archive-spine').first().waitFor({ timeout: 15_000 });
  const requested = page.locator('.archive-spine[aria-label*="Way of Kings" i]');
  const spine = await requested.count() ? requested.first() : page.locator('.archive-spine').first();
  const title = await spine.getAttribute('aria-label');
  await spine.dblclick();
  await page.locator('#reading-chamber:not(.hidden)').waitFor({ timeout: 10_000 });
  await page.waitForTimeout(4_000);
  return title;
}

(async () => {
  const failures = [];
  let { app, page } = await launchSanctum(failures);
  console.log('[smoke] first launch');
  const title = await openBook(page);
  console.log('[smoke] first book open');
  const heading = await page.locator('#reading-chapter-title').textContent();
  const error = await page.locator('#reading-loading:not(.hidden) span').textContent().catch(() => null);
  const iframeCount = await page.locator('#reading-view iframe').count();
  const frame = iframeCount ? page.locator('#reading-view iframe').first().contentFrame() : null;
  const rendered = frame ? await frame.locator('body').evaluate(body => ({
    textLength: body.innerText.trim().length,
    htmlLength: body.innerHTML.trim().length,
    images: body.querySelectorAll('img, svg, image').length,
  })).catch(() => ({ textLength: 0, htmlLength: 0, images: 0 })) : { textLength: 0, htmlLength: 0, images: 0 };
  const hasRenderedContent = rendered.textLength > 0 || rendered.htmlLength > 40 || rendered.images > 0;

  await page.locator('#reading-settings-toggle').click();
  await page.locator('#reading-flow').selectOption('scrolled-doc');
  await page.locator('#reading-settings-close').click();
  await page.waitForTimeout(2_000);
  const scrollContainer = page.locator('#reading-view .epub-container');
  const scrollBefore = await scrollContainer.evaluate(element => element.scrollTop);
  await page.locator('#reading-view').hover();
  await page.mouse.wheel(0, 900);
  await page.waitForTimeout(700);
  const scrollAfter = await scrollContainer.evaluate(element => element.scrollTop);
  const wheelScrolls = scrollAfter > scrollBefore;

  await page.locator('#reading-search-toggle').click();
  await page.locator('#reading-search-input').fill('Shallan');
  await page.locator('#reading-search-mode').selectOption('whole');
  await page.locator('#reading-search-form').press('Enter');
  await page.locator('#reading-search-results > button').first().waitFor({ timeout: 45_000 });
  console.log('[smoke] search complete');
  const searchResults = await page.locator('#reading-search-results > button').count();
  await page.locator('#reading-search-close').click();

  await page.keyboard.press('Control+0');
  const fontSizeBefore = await page.evaluate(() => SANCTUM_READER.settings.fontSize);
  await page.keyboard.press('Control++');
  const fontSizeAfter = await page.evaluate(() => SANCTUM_READER.settings.fontSize);
  const fontShortcutWorks = fontSizeAfter > fontSizeBefore;

  await page.keyboard.press('Control+Alt+b');
  await page.locator('#reading-bookmarks:not(.hidden)').waitFor();
  const bookmarkCount = await page.locator('.reading-bookmark-entry').count();
  await page.locator('#reading-bookmarks-close').click();

  await page.locator('#reading-settings-toggle').click();
  await page.locator('[data-reading-theme="slate"]').click();
  const slateTheme = await page.evaluate(() => document.body.dataset.readingTheme === 'slate');
  await page.locator('#reading-settings-close').click();
  console.log('[smoke] features complete');

  const currentFrame = page.locator('#reading-view iframe').first().contentFrame();
  const image = currentFrame.locator('img').first();
  let imageZoom = false;
  if (await image.count()) {
    await image.dblclick();
    imageZoom = await page.locator('#reading-image-modal:not(.hidden)').isVisible();
    await page.locator('#reading-image-close').click();
  }

  await page.locator('#reading-view').hover();
  await page.mouse.wheel(0, 700);
  await page.waitForTimeout(900);
  const savedCfi = await page.evaluate(() => SANCTUM_READER.rendition.currentLocation()?.start?.cfi || null);

  console.log(JSON.stringify({
    title, heading, error, iframeCount, rendered, hasRenderedContent,
    continuous: { scrollBefore, scrollAfter, wheelScrolls },
    search: { mode: 'whole', searchResults },
    shortcuts: { fontSizeBefore, fontSizeAfter, fontShortcutWorks },
    bookmarkCount,
    slateTheme,
    imageZoom,
    savedCfi,
    failures,
  }, null, 2));
  await page.screenshot({ path: path.resolve(appPath, 'reader-smoke.png'), fullPage: true });
  app.process().kill();

  if (error || !iframeCount || !hasRenderedContent || !wheelScrolls || !searchResults
    || !fontShortcutWorks || !bookmarkCount || !slateTheme || failures.length) {
    process.exitCode = 1;
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

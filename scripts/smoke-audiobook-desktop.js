const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-audiobook-desktop-'));
const launchEnv = { ...process.env, SANCTUM_TEST_USER_DATA: profile };
delete launchEnv.ELECTRON_RUN_AS_NODE;

function writeSilentWav(file, seconds = 4) {
  const sampleRate = 8000;
  const samples = sampleRate * seconds;
  const dataSize = samples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  fs.writeFileSync(file, buffer);
}

const wav = path.join(profile, 'chapter.wav');
const cover = path.join(root, 'sanctum-logo-gateway.png');
writeSilentWav(wav);
const books = {
  'audio-one': {
    id: 'audio-one', title: 'The Night Archive', author: 'Mara Vale', narrator: 'Elena Reed',
    coverPath: cover,
    addedAt: '2026-09-20T10:00:00.000Z',
    chapters: [
      { id: 0, title: 'The Door Opens', filename: 'chapter.wav', filepath: wav, duration: 4 },
      { id: 1, title: 'The Long Hall', filename: 'chapter.wav', filepath: wav, duration: 4 },
    ],
    playback: { chapterIndex: 0, position: 1, speed: 1.25 },
  },
  'audio-two': {
    id: 'audio-two', title: 'A Sea of Quiet Stars', author: 'Ivo Linn', narrator: 'Noa Rivers',
    addedAt: '2026-09-19T10:00:00.000Z',
    chapters: [{ id: 0, title: 'Departure', filename: 'chapter.wav', filepath: wav, duration: 4 }],
  },
};

fs.writeFileSync(path.join(profile, 'sanctum-data.json'), JSON.stringify({
  books,
  artwork: { local: {
    'audio-one': { shelf: { localPath: cover }, gallery: { localPath: cover } },
    'audio-two': { shelf: { localPath: cover }, gallery: { localPath: cover } },
  } },
  playback: {}, bookmarks: {}, cloudBooks: {}, collections: {}, manhwa: {}, screens: {}, screenPlayback: {},
}, null, 2));

(async () => {
  const errors = [];
  const state = {};
  const app = await electron.launch({ args: [root], env: launchEnv });
  const page = await app.firstWindow();
  const revealHomeNav = async () => {
    const visible = await page.locator('#design-nav').evaluate(node => Number(getComputedStyle(node).opacity) > .9);
    if (visible) return;
    await page.locator('#design-nav-hotzone').hover();
    await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('#design-nav')).opacity) > .9);
  };
  page.on('pageerror', error => errors.push(`page: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForSelector('#design-nav');
    await page.waitForSelector('#sanctum-gateway:not(.hidden)');
    await page.waitForSelector('#design-audio-home');
    state.navLabels = await page.locator('#design-nav [data-nav]').allTextContents();
    state.importStoryControls = await page.locator('#audiobook-import-title, #audiobook-import-author, #audiobook-import-description, [data-import-image="cover"], [data-import-image="shelf"], [data-import-image="gallery"]').count();
    state.directArtworkImport = await page.evaluate(async sourcePath => {
      const result = await api.setCover({ bookId: 'audio-one', slot: 'shelf', sourcePath });
      return Boolean(result?.artwork?.shelf?.localPath && !result?.error);
    }, cover);
    await page.evaluate(() => {
      document.querySelector('#audiobook-import-folder-name').textContent = 'The Night Archive';
      document.querySelector('#audiobook-import-title').value = 'The Night Archive';
      document.querySelector('#audiobook-import-author').value = 'Mara Vale';
      document.querySelector('#audiobook-import-description').value = 'A private archive opens onto a silent and impossible sea.';
      document.querySelector('#audiobook-import-modal').classList.remove('hidden');
    });
    await page.screenshot({ path: path.join(root, 'sanctum-audiobook-import-smoke.png'), fullPage: true });
    await page.evaluate(() => document.querySelector('#audiobook-import-modal').classList.add('hidden'));
    state.realmNavHidden = await page.locator('.realm-nav').isHidden();
    state.homeHeading = await page.locator('#design-audio-home .audio-slider-caption h2').textContent();
    state.homeShelfCount = await page.locator('#design-audio-home .audio-home-section').count();
    state.homeHeaderCount = await page.locator('#design-audio-home .audio-home-page-header').count();
    state.sliderVisible = await page.locator('#design-audio-home .audio-archive-slider').isVisible();
    await page.mouse.move(720, 450);
    await page.waitForTimeout(220);
    state.homeNavHiddenAtRest = await page.locator('#design-nav').evaluate(node => Number(getComputedStyle(node).opacity) === 0);
    await revealHomeNav();
    state.homeNavRevealsAtTop = await page.locator('#design-nav').evaluate(node => Number(getComputedStyle(node).opacity) > .9);
    await page.waitForSelector('#design-audio-home [data-home-slide][aria-current="true"]');
    state.selectedBackgroundVisible = await page.locator('#design-audio-home .audio-slider-background:not(.hidden)').isVisible();
    state.dedicatedSpineCount = await page.locator('#design-audio-home .audio-coverflow-spine-art').count();
    state.sideUsesSpineArtwork = await page.locator('#design-audio-home [data-home-slide="1"] .audio-coverflow-card').evaluate((node) => {
      const coverArt = node.querySelector('.audio-coverflow-cover-art');
      const spineArt = node.querySelector('.audio-coverflow-spine-art');
      return Boolean(spineArt) && Number(getComputedStyle(spineArt).opacity) > (coverArt ? Number(getComputedStyle(coverArt).opacity) : 0);
    });
    state.sliderSpines = Math.max(0, (await page.locator('#design-audio-home .audio-coverflow-item').count()) - 1);
    state.sliderFocusBox = await page.locator('#design-audio-home [data-home-slide][aria-current="true"] .audio-coverflow-card').evaluate((node) => {
      const box = node.getBoundingClientRect();
      const image = node.querySelector('img');
      return {
        width: Math.round(box.width),
        height: Math.round(box.height),
        frameRatio: Number((box.width / box.height).toFixed(3)),
        imageRatio: image?.naturalHeight ? Number((image.naturalWidth / image.naturalHeight).toFixed(3)) : null,
        objectFit: image ? getComputedStyle(image).objectFit : null,
      };
    });
    state.sliderCanvas = await page.locator('#design-audio-home .audio-archive-slider').evaluate((node) => {
      const box = node.getBoundingClientRect();
      return {
        left: Math.round(box.left),
        right: Math.round(window.innerWidth - box.right),
        bottom: Math.round(window.innerHeight - box.bottom),
      };
    });
    state.nativeScrollerStyles = await page.locator('#design-audio-home .audio-coverflow-scroll').evaluate((node) => {
      const style = getComputedStyle(node);
      return { overflowX: style.overflowX, scrollSnapType: style.scrollSnapType };
    });
    state.initialMotionPosition = await page.locator('#design-audio-home .audio-coverflow-scroll').evaluate(node => Number(node.dataset.motionPosition || 0));
    await page.locator('#design-audio-home .audio-archive-slider').hover();
    await page.mouse.wheel(0, -120);
    await page.waitForTimeout(40);
    state.wheelMotionPosition = await page.locator('#design-audio-home .audio-coverflow-scroll').evaluate(node => Number(node.dataset.motionPosition || 0));
    await page.waitForTimeout(720);
    state.wheelUpTitle = await page.locator('#design-audio-home .audio-slider-caption h2').textContent();
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(720);
    state.wheelDownTitle = await page.locator('#design-audio-home .audio-slider-caption h2').textContent();
    await page.click('#design-audio-home [data-home-next]');
    await page.waitForTimeout(520);
    state.nextSlideTitle = await page.locator('#design-audio-home .audio-slider-caption h2').textContent();
    await page.click('#design-audio-home [data-home-prev]');
    await page.waitForTimeout(520);
    const sideCoverBox = await page.locator('#design-audio-home [data-home-slide="1"] .audio-coverflow-card').boundingBox();
    await page.mouse.click(sideCoverBox.x + (sideCoverBox.width / 2), sideCoverBox.y + (sideCoverBox.height / 2));
    await page.waitForSelector('#echo-player:not(.hidden)');
    state.homeCoverOpensPlayer = await page.locator('#echo-player').isVisible()
      && await page.locator('#echo-realm').isHidden()
      && (await page.locator('#echo-player-book-title').textContent())?.trim() === 'A SEA OF QUIET STARS';
    await page.click('#echo-player-back');
    await page.waitForSelector('#sanctum-gateway:not(.hidden)');
    state.playerBackReturnsHome = await page.locator('#sanctum-gateway').isVisible()
      && await page.locator('#echo-realm').isHidden();
    state.hiddenMediaVisible = await page.locator('#archive-realm:not(.hidden), #manhwa-realm:not(.hidden)').count();
    await page.screenshot({ path: path.join(root, 'sanctum-audiobook-desktop-home-smoke.png'), fullPage: true });
    await revealHomeNav();
    await page.click('#design-appearance');
    await page.waitForTimeout(1200);
    state.lightTheme = await page.locator('html').evaluate(node => node.classList.contains('sanctum-theme-ethereal'));
    state.lightPlayColor = await page.locator('.audio-slider-play').evaluate(node => getComputedStyle(node).backgroundColor);
    await page.screenshot({ path: path.join(root, 'sanctum-audiobook-desktop-home-light-smoke.png'), fullPage: true });
    await revealHomeNav();
    await page.click('#design-appearance');
    await page.waitForTimeout(1200);

    await revealHomeNav();
    await page.click('#design-nav [data-nav="audiobooks"]');
    await page.waitForSelector('#echo-realm:not(.hidden)');
    await page.waitForSelector('#design-library-audiobooks .library-card');
    state.libraryTitle = await page.locator('#echo-title').textContent();
    state.cardCount = await page.locator('#design-library-audiobooks .library-card').count();
    state.importVisible = await page.locator('#design-add-audio').isVisible();
    const firstCard = page.locator('#design-library-audiobooks [data-item="audio-one"]');
    await firstCard.locator('[data-menu]').click();
    await page.waitForSelector('#ctx-menu:not(.hidden)');
    state.menuActionsVisible = await page.locator('#ctx-edit-author, #ctx-edit-description, #ctx-set-cover, #ctx-delete').evaluateAll(nodes => nodes.every(node => !node.classList.contains('hidden')));
    await page.click('#ctx-edit-author');
    await page.waitForSelector('#author-modal:not(.hidden)');
    await page.fill('#author-input', 'Mara Vale Updated');
    await page.click('#author-save');
    await page.waitForFunction(() => document.querySelector('[data-item="audio-one"] .library-card-copy p')?.textContent === 'Mara Vale Updated');
    state.authorEdited = await firstCard.locator('.library-card-copy p').textContent();
    await firstCard.locator('[data-menu]').click();
    await page.click('#ctx-edit-description');
    await page.waitForSelector('#description-modal:not(.hidden)');
    await page.fill('#description-input', 'A private archive opens onto a silent and impossible sea.');
    await page.click('#description-save');
    await page.waitForSelector('#description-modal', { state: 'hidden' });
    await firstCard.locator('[data-menu]').click();
    await page.click('#ctx-rename');
    await page.fill('#rename-input', 'The Night Archive Revised');
    await page.click('#rename-save');
    await page.waitForFunction(() => document.querySelector('[data-item="audio-one"] .library-title')?.textContent === 'The Night Archive Revised');
    state.titleEdited = await firstCard.locator('.library-title').textContent();
    await page.click('#design-nav [data-nav="home"]');
    await page.waitForSelector('#sanctum-gateway:not(.hidden)');
    state.sliderReflectsLibraryTitle = await page.locator('#design-audio-home [aria-label="Focus The Night Archive Revised"]').count() === 1;
    state.sliderReflectsLibraryAuthor = (await page.locator('#design-audio-home .audio-slider-meta').textContent())?.includes('Mara Vale Updated');
    state.sliderReflectsLibraryDescription = (await page.locator('#design-audio-home .audio-slider-description').textContent())?.trim() === 'A private archive opens onto a silent and impossible sea.';
    await revealHomeNav();
    await page.click('#design-nav [data-nav="audiobooks"]');
    await page.waitForSelector('#echo-realm:not(.hidden)');
    await firstCard.locator('[data-menu]').click();
    await page.click('#ctx-set-cover');
    await page.waitForSelector('#design-artwork:not(.hidden)');
    state.coverEditorOpens = await page.locator('#design-artwork').isVisible();
    state.artworkRoles = await page.locator('#design-artwork-slot option').allTextContents();
    await page.click('#design-artwork [data-design-close]');
    state.coverFit = await firstCard.locator('.library-cover img').evaluate(node => getComputedStyle(node).objectFit);
    state.coverWidth = await firstCard.locator('.library-cover').evaluate(node => node.getBoundingClientRect().width);
    state.coverFrame = await firstCard.locator('.library-cover').evaluate((node) => {
      const box = node.getBoundingClientRect();
      return { width: Math.round(box.width), height: Math.round(box.height) };
    });
    state.coverFrames = await page.locator('#design-library-audiobooks .library-cover').evaluateAll((nodes) => {
      return nodes.map((node) => {
        const box = node.getBoundingClientRect();
        return `${Math.round(box.width)}x${Math.round(box.height)}`;
      });
    });
    await page.locator('#design-toolbar-audiobooks [data-view]').selectOption('list');
    await page.waitForFunction(() => document.querySelector('#design-library-audiobooks')?.classList.contains('library-list'));
    state.listCardLayout = await firstCard.evaluate(node => {
      const box = node.getBoundingClientRect();
      const coverBox = node.querySelector('.library-cover').getBoundingClientRect();
      const titleSize = Number.parseFloat(getComputedStyle(node.querySelector('.library-title')).fontSize);
      const actionsBox = node.querySelector('.library-card-actions').getBoundingClientRect();
      return {
        display: getComputedStyle(node).display,
        width: Math.round(box.width),
        height: Math.round(box.height),
        coverWidth: Math.round(coverBox.width),
        coverHeight: Math.round(coverBox.height),
        titleSize,
        actionsInside: actionsBox.right <= box.right + 1 && actionsBox.left >= coverBox.right,
      };
    });
    await page.screenshot({ path: path.join(root, 'sanctum-audiobook-desktop-list-smoke.png'), fullPage: true });
    await page.locator('#design-toolbar-audiobooks [data-view]').selectOption('covers');
    await page.waitForFunction(() => document.querySelector('#design-library-audiobooks')?.classList.contains('library-covers'));
    const splitButton = page.locator('#design-library-audiobooks [data-item="audio-two"] [data-split]');
    state.splitEntryVisible = await splitButton.isVisible();
    await splitButton.click();
    await page.waitForSelector('#split-modal:not(.hidden)');
    state.splitMethods = await page.locator('#split-modal .method-btn').allTextContents();
    await page.screenshot({ path: path.join(root, 'sanctum-audiobook-chapter-splitter-smoke.png'), fullPage: true });
    await page.click('#split-cfg-cancel');
    const search = page.locator('#design-toolbar-audiobooks [data-query]');
    await search.fill('stars');
    state.filteredCount = await page.locator('#design-library-audiobooks .library-card').count();
    await search.fill('');
    await page.screenshot({ path: path.join(root, 'sanctum-audiobook-desktop-library-smoke.png'), fullPage: true });

    await page.locator('#design-library-audiobooks [data-item="audio-one"] [data-open]').click();
    await page.waitForSelector('#echo-player:not(.hidden)');
    state.playerTitle = await page.locator('#echo-player-book-title').textContent();
    state.chapters = await page.locator('#echo-chapter-sequence button').count();
    await page.locator('#echo-speed').selectOption('1.25');
    state.speed = await page.locator('#echo-speed').inputValue();
    state.playerTools = await page.locator('#echo-chapters-toggle, #echo-markers-toggle, #echo-sleep-toggle').count();
    state.maximized = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isMaximized());
    await page.screenshot({ path: path.join(root, 'sanctum-audiobook-desktop-player-smoke.png'), fullPage: true });
    await page.click('#echo-player-back');
    await page.waitForSelector('#echo-realm:not(.hidden)');
    await page.locator('#design-library-audiobooks [data-item="audio-two"] [data-menu]').click();
    page.once('dialog', dialog => dialog.accept());
    await page.click('#ctx-delete');
    await page.waitForTimeout(800);
    state.cardsAfterDelete = await page.locator('#design-library-audiobooks .library-card').count();
    state.booksAfterDelete = await page.evaluate(() => window.api.getLibrary().then(books => books.map(book => book.id)));
    state.deleteWorks = state.cardsAfterDelete === 1 && !state.booksAfterDelete.includes('audio-two');
  } catch (error) {
    state.stepError = error.message;
  } finally {
    await app.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }

  if (state.stepError) {
    console.error(JSON.stringify({ state, errors }, null, 2));
    process.exitCode = 1;
    return;
  }
  const assertions = {
    audioOnlyNavigation: JSON.stringify(state.navLabels) === JSON.stringify(['Listen now', 'Library']),
    legacyRealmPickerHidden: state.realmNavHidden === true,
    audiobookHomeCopy: state.homeHeading?.trim() === 'The Night Archive',
    sliderOnlyHome: state.homeShelfCount === 0 && state.homeHeaderCount === 0,
    autoHidesHomeNavigation: state.homeNavHiddenAtRest === true && state.homeNavRevealsAtTop === true,
    supportsThreeArtworkRoles: state.selectedBackgroundVisible === true
      && state.dedicatedSpineCount === 2
      && state.sideUsesSpineArtwork === true
      && JSON.stringify(state.artworkRoles) === JSON.stringify(['Book cover', 'Spine cover', 'Background image']),
    edgeToEdgeSlider: state.sliderCanvas.left === 0
      && state.sliderCanvas.right === 0
      && state.sliderCanvas.bottom === 0,
    mouseWheelNavigation: state.wheelUpTitle?.trim() === 'A Sea of Quiet Stars'
      && state.wheelDownTitle?.trim() === 'The Night Archive',
    frameDrivenCoverFlow: state.nativeScrollerStyles.overflowX === 'hidden'
      && state.nativeScrollerStyles.scrollSnapType === 'none',
    wheelDirectlyDrivesShelf: state.wheelMotionPosition > state.initialMotionPosition
      && state.wheelMotionPosition < 1,
    compactSpineCarousel: state.sliderVisible === true
      && state.sliderSpines >= 1
      && state.sliderFocusBox.width >= 220
      && state.sliderFocusBox.height >= 120
      && state.sliderFocusBox.height <= 450
      && state.nextSlideTitle?.trim() === 'A Sea of Quiet Stars',
    uniformPortraitSliderCover: Math.abs(state.sliderFocusBox.frameRatio - (2 / 3)) < .02
      && state.sliderFocusBox.objectFit === 'fill',
    homeCoverOpensPlayerDirectly: state.homeCoverOpensPlayer === true
      && state.playerBackReturnsHome === true,
    hiddenMediaUnreachable: state.hiddenMediaVisible === 0,
    supportsBothThemes: state.lightTheme === true && state.lightPlayColor === 'rgb(169, 46, 55)',
    opensAudiobookLibrary: state.libraryTitle?.trim() === 'Library' && state.cardCount === 2,
    exposesLocalImport: state.importVisible === true,
    completeImportStory: state.importStoryControls === 6 && state.directArtworkImport === true,
    workingBookMenu: state.menuActionsVisible === true,
    editsAuthor: state.authorEdited === 'Mara Vale Updated',
    libraryIsCarouselSource: state.titleEdited === 'The Night Archive Revised'
      && state.sliderReflectsLibraryTitle === true
      && state.sliderReflectsLibraryAuthor === true
      && state.sliderReflectsLibraryDescription === true,
    opensCoverEditor: state.coverEditorOpens === true,
    preservesFullCover: state.coverFit === 'contain'
      && state.coverFrame.width >= 150
      && state.coverFrame.width <= 165
      && Math.abs((state.coverFrame.width / state.coverFrame.height) - (2 / 3)) < 0.02,
    uniformCoverFrames: new Set(state.coverFrames || []).size === 1,
    standardListCards: state.listCardLayout?.display === 'grid'
      && state.listCardLayout.width >= 700
      && state.listCardLayout.height >= 145
      && state.listCardLayout.height <= 170
      && state.listCardLayout.coverWidth === 88
      && state.listCardLayout.coverHeight === 132
      && state.listCardLayout.titleSize >= 16
      && state.listCardLayout.actionsInside === true,
    exposesChapterSplitter: state.splitEntryVisible === true && JSON.stringify(state.splitMethods) === JSON.stringify(['Silence Only', 'Smart Scan (AI)', 'Known Count']),
    searchesAudiobooks: state.filteredCount === 1,
    opensPlayer: state.playerTitle?.trim() === 'THE NIGHT ARCHIVE REVISED',
    rendersChapters: state.chapters === 2,
    changesSpeed: state.speed === '1.25',
    exposesCorePlayerTools: state.playerTools === 3,
    deletesAudiobook: state.deleteWorks === true,
    doesNotForceMaximize: state.maximized === false,
    noRuntimeErrors: errors.length === 0,
  };
  console.log(JSON.stringify({ state, assertions, errors }, null, 2));
  if (!Object.values(assertions).every(Boolean)) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

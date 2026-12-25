const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-echo-'));
const launchEnv = { ...process.env, SANCTUM_TEST_USER_DATA: profile };
delete launchEnv.ELECTRON_RUN_AS_NODE;

function writeSilentWav(file, seconds = 12) {
  const sampleRate = 22050;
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

const chapterOne = path.join(profile, 'the-deep-01.wav');
const chapterTwo = path.join(profile, 'the-deep-02.wav');
const secondBook = path.join(profile, 'red-signal-01.wav');
writeSilentWav(chapterOne);
writeSilentWav(chapterTwo);
writeSilentWav(secondBook);

fs.writeFileSync(path.join(profile, 'sanctum-data.json'), JSON.stringify({
  books: {
    deep: {
      id: 'deep',
      title: 'The Deep Between Stars',
      author: 'Mara Vey',
      narrator: 'Elena Vale',
      addedAt: '2026-07-27T10:00:00.000Z',
      coverPath: path.join(root, 'assets', 'sanctum-keeper.png'),
      chapters: [
        { id: 0, title: 'The Signal Wakes', filename: 'the-deep-01.wav', filepath: chapterOne, duration: 12 },
        { id: 1, title: 'A Voice in the Dark', filename: 'the-deep-02.wav', filepath: chapterTwo, duration: 12 },
      ],
    },
    signal: {
      id: 'signal',
      title: 'Red Signal',
      author: 'Ivo Noct',
      narrator: 'Cassian Reed',
      addedAt: '2026-07-26T10:00:00.000Z',
      chapters: [
        { id: 0, title: 'Transmission One', filename: 'red-signal-01.wav', filepath: secondBook, duration: 12 },
      ],
    },
    ember: {
      id: 'ember',
      title: 'A Memory of Embers',
      author: 'Pierce Vale',
      narrator: 'Ari Lennox',
      addedAt: '2026-07-25T10:00:00.000Z',
      coverPath: path.join(root, 'sanctum-concept.png'),
      chapters: [
        { id: 0, title: 'Ashfall', filename: 'red-signal-01.wav', filepath: secondBook, duration: 12 },
      ],
    },
    nocturne: {
      id: 'nocturne',
      title: 'The Last Nocturne',
      author: 'N. Aster',
      narrator: 'Milo Thorne',
      addedAt: '2026-07-24T10:00:00.000Z',
      coverPath: path.join(root, 'sanctum-logo-archive.png'),
      chapters: [
        { id: 0, title: 'Night Opens', filename: 'red-signal-01.wav', filepath: secondBook, duration: 12 },
      ],
    },
  },
  playback: {
    deep: { chapterIndex: 0, position: 3, speed: 1 },
  },
  bookmarks: {
    deep: [{ id: 'mark-1', bookId: 'deep', chapterIndex: 0, position: 2, name: 'The first pulse' }],
  },
  cloudBooks: {},
  collections: {},
  manhwa: {},
}, null, 2));

(async () => {
  const errors = [];
  const app = await electron.launch({ args: ['.'], cwd: root, env: launchEnv });
  const page = await app.firstWindow();
  page.on('pageerror', error => errors.push(`page: ${error.message}`));
  page.on('requestfailed', request => errors.push(`request: ${request.url()} — ${request.failure()?.errorText}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  await page.setViewportSize({ width: 1598, height: 1009 });
  await page.waitForSelector('#sanctum-gateway:not(.hidden)');

  await page.click('.realm-tab[data-media="audiobooks"]');
  await page.waitForSelector('#echo-realm:not(.hidden)');
  await page.waitForSelector('.echo-volume');
  const collection = {
    books: await page.locator('.echo-volume').count(),
    title: await page.locator('#echo-title').textContent(),
    hardbackAsset: await page.locator('.echo-hardback-shell').first().evaluate(node =>
      getComputedStyle(node).backgroundImage.includes('echo-hardback-frame-v2.png')),
    hardbackAperture: await page.locator('.echo-volume-art').first().count(),
  };
  collection.signalShape = await page.locator('.echo-signal-bar').evaluateAll(nodes => {
    const amplitudes = nodes.map(node => Number(node.style.getPropertyValue('--signal-amplitude')));
    return {
      bars: amplitudes.length,
      distinct: new Set(amplitudes).size,
      minimum: Math.min(...amplitudes),
      maximum: Math.max(...amplitudes),
      quietBars: amplitudes.filter(value => value <= 10).length,
      peakBars: amplitudes.filter(value => value >= 70).length,
    };
  });
  collection.windowControlsPointerEvents = await page.locator('#window-controls').evaluate(node =>
    getComputedStyle(node).pointerEvents);
  await page.click('#btn-maximize');
  await page.waitForTimeout(180);
  collection.maximized = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.isMaximized());
  await page.click('#btn-maximize');
  await page.waitForTimeout(180);
  collection.restored = await app.evaluate(({ BrowserWindow }) =>
    !BrowserWindow.getAllWindows()[0]?.isMaximized());
  await page.click('#btn-minimize');
  await page.waitForTimeout(180);
  collection.minimized = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.isMinimized());
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.restore());
  await page.waitForTimeout(180);
  await page.screenshot({ path: path.join(profile, 'echo-collection.png'), fullPage: true });

  await page.setViewportSize({ width: 855, height: 639 });
  await page.locator('[data-echo-book="deep"]').click({ button: 'right' });
  await page.waitForSelector('#ctx-menu.echo-context-menu:not(.hidden)');
  await page.screenshot({ path: path.join(profile, 'echo-context-menu.png'), fullPage: true });
  collection.contextActions = await page.locator('#ctx-menu .ctx-item:not(.hidden)').allTextContents();
  collection.contextHasLegacyActions = await page.locator(
    '#ctx-transcribe:not(.hidden), #ctx-attach-epub:not(.hidden), #ctx-rate:not(.hidden)'
  ).count();
  await page.click('#ctx-rename');
  await page.fill('#rename-input', 'The Deep Between Stars — Echo');
  await page.click('#rename-save');
  await page.waitForFunction(() =>
    document.querySelector('#echo-selection-title')?.textContent?.includes('Echo'));
  collection.renamedTitle = await page.locator('#echo-selection-title').textContent();

  await page.locator('[data-echo-book="deep"]').click({ button: 'right' });
  await page.click('#ctx-split');
  await page.waitForSelector('#split-modal:not(.hidden)');
  collection.splitTitle = await page.locator('#split-title').textContent();
  await page.click('#split-cfg-cancel');
  await page.setViewportSize({ width: 1598, height: 1009 });

  await page.keyboard.press('Control+K');
  await page.fill('#echo-local-search-input', 'Elena Vale');
  await page.waitForTimeout(100);
  collection.searchResults = await page.locator('.echo-volume').count();
  await page.click('#echo-local-search-clear');

  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() =>
    !document.querySelector('[data-echo-book="deep"]')?.classList.contains('is-selected'));
  collection.deepSlotBefore = await page.locator('[data-echo-book="deep"]').getAttribute('data-echo-slot');
  await page.click('[data-echo-book="deep"]');
  await page.waitForFunction(() =>
    document.querySelector('[data-echo-book="deep"]')?.classList.contains('is-selected'));
  collection.deepSlotAfter = await page.locator('[data-echo-book="deep"]').getAttribute('data-echo-slot');
  collection.selectedTitle = await page.locator('#echo-selection-title').textContent();
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(profile, 'echo-collection-selected.png'), fullPage: true });
  await page.click('[data-echo-book="deep"]');
  await page.waitForSelector('#echo-player:not(.hidden)');
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(profile, 'echo-player.png'), fullPage: true });

  const player = {
    title: await page.locator('#echo-player-book-title').textContent(),
    chapter: await page.locator('#echo-player-chapter-title').textContent(),
    chapterRailRemoved: await page.locator('#echo-chapter-rail').count() === 0,
    expandButtonRemoved: await page.locator('#echo-expand').count() === 0,
    waveformBars: await page.locator('.echo-wave-bar').count(),
  };
  player.waveformShape = await page.locator('.echo-wave-bar').evaluateAll(nodes => {
    const amplitudes = nodes.map(node => Number(node.style.getPropertyValue('--wave-amplitude')));
    return {
      distinct: new Set(amplitudes).size,
      minimum: Math.min(...amplitudes),
      maximum: Math.max(...amplitudes),
      quietBars: amplitudes.filter(value => value <= 10).length,
      peakBars: amplitudes.filter(value => value >= 70).length,
    };
  });
  player.waveformClip = await page.locator('.echo-wave-bar').first().evaluate(node =>
    getComputedStyle(node).clipPath);
  player.inlineChapters = await page.locator('[data-echo-sequence-chapter]').count();
  await page.click('[data-echo-sequence-chapter="1"]');
  await page.waitForFunction(() =>
    document.querySelector('#echo-player-chapter-title')?.textContent === 'A Voice in the Dark');
  player.selectedInlineChapter = await page.locator('#echo-player-chapter-title').textContent();
  await page.click('[data-echo-sequence-chapter="0"]');
  await page.waitForFunction(() =>
    document.querySelector('#echo-player-chapter-title')?.textContent === 'The Signal Wakes');
  await page.click('#echo-chapters-toggle');
  player.chapterRows = await page.locator('.echo-chapter-item').count();
  await page.click('#echo-chapters-close');
  await page.selectOption('#echo-speed', '1.5');
  player.speed = await page.locator('#echo-speed').inputValue();
  await page.click('#echo-markers-toggle');
  player.markerRows = await page.locator('.echo-marker-item').count();
  await page.click('#echo-markers-close');
  await page.click('#echo-sleep-toggle');
  await page.click('[data-echo-sleep="15"]');
  player.sleepActive = await page.locator('#echo-sleep-active').isVisible();
  await page.click('#echo-sleep-cancel');
  await page.click('#echo-sleep-close');
  await page.click('#echo-focus-toggle');
  player.focus = await page.locator('#echo-player').evaluate(node => node.classList.contains('echo-focus'));
  await page.keyboard.press('f');
  await page.click('#echo-player-back');
  await page.waitForSelector('#echo-realm:not(.hidden)');

  await app.close();
  const saved = JSON.parse(fs.readFileSync(path.join(profile, 'sanctum-data.json'), 'utf8')).playback.deep;
  const reopened = await electron.launch({ args: ['.'], cwd: root, env: launchEnv });
  const secondPage = await reopened.firstWindow();
  await secondPage.waitForSelector('#sanctum-gateway:not(.hidden)');
  await secondPage.click('.realm-tab[data-media="audiobooks"]');
  await secondPage.waitForSelector('#echo-realm:not(.hidden)');
  await secondPage.click('[data-echo-book="deep"]');
  await secondPage.waitForFunction(() =>
    document.querySelector('[data-echo-book="deep"]')?.classList.contains('is-selected'));
  await secondPage.click('[data-echo-book="deep"]');
  await secondPage.waitForSelector('#echo-player:not(.hidden)');
  await secondPage.waitForTimeout(250);
  const persistence = {
    storedPosition: saved.position,
    storedSpeed: saved.speed,
    reopenedSpeed: await secondPage.locator('#echo-speed').inputValue(),
    reopenedTime: await secondPage.locator('#echo-current-time').textContent(),
  };
  await secondPage.click('#echo-player-back');
  await secondPage.waitForSelector('#echo-realm:not(.hidden)');
  const closed = secondPage.waitForEvent('close');
  await secondPage.click('#btn-close');
  await closed;
  persistence.closeWorked = secondPage.isClosed();

  console.log(JSON.stringify({
    collection,
    player,
    persistence,
    errors,
    screenshots: {
      collection: path.join(profile, 'echo-collection.png'),
      collectionSelected: path.join(profile, 'echo-collection-selected.png'),
      contextMenu: path.join(profile, 'echo-context-menu.png'),
      player: path.join(profile, 'echo-player.png'),
    },
  }, null, 2));
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

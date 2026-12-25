const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-ethereal-echo-'));
const launchEnv = { ...process.env, SANCTUM_TEST_USER_DATA: profile };
delete launchEnv.ELECTRON_RUN_AS_NODE;

function writeSilentWav(file, seconds = 3) {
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

function coverSvg(title, author, from, to, mark) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900" viewBox="0 0 600 900">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>
      <radialGradient id="r"><stop stop-color="#eaf0f7" stop-opacity=".5"/><stop offset="1" stop-color="#eaf0f7" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="600" height="900" fill="url(#g)"/>
    <circle cx="310" cy="390" r="260" fill="url(#r)"/>
    <path d="M70 670 C180 420 400 320 535 95 M20 520 C200 530 390 390 585 240" fill="none" stroke="#eaf0f7" stroke-opacity=".34" stroke-width="3"/>
    <text x="48" y="92" fill="#eaf0f7" font-family="Georgia" font-size="30" letter-spacing="8">${mark}</text>
    <text x="48" y="690" fill="#fff" font-family="Georgia" font-size="58">${title}</text>
    <text x="50" y="742" fill="#eaf0f7" font-family="Arial" font-size="20" letter-spacing="5">${author}</text>
  </svg>`;
}

const wav = path.join(profile, 'chapter.wav');
writeSilentWav(wav);
const records = [
  ['Aster', 'Blue Hours', 'Mira Vale', '#061a42', '#4a90c7', '01'],
  ['Crown', 'Glass Crown', 'E. Rime', '#1f315b', '#8ab7dc', '02'],
  ['Orbit', 'White Orbit', 'S. North', '#0a3d69', '#9bc6e5', '03'],
  ['Tempest', 'A Quiet Tempest', 'Noa Rivers', '#15365f', '#2d75ad', '04'],
  ['Wake', 'The Wake', 'Ivo Linn', '#062654', '#7fade0', '05'],
];
const books = {};
records.forEach(([id, title, author, from, to, mark], index) => {
  const coverPath = path.join(profile, `${id}.svg`);
  fs.writeFileSync(coverPath, coverSvg(title, author, from, to, mark));
  books[id] = {
    id,
    title,
    author,
    narrator: author,
    addedAt: new Date(Date.UTC(2026, 6, 28 - index)).toISOString(),
    coverPath,
    chapters: [
      { id: 0, title: 'First movement', filename: 'chapter.wav', filepath: wav, duration: 3 },
      { id: 1, title: 'Second movement', filename: 'chapter.wav', filepath: wav, duration: 3 },
    ],
    playback: { chapterIndex: index % 2, position: 1, speed: 1 },
  };
});

fs.writeFileSync(path.join(profile, 'sanctum-data.json'), JSON.stringify({
  books,
  playback: {},
  bookmarks: {},
  cloudBooks: {},
  collections: {},
  manhwa: {},
  screens: {},
  screenPlayback: {},
}, null, 2));

(async () => {
  const errors = [];
  const state = {};
  const app = await electron.launch({ args: [root], env: launchEnv });
  const page = await app.firstWindow();
  page.on('pageerror', error => errors.push(`page: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForSelector('#sanctum-gateway:not(.hidden)');
    await page.click('#gateway-theme-toggle');
    await page.click('.realm-tab[data-media="audiobooks"]');
    await page.waitForSelector('#echo-realm:not(.hidden)');
    await page.waitForSelector('.echo-volume.is-selected');
    await page.waitForTimeout(700);

    const selected = page.locator('.echo-volume.is-selected');
    const side = page.locator('.echo-volume[data-echo-slot="1"]');
    state.theme = await page.locator('html').evaluate(node =>
      node.classList.contains('sanctum-theme-ethereal'));
    state.cards = await page.locator('.echo-volume').count();
    state.selectedWidth = (await selected.boundingBox())?.width || 0;
    state.sideWidth = (await side.boundingBox())?.width || 0;
    state.shellHidden = await selected.locator('.echo-hardback-shell').evaluate(node =>
      getComputedStyle(node).display === 'none');
    state.coverRadius = parseFloat(await selected.locator('.echo-volume-cover').evaluate(node =>
      getComputedStyle(node).borderRadius));
    state.dockDisplay = await page.locator('#echo-selection').evaluate(node =>
      getComputedStyle(node).display);
    state.backdrop = await page.locator('.echo-stage').evaluate(node =>
      getComputedStyle(node, '::before').backgroundImage);
    state.titleBefore = await page.locator('#echo-selection-title').textContent();
    await page.click('#echo-selection-next');
    await page.waitForTimeout(620);
    state.titleAfter = await page.locator('#echo-selection-title').textContent();
    await page.screenshot({ path: path.join(root, 'sanctum-ethereal-echo-smoke.png'), fullPage: true });
    await page.click('#echo-selection-listen');
    await page.waitForSelector('#echo-player:not(.hidden)');
    await page.waitForTimeout(500);
    state.playerOpened = true;
    state.playerMaximized = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.isMaximized());
    state.redundantControlsRemoved = await page.locator('#echo-chapter-rail, #echo-expand').count() === 0;
    state.playerAccent = await page.locator('#echo-player').evaluate(node =>
      getComputedStyle(node).getPropertyValue('--echo-red').trim());
    state.playerCoverRadius = parseFloat(await page.locator('#echo-player-cover').evaluate(node =>
      getComputedStyle(node).borderRadius));
    state.playerConsoleBlur = await page.locator('.echo-signal-console').evaluate(node =>
      getComputedStyle(node).backdropFilter);
    state.playerAtmosphere = await page.locator('#echo-player').evaluate(node =>
      getComputedStyle(node, '::before').backgroundImage);
    const playerViewportWidth = await page.evaluate(() => window.innerWidth);
    const playerCoverBox = await page.locator('#echo-player-cover').boundingBox();
    const playerConsoleBox = await page.locator('.echo-signal-console').boundingBox();
    state.playerUsesWindow = {
      viewportWidth: playerViewportWidth,
      coverLeft: playerCoverBox?.x,
      consoleRight: playerConsoleBox ? playerConsoleBox.x + playerConsoleBox.width : 0,
      consoleWidth: playerConsoleBox?.width,
    };
    await page.screenshot({ path: path.join(root, 'sanctum-ethereal-echo-player-smoke.png'), fullPage: true });
  } catch (error) {
    state.stepError = error.message;
  } finally {
    await app.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }

  const assertions = {
    etherealTheme: state.theme === true,
    rendersFiveCovers: state.cards === 5,
    selectedHasDepth: state.selectedWidth > state.sideWidth * 1.35,
    removesHardbackFrame: state.shellHidden === true,
    roundsCovers: state.coverRadius >= 12,
    rendersGlassDock: state.dockDisplay === 'grid',
    selectedCoverDrivesAtmosphere: state.backdrop && state.backdrop !== 'none',
    dockNavigationWorks: state.titleBefore && state.titleAfter && state.titleBefore !== state.titleAfter,
    dockOpensPlayer: state.playerOpened === true,
    playerUsesEtherealAccent: state.playerAccent === '#2265a2',
    playerExpandsWindow: state.playerMaximized === true,
    removesRedundantPlayerControls: state.redundantControlsRemoved === true,
    playerUsesFloatingCover: state.playerCoverRadius >= 15,
    playerUsesGlassConsole: state.playerConsoleBlur && state.playerConsoleBlur !== 'none',
    playerUsesCoverAtmosphere: state.playerAtmosphere && state.playerAtmosphere !== 'none',
    playerFillsWithoutClipping: state.playerUsesWindow?.coverLeft >= 0
      && state.playerUsesWindow?.consoleRight <= state.playerUsesWindow?.viewportWidth
      && state.playerUsesWindow?.consoleWidth > state.playerUsesWindow?.viewportWidth * .5,
    noRuntimeErrors: errors.length === 0,
  };
  console.log(JSON.stringify({ state, assertions, errors }, null, 2));
  if (!Object.values(assertions).every(Boolean)) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

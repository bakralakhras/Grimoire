const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

(async () => {
  const root = path.resolve(__dirname, '..');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-dedup-'));
  const sharedFolder = path.join(profile, 'Golden Son');
  fs.mkdirSync(sharedFolder, { recursive: true });
  const books = {};
  for (let index = 0; index < 4; index += 1) {
    const id = `duplicate-${index}`;
    books[id] = {
      id,
      title: 'Golden Son',
      folderPath: sharedFolder,
      chapters: [{ id: 0, title: 'Chapter 1', filepath: path.join(sharedFolder, '01.mp3') }],
      chapterCount: 1,
      addedAt: new Date(2026, 0, index + 1).toISOString(),
    };
  }
  fs.writeFileSync(path.join(profile, 'sanctum-data.json'), JSON.stringify({
    books,
    playback: { 'duplicate-3': { chapterIndex: 1, position: 42, updatedAt: '2026-08-01T00:00:00.000Z' } },
    bookmarks: {}, cloudBooks: {}, collections: {}, manhwa: {}, screens: {}, screenPlayback: {},
  }));
  const env = { ...process.env, SANCTUM_TEST_USER_DATA: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  let app;
  try {
    app = await electron.launch({ args: ['.'], cwd: root, env });
    const page = await app.firstWindow();
    await page.waitForFunction(() => Boolean(window.api?.getLibrary));
    const result = await page.evaluate(() => window.api.getLibrary());
    const state = { count: result.length, id: result[0]?.id, playback: result[0]?.playback };
    console.log(JSON.stringify(state, null, 2));
    if (state.count !== 1 || state.playback?.position !== 42) process.exitCode = 1;
  } finally {
    try { await app?.close(); } catch {}
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const realProfile = path.join(process.env.APPDATA, 'sanctum');
const sourceData = path.join(realProfile, 'sanctum-data.json');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-coverflow-inspect-'));
const launchEnv = { ...process.env, SANCTUM_TEST_USER_DATA: profile };
delete launchEnv.ELECTRON_RUN_AS_NODE;

fs.copyFileSync(sourceData, path.join(profile, 'sanctum-data.json'));

(async () => {
  const app = await electron.launch({ args: [root], env: launchEnv });
  const page = await app.firstWindow();
  const frames = [];

  const capture = async (name, screenshot = false) => {
    const snapshot = await page.locator('#design-audio-home').evaluate((host) => {
      const scroller = host.querySelector('.audio-coverflow-scroll');
      const viewportCenter = scroller.getBoundingClientRect().left + (scroller.clientWidth / 2);
      return {
        scrollLeft: Number(scroller.scrollLeft.toFixed(2)),
        motionPosition: Number(scroller.dataset.motionPosition || 0),
        selected: host.querySelector('.audio-slider-caption h2')?.textContent?.trim(),
        cards: [...host.querySelectorAll('.audio-coverflow-item')].map((item) => {
          const card = item.querySelector('.audio-coverflow-card');
          const box = card.getBoundingClientRect();
          const style = getComputedStyle(card);
          return {
            title: item.getAttribute('aria-label')?.replace(/^Focus /, ''),
            centerOffset: Math.round((box.left + box.width / 2) - viewportCenter),
            width: Math.round(box.width),
            height: Math.round(box.height),
            opacity: Number(Number(style.opacity).toFixed(2)),
            clipPath: style.clipPath,
            transform: style.transform,
          };
        }),
      };
    });
    frames.push({ name, ...snapshot });
    if (screenshot) await page.screenshot({ path: path.join(root, `sanctum-coverflow-${name}.png`), fullPage: true });
  };

  try {
    await page.setViewportSize({ width: 1900, height: 1040 });
    await page.waitForSelector('#design-audio-home .audio-coverflow-item');
    const requestedSlide = Math.max(0, Number(process.env.SANCTUM_INSPECT_SLIDE || 0));
    for (let index = 0; index < requestedSlide; index += 1) {
      await page.click('#design-audio-home [data-home-next]');
      await page.waitForTimeout(360);
    }
    await page.waitForTimeout(300);
    await page.locator('#design-audio-home .audio-archive-slider').hover();
    await capture('inspect-00-rest', true);
    for (let index = 1; index <= 6; index += 1) {
      await page.mouse.wheel(0, -15);
      await page.waitForTimeout(24);
      await capture(`inspect-0${index}-drag`);
    }
    await page.waitForTimeout(45);
    await capture('inspect-07-gesture', true);
    await page.waitForTimeout(180);
    await capture('inspect-08-snap');
    await page.waitForTimeout(320);
    await capture('inspect-09-rest', true);
    process.stdout.write(`${JSON.stringify(frames, null, 2)}\n`);
  } finally {
    await app.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

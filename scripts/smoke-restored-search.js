const { _electron: electron } = require('playwright');
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Live provider check; use a temporary library and download only one chapter.
(async () => {
  const env = { ...process.env, SANCTUM_TEST_USER_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-search-')), SANCTUM_TEST_DEFER_NOVEL_IMPORT: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [path.resolve(__dirname, '..')], env });
  try {
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.waitForSelector('#design-nav');
    await page.locator('[data-nav="books"]').click();
    await page.locator('#archive-find-novel').click();
    await page.locator('#novel-query').fill('Lord of the Mysteries');
    await page.locator('#novel-query').press('Enter');
    await page.locator('#novel-results .novel-result').first().waitFor({ timeout: 40_000 });
    console.log('Book search results:', await page.locator('#novel-results .novel-result').count());
    const result = await page.evaluate(() => api.novelSearch.search({ query: 'Lord of the Mysteries' }));
    assert(!result.error, result.error);
    const book = result.results.find(item => item.title === 'Lord of the Mysteries');
    assert(book);
    const job = await page.evaluate(book => api.novelSearch.download({
      title: book.title, url: book.sources[0].url, provider: book.sources[0].provider, mode: 'first', count: 1,
    }), book);
    assert(!job.error, job.error);
    let completed;
    for (let attempt = 0; attempt < 120; attempt++) {
      const jobs = await page.evaluate(() => api.novelSearch.jobs());
      const current = jobs.find(item => item.jobId === job.jobId);
      assert(current?.status !== 'failed', current?.error);
      if (current?.status === 'completed') { completed = current; break; }
      await page.waitForTimeout(1000);
    }
    assert(completed, 'One-chapter EPUB did not complete');
    console.log('One-chapter EPUB completed and validated');
    await page.locator('#novel-search-close').click();
    await page.locator('[data-nav="manhwa"]').click();
    await page.locator('#manhwa-acquire').click();
    await page.locator('#manhwa-query').fill('Solo Leveling');
    await page.locator('#manhwa-query').press('Enter');
    await page.locator('#manhwa-results .novel-result').first().waitFor({ timeout: 40_000 }).catch(async error => {
      throw new Error(`${error.message}\n${await page.locator('#manhwa-search-error').textContent()}`);
    });
    console.log('Manhwa search results:', await page.locator('#manhwa-results .novel-result').count());
    assert.deepEqual(errors, []);
  } finally {
    await app.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

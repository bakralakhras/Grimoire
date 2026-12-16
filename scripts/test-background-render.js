const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const { renderBackground } = require('../src/main/background-render');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-render-'));
  const source = path.join(dir, 'source.png');
  const output = path.join(dir, 'output.png');
  try {
    await sharp(Buffer.from('<svg width="1024" height="576"><rect width="1024" height="576" fill="#343e55"/><path d="M100 400L900 100M100 100L900 400" stroke="#bac6dc" stroke-width="3"/></svg>')).png().toFile(source);
    const original = fs.readFileSync(source);
    const base = { fit: 'cover', rotation: 0, x: 50, y: 50, screenWidth: 1024 };
    const results = {};
    for (const detail of ['soft', 'natural', 'crisp']) {
      const dimensions = await renderBackground(source, output, { ...base, quality: '2x', detail });
      assert.equal(dimensions.width, 2048);
      assert.equal(dimensions.height, 1152);
      assert.equal(dimensions.scale, 2);
      results[detail] = await sharp(output).raw().toBuffer();
    }
    assert(!results.soft.equals(results.natural), 'Natural finish should improve enlarged edges');
    assert(!results.natural.equals(results.crisp), 'Crisp finish should be distinct');
    const dimensions = await renderBackground(source, output, { ...base, quality: '4x' });
    assert.equal(dimensions.width, 4096);
    assert.equal(dimensions.height, 2304);
    assert(original.equals(fs.readFileSync(source)), 'Original upload must stay untouched');
    // Very tall images must crop before resizing; discarded pixels need no huge intermediate.
    await sharp({ create: { width: 100, height: 12000, channels: 3, background: '#334455' } }).png().toFile(source);
    await renderBackground(source, output, { ...base, quality: 'auto' });
    assert.equal((await sharp(output).metadata()).width, 1920);
    console.log('2x/4x sizing, distinct detail finishes, original preservation, and tall-image cropping passed.');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });

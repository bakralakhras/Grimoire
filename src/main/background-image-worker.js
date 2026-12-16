'use strict';

const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const sharp = require('sharp');
const { extractPalette } = require('./image-palette');

const MAX_BYTES = 50 * 1024 * 1024;
const MAX_PIXELS = 48 * 1024 * 1024;
const MAX_EDGE = 16384;

function rasterFormat(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

async function prepareImage({ source, asset, backdrop, theme, quality, detail, rotation }) {
  sharp.cache({ memory: 32, files: 0, items: 16 });
  sharp.concurrency(2);
  const stat = await fs.promises.lstat(source);
  if (!stat.isFile() || stat.isSymbolicLink() || !stat.size || stat.size > MAX_BYTES) throw new Error('Choose an image smaller than 50 MB.');
  const file = await fs.promises.open(source, 'r');
  const header = Buffer.alloc(12);
  try { await file.read(header, 0, header.length, 0); } finally { await file.close(); }
  const format = rasterFormat(header);
  if (!format) throw new Error('This image could not be opened. Choose a JPG, PNG, or WebP image.');
  const open = () => sharp(source, { failOn: 'warning', limitInputPixels: MAX_PIXELS, animated: false }).timeout({ seconds: 20 });
  const metadata = await open().metadata();
  if (metadata.format !== format || (metadata.pages || 1) !== 1) throw new Error('Choose a still JPG, PNG, or WebP image. Animated images are not supported.');
  if (!metadata.width || !metadata.height || Math.max(metadata.width, metadata.height) > MAX_EDGE) throw new Error('Choose an image with dimensions no larger than 16,384 pixels.');
  let width = metadata.width, height = metadata.height;
  if ((metadata.orientation || 1) >= 5) [width, height] = [height, width];
  if (rotation % 180) [width, height] = [height, width];
  const longEdge = Math.max(width, height);
  const requested = quality === '4k' ? Math.max(longEdge, 3840) : quality === '2x' ? longEdge * 2 : quality === '4x' ? longEdge * 4 : longEdge;
  const scale = Math.max(1, Math.min(requested / longEdge, 8192 / longEdge, Math.sqrt(MAX_PIXELS / (width * height))));
  let pipeline = open().autoOrient().rotate(rotation).withIccProfile('srgb');
  if (scale > 1) {
    pipeline = pipeline.resize(Math.round(width * scale), Math.round(height * scale), { kernel: sharp.kernel.lanczos3 });
    if (detail !== 'soft') pipeline = pipeline.sharpen(detail === 'crisp'
      ? { sigma: .8, m1: .6, m2: 1.5, x1: 2, y2: 6, y3: 10 }
      : { sigma: .55, m1: .3, m2: .8, x1: 2, y2: 3, y3: 6 });
  }
  // This is a full image, never a baked crop. CSS frames the same pixels in
  // Home and the editor at every aspect ratio and display scale.
  const info = await pipeline.png({ compressionLevel: 6 }).toFile(asset);
  const fill = await sharp(asset, { limitInputPixels: MAX_PIXELS }).resize({ width: 640, height: 640, fit: 'inside', withoutEnlargement: true })
    .blur(18).modulate({ brightness: .65 }).png().timeout({ seconds: 20 }).toFile(backdrop);
  const rgba = await sharp(asset, { limitInputPixels: MAX_PIXELS }).resize(80, 80, { fit: 'cover' }).ensureAlpha().raw().toBuffer();
  for (let offset = 0; offset < rgba.length; offset += 4) [rgba[offset], rgba[offset + 2]] = [rgba[offset + 2], rgba[offset]];
  return { sourceWidth: width, sourceHeight: height, width: info.width, height: info.height, scale: info.width / width, assetBytes: info.size, backdropBytes: fill.size, palette: extractPalette(rgba, theme) };
}

if (parentPort) prepareImage(workerData).then(result => parentPort.postMessage({ result })).catch(error => {
  const message = /pixel limit/i.test(error.message) ? 'Choose an image smaller than 48 megapixels.'
    : /^(Choose |This image could not be opened)/.test(error.message) ? error.message
    : 'This image could not be opened. Choose a valid JPG, PNG, or WebP image.';
  parentPort.postMessage({ error: message });
});

module.exports = { rasterFormat, MAX_BYTES, MAX_PIXELS, prepareImage };

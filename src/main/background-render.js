'use strict';
const sharp = require('sharp');

// Always render from the untouched upload; never enlarge a previous render.
async function renderBackground(input, output, { fit, rotation, x, y, quality, detail = 'natural', screenWidth = 1920 }) {
  const image = await sharp(input).autoOrient().rotate(rotation).png().toBuffer();
  const source = await sharp(image).metadata();
  const nativeWidth = (fit === 'landscape' ? Math.max : Math.min)(source.width, source.height * 16 / 9);
  const requested = quality === '4k' ? 3840 : quality === '2x' ? nativeWidth * 2 : quality === '4x' ? nativeWidth * 4 : 1920;
  // Bound generated textures and intermediate memory, including very tall uploads.
  const width = Math.min(7680, Math.ceil(Math.max(nativeWidth, screenWidth, requested) / 16) * 16);
  const height = width * 9 / 16;
  const resize = { kernel: sharp.kernel.lanczos3 };
  const finish = (pipeline, scale) => {
    if (scale <= 1 || detail === 'soft') return pipeline;
    // Limit haloing: stronger settings affect fine edges rather than broad contrast.
    return pipeline.sharpen(detail === 'crisp'
      ? { sigma: .8, m1: .6, m2: 1.5, x1: 2, y2: 6, y3: 10 }
      : { sigma: .55, m1: .3, m2: .8, x1: 2, y2: 3, y3: 6 });
  };
  if (fit === 'landscape') {
    const background = await sharp(image).resize(width, height, { ...resize, fit: 'cover' }).blur(28 * width / 1920).modulate({ brightness: .65 }).png().toBuffer();
    const scale = Math.min(width / source.width, height / source.height);
    const foreground = await finish(sharp(image).resize(width, height, { ...resize, fit: 'inside' }), scale).png().toBuffer();
    const dimensions = await sharp(foreground).metadata();
    await sharp(background).composite([{ input: foreground, left: Math.round((width - dimensions.width) * x / 100), top: Math.round((height - dimensions.height) * y / 100) }]).png().toFile(output);
  } else {
    const cropWidth = Math.max(1, Math.min(source.width, Math.round(source.height * 16 / 9)));
    const cropHeight = Math.max(1, Math.min(source.height, Math.round(source.width * 9 / 16)));
    const crop = { left: Math.round((source.width - cropWidth) * x / 100), top: Math.round((source.height - cropHeight) * y / 100), width: cropWidth, height: cropHeight };
    await finish(sharp(image).extract(crop).resize(width, height, resize), width / cropWidth).png().toFile(output);
  }
  return { width, height, sourceWidth: source.width, sourceHeight: source.height, scale: width / nativeWidth };
}

module.exports = { renderBackground };

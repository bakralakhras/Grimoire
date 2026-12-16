const assert = require('assert/strict');
const { extractPalette, contrast, hsl } = require('../src/main/image-palette');
const decode = hex => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
function bitmap(colors) {
  return Buffer.from(colors.flatMap(([r, g, b, count = 100]) => Array.from({ length: count }, () => [b, g, r, 255]).flat()));
}
const samples = [
  bitmap([[20, 110, 55, 800], [30, 70, 180, 200]]),
  bitmap([[245, 210, 35]]), bitmap([[0, 0, 0]]), bitmap([[255, 255, 255]]),
  Buffer.alloc(400),
];
for (let r = 0; r <= 255; r += 51) for (let g = 0; g <= 255; g += 51) for (let b = 0; b <= 255; b += 51) samples.push(bitmap([[r, g, b, 1]]));
for (const theme of ['nocturne', 'ethereal']) {
  for (const sample of samples) {
    const { tokens } = extractPalette(sample, theme);
    const color = name => decode(tokens['--design-' + name]);
    assert(contrast(color('ink'), color('surface')) >= 4.5, 'Body text contrast');
    assert(contrast(color('muted'), color('surface')) >= 4.5, 'Secondary text contrast');
    assert(contrast(color('accent-ink'), color('accent')) >= 4.5, 'Button contrast');
    assert(contrast(color('brass'), color('raised')) >= 4.5, 'Highlight contrast');
  }
}
const area = extractPalette(samples[0]).tokens;
assert(hsl(decode(area['--design-bg']))[0] > 100 && hsl(decode(area['--design-bg']))[0] < 170, 'Largest region should tint surfaces green');
const gold = extractPalette(samples[1]).tokens;
const goldHue = hsl(decode(gold['--design-brass']))[0];
assert(goldHue >= 35 && goldHue <= 65, 'Gold artwork must retain its gold hue');
const gray = extractPalette(bitmap([[120,120,120]])).tokens;
assert.equal(hsl(decode(gray['--design-brass']))[1], 0, 'Gray artwork must not receive an invented red accent');
console.log('Area weighting, 442 palette contrast checks, faithful gold hues, and neutral grayscale passed.');

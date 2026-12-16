'use strict';

function hsl(rgb) {
  const [r, g, b] = rgb.map(value => value / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  const lightness = (max + min) / 2;
  let hue = 0;
  if (delta) hue = max === r ? ((g - b) / delta + 6) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return [hue * 60, delta ? delta / (1 - Math.abs(2 * lightness - 1)) : 0, lightness];
}

function rgb(hue, saturation, lightness) {
  const a = saturation * Math.min(lightness, 1 - lightness);
  return [0, 8, 4].map(n => {
    const k = (n + hue / 30) % 12;
    return Math.round(255 * (lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  });
}
const hex = values => '#' + values.map(value => value.toString(16).padStart(2, '0')).join('');
function luminance(values) {
  const linear = values.map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  return linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722;
}
function contrast(a, b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}

// NativeImage bitmap bytes use BGRA. Quantize by area, then merge nearby bins
// so a broad region wins over small isolated details and compression noise.
function extractPalette(bitmap, theme = 'nocturne') {
  const bins = new Map();
  for (let offset = 0; offset + 3 < bitmap.length; offset += 4) {
    if (bitmap[offset + 3] < 128) continue;
    const values = [bitmap[offset + 2], bitmap[offset + 1], bitmap[offset]];
    const key = values.map(value => value >> 4).join(',');
    const bin = bins.get(key) || { count: 0, sum: [0, 0, 0] };
    bin.count++;
    values.forEach((value, index) => bin.sum[index] += value);
    bins.set(key, bin);
  }
  const clusters = [];
  for (const bin of [...bins.values()].sort((a, b) => b.count - a.count)) {
    const color = bin.sum.map(value => value / bin.count);
    const nearest = clusters.find(cluster => Math.hypot(...color.map((value, i) => value - cluster.color[i])) < 52);
    if (nearest) {
      nearest.color = nearest.color.map((value, i) => (value * nearest.count + color[i] * bin.count) / (nearest.count + bin.count));
      nearest.count += bin.count;
    } else clusters.push({ color, count: bin.count });
  }
  clusters.sort((a, b) => b.count - a.count);
  const light = theme === 'ethereal';
  const meaningful = clusters.filter(cluster => {
    const [, saturation, value] = hsl(cluster.color);
    return saturation > .15 && value > .07 && value < .93;
  });
  const base = hsl((meaningful[0] || clusters[0])?.color || [128, 128, 128]);
  const accentSource = [...meaningful].sort((a, b) => {
    const score = cluster => cluster.count * (.5 + hsl(cluster.color)[1]);
    return score(b) - score(a);
  })[0];
  const accentHsl = accentSource ? hsl(accentSource.color) : base;
  const hue = base[0];
  const accentHue = accentHsl[0];
  const saturation = Math.min(.28, base[1] * .3);
  const saturationAccent = Math.min(.85, accentHsl[1]);
  const background = rgb(hue, saturation, light ? .96 : .065);
  const surface = rgb(hue, saturation, light ? .985 : .105);
  const raised = rgb(hue, saturation, light ? .91 : .15);
  const ink = rgb(hue, Math.min(.18, base[1]), light ? .13 : .93);
  let mutedLevel = light ? .37 : .65;
  let muted = rgb(hue, Math.min(.1, base[1]), mutedLevel);
  while (contrast(muted, surface) < 4.5) {
    mutedLevel += light ? -.01 : .01;
    muted = rgb(hue, Math.min(.1, base[1]), mutedLevel);
  }
  let accentLevel = .43;
  let accent = rgb(accentHue, saturationAccent, accentLevel);
  while (contrast(accent, [255, 255, 255]) < 4.5) {
    accentLevel -= .01;
    accent = rgb(accentHue, saturationAccent, accentLevel);
  }
  let highlightLevel = light ? accentLevel : .7;
  let highlight = rgb(accentHue, saturationAccent, highlightLevel);
  while (contrast(highlight, raised) < 4.5) {
    highlightLevel += light ? -.01 : .01;
    highlight = rgb(accentHue, saturationAccent, highlightLevel);
  }
  const secondary = hsl((meaningful[1] || meaningful[0] || clusters[0])?.color || [128,128,128]);
  const shade = rgb(secondary[0], Math.min(.35, secondary[1] * .4), light ? .88 : .12);
  const tokens = {
    '--design-bg': hex(background), '--design-surface': hex(surface), '--design-raised': hex(raised),
    '--design-ink': hex(ink), '--design-muted': hex(muted), '--design-line': hex(rgb(hue, Math.min(.12, base[1]), light ? .78 : .25)),
    '--design-accent': hex(accent), '--design-accent-ink': '#ffffff', '--design-brass': hex(highlight),
    '--theme-accent-rgb': highlight.join(','), '--theme-bg-rgb': background.join(','), '--theme-shade-rgb': shade.join(','),
  };
  return { version: 2, tokens, dominant: clusters.slice(0, 5).map(cluster => hex(cluster.color.map(Math.round))) };
}

module.exports = { extractPalette, contrast, hsl };

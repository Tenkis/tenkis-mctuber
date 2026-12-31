// Capes. The pictures here are made up by us; others come from a file or from the
// player's own Minecraft account.
import { pen } from './pen.js';

export const CAPE_NAMES = ['none', 'plain', 'grass', 'royal', 'night', 'file'];

const noise = (x, y) => {
  const n = Math.sin(x * 12.9898 + y * 78.233 + 7.1) * 43758.5453;
  return n - Math.floor(n);
};
const from = (list, x, y) => list[Math.floor(noise(x, y) * list.length)];
const GREEN = ['#6dbb45', '#7bc94f', '#5faa3b', '#74c24a'];
const EARTH = ['#8a5a3b', '#7a4e33', '#9b6a47', '#6c442d'];
const STARS = { '2,3': 1, '7,2': 1, '5,6': 1, '1,9': 1, '8,8': 1, '4,11': 1, '7,13': 1, '2,14': 1 };

// The side everybody sees, 10 x 16.
const DESIGNS = {
  plain: (x, y, color) => (noise(x, y) > 0.5 ? color : mixed(color, '#000000', 0.07)),
  grass: (x, y) => (y < 4 + Math.floor(noise(x, 0) * 3) ? from(GREEN, x, y) : from(EARTH, x, y)),
  royal: (x, y) => (x === 0 || x === 9 || y === 0 || y === 15 ? (noise(x, y) > 0.5 ? '#f0c04a' : '#dca636') : (x + y) % 4 === 0 && (x - y + 16) % 4 === 0 ? '#e2b144' : noise(x, y) > 0.5 ? '#a3222e' : '#93202a'),
  night: (x, y) => ((x === 6 || x === 7) && y > 3 && y < 7 && !(x === 6 && y === 4) ? '#f4ecc2' : STARS[`${x},${y}`] ? '#dfe8ff' : mixed('#1b2350', '#4a2f7a', y / 15)),
};

function mixed(a, b, t) {
  const [x, y] = [a, b].map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
  return `#${x.map((n, i) => Math.round(n + (y[i] - n) * t).toString(16).padStart(2, '0')).join('')}`;
}

// Draws a cape into the top half of a square picture, unfolded like a skin part.
// `picture`: ImageData of a file, or null. Returns null where there is nothing to draw.
export function drawCape(kind, color, picture) {
  const design = DESIGNS[kind];
  if (!design && !(kind === 'file' && picture)) return null;
  const scale = design ? 1 : Math.max(1, Math.min(16, Math.floor(picture.width / 64) || 1));
  const canvas = Object.assign(document.createElement('canvas'), { width: 64 * scale, height: 64 * scale });
  const ctx = pen(canvas);
  if (!design) {
    const source = Object.assign(document.createElement('canvas'), { width: picture.width, height: picture.height });
    pen(source).putImageData(picture, 0, 0);
    ctx.imageSmoothingEnabled = false;
    // Old capes were saved without the empty space around them: 22 x 17 per layer.
    const [w, h] = picture.width % 22 === 0 || picture.width % 46 === 0 ? [picture.width / (picture.width % 46 === 0 ? 46 : 22), picture.height] : [0, 0];
    if (w) ctx.drawImage(source, 0, 0, Math.round(picture.width / w) * scale, Math.round(h / w) * scale);
    else ctx.drawImage(source, 0, 0, 64 * scale, 32 * scale);
    return canvas;
  }
  const dot = (x, y, c) => {
    ctx.fillStyle = c;
    ctx.fillRect(x, y, 1, 1);
  };
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 10; x++) {
      const c = design(x, y, color);
      dot(1 + x, 1 + y, c); // outside
      dot(12 + x, 1 + y, mixed(design(9 - x, y, color), '#000000', 0.35)); // lining
    }
    dot(0, 1 + y, design(0, y, color));
    dot(11, 1 + y, design(9, y, color));
  }
  for (let x = 0; x < 10; x++) {
    dot(1 + x, 0, design(x, 0, color));
    dot(11 + x, 0, design(x, 15, color));
  }
  return canvas;
}

// 64 x 32 or a multiple, or the old sizes.
export const isCape = ({ width, height }) =>
  width <= 1024 && ((width % 64 === 0 && height * 2 === width) || (width % 46 === 0 && height * 46 === width * 22) || (width % 22 === 0 && height * 22 === width * 17));

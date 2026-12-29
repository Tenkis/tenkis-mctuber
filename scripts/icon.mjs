// Draws the app icon: a grass block with a red TUBER label in the corner. With the argument
// `webcam`, a webcam sits on top of the block.
// Everything is made here from boxes and small pixel patterns, no outside art.
import { mkdirSync, writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => a.map((n) => n / Math.hypot(...a));

// ---- Patterns, 8 pixels to a side of the block

const GRASS = ['#6dbb45', '#7bc94f', '#5faa3b', '#8bd65c', '#6dbb45'].map(hex);
const DIRT = ['#8a5a3b', '#7a4e33', '#9b6a47', '#6c442d', '#8a5a3b'].map(hex);
const FRINGE = { x: [3, 2, 2, 3, 2, 3, 3, 2], z: [2, 3, 2, 2, 3, 2, 3, 2] };
const scatter = (colors, a, b, seed) => colors[Math.abs(Math.imul(a * 73 + b * 151 + seed * 37 + 11, 2654435761) >> 13) % colors.length];
const cell = (n) => Math.min(7, Math.max(0, Math.floor(n)));

const block = {
  min: [0, 0, 0],
  max: [8, 8, 8],
  color([x, y, z], axis) {
    if (axis === 1) return scatter(GRASS, cell(x), cell(z), 1);
    const [across, name] = axis === 0 ? [cell(z), 'x'] : [cell(x), 'z'];
    const down = 7 - cell(y);
    return scatter(down < FRINGE[name][across] ? GRASS : DIRT, across, down, axis + 2);
  },
};

const plain = (min, max, color) => ({ min, max, color: () => hex(color) });
const LENS = ['..####..', '.#bbbb#.', '#bwwbbb#', '#bwbbbb#', '#bbbbcb#', '#bbbccb#', '.#bbbb#.', '..####..'];
const LENS_COLORS = { '#': hex('#4a515d'), b: hex('#1c2740'), w: hex('#eaf6ff'), c: hex('#3f6fb0'), '.': hex('#262a32') };
const webcam = [
  plain([2.6, 8, 2.6], [5.4, 8.5, 5.4], '#3a404a'),
  plain([3.5, 8.5, 3.5], [4.5, 9.4, 4.5], '#59616d'),
  plain([0.9, 9.4, 2.6], [7.1, 13.6, 5.2], '#eef0ec'),
  {
    min: [1.3, 9.8, 5.2],
    max: [6.7, 13.2, 5.5],
    color: ([x, y], axis) => (axis === 2 && x > 5.75 && x < 6.35 && y > 12.3 && y < 12.9 ? hex('#ff4b3e') : hex('#262a32')),
  },
  {
    min: [2.4, 10, 5.5],
    max: [5.4, 13, 6.5],
    color: ([x, y], axis) => (axis === 2 ? LENS_COLORS[LENS[7 - cell(((y - 10) / 3) * 8)][cell(((x - 2.4) / 3) * 8)]] : hex('#4a515d')),
  },
];

// ---- Drawing: one ray per sample, straight parallel view from 30 degrees up

const TILT = Math.PI / 6;
const forward = [-Math.cos(TILT) / Math.SQRT2, -Math.sin(TILT), -Math.cos(TILT) / Math.SQRT2];
const right = [1 / Math.SQRT2, 0, -1 / Math.SQRT2];
const up = [-Math.sin(TILT) / Math.SQRT2, Math.cos(TILT), -Math.sin(TILT) / Math.SQRT2];
const sun = unit([-0.55, 1.5, 0.75]);

function hit(boxes, from, way) {
  let best = null;
  for (const box of boxes) {
    let near = 1e-4;
    let far = Infinity;
    let axis = -1;
    for (let i = 0; i < 3; i++) {
      const a = (box.min[i] - from[i]) / way[i];
      const b = (box.max[i] - from[i]) / way[i];
      if (Math.min(a, b) > near) [near, axis] = [Math.min(a, b), i];
      far = Math.min(far, Math.max(a, b));
    }
    if (axis >= 0 && near < far && (!best || near < best.near)) best = { near, axis, box };
  }
  return best;
}

function sample(boxes, sx, sy) {
  const from = [0, 1, 2].map((i) => right[i] * sx + up[i] * sy - forward[i] * 60);
  const found = hit(boxes, from, forward);
  if (!found) return null;
  const at = from.map((n, i) => n + forward[i] * found.near);
  const lit = found.axis !== 0 && !hit(boxes, at, sun);
  const light = found.axis === 1 ? (lit ? 1.04 : 0.72) : found.axis === 2 ? (lit ? 0.92 : 0.68) : 0.62;
  return found.box.color(at, found.axis).map((c) => Math.min(255, c * light));
}

// ---- The red label. Without it, a small icon is just a grass block.

const WORD = ['### # # ##  ### ## ', ' #  # # # # #   # #', ' #  # # ##  ##  ## ', ' #  # # # # #   # #', ' #  ### ##  ### # #'];
const INITIAL = ['######', '######', '  ##  ', '  ##  ', '  ##  ', '  ##  ']; // where the word doesn't fit

// Color of the label at a point of the icon. A letter pixel is always a whole
// number of icon pixels, so the word stays sharp at every size.
function label(size) {
  const art = size < 24 ? INITIAL : WORD;
  const unit = size < 40 ? 1 : size < 64 ? 2 : Math.round(size * 0.0365);
  const edge = Math.max(1, Math.round(unit * 0.6));
  const gap = size === 40 ? 0 : unit; // the word is as wide as the icon there
  const [wide, high] = [art[0].length * unit + gap * 2, (art.length + 2) * unit];
  const margin = size < 48 ? 0 : edge;
  const [left, top] = [size - margin - wide, size - margin - high];
  return (x, y) => {
    const [dx, dy] = [x - left, y - top];
    if (dx < -edge || dy < -edge || dx >= wide + edge || dy >= high + edge) return null;
    if (dx < 0 || dy < 0 || dx >= wide || dy >= high) return hex('#17191e');
    if (art[Math.floor(dy / unit) - 1]?.[Math.floor((dx - gap) / unit)] === '#') return hex('#ffffff');
    return hex(size >= 48 && dy >= high - unit * 0.7 ? '#a3241d' : '#dc372c');
  };
}

function draw(size, withCam) {
  const cam = withCam && size >= 40; // smaller, it turns to mush
  const boxes = cam ? [block, ...webcam] : [block];
  // How much of the scene fits, and its middle.
  const span = cam ? 17 : 12.8;
  const middle = [dot(right, [4, 0, 4]), dot(up, [4, 4, 4]) + (cam ? 2 : 0)];
  const labelAt = label(size);
  const fine = size > 128 ? 4 : 6;
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      let count = 0;
      for (let k = 0; k < fine * fine; k++) {
        const px = x + ((k % fine) + 0.5) / fine;
        const py = y + (Math.floor(k / fine) + 0.5) / fine;
        const color =
          labelAt(px, py) ||
          sample(boxes, middle[0] + (px / size - 0.5) * span, middle[1] - (py / size - 0.5) * span);
        if (!color) continue;
        count++;
        color.forEach((c, i) => (sum[i] += c));
      }
      if (count) rows.set([...sum.map((c) => Math.round(c / count)), Math.round((255 * count) / (fine * fine))], y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  return png(size, rows);
}

function png(size, rows) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const icon = (size) => draw(size, process.argv.includes('webcam'));

function ico(sizes) {
  const images = sizes.map(icon);
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  images.forEach((image, i) => {
    const at = 6 + 16 * i;
    head[at] = head[at + 1] = sizes[i] % 256;
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(image.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += image.length;
  });
  return Buffer.concat([head, ...images]);
}

const save = (file, data) => {
  const url = new URL(`../${file}`, import.meta.url);
  mkdirSync(new URL('.', url), { recursive: true });
  writeFileSync(url, data);
};
save('build/icon.ico', ico([16, 20, 24, 32, 40, 48, 64, 128, 256]));
save('build/icon.png', icon(512));
save('app/img/icon.png', icon(40));
save('app/img/icon-2x.png', icon(80));

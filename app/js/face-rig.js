// A face put together from drawn parts: eyes, pupils, closed eyes, brows and a mouth,
// each with its own little picture. Parts lie on a layer much finer than the skin, so
// they slide, stretch and open without steps.
//
// The idea, the parts and how they follow a face come from the face designer of
// "Minecraft VTuber Engine" (c) 2026 Niam, MIT licence, see THIRD-PARTY.md.
//
// Places and sizes are pixels of the skin on the 8 x 8 face: x from the left as we see
// it, y from the top. `right` is the character's right eye, which we see on the left.
import { clamp } from './solver.js';
import { pen } from './pen.js';

export const FINE = 64; // steps in one pixel of the skin
export const PIECES = ['eye', 'pupil', 'closed', 'brow'];
export const SHAPES = ['closed', 'smile', 'frown', 'open', 'openSmile', 'openFrown'];
export const MOST = 64; // pixels a part may be wide or high

// ---- Little pictures: { w, h, px } with '#rrggbb' or null per pixel -----------------

export const sprite = (w, h, color = () => null) => ({ w, h, px: Array.from({ length: w * h }, (_, i) => color(i % w, Math.floor(i / w))) });
const drawn = (rows, colors) => sprite(rows[0].length, rows.length, (x, y) => colors[rows[y][x]] ?? null);
export const isBlank = (picture) => !picture?.px.some(Boolean);
export const flipped = ({ w, h, px }) => sprite(w, h, (x, y) => px[y * w + w - 1 - x]);

// The same picture on more or fewer pixels, keeping its middle.
export function resized({ w, h, px }, width, height) {
  const [left, top] = [Math.floor((width - w) / 2), Math.floor((height - h) / 2)];
  return sprite(width, height, (x, y) => (x >= left && x < left + w && y >= top && y < top + h ? px[(y - top) * w + x - left] : null));
}

const hex = (color) => `#${color.map((n) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0')).join('')}`;
const darker = (color, by) => color.map((n) => n * by);
const throat = (inside) => [inside[0] * 0.56, inside[1] * 0.4, inside[2] * 0.44];
const tongue = (inside) => [inside[0] * 1.12 + 8, inside[1] * 0.72, inside[2] * 0.8];

// ---- The face to start with --------------------------------------------------------

// Closed it is a line, open a dark hole with a tongue at the bottom: lips around it would
// look like a kiss, and a hole as pale as the lips isn't seen to be open.
const lipShapes = (lip, inside) => {
  const colors = { '#': hex(lip), '+': hex(throat(inside)), o: hex(tongue(inside)) };
  return {
    closed: drawn(['............', '############', '############', '............'], colors),
    smile: drawn(['##........##', '####....####', '.##########.', '...######...'], colors),
    frown: drawn(['...######...', '.##########.', '####....####', '##........##'], colors),
    open: drawn(['.++++++++++.', ...Array(4).fill('++++++++++++'), '++oooooooo++', '.+oooooooo+.', '..oooooooo..'], colors),
    openSmile: drawn([...Array(5).fill('++++++++++++'), '.+oooooooo+.', '.+oooooooo+.', '...oooooo...'], colors),
    openFrown: drawn(['...++++++...', '.++++++++++.', '.++++++++++.', ...Array(3).fill('++++++++++++'), ...Array(2).fill('++oooooooo++')], colors),
  };
};

// A small mouth that keeps its shape and only grows higher while it talks. One that the
// skin already has keeps its size and grows from there.
export function lipsOf(mouth) {
  const { x, y, wide, widest, high, ownHigh, lip, inside } = mouth ?? { x: 4, y: 6.5, wide: 2, widest: 2, high: 2, ownHigh: 0, lip: [180, 95, 86], inside: [119, 63, 57] };
  return {
    style: 'paint', x, y, w: wide * (ownHigh ? 1 : 0.95), h: 0.44,
    widen: 0.3, widenTalk: 0.35 + (widest - wide) * 0.6, thick: 0.25, curve: 0.4, openMin: Math.max(0.16, ownHigh), openMax: ownHigh * 0.5 + high * 0.68, switchAt: 0.12,
    line: hex(darker(lip, 0.75)), inside: hex(inside), teeth: '#f4f0e8', showTeeth: true,
    shapes: lipShapes(lip, inside),
  };
}

// parts: what faceParts() found. picture(x0, y0, x1, y1, layer): the skin's own pixels
// there as a sprite. `size`: pixels of this skin across the face.
export function buildRig(parts, picture, size) {
  const layer = parts.eyes.length ? parts.eyes[0].layer : 0;
  const patch = sprite(size, size);
  const paint = (x0, y0, x1, y1, color) => {
    const at = (n) => Math.round((n * size) / 8);
    for (let y = at(y0); y < at(y1); y++) for (let x = at(x0); x < at(x1); x++) if (x >= 0 && y >= 0 && x < size && y < size) patch.px[y * size + x] = hex(color);
  };

  const side = (eye) => {
    const { x0, x1, y0, y1, white, iris, closed, brow, under } = eye;
    const [w, h, x, y] = [x1 - x0, y1 - y0, (x0 + x1) / 2, (y0 + y1) / 2];
    const [cols, rows] = [Math.min(MOST, Math.round(w * 4)), Math.min(MOST, Math.round(h * 4))];
    const own = picture(x0, y0, x1, y1, eye.layer);
    const inIris = (px, py) => iris && px >= iris.x && px < iris.x + iris.w && py >= iris.y && py < iris.y + iris.h;
    const spot = (cx, cy) => [x0 + ((cx + 0.5) * w) / cols, y0 + ((cy + 0.5) * h) / rows];
    const shut = (cx, cy) => {
      if (closed.thin) return hex(cy >= rows - Math.max(1, Math.round(rows * 0.34)) ? closed.line : closed.lid);
      const [px, py] = spot(cx, cy);
      const dot = closed.dots.find((d) => px >= d.x && px < d.x + d.w && py >= d.y && py < d.y + d.h);
      return dot ? hex(dot.color) : null;
    };
    // What the parts leave free is skin.
    if (under) paint(x0, y0, x1, y1, under);
    if (brow?.drawn) paint(x0, y0 - 1, x1, y0, brow.under);
    const pupil = iris ?? { x: x - 0.35, y: y - Math.min(0.5, h / 2), w: 0.7, h: Math.min(1, h), color: [43, 26, 18] };
    return {
      eye: {
        show: true, x, y, w, h,
        picture: sprite(cols, rows, (cx, cy) => {
          const [px, py] = spot(cx, cy);
          if (inIris(px, py)) return hex(white);
          return own.px[Math.min(own.h - 1, Math.floor(((py - y0) / h) * own.h)) * own.w + Math.min(own.w - 1, Math.floor(((px - x0) / w) * own.w))];
        }),
      },
      pupil: {
        show: Boolean(iris), inside: true, x: pupil.x + pupil.w / 2 - x, y: pupil.y + pupil.h / 2 - y, w: pupil.w, h: pupil.h, aside: 0.6, up: 0.25,
        picture: sprite(Math.max(1, Math.round(pupil.w * 4)), Math.max(1, Math.round(pupil.h * 4)), () => hex(pupil.color)),
      },
      closed: { w, h, picture: sprite(cols, rows, shut) },
      brow: { show: Boolean(brow), x: 0, y: y0 - 0.6 - y, w, h: 0.5, raise: 0.55, lower: 0.3, picture: sprite(cols, 2, () => hex(brow?.color ?? [74, 50, 34])) },
    };
  };

  const plain = { side: 'right', layer: 0, x0: 1, x1: 3, y0: 4, y1: 5, white: [244, 244, 244], iris: { x: 2, y: 4, w: 1, h: 1, color: [60, 74, 120] }, closed: { thin: true, lid: [176, 126, 96], line: [92, 60, 44] }, brow: null };
  const [seenRight, seenLeft] = ['right', 'left'].map((name) => parts.eyes.find((eye) => eye.side === name));
  const mirror = (eye) => ({ ...eye, x0: 8 - eye.x1, x1: 8 - eye.x0, iris: eye.iris && { ...eye.iris, x: 8 - eye.iris.x - eye.iris.w }, closed: eye.closed.thin ? eye.closed : { ...eye.closed, dots: eye.closed.dots.map((d) => ({ ...d, x: 8 - d.x - d.w })) } });
  const right = side(seenRight ?? (seenLeft ? mirror(seenLeft) : plain));
  const left = seenLeft ? side(seenLeft) : mirrored(right);
  const other = mirrored(right);
  // Parts that are alike on both sides are drawn once.
  const own = Object.fromEntries(PIECES.map((name) => [name, JSON.stringify(round(left[name])) !== JSON.stringify(round(other[name]))]));

  const { mouth } = parts;
  for (const spot of mouth?.own ?? []) paint(spot.x, spot.y, spot.x + spot.w, spot.y + spot.h, mouth.under);
  return {
    rev: 1, auto: true, eyes: false, mouth: false,
    layer, smooth: false, cover: false, coverColor: hex(mouth?.under ?? [200, 150, 120]),
    hide: seenRight && !seenLeft ? 'left' : seenLeft && !seenRight ? 'right' : '',
    blink: 'lid', browDrop: 0.12, own, right, left,
    skin: isBlank(patch) ? null : patch,
    lips: lipsOf(mouth),
  };
}

const round = (part) => JSON.parse(JSON.stringify(part), (_, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 + 0 : v));

// The other eye: the same across the face.
export function mirrored({ eye, pupil, closed, brow }) {
  const turn = (part) => ({ ...part, picture: flipped(part.picture) });
  return { eye: { ...turn(eye), x: 8 - eye.x }, pupil: { ...turn(pupil), x: -pupil.x }, closed: turn(closed), brow: { ...turn(brow), x: -brow.x } };
}

// ---- Files ------------------------------------------------------------------------

const isColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);

// Settings also come out of files: whatever doesn't fit is taken from `base`.
export function tidyRig(found, base) {
  const fit = (value, good, key) => {
    if (key === 'picture' || key === 'skin' || (good?.px && good.w)) {
      if (key === 'skin' && value === null) return null;
      const [w, h] = [value?.w, value?.h];
      if (![w, h].every((n) => Number.isInteger(n) && n > 0 && n <= 128) || !Array.isArray(value.px)) return good;
      return sprite(w, h, (x, y) => (isColor(value.px[y * w + x]) ? value.px[y * w + x] : null));
    }
    if (good !== null && typeof good === 'object') return Object.fromEntries(Object.entries(good).map(([name, inner]) => [name, fit(value?.[name], inner, name)]));
    if (typeof value !== typeof good) return good;
    if (typeof good === 'number') return Number.isFinite(value) ? (key === 'rev' ? value : clamp(value, -8, 8)) : good;
    return isColor(good) && !isColor(value) ? good : value;
  };
  return found && typeof found === 'object' ? fit(found, base) : base;
}

// ---- Drawing ----------------------------------------------------------------------

const canvases = new WeakMap();
export function canvasOf(picture, rev) {
  const known = canvases.get(picture);
  if (known?.rev === rev) return known.canvas;
  const canvas = Object.assign(document.createElement('canvas'), { width: picture.w, height: picture.h });
  const ctx = pen(canvas);
  picture.px.forEach((color, i) => {
    if (!color) return;
    ctx.fillStyle = color;
    ctx.fillRect(i % picture.w, Math.floor(i / picture.w), 1, 1);
  });
  canvases.set(picture, { rev, canvas });
  return canvas;
}

// The parts of one side. The left ones are the right ones mirrored, unless they were
// set apart.
export function sideOf(rig, name) {
  const { right } = rig;
  if (name === 'right') return Object.fromEntries(PIECES.map((piece) => [piece, { ...right[piece], flip: false }]));
  const across = { eye: { x: 8 - right.eye.x }, pupil: { x: -right.pupil.x }, brow: { x: -right.brow.x }, closed: {} };
  return Object.fromEntries(PIECES.map((piece) => [piece, rig.own[piece] ? { ...rig.left[piece], flip: false } : { ...right[piece], ...across[piece], flip: true }]));
}

// Where a part is at rest: [middle x, middle y, width, height].
export function placeOf(rig, side, piece) {
  if (piece === 'mouth') return [rig.lips.x, rig.lips.y, rig.lips.w, rig.lips.style === 'line' ? rig.lips.openMax : rig.lips.h];
  const parts = sideOf(rig, side);
  const part = parts[piece];
  const inEye = piece === 'pupil' || piece === 'brow';
  return [parts.eye.x + (inEye ? part.x : 0), parts.eye.y + (inEye ? part.y : 0), part.w, part.h];
}

const boxOf = (x, y, w, h) => [(x - w / 2) * FINE, (y - h / 2) * FINE, w * FINE, h * FINE].map(Math.round);

function put(ctx, rev, part, x, y, w = part.w, h = part.h) {
  const [left, top, width, height] = boxOf(x, y, w, h);
  if (width < 1 || height < 1) return;
  ctx.save();
  ctx.translate(left + (part.flip ? width : 0), top);
  if (part.flip) ctx.scale(-1, 1);
  ctx.drawImage(canvasOf(part.picture, rev), 0, 0, width, height);
  ctx.restore();
}

const sheets = [];
function sheet(i, smooth) {
  const ctx = (sheets[i] ??= pen(Object.assign(document.createElement('canvas'), { width: 8 * FINE, height: 8 * FINE })));
  ctx.clearRect(0, 0, 8 * FINE, 8 * FINE);
  ctx.imageSmoothingEnabled = smooth;
  return ctx;
}

function drawEye(ctx, rig, side, { aside, up, brow, lid }) {
  const { eye, pupil, closed, brow: line } = sideOf(rig, side);
  const { rev } = rig;
  const down = rig.blink === 'none' ? 0 : lid;
  if (down > (rig.blink === 'swap' ? 0.5 : 0.95)) put(ctx, rev, closed, eye.x, eye.y);
  else {
    const open = sheet(0, rig.smooth);
    if (eye.show) put(open, rev, eye, eye.x, eye.y);
    if (pupil.show) {
      const ball = pupil.inside ? sheet(1, rig.smooth) : open;
      put(ball, rev, pupil, eye.x + pupil.x + aside * pupil.aside, eye.y + pupil.y - up * pupil.up);
      if (pupil.inside) {
        // The eye's shape cuts the pupil off, even where the eye itself isn't drawn.
        const shape = sheet(2, rig.smooth);
        put(shape, rev, eye, eye.x, eye.y);
        ball.globalCompositeOperation = 'destination-in';
        ball.drawImage(shape.canvas, 0, 0);
        ball.globalCompositeOperation = 'source-over';
        open.drawImage(ball.canvas, 0, 0);
      }
    }
    if (rig.blink === 'lid' && down > 0.02) {
      // The closed eye comes down from above, over what is still open.
      const [left, top, width, height] = boxOf(eye.x, eye.y, Math.max(eye.w, closed.w), Math.max(eye.h, closed.h));
      const edge = Math.round(height * down);
      open.clearRect(left - 1, top - 1, width + 2, edge + 1);
      open.save();
      open.beginPath();
      open.rect(left, top, width, edge);
      open.clip();
      put(open, rev, closed, eye.x, eye.y - (height * (1 - down)) / FINE);
      open.restore();
    }
    ctx.drawImage(open.canvas, 0, 0);
  }
  if (line.show) put(ctx, rev, line, eye.x + line.x, eye.y + line.y - brow * (brow > 0 ? line.raise : line.lower) + lid * rig.browDrop);
}

// mood: 1 smiles, -1 is sad; without it that depends on how much smile there is.
export function drawMouth(ctx, rig, { smile, open, width, mood }) {
  const { lips, rev } = rig;
  const talks = open > 0.03;
  const high = talks ? lips.openMin + (lips.openMax - lips.openMin) * open : 0;
  const usual = lips.w + Math.max(0, smile) * lips.widen + (talks ? open * lips.widenTalk : 0);
  const wide = usual * (1 + width * 0.15);
  if (lips.style === 'paint') {
    const { shapes } = lips;
    const feels = mood ?? (Math.abs(smile) > lips.switchAt ? Math.sign(smile) : 0);
    const [glad, sad] = [feels > 0, feels < 0];
    const wanted = talks ? [glad && shapes.openSmile, sad && shapes.openFrown, shapes.open] : [glad && shapes.smile, sad && shapes.frown];
    const picture = wanted.find((shape) => shape && !isBlank(shape)) ?? shapes.closed;
    // Wide open it stays on the face.
    return put(ctx, rev, { picture }, lips.x, Math.min(lips.y, Math.max(4, 7.95 - high / 2)), wide, talks ? Math.max(0.05, high) : lips.h);
  }
  // A line that smiles or frowns and opens in the middle, one thin column at a time.
  const across = Math.max(2, Math.round(wide * FINE));
  const thick = Math.max(1, Math.round(lips.thick * FINE));
  for (let i = 0; i < across; i++) {
    const off = ((i + 0.5) / across) * 2 - 1;
    const x = Math.round(lips.x * FINE - across / 2) + i;
    const y = (lips.y - smile * lips.curve * off * off) * FINE;
    const half = (high * FINE * Math.sqrt(1 - off * off)) / 2;
    const column = (color, from, to) => {
      ctx.fillStyle = color;
      ctx.fillRect(x, Math.round(from), 1, Math.max(1, Math.round(to) - Math.round(from)));
    };
    if (half < thick / 2) {
      column(lips.line, y - thick / 2, y + thick / 2);
      continue;
    }
    column(lips.inside, y - half, y + half);
    if (lips.showTeeth && half > thick * 1.5) column(lips.teeth, y - half + thick, y - half + thick + half * 0.5);
    column(lips.line, y - half, y - half + thick);
    column(lips.line, y + half - thick, y + half);
  }
}

// face: the frame's [looks left, up, brows up, smile, left lid, right lid, mouth open,
// left brow higher, mouth wide]. Without a mouth `open` is negative. Draws on a square of 8 * FINE.
export function drawRig(ctx, rig, face) {
  const [aside, up, brow, smile, lidL, lidR, open, uneven = 0, width = 0] = face;
  const all = 8 * FINE;
  ctx.imageSmoothingEnabled = rig.smooth;
  ctx.clearRect(0, 0, all, all);
  // With only one of the two drawn, the skin keeps the other half of its face.
  const border = clamp(((rig.right.eye.y + rig.lips.y) / 2) * FINE, 0, all);
  const [top, bottom] = [rig.eyes ? 0 : border, rig.mouth ? all : border];
  if (rig.cover) {
    ctx.fillStyle = rig.coverColor;
    ctx.fillRect(0, top, all, bottom - top);
  }
  if (rig.skin) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, all, bottom - top);
    ctx.clip();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(canvasOf(rig.skin, rig.rev), 0, 0, all, all);
    ctx.restore();
  }
  if (rig.eyes) {
    if (rig.hide !== 'right') drawEye(ctx, rig, 'right', { aside, up, brow: brow - uneven, lid: lidR });
    if (rig.hide !== 'left') drawEye(ctx, rig, 'left', { aside, up, brow: brow + uneven, lid: lidL });
  }
  if (rig.mouth && open >= 0) drawMouth(ctx, rig, { smile: clamp(smile, -1, 1), open: clamp(open, 0, 1), width: clamp(width, -1, 1) });
}

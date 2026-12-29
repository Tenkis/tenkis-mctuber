// Skin atlas rules. Pure functions over { width, height, data } so they run in
// the browser and in node tests alike. Coordinates are in "skin pixels" of the
// classic 64x64 atlas; HD skins multiply everything by k.

export const HOLE = 254;
export const EXPRESSIONS = ['closed', 'talk', 'loud'];

export const PARTS = {
  head: { size: [8, 8, 8], base: [0, 0], outer: [32, 0] },
  body: { size: [8, 12, 4], base: [16, 16], outer: [16, 32] },
  armR: { size: [4, 12, 4], base: [40, 16], outer: [40, 32] },
  armL: { size: [4, 12, 4], base: [32, 48], outer: [48, 48] },
  legR: { size: [4, 12, 4], base: [0, 16], outer: [0, 32] },
  legL: { size: [4, 12, 4], base: [16, 48], outer: [0, 48] },
};

// Where the head's front face lives in the atlas, per layer (0 = base, 1 = outer).
export const FACE_AT = [[8, 8], [40, 8]];

export function partSize(name, slim) {
  const [w, h, d] = PARTS[name].size;
  return slim && name.startsWith('arm') ? [3, h, d] : [w, h, d];
}

// Atlas rectangle of each side of a box whose unfolding starts at (u, v).
export function faceRects([u, v], [w, h, d]) {
  return {
    top: [u + d, v, w, d],
    bottom: [u + d + w, v, w, d],
    right: [u, v + d, d, h],
    front: [u + d, v + d, w, h],
    left: [u + d + w, v + d, d, h],
    back: [u + d + w + d, v + d, w, h],
  };
}

const blank = (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });

function copyRect(src, dst, [sx, sy, w, h], [dx, dy], flipX = false) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = ((sy + y) * src.width + sx + (flipX ? w - 1 - x : x)) * 4;
      const d = ((dy + y) * dst.width + dx + x) * 4;
      for (let c = 0; c < 4; c++) dst.data[d + c] = src.data[s + c];
    }
  }
}

const scaled = (rect, k) => rect.map((n) => n * k);

function everyPixel(img, [x0, y0, w, h], test) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const i = (y * img.width + x) * 4;
      if (!test(img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3])) return false;
    }
  }
  return true;
}

function resizeNearest(img, width, height) {
  const out = blank(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const s = (Math.floor((y * img.height) / height) * img.width + Math.floor((x * img.width) / width)) * 4;
      const d = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) out.data[d + c] = img.data[s + c];
    }
  }
  return out;
}

// Turns any supported skin into a square atlas of 64k pixels.
export function normalizeSkin(img) {
  const ratio = img.width / img.height;
  if (img.width < 64 || img.width % 64 || (ratio !== 1 && ratio !== 2)) throw new RangeError('not a skin size');
  const k = Math.min(16, img.width / 64);
  const legacy = ratio === 2;
  const src = img.width === 64 * k ? img : resizeNearest(img, 64 * k, legacy ? 32 * k : 64 * k);
  const out = blank(64 * k, 64 * k);
  copyRect(src, out, [0, 0, src.width, src.height], [0, 0]);

  if (legacy) {
    // Old skins have one arm and one leg: mirror them to the other side.
    for (const [from, to] of [['armR', 'armL'], ['legR', 'legL']]) {
      const a = faceRects(PARTS[from].base, PARTS[from].size);
      const b = faceRects(PARTS[to].base, PARTS[to].size);
      const swap = { left: 'right', right: 'left' };
      for (const side of Object.keys(a)) {
        copyRect(src, out, scaled(a[side], k), scaled(b[swap[side] ?? side], k), true);
      }
    }
    // Editors of that era saved the unused hat area as a solid block.
    const hat = scaled([32, 0, 32, 16], k);
    if (everyPixel(out, hat, (r, g, b, a) => a > 127)) copyRect(blank(hat[2], hat[3]), out, [0, 0, hat[2], hat[3]], hat);
  }

  const slim = !legacy && detectSlim(out, k);
  for (const name of Object.keys(PARTS)) {
    for (const rect of Object.values(faceRects(PARTS[name].base, partSize(name, slim)))) {
      const [x0, y0, w, h] = scaled(rect, k);
      for (let y = y0; y < y0 + h; y++) {
        for (let x = x0; x < x0 + w; x++) {
          // The game shows these pixels in full. Which ones were empty is kept as the
          // smallest step of transparency, for whoever wants to see through them.
          const i = (y * out.width + x) * 4 + 3;
          out.data[i] = out.data[i] < 128 || out.data[i] === HOLE ? HOLE : 255;
        }
      }
    }
  }
  return { img: out, k, slim, legacy };
}

// A 3px arm leaves two atlas columns unused. They are empty, or a flat black/white fill.
export function detectSlim(img, k) {
  const spare = scaled([54, 20, 2, 12], k);
  return (
    everyPixel(img, spare, (r, g, b, a) => a < 128) ||
    everyPixel(img, spare, (r, g, b) => r + g + b === 0) ||
    everyPixel(img, spare, (r, g, b) => r + g + b === 765)
  );
}

// ---- Faces ----------------------------------------------------------------
// An expression is a sparse Map: pixel index -> packed RGBA that replaces the
// normal face there. index = layer * n * n + y * n + x, with n = 8k. The other sides of
// the head follow, 2 * n * n apart, in this order:
export const HEAD_SIDES = ['front', 'back', 'right', 'left', 'top', 'bottom'];

export const pack = (r, g, b, a = 255) => ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
export const unpack = (c) => [(c >>> 24) & 255, (c >>> 16) & 255, (c >>> 8) & 255, c & 255];

export const headAt = (side) => [PARTS.head.base, PARTS.head.outer].map((at) => faceRects(at, PARTS.head.size)[side]);

// The front of the head, or another side of it.
export function readFace(img, k, side = 'front') {
  const n = 8 * k;
  const face = new Uint32Array(2 * n * n);
  headAt(side).forEach(([fx, fy], layer) => {
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const i = ((fy * k + y) * img.width + fx * k + x) * 4;
        face[layer * n * n + y * n + x] = pack(img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]);
      }
    }
  });
  return face;
}

export function writeFacePixel(img, k, index, color, side = 'front') {
  const n = 8 * k;
  const layer = index >= n * n ? 1 : 0;
  const rest = index - layer * n * n;
  const [fx, fy] = headAt(side)[layer];
  const i = ((fy * k + Math.floor(rest / n)) * img.width + fx * k + (rest % n)) * 4;
  const [r, g, b, a] = unpack(color);
  img.data[i] = r;
  img.data[i + 1] = g;
  img.data[i + 2] = b;
  img.data[i + 3] = layer === 0 ? 255 : a;
}

// eyes: { left, right } from the avatar's point of view. The avatar faces us,
// so its right eye is on the left half of the texture. mouth: 0, 1 or 2.
export function composeFace(normal, expr, k, eyes, mouth) {
  const n = 8 * k;
  const out = normal.slice();
  const mouthMap = mouth === 2 ? expr.loud : mouth === 1 ? expr.talk : null;
  if (mouthMap) for (const [i, c] of mouthMap) if (i < out.length) out[i] = c;
  for (const [i, c] of expr.closed) {
    if (i >= out.length) continue;
    const onLeftHalf = i % n < n / 2;
    if (onLeftHalf ? eyes.right : eyes.left) out[i] = c;
  }
  return out;
}

// Another side of the head: its own pixels with whatever the expressions change there.
// On the right and left only the eye of that side counts.
export function composeSide(normal, expr, k, side, eyes, mouth) {
  const out = normal.slice();
  const first = HEAD_SIDES.indexOf(side) * out.length;
  const shut = side === 'left' ? eyes.left : side === 'right' ? eyes.right : eyes.left && eyes.right;
  const maps = [mouth === 2 ? expr.loud : mouth === 1 ? expr.talk : null, shut ? expr.closed : null];
  for (const map of maps) for (const [i, c] of map ?? []) if (i >= first && i < first + out.length) out[i - first] = c;
  return out;
}

// Sparse maps are stored as flat [index, color, index, color, ...] arrays.
export const packExpressions = (expr) =>
  Object.fromEntries(EXPRESSIONS.map((name) => [name, [...expr[name]].flat()]));

export function unpackExpressions(raw, k) {
  const limit = HEAD_SIDES.length * 2 * 64 * k * k;
  return Object.fromEntries(
    EXPRESSIONS.map((name) => {
      const flat = Array.isArray(raw?.[name]) ? raw[name] : [];
      const map = new Map();
      for (let i = 0; i + 1 < flat.length; i += 2) {
        if (Number.isInteger(flat[i]) && flat[i] >= 0 && flat[i] < limit) map.set(flat[i], flat[i + 1] >>> 0);
      }
      return [name, map];
    }),
  );
}

// Paints closed eyes, a talking and a shouting mouth onto any skin, so that a new
// skin works before anyone opens the editor. It looks at the face as 8x8 cells,
// finds the hair, the skin, the eyes and the mouth, and paints with the colours
// around them. Pure functions, like skin-core.js.
import { pack, unpack } from './skin-core.js';

// Faces that nobody touched are painted again when this number grows.
export const PAINTER = 4;

export const luminance = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b;
export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const tint = ([r, g, b]) => { const y = luminance([r, g, b]); return [(b - y) * 0.564, (r - y) * 0.713]; };
const tintOff = (a, b) => Math.hypot(tint(a)[0] - tint(b)[0], tint(a)[1] - tint(b)[1]);
export const shade = (c, f) => c.map((n) => Math.max(0, Math.min(255, Math.round(n * f))));
const mix = (a, b, t) => a.map((n, i) => Math.round(n + (b[i] - n) * t));

// The colour that most of the others resemble.
export function common(colors) {
  let [best, most] = [null, -1];
  for (const c of colors) {
    const alike = colors.reduce((sum, other) => sum + (distance(c, other) < 40 ? 1 - distance(c, other) / 80 : 0), 0);
    if (alike > most) [best, most] = [c, alike];
  }
  return { color: best, count: best ? colors.filter((c) => distance(c, best) < 40).length : 0 };
}

const looksHuman = ([r, g, b]) => r > g && g >= b - 6 && r - b > 12 && r - b < 135 && luminance([r, g, b]) > 45;
// The same colour in more or less light.
function sameInShadow(c, tone) {
  const f = (c[0] * tone[0] + c[1] * tone[1] + c[2] * tone[2]) / (tone[0] ** 2 + tone[1] ** 2 + tone[2] ** 2 || 1);
  return f > 0.66 && f < 1.25 && distance(c, tone.map((n) => n * f)) < 20;
}
const blushes = (c, tone) => {
  const [r, g, b] = c.map((n, i) => tone[i] - n);
  return r < 30 && g > 8 && b > 8 && g < 95 && b < 95 && Math.abs(g - b) < 34;
};
const isWhite = (c, tone) => {
  const [low, high] = [Math.min(...c), Math.max(...c)];
  return luminance(c) > 165 && low / high > 0.86 && (low / high > Math.min(...tone) / Math.max(...tone) + 0.03 || luminance(c) > luminance(tone) + 25);
};

const CELLS = [...Array(64).keys()];
const around = (i, n) => [i % n ? i - 1 : -1, i % n < n - 1 ? i + 1 : -1, i - n, i + n].filter((j) => j >= 0 && j < n * n);
const thin = (list) => (list.length > 160 ? list.filter((_, i) => i % Math.ceil(list.length / 160) === 0) : list);

// `cells`: n x n colours. Says what each of them is.
export function study(cells, n = 8) {
  // Hair: whatever is joined to the top of the head without a sudden change.
  const hair = new Set();
  const all = [...cells.keys()];
  const queue = all.slice(0, n);
  while (queue.length) {
    const i = queue.pop();
    if (hair.has(i)) continue;
    hair.add(i);
    for (const j of around(i, n)) {
      if (!hair.has(j) && Math.abs(luminance(cells[i]) - luminance(cells[j])) < 34 && tintOff(cells[i], cells[j]) < 15) queue.push(j);
    }
  }
  const low = all.slice(3 * n * (n / 8));
  // A beard or a mask may cover more of the face than the skin does.
  const free = thin(low.filter((i) => !hair.has(i)).map((i) => cells[i]));
  const human = common(free.filter(looksHuman));
  const enough = Math.min(6, free.length / 5);
  const bare = human.count >= enough ? human : common(free);
  const covered = common(thin(low.filter((i) => hair.has(i)).map((i) => cells[i])));
  const hairy = low.filter((i) => hair.has(i)).length / low.length;
  // Without hair, or with a face in a single colour, "hair" is the skin itself.
  const bald = !bare.color || !(bare.count >= enough && looksHuman(bare.color)) && hairy > 0.52;
  const tone = bald ? covered.color : bare.color;
  const kind = cells.map((c, i) => {
    if (!bald && hair.has(i)) return 'hair';
    if (bald ? hair.has(i) : sameInShadow(c, tone) || distance(c, tone) < 26) return isWhite(c, tone) && distance(c, tone) > 20 ? 'white' : 'skin';
    if (isWhite(c, tone)) return 'white';
    return blushes(c, tone) ? 'skin' : 'other';
  });
  return { cells, kind, tone, hairTone: bald ? null : covered.color };
}

export const isEye = (kind) => kind === 'white' || kind === 'other';

// Eyes: cells beside the middle that are neither skin nor hair, the same on both
// sides. Returns the rows and columns of each eye, and how sure that is.
function findEyes({ cells, kind, tone }) {
  const at = (x, y) => y * 8 + x;
  const weight = (x, y) => {
    const i = at(x, y);
    if (kind[i] === 'white') return 3;
    if (kind[i] !== 'other') return 0;
    return tintOff(cells[i], tone) > 16 && luminance(cells[i]) > 40 ? 2.2 : 1.5;
  };
  const rowScore = (y) => {
    const halves = [[0, 1, 2], [7, 6, 5]].map((xs) => xs.map((x) => weight(x, y)));
    const half = ([edge, a, b]) => a + b + (edge && a ? edge * 0.3 : 0);
    let score = half(halves[0]) + half(halves[1]);
    if (!score) return 0;
    for (const x of [1, 2]) if (weight(x, y) && weight(7 - x, y) && distance(cells[at(x, y)], cells[at(7 - x, y)]) < 60) score += 1;
    // White next to a colour: hardly anything else looks like that.
    for (const [a, b] of [[1, 2], [6, 5]]) if ((kind[at(a, y)] === 'white') !== (kind[at(b, y)] === 'white') && isEye(kind[at(a, y)]) && isEye(kind[at(b, y)])) score += 1.5;
    // Glasses, a mouth or a beard go across the middle.
    const across = [2, 3, 4, 5].every((x) => isEye(kind[at(x, y)])) && distance(cells[at(2, y)], cells[at(3, y)]) < 45;
    if (across) score -= 6;
    return score + { 2: -1, 3: 0.4, 4: 1, 5: 0.7, 6: 0 }[y];
  };
  let [row, best] = [0, 0];
  for (const y of [2, 3, 4, 5, 6]) if (rowScore(y) > best) [row, best] = [y, rowScore(y)];
  if (!row) return { score: 0, eyes: [] };

  const eyes = [];
  for (const xs of [[0, 1, 2], [7, 6, 5]]) {
    const [edge, a, b] = xs;
    if (!isEye(kind[at(a, row)]) && !isEye(kind[at(b, row)])) continue; // behind hair
    // A dark pupil may touch dark hair, and the white may be as white as the skin.
    const other = (x, y, by) => isEye(kind[at(x, y)]) || (isEye(kind[at(by, y)]) && (kind[at(x, y)] === 'hair' ? kind[at(by, y)] === 'white' : Math.min(...cells[at(x, y)]) > 246));
    const cols = [a, b].filter((x) => other(x, row, x === a ? b : a));
    const same = (x, y, z) => distance(cells[at(x, y)], cells[at(z, row)]) < 45;
    if (cols.includes(a) && isEye(kind[at(edge, row)]) && cols.some((x) => same(edge, row, x))) cols.unshift(edge);
    const bright = cols.some((x) => luminance(cells[at(x, row)]) > 80);
    // Tall eyes go on in the next rows. A dark row above bright eyes is lashes.
    const goesOn = (y) => y > 1 && y < 7 && cols.some((x) => isEye(kind[at(x, y)]) && cols.some((z) => distance(cells[at(x, y)], cells[at(z, row)]) < 75))
      && cols.every((x) => kind[at(x, y)] !== 'hair') && (!bright || cols.some((x) => luminance(cells[at(x, y)]) > 80));
    let [top, bottom] = [row, row];
    while (row - top < 2 && goesOn(top - 1)) top--;
    while (bottom - top < 2 && goesOn(bottom + 1)) bottom++;
    eyes.push({ cols, top, bottom });
  }
  return { score: best, eyes };
}

// What each cell of a face mostly shows on one layer; null where the outer one is empty.
export function cellColors(normal, k, layer) {
  const n = 8 * k;
  return CELLS.map((i) => {
    const seen = [];
    for (let y = 0; y < k; y++) for (let x = 0; x < k; x++) seen.push(unpack(normal[layer * n * n + ((i >> 3) * k + y) * n + (i % 8) * k + x]));
    const solid = seen.filter((c) => c[3] > 127).map((c) => c.slice(0, 3));
    if (layer && solid.length * 2 < seen.length) return null;
    return k > 4 ? solid[solid.length >> 1] : common(solid).color;
  });
}

// `normal`: the face as readFace() gives it. Returns { closed, talk, loud }.
export function autoExpressions(normal, k) {
  const n = 8 * k;
  const inner = cellColors(normal, k, 0);
  const outer = cellColors(normal, k, 1);
  const seen = CELLS.map((i) => outer[i] ?? inner[i]);
  // Hair or glasses may cover the eyes, or the eyes themselves are on the outer layer.
  const [below, above] = [study(inner), study(seen)];
  const [eyesBelow, eyesAbove] = [findEyes(below), findEyes(above)];
  const covers = eyesAbove.eyes.some(({ cols, top, bottom }) => cols.some((x) => outer[top * 8 + x] || outer[bottom * 8 + x]));
  const onTop = eyesAbove.score > eyesBelow.score && (covers || !eyesBelow.score);
  const face = onTop ? above : below;
  const { eyes } = onTop ? eyesAbove : eyesBelow;

  // From here on in pixels.
  const layerAt = (x, y) => ((normal[n * n + y * n + x] & 255) > 127 ? 1 : 0);
  const pixels = (top) => Array.from({ length: n * n }, (_, i) => unpack(normal[top && layerAt(i % n, Math.floor(i / n)) ? n * n + i : i]).slice(0, 3));
  const dot = (map, layer, x, y, rgb) => map.set(layer * n * n + y * n + x, pack(...rgb));

  // ---- Closed eyes: an eyelid in the colour of the skin around, and a soft line.
  const closed = new Map();
  const shapes = k > 1 && eyes.length ? eyeShapes(eyes, study(pixels(onTop), n)) : [];
  eyes.forEach(({ cols, top, bottom }, which) => {
    const left = cols[0] < 4;
    const near = [];
    for (const x of [...cols, left ? 3 : 4]) {
      for (let y = top - 1; y <= bottom + 1; y++) {
        const i = y * 8 + x;
        if (i < 64 && face.kind[i] === 'skin' && !(cols.includes(x) && y >= top && y <= bottom)) near.push(face.cells[i]);
      }
    }
    const lid = near.length ? common(near).color : face.tone;
    const line = lashes(lid);
    if (k > 1) return closeFinely(shapes[which], n, lid, line, (x, y, rgb) => dot(closed, onTop ? layerAt(x, y) : 0, x, y, rgb));
    // An eye like a dot closes to a line, not to a smaller dot.
    const beyond = left ? cols[0] - 1 : cols[0] + 1;
    const wide = cols.length === 1 && face.kind[bottom * 8 + beyond] === 'skin' ? [beyond, ...cols] : cols;
    for (const x of wide) {
      for (let y = cols.includes(x) ? top : bottom; y <= bottom; y++) dot(closed, onTop ? layerAt(x, y) : 0, x, y, y < bottom ? shade(lid, 0.97) : line);
    }
  });

  // ---- Mouth: where the skin has one, or else at a fitting height below the eyes.
  const under = eyes.length ? Math.max(...eyes.map((e) => e.bottom)) : 4;
  const { kind, cells } = above;
  const drawn = (y) => {
    const middle = [3, 4].every((x) => kind[y * 8 + x] !== 'skin' && kind[y * 8 + x] !== 'hair');
    const beard = [1, 6].every((x) => kind[y * 8 + x] !== 'skin' && distance(cells[y * 8 + x], cells[y * 8 + 3]) < 40);
    return middle && !beard;
  };
  const rows = [5, 6, 7].filter((y) => y > under && drawn(y));
  const row = rows.length ? rows[rows.length >> 1] : Math.min(7, Math.max(under + 1, under > 3 ? 6 : 5));
  const there = seen[row * 8 + 3];
  const beside = common([1, 2, 5, 6].map((x) => seen[row * 8 + x])).color;

  // In the colour of the skin's own mouth, or else in one that suits the face.
  const own = rows.length && distance(there, beside) > 28;
  const lip = own ? there : lipsOn(beside);
  const inside = insideOf(lip, beside);
  const hairAt = (x, y) => kind[Math.floor(y / k) * 8 + Math.floor(x / k)] === 'hair' && Math.abs(x + 0.5 - n / 2) > k;
  const inEye = (x, y) => eyes.some((e) => e.cols.includes(Math.floor(x / k)) && y >= e.top * k && y < (e.bottom + 1) * k);
  // A box of cells with round corners, as far as the pixels allow.
  const oval = (map, [x0, y0, w, h], round, color) => {
    for (let y = y0 * k; y < (y0 + h) * k; y++) {
      for (let x = x0 * k; x < (x0 + w) * k; x++) {
        const [dx, dy] = [Math.min(x + 0.5 - x0 * k, (x0 + w) * k - x - 0.5), Math.min(y + 0.5 - y0 * k, (y0 + h) * k - y - 0.5)].map((d) => Math.max(0, round * k - d));
        if (k > 1 && Math.hypot(dx, dy) > round * k) continue;
        if (!hairAt(x, y) && !inEye(x, y)) dot(map, layerAt(x, y), x, y, color);
      }
    }
  };

  // A mouth the skin has already opens in a colour that shows on it.
  const talk = new Map();
  oval(talk, [3, row, 2, 1], 0.5, own ? inside : lip);

  const loud = new Map();
  const first = Math.min(6, row);
  oval(loud, [3, first, 2, 2], 0.5, inside);
  return { closed, talk, loud };
}

// The pixels of eyes that are drawn finer than a cell, one set per eye.
function eyeShapes(eyes, { kind, cells, tone, hairTone }) {
  const n = Math.sqrt(kind.length);
  const k = n / 8;
  const mirrored = (i) => i - (i % n) + (n - 1 - (i % n));
  // Pale hair and pale skin are full of near-whites: an eye is whiter than both, or
  // unlike both.
  const plain = [tone, hairTone].filter(Boolean);
  const pale = Math.max(...plain.map((c) => Math.min(...c)));
  const stands = (i) => isEye(kind[i]) && (plain.every((c) => distance(c, cells[i]) > 55) || Math.min(...cells[i]) > Math.min(250, pale + 14));
  const shapes = eyes.map(({ cols, top, bottom }) => {
    const [x0, x1] = [Math.min(...cols), Math.max(...cols) + 1].map((x) => x * k);
    const seeds = [];
    for (let y = top * k; y < (bottom + 1) * k; y++) for (let x = x0; x < x1; x++) if (stands(y * n + x)) seeds.push(y * n + x);
    const colors = thin(seeds).map((i) => cells[i]);
    const inside = (i) => {
      const [x, y] = [i % n, Math.floor(i / n)];
      return x >= x0 - k && x < x1 + k && (x < n / 2) === (x0 < n / 2) && y >= (top - 1) * k && y < (bottom + 2) * k;
    };
    const shape = new Set(seeds);
    const queue = [...seeds];
    while (queue.length) {
      for (const j of around(queue.pop(), n)) {
        if (shape.has(j) || !inside(j) || !(stands(j) || (isEye(kind[j]) && colors.some((c) => distance(c, cells[j]) < 12)))) continue;
        shape.add(j);
        queue.push(j);
      }
    }
    return shape;
  });
  // Lashes that touch the hair on one side only are known from the other eye.
  if (shapes.length === 2) {
    const before = shapes.map((shape) => [...shape]);
    before.forEach((shape, which) => {
      for (const i of shape) if (kind[mirrored(i)] !== 'skin' && distance(cells[i], cells[mirrored(i)]) < 40) shapes[1 - which].add(mirrored(i));
    });
  }
  return shapes;
}

// Everything that belongs to the eye turns into eyelid, with a line that bends like
// lashes do.
function closeFinely(shape, n, lid, line, dot) {
  if (!shape.size) return;
  const k = n / 8;
  const rows = new Map();
  for (const i of shape) rows.set(Math.floor(i / n), [...(rows.get(Math.floor(i / n)) ?? []), i % n]);
  for (const [y, xs] of rows) for (let x = Math.min(...xs); x <= Math.max(...xs); x++) dot(x, y, shade(lid, 0.98));
  const xs = [...shape].map((i) => i % n);
  const [left, right, high, low] = [Math.min(...xs), Math.max(...xs), Math.min(...rows.keys()), Math.max(...rows.keys())];
  const thick = Math.max(1, Math.round(k * 0.34));
  const rise = Math.round(k * 0.45);
  const middle = Math.min(low, Math.max(low - Math.round(k * 0.35), high + rise));
  for (let x = left; x <= right; x++) {
    const bend = (2 * (x - left)) / Math.max(1, right - left) - 1;
    for (let j = 0; j < thick; j++) dot(x, Math.min(low, middle + j - Math.round(rise * bend * bend)), line);
  }
}

// Before version 2 nobody noted which faces were painted automatically. That painter
// left clear marks: names the faces that still carry them.
export function paintedBefore(normal, expr, k) {
  const n = 8 * k;
  const colors = (name) => new Set(expr[name].values());
  const only = (name, allowed) => expr[name].size > 0 && [...colors(name)].every((c) => allowed.includes(c));
  const [inside, tongue] = [pack(92, 26, 32), pack(186, 72, 78)];
  const found = [];
  if (expr.talk.size === 2 * k * k && only('talk', [inside])) found.push('talk');
  if (expr.loud.size >= 4 * k * k && only('loud', [inside, tongue])) found.push('loud');
  // The line of the closed eyes was 0.52 of a colour of the face, the lid 0.94.
  const rows = [...expr.closed].sort(([a], [b]) => (b % (n * n)) - (a % (n * n)));
  if (rows.length) {
    const tones = [...new Set(normal)].map((c) => unpack(c).slice(0, 3));
    if (tones.some((tone) => pack(...shade(tone, 0.52)) === rows[0][1] && only('closed', [rows[0][1], pack(...shade(tone, 0.94))]))) found.push('closed');
  }
  return found;
}

// A closed mouth is a line in a darker shade of the skin around it, with some pink in it.
export function lipsOn(tone) {
  if (luminance(tone) < 75) return mix(tone, [205, 128, 112], 0.45);
  const shadow = tone.map((n, i) => n * [0.72, 0.58, 0.56][i]);
  return mix(shadow, mix(tone, [218, 70, 98], 0.62), 0.5);
}
// An open one is darker again. On skin that is as dark as that, it is nearly black.
export function insideOf(lip, tone) {
  const inside = shade(lip, 0.66);
  if (distance(inside, tone) > 40) return inside;
  return luminance(tone) > 45 ? shade(tone, 0.35) : mix(tone, [190, 80, 80], 0.6);
}

// The line of a closed eye, for any skin.
function lashes(lid) {
  if (luminance(lid) < 42) return lid.map((c) => c + 24); // on black nothing is darker
  if (!looksHuman(lid) || luminance(lid) < 110) return shade(lid, 0.52);
  return mix(lid, [96, 40, 40], 0.6);
}

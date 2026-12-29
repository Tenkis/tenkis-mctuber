// Finds the parts of a face that can move. The painted closed eyes tell where the eyes
// are and what covers them, the painted mouths where the mouth is and how far it opens.
// Pure functions. Coordinates are pixels of the classic skin, from the face's top left.
import { cellColors, common, distance, insideOf, isEye, lipsOn, luminance, shade, study } from './auto-face.js';
import { unpack } from './skin-core.js';

const rgb = (color) => unpack(color).slice(0, 3);
const middle = (list) => list.reduce((a, b) => a + b, 0) / list.length;

export function faceParts(normal, expr, k) {
  const n = 8 * k;
  const spots = (map) => [...map].filter(([i]) => i < 2 * n * n).map(([i, color]) => ({ layer: i >= n * n ? 1 : 0, x: i % n, y: Math.floor((i % (n * n)) / n), color }));
  const layerOf = (list) => (list.filter((p) => p.layer).length * 2 > list.length ? 1 : 0);
  const inner = cellColors(normal, k, 0);
  const outer = cellColors(normal, k, 1);
  const cells = inner.map((c, i) => outer[i] ?? c);
  const face = study(inner);

  const shut = spots(expr.closed);
  const eyes = [];
  for (const side of ['right', 'left']) {
    // The avatar's right eye is on the left half.
    const dots = shut.filter((p) => (p.x < n / 2) === (side === 'right'));
    if (!dots.length) continue;
    const layer = layerOf(dots);
    const [x0, x1] = [Math.min(...dots.map((p) => p.x)), Math.max(...dots.map((p) => p.x)) + 1];
    const [y0, y1] = [Math.min(...dots.map((p) => p.y)), Math.max(...dots.map((p) => p.y)) + 1];
    const under = (x, y) => rgb(normal[layer * n * n + y * n + x]);
    const open = dots.map((p) => ({ ...p, rgb: under(p.x, p.y) }));

    // The white of the eye is its brightest colour, the iris what is clearly darker.
    const light = open.reduce((best, p) => (luminance(p.rgb) > luminance(best.rgb) ? p : best));
    const white = common(open.filter((p) => distance(p.rgb, light.rgb) < 60).map((p) => p.rgb)).color;
    const dark = open.filter((p) => distance(p.rgb, white) > 70 && distance(p.rgb, face.tone) > 40);
    const whites = open.filter((p) => distance(p.rgb, white) < 70).length;
    let iris = null;
    if (dark.length && whites && luminance(white) > 120 && whites >= dark.length * 0.4) {
      const box = [Math.min(...dark.map((p) => p.x)), Math.min(...dark.map((p) => p.y)), Math.max(...dark.map((p) => p.x)) + 1, Math.max(...dark.map((p) => p.y)) + 1];
      // Lashes go all the way across: that is no iris.
      if (box[2] - box[0] < x1 - x0) iris = { x: box[0] / k, y: box[1] / k, w: (box[2] - box[0]) / k, h: (box[3] - box[1]) / k, color: common(dark.map((p) => p.rgb)).color };
    }

    // Whole pixels are too coarse for a sliding lid: there lid and lashes get finer. An
    // eye one pixel high is nothing but lashes when it is closed.
    const rows = [...Array(y1 - y0).keys()].map((i) => dots.filter((p) => p.y === y0 + i).map((p) => p.color));
    const thin = k === 1 && rows.every((colors) => new Set(colors).size === 1);
    const near = [];
    const [c0, c1, r0, r1] = [Math.floor(x0 / k), Math.ceil(x1 / k), Math.floor(y0 / k), Math.ceil(y1 / k)];
    for (let y = r0 - 1; y <= r1; y++) {
      for (let x = c0 - 1; x <= c1; x++) {
        const at = y * 8 + x;
        if (x >= 0 && x < 8 && y >= 0 && y < 8 && !(x >= c0 && x < c1 && y >= r0 && y < r1) && face.kind[at] === 'skin') near.push(face.cells[at]);
      }
    }
    const lid = near.length ? common(near).color : face.tone;
    const closed = thin
      ? { thin, lid: rows.length > 1 ? rgb(rows[0][0]) : shade(lid, 0.97), line: rgb(rows.at(-1)[0]) }
      : { thin, dots: dots.map((p) => ({ x: p.x / k, y: p.y / k, w: 1 / k, h: 1 / k, color: rgb(p.color) })) };

    // Brows: the skin's own ones move, others are drawn where there is bare skin.
    let brow = null;
    if (r0 > 0) {
      const row = [...Array(c1 - c0).keys()].map((i) => (r0 - 1) * 8 + c0 + i);
      const kinds = row.map((i) => face.kind[i]);
      const own = kinds.every((kind) => isEye(kind) && kind !== 'white');
      if (own || kinds.every((kind) => kind === 'skin')) {
        const color = own ? common(row.map((i) => face.cells[i])).color : face.hairTone && distance(face.hairTone, face.tone) > 60 ? shade(face.hairTone, 0.85) : shade(face.tone, 0.42);
        brow = { color, under: lid, drawn: own };
      }
    }
    eyes.push({ side, layer, x0: x0 / k, x1: x1 / k, y0: y0 / k, y1: y1 / k, white, iris, closed, brow, under: lid });
  }

  // Hair over one eye: a single brow looks like a mistake.
  if (eyes.some((eye) => !eye.brow)) for (const eye of eyes) eye.brow = null;

  // ---- Mouth
  const box = (list) => [Math.min(...list.map((p) => p.x)), Math.min(...list.map((p) => p.y)), Math.max(...list.map((p) => p.x)) + 1, Math.max(...list.map((p) => p.y)) + 1].map((v) => v / k);
  const [talk, loud] = [spots(expr.talk), spots(expr.loud)];
  const lips = talk.length ? talk : loud;
  if (!lips.length) return { eyes, mouth: null };
  const [a0, b0, a1, b1] = box(lips);
  const [c0, , c1] = box(loud.length ? loud : lips);
  const height = loud.length ? box(loud)[3] - box(loud)[1] : 2;
  const at = Math.min(7, Math.floor((b0 + b1) / 2)) * 8;
  const beside = common([1, 2, 5, 6].map((x) => cells[at + x])).color;
  // The mouth that the skin itself has, to be covered while another one shows.
  const layer = layerOf(lips);
  const own = [];
  for (let y = Math.floor(b0 * k); y < b1 * k; y++) {
    for (let x = Math.floor(a0 * k); x < a1 * k; x++) {
      const color = normal[layer * n * n + y * n + x];
      if ((color & 255) > 127 && distance(rgb(color), beside) > 28) own.push({ x: x / k, y: y / k, w: 1 / k, h: 1 / k, color: rgb(color) });
    }
  }
  const painted = common(lips.map((p) => rgb(p.color))).color;
  const others = loud.map((p) => rgb(p.color)).filter((c) => distance(c, painted) > 12);
  const wide = Math.min(3, a1 - a0);
  const [top, bottom] = [Math.min(...own.map((p) => p.y)), Math.max(...own.map((p) => p.y + p.h))];
  const lip = own.length ? common(own.map((p) => p.color)).color : painted;
  // Drawn by hand, or the colour that goes with a face without a mouth?
  const byHand = distance(painted, lipsOn(beside)) > 8;
  const mouth = {
    layer,
    x: middle([a0, a1]),
    y: own.length ? (top + bottom) / 2 : middle([b0, b1]),
    wide,
    widest: Math.max(wide, c1 - c0),
    high: Math.min(2.6, height),
    ownHigh: own.length ? bottom - top : 0,
    lip,
    inside: own.length && byHand ? painted : !own.length && others.length ? common(others).color : insideOf(lip, beside),
    own,
    under: beside,
  };
  return { eyes, mouth };
}

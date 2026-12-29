// Mouth, eyes, wrists, jumps, designed faces and settings.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { autoExpressions } from '../app/js/auto-face.js';
import { isCape } from '../app/js/cape.js';
import { DEFAULTS, isPoseKey, merge, tidy } from '../app/js/defaults.js';
import { faceParts } from '../app/js/face-parts.js';
import { buildRig, flipped, isBlank, lipsOf, mirrored, PIECES, placeOf, resized, sideOf, sprite, tidyRig } from '../app/js/face-rig.js';
import { Hop } from '../app/js/hop.js';
import { jawWide, POSES, Rig } from '../app/js/motion.js';
import { coveredBy, expression, faceShape, Lid, Lips } from '../app/js/signs.js';
import * as skin from '../app/js/skin-core.js';
import * as solver from '../app/js/solver.js';
import { Sway } from '../app/js/sway.js';

// ---- What a face shows

// The points of a face one unit high, with its mouth open by `gap`.
function facePoints(gap = 0) {
  const points = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  const put = (i, x, y) => (points[i] = { x, y });
  put(10, 0.5, 0.2);
  put(152, 0.5, 0.8);
  put(13, 0.5, 0.65 - gap * 0.3);
  put(14, 0.5, 0.65 + gap * 0.3);
  for (const [i, x] of [[33, 0.38], [133, 0.44], [263, 0.62], [362, 0.56]]) put(i, x, 0.42);
  return points;
}

test('lips: closed is closed, speech shows, and a mouth that never closes is learned', () => {
  const lips = new Lips();
  const at = (gap, from, ms) => {
    let open;
    for (let t = from; t < from + ms; t += 33) open = lips.next(facePoints(gap), 1, 720, t);
    return open;
  };
  assert.ok(at(0.002, 0, 2000) < 0.03);
  assert.ok(at(0.03, 2000, 300) > 0.18);
  assert.ok(at(0.12, 2300, 300) > at(0.03, 2600, 300));
  assert.ok(at(0.01, 3000, 60000) < 0.06, 'lips that never quite meet');
});

test('a hand before the eyes or the mouth is noticed, one beside the face is not', () => {
  const hand = (x, y) => Array.from({ length: 21 }, (_, i) => ({ x: x + (i % 4) * 0.02, y: y - i * 0.004 }));
  assert.deepEqual(coveredBy([], facePoints(), 1), { eyes: false, mouth: false, close: false });
  assert.equal(coveredBy([hand(0.38, 0.45)], facePoints(), 1).eyes, true);
  assert.equal(coveredBy([hand(0.47, 0.68)], facePoints(), 1).mouth, true);
  assert.equal(coveredBy([hand(0.95, 0.9)], facePoints(), 1).close, false);
});

test('an eyelid opens on its way up, not only when the eye is wide open', () => {
  const lid = new Lid();
  const scores = [...Array(30).fill(0.1), 0.4, 0.8, 0.9, 0.85, 0.55, 0.4];
  const shut = scores.map((score, i) => lid.next(score, 0.5, i * 16, 0.016));
  assert.equal(shut[29], false);
  assert.deepEqual(shut.slice(30), [false, true, true, true, false, false]);
});

test('a quick blink counts before the mark, a lid that sinks slowly or stays half down does not', () => {
  const run = (scores, wait) => {
    const lid = new Lid();
    return scores.map((score, i) => lid.next(score, 0.5, i * 33, 0.033, wait));
  };
  const open = Array(20).fill(0.05);
  assert.ok(run([...open, 0.2, 0.49, 0.2, 0.05]).some(Boolean), 'down and up at once');
  assert.ok(!run([...open, ...Array.from({ length: 30 }, (_, i) => 0.05 + i * 0.015), ...Array(20).fill(0.49)]).some(Boolean), 'slowly down to a book');
  assert.equal(run([...open, 0.3, ...Array(20).fill(0.49)]).at(-1), false, 'down to a book at once: open again after a moment');
  // With a hand near the face closed eyes need a while. A blink is over by then.
  assert.ok(run([...open, 0.7, 0.3, 0.05], 100).some(Boolean));
  assert.ok(!run([...open, 0.3, 0.4, 0.3, 0.05], 100).some(Boolean));
});

test('looks and brows go the right way, mirrored or not', () => {
  const score = { eyeLookOutLeft: 0.8, eyeLookInRight: 0.8, browOuterUpLeft: 0.6, mouthSmileLeft: 0.5, mouthSmileRight: 0.5 };
  const [aside, up, , smile, higher] = expression(score, false);
  assert.ok(aside > 0.7 && up === 0 && smile === 0.5 && higher > 0.2);
  const mirror = expression(score, true);
  assert.equal(mirror[0], -aside);
  assert.equal(mirror[4], -higher);
});

// A flat face with brows and mouth, turned and moved in front of the camera, and its matrix.
function shapedFace({ brows = [0.3, 0.3], corners = 0, wide = 0.6, q = [0, 0, 0, 1], at = [0.5, 0.5], size = 0.12 }) {
  const points = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const put = (list, x, y) => {
    const [a, b, c] = solver.qRotate(q, [x * size, y * size, 0]);
    for (const i of list) points[i] = { x: at[0] + a, y: at[1] - b, z: -c / 0.8 };
  };
  put([1], 0, 0);
  put([263], 0.5, 0.3);
  put([362], 0.2, 0.3);
  put([33], -0.5, 0.3);
  put([133], -0.2, 0.3);
  put([334, 296, 336, 293], 0.35, 0.3 + brows[0]);
  put([105, 66, 107, 63], -0.35, 0.3 + brows[1]);
  put([291], wide / 2, -0.4 + corners);
  put([61], -wide / 2, -0.4 + corners);
  put([13, 14], 0, -0.4);
  const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((axis) => solver.qRotate(q, axis));
  return faceShape(points, axes.flatMap((axis) => [...axis, 0]).concat(0, 0, -50, 1), 1);
}

test('brows and mouth are measured the same whichever way the head points', () => {
  const plain = shapedFace({});
  assert.ok(Math.abs(plain.left - 0.3) < 0.01 && Math.abs(plain.wide - 0.6) < 0.01 && Math.abs(plain.corners) < 0.01);
  for (const turn of [[0, 0.35, 0], [0, -0.3, 0], [0.4, 0, 0], [0, 0, 0.4]]) {
    const { left, right, wide } = shapedFace({ q: solver.qFromYPR(...turn) });
    assert.ok(Math.abs(left - 0.3) < 0.02 && Math.abs(right - 0.3) < 0.02 && Math.abs(wide - 0.6) < 0.03, `${turn}: ${left} ${right} ${wide}`);
  }
  assert.ok(shapedFace({ brows: [0.38, 0.3] }).left > shapedFace({ brows: [0.38, 0.3] }).right + 0.07);
  assert.ok(shapedFace({ corners: -0.06 }).corners < -0.05);
});

test('raised brows, a frown, pouting and sad lips show, one at a time', () => {
  const live = (over) => expression({}, false, shapedFace(over));
  const shows = (over) => run({}, (rig, t) => rig.setFace(looks(0, { live: live(t < 1500 ? {} : over) }), t), 2500).f;
  const [, , up] = shows({ brows: [0.36, 0.36] });
  assert.ok(up > 0.7, `raised ${up}`);
  const [, , down] = shows({ brows: [0.26, 0.26] });
  assert.ok(down < -0.6, `frowns ${down}`);
  const one = shows({ brows: [0.36, 0.3] });
  assert.ok(one[7] > 0.3, `one brow ${one[7]}`);
  assert.ok(shows({ wide: 0.45 })[8] < -0.6 && shows({ wide: 0.74 })[8] > 0.5);
  assert.ok(shows({ corners: -0.06 })[3] < -0.5);
  const still = shows({ brows: [0.305, 0.296], wide: 0.61, corners: 0.005 });
  assert.ok([2, 3, 7, 8].every((i) => Math.abs(still[i]) < 0.02), `${still}`);
});

test('a long laugh is not taken for the usual face', () => {
  const live = (over, smile = 0) => expression({ mouthSmileLeft: smile, mouthSmileRight: smile }, false, shapedFace(over));
  const f = run({}, (rig, t) => rig.setFace(looks(0, { live: t > 1500 && t < 14000 ? live({ brows: [0.27, 0.27], wide: 0.8 }, 0.9) : live({}), jaw: t > 1500 && t < 14000 ? 0.6 : 0 }), t), 15000).f;
  assert.ok(Math.abs(f[2]) < 0.05 && Math.abs(f[8]) < 0.05, `${f}`);
});

// ---- Wrists and jumps

test('a wrist folds with the palm and the fingers, and hardly sideways', () => {
  const limb = solver.solveLimb([0, -1, 0], [0, 0, 1]); // forearm to the front
  const bend = (...hand) => Math.hypot(...solver.palmBend(limb, ...hand));
  assert.ok(bend([0, 0, 1], [0, 0, 1], [1, 0, 0]) < 0.05, 'straight');
  assert.ok(bend([0, -0.3, 1], [0, -0.2, 1], [1, 0, 0]) < 0.1, 'as good as straight');
  assert.ok(bend([0, -1, 0.3], [0, -1, 0], [1, 0, 0]) > 1.3, 'folded');
  assert.ok(bend([0, -0.6, 1], [0, -1, -0.4], [1, 0, 0]) > 1.2, 'fingers that hang down');
  assert.ok(bend([0, -0.2, 1], [0, -0.5, -1], [1, 0, 0], 0) < 0.1, 'a fist');
  assert.ok(bend([0.8, 0, 0.6], [0.8, 0, 0.6], [0.6, 0, -0.8]) < 0.4, 'sideways');
});

test('jumps from the shoulders: a leap is one, getting up and crouching are not', () => {
  const play = (height, ms) => {
    const hop = new Hop();
    const seen = { up: 0, sink: 0 };
    for (let t = 0; t < ms; t += 33) {
      const { up, sink } = hop.next(height(t / 1000), t);
      seen.up = Math.max(seen.up, up);
      seen.sink = Math.min(seen.sink, sink);
    }
    return seen;
  };
  const leap = play((s) => (s > 3 && s < 3.5 ? 0.9 * Math.sin(((s - 3) / 0.5) * Math.PI) : 0), 6000);
  assert.ok(leap.up > 4, `jumped ${leap.up}`);
  const rises = play((s) => Math.min(1, Math.max(0, s - 3)), 6000);
  assert.equal(rises.up, 0);
  const crouch = play((s) => (s > 3 && s < 5 ? -0.8 : 0) + 0.01 * Math.sin(s * 40), 9000);
  assert.ok(crouch.sink < -3 && crouch.up === 0, `sank ${crouch.sink}, rose ${crouch.up}`);
  assert.equal(play((s) => 0.02 * Math.sin(s * 30), 5000).up, 0);
});

// ---- Hair and cape

test('hair and cape lag behind a turn and come to rest', () => {
  const frame = { o: [0, 0, 0], p: [0, 0, 0, 1], b: [0, 0, 0, 1], h: [0, 0, 0, 1], g: 0 };
  const sway = new Sway();
  let seconds = 0;
  const go = (over, time) => {
    let out;
    for (let t = 0; t < time; t += 1 / 60) out = sway.next({ ...frame, ...over }, (seconds += 1 / 60), 1 / 60);
    return out;
  };
  go({}, 2);
  assert.ok(Math.hypot(...go({ h: solver.qFromYPR(0.8, 0, 0) }, 0.05).hair) > 0.2);
  assert.ok(Math.hypot(...go({ h: solver.qFromYPR(0.8, 0, 0) }, 3).hair) < 0.02);
  assert.ok(Math.abs(go({}, 3).cape[1]) < 0.02);
});

test('capes are known by their size, skins are not capes', () => {
  for (const [width, height] of [[64, 32], [128, 64], [46, 22], [22, 17]]) assert.ok(isCape({ width, height }), `${width} x ${height}`);
  for (const [width, height] of [[64, 64], [50, 50], [22, 22], [2048, 1024]]) assert.ok(!isCape({ width, height }), `${width} x ${height}`);
});

test('the list of capes holds names and addresses, nothing else', () => {
  const { capes } = JSON.parse(fs.readFileSync(new URL('../app/capes.json', import.meta.url), 'utf8'));
  assert.ok(capes.length > 20);
  for (const cape of capes) {
    assert.deepEqual(Object.keys(cape), ['name', 'hash']);
    assert.match(cape.hash, /^[0-9a-f]{32,64}$/);
  }
  assert.equal(new Set(capes.map(({ hash }) => hash)).size, capes.length);
});

// ---- Designed faces

const TONE = [200, 150, 120, 255];
function plainSkin() {
  const data = new Uint8ClampedArray(64 * 64 * 4);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const color = y < 2 ? [60, 30, 10, 255] : y === 4 && (x === 1 || x === 6) ? [255, 255, 255, 255] : y === 4 && (x === 2 || x === 5) ? [40, 60, 200, 255] : TONE;
      data.set(color, ((y + 8) * 64 + x + 8) * 4);
    }
  }
  return skin.normalizeSkin({ width: 64, height: 64, data });
}
function plainRig() {
  const { img, k } = plainSkin();
  const normal = skin.readFace(img, k);
  const parts = faceParts(normal, autoExpressions(normal, k), k);
  const rig = buildRig(parts, (x0, y0, x1, y1) => sprite(x1 - x0, y1 - y0, (x, y) => `#${skin.unpack(normal[(y0 + y) * 8 + x0 + x]).slice(0, 3).map((n) => n.toString(16).padStart(2, '0')).join('')}`), 8);
  return { parts, rig };
}

test('the parts of a face are found and become a rig that looks the same', () => {
  const { parts, rig } = plainRig();
  assert.deepEqual(parts.eyes.map(({ side, x0, x1, y0, y1 }) => [side, x0, x1, y0, y1]), [['right', 1, 3, 4, 5], ['left', 5, 7, 4, 5]]);
  assert.deepEqual(parts.eyes[0].iris.color, [40, 60, 200]);
  assert.ok(parts.mouth && Math.abs(parts.mouth.x - 4) < 0.01);
  assert.deepEqual(placeOf(rig, 'right', 'eye'), [2, 4.5, 2, 1]);
  assert.deepEqual(placeOf(rig, 'left', 'eye'), [6, 4.5, 2, 1]);
  assert.deepEqual(rig.own, { eye: false, pupil: false, closed: false, brow: false }, 'both sides alike');
  // The pupil has moved out of the eye, and the skin below is plain.
  assert.ok(rig.right.eye.picture.px.every((c) => c === '#ffffff'));
  assert.equal(rig.right.pupil.picture.px[0], '#283cc8');
  assert.equal(rig.skin.px[4 * 8 + 1], '#c89678');
  assert.equal(rig.skin.px[0], null);
});

test('the mouth is a line in a shade of the skin that opens, and the skin keeps its own', () => {
  const { parts, rig } = plainRig();
  const tone = [200, 150, 120];
  const { lip, inside } = parts.mouth;
  assert.ok(tone.every((n, i) => lip[i] < n * 0.95 && inside[i] < lip[i] * 0.8), 'darker shades of the skin');
  assert.ok(lip[0] / lip[1] > (1.2 * tone[0]) / tone[1], 'with some pink');
  assert.ok(rig.lips.w > 1.2 * rig.lips.openMax, 'always wider than high');
  const { img, k } = plainSkin();
  const brown = skin.pack(120, 60, 50);
  for (const x of [3, 4]) skin.writeFacePixel(img, k, 6 * 8 + x, brown);
  const normal = skin.readFace(img, k);
  const { mouth } = faceParts(normal, autoExpressions(normal, k), k);
  assert.deepEqual(mouth.lip, [120, 60, 50]);
  assert.deepEqual([lipsOf(mouth).w, lipsOf(mouth).openMin], [2, 1], 'opens from the size it has');
});

test('the left side of a rig mirrors the right one until it is drawn apart', () => {
  const { rig } = plainRig();
  rig.right.pupil.x = 0.3;
  assert.equal(sideOf(rig, 'left').pupil.x, -0.3);
  assert.equal(sideOf(rig, 'left').pupil.flip, true);
  rig.own.pupil = true;
  rig.left.pupil = mirrored(rig.right).pupil;
  assert.equal(sideOf(rig, 'left').pupil.x, -0.3);
  assert.equal(sideOf(rig, 'left').pupil.flip, false);
  const picture = sprite(3, 1, (x) => ['#110000', null, '#330000'][x]);
  assert.deepEqual(flipped(picture).px, ['#330000', null, '#110000']);
  assert.deepEqual(resized(picture, 5, 1).px, [null, '#110000', null, '#330000', null]);
  assert.ok(isBlank(sprite(2, 2)));
});

test('a rig out of a file is taken as far as it makes sense', () => {
  const { rig } = plainRig();
  assert.deepEqual(tidyRig(JSON.parse(JSON.stringify(rig)), rig), rig);
  assert.equal(tidyRig('nonsense', rig), rig);
  const odd = tidyRig({ eyes: true, layer: 'x', right: { eye: { w: 1e9, x: null, picture: { w: 1e6, h: 1, px: [] } }, pupil: { picture: { w: 1, h: 1, px: ['url(x)'] } } }, lips: { line: 'red' }, more: 1 }, rig);
  assert.equal(odd.eyes, true);
  assert.equal(odd.layer, rig.layer);
  assert.equal(odd.right.eye.w, 8);
  assert.equal(odd.right.eye.x, rig.right.eye.x);
  assert.deepEqual(odd.right.eye.picture, rig.right.eye.picture);
  assert.deepEqual(odd.right.pupil.picture.px, [null]);
  assert.equal(odd.lips.line, rig.lips.line);
  assert.ok(!('more' in odd));
  assert.deepEqual(Object.keys(odd.right).sort(), [...PIECES].sort());
});

test('expressions can be painted on every side of the head', () => {
  const { img, k, expr } = { ...plainSkin(), expr: { closed: new Map(), talk: new Map(), loud: new Map() } };
  const red = skin.pack(255, 0, 0);
  const at = skin.HEAD_SIDES.indexOf('left') * 128 + 5;
  expr.closed.set(at, red);
  const side = skin.readFace(img, k, 'left');
  assert.equal(skin.composeSide(side, expr, k, 'left', { left: 1, right: 0 }, 0)[5], red);
  assert.equal(skin.composeSide(side, expr, k, 'left', { left: 0, right: 1 }, 0)[5], side[5]);
  assert.equal(skin.composeSide(side, expr, k, 'right', { left: 1, right: 1 }, 0)[5], skin.readFace(img, k, 'right')[5]);
  // They don't leak into the front, and survive being saved.
  assert.deepEqual([...skin.composeFace(skin.readFace(img, k), expr, k, { left: true, right: true }, 0)], [...skin.readFace(img, k)]);
  assert.deepEqual([...skin.unpackExpressions(JSON.parse(JSON.stringify(skin.packExpressions(expr))), k).closed], [[at, red]]);
});

// ---- Settings that change how things move

const run = (settings, each, ms = 1500) => {
  const rig = new Rig();
  let frame;
  for (let t = 0; t <= ms; t += 16) {
    each(rig, t);
    frame = rig.next(t, { ...DEFAULTS, mode: 'near', stool: false, idle: false, ...settings });
    for (const n of [frame.o, frame.p, frame.b, frame.h, ...frame.l, frame.f].flat()) assert.ok(Number.isFinite(n));
  }
  return frame;
};
const looks = (yaw, over = {}) => ({ q: solver.qFromYPR(yaw, 0, 0), p: [0, 0, -40], eyes: { left: 0, right: 0 }, jaw: 0, ...over });
const headYaw = (f) => solver.qToYPR(solver.qMul(solver.qMul(f.p, f.b), f.h))[0];

test('the head never turns faster than it may', () => {
  const turn = (rig, t) => rig.setFace(looks(t < 700 ? 0 : 0.9), t);
  const free = headYaw(run({}, turn, 900));
  const slow = headYaw(run({ headSpeed: 1 }, turn, 900));
  assert.ok(free > 0.6 && slow < 0.3, `${free} ${slow}`);
  assert.ok(headYaw(run({ headSpeed: 1 }, turn, 2500)) > 0.8);
});

test('blinking by itself: never, always, or while no camera looks', () => {
  const blinks = (settings, seen) => {
    let count = 0;
    let shut = 0;
    const rig = new Rig();
    for (let t = 0; t < 20000; t += 16) {
      if (seen) rig.setFace(looks(0), t);
      const { e } = rig.next(t, { ...DEFAULTS, ...settings });
      if (e[0] && !shut) count++;
      shut = e[0];
    }
    return count;
  };
  assert.equal(blinks({ autoBlink: 'never' }, false), 0);
  assert.equal(blinks({ autoBlink: 'alone' }, true), 0);
  assert.ok(blinks({ autoBlink: 'alone' }, false) > 2);
  assert.ok(blinks({ autoBlink: 'always' }, true) > 2);
});

test('a face that leaves the picture does not keep its eyes shut', () => {
  const shut = (t, till) => run({}, (rig, now) => now < t && rig.setFace(looks(0, { eyes: { left: now > 700 ? 1 : 0, right: now > 700 ? 1 : 0 } }), now), till).e;
  assert.deepEqual(shut(900, 950), [1, 1]);
  assert.deepEqual(shut(900, 1200), [0, 0]);
});

test('eyes that look down at a screen all the time look straight ahead', () => {
  const live = (down) => [0, -down, 0, 0, 0];
  const at = (ms) => run({}, (rig, t) => rig.setFace(looks(0, { live: live(t < 1600 ? 0 : 0.5) }), t), ms).f[1];
  assert.ok(at(2200) < -0.6, `glances down: ${at(2200)}`);
  assert.ok(at(40000) > -0.1, `got used to it: ${at(40000)}`);
});

test('holding still can last forever', () => {
  const gone = (rig, t) => t < 1600 && rig.setFace(looks(t < 700 ? 0 : 0.6), t);
  assert.ok(headYaw(run({ hold: 30 }, gone, 60000)) > 0.5);
  assert.ok(Math.abs(headYaw(run({ hold: 1 }, gone, 6000))) < 0.1);
});

test('arms at rest bend as much as they are set to', () => {
  const bend = (restBend) => run({ restBend }, () => {}).l[0][4];
  assert.ok(Math.abs(bend(75) - bend(15) - Math.PI / 3) < 0.02);
});

test('a loud mouth needs more than a talking one, whatever the setting', () => {
  assert.ok(jawWide(0) > 1.5 && jawWide(1) > jawWide(0));
});

test('old and broken settings are put right', () => {
  const load = (saved) => tidy(merge(DEFAULTS, saved), saved);
  assert.equal(load({ showLines: false }).lines, 'off');
  assert.equal(load({ showLines: true }).lines, 'lines');
  assert.equal(load({ autoBlink: false }).autoBlink, 'never');
  assert.equal(load({ autoBlink: true }).autoBlink, 'alone');
  const s = load({ keys: { yuru: 'y', dans: 'dd', bel: 'h' }, look: { lights: [{ kind: 'lamp', power: 2, x: 'far' }, { kind: 'laser' }, 5] } });
  assert.deepEqual([s.keys.yuru, s.keys.dans, s.keys.bel], ['y', '', '']);
  assert.equal(s.look.lights.length, 1);
  assert.deepEqual([s.look.lights[0].power, s.look.lights[0].x], [2, 14]);
  assert.deepEqual(load({ look: { lights: 'none' } }).look.lights, []);
});

test('every pose has its place in the list of keys, and no key is used twice', () => {
  assert.deepEqual(Object.keys(DEFAULTS.keys).sort(), Object.keys(POSES).sort());
  const used = Object.values(DEFAULTS.keys).filter(Boolean);
  assert.equal(new Set(used).size, used.length);
  assert.ok(used.every(isPoseKey));
  for (const key of ['c', 'h', '', 'ab', '!']) assert.ok(!isPoseKey(key), key);
  assert.ok(isPoseKey('ş'));
});

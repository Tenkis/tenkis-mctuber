import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { autoExpressions, paintedBefore } from '../app/js/auto-face.js';
import { Mouth } from '../app/js/mouth.js';
import * as skin from '../app/js/skin-core.js';
import * as solver from '../app/js/solver.js';
import { choose, isCloseUp, squareAround, squareAroundHead } from '../app/js/focus.js';
import { DEFAULTS, tidy } from '../app/js/defaults.js';
import { LANGUAGES, WORDS } from '../app/js/i18n.js';
import { Ahead, Facing, Patience } from '../app/js/facing.js';
import { Lean } from '../app/js/lean.js';
import { VIEW } from '../app/js/place.js';
import { borrows, isThere, isThing, pairHands, Sight, wristAtHand } from '../app/js/hands.js';
import { handFar, rayOf, Reach } from '../app/js/reach.js';
import { PACE, Pace, Raised, towards } from '../app/js/pace.js';
import { pointInVideo } from '../app/js/player.js';
import { Stance } from '../app/js/stance.js';
import { legVector, reachTo } from '../app/js/feet.js';
import { OneEuro, POSES, Rig, followFrame, isActing, tuning } from '../app/js/motion.js';

const { createServer } = createRequire(import.meta.url)('../server.js');

const near = (a, b, eps = 1e-3) => a.forEach((n, i) => assert.ok(Math.abs(n - b[i]) < eps, `${a} != ${b}`));
const image = (width, height, paint = () => [0, 0, 0, 0]) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 4);
  return { width, height, data };
};
const pixel = (img, x, y) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];

// ---- skins

test('slim arms are detected, wide arms are not', () => {
  const inSpare = (x, y) => x >= 54 && x < 56 && y >= 20 && y < 32;
  assert.equal(skin.normalizeSkin(image(64, 64, () => [200, 100, 50, 255])).slim, false);
  assert.equal(skin.normalizeSkin(image(64, 64, (x, y) => (inSpare(x, y) ? [0, 0, 0, 0] : [200, 100, 50, 255]))).slim, true);
});

test('legacy skins get a mirrored left arm and leg, and a solid hat is dropped', () => {
  const { img, legacy, slim } = skin.normalizeSkin(image(64, 32, (x, y) => [x * 4, y * 8, 7, 255]));
  assert.equal(legacy, true);
  assert.equal(slim, false);
  // Right arm front starts at (44,20); left arm front at (36,52), flipped.
  assert.deepEqual(pixel(img, 36, 52), pixel(img, 47, 20));
  // The right arm's outward side becomes the left arm's outward side.
  assert.deepEqual(pixel(img, 40, 52), pixel(img, 43, 20));
  assert.equal(pixel(img, 45, 10)[3], 0);
});

test('HD skins keep their scale, odd sizes are refused', () => {
  assert.equal(skin.normalizeSkin(image(256, 256, () => [1, 2, 3, 255])).k, 4);
  assert.throws(() => skin.normalizeSkin(image(100, 50)));
  assert.throws(() => skin.normalizeSkin(image(128, 96)));
  assert.throws(() => skin.normalizeSkin(image(32, 32)));
});

const TONE = [230, 180, 140, 255];
const faceSkin = (k = 1) =>
  skin.normalizeSkin(
    image(64 * k, 64 * k, (px, py) => {
      const x = Math.floor(px / k) - 8;
      const y = Math.floor(py / k) - 8;
      if (x < 0 || x > 7 || y < 0 || y > 7) return [0, 0, 0, 0];
      if (y < 2) return [60, 30, 10, 255];
      if (y === 4 && (x === 1 || x === 6)) return [255, 255, 255, 255];
      if (y === 4 && (x === 2 || x === 5)) return [40, 60, 200, 255];
      return TONE;
    }),
  );

for (const k of [1, 2]) {
  test(`automatic faces find the eyes and mouth (k=${k})`, () => {
    const s = faceSkin(k);
    const n = 8 * k;
    const expr = autoExpressions(skin.readFace(s.img, k), k);
    const cells = (map) => [...new Set([...map.keys()].map((i) => `${Math.floor((i % n) / k)},${Math.floor((i % (n * n)) / n / k)}`))].sort();
    assert.deepEqual(cells(expr.closed), ['1,4', '2,4', '5,4', '6,4']);
    assert.deepEqual(cells(expr.talk), ['3,6', '4,6']);
    assert.ok(expr.loud.size > expr.talk.size);
  });
}

// Faces as people draw them: 8 rows, a letter per pixel. `o` is the outer layer.
const COLORS = {
  h: [74, 50, 34], s: [217, 160, 119], d: [201, 143, 102], w: [255, 255, 255], b: [74, 98, 184], m: [140, 92, 64], k: [16, 15, 18],
  y: [232, 196, 106], p: [91, 47, 77], c: [25, 224, 208], g: [142, 153, 163], n: [107, 69, 48], M: [48, 51, 61], N: [60, 64, 76],
};
const drawn = (f, o = '') => {
  const img = image(64, 64, () => [0, 0, 0, 0]);
  [f, o].forEach((text, layer) => text.split(' ').forEach((row, y) => [...row].forEach((letter, x) => {
    if (COLORS[letter]) img.data.set([...COLORS[letter], 255], ((8 + y) * 64 + (layer ? 40 : 8) + x) * 4);
  })));
  return skin.readFace(img, 1);
};
const cellsOf = (map) => [...map.keys()].map((i) => `${i % 8},${Math.floor((i % 64) / 8)}${i >= 64 ? '+' : ''}`).sort().join(' ');

for (const [name, f, o, eyes, mouth] of [
  ['eyes, a nose and a mouth', 'hhhhhhhh hhhhhhhh hssssssh ssssssss swbssbws sssddsss ssmmmmss dssssssd', '', '1,4 2,4 5,4 6,4', '3,6 4,6'],
  ['tall eyes under lashes', 'yyyyyyyy yyyyyyyy yyyssyyy ykkssyky swbssbws swbssbws ssssssss dssssssd', '', '1,4 1,5 2,4 2,5 5,4 5,5 6,4 6,5', '3,6 4,6'],
  ['low eyes under long hair', 'pppppppp pppppppp pppppppp pppppppp pppppppp pppssppp pwbssbwp ssssssss', '', '1,6 2,6 5,6 6,6', '3,7 4,7'],
  ['black dots for eyes', 'yyyyyyyy yyyyyyyy yyssyysy ysssssss ssksskss ssksskss ssssssss dssssssd', '', '1,5 2,4 2,5 5,4 5,5 6,5', '3,6 4,6'],
  ['black hair touching black pupils', 'kkkkkkkk kkkkkkkk kkkkksk'.concat('k kkksskkk swksskws ssssssss ssssssss dssssssd'), '', '1,4 2,4 5,4 6,4', '3,6 4,6'],
  ['one eye behind hair', 'hhhhhhhh hhhhhhhh hhhhhhhh hhhhsshh hhhhsbwh hhhsssss hhssssss dssssssd', '', '5,4 6,4', '3,6 4,6'],
  ['dark skin', 'kkkkkkkk kkkkkkkk knnnnnnk nnnnnnnn nwknnkwn nnnnnnnn nnnnnnnn nnnnnnnn', '', '1,4 2,4 5,4 6,4', '3,6 4,6'],
  ['a mask on the outer layer', 'hhhhhhhh hhhhhhhh hhsshhsh hsssssss swbssbws ssssssss ssssssss ssssssss', 'hhhhhhhh h.hh.hhh ........ ........ ........ MNNNNNNM MMNNNNMM MMMMMMMM', '1,4 2,4 5,4 6,4', '3,6+ 4,6+'],
  ['glasses on the outer layer', 'hhhhhhhh hhhhhhhh hhsssshh ssssssss swbssbws ssssssss ssssssss dssssssd', 'hhhhhhhh hh....hh ........ ........ kMMkkMMk .kk..kk. ........ ........', '1,4 2,4 5,4 6,4', '3,6 4,6'],
  ['a robot', 'gggggggg gMMMMMMg gggggggg gkkkkkkg gcckkccg gkkkkkkg gggggggg gggggggg', '', '1,4 2,4 5,4 6,4', '3,6 4,6'],
]) {
  test(`automatic faces: ${name}`, () => {
    const normal = drawn(f, o);
    const expr = autoExpressions(normal, 1);
    assert.equal(cellsOf(expr.closed), eyes);
    assert.equal(cellsOf(expr.talk), mouth);
    // A shout is bigger than a word, and leaves the eyes alone.
    assert.ok(expr.loud.size >= 2 * expr.talk.size);
    for (const i of expr.loud.keys()) assert.ok(!expr.closed.has(i));
    for (const map of Object.values(expr)) for (const [i, color] of map) assert.notEqual(color, normal[i], 'a painted pixel shows');
  });
}

test('faces painted by older versions are told from drawn ones', () => {
  const normal = drawn('hhhhhhhh hhhhhhhh hssssssh ssssssss swbssbws swbssbws ssssssss dssssssd');
  const [inside, tongue] = [skin.pack(92, 26, 32), skin.pack(186, 72, 78)];
  const fill = (cells) => new Map(cells.map(([x, y, color]) => [y * 8 + x, color]));
  const tone = (f) => skin.pack(...COLORS.s.map((c) => Math.round(c * f)));
  const old = {
    closed: fill([1, 2, 5, 6].flatMap((x) => [[x, 4, tone(0.94)], [x, 5, tone(0.52)]])),
    talk: fill([[3, 6, inside], [4, 6, inside]]),
    loud: fill([...[2, 3, 4, 5].map((x) => [x, 6, inside]), [3, 7, tongue], [4, 7, tongue]]),
  };
  assert.deepEqual(paintedBefore(normal, old, 1).sort(), ['closed', 'loud', 'talk']);
  const byHand = { ...old, closed: fill([1, 2, 5, 6].flatMap((x) => [[x, 4, tone(1)], [x, 5, tone(1)]])), talk: fill([[3, 6, tongue], [4, 6, tongue]]) };
  assert.deepEqual(paintedBefore(normal, byHand, 1), ['loud']);
  assert.deepEqual(paintedBefore(normal, { closed: new Map(), talk: new Map(), loud: new Map() }, 1), []);
});

test('every side of the head can be read and painted', () => {
  const s = faceSkin();
  const red = skin.pack(255, 0, 0);
  const places = { front: [8, 8], back: [24, 8], right: [0, 8], left: [16, 8], top: [8, 0], bottom: [16, 0] };
  for (const [side, [x, y]] of Object.entries(places)) {
    skin.writeFacePixel(s.img, 1, 2 * 8 + 3, red, side);
    skin.writeFacePixel(s.img, 1, 64 + 5 * 8 + 1, red, side);
    assert.deepEqual(pixel(s.img, x + 3, y + 2), [255, 0, 0, 255]);
    assert.deepEqual(pixel(s.img, x + 32 + 1, y + 5), [255, 0, 0, 255]);
    assert.equal(skin.readFace(s.img, 1, side)[2 * 8 + 3], red);
  }
});

test('each eye closes on its own half and combines with the mouth', () => {
  const s = faceSkin();
  const normal = skin.readFace(s.img, 1);
  const expr = autoExpressions(normal, 1);
  const face = skin.composeFace(normal, expr, 1, { left: false, right: true }, 1);
  assert.notEqual(face[4 * 8 + 1], normal[4 * 8 + 1], 'avatar right eye = texture left half');
  assert.equal(face[4 * 8 + 6], normal[4 * 8 + 6]);
  assert.notEqual(face[6 * 8 + 3], normal[6 * 8 + 3]);
  assert.deepEqual([...skin.composeFace(normal, expr, 1, {}, 0)], [...normal]);
});

test('expressions survive saving, junk is ignored', () => {
  const s = faceSkin();
  const expr = autoExpressions(skin.readFace(s.img, 1), 1);
  const back = skin.unpackExpressions(JSON.parse(JSON.stringify(skin.packExpressions(expr))), 1);
  assert.deepEqual([...back.closed], [...expr.closed]);
  assert.equal(skin.unpackExpressions({ closed: [9999, 1, -1, 2, 'x', 3] }, 1).closed.size, 0);
  assert.equal(skin.unpackExpressions(undefined, 1).talk.size, 0);
});

// ---- solver

const matrixOf = (q, p = [0, 0, 0]) => {
  const [x, y, z] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((axis) => solver.qRotate(q, axis));
  return [...x, 0, ...y, 0, ...z, 0, ...p, 1];
};

test('head matrix round trip, mirrored turns the other way', () => {
  const q = solver.qFromYPR(0.5, -0.2, 0.1);
  near(solver.qToYPR(solver.headFromMatrix(matrixOf(q), false).q), [0.5, -0.2, 0.1]);
  near(solver.qToYPR(solver.headFromMatrix(matrixOf(q, [3, 1, -40]), true).q), [-0.5, -0.2, -0.1]);
  assert.equal(solver.headFromMatrix(matrixOf(q, [3, 1, -40]), true).p[0], -3);
});

// Rebuilds the two arm directions the way the 3D model does.
const limbDirections = ([x, y, z, w, bend]) => [
  solver.qRotate([x, y, z, w], [0, -1, 0]),
  solver.qRotate(solver.qMul([x, y, z, w], solver.qAboutX(-bend)), [0, -1, 0]),
];

test('solved arms point where the tracked arms point', () => {
  const cases = [
    [[0, -1, 0], [0, 0, 1]],
    [[1, 0, 0], [0, 1, 0]],
    [[0.3, -0.8, 0.5], [-0.7, 0.6, 0.3]],
    [[0, 1, 0.01], [0.6, 0.8, 0]],
    [[-0.9, -0.2, 0.1], [-0.2, 1, 0.4]],
    ...Object.values(POSES).filter((pose) => !pose.move).map((p) => [p.L.u, p.L.f]),
  ];
  for (const [u, f] of cases) {
    for (const fold of [1, -1]) {
      const limb = solver.solveLimb(u, f, { fold });
      const [gotU, gotF] = limbDirections(limb);
      near(gotU, solver.normalize(u), 0.01);
      // Nearly straight limbs trade a little accuracy for a calm twist.
      near(gotF, solver.normalize(f), Math.abs(limb[4]) > 0.55 ? 0.02 : 0.5);
      assert.ok(limb[4] * fold >= 0, 'joints only fold their own way');
      assert.ok(Math.abs(Math.hypot(...limb.slice(0, 4)) - 1) < 1e-6);
    }
  }
});

test('a straight leg turns with the toes', () => {
  const [x, y, z, w] = solver.solveLimb([0, -1, 0], [0, -1, 0], { fold: -1, forward: [1, -0.2, 0] });
  near(solver.qRotate([x, y, z, w], [0, 0, 1]), [1, 0, 0], 0.01);
});

test('hips and chest turn separately', () => {
  const { torso, pelvis } = solver.bodyBases([0, 1.4, -0.2], [0, 1.4, 0.2], [0.1, 0.9, 0], [-0.1, 0.9, 0]);
  near(torso.z, [1, 0, 0]);
  near(pelvis.z, [0, 0, 1]);
});

test('hand twist follows the palm', () => {
  const down = [0, -1, 0];
  assert.ok(Math.abs(solver.solveLimb(down, down, { across: [0, 0, 1] })[5]) < 0.02);
  assert.ok(Math.abs(solver.solveLimb(down, down, { across: [1, 0, 0] })[5] - Math.PI / 2) < 0.02);
});

test('looking down is not a blink', () => {
  assert.ok(solver.eyeClosedness(0.35, 0.8) < 0.3);
  assert.ok(solver.eyeClosedness(0.74, 0.88) > 0.55, 'closed eyes score as looking down too');
});

// ---- motion

const settings = {
  ...DEFAULTS, mode: 'body', stool: false,
  headGain: 1, bodyGain: 1, idle: true, idleAmount: 1, autoBlink: 'alone', pose: 'rahat', armTracking: true, bodyTracking: true, sense: 0.5,
  blinkTracking: true, blinkSensitivity: 0.6, separateEyes: true, mouth: 'both', mouthSensitivity: 0.5, mouthHold: 90, talkMove: 0, hold: 0,
};
const face = (over = {}) => ({ q: solver.qFromYPR(0, 0, 0), p: [0, 0, -40], eyes: { left: 0, right: 0 }, jaw: 0, ...over });
const run = (rig, from, ms, s = settings, each = () => {}) => {
  let frame;
  for (let t = from; t <= from + ms; t += 16) {
    each(t);
    frame = rig.next(t, s);
    for (const n of [frame.o, frame.p, frame.b, frame.h, ...frame.l].flat()) assert.ok(Number.isFinite(n));
  }
  return frame;
};

test('somebody is still there on a computer that needs a second for each look', () => {
  const rig = new Rig();
  rig.setFace(face(), 0);
  assert.ok(rig.sees(500));
  assert.ok(!rig.sees(1000));
  rig.patience = 2500; // what the tracker sets there
  assert.ok(rig.sees(1000));
  assert.ok(!rig.sees(3000));
});

test('head follows the face, relative to the calibrated position', () => {
  const rig = new Rig();
  const still = { ...settings, idle: false };
  // Whatever the first picture shows, somebody who stands there faces the camera.
  run(rig, 0, 500, still, (t) => rig.setFace(face({ q: solver.qFromYPR(0.3, 0.6, 0.2) }), t));
  let f = run(rig, 516, 900, still, (t) => rig.setFace(face({ q: solver.qFromYPR(0.8, 0, 0) }), t));
  const yaw = () => solver.qToYPR(solver.qMul(solver.qMul(f.p, f.b), f.h))[0];
  assert.ok(Math.abs(yaw() - 0.8) < 0.03, `yaw ${yaw()}`);
  rig.calibrate();
  f = run(rig, 1432, 300, still, (t) => rig.setFace(face({ q: solver.qFromYPR(0.8, 0, 0) }), t));
  assert.ok(Math.abs(yaw()) < 0.03);
});

test('winks, both-eye mode and mouth levels', () => {
  const rig = new Rig();
  const wink = (t) => rig.setFace(face({ eyes: { left: 0.95, right: 0.05 }, jaw: 0.6 }), t);
  assert.deepEqual(run(rig, 0, 100, settings, wink).e, [1, 0]);
  const both = new Rig();
  assert.deepEqual(run(both, 0, 100, { ...settings, separateEyes: false }, (t) => both.setFace(face({ eyes: { left: 0.95, right: 0.05 } }), t)).e, [0, 0]);
  assert.equal(run(rig, 232, 50, settings, wink).m, 2);
  assert.equal(run(rig, 300, 50, { ...settings, mouth: 'mic' }, wink).m, 0);
  rig.micMouth = 1;
  assert.equal(run(rig, 400, 50, { ...settings, mouth: 'mic' }, wink).m, 1);
});

test('a blink shows long enough and never as a wink', () => {
  const rig = new Rig();
  const seen = [];
  // At 60 frames a second the camera sees one eye close 33 ms before the other, and
  // the whole blink lasts two pictures.
  for (let t = 0; t < 1000; t += 16) {
    const left = t >= 500 && t < 566;
    const right = t >= 533 && t < 566;
    rig.setFace(face({ eyes: { left: left ? 0.9 : 0.05, right: right ? 0.9 : 0.05 } }), t);
    seen.push(rig.next(t, settings).e.join(''));
  }
  assert.ok(!seen.includes('10') && !seen.includes('01'), 'no wink');
  const shut = seen.filter((e) => e === '11').length * 16;
  assert.ok(shut >= 90 && shut <= 140, `${shut} ms`);
});

test('the mouth neither flutters nor shouts by accident', () => {
  const marks = { slack: 4, hold: 90, talkWait: 20 };
  const run = (value, length = 2000) => {
    const mouth = new Mouth();
    return Array.from({ length: Math.floor(length / 16) }, (_, i) => mouth.next(i * 16, value(i * 16), -48, -26, marks));
  };
  const changes = (levels) => levels.filter((level, i) => i && level !== levels[i - 1]).length;
  assert.ok(run((t) => (t >= 400 && t < 416 ? -8 : -70)).every((level) => level === 0), 'a click is not a word');
  assert.equal(changes(run((t) => -48 + 2 * Math.sin(t / 9))), 1, 'loudness right at the mark');
  assert.equal(changes(run((t) => -26 + 3 * Math.sin(t / 9))), 2, 'and at the mark for shouting');
  assert.ok(!run((t) => (t % 300 < 40 ? -20 : -34)).includes(2), 'a short peak is not a shout');

  const shout = run((t) => (t >= 400 && t < 1000 ? -12 : -70));
  assert.equal(shout[Math.round(500 / 16)], 2);
  assert.deepEqual(shout.filter((level, i) => level !== shout[i - 1]), [0, 1, 2, 1, 0], 'closes through a smaller mouth');
  assert.equal(shout[Math.round(1300 / 16)], 0);
  // Syllables still move the mouth.
  assert.ok(changes(run((t) => (t % 400 < 200 ? -36 : -70))) >= 8);
});

test('a wide vowel is only a shout when there is no microphone, or when it lasts', () => {
  const at = (micMouth, length) => {
    const rig = new Rig();
    rig.micMouth = micMouth;
    return run(rig, 0, length, settings, (t) => rig.setFace(face({ jaw: 0.6 }), t)).m;
  };
  assert.equal(at(null, 120), 2);
  assert.equal(at(1, 200), 1);
  assert.equal(at(1, 500), 2);
});

test('voice and mouth together: neither a voice nor a yawn alone opens it', () => {
  const at = (micMouth, jaw, tracked = true) => {
    const rig = new Rig();
    rig.micMouth = micMouth;
    return run(rig, 0, 400, { ...settings, mouth: 'agree' }, (t) => tracked && rig.setFace(face({ jaw }), t)).m;
  };
  assert.deepEqual([at(2, 0), at(0, 0.6), at(1, 0.6), at(2, 0.3)], [0, 0, 1, 2]);
  assert.equal(at(1, 0, false), 1, 'nobody in view: the voice decides');
  assert.equal(at(null, 0.6), 2, 'no microphone: the mouth decides');
});

test('acting poses win over the camera, resting ones do not', () => {
  const s = { ...settings, armTracking: true, idle: false };
  const straight = solver.solveLimb([1, 0, 0], [1, 0, 0]);
  const arm = (pose) => {
    const rig = new Rig();
    const see = (t) => ['AL', 'AR'].forEach((name) => rig.setLimb(name, straight, t));
    return run(rig, 0, 1500, { ...s, pose }, see).l[1];
  };
  const same = (a, b) => a.every((n, i) => Math.abs(n - b[i]) < 0.02);
  assert.ok(same(arm('bel'), arm('kavusuk')), 'hands on hips only while the arms are out of view');
  for (const pose of ['salla', 'kafa', 'kalp', 'yuz', 'omuz', 'alkis', 'dans']) {
    assert.ok(isActing(pose) && !same(arm(pose), arm('rahat')), pose);
  }
  assert.ok(!isActing('rahat') && !isActing('kavusuk'));
});

test('clapping hands meet and part', () => {
  const rig = new Rig();
  const s = { ...settings, idle: false, pose: 'alkis' };
  run(rig, 0, 1000, s);
  const gaps = [];
  for (let t = 1016; t < 2000; t += 16) {
    const [q, bend] = [rig.next(t, s).l[0]].map((l) => [l.slice(0, 4), l[4]])[0];
    const elbow = solver.qRotate(q, [1, -4, 0]);
    const fore = solver.qRotate(solver.qMul(q, solver.qAboutX(-bend)), [0, -6, 0]);
    gaps.push(5 + elbow[0] + fore[0]);
  }
  assert.ok(Math.min(...gaps) < 2.3 && Math.max(...gaps) > 3.4, `${Math.min(...gaps)} .. ${Math.max(...gaps)}`);
});

test('no mouth at all when nothing moves it', () => {
  const open = (mouth) => {
    const rig = new Rig();
    rig.micMouth = 2;
    rig.micOpen = 1;
    return run(rig, 0, 1500, { ...settings, mouth }).f[6];
  };
  assert.ok(open('off') < -0.9);
  assert.ok(open('mic') > 0.9);
});

test('whoever talks moves the head, unless a camera already sees it', () => {
  const sway = (tracked) => {
    const rig = new Rig();
    rig.micMouth = 1;
    const seen = [];
    for (let t = 0; t < 4000; t += 16) {
      if (tracked) rig.setFace(face(), t);
      const f = rig.next(t, { ...settings, idle: false, talkMove: 1 });
      if (t > 1500) seen.push(solver.qToYPR(f.h)[1]);
    }
    return Math.max(...seen) - Math.min(...seen);
  };
  assert.ok(sway(false) > 0.05 && sway(false) < 0.2, `${sway(false)}`);
  assert.ok(sway(true) < 0.01);
});

test('losing the face returns to idle and keeps blinking', () => {
  const rig = new Rig();
  run(rig, 0, 100, settings, (t) => rig.setFace(face(), t));
  rig.face.q = solver.qFromYPR(1, 0, 0);
  let blinks = 0;
  const f = run(rig, 2000, 12000, settings);
  const again = new Rig();
  for (let t = 0; t < 20000; t += 16) blinks += again.next(t, settings).e[0];
  assert.ok(Math.abs(solver.qToYPR(f.h)[0]) < 0.25);
  assert.ok(blinks > 5 && blinks < 200);
});

test('holds the last pose for the chosen time, then lets go', () => {
  const rig = new Rig();
  const s = { ...settings, idle: false, hold: 3 };
  run(rig, 0, 100, s, (t) => rig.setFace(face(), t));
  run(rig, 116, 900, s, (t) => rig.setFace(face({ q: solver.qFromYPR(0.8, 0, 0), eyes: { left: 1, right: 1 } }), t));
  const turned = (f) => solver.qToYPR(solver.qMul(solver.qMul(f.p, f.b), f.h))[0];
  const held = run(rig, 1032, 2800, s);
  assert.ok(turned(held) > 0.7, `held at ${turned(held)}`);
  assert.deepEqual(held.e, [0, 0], 'eyes do not stay shut');
  assert.ok(turned(run(rig, 3848, 2500, s)) < 0.05);
});

// A camera that trembles: the same small shake every time the test runs.
function shaking(size, seed = 11) {
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return () => (random() + random() + random() - 1.5) * 2 * size;
}
const degrees = (a, b) => solver.qAngle(solver.qMul(solver.qConj(a), b)) * 57.3;

// An arm measured `rate` times a second, drawn sixty times: [time, angle] of what is seen.
function drawnArm(angleAt, { rate = 30, seconds = 6, shake = () => 0, sense = 0.75 } = {}) {
  const rig = new Rig();
  const filter = new OneEuro();
  const seen = [];
  let shown;
  let measure = 0;
  for (let t = 0; t < seconds * 1000; t += 1000 / 60) {
    while (measure <= t) {
      const a = angleAt(measure / 1000);
      const bone = filter.tune(tuning(sense).limb).next([0.27 * Math.cos(a) + shake(), 0.27 * Math.sin(a) + shake(), 2.5 * shake()], measure, 0.35);
      rig.setFace(face(), measure);
      rig.setLimb('AL', solver.solveLimb(bone, bone), measure);
      measure += 1000 / rate;
    }
    shown = followFrame(shown, rig.next(t, { ...settings, idle: false, sense }), 1 / 60);
    seen.push({ t: t / 1000, q: shown.l[0].slice(0, 4), dir: limbDirections(shown.l[0])[0] });
  }
  return seen;
}

test('whoever holds still is shown still, though the camera trembles', () => {
  for (const sense of [0.5, 0.75]) {
    const seen = drawnArm(() => 0.2, { shake: shaking(0.005), sense }).filter((f) => f.t > 2);
    const jumps = seen.slice(3).map((f, i) => degrees(f.q, seen[i].q)); // within a twentieth of a second
    assert.ok(Math.max(...jumps) < 2.5, `jumps by ${Math.max(...jumps).toFixed(2)} degrees`);
    assert.ok(Math.sqrt(jumps.reduce((sum, n) => sum + n * n, 0) / jumps.length) < 0.5, 'hardly any trembling');
    near(seen.at(-1).dir, [Math.cos(0.2), Math.sin(0.2), 0], 0.05);
  }
});

test('moves are drawn evenly and without much delay, also on a slow computer', () => {
  for (const rate of [30, 15]) {
    const angleAt = (t) => 0.7 * Math.sin(t * 2);
    const seen = drawnArm(angleAt, { rate });
    const drawn = seen.map((f) => Math.atan2(f.dir[1], f.dir[0]));
    const speed = drawn.slice(1).map((a, i) => (a - drawn[i]) * 60 * 57.3);
    let worst = 0;
    for (let i = 120; i < speed.length - 4; i++) worst = Math.max(worst, Math.abs(speed[i] - (speed[i - 4] + speed[i + 4]) / 2));
    assert.ok(worst < 25, `${rate} pictures a second: speed jumps by ${worst.toFixed(1)}`);
    const late = (ms) => seen.reduce((sum, f, i) => sum + (f.t > 2 ? (drawn[i] - angleAt(f.t - ms / 1000)) ** 2 : 0), 0);
    const delay = Array.from({ length: 40 }, (_, i) => i * 10).sort((a, b) => late(a) - late(b))[0];
    assert.ok(delay <= (rate === 30 ? 90 : 140), `${rate} pictures a second: ${delay} ms late`);
  }
  // A small move of a few degrees still arrives.
  const small = drawnArm((t) => (t < 3 ? 0 : 0.06), { shake: shaking(0.003) }).at(-1);
  assert.ok(Math.abs(Math.atan2(small.dir[1], small.dir[0]) - 0.06) < 0.025);
});

test('nobody takes steps because the camera trembles', () => {
  const shake = shaking(0.012);
  const s = watchFeet({ idle: false }, 12, (rig, t) => {
    const turn = solver.qFromYPR(shake(), shake(), shake());
    rig.setBody(upright({ torso: turn, pelvis: turn }), t);
    rig.setPlace({ x: 6 * shake(), z: 0 }, t);
    for (const name of ['LL', 'LR']) rig.setLimb(name, solver.solveLimb([shake(), -1, 2 * shake()], [shake(), -1, 2 * shake()], { fold: -1 }), t);
  });
  assert.deepEqual(s.steps, [0, 0]);
});

// Where the soles are, as drawn. `g` is the floor passing below.
const solesOf = (f) => [0, 1].map((i) => {
  const leg = f.l[2 + i];
  const [upper, lower] = limbDirections(leg);
  const [x, y, z] = solver.qRotate(f.p, upper.map((n, k) => 6 * (n + lower[k]) + (k === 0 ? 2 - 4 * i : 0)));
  return { x: f.o[0] + x, y: 12 + f.o[1] + y, z: f.o[2] + z + f.g };
});

// Plays a movement and tells how the feet got along with the floor.
function watchFeet(s, seconds, tracked = () => {}) {
  const rig = new Rig();
  const seen = { slid: 0, stood: 0, fastest: 0, steps: [0, 0], together: 0, last: null };
  const up = [false, false];
  let shown;
  for (let t = 0; t < seconds * 1000; t += 16) {
    tracked(rig, t);
    seen.frame = rig.next(t, { ...settings, ...s });
    shown = followFrame(shown, seen.frame, 0.016); // as smooth as viewers see it
    const feet = solesOf(shown);
    assert.ok(feet.every((foot) => foot.y > -0.1), `${t} ms: a foot in the floor, ${feet.map((foot) => foot.y)}`);
    feet.forEach((foot, i) => {
      const old = seen.last?.[i];
      if (old && foot.y < 0.25 && old.y < 0.25) {
        const slide = Math.hypot(foot.x - old.x, foot.z - old.z);
        seen.stood += 0.016;
        seen.slid += slide;
        seen.fastest = Math.max(seen.fastest, slide / 0.016);
      }
      if (foot.y > 0.5 && !up[i]) seen.steps[i]++;
      up[i] = foot.y > (up[i] ? 0.25 : 0.5);
    });
    if (feet.every((foot) => foot.y > 0.5)) seen.together++;
    seen.last = feet;
  }
  seen.slides = seen.slid / seen.stood; // pixels a second, while on the floor
  assert.ok(seen.fastest < 7, `slid at ${seen.fastest.toFixed(1)}`);
  return seen;
}

test('walking and dancing: feet step, they never slide', () => {
  for (const pose of ['yuru', 'dans']) {
    const { slides, steps, together } = watchFeet({ pose }, 12);
    assert.ok(slides < 0.1, `${pose}: slides ${slides.toFixed(2)} pixels a second`);
    assert.ok(steps[0] > 8 && Math.abs(steps[0] - steps[1]) < 2, `${pose}: ${steps}`);
    assert.equal(together, 0, 'one foot always stands');
  }
});

test('whoever moves aside in view walks there, foot by foot', () => {
  const straight = solver.solveLimb([0, -1, 0], [0, -1, 0], { fold: -1 });
  const moving = (x, yaw = () => 0, z = () => 0) => (rig, t) => {
    const turn = solver.qFromYPR(yaw(t / 1000), 0, 0);
    rig.setBody(upright({ torso: turn, pelvis: turn }), t);
    rig.setPlace({ x: x(t / 1000), z: z(t / 1000) }, t);
    for (const name of ['LL', 'LR']) rig.setLimb(name, straight, t);
  };
  const ramp = (t, over) => Math.min(1, Math.max(0, t - 1) / over);
  const s = { idle: false, mode: 'body' };
  for (const way of [1, -1]) {
    const aside = watchFeet(s, 7, moving((t) => 12 * way * ramp(t, 2)));
    assert.ok(aside.slides < 0.3, `slides ${aside.slides.toFixed(2)} pixels a second`);
    assert.ok(aside.steps[0] >= 2 && aside.steps[1] >= 2 && aside.steps[0] + aside.steps[1] < 12, `steps ${aside.steps}`);
    assert.equal(aside.together, 0, 'one foot always stands');
    assert.ok(Math.abs((aside.last[0].x + aside.last[1].x) / 2 - 12 * way) < 0.8, 'both arrive');
  }
  for (const way of [1, -1]) {
    const along = watchFeet(s, 7, moving(() => 0, () => 0, (t) => 12 * way * ramp(t, 2)));
    assert.ok(along.slides < 0.3, `slides ${along.slides.toFixed(2)} pixels a second`);
    assert.ok(along.steps[0] >= 2 && along.steps[1] >= 2 && along.steps[0] + along.steps[1] < 12, `steps ${along.steps}`);
    assert.equal(along.together, 0, 'one foot always stands');
    assert.ok(Math.abs((along.last[0].z + along.last[1].z) / 2 - 12 * way) < 1.2, `both arrive: ${along.last.map((foot) => foot.z)}`);
  }
  const round = watchFeet(s, 7, moving(() => 0, (t) => 2 * Math.PI * ramp(t, 3)));
  assert.ok(round.slides < 0.3 && round.steps[0] >= 3 && round.steps[1] >= 3, `round: ${round.slides.toFixed(2)}, steps ${round.steps}`);
  // Swaying a little is no reason to walk, nor is a trembling picture.
  const sway = watchFeet(s, 8, moving((t) => 0.9 * Math.sin(t * 2) + 0.1 * Math.sin(t * 71)));
  assert.deepEqual(sway.steps, [0, 0]);
});

test('at a desk the body shifts above feet that stay where they are', () => {
  const lean = watchFeet({}, 8, (rig, t) => rig.setFace(face({ p: [12 * Math.sin(t / 600), 8 * Math.sin(t / 900), -40] }), t));
  assert.deepEqual(lean.steps, [0, 0]);
  assert.ok(lean.slides < 0.3, `slides ${lean.slides.toFixed(2)}`);
});

test('a leg finds its foot, with the knee where it was', () => {
  for (const leg of [solver.solveLimb([0.1, -1, 0.3], [0, -1, -0.2], { fold: -1 }), solver.solveLimb([0, -1, 0], [0, -1, 0], { fold: -1 })]) {
    near(reachTo(leg, legVector(leg)), leg, 0.07);
    for (const target of [[2, -11, 1], [-3, -9, -2], [0, -7, 4]]) {
      const moved = reachTo(leg, target);
      near(legVector(moved), target, 1e-6);
      assert.ok(moved[4] <= 0 && 6 * limbDirections(moved)[0][2] > target[2] / 2, 'the knee points forward');
    }
  }
});

test('ready-made moves stay on the floor and keep moving', () => {
  for (const pose of ['yuru', 'dans']) {
    const rig = new Rig();
    let [low, high] = [Infinity, -Infinity];
    const legs = new Set();
    for (let t = 16; t < 20000; t += 16) {
      const f = rig.next(t, { ...settings, pose });
      assert.ok([f.o, f.p, f.b, f.h, ...f.l].flat().every(Number.isFinite));
      [low, high] = [Math.min(low, f.o[1]), Math.max(high, f.o[1])];
      legs.add(f.l[2][4].toFixed(1));
    }
    assert.ok(low > -4 && high < 0.6, `${pose}: hips between ${low} and ${high}`);
    assert.ok(legs.size > 4, `${pose}: legs bend`);
  }
});

// What a camera reports for somebody standing straight: thighs and shins lean
// inwards, knees look bent, toes point out. `side` is 1 for the left leg.
const standingLeg = (side, noise = () => 0) => [
  [-0.06 * side + noise(), -1, -0.13 + noise()],
  [-0.1 + noise(), -0.9, -0.43 + noise()],
  [0.35 * side + noise(), -0.3, 0.8 + noise()],
];
const solvedLeg = ({ upper, lower, forward }) => solver.solveLimb(upper, lower, { fold: -1, forward });

test('standing legs hang straight, without turning inwards', () => {
  const stance = new Stance();
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.02;
  for (let t = 0; t < 4000; t += 16) {
    for (const side of [1, -1]) {
      const limb = solvedLeg(stance.next(side, ...standingLeg(side, noise), [1.9 + noise(), 0.4], t));
      const [upper, lower] = limbDirections(limb);
      near(upper, [0, -1, 0], 0.04);
      near(lower, [0, -1, 0], 0.04);
      near(solver.qRotate(limb.slice(0, 4), [0, 0, 1]), [0, 0, 1], 0.06);
    }
  }
});

test('standing at ease: one leg carries, the other rests in front, tracked or not', () => {
  const calm = { ...settings, idle: false };
  const foot = (leg) => {
    const [upper, lower] = limbDirections(leg);
    return upper.map((n, i) => 6 * (n + lower[i]));
  };
  const tracked = (x) => {
    const rig = new Rig();
    const leg = solver.solveLimb([x, -1, 0], [x, -1, 0], { fold: -1 });
    return run(rig, 0, 9000, calm, (t) => {
      rig.setBody(upright(), t);
      for (const name of ['LL', 'LR']) rig.setLimb(name, leg, t);
    });
  };
  for (const f of [run(new Rig(), 0, 1500, calm), tracked(0)]) {
    const [left, right] = [foot(f.l[2]), foot(f.l[3])];
    const apart = left[0] - right[0];
    assert.ok(apart > 0.6 && apart < 2, `feet ${apart.toFixed(2)} pixels further apart than the hips`);
    assert.ok(left[2] - right[2] > 0.3 && f.l[2][4] < -0.1, 'a soft knee, a little in front');
    assert.ok(Math.abs(left[1] - right[1]) < 0.2 && Math.abs(f.o[1]) < 0.05, 'both feet on the floor');
  }
  // A leg that moves by itself goes all the way, and never turns back underway.
  const feet = Array.from({ length: 51 }, (_, i) => foot(tracked(-0.75 + i * 0.03).l[2])[0]);
  assert.ok(feet.every((x, i) => i === 0 || x > feet[i - 1]), 'always further out');
  for (const x of [-0.75, 0.75]) assert.ok(Math.abs(foot(tracked(x).l[2])[0] - 12 * Math.sin(Math.atan(x))) < 0.1, `leg at ${x} as seen`);
});

test('a change of pose starts and ends softly', () => {
  const rig = new Rig();
  const calm = { ...settings, idle: false };
  const height = (f) => solver.qRotate(f.l[0].slice(0, 4), [0, -1, 0])[1];
  let last = height(run(rig, 0, 1500, calm));
  const steps = [];
  for (let t = 1516; t < 2700; t += 16) {
    const now = height(rig.next(t, { ...calm, pose: 'kutla' }));
    steps.push(now - last);
    last = now;
  }
  const top = steps.indexOf(Math.max(...steps));
  assert.ok(steps[0] < steps[top] / 4 && top >= 3, `begins with ${steps[0].toFixed(3)}, fastest ${steps[top].toFixed(3)} at ${top}`);
  assert.ok(steps.at(-1) < 0.002 && last > 0.7, 'arrives');
});

test('legs that really move still move', () => {
  const stance = new Stance();
  for (let t = 0; t < 2000; t += 16) stance.next(1, ...standingLeg(1), [1.9, 0.4], t);
  const foot = [0.35, -0.3, 0.8];
  const moved = (upper, lower, reach, t) => limbDirections(solvedLeg(stance.next(1, upper, lower, foot, reach, t)));
  // A leg out to the side, a deep knee bend, and a small dance bounce.
  const out = moved([0.7, -0.75, 0], [0.7, -0.75, 0], [1.9, 0.4], 2100);
  assert.ok(out[0][0] > 0.6 && out[1][0] > 0.55, `leg out: ${out}`);
  const squat = moved([0.3, -0.55, 0.75], [0.1, -0.5, -0.85], [1.1, 0.23], 2200);
  assert.ok(squat[0][2] > 0.7 && squat[1][2] < -0.25, `squat: ${squat}`);
  const bounce = moved([0.11, -0.99, 0.09], [-0.16, -0.82, -0.55], [1.62, 0.34], 2300);
  assert.ok(bounce[0][2] > 0.3 && bounce[1][2] < -0.25, `bounce: ${bounce}`);
  // Raised arms stretch the torso, stepping back shrinks everything: no bend.
  const straight = standingLeg(1);
  near(moved(straight[0], straight[1], [1.68, 0.4], 2400)[0], [0, -1, 0], 0.02);
  near(moved(straight[0], straight[1], [1.9, 0.3], 2500)[0], [0, -1, 0], 0.02);
});

test('a pose held for long is not mistaken for standing', () => {
  const stance = new Stance();
  for (let t = 0; t < 2000; t += 16) stance.next(1, ...standingLeg(1), [1.9, 0.4], t);
  let leg;
  for (let t = 2000; t < 12000; t += 16) leg = stance.next(1, [0.4, -0.9, 0.1], [0.4, -0.9, -0.1], [0.3, -0.3, 0.8], [1.9, 0.4], t);
  assert.ok(leg.upper[0] > 0.35, `still out to the side: ${leg.upper}`);
  // Knees half bent for four seconds: still bent.
  for (let t = 12000; t < 16000; t += 16) leg = stance.next(1, [0.1, -0.95, 0.3], [-0.1, -0.83, -0.54], [0.3, -0.3, 0.8], [1.62, 0.34], t);
  assert.ok(leg.upper[2] > 0.3, `still bent: ${leg.upper}`);
});

test('one euro filter converges, frames blend without NaN', () => {
  const filter = new OneEuro().tune({ minCutoff: 1.2, beta: 0.02 });
  let v;
  for (let t = 0; t < 2000; t += 16) v = filter.next([t < 100 ? 0 : 1], t);
  assert.ok(Math.abs(v[0] - 1) < 0.02);
  const rig = new Rig();
  const a = rig.next(16, settings);
  const b = rig.next(5000, { ...settings, pose: 'kutla' });
  assert.ok(followFrame(a, b, 0.016).l.flat().every(Number.isFinite));
});

const upright = (over = {}) => ({ torso: [0, 0, 0, 1], pelvis: [0, 0, 0, 1], jump: 0, ...over });

test('a dancer: full spin, crouch, jump and side step', () => {
  const dance = { ...settings, idle: false, mode: 'body' };
  const facing = (f) => solver.qRotate(f.p, [0, 0, 1]);
  const spin = (yaw) => ({ torso: solver.qFromYPR(yaw, 0, 0), pelvis: solver.qFromYPR(yaw, 0, 0) });

  const rig = new Rig();
  let f = run(rig, 0, 1500, dance, (t) => rig.setBody(upright(), t));
  assert.ok(Math.abs(f.o[1]) < 0.05, 'stands on the floor');
  f = run(rig, 1516, 300, dance, (t) => rig.setBody(upright(spin(Math.PI)), t));
  near(facing(f), [0, 0, -1], 0.02);

  // Knees at a right angle, thighs forward: hips drop by one thigh.
  const squat = solver.solveLimb([0, 0, 1], [0, -1, 0], { fold: -1 });
  f = run(rig, 1832, 1500, dance, (t) => {
    rig.setBody(upright(), t);
    rig.setPlace({ x: 5, z: -8 }, t);
    rig.setLimb('LL', squat, t);
    rig.setLimb('LR', squat, t);
  });
  assert.ok(Math.abs(f.o[1] + 6) < 0.3, `hips at ${f.o[1]}`);
  assert.ok(Math.abs(f.o[0] - 5) < 0.1 && Math.abs(f.o[2] + 8) < 0.1, `stands at ${f.o}`);
  f = run(rig, 3348, 1500, dance, (t) => rig.setBody(upright({ jump: 7 }), t));
  assert.ok(Math.abs(f.o[1] - 7) < 0.3);

  // Out of view again: back to the desk pose, feet on the ground.
  f = run(rig, 4864, 3000, dance);
  near(facing(f), [0, 0, 1], 0.02);
  assert.ok(Math.abs(f.o[1]) < 0.1);
  assert.ok(Math.abs(f.o[2] + 8) < 0.1, 'and where they last were');
});

test('the head stays on the neck when the body spins', () => {
  const rig = new Rig();
  const f = run(rig, 0, 1500, { ...settings, idle: false }, (t) => {
    rig.setFace(face(), t);
    rig.setBody(upright({ torso: solver.qFromYPR(2.6, 0, 0), pelvis: solver.qFromYPR(2.6, 0, 0) }), t);
  });
  assert.ok(Math.abs(solver.qToYPR(f.h)[0]) <= 1.41);
});

// Simulates a tracked wrist: 60 fps, about 1 cm of noise.
function measure(sense, move) {
  const filter = new OneEuro().tune(tuning(sense).limb);
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 + (seed = (seed * 16807) % 2147483647) / 2147483647 - 1) * 0.012;
  const out = [];
  for (let t = 0; t < 8000; t += 1000 / 60) {
    const clean = move(t / 1000);
    out.push([t / 1000, filter.next([clean + noise(), noise(), noise()], t)[0]]);
  }
  return out.filter(([t]) => t > 1);
}
const wobble = (sense) => Math.sqrt(measure(sense, () => 0).reduce((sum, [, v], _, all) => sum + (v * v) / all.length, 0));
// Delay that best explains the filtered signal of an arm swinging at 2 Hz.
function lag(sense) {
  const swing = (t) => 0.28 * Math.sin(2 * Math.PI * 2 * t);
  const out = measure(sense, swing);
  let best = [Infinity, 0];
  for (let d = 0; d < 0.2; d += 0.002) {
    const error = out.reduce((sum, [t, v]) => sum + (v - swing(t - d)) ** 2, 0);
    if (error < best[0]) best = [error, d];
  }
  return best[1] * 1000;
}

test('sensitivity: calm is steadier, quick is faster, dancing keeps up', () => {
  const table = [0, 0.5, 0.75, 1].map((sense) => ({ sense, lag: lag(sense), wobble: wobble(sense) * 1000, follow: tuning(sense).follow * 1000 }));
  for (const row of table) console.log(`hassasiyet ${row.sense}: gecikme ${row.lag.toFixed(0)}+${row.follow.toFixed(0)} ms, titreme ${row.wobble.toFixed(2)} mm (ham 4.9)`);
  for (let i = 1; i < table.length; i++) {
    assert.ok(table[i].lag <= table[i - 1].lag);
    assert.ok(table[i].wobble >= table[i - 1].wobble);
  }
  assert.ok(table[2].lag + table[2].follow < 40, 'dance setting follows within about two frames');
  assert.ok(table[1].wobble < 2.5, 'default halves the noise');
});

// ---- text

test('every text exists in every language', () => {
  for (const [key, words] of Object.entries(WORDS)) {
    assert.equal(words.length, Object.keys(LANGUAGES).length, key);
    assert.ok(words.every((w) => typeof w === 'string' && w.trim()), key);
  }
  const page = fs.readFileSync(new URL('../app/studio.html', import.meta.url), 'utf8');
  const code = fs.readFileSync(new URL('../app/js/studio.js', import.meta.url), 'utf8');
  const used = [...page.matchAll(/data-t(?:-\w+)?="(\w+)"/g), ...code.matchAll(/\bt\('(\w+)'\)/g)].map((m) => m[1]);
  assert.ok(used.length > 80);
  for (const key of used) assert.ok(WORDS[key], `missing text: ${key}`);
  // Why a camera or microphone didn't open, on Windows, a Mac and Linux.
  for (const device of ['cam', 'mic']) for (const problem of ['Missing', 'Busy', 'Denied', 'DeniedMac', 'DeniedLinux']) assert.ok(WORDS[device + problem], `missing text: ${device}${problem}`);
  // Why a recording ended too early.
  for (const cut of ['Disk', 'Graphics']) assert.ok(WORDS[`recordCut${cut}`], `missing text: ${cut}`);
});

// ---- server

const get = (port, url, headers = {}, method = 'GET') =>
  new Promise((resolve, reject) => {
    http
      .request({ host: '127.0.0.1', port, path: url, headers, method }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      })
      .on('error', reject)
      .end();
  });

test('server serves the app, refuses outsiders and path tricks', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sahne-'));
  fs.mkdirSync(path.join(root, 'app'));
  fs.writeFileSync(path.join(root, 'app/overlay.html'), 'overlay');
  fs.writeFileSync(path.join(root, 'secret.txt'), 'secret');
  fs.writeFileSync(path.join(root, 'bg.mp4'), '0123456789');
  const server = createServer({ root });
  const port = await server.listen(0);
  try {
    assert.equal((await get(port, '/overlay')).body.toString(), 'overlay');
    assert.equal((await get(port, '/overlay', { Host: 'evil.example' })).status, 403);
    assert.equal((await get(port, '/overlay', {}, 'POST')).status, 405);
    for (const url of ['/../secret.txt', '/..%2fsecret.txt', '/..%5csecret.txt', '/models/..%2f..%2fsecret.txt']) {
      assert.notEqual((await get(port, url)).status, 200, url);
    }
    assert.equal((await get(port, '/media/background')).status, 404);
    server.setBackground(path.join(root, 'bg.mp4'));
    const part = await get(port, '/media/background', { Range: 'bytes=2-4' });
    assert.equal(part.status, 206);
    assert.equal(part.body.toString(), '234');
    assert.equal(part.headers['content-range'], 'bytes 2-4/10');
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true });
  }
});

test('new viewers get the latest skin and pose', async () => {
  const counts = [];
  const server = createServer({ root: os.tmpdir(), onViewers: (n) => counts.push(n) });
  const port = await server.listen(0);
  server.publish('skin', { id: 1 });
  server.publish('skin', { id: 2 });
  const text = await new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/events' }, (res) => {
      let all = '';
      res.on('data', (c) => {
        all += c;
        if (!all.includes('"id":2')) return;
        if (all.includes('pose')) {
          req.destroy();
          resolve(all);
        } else server.publish('pose', { h: 1 });
      });
    });
  });
  assert.ok(!text.includes('"id":1'));
  assert.ok(text.includes('event: pose\ndata: {"h":1}\n\n'));
  assert.equal(counts[0], 1);
  server.close();
});

// ---- People in a recorded video

// A body in a 1000×1000 picture: `x` across, `size` tall, legs in view or not.
const somebody = (x, size, legs = true) => {
  const points = Array.from({ length: 33 }, () => ({ x, y: 1.4, visibility: 0.05 }));
  const put = (i, dx, dy) => (points[i] = { x: x + dx * size, y: 0.1 + dy * size, visibility: 0.95 });
  put(0, 0, 0.05), put(7, 0.04, 0.04), put(8, -0.04, 0.04), put(11, 0.12, 0.18), put(12, -0.12, 0.18);
  if (legs) for (const [i, dy] of [[23, 0.5], [25, 0.75], [27, 1]]) put(i, 0.06, dy), put(i + 1, -0.06, dy);
  return points;
};

test('a recorded video: close-up or whole body, and who is followed', () => {
  assert.equal(isCloseUp(somebody(0.5, 0.8)), false);
  assert.equal(isCloseUp(somebody(0.5, 2, false)), true);

  const [small, big, desk] = [somebody(0.2, 0.4), somebody(0.75, 0.6), somebody(0.5, 2, false)].map((p) => squareAround(p, 1000, 1000));
  assert.ok(Math.abs(small[0] - 200) < 1 && small[2] > 400, 'around the person, with room for the arms');
  assert.ok(desk[2] > 1000, 'a close-up keeps room for the arms too');
  assert.equal(squareAround(Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.1 })), 1000, 1000), null);

  assert.equal(choose([small, big], null, 1000, 1000), big, 'the most prominent one');
  assert.equal(choose([small, big], [0.22, 0.4], 1000, 1000), small, 'the clicked one');
  assert.equal(choose([], null, 1000, 1000), null);
});

test('a click on a letterboxed video', () => {
  const video = { videoWidth: 500, videoHeight: 1000 };
  const box = { left: 10, top: 20, width: 300, height: 200 }; // the picture is 100 wide, in the middle
  near(pointInVideo(video, box, 135, 120, false), [0.25, 0.5]);
  near(pointInVideo(video, box, 135, 120, true), [0.75, 0.5]);
  assert.equal(pointInVideo(video, box, 40, 120, false), null, 'on the black border');
});

// ---- Leaning

const RAD = Math.PI / 180;
// Recorded from a 3D figure leaning by known angles before a camera at eye height.
// Change of the model's depth in degrees, then in percent: torso, shoulders, legs
// and the nose above the ears.
const FIGURE = [
  [-45, -5, -15, -9, -6, 4], [-30, -4, -4, -4, -3, 4], [-20, -4, -1, -2, -1, 3], [-10, -3, 0, -1, 0, 2], [0, 0, 0, 0, 0, 0],
  [10, 3, -1, 0, 0, -3], [20, 12, -6, 1, -1, -9], [30, 23, -20, 1, 0, -11], [40, 31, -46, 6, 3, -19], [50, 45, -71, 2, 1, -21],
];
function leaning(angle, { noise = () => 0, depth = 16, size = 0, look = 0, wide = 0, ...rest } = {}) {
  const i = Math.min(FIGURE.findLastIndex(([a]) => a <= angle), FIGURE.length - 2);
  const t = (angle - FIGURE[i][0]) / (FIGURE[i + 1][0] - FIGURE[i][0]);
  const [, d, torso, shoulders, legs, nod] = FIGURE[i].map((n, k) => n + (FIGURE[i + 1][k] - n) * t);
  const seen = (depth + d + noise() * 2) * RAD;
  const grown = (usual, percent) => usual * Math.exp((percent + size + noise()) / 100);
  const shoulder = grown(0.139, shoulders + wide);
  return [
    [0, Math.cos(seen), Math.sin(seen)],
    { long: grown(0.16, torso), wide: shoulder, leg: grown(0.26, legs), nod: shoulder * (0.08 + (nod + look) / 100), facing: 1, arms: 0, ...rest },
  ];
}
const leanOf = (spine) => Math.atan2(spine[2], spine[1]) / RAD;
// `angle` and the options may be functions of the milliseconds that passed.
function hold(lean, from, ms, angle, options = {}) {
  let [worst, last, step] = [0, null, 0];
  for (let t = 0; t < ms; t += 16) {
    const [a, o] = [angle, options].map((v) => (typeof v === 'function' ? v(t) : v));
    const now = leanOf(lean.next(...leaning(a, o), from + t));
    step = Math.max(step, Math.abs(now - (last ?? now)));
    worst = Math.max(worst, Math.abs(now));
    last = now;
  }
  return { last, worst, step };
}
function noisy(seed) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
}

test('somebody standing straight does not lean, whatever the depth says', () => {
  for (const depth of [5, 16, 27]) {
    const { worst } = hold(new Lean(), 0, 6000, 0, { noise: noisy(7), depth });
    assert.ok(worst < 6, `depth ${depth}: leans ${worst.toFixed(1)}`);
  }
});

test('leaning forward and leaning back both show, and end when they end', () => {
  for (const depth of [5, 27]) {
    const lean = new Lean();
    hold(lean, 0, 2000, 0, { depth });
    const shown = [25, 45, -20, -35].map((angle, i) => {
      const { last } = hold(lean, 2000 + i * 3000, 1500, angle, { depth });
      const after = hold(lean, 3500 + i * 3000, 1500, 0, { depth }).last;
      assert.ok(Math.abs(after) < 4, `upright after ${angle}: ${after.toFixed(1)}`);
      return last;
    });
    const near = (n, low, high) => assert.ok(n > low && n < high, `shown: ${shown.map((x) => x.toFixed(0))}`);
    near(shown[0], 14, 36);
    near(shown[1], 32, 56);
    near(shown[2], -32, -8);
    near(shown[3], -45, -18);
  }
});

test('a slow lean is followed in small steps, without leaps', () => {
  const lean = new Lean();
  hold(lean, 0, 2000, 0);
  const back = hold(lean, 2000, 6000, (t) => -35 * (t / 6000));
  const forward = hold(lean, 8000, 12000, (t) => -35 + 80 * (t / 12000));
  assert.ok(back.last < -18 && forward.last > 32, `${back.last.toFixed(0)} .. ${forward.last.toFixed(0)}`);
  assert.ok(Math.max(back.step, forward.step) < 1, `biggest step ${Math.max(back.step, forward.step).toFixed(2)}`);
});

test('a video that begins with a bow is understood once the person stands', () => {
  const lean = new Lean();
  hold(lean, 0, 1500, 30);
  hold(lean, 1500, 1500, 0);
  assert.ok(Math.abs(hold(lean, 3000, 500, 0).last) < 4);
  assert.ok(hold(lean, 3500, 1500, 40).last > 25);
});

test('walking, looking about, raised arms and hidden shoulders are no lean', () => {
  const lean = new Lean();
  hold(lean, 0, 2000, 0);
  const calm = (what, ms, options, limit = 9) => {
    const { worst } = hold(lean, (calm.at = (calm.at ?? 2000) + 4000), ms, 0, options);
    assert.ok(worst < limit, `${what}: leans ${worst.toFixed(1)}`);
  };
  calm('coming nearer', 3000, (t) => ({ size: (22 * t) / 3000 }));
  calm('going away', 3900, (t) => ({ size: 22 - (44 * t) / 3900 }));
  calm('looking down', 2000, { size: -22, look: -5 });
  calm('looking up', 2000, { size: -22, look: 3 }, 11); // the nose rises then as well
  calm('arms up', 2000, { size: -22, arms: 1, wide: -16 });
  calm('an arm before the shoulders', 2000, { size: -22, wide: -25 });
});

// ---- Pictures the pose model gets wrong

test('with the face in view, looking up or down is no lean', () => {
  const seen = { gaze: 1, feet: [0.5, 0.9] };
  const lean = new Lean();
  hold(lean, 0, 2000, 0, seen);
  const up = hold(lean, 2000, 2500, 0, { ...seen, look: 5, tilt: -0.6 });
  assert.ok(up.worst < 5, `looking up leans ${up.worst.toFixed(1)}`);
  // Leaning back with the eyes on the camera: the nose rises less.
  const back = hold(lean, 4500, 2500, -30, { ...seen, look: -1 });
  assert.ok(back.last < -14, `leaning back shows ${back.last.toFixed(1)}`);
  const down = hold(lean, 7000, 2500, 0, { ...seen, look: -7, tilt: 0.5 });
  assert.ok(Math.abs(down.last) < 5, `looking down leans ${down.last.toFixed(1)}`);
});

test('walking away moves the feet and is no lean, with the face in view', () => {
  const lean = new Lean();
  hold(lean, 0, 2000, 0, { gaze: 1, feet: [0.5, 0.9] });
  const away = hold(lean, 2000, 4000, 0, (t) => ({ gaze: 1, size: -12 * (t / 4000), feet: [0.5, 0.9 - 0.02 * (t / 4000)] }));
  assert.ok(away.worst < 10, `leans ${away.worst.toFixed(1)}`);
});

test('straight ahead is learned, whatever the camera height and the first moment', () => {
  const ahead = new Ahead();
  const look = (tilt, times, upright = true) => {
    let last;
    for (let i = 0; i < times; i++) last = solver.qToYPR(ahead.next(solver.qFromYPR(0, tilt, 0), { upright }))[1];
    return last;
  };
  assert.ok(Math.abs(look(0.5, 900, false) - 0.5) < 1e-6, 'bent over the keys: nothing to learn from');
  look(0.5, 25); // looks down at first
  assert.ok(Math.abs(look(-0.3, 300)) < 0.02, 'a low camera is let off');
  assert.ok(Math.abs(look(-0.75, 90) + 0.45) < 0.02, 'looking up shows');
  assert.ok(Math.abs(look(0.1, 90) - 0.4) < 0.02, 'looking down shows');
  ahead.center();
  const still = look(0.1, 1);
  assert.equal(look(0.1, 5000), still, 'once centered, it stays');
});

test('a camera that looks up does not tilt a head that turns', () => {
  const ahead = new Ahead();
  const camera = solver.qFromYPR(0, -0.2, 0);
  const seen = (yaw, roll = 0) => solver.qMul(camera, solver.qFromYPR(yaw, 0, roll));
  assert.ok(Math.abs(solver.qToYPR(seen(0.8))[2]) > 0.1, 'as the camera sees it, it tilts');
  for (let i = 0; i < 3000; i++) ahead.next(seen(Math.sin(i / 60) * 0.8));
  for (const yaw of [-0.7, 0, 0.7]) assert.ok(Math.abs(solver.qToYPR(ahead.next(seen(yaw)))[2]) < 0.05, `turned ${yaw}`);
  assert.ok(solver.qToYPR(ahead.next(seen(0, 0.4)))[2] > 0.3, 'a head that does tilt, tilts');
});

test('what somebody at the desk looks at does not count for the floor', () => {
  const ahead = new Ahead();
  const look = (tilt, desk, times) => { let last; for (let i = 0; i < times; i++) last = solver.qToYPR(ahead.next(solver.qFromYPR(0, tilt, 0), { desk }))[1]; return last; };
  look(0.35, true, 600);
  assert.ok(Math.abs(look(0, false, 600)) < 0.03, 'standing up straight, the head is level');
  assert.ok(Math.abs(look(0.35, true, 600)) < 0.03, 'and at the desk it is as well');
});

test('one raised shoulder hardly tips the chest over, from the side it does', () => {
  const chest = (sL, sR) => solver.bodyBases(sL, sR, [0.1, 0.9, 0], [-0.1, 0.9, 0], [0, 1, 0]).torso;
  const aside = (m) => Math.abs(solver.qToYPR(solver.basisToQ(m))[2]);
  const slope = Math.atan2(0.1, 0.36);
  assert.ok(aside(chest([0.18, 1.45, 0], [-0.18, 1.35, 0])) < slope * 0.4);
});

// An arm in front of a camera, with bones as long as the app thinks they are.
const armSeen = (upper, fore, { far = 2, shoulder = [0.18, 0.1], model, ...rest } = {}) => {
  const [u, f] = [upper, fore].map(solver.normalize);
  const at = [[...shoulder, -far]];
  at.push(solver.addScaled(at[0], u, 0.2565));
  at.push(solver.addScaled(at[1], f, 0.23275));
  return { rays: at.map(([x, y, z]) => [x / -z, y / -z, -1]), far, model, toBody: (v) => v, ...rest };
};
const holds = (args, times = 20) => { const reach = new Reach(); let last; for (let i = 0; i < times; i++) last = reach.next('L', args, i * 33); return last; };
const apart = (a, b) => (Math.acos(solver.clamp(solver.dot(solver.normalize(a), solver.normalize(b)), -1, 1)) * 180) / Math.PI;

test('an arm stretched towards the camera comes forward', () => {
  const [upper, fore] = [[0.2, -0.25, 0.9], [0.1, -0.15, 0.95]];
  const model = [[0.45, -0.75, 0.45], [0.35, -0.5, 0.7]];
  const got = holds(armSeen(upper, fore, { model }));
  assert.ok(apart(got.upper, upper) < 12, `upper arm off by ${apart(got.upper, upper)}`);
  assert.ok(apart(got.fore, fore) < 12, `forearm off by ${apart(got.fore, fore)}`);
});

test('an arm out to the side stays there', () => {
  const [upper, fore] = [[1, -0.05, 0.02], [1, 0, 0.05]];
  const got = holds(armSeen(upper, fore, { model: [upper, fore] }));
  assert.ok(apart(got.upper, upper) < 8 && apart(got.fore, fore) < 8);
});

test('an arm held up, or one the picture cuts off, is left to the model', () => {
  const up = [[0.3, 0.9, 0.2], [0.05, 1, 0.1]];
  const raised = holds(armSeen([0.3, 0.6, 0.7], [0, 0.5, 0.8], { model: up }));
  assert.ok(apart(raised.fore, up[1]) < 1);
  const model = [[0.45, -0.75, 0.45], [0.35, -0.5, 0.7]];
  const cut = holds(armSeen([0.2, -0.25, 0.9], [0.1, -0.15, 0.95], { model, clear: 0 }));
  assert.ok(apart(cut.upper, model[0]) < 1 && apart(cut.fore, model[1]) < 1);
});

test('whatever is measured, the arm has a direction', () => {
  const model = [[0.4, -0.7, 0.5], [0.3, -0.4, 0.8]];
  const odd = [{ far: 0.1 }, { far: -1 }, { far: 0.3, hand: 0.05, sure: 1 }, { far: 0.3, hand: 5, sure: 1 }, { far: 9 }, { far: NaN }];
  const reach = new Reach();
  odd.forEach((over, i) => {
    const got = reach.next('R', { ...armSeen([0.2, -0.2, 0.9], [0, 0, 1], { far: 0.35, model }), ...over }, i * 33);
    for (const way of [got.upper, got.fore]) assert.ok(way.every(Number.isFinite) && Math.abs(Math.hypot(...way) - 1) < 1e-6, JSON.stringify(over));
  });
});

test('how far a hand is, is told by its size', () => {
  const world = Array.from({ length: 21 }, (_, i) => ({ x: 0.04 * Math.cos(i), y: 0.05 * Math.sin(i * 1.7), z: 0 }));
  const seen = (far) => world.map(({ x, y }) => ({ x: 0.6 + ((x / far) * VIEW) / (16 / 9), y: 0.4 + (y / far) * VIEW }));
  const near = handFar(seen(0.4), world, 16 / 9);
  assert.ok(Math.abs(near.far - 0.4) < 0.01 && near.sure === 1);
  assert.equal(handFar(seen(8), world, 16 / 9).sure, 0, 'a few pixels tell nothing');
  assert.equal(handFar(world.map(() => ({ x: 0.5, y: 0.5 })), world, 16 / 9).far, null);
  near.far = rayOf({ x: 0.75, y: 0.5 }, 16 / 9, true)[0];
  assert.ok(near.far < 0, 'as in a mirror');
});

test('the window around a head rests until the head really moves', () => {
  const body = (x, size = 1) => {
    const points = Array.from({ length: 33 }, () => ({ x, y: 0.5 }));
    const put = (i, dx, y) => (points[i] = { x: x + (dx * size * 9) / 16, y: 0.5 + (y - 0.5) * size });
    [[0, 0, 0.2], [7, 0.04, 0.19], [8, -0.04, 0.19], [11, 0.09, 0.3], [12, -0.09, 0.3], [23, 0.06, 0.5], [24, -0.06, 0.5]].forEach((p) => put(...p));
    return points;
  };
  const first = squareAroundHead(body(0.5), 1280, 720);
  assert.ok(first[2] > 110 && first[2] < 260, `side ${first[2]}`);
  assert.ok(Math.abs(first[0] - 640) < 2 && first[1] < 0.25 * 720);
  assert.equal(squareAroundHead(body(0.505), 1280, 720, first), first);
  const moved = squareAroundHead(body(0.56), 1280, 720, first);
  assert.ok(moved[0] > 700 && moved[2] === first[2], 'moves along at the same size');
  assert.ok(squareAroundHead(body(0.5, 1.6), 1280, 720, first)[2] > first[2] * 1.4, 'grows with somebody coming near');
});

function turned(yaw, { flipped = false, broad = 0.32 } = {}) {
  const points = Array.from({ length: 33 }, (_, i) => ({ x: 0, y: 0, z: 0, visibility: 1, i }));
  const [x, z] = [(Math.cos(yaw) * broad) / 2, (Math.sin(yaw) * broad) / 2];
  for (const [i, s] of [[11, 1], [12, -1], [23, 0.6], [24, -0.6]]) Object.assign(points[i], { x: s * x, z: s * z });
  if (!flipped) return points;
  // Left and right swapped, near and far too, as the model does it.
  return points.map((_, i) => ({ ...points[i ? (i % 2 ? i + 1 : i - 1) : 0], z: -points[i ? (i % 2 ? i + 1 : i - 1) : 0].z }));
}

test('taking the front for the back is put right, a real turn is left alone', () => {
  const facing = new Facing();
  const across = (points) => points[11].x - points[12].x;
  const look = (t, yaw, options) => facing.next(turned(yaw, options), turned(yaw, options), t);
  let t = 0;
  for (; t < 1000; t += 33) assert.ok(across(look(t, 0.3).world) > 0.2);
  // To and fro for single pictures: those are left out.
  for (let k = 0; k < 6; k++, t += 33) {
    const seen = look(t, 0.3, { flipped: k % 2 === 0 });
    assert.ok(!seen || across(seen.world) > 0.2, 'never turned round');
  }
  // For longer: turned back again.
  let kept = 0;
  for (const end = t + 700; t < end; t += 33) {
    const seen = look(t, 0.3, { flipped: true });
    if (seen) kept++;
    if (seen) assert.ok(across(seen.world) > 0.2 && Math.abs(seen.world[11].z - turned(0.3)[11].z) < 1e-9);
  }
  assert.ok(kept > 5, 'the character is not frozen meanwhile');
  look(t, 0.3);
  // A quick spin, one turn a second.
  for (let k = 1; k <= 60; k++) {
    const yaw = 0.3 + (k / 30) * 2 * Math.PI;
    const seen = look(t + k * 33, yaw);
    assert.ok(seen && Math.abs(across(seen.world) - 0.32 * Math.cos(yaw)) < 1e-9, `turn at ${yaw.toFixed(1)}`);
  }
});

test('shoulders that fall together for a moment are not believed', () => {
  const facing = new Facing();
  for (let t = 0; t < 500; t += 33) facing.next(turned(0), turned(0), t);
  assert.equal(facing.next(turned(0, { broad: 0.05 }), turned(0, { broad: 0.05 }), 528), null);
  assert.ok(facing.next(turned(0), turned(0), 561));
  // Somebody much smaller took over: accepted before long.
  let seen = null;
  for (let t = 594; t < 1100; t += 33) seen = facing.next(turned(0, { broad: 0.15 }), turned(0, { broad: 0.15 }), t);
  assert.ok(seen);
});

test('an arm that leaps away for one picture stays where it was', () => {
  const patience = new Patience();
  const [down, up] = [[0, -0.3, 0], [0, 0.3, 0]];
  assert.deepEqual([down, up, down, down].map((v, i) => patience.next('arm', v, i * 33)), [down, down, down, down]);
  assert.deepEqual([up, up, up].map((v, i) => patience.next('arm', v, 132 + i * 33)), [down, up, up], 'a real one comes a picture later');
});

test('a hidden arm waits, then glides to its new place', () => {
  const rig = new Rig();
  const calm = { ...settings, idle: false };
  const arm = (angle) => solver.solveLimb([Math.sin(angle), -Math.cos(angle), 0], [Math.sin(angle), -Math.cos(angle), 0]);
  const height = (f) => solver.qRotate(solver.qMul(solver.qMul(f.p, f.b), f.l[0].slice(0, 4)), [0, -1, 0])[1];
  run(rig, 0, 1500, calm, (t) => rig.setLimb('AL', arm(2.6), t));
  const hidden = height(run(rig, 1516, 1000, calm, (t) => rig.holdLimb('AL', t)));
  assert.ok(hidden > 0.8, `stays up: ${hidden.toFixed(2)}`);
  let [last, step] = [hidden, 0];
  for (let t = 2532; t < 3200; t += 16) {
    const now = height(run(rig, t, 1, calm, (at) => rig.setLimb('AL', arm(1), at)));
    step = Math.max(step, Math.abs(now - last));
    last = now;
  }
  assert.ok(last < -0.4 && step < 0.25, `ends at ${last.toFixed(2)}, biggest step ${step.toFixed(2)}`);
});

test('a face found late does not tip the character over', () => {
  const rig = new Rig();
  const calm = { ...settings, idle: false };
  run(rig, 0, 1500, calm, (t) => rig.setFace({ q: [0, 0, 0, 1], p: null, eyes: null, jaw: 0 }, t));
  const frame = run(rig, 1516, 1500, calm, (t) => rig.setFace({ q: [0, 0, 0, 1], p: [2, 1, -60], eyes: null, jaw: 0 }, t));
  assert.ok(Math.abs(solver.qToYPR(frame.b)[1]) < 0.02);
});

test('rolling the chair nearer or back does not tip the chest', () => {
  const rig = new Rig();
  const face = (z) => (t) => rig.setFace({ q: [0, 0, 0, 1], p: [0, 0, z], eyes: null, jaw: 0 }, t);
  const calm = { ...settings, idle: false };
  const pitch = (f) => Math.abs(solver.qToYPR(f.b)[1]);
  run(rig, 0, 1500, calm, face(-60));
  for (const [i, z] of [-45, -80, -60].entries()) assert.ok(pitch(run(rig, 1516 + i * 1216, 1200, calm, face(z))) < 0.02, `at ${z}`);
});

const between = (a, b) => Math.acos(Math.min(1, Math.max(-1, solver.dot(a, b))));

test('an arm the model turns round in one picture takes its time', () => {
  const pace = new Pace();
  const [up, down] = [[0, 1, 0], [0, -1, 0]];
  pace.bone('foreL', up, [0, -1], 0);
  let last = up;
  let pictures = 0;
  while (between(last, down) > 0.01 && pictures < 60) {
    pictures += 1;
    const now = pace.bone('foreL', down, [0, 1], pictures * 33);
    assert.ok(between(last, now) < PACE.most * 0.034, `picture ${pictures}`);
    assert.ok(now[2] > -0.01, 'in front of the body, not through it');
    last = now;
  }
  assert.ok(pictures > 5 && pictures < 25, `there after ${pictures} pictures`);
});

test('an arm that really moves fast is followed', () => {
  const pace = new Pace();
  let late = 0;
  for (let i = 0; i < 12; i++) {
    const angle = i * 0.3; // nine radians a second
    const way = [Math.sin(angle), -Math.cos(angle), 0];
    late = Math.max(late, between(way, pace.bone('foreL', way, way, i * 33)));
  }
  assert.ok(late < 0.02, `${late.toFixed(2)} behind`);
  const quick = (most) => {
    const dance = new Pace();
    dance.bone('foreL', [0, -1, 0], [0, 1], 0, most);
    return between([0, 1, 0], dance.bone('foreL', [0, 1, 0], [0, -1], 33, most));
  };
  assert.ok(quick(PACE.dance) < quick(PACE.most) - 0.3, 'away from the desk arms may be faster');
});

test('an arm found again after a while starts afresh, one that was only hidden does not', () => {
  const [up, down] = [[0, 1, 0], [0, -1, 0]];
  const found = (waits) => {
    const pace = new Pace();
    pace.bone('foreL', up, null, 0);
    if (waits) for (let t = 33; t < 600; t += 33) pace.wait('L', t);
    return pace.bone('foreL', down, null, 610);
  };
  assert.deepEqual(found(false), down);
  assert.ok(between(found(true), up) < 0.5);
});

test('directions turn by no more than asked', () => {
  const [a, b] = [[1, 0, 0], [0, 1, 0]];
  assert.ok(Math.abs(between(a, towards(a, b, 0.3)) - 0.3) < 1e-6);
  assert.deepEqual(towards(a, b, 2), b);
  for (const way of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1]]) {
    const turned = towards(way, way.map((n) => -n), 0.3);
    assert.ok(Math.abs(Math.hypot(...turned) - 1) < 1e-6 && Math.abs(between(way, turned) - 0.3) < 1e-6);
  }
});

test('a palm turned past what a forearm can do does not flip to the other end', () => {
  const pace = new Pace();
  const down = [0, -1, 0];
  let last = null;
  let step = 0;
  for (let i = 0; i <= 80; i++) {
    const angle = i * 0.08; // once round
    const limb = pace.palm('L', solver.solveLimb(down, down, { across: [Math.cos(angle), 0, Math.sin(angle)] }), true, i * 33);
    assert.ok(Math.abs(limb[5]) <= 1.9001);
    if (last !== null) step = Math.max(step, Math.abs(limb[5] - last));
    last = limb[5];
  }
  assert.ok(step < PACE.turn * 0.034, `biggest step ${step.toFixed(2)}`);
});

// What the body model says of an arm: heights in the picture, and how far in front.
const armAt = (elbow, wrist, front = 0, visibility = 0.6) => [
  [{ y: 0.6 }, { y: elbow }, { y: wrist, visibility }],
  [{ z: 0 }, { z: -front / 2 }, { z: -front }],
];

test('raised arms stay up when the model loses the hands above the picture', () => {
  const raised = new Raised();
  const says = (arm, now, shows = true) => raised.stays('L', ...arm, { shows, hand: false }, now);
  assert.equal(says(armAt(0.35, 0.08), 0), false, 'seen, so it is followed');
  for (let t = 33; t < 1000; t += 33) assert.equal(says(armAt(0.9, 1.3), t), true, `hanging all at once, ${t} ms`);
  assert.equal(says(armAt(0.45, 0.4, -0.2), 1000), true, 'the elbow above the shoulder: still up');
  for (let t = 1033; t < 3450; t += 33) assert.equal(says(armAt(0.75, 0.8, -0.2), t), true, `behind the back, ${t} ms`);
  assert.equal(says(armAt(0.75, 0.8, -0.2), 3600), false, 'but not for ever');
  assert.equal(says(armAt(0.75, 0.8, -0.2), 3633), false);
});

test('the model searches again when it has lost raised arms, not while it sees them', () => {
  const raised = new Raised();
  const says = (arm, now) => raised.stays('L', ...arm, { shows: true, hand: false }, now);
  says(armAt(0.35, 0.08), 0);
  assert.equal(raised.lost(33), false);
  for (let t = 33; t < 500; t += 33) says(armAt(0.9, 1.3), t);
  assert.equal(raised.lost(500), true);
  says(armAt(0.35, 0.08), 533);
  assert.equal(raised.lost(540), false);
  assert.equal(raised.lost(5000), false, 'nor when nobody is there');
});

test('an arm that comes down is followed down', () => {
  const says = (raised, arm, now, shows = true) => raised.stays('L', ...arm, { shows, hand: false }, now);
  const slow = new Raised();
  says(slow, armAt(0.35, 0.08), 0);
  for (let i = 1; i < 12; i++) assert.equal(says(slow, armAt(0.35 + i * 0.04, 0.08 + i * 0.1), i * 33), false, `picture ${i}`);
  const quick = new Raised();
  says(quick, armAt(0.35, 0.08), 0);
  assert.equal(says(quick, armAt(0.9, 1.3), 33), true);
  const held = [66, 99, 132, 165].map((t) => says(quick, armAt(0.8, 0.7, 0.35, 0.45), t, false));
  assert.deepEqual(held.slice(-2), [false, false], 'reaching forward it is really there');
  // Dropped at once, but elbow and wrist are clearly seen down there.
  const dropped = new Raised();
  says(dropped, armAt(0.35, 0.08), 0);
  const low = armAt(0.95, 1.1, -0.1, 0.63);
  low[0][1].visibility = 0.9;
  const down = [33, 66, 99, 132, 165, 198, 231].map((t) => says(dropped, low, t));
  assert.equal(down[0], true, 'one picture is no proof');
  assert.equal(down.at(-1), false, 'but a few in a row are');
  const never = new Raised();
  assert.equal(says(never, armAt(0.9, 1.3), 0), false, 'an arm that was never up hangs');
});

// ---- hands and arms at the edge of the picture

// A hand of 21 points, `far` metres from a camera with a picture of 16:9.
const handAt = (x, y, far = 0.6) => {
  const real = Array.from({ length: 21 }, (_, i) => ({ x: 0.04 * Math.cos(i), y: 0.05 * Math.sin(i * 1.7), z: 0 }));
  const start = real[0];
  return { seen: real.map((p) => ({ x: x + ((p.x - start.x) * VIEW) / far / (16 / 9), y: y + ((p.y - start.y) * VIEW) / far, z: 0 })), real };
};
const handsOf = (...all) => ({ landmarks: all.map((h) => h.seen), worldLandmarks: all.map((h) => h.real) });
const SIDES = { L: { shoulder: 0, elbow: 1, wrist: 2 }, R: { shoulder: 3, elbow: 4, wrist: 5 } };
const bodyWith = (left, right) => [[0.65, 0.6], [0.72, 0.95], left, [0.35, 0.6], [0.28, 0.95], right].map(([x, y, visibility = 0.9]) => ({ x, y, visibility }));

test('a hand belongs to the wrist it is at', () => {
  const pair = pairHands(handsOf(handAt(0.3, 0.6), handAt(0.7, 0.62)), bodyWith([0.7, 0.6], [0.3, 0.6]), SIDES, 16 / 9);
  assert.deepEqual([pair.L.index, pair.R.index, pair.L.lost, pair.R.lost], [1, 0, false, false]);
  near([pair.L.far], [0.6], 0.02);
  assert.deepEqual(pairHands(null, bodyWith([0.7, 0.6], [0.3, 0.6]), SIDES, 16 / 9), { L: null, R: null });
});

test('one hand at the head is not both hands', () => {
  // Shoulders at 0.6, the right hand at the forehead.
  const body = (left, right = [0.45, 0.35, 0.85]) => {
    const points = bodyWith(left, right);
    points[1] = { x: 0.7, y: 0.78, visibility: 0.8 };
    return points;
  };
  const lent = (left, right) => borrows(body(left, right), SIDES.L, SIDES.R, 0.6);
  assert.equal(lent([0.5, 0.36, 0.5]), true, 'the same hand for both arms');
  assert.equal(lent([0.62, 0.62, 0.48]), true, 'halfway up to it');
  assert.equal(lent([0.7, 0.95, 0.45]), false, 'it hangs');
  assert.equal(lent([0.5, 0.36, 0.8]), false, 'both hands are clearly there');
  assert.equal(lent([0.62, 0.62, 0.48], [0.3, 0.95, 0.85]), false, 'the other hand is down');
});

test('a microphone beside somebody is no forearm', () => {
  const body = (wrist, elbow = [0.72, 0.98, 0.6]) => {
    const points = bodyWith(wrist, [0.3, 0.3]);
    points[1] = { x: elbow[0], y: elbow[1], visibility: elbow[2] };
    return points;
  };
  const thing = (...arm) => isThing(body(...arm), SIDES.L, SIDES.R, 16 / 9);
  assert.equal(thing([0.9, 0.93, 0.75]), true);
  assert.equal(thing([0.7, 0.93, 0.75]), false, 'a hand in front of the chest');
  assert.equal(thing([0.9, 0.5, 0.75]), false, 'a hand held up beside the head');
  assert.equal(thing([0.9, 0.93, 0.95]), false, 'the model is sure of it');
  assert.equal(thing([0.9, 0.82, 0.75], [0.8, 0.75, 0.9]), false, 'the elbow is in view');
  // The other arm, on the other side.
  const mirrored = body([0.7, 0.9]).map((p, i, all) => ({ ...all[(i + 3) % 6], x: 1 - all[(i + 3) % 6].x }));
  mirrored[4].y = 0.98;
  mirrored[5] = { x: 0.1, y: 0.93, visibility: 0.75 };
  assert.equal(isThing(mirrored, SIDES.R, SIDES.L, 16 / 9), true);
});

test('a hand in view finds its arm when the body model puts the wrist below the picture', () => {
  const body = bodyWith([0.7, 1.2, 0.5], [0.3, 1.2, 0.5]);
  const first = handsOf(handAt(0.74, 0.7));
  const pair = pairHands(first, body, SIDES, 16 / 9);
  assert.equal(pair.R, null, 'not the other arm');
  assert.equal(pair.L.lost, true);
  assert.equal(isThere(pair.L), null, 'one glimpse of a hand may be a cushion');
  assert.equal(isThere(pairHands(first, body, SIDES, 16 / 9, 1, pair).L), null, 'and the same glimpse again is no proof');
  const again = isThere(pairHands(handsOf(handAt(0.74, 0.7)), body, SIDES, 16 / 9, 1, pair).L);
  assert.equal(again.index, 0);
  const world = body.map(() => ({ x: 0, y: 0, z: 0 }));
  const [seen, real] = wristAtHand(body, world, SIDES.L, again, 16 / 9);
  near([seen[2].x, seen[2].y], [0.74, 0.7]);
  assert.ok(seen[2].visibility >= 0.9 && real[2].y < 0, 'the wrist is above the elbow');
  assert.equal(body[2].y, 1.2, 'the picture itself stays as it was');
  near([Math.hypot(real[2].x, real[2].y, real[2].z)], [0.245], 0.01);
});

test('a hand far from both arms, or one with the elbow far out of view, is nobody\'s', () => {
  assert.deepEqual(pairHands(handsOf(handAt(0.05, 0.05)), bodyWith([0.7, 1.2, 0.5], [0.3, 1.2, 0.5]), SIDES, 16 / 9), { L: null, R: null });
  const low = bodyWith([0.7, 1.4, 0.5], [0.3, 1.4, 0.5]);
  for (const i of [1, 4]) low[i].y = 1.25;
  assert.deepEqual(pairHands(handsOf(handAt(0.72, 0.95)), low, SIDES, 16 / 9), { L: null, R: null });
});

const watches = (steps, sight = new Sight(), start = 0) => steps.map(([y, visibility, more = {}], i) => sight.next('L', { x: 0.7, y: more.elbow ?? 0.95 }, { x: 0.7, y, visibility }, { inside: y > -0.02 && y < 1.02, hand: false, enough: 0.5, ...more }, start + i * 33));
const often = (times, step) => Array.from({ length: times }, () => step);

test('an arm that is followed stays when the wrist dips below the picture, and goes when it is gone', () => {
  const sight = new Sight();
  assert.deepEqual(watches(often(4, [0.8, 0.9]), sight), [false, false, true, true]);
  watches(often(16, [0.8, 0.9]), sight, 132);
  assert.ok(watches(often(60, [1.1, 0.4]), sight, 660).every(Boolean), 'just below the edge');
  assert.ok(watches(often(20, [1.3, 0.4]), sight, 2640).every((n) => !n), 'far below');
  assert.ok(watches(often(20, [1.1, 0.4])).every((n) => !n), 'and one that never was in view isn\'t made up');
});

test('one lucky picture is no arm', () => {
  const ghost = [[0.9, 0.52], ...often(3, [1.4, 0.4]), ...often(5, [0.6, 0.36])];
  assert.ok(watches(ghost).every((n) => !n));
});

test('a hand that comes up counts before the model is sure of it', () => {
  const rising = Array.from({ length: 12 }, (_, i) => [0.95 - i * 0.03, 0.2 + i * 0.04]);
  const quick = watches(rising).indexOf(true);
  assert.ok(quick > 0 && rising[quick][1] < 0.49, `only at ${rising[quick]?.[1]}`);
  assert.equal(watches(rising.map(([y, v]) => [y, v, { elbow: 1.2 }])).slice(0, 8).indexOf(true), -1, 'not with the elbow out of view');
});

test('a hand that looks small beside a long forearm holds it upright', () => {
  const [upper, fore] = [[0.4, -0.85, 0.1], [0, 1, 0.05]];
  const model = [upper, [0, 0.6, 0.8]];
  const seen = armSeen(upper, fore, { model, far: 0.8, hand: 0.78, sure: 1 });
  const lean = (args) => solver.normalize(holds(args).fore)[2];
  assert.ok(lean({ ...seen, elbow: 1 }) < lean({ ...seen, elbow: 0 }) - 0.2, `${lean({ ...seen, elbow: 1 })} against ${lean({ ...seen, elbow: 0 })}`);
});

test('whoever leaves is let go at once', () => {
  const s = { ...DEFAULTS, idle: false, autoBlink: 'never', mode: 'webcam', bodyTracking: false };
  const left = (goes) => {
    const rig = new Rig();
    let frame;
    for (let t = 0; t < 3500; t += 16) {
      if (t < 1000) rig.setFace({ q: solver.qFromYPR(0, 0, 0), p: null, eyes: null, jaw: 0, sure: true }, t);
      else if (t < 2000) rig.setFace({ q: solver.qFromYPR(0.6, 0.5, 0), p: null, eyes: null, jaw: 0, sure: true }, t);
      else if (goes) rig.leave(t);
      frame = rig.next(t, s);
      if (t >= 2590) break;
    }
    return solver.qAngle(frame.h);
  };
  assert.ok(left(false) > 0.4, `without it the head stays bent for a while: ${left(false)}`);
  assert.ok(left(true) < 0.15, `still bent by ${left(true)}`);
});

test('an arm that comes back never swings round the other side', () => {
  const s = { ...DEFAULTS, idle: false, autoBlink: 'never', mode: 'webcam', bodyTracking: false };
  const rig = new Rig();
  // Lost for a while, and found again turned half round, turning on: at first the shortest
  // way there is to the left, a moment later to the right.
  const turned = (yaw) => [...solver.qMul(solver.qFromYPR(yaw, 0, 0), solver.qAboutX(-1.4)), 0.5, 0];
  const points = (l) => solver.qRotate(l.slice(0, 4), [0, -1, 0]);
  let [last, most] = [null, 0];
  for (let i = 0; i < 100; i++) {
    const t = i * 16.667;
    if (i % 2 === 0) {
      if (t < 700) rig.setLimb('AR', turned(0), t);
      else if (t < 900) rig.holdLimb('AR', t);
      else rig.setLimb('AR', turned(Math.min(3.8, 2.7 + (t - 900) * 0.005)), t);
    }
    const now = points(rig.next(t, s).l[1]);
    if (last && t > 750) most = Math.max(most, solver.length(solver.sub(now, last)));
    last = now;
  }
  assert.ok(most < 0.6, `leaps by ${most} in one picture`);
});

test('the camera files are the ones the bridge lets in', () => {
  const source = fs.readFileSync(new URL('../camera/bridge.cs', import.meta.url), 'utf8');
  for (const name of ['UnityCaptureFilter32.dll', 'UnityCaptureFilter64.dll']) {
    const hash = createHash('sha256').update(fs.readFileSync(new URL(`../camera/${name}`, import.meta.url))).digest('hex');
    assert.ok(source.includes(`Sha256 = "${hash}"`), name);
  }
});

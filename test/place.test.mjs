// Walking about on the floor, who is in view, and how far hands fold.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Facing } from '../app/js/facing.js';
import { foldShown } from '../app/js/motion.js';
import { Known, PER_METRE, spotOf, Walk } from '../app/js/place.js';

// Somebody this far away and this far aside, as the body model tells it.
const POSE = { 0: [0, -0.62], 7: [0.07, -0.62], 8: [-0.07, -0.62], 11: [0.18, -0.45], 12: [-0.18, -0.45], 13: [0.25, -0.2], 14: [-0.25, -0.2], 23: [0.1, 0], 24: [-0.1, 0] };
const VIEW = 1 / (2 * Math.tan(Math.PI / 8));
function seen(far, aside, hidden = []) {
  const world = Array.from({ length: 33 }, (_, i) => ({ x: POSE[i]?.[0] ?? 0, y: POSE[i]?.[1] ?? 0, z: 0 }));
  const image = world.map(({ x, y }, i) => ({ x: 0.5 + ((x + aside) * VIEW) / far / (16 / 9), y: 0.5 + (y * VIEW) / far, visibility: hidden.includes(i) ? 0.05 : 1 }));
  return spotOf(image, world, 16 / 9);
}

test('the size of a body tells how far away it is', () => {
  for (const [far, aside] of [[0.8, 0], [1.4, -0.3], [3.2, 0.7]]) {
    const spot = seen(far, aside);
    assert.ok(Math.abs(spot.far - far) < 1e-6 && Math.abs(spot.aside - aside) < 1e-6, JSON.stringify(spot));
    assert.ok(Math.abs(seen(far, aside, [23, 24]).far - far) < 1e-6, 'without hips as well');
  }
  assert.equal(seen(1, 0, [0, 7, 8, 11, 12, 13, 14, 23, 24]), null, 'nobody in view');
});

// Plays a way through the room; `at` gives { aside, far, whole, lean } for a second.
function walks(at, seconds, gain = 1, walk = new Walk(), from = 0) {
  let spot;
  for (let t = from; t < from + seconds; t += 1 / 30) {
    const { aside = 0, far = 2, whole = true, lean = 0 } = at(t);
    spot = walk.next({ aside, far }, whole, gain, t * 1000, { lean });
  }
  return { walk, spot };
}
const ramp = (t, start, seconds) => Math.min(1, Math.max(0, (t - start) / seconds));

test('whoever comes nearer comes to the front, whoever goes away to the back', () => {
  const near = walks((t) => ({ far: 2 - 0.4 * ramp(t, 3, 1) }), 4.5).spot;
  assert.ok(near[1] > 5 && near[1] < 0.4 * PER_METRE + 0.1, `front ${near}`);
  const back = walks((t) => ({ far: 2 + 0.6 * ramp(t, 3, 1) }), 4.5).spot;
  assert.ok(back[1] < -8, `back ${back}`);
  assert.ok(walks((t) => ({ far: 2 - 0.4 * ramp(t, 3, 1) }), 4.5, 2).spot[1] > near[1] * 1.4, 'the slider makes more of it');
  assert.equal(Math.abs(walks((t) => ({ far: 2 - 0.4 * ramp(t, 3, 1) }), 4.5, 0).spot[1]), 0, 'or nothing');
  assert.ok(walks((t) => ({ aside: 0.3 * ramp(t, 3, 1) }), 4.5).spot[0] > 4, 'to the side');
});

test('nobody walks off the floor', () => {
  for (const far of [0.5, 9]) {
    const [, z] = walks((t) => ({ far: 3 + (far - 3) * ramp(t, 2, 2) }), 4.2).spot;
    assert.ok(z <= 14 && z >= -20, `stands at ${z}`);
  }
});

test('bowing and a trembling picture are no steps', () => {
  const bows = walks((t) => ({ far: 2 + 0.25 * ramp(t, 3, 0.6) + 0.05 * Math.sin(t * 40), lean: 0.8 * ramp(t, 3, 0.6) }), 6).spot;
  assert.equal(Math.abs(bows[1]), 0);
});

test('the middle of the floor is where somebody goes and stands, not the chair', () => {
  const { walk, spot } = walks((t) => ({ far: 0.6 + 1.4 * ramp(t, 4, 2), whole: t > 5 }), 8);
  assert.ok(Math.abs(spot[1]) < 6, `stands at ${spot}`);
  // Back at the computer the character waits in the middle.
  const back = walks((t) => ({ far: 2 - 1.4 * ramp(t, 8, 1), whole: t < 8.5 }), 5, 1, walk, 8).spot;
  assert.ok(Math.hypot(...back) < 0.01, `waits at ${back}`);
});

test('the middle follows a dancer, and never one who stands', () => {
  const stands = walks((t) => ({ aside: 0.4 * ramp(t, 2, 0.5) }), 30).spot;
  assert.ok(stands[0] > 7, `${stands}`);
  const dances = walks((t) => ({ aside: 0.4 * ramp(t, 2, 0.5) + 0.08 * Math.sin(t * 4) }), 40).spot;
  assert.ok(Math.abs(dances[0]) < 4, `${dances}`);
});

test('a microphone is not somebody', () => {
  const known = new Known();
  const sees = (spot, from, to, face = false) => { let last; for (let t = from; t < to; t += 33) last = known.next(spot, face, t); return last; };
  assert.ok(sees({ aside: 0, far: 1.2 }, 0, 1000));
  // The dancer leaves, and the body model finds something at the other end of the room.
  assert.equal(sees({ aside: 0.6, far: 3.3 }, 1033, 60000), false);
  // Back again, not far from where they went.
  assert.ok(sees({ aside: -0.3, far: 1.4 }, 60033, 60100));
  // Somebody at the other end who shows a face, or walks, is a person.
  assert.ok(sees({ aside: 0.6, far: 3.3 }, 60133, 60200, true));
  let last;
  for (let t = 61000; t < 64000; t += 33) last = known.next({ aside: -1 + (t - 61000) / 1500, far: 5.5 }, false, t);
  assert.ok(last, 'walks');
});

test('a face settles which side of somebody is in view', () => {
  const points = (yaw) => {
    const all = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }));
    for (const [i, side] of [[11, 1], [12, -1]]) all[i] = { x: 0.18 * side * Math.cos(yaw), y: 0, z: 0.18 * side * Math.sin(yaw), visibility: 1 };
    return all;
  };
  const across = ({ world }) => world[11].x - world[12].x;
  const facing = new Facing();
  // Taken for a back at first, although a large face looks into the camera.
  assert.ok(across(facing.next(points(Math.PI), points(Math.PI), 0, { face: true })) > 0.3);
  // A small face counts once the body looks like a front as well, for some pictures.
  const other = new Facing();
  other.next(points(Math.PI), points(Math.PI), 0);
  let last;
  for (let t = 33; t < 400; t += 33) last = other.next(points(0), points(0), t, { glimpse: true, cuts: false });
  assert.ok(across(last) > 0.3);
});

test('an arm stays in one piece until the hand is clearly folded', () => {
  const DEG = Math.PI / 180;
  const shown = (degrees, amount) => (foldShown(degrees * DEG, amount) * degrees);
  assert.equal(shown(90, 0), 0, 'never, as set');
  assert.ok(shown(30, 0.45) < 2, 'an ordinary hand');
  assert.ok(shown(85, 0.45) > 25 && shown(85, 0.45) < 45, `hanging: ${shown(85, 0.45)}`);
  assert.ok(shown(85, 1) > 80, 'as far as the hand');
  for (let a = 1; a < 90; a++) assert.ok(shown(a + 1, 0.45) >= shown(a, 0.45) - 1e-9, 'never the other way');
});

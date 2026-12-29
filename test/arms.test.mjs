// A person's arms on the character's short ones, hands at the head, shoulders that go up,
// and hands that keep still when they are only guessed.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Arms, bonesOf, handGoes, handOf, MOVES } from '../app/js/arms.js';
import { isThere, pairHands } from '../app/js/hands.js';
import { PACE, Pace, turnOn } from '../app/js/pace.js';
import { VIEW } from '../app/js/place.js';
import { Shrug, SHRUG } from '../app/js/shrug.js';
import { dot, length, normalize, qAboutX, qMul, qRotate, solveLimb } from '../app/js/solver.js';
import { headIn, onHead, palmFrom, Rests, touches } from '../app/js/touch.js';

const SHOULDER = { L: [6, 10, 0], R: [-6, 10, 0] };
const armOf = (upper, fore) => [...solveLimb(normalize(upper), normalize(fore)), 0, 0];
// Holds an arm for a second. Returns its hand, seen from the shoulder.
function shown(side, upper, fore, more = {}, arms = new Arms()) {
  let limb;
  for (let i = 0; i < 40; i++) limb = arms.next(side, armOf(upper, fore), more, 1 / 30);
  assert.equal(limb.length, 11);
  assert.ok(limb.every(Number.isFinite), JSON.stringify(limb));
  const { upper: u, fore: f } = bonesOf(limb);
  return { limb, hand: handOf(u, f).map((n, i) => n + limb[8 + i]) };
}
const near = (a, b, most, why) => assert.ok(Math.hypot(...a.map((n, i) => n - b[i])) < most, `${why}: ${a.map((n) => n.toFixed(2))} and ${b.map((n) => n.toFixed(2))}`);

test('hands that meet in front of a person meet in front of the character', () => {
  // Elbows at the sides, hands together in front of the belly.
  const [l, r] = [shown('L', [0.1, -0.8, 0.6], [-0.61, 0.1, 0.78]).hand, shown('R', [-0.1, -0.8, 0.6], [0.61, 0.1, 0.78]).hand];
  assert.ok(Math.abs(l[0] + SHOULDER.L[0]) < 2.2 && Math.abs(r[0] + SHOULDER.R[0]) < 2.2, `${l[0].toFixed(1)} ${r[0].toFixed(1)}`);
});

test('arms stretched to the front go straight to the front', () => {
  for (const [side, out] of [['L', 1], ['R', -1]]) {
    // Measured a little bent, as always: the elbow is behind the hand.
    const { limb, hand } = shown(side, [0.1 * out, -0.35, 0.93], [-0.12 * out, 0.35, 0.93]);
    const way = normalize(hand);
    assert.ok(way[2] > 0.97, `${side} points ahead: ${way.map((n) => n.toFixed(2))}`);
    assert.ok(limb[4] < 0.35, `${side} is straight: ${limb[4].toFixed(2)}`);
  }
});

test('an arm goes to the side as far as it does', () => {
  const { hand } = shown('L', [1, 0, 0.1], [1, 0.05, 0.1]);
  assert.ok(hand[0] > 8.5 && Math.abs(hand[1]) < 1, JSON.stringify(hand));
  const other = shown('R', [-1, 0, 0.1], [-1, 0.05, 0.1]).hand;
  near(other.map((n, i) => (i ? n : -n)), hand, 1e-6, 'both sides are alike');
});

test('a hand at the head is put where it is on the head, and never inside', () => {
  const arm = [[0.4, -0.5, 0.75], [-0.5, 0.8, 0.3]];
  for (const at of [[0, 1.6, 6.1], [1.5, 3.6, 6.1], [6.1, 4, 2.2], [0, 10, 2.2]]) {
    const { limb, hand } = shown('L', ...arm, { touch: { at, weight: 1 } });
    const root = SHOULDER.L.map((n, i) => n + (i ? 0 : -1)); // the arm hangs one pixel beside its joint
    const place = hand.map((n, i) => n + root[i] - (i === 1 ? 12 : 0));
    near(place, at, 2.4, `at ${at}`);
    const inside = [Math.abs(place[0]), Math.abs(place[1] - 4), Math.abs(place[2])].every((n) => n < 4);
    assert.ok(!inside, `not in the head: ${place.map((n) => n.toFixed(1))}`);
    assert.ok(length(limb.slice(8)) < 3.8, 'the shoulder only goes along a little');
  }
});

const aboutY = (angle) => [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)];

test('a forearm that is turned all the way goes back the way it came', () => {
  const still = [0, 0, 0, 1];
  let now = turnOn(null, still, 1.9, 0);
  now = turnOn(now, still, -1.85, 0.4);
  assert.equal(now.twist, 1.9, 'a palm that turns a bit further');
  now = turnOn(now, still, 0.2, 0.4);
  assert.ok(Math.abs(now.twist - 1.5) < 1e-6, 'and back, no faster than palms turn');
  // The arm turns under the palm: the palm still looks where it looked.
  const moved = turnOn(now, aboutY(1), now.twist - 1, 0.4);
  near(moved.across, now.across, 1e-6, 'palm');
});

test('the hand of a straight arm does not spin', () => {
  const arms = new Arms();
  const palm = (limb) => qRotate(qMul(qMul(limb.slice(0, 4), qAboutX(-limb[4])), aboutY(limb[5])), [0, 0, 1]);
  let old = null;
  for (let i = 0; i < 90; i++) {
    // Reaches to the side, with the palm turned about as far as it goes.
    const limb = armOf([1, 0, 0.2], [1, 0, 0.2]);
    limb.splice(0, 4, ...qMul(limb.slice(0, 4), aboutY(1.2 + 0.2 * Math.sin(i * 0.5))));
    limb[5] = 1.9;
    const next = palm(arms.next('L', limb, {}, 1 / 30));
    if (old) assert.ok(Math.acos(Math.min(1, dot(old, next))) < 0.8, `picture ${i}: ${((Math.acos(Math.min(1, dot(old, next))) * 180) / Math.PI).toFixed(0)} degrees`);
    old = next;
  }
});

test('no hand is at another place from one picture to the next', () => {
  const arms = new Arms();
  let old = shown('L', [0.2, -1, 0], [0.1, -1, 0.1], {}, arms).limb;
  const [from, to] = [old, armOf([0.3, 0.9, 0.2], [0, 1, 0.1])];
  let pictures = 0;
  for (let i = 0; i < 40; i++) {
    const next = arms.next('L', to, {}, 1 / 30);
    const way = handGoes(old, next);
    assert.ok(way < (MOVES.hand / 30) * 1.25, `picture ${i}: ${way.toFixed(1)} pixels`);
    if (way > 0.3) pictures += 1;
    old = next;
  }
  assert.ok(handGoes(from, old) > 14, 'it does get there');
  assert.ok(pictures < 14, `and quickly: ${pictures} pictures`);
});

// ---- hands at the head

// A face in the middle of the picture, `far` metres away: the body's points of it.
const ASPECT = 16 / 9;
function faceAt(far, x = 0.5, y = 0.4) {
  const at = (right, up) => ({ x: x + (right * VIEW) / far / ASPECT, y: y - (up * VIEW) / far, visibility: 1 });
  const image = Array.from({ length: 33 }, () => at(0, 0));
  Object.assign(image, { 2: at(0.03, 0.03), 5: at(-0.03, 0.03), 7: at(0.075, 0), 8: at(-0.075, 0), 9: at(0.025, -0.045), 10: at(-0.025, -0.045) });
  return { image, at };
}

test('where on the head a hand is', () => {
  const { image, at } = faceAt(0.8);
  const head = headIn(image, 0.8, ASPECT);
  const place = (right, up, mirror = false) => onHead(at(right, up), head, ASPECT, mirror);
  assert.ok(Math.abs(place(0, -0.045).at[1] - 1.6) < 0.2, 'the mouth');
  assert.ok(Math.abs(place(0, 0.03).at[1] - 3.6) < 0.2, 'the eyes');
  assert.ok(place(0, 0.16).at[1] > 7.5, 'the hair');
  assert.equal(place(0, 0.6).at[1], 10, 'nothing is higher than the top');
  assert.ok(place(0, 0).at[2] > 5.5, 'in front of the face');
  assert.ok(place(0.1, 0).at[2] < 4, 'beside an ear it is not');
  assert.ok(place(0.06, 0).at[0] * place(0.06, 0, true).at[0] < 0, 'and in a mirror it is the other side');
  assert.equal(place(0, 0).away, 0);
  assert.ok(place(0.3, 0).away > 1.5);
});

test('only a hand that is as far away as the head touches it', () => {
  const on = { away: 0, beside: 0 };
  assert.ok(touches(on, { far: 0.8, hand: 0.68, sure: 1, reach: 0.2 }) > 0.9);
  assert.ok(touches(on, { far: 0.8, hand: 0.35, sure: 1, reach: 0.45 }) < 0.1, 'a hand near the camera only covers it');
  assert.ok(touches(on, { far: 0.8, reach: 0.52, seen: 0.95 }) < 0.1, 'nor does an arm that is stretched');
  assert.ok(touches(on, { far: 0.8, reach: 0.2, seen: 0.4 }) < 0.1, 'a hand nobody sees is behind the head');
  assert.ok(touches({ away: 1, beside: 0 }, { far: 0.8, reach: 0.2 }) < 0.1);
  assert.ok(touches({ away: 0.9, beside: 0 }, { far: 0.8, reach: 0.2, rests: true }) > 0.4, 'one that is there leaves later');
});

test('the middle of a hand is beyond the wrist', () => {
  const palm = palmFrom({ x: 0.5, y: 0.9 }, { x: 0.5, y: 0.6 }, { x: 0.5, y: 0.6 }, 0.8, ASPECT);
  assert.ok(Math.abs(palm.x - 0.5) < 1e-6 && palm.y < 0.52 && palm.y > 0.4, JSON.stringify(palm));
});

test('a hand that rests at the head stays there while the model is in doubt', () => {
  const rests = new Rests();
  const wrist = { x: 0.55, y: 0.6, visibility: 0.9 };
  const touch = (y, weight = 1) => ({ at: [-5, y, 4], weight });
  let t = 0;
  for (; t < 1000; t += 33) rests.put('R', wrist, touch(3 + Math.sin(t) * 0.5), false, t);
  assert.ok(rests.has('R', t));
  const calm = [0, 1, 2, 3].map((i) => rests.put('R', wrist, touch(3 + Math.sin(t + i * 40) * 0.5), false, t + i * 33).at[1]);
  assert.ok(Math.max(...calm) - Math.min(...calm) < 0.2, `it doesn't tremble: ${calm.map((n) => n.toFixed(2))}`);
  t += 132;
  assert.equal(rests.stays('R', { x: 0.56, y: 0.95, visibility: 0.8 }, false, t), true, 'a leap is not believed');
  assert.equal(rests.stays('R', { x: 0.55, y: 0.61, visibility: 0.9 }, false, t), false, 'where it was it is followed');
  assert.deepEqual(rests.put('R', wrist, touch(-2, 0), false, t).weight, 1, 'nor is one moment off the head');
  assert.equal(rests.stays('R', { x: 0.5, y: 0.9, visibility: 0.9 }, true, t), false, 'a hand that is seen is where it is');
  // Below the picture for a while: it went down.
  const gone = [0, 100, 200, 300, 400].map((ms) => rests.stays('R', { x: 0.6, y: 1.4, visibility: 0.2 }, false, t + ms));
  assert.deepEqual([gone[0], gone.at(-1)], [true, false]);
});

test('a hand that really leaves the head is let go', () => {
  const rests = new Rests();
  const seen = (y) => ({ x: 0.55, y, visibility: 0.95 });
  let t = 0;
  for (; t < 600; t += 33) rests.put('L', seen(0.6), { at: [5, 3, 3], weight: 1 }, false, t);
  let left = null;
  for (let i = 0; i < 20 && left === null; i++, t += 33) {
    const wrist = seen(0.6 + Math.min(0.5, i * 0.05));
    if (!rests.stays('L', wrist, false, t) && rests.put('L', wrist, { at: [5, -3, 3], weight: 0 }, false, t).weight < 0.5) left = i * 33;
  }
  assert.ok(left !== null && left < 400, `after ${left} ms`);
});

// ---- shoulders

test('shoulders that come near the ears go up, and only then', () => {
  const shrug = new Shrug();
  const head = { ears: [0.9, 0.4], wide: 0.11 };
  const at = (y, tilt = 0, ahead = true) => (now) => shrug.next(head, [0.9, y], tilt, ahead, now);
  let t = 0;
  const hold = (step, ms) => { let last; for (const end = t + ms; t < end; t += 33) last = step(t); return last; };
  assert.deepEqual(hold(at(0.66), 3000), [0, 0], 'sitting there');
  const both = hold(at(0.58), 400);
  assert.ok(both.every((n) => n > 1.2 && n <= SHRUG.most), `both: ${both.map((n) => n.toFixed(1))}`);
  assert.deepEqual(hold(at(0.66), 400), [0, 0], 'down again');
  const [left, right] = hold(at(0.64, 0.3), 300);
  assert.ok(left > 0.8 && right === 0, `only one: ${left.toFixed(1)} ${right.toFixed(1)}`);
});

// ---- what is only guessed

test('an arm the model only guesses at hardly moves', () => {
  const goes = (doubt) => {
    const pace = new Pace();
    let last = pace.bone('foreL', [0, 1, 0], null, 0, PACE.most, doubt);
    for (let t = 33; t <= 330; t += 33) last = pace.bone('foreL', normalize([1, 0.2, 0]), null, t, PACE.most, doubt);
    return Math.acos(last[1]);
  };
  assert.ok(goes(0) > 1, `seen: ${goes(0).toFixed(2)}`);
  assert.ok(goes(1) < 0.35, `guessed: ${goes(1).toFixed(2)}`);
});

test('doubt grows where the hand is gone for a while, not in a blur', () => {
  const pace = new Pace();
  let t = 0;
  for (; t < 500; t += 33) pace.doubt('L', 0.95, true, t);
  assert.ok(pace.doubt('L', 0.4, false, t) < 0.2, 'one blurred picture');
  for (const end = t + 1500; t < end; t += 33) pace.doubt('L', 0.6, false, t);
  assert.ok(pace.doubt('L', 0.6, false, t) > 0.8, 'no hand for a while, and a wrist that is hardly sure');
  for (const end = t + 300; t < end; t += 33) pace.doubt('L', 0.95, true, t);
  assert.ok(pace.doubt('L', 0.95, true, t) < 0.1, 'and it is back at once');
});

test('a hand that is found in the face for a moment is none', () => {
  const real = Array.from({ length: 21 }, (_, i) => ({ x: 0.04 * Math.cos(i), y: 0.05 * Math.sin(i * 1.7), z: 0 }));
  const hand = () => ({ landmarks: [real.map((p) => ({ x: 0.5 + ((p.x - real[0].x) * VIEW) / 0.7 / ASPECT, y: 0.62 + ((p.y - real[0].y) * VIEW) / 0.7, z: 0 }))], worldLandmarks: [real] });
  const sides = { L: { shoulder: 12, elbow: 14, wrist: 16 }, R: { shoulder: 11, elbow: 13, wrist: 15 } };
  const body = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));
  Object.assign(body, { 11: { x: 0.7, y: 0.8, visibility: 1 }, 12: { x: 0.3, y: 0.8, visibility: 1 }, 13: { x: 0.62, y: 0.98, visibility: 0.5 }, 14: { x: 0.38, y: 0.98, visibility: 0.5 }, 15: { x: 0.65, y: 1.4, visibility: 0.1 }, 16: { x: 0.35, y: 1.4, visibility: 0.1 } });
  const face = [{ x: 0.35, y: 0.35 }, { x: 0.65, y: 0.85 }];
  const pictures = (count, points) => { let last = null; for (let i = 0; i < count; i++) last = pairHands(hand(), body, sides, ASPECT, 1, last, points); return [last.L, last.R].some((found) => isThere(found)); };
  assert.equal(pictures(3, null), true, 'anywhere else it counts at once');
  assert.equal(pictures(9, face), false, 'not in a face');
  assert.equal(pictures(20, face), true, 'one that stays there does');
});

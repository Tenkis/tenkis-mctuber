// From a person's arms to the character's. Its arms are short and its head and chest are
// large: with every bone turned the way it is measured, hands that are folded in front of the
// chest don't meet, and hands at the mouth end up at the neck. So the character's hand goes to
// the same place of its body instead, and the elbow follows.
//
// Everything is in the chest's space, in pixels of the skin: the hips are at 0, the
// shoulders at 10, the neck at 12. Directions are [towards the character's left, up, forward].
import { towards, turnOn } from './pace.js';
import { addScaled, clamp, dot, length, lerp, normalize, qAboutX, qConj, qMul, qRotate, smoothstep, solveLimb, sub } from './solver.js';

const UPPER = 4; // from shoulder to elbow
const FORE = 5.2; // from there to the middle of the hand
const MOST = UPPER + FORE - 0.05;
const NECK = [0, 12, 0];
const SHOULDER = [5, 10, 0];
const PERSON = [0.27, 0.32]; // the same two lengths of a person, in metres
const HALF = 0.17; // and half the way between the shoulders
export const MOVES = { hand: 80, elbow: 14, turn: 12 }; // the fastest it gets: pixels a second, and radians a second round the arm
const HEAD = { middle: [0, 4, 0], half: [6.1, 6.1, 6.1] }; // half a head and half a hand
const CHEST = { middle: [0, 5, 0], half: [5.4, 7.6, 4] };

const turn = (from, to) => {
  const w = 1 + dot(from, to);
  if (w < 1e-4) return [0, 0, 0, 1];
  const q = [from[1] * to[2] - from[2] * to[1], from[2] * to[0] - from[0] * to[2], from[0] * to[1] - from[1] * to[0], w];
  const l = Math.hypot(...q);
  return q.map((n) => n / l);
};

// The two directions of an arm, and the way the hand's side looks.
export function bonesOf([x, y, z, w, bend, twist = 0]) {
  const q = [x, y, z, w];
  const joint = qMul(q, qAboutX(-bend));
  return { upper: qRotate(q, [0, -1, 0]), fore: qRotate(joint, [0, -1, 0]), across: qRotate(joint, [Math.sin(twist), 0, Math.cos(twist)]), joint };
}

// Where the middle of the hand is, seen from the shoulder.
export const handOf = (upper, fore) => upper.map((n, i) => n * UPPER + fore[i] * FORE);

// An arm nobody means to bend is hardly ever measured quite straight. Least of all one that
// reaches for the camera: its elbow is behind the hand, and only guessed.
function straighter(upper, fore) {
  const hand = handOf(upper, fore);
  const bend = Math.acos(clamp(dot(upper, fore), -1, 1));
  const ahead = smoothstep(0.6, 0.9, Math.min(upper[2], fore[2]));
  const less = bend * smoothstep(0.3 + 0.4 * ahead, 1.25 + 0.5 * ahead, bend);
  const long = Math.sqrt(UPPER ** 2 + FORE ** 2 + 2 * UPPER * FORE * Math.cos(less));
  return normalize(hand).map((n) => n * long);
}

// Both hands in front of the chest meet in the middle, as a person's do.
function inwards(hand, upper, fore, out) {
  const towards = -out * (upper[0] * PERSON[0] + fore[0] * PERSON[1]);
  if (towards <= 0) return hand;
  // Unless both just reach out in front: then each stays on its side.
  const part = towards / HALF;
  const apart = smoothstep(0.55, 0.85, Math.min(upper[2], fore[2])) * (1 - smoothstep(0.45, 0.95, part));
  const pixels = (SHOULDER[0] + 1) * Math.min(2, part) * (1 - 0.6 * apart) + Math.max(0, towards - 2 * HALF) * 15;
  return [Math.sign(-out) * Math.max(pixels, -out * hand[0]), hand[1], hand[2]];
}

// The shortest way out of a box for something that is inside, or nothing. What comes from
// the front leaves to the front.
function wayOut(point, { middle, half }) {
  const off = sub(point, middle);
  const deep = off.map((n, i) => half[i] - Math.abs(n));
  if (Math.min(...deep) <= 0) return [0, 0, 0];
  const ways = [
    { by: deep[0], way: [Math.sign(off[0]) || 1, 0, 0] },
    { by: half[1] - off[1], way: [0, 1, 0] },
    { by: Math.max(0, half[2] - off[2]) * (off[2] > -1 ? 0.8 : 2), way: [0, 0, 1], long: half[2] - off[2] },
    { by: Math.max(0, half[2] + off[2]) * (off[2] < -1 ? 0.8 : 3), way: [0, 0, -1], long: half[2] + off[2] },
  ];
  const { by, way, long } = ways.reduce((a, b) => (b.by < a.by ? b : a));
  return way.map((n) => n * (long ?? by));
}

// Which way the elbow points, for a hand that is to be somewhere: as near as it can to where
// it was.
function poleFor(hand, upper, out) {
  const way = normalize(hand);
  const beside = (v) => addScaled(v, way, -dot(v, way));
  return normalize(addScaled(beside(upper), beside([out * 0.5, -1, -0.2]), 0.12));
}

export function elbowFor(hand, upper, out, pole = poleFor(hand, upper, out)) {
  const far = clamp(length(hand), Math.abs(FORE - UPPER) + 0.4, MOST);
  const way = normalize(hand);
  const along = (UPPER ** 2 + far ** 2 - FORE ** 2) / (2 * far);
  const aside = Math.sqrt(Math.max(0, UPPER ** 2 - along ** 2));
  const elbow = way.map((n, i) => n * along + pole[i] * aside);
  return { upper: normalize(elbow), fore: normalize(sub(way.map((n) => n * far), elbow)) };
}

// How far the hand is between two ways to hold an arm, in pixels.
export function handGoes(from, to) {
  const [a, b] = [from, to].map((limb) => bonesOf(limb)).map(({ upper, fore }) => handOf(upper, fore));
  return length(sub(b, a));
}

export class Arms {
  constructor() {
    this.pushed = { L: [0, 0, 0], R: [0, 0, 0] };
    this.lifted = { L: [0, 0, 0], R: [0, 0, 0] };
    this.shown = { L: null, R: null }; // where the hand and the elbow were a moment ago
    this.turned = { L: null, R: null }; // and how the forearm was turned
  }

  // No hand is somewhere else from one picture to the next. It goes there on an arc round the
  // shoulder.
  #goes(side, hand, upper, out, dt) {
    const old = this.shown[side];
    let pole = poleFor(hand, upper, out);
    if (old && dt < 0.25) {
      const [from, to] = [old.hand, hand].map(normalize);
      const angle = Math.acos(clamp(dot(from, to), -1, 1));
      const long = Math.hypot(angle * ((length(old.hand) + length(hand)) / 2), length(hand) - length(old.hand));
      const part = Math.min(1, (MOVES.hand * dt) / Math.max(1e-6, long));
      if (part < 1) {
        const way = towards(from, to, angle * part);
        hand = way.map((n) => n * lerp(length(old.hand), length(hand), part));
      }
      const way = normalize(hand);
      const beside = (v) => normalize(addScaled(v, way, -dot(v, way)));
      pole = beside(towards(beside(old.pole), beside(pole), MOVES.elbow * dt));
    }
    this.shown[side] = { hand, pole };
    return elbowFor(hand, upper, out, pole);
  }

  // `limb`: as of `solveLimb`, with how the hand is bent behind it. `head`: how the head is
  // turned. `touch`: { at: a place on the head, weight } or null. `shrug`: pixels that the
  // shoulder is raised anyway. Returns the limb, with how far its shoulder moves behind it.
  next(side, limb, { head = [0, 0, 0, 1], touch = null, shrug = 0 }, dt) {
    const out = side === 'L' ? 1 : -1;
    const { upper, fore, across, joint } = bonesOf(limb);
    let hand = inwards(straighter(upper, fore), upper, fore, out);
    if (length(hand) > MOST) hand = normalize(hand).map((n) => n * MOST);

    const base = [SHOULDER[0] * out, SHOULDER[1], SHOULDER[2]];
    const root = base.map((n, i) => n + qRotate(limb.slice(0, 4), [out, 0, 0])[i]);
    if (touch?.weight > 0) {
      const at = qRotate(head, touch.at).map((n, i) => n + NECK[i] - root[i] - (i === 1 ? shrug : 0));
      // On an arc round the shoulder, so the elbow doesn't fold on the way.
      const [from, to] = [hand, at].map(normalize);
      const long = lerp(length(hand), length(at), touch.weight);
      hand = normalize(from.map((n, i) => lerp(n, to[i], touch.weight))).map((n) => n * long);
    }

    // Not through the head and not through the chest, but on the way past it may be short.
    const place = hand.map((n, i) => n + root[i]);
    const inHead = qRotate(qConj(head), sub(place, NECK));
    const offHead = qRotate(head, wayOut(inHead, HEAD));
    const offChest = length(offHead) ? [0, 0, 0] : wayOut(place, CHEST);
    const soft = 1 - Math.exp(-dt / 0.07);
    this.pushed[side] = this.pushed[side].map((n, i) => lerp(n, offHead[i] + offChest[i], soft));
    hand = hand.map((n, i) => n + this.pushed[side][i]);

    // A shoulder goes along with an arm that reaches far: up over the head, and forward.
    const short = Math.max(0, length(hand) - MOST);
    const way = normalize(hand);
    const wanted = [clamp(way[0] * short, -1.5, 1.5), clamp(way[1] * short, 0, 3), clamp(way[2] * short, 0, 1.5)];
    this.lifted[side] = this.lifted[side].map((n, i) => lerp(n, wanted[i], soft));
    const lift = this.lifted[side];
    const shown = this.#goes(side, sub(hand, lift), upper, out, dt);

    const next = solveLimb(shown.upper, shown.fore);
    // An arm that is almost straight folds the way arms do, not quite the way it was asked to.
    // The hand still goes where it should.
    const folds = bonesOf(next);
    const goes = [folds, shown].map((arm) => normalize(handOf(arm.upper, arm.fore)));
    next.splice(0, 4, ...qMul(turn(...goes), next.slice(0, 4)));
    const carry = turn(fore, shown.fore);
    const [from, to] = [joint, qMul(next.slice(0, 4), qAboutX(-next[4]))];
    const side2 = qRotate(carry, across);
    const twist = Math.atan2(dot(side2, qRotate(to, [1, 0, 0])), dot(side2, qRotate(to, [0, 0, 1])));
    const fold = qRotate(qConj(to), qRotate(carry, qRotate(from, [limb[6] ?? 0, 0, limb[7] ?? 0])));
    this.turned[side] = turnOn(dt < 0.25 ? this.turned[side] : null, to, twist, MOVES.turn * dt);
    return [...next.slice(0, 5), this.turned[side].twist, fold[0], fold[2], ...lift];
  }
}

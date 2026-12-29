// Mixes tracking, microphone, preset poses and idle movement into one frame.
//
// A frame is what every view renders, and what goes over the wire to OBS:
//   o: hip offset [x, y, towards the viewer]      p, b, h: hips, torso, head quaternions, each
//                             relative to the one before
//   l: limbs [arm L, arm R, leg L, leg R], each [qx, qy, qz, qw, bend, twist];
//      arms also have how the hand is bent, [towards x, towards z] of the forearm, and how
//      far the shoulder has moved, in pixels of the chest's space
//   e: [left, right] eyes closed (0/1)      m: mouth 0 | 1 | 2
//   f: the same face without steps: [looks left, looks up, brows up, smile, left lid
//      down, right lid down, mouth open (-1: none), left brow higher, mouth wide]; null for the painted faces
//   g: how far the floor has passed below
//   t: seconds a view takes to catch up with a new frame
//   s: how much the character sits on its stool, 0..1
import { Arms, handGoes, MOVES } from './arms.js';
import { Calm } from './calm.js';
import { Feet } from './feet.js';
import { Mouth } from './mouth.js';
import { Lid } from './signs.js';
import { clamp, lerp, qAboutX, qAngle, qConj, qFromYPR, qMul, qRotate, qScale, qSlerp, qToYPR, smoothstep, solveLimb } from './solver.js';

export const LIMBS = ['AL', 'AR', 'LL', 'LR'];
const STILL = [0, 0, 0, 1];
const SPOT = 20; // the head's place, in centimetres, as numbers the size of an angle
const PLACE = 10; // the same for the body's, in pixels
const REACH = 12; // centimetres: as far as a head at a desk goes to either side
const NEVER = -1e9;
const LONG_AGO = 2000; // milliseconds: more than anything is waited for
const RUNS = 110; // pixels a second: nobody crosses a room faster

// Steady when still, quick when moving (after Casiez et al., "1€ filter").
export class OneEuro {
  constructor() {
    this.minCutoff = 1;
    this.beta = 0;
    this.reset();
  }

  tune({ minCutoff, beta }) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    return this;
  }

  reset() {
    this.value = null;
    this.speed = null;
    this.time = 0;
  }

  // `deep`: the third value is depth, which a camera only guesses and which jumps
  // about by itself. A real move shows sideways too, so depth alone hurries less.
  next(values, time, deep = 1) {
    const dt = clamp((time - this.time) / 1000, 0.001, 0.25);
    this.time = time;
    if (!this.value) {
      this.value = [...values];
      this.speed = values.map(() => 0);
      this.past = [values, values];
      this.noise = null;
      return this.value;
    }
    const alpha = (cutoff) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
    const size = (list) => Math.hypot(...list.map((v, i) => (i === 2 ? v * deep : v)));

    // Every camera trembles, some more than others. A bend in the path from one
    // picture to the next is mostly that, and the quiet moments tell how much.
    const [last, before] = this.past;
    const rough = size(values.map((v, i) => v - 2 * last[i] + before[i])) / 2.45;
    this.past = [[...values], last];
    this.noise = this.noise === null ? rough : Math.max(1e-6, this.noise * Math.exp(rough > this.noise ? 0.03 : -0.05));

    this.speed = this.speed.map((old, i) => lerp(old, (values[i] - this.value[i]) / dt, alpha(3)));
    // Only what is faster than the trembling is a move, and hurries all axes together.
    const moves = Math.max(0, size(this.speed) - (1.8 * this.noise) / dt);
    const t = alpha(this.minCutoff + this.beta * moves);
    this.value = this.value.map((old, i) => lerp(old, values[i], t));
    return this.value;
  }
}

// The one sensitivity slider (0 calm .. 1 quick) sets every filter.
export function tuning(sense) {
  // The middle of the slider is nearer to quick: that costs little calm and saves much delay.
  const quickness = sense > 0 ? sense ** 0.62 : sense;
  const curve = (calm, quick) => calm * (quick / calm) ** quickness;
  return {
    limb: { minCutoff: curve(0.4, 1.6), beta: curve(4, 60) }, // values in metres
    head: { minCutoff: curve(0.6, 4), beta: curve(0.8, 5) }, // values in radians
    follow: curve(0.04, 0.008),
    visibility: lerp(0.65, 0.35, sense),
  };
}

// Arm directions in torso space, written for the left arm; the right arm
// mirrors x. `wave` swings the forearm.
const REST = { u: [0.14, -1, -0.03], f: [0.06, -1, 0.3] };
const REST_R = { u: [0.12, -1, 0.02], f: [0.05, -1, 0.24] };
const HIP = { u: [0.8, -0.7, -0.2], f: [-0.72, -0.62, 0.3] };
// `act`: something you do on purpose, so it wins over what the camera sees.
const UP = { u: [0.62, 0.75, 0.05], f: [0.2, 1, 0.05], wave: 0.14, act: true };
const SIDE = { u: [1, 0, 0], f: [1, 0, 0], act: true };
const HEART = { u: [0.33, -0.4, 0.85], f: [-0.95, 0.46, 0.14], act: true };
const BEHIND = { u: [0.88, 0.46, -0.1], f: [-0.74, 0.5, -0.45], act: true };
const SHRUG = { u: [0.5, -0.86, 0.06], f: [0.8, 0.3, 0.5], act: true };
const CLAP = { u: [0.16, -0.62, 0.77], f: [-0.75, 0.3, 0.52], clap: 0.5, act: true };
const still = (pose) => ({ ...pose, act: true });

// Ready-made moves. Directions of upper and lower halves, plus hips and torso as
// [yaw, pitch, roll]. Angles in a side view: 0 hangs down, positive is forward.
const down = (angle, out = 0) => [out, -Math.cos(angle), Math.sin(angle)];

// One foot in the air for part of a cycle, on the floor for the rest.
const swinging = (phase, from, to) => {
  const at = ((phase % 1) + 1) % 1;
  return at >= from && at < to ? (at - from) / (to - from) : null;
};

// Walking on the spot: the floor passes below, and feet that stand go with it.
const STRIDE = { cycle: 1.16, air: 0.42, reach: 4.4 };
STRIDE.speed = (2 * STRIDE.reach) / (STRIDE.cycle * (1 - STRIDE.air));

function walk(t) {
  const phase = t / STRIDE.cycle;
  const ahead = Math.cos(2 * Math.PI * (phase - 0.44)); // 1 when the left foot is in front
  const arm = (side) => {
    const swing = -0.5 * side * ahead;
    return [down(swing, 0.09 * side), down(swing + 0.4, 0.02 * side)];
  };
  const foot = (side) => {
    const swing = swinging(phase + (side > 0 ? 0 : 0.5), 0, STRIDE.air);
    // It lands on a spot of the floor, and that is still coming closer.
    const coming = (1 - (swing ?? 1)) * STRIDE.air * STRIDE.cycle * STRIDE.speed;
    return { swing, to: [2.2 * side, STRIDE.reach + coming], lift: 2.7 };
  };
  return {
    limbs: { AL: arm(1), AR: arm(-1) },
    feet: [foot(1), foot(-1)],
    speed: STRIDE.speed,
    hips: [-0.08 * ahead, 0, 0.025 * Math.sin(2 * Math.PI * (phase + 0.04))],
    torso: [0.2 * ahead, 0.04, 0],
    head: [-0.1 * ahead, 0.03 * Math.cos(4 * Math.PI * (phase - 0.44)), 0],
    x: -0.5 * Math.cos(2 * Math.PI * (phase - 0.21)),
    sink: 0.1,
  };
}

// 120 beats a minute. The feet go step, touch, step, touch from side to side; the
// arms change figure every eight beats.
function dance(t) {
  const beat = t * 2 * Math.PI; // one sway per two beats
  const sway = Math.sin(beat);
  const bounce = 0.5 + 0.5 * Math.cos(beat * 2);
  const phase = t / 2; // four beats: left foot out, right one follows, and back
  const wide = 2.5;
  const go = 1.7;
  const steps = (side, out, back) => {
    const first = swinging(phase, out, out + 0.19);
    return { swing: first ?? swinging(phase, back, back + 0.19), to: [side * wide + (first === null ? -side : side) * go, 0], lift: first === null ? 1.7 : 2.2 };
  };
  const at = ((phase % 1) + 1) % 1;
  const over = smoothstep(0, 0.36, at) - smoothstep(0.5, 0.86, at);
  const figures = [
    // One fist up, the other at the hip, swapping sides.
    (side) => (side * sway > 0 ? [[0.45 * side, 0.85, 0.3], [0.1 * side, 1, 0.1]] : [[0.75 * side, -0.7, 0.05], [-0.6 * side, 0.1, 0.75]]),
    // A wave through both arms.
    (side) => [[side, 0.35 * Math.sin(beat - side), 0.15], [side * 0.8, 0.8 * Math.sin(beat - side * 1.8), 0.25]],
    // Forearms circling in front of the chest.
    (side) => [[0.35 * side, -0.75, 0.55], [-0.75 * side, 0.45 * Math.sin(beat * 2 + (side > 0 ? 0 : Math.PI)), 0.7 + 0.35 * Math.cos(beat * 2 + (side > 0 ? 0 : Math.PI))]],
    // Hands up, clapping along.
    (side) => [[0.55 * side, 0.8, 0.25], [(-0.45 + 0.5 * bounce) * side, 1, 0.2]],
  ];
  const arm = figures[Math.floor(t / 4) % figures.length];
  return {
    limbs: { AL: arm(1), AR: arm(-1) },
    feet: [steps(1, 0.03, 0.78), steps(-1, 0.53, 0.28)],
    speed: 0,
    hips: [0.2 * sway, 0, 0.08 * sway],
    torso: [-0.28 * sway, 0.05 * bounce, -0.1 * sway],
    head: [0.1 * sway, 0.12 * bounce, 0.1 * sway],
    x: go * (2 * over - 1),
    sink: 0.35 + 0.75 * bounce,
  };
}

// Sitting on the stool: thighs forward, feet dangling a little.
function seated(side, time) {
  const s = side === 'L' ? 1 : -1;
  const dangle = 0.05 * Math.sin(time * 0.0011 + (s > 0 ? 0 : 1.9));
  return solveLimb([0.09 * s, -0.06, 1], [0.02 * s, -1, 0.1 + dangle], { fold: -1 });
}

const NO_MOVE = { limbs: null, feet: null, speed: 0, hips: [0, 0, 0], torso: [0, 0, 0], head: [0, 0, 0], x: 0, sink: 0 };

export const POSES = {
  rahat: { L: REST, R: REST_R },
  bel: { L: HIP, R: HIP },
  kavusuk: { L: { u: [0.1, -0.74, 0.66], f: [-1, 0.16, 0.02] }, R: { u: [0.1, -0.9, 0.42], f: [-1, 0.04, 0.12] } },
  salla: { L: REST, R: { u: [0.85, 0.1, 0.25], f: [0.15, 1, 0.15], wave: 0.45, act: true } },
  kafa: { L: BEHIND, R: BEHIND, head: [0, -0.1, 0] },
  kutla: { L: UP, R: UP },
  kalp: { L: HEART, R: HEART, head: [0, 0, 0.1] },
  dusun: { L: still({ u: [0.14, -0.86, 0.5], f: [-1, 0.14, 0.1] }), R: still({ u: [0.02, -0.72, 0.68], f: [-0.34, 0.94, 0.02] }) },
  yuz: { L: REST, R: { u: [0.05, 0.34, 0.94], f: [-0.84, 0.56, 0.12], act: true }, head: [0.08, 0.26, 0], shut: true },
  omuz: { L: SHRUG, R: SHRUG, head: [0, 0, 0.16] },
  alkis: { L: CLAP, R: CLAP },
  tpoz: { L: SIDE, R: SIDE },
  yuru: { move: walk },
  dans: { move: dance },
};

// Poses that take over from the camera, at least for one arm.
export const isActing = (name) => Boolean(POSES[name]?.move || POSES[name]?.L.act || POSES[name]?.R.act);

// The place a limb takes when it isn't tracked.
function restLimb(pose, move, name, time) {
  const arm = name[0] === 'A';
  if (!arm) return atEase([0, 0, 0, 1, 0, 0], name[1]);
  return move.limbs ? solveLimb(...move.limbs[name]) : poseArm(pose, name[1], time);
}

// Nobody stands like a soldier: one leg carries the weight, the other rests a little
// in front with a soft knee and the toes turned out. [forward, out, toes out, knee]
const EASE = { L: [0.12, 0.065, 0.1, 0.22], R: [-0.02, 0.04, 0.04, 0.02] };

// Adds that to a hanging leg. The more a leg does by itself, the less it gets.
function atEase(leg, side) {
  const q = leg.slice(0, 4);
  const [x, y, z] = qRotate(q, [0, -1, 0]);
  const calm = (1 - smoothstep(0.05, 0.5, Math.hypot(x, z))) * smoothstep(0, 0.6, -y) * (1 - smoothstep(0.1, 0.8, Math.abs(leg[4])));
  const [forward, out, toes, knee] = EASE[side].map((n) => n * calm);
  const s = side === 'L' ? 1 : -1;
  const turn = qMul(qMul(qFromYPR(0, 0, out * s), qAboutX(-forward)), qFromYPR(toes * s, 0, 0));
  return [...qMul(turn, q), leg[4] - knee, leg[5]];
}

function poseArm(pose, side, time) {
  const { u, f, wave = 0, clap = 0 } = pose[side];
  const s = side === 'L' ? 1 : -1;
  const swing = wave * Math.sin(time * 0.0095 + (s > 0 ? 0 : 0.6)) + clap * (0.5 + 0.5 * Math.sin(time * 0.018));
  return solveLimb([u[0] * s, u[1], u[2]], [(f[0] + swing) * s, f[1], f[2]]);
}

// Arms have two more numbers than legs: how the hand is bent.
const mixLimb = (a, b, t) => [...qSlerp(a.slice(0, 4), b.slice(0, 4), t), ...b.slice(4).map((n, i) => lerp(a[4 + i] ?? 0, n, t))];

// How far the lips must part for a talking mouth, and how many times that for a loud one.
export const jawOpen = (mouthSensitivity) => 0.32 - mouthSensitivity * 0.26;
export const jawWide = (mouthWide) => 1.7 + 2.4 * mouthWide;
export const FOREVER = 30; // seconds of holding still that stand for no end
const BLINK = 100; // milliseconds closed eyes show at least
const WINK = 90; // one eye closed for this long is a wink, not half a blink
const GONE = 180; // the face has been out of view for longer than a missed picture or two

// A block that folds in the middle soon looks broken. So an arm stays in one piece until
// the hand is clearly folded, and then it folds only part of the way: how large a part
// of a measured angle is shown. `amount`: 0 never folds, 1 folds as far as the hand does.
export function foldShown(angle, amount) {
  if (amount <= 0 || angle < 1e-4) return 0;
  const from = lerp(1.05, 0.25, amount);
  return (amount * angle * smoothstep(from, from + 0.55, angle)) / angle;
}

// Looking the same way, without a tilt to the side.
const upright = (q, most = Infinity) => {
  const [yaw, pitch] = qToYPR(q);
  return qFromYPR(clamp(yaw, -most * 2, most * 2), clamp(pitch, -most, most), 0);
};

// An arm with its shoulder some pixels higher.
const raise = (limb, by) => (by ? [...limb.slice(0, 6), ...[6, 7, 8, 9, 10].map((i) => (limb[i] ?? 0) + (i === 9 ? by : 0))] : limb);

export class Rig {
  constructor() {
    this.face = null; // { q, p: place or null, eyes: {left, right} | null, jaw }
    this.body = null; // { torso, pelvis }
    this.limbs = {};
    this.open = {}; // limbs measured from the camera, not from the chest
    this.touches = {}; // hands at the head
    this.shoulders = null; // [yaw, roll], when only the upper body is visible
    this.hop = null; // { up, sink }, told from the shoulders
    this.centered = false; // by the button, so nothing is learned any more
    this.neutral = null;
    this.micMouth = null; // 0, 1, 2, or null while there is no microphone
    this.micOpen = 0; // the same without steps, 0..1
    this.live = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    this.glance = { at: 0, to: [0, 0] };
    this.jawMouth = new Mouth();
    this.talking = 0;
    this.weights = { face: 0, body: 0, AL: 0, AR: 0, LL: 0, LR: 0, HL: 0, HR: 0, shrug: 0, turn: 0, hop: 0, seat: 0, desk: 0, legs: 0, neck: 0 };
    this.spot = [0, 0]; // where the character stands: [aside, towards the viewer]
    this.calm = new Calm();
    this.feet = new Feet();
    this.arms = new Arms();
    this.held = {}; // the arms as they were just shown
    this.travel = this.pace = 0; // walking on the spot
    this.lastPose = {};
    this.headedFor = {};
    this.lids = { left: new Lid(), right: new Lid() }; // measured
    this.eyesShown = [0, 0];
    this.eyesAt = this.apartAt = -1e9;
    this.blinkAt = 2000;
    this.time = 0;
    this.#forget();
  }

  #forget() {
    this.patience = 600; // milliseconds without a new measurement until somebody counts as gone
    this.faceAt = this.bodyAt = this.shouldersAt = this.hopAt = this.shrugAt = this.legsAt = this.placeAt = this.sureAt = this.leftAt = NEVER;
    this.handsAt = { L: -1e9, R: -1e9 };
    this.limbsAt = { AL: -1e9, AR: -1e9, LL: -1e9, LR: -1e9 };
    this.gaps = {}; // parts that were lost from view for a moment and came back
    this.measuredAt = {};
  }

  setFace(measured, time) {
    const face = { ...measured, q: this.calm.put('head', measured.q, time) };
    if (face.p) face.p = this.calm.put('spot', [...STILL, ...face.p.map((n) => n / SPOT)], time).slice(4).map((n) => n * SPOT);
    this.neutral ??= {};
    // Whoever is just tilting the head or looking at the keys when the camera starts isn't
    // always crooked. And somebody who stands faces the camera, whatever the first picture.
    this.neutral.q ??= face.sits ? upright(face.q, 0.4) : STILL;
    this.neutral.p ??= face.p;
    if (face.sits) this.#settle(face, time);
    if (face.live) this.#setLive(face, time);
    if (face.sure) this.sureAt = time;
    this.face = face;
    this.faceAt = time;
  }

  // Everybody's eyes, brows and lips rest a little differently: that is learned.
  #setLive({ live, eyes, jaw }, time) {
    const dt = clamp(time - this.faceAt, 0, 100);
    this.liveFor = (this.liveFor ?? 0) + dt;
    // Eyes that blink or are behind a hand seem to look down.
    const blinks = eyes && (eyes.covered?.eyes || Math.max(eyes.left, eyes.right) > 0.5);
    const usual = (this.neutral.live ??= live.map((n, i) => (i === 3 ? clamp(n, 0, 0.2) : n)));
    const soft = (ms) => 1 - Math.exp(-dt / (this.liveFor < 1500 ? 500 : ms));
    // Where somebody looks for long is straight ahead: a screen below the camera, say.
    if (!blinks) this.neutral.live = usual.map((n, i) => {
      if (i < 2) return lerp(n, live[i], soft(9000));
      if (i === 3) return Math.abs(live[i] - n) < 0.3 ? lerp(n, clamp(live[i], 0, 0.2), soft(15000)) : n;
      // Laughing and talking pull at everything: that is not how a face rests. And a
      // first moment with raised brows must not last forever.
      if (live[3] > 0.25 || jaw > 0.15) return n;
      return lerp(n, live[i], soft(Math.abs(live[i] - n) < 0.4 ? 12000 : 45000));
    });
    const old = this.calm.at('live', time);
    const value = blinks && old ? [...old.slice(4, 6), ...live.slice(2)] : live;
    this.calm.put('live', [...STILL, ...value], time);
  }

  // Close to the camera: where somebody looks and sits most of the time is straight
  // ahead, so a camera at the side or a crooked chair doesn't make a crooked character.
  #settle(face, time) {
    const { neutral } = this;
    const dt = clamp(time - this.faceAt, 0, 100);
    this.settled = time - this.faceAt > 5000 ? 0 : (this.settled ?? 0) + dt;
    const soft = (ms) => 1 - Math.exp(-dt / (this.settled < 1500 ? 600 : ms));
    if (face.p && neutral.p) neutral.p = neutral.p.map((n, i) => lerp(n, face.p[i], soft(9000)));
    if (this.centered) return;
    const straight = upright(face.q);
    neutral.q = qSlerp(neutral.q, straight, soft(qAngle(qMul(qConj(neutral.q), straight)) < 0.5 ? 20000 : 60000));
  }

  setShoulders([yaw, roll], time) {
    const dt = clamp(time - this.shouldersAt, 0, 100);
    this.calm.put('turn', [...qFromYPR(yaw, 0, 0), roll], time);
    this.shoulders = [yaw, roll];
    this.shouldersAt = time;
    this.neutral ??= {};
    const old = (this.neutral.shoulders ??= [Math.abs(yaw) < 0.5 ? yaw : 0, clamp(roll, -0.2, 0.2)]);
    if (!this.centered && Math.abs(yaw - old[0]) < 0.35) this.neutral.shoulders = [yaw, clamp(roll, -0.3, 0.3)].map((n, i) => lerp(old[i], n, 1 - Math.exp(-dt / 9000)));
  }

  // Jumps and crouches of somebody whose legs aren't in view.
  setHop({ up, sink }, time) {
    this.calm.put('hop', [...STILL, up / PLACE, sink / PLACE], time);
    this.hopAt = time;
  }

  // A hand at the head: { at: where, in pixels from the neck, weight }, or null.
  setTouch(side, touch, time) {
    const name = `T${side}`;
    const at = touch?.at ?? this.touches[side]?.at;
    if (!at) return;
    this.touches[side] = { at };
    this.calm.put(name, [...STILL, ...at.map((n) => n / PLACE), touch?.weight ?? 0], time);
  }

  // How far the shoulders are raised, in pixels.
  setShrug(raised, time) {
    this.calm.put('shrug', [...STILL, ...raised.map((n) => n / PLACE)], time);
    this.shrugAt = time;
  }

  // How a hand is bent at the wrist: [towards x, towards z] of the forearm.
  setHand(side, fold, time) {
    this.calm.put(`H${side}`, [...STILL, ...fold], time);
    this.handsAt[side] = time;
  }

  // Whatever comes back after a moment glides to its new place instead of leaping.
  #measured(name, old, shownAt, time) {
    const lost = time - (this.measuredAt[name] ?? time);
    const shows = time - shownAt < 450 || this.weights[name] > 0.15; // or is on its way down
    if (lost > 90 && old && shows) this.gaps[name] = { shown: old, at: time, part: 0 };
    this.measuredAt[name] = time;
  }

  #glide(name, value, mix, time) {
    const gap = this.gaps[name];
    if (!gap) return value;
    const part = smoothstep(0, 220, time - gap.at);
    if (part >= 1) {
      delete this.gaps[name];
      return value;
    }
    // On from what is shown, not from where it began: the shortest way to something that
    // moves may suddenly lead round the other side.
    gap.shown = mix(gap.shown, value, (part - gap.part) / (1 - gap.part));
    gap.part = part;
    return gap.shown;
  }

  // `jump`: how far the feet are above the floor, or null with no feet in view.
  setBody({ torso, pelvis, jump }, time) {
    this.#measured('body', this.body, this.bodyAt, time);
    this.body = { torso: this.calm.put('torso', torso, time), pelvis: this.calm.put('pelvis', pelvis, time) };
    this.bodyAt = time;
    if (jump === null) return;
    this.calm.put('jump', [...STILL, jump / PLACE], time);
    this.legsAt = time;
  }

  // Where somebody stands, in pixels from the middle of the floor: x aside, z towards
  // the viewer.
  setPlace({ x, z }, time) {
    this.calm.put('place', [...STILL, x / PLACE, z / PLACE], time);
    this.placeAt = time;
  }

  // `open`: it points the way the camera sees it, whichever way the chest is turned.
  setLimb(name, limb, time, open = false) {
    this.open[name] = open;
    this.#measured(name, this.limbs[name], this.limbsAt[name], time);
    this.limbs[name] = this.calm.put(name, limb, time);
    this.limbsAt[name] = time;
  }

  // Whoever was here has clearly left: nothing to wait for.
  leave(time) {
    this.leftAt = time;
  }

  // The limb is there, but hidden for a moment: it stays the way it was.
  holdLimb(name, time) {
    if (this.limbs[name] && time - this.limbsAt[name] < 450) this.limbsAt[name] = time;
  }

  sees(time) {
    return time - Math.max(this.faceAt, this.bodyAt) < this.patience;
  }

  // The way you stand now becomes "straight ahead".
  calibrate(time = this.time) {
    if (!this.sees(time)) return false;
    this.centered = true;
    const seesBody = time - this.bodyAt < this.patience;
    this.neutral = {
      q: this.face?.q,
      p: this.face?.p,
      shoulders: this.shoulders,
      live: this.face?.live ?? this.neutral?.live,
      ...(seesBody && { torso: this.body.torso, pelvis: this.body.pelvis }),
    };
    return true;
  }

  // Somebody else's video: what the camera there sees is straight ahead.
  faceForward() {
    this.neutral = { q: STILL };
    this.centered = true;
  }

  clearTracking() {
    this.#forget();
    this.neutral = null;
    this.shoulders = null;
    this.centered = false;
    this.settled = this.liveFor = 0;
  }

  next(time, s) {
    const dt = clamp((time - this.time) / 1000, 0, 0.1);
    this.time = time;
    const ease = (key, on, seconds) => (this.weights[key] = lerp(this.weights[key], on ? 1 : 0, 1 - Math.exp(-dt / seconds)));
    const neutral = this.neutral ?? {};

    // Nobody in view: for a while, act as if the last moment were still now.
    const seenAt = Math.max(this.faceAt, this.bodyAt, this.shouldersAt);
    const now = this.leftAt > seenAt ? time + LONG_AGO : time - clamp(time - seenAt, 0, s.hold >= FOREVER ? Infinity : s.hold * 1000);
    const seesFace = time - this.faceAt < this.patience;
    const wf = ease('face', now - this.faceAt < this.patience, 0.18);
    const pose = POSES[s.pose] ?? POSES.rahat;
    const wb = ease('body', s.bodyTracking && !pose.move && now - this.bodyAt < this.patience - 100, 0.2);
    const mouth = this.#mouth(time, s, seesFace);
    this.talking = lerp(this.talking, mouth ? 1 : 0, 1 - Math.exp(-dt / 0.15));

    // Idle: slow, layered swaying. Tracked bodies only need a hint of it.
    const t = time / 1000;
    const idle = s.idle ? s.idleAmount : 0;
    const calm = idle * (1 - 0.75 * Math.max(wf, wb));
    const breath = Math.sin(t * 1.7);
    const breathes = s.idle ? s.breathAmount : 0;
    const move = pose.move?.(t) ?? { ...NO_MOVE, head: pose.head ?? NO_MOVE.head };
    const swayTurn = qFromYPR(
      calm * (0.09 * Math.sin(t * 0.43) + 0.05 * Math.sin(t * 0.91 + 1)),
      calm * 0.035 * Math.sin(t * 0.61 + 2) + breathes * (1 - 0.75 * Math.max(wf, wb)) * 0.012 * breath,
      calm * 0.035 * Math.sin(t * 0.37 + 4),
    );
    // Whoever talks moves their head. A camera sees that by itself.
    const nod = s.talkMove * this.talking * (1 - wf);
    const talkTurn = qFromYPR(nod * 0.05 * Math.sin(t * 2.3), nod * (0.035 * Math.sin(t * 7.9) + 0.02 * Math.sin(t * 4.7 + 1)), nod * 0.025 * Math.sin(t * 3.1));
    this.posing = this.posing ? qSlerp(this.posing, qFromYPR(...move.head), move.limbs ? 1 : 1 - Math.exp(-dt / 0.12)) : qFromYPR(...move.head);
    const idleTurn = qMul(qMul(swayTurn, talkTurn), qScale(this.posing, 1 - wf));

    let faceTurn = this.face && neutral.q ? qScale(qMul(qConj(neutral.q), this.calm.at('head', time)), s.headGain) : STILL;
    if (s.invertNod) {
      const [aside, down, tilted] = qToYPR(faceTurn);
      faceTurn = qFromYPR(aside, -down, tilted);
    }
    if (s.headSpeed < 20 && this.facing) {
      const far = qAngle(qMul(qConj(this.facing), faceTurn));
      if (far > s.headSpeed * dt) faceTurn = qSlerp(this.facing, faceTurn, (s.headSpeed * dt) / far);
    }
    this.facing = faceTurn;
    const spot = this.calm.at('spot', time);
    const [x, y] = this.face?.p && neutral.p && spot
      ? [0, 1].map((i) => clamp((spot[4 + i] * SPOT - neutral.p[i]) / REACH, -1, 1) * wf)
      : [0, 0];

    // Sitting at a desk: the torso is guessed from the head and shoulders. It turns and leans
    // aside, never forward or back: a face that comes nearer may just as well be a chair that
    // rolls, and nobody can tell from the picture.
    const [yaw, pitch, roll] = qToYPR(qMul(qScale(faceTurn, wf), idleTurn));
    const wt = ease('turn', this.shoulders && !pose.move && now - this.shouldersAt < 700, 0.2);
    const [turn, tilt] = this.#shoulderTurn(time, neutral.shoulders);
    // Somebody standing turns with the whole body. Seated, the chest hardly moves: what a
    // camera measures there is mostly the arms, so it only follows a real turn.
    const stands = s.mode === 'near' || s.mode === 'body';
    // Whoever sits at a desk is seen from the waist up: the hips hardly move, on a stool or not.
    const wd = ease('desk', s.mode === 'webcam' && !pose.move, 0.16);
    const ws = ease('seat', s.mode === 'webcam' && s.stool && !pose.move, 0.16);
    const sure = stands ? smoothstep(0.1, 0.4, Math.abs(turn)) : 0.4 * smoothstep(0.15, 0.6, Math.abs(turn));
    // A neck turns only so far: beyond that the body has turned too, even where the
    // shoulders don't show it yet.
    const seenTurn = turn * sure * wt;
    const beyond = stands ? Math.atan2(Math.sin(yaw - seenTurn), Math.cos(yaw - seenTurn)) : 0;
    this.dragged = lerp(this.dragged ?? 0, Math.sign(beyond) * Math.max(0, Math.abs(beyond) - 0.75) * wf, 1 - Math.exp(-dt / 0.06));
    const turned = qFromYPR((stands ? seenTurn + this.dragged : clamp(turn, -0.9, 0.9) * sure * wt), 0, 0);
    const moveHips = qMul(qFromYPR(...move.hips), stands ? turned : STILL);
    const guess = qMul(qMul(moveHips, qFromYPR(...move.torso)), qMul(stands ? STILL : turned, qFromYPR(
      clamp((yaw - (stands ? seenTurn + this.dragged : 0)) * 0.25 * s.bodyGain, -0.35, 0.35),
      0,
      clamp(-x * 0.13 * s.leanGain + (roll * 0.05 + tilt * (stands ? 0.5 : 0.15) * wt) * s.bodyGain, -0.45, 0.45),
    )));

    // Standing in view: hips and torso are measured, all the way round.
    const body = this.body && this.#glide('body', { ...this.body, torso: this.calm.at('torso', time), pelvis: this.calm.at('pelvis', time) }, (a, b, part) => ({ ...b, torso: qSlerp(a.torso, b.torso, part), pelvis: qSlerp(a.pelvis, b.pelvis, part) }), time);
    const measured = (key) => (body ? qMul(qConj(neutral[key] ?? STILL), body[key]) : STILL);
    const torso = qSlerp(guess, measured('torso'), wb);
    const pelvis = qSlerp(moveHips, measured('pelvis'), wb);

    // The head hangs off the torso, so take the torso's turn back out of it. A
    // neck has limits, whatever the camera claims.
    const head = qToYPR(qMul(qConj(torso), qMul(qSlerp(torso, faceTurn, wf), idleTurn)));
    // With the face out of view, as on the way round, only the ears tell, and late.
    const aside = lerp(0.65, 1.4, ease('neck', now - this.sureAt < 250, 0.12));
    const neck = qFromYPR(clamp(head[0], -aside, aside), clamp(head[1], -1, 1), clamp(head[2], -0.85, 0.85));

    // From the camera to the chest as it is shown. Somebody who sits askew is shown straight.
    const toChest = qMul(qConj(torso), qFromYPR(-(neutral.shoulders?.[0] ?? 0), 0, 0));

    const wu = ease('shrug', s.mode === 'webcam' && !pose.move && s.armTracking && now - this.shrugAt < 500, 0.15);
    const shrugs = (this.calm.at('shrug', time)?.slice(4) ?? [0, 0]).map((n) => n * PLACE * wu);

    const limbs = LIMBS.map((name) => {
      const arm = name[0] === 'A';
      const acts = pose.move || (arm && pose[name[1]].act);
      const wanted = !acts && (arm ? s.armTracking : s.bodyTracking && wb > 0.05);
      // An arm out of view goes down in its own time.
      const shows = wanted && now - this.limbsAt[name] < 450;
      const w = ease(name, shows, arm && !shows && !acts ? 0.3 : 0.14);
      let target = restLimb(pose, move, name, time);
      if (arm) {
        const left = name[1] === 'L';
        const sway = 0.035 * (breathes * breath + idle * 0.6 * Math.sin(t * 0.8 + (left ? 0 : 2)));
        const hangs = !acts && [REST, REST_R].includes(pose[name[1]]) ? ((s.restBend - 15) * Math.PI) / 180 : 0;
        target = [...qMul(target.slice(0, 4), qFromYPR(0, 0, left ? sway : -sway)), target[4] + hangs + Math.abs(sway) * 0.6, 0, 0, 0];
      }
      // Poses melt into each other; moves have a rhythm to keep.
      const pace = move.limbs || (arm && pose[name[1]].clap) ? 0.025 : 0.09;
      // Following a follower: it starts as softly as it ends.
      const part = 1 - Math.exp(-dt / pace);
      const soon = (this.headedFor[name] = this.headedFor[name] ? mixLimb(this.headedFor[name], target, part) : target);
      const still = (this.lastPose[name] = this.lastPose[name] ? mixLimb(this.lastPose[name], soon, part) : target);
      if (!this.limbs[name]) return still;
      let seen = this.#glide(name, this.calm.at(name, time), mixLimb, time);
      if (!arm) return mixLimb(still, atEase(seen, name[1]), w);
      const bent = this.#fold(name[1], time, s.wristFold, ease);
      if (!this.open[name]) return mixLimb(still, [...seen, ...bent], w);
      seen = [...qMul(toChest, seen.slice(0, 4)), ...seen.slice(4)];
      const shrug = shrugs[+(name[1] === 'R')];
      const [tx, ty, tz, weight] = this.calm.at(`T${name[1]}`, time)?.slice(4) ?? [0, 0, 0, 0];
      const touch = { at: [tx, ty, tz].map((n) => n * PLACE), weight: smoothstep(0, 1, weight) };
      const goal = mixLimb(still, this.arms.next(name[1], [...seen, ...bent], { head: neck, touch, shrug }, dt), w);
      // An arm that comes into view doesn't leap up from where it hung either.
      const old = this.held[name] && time - this.held[name].at < 250 ? this.held[name].limb : null;
      const most = MOVES.hand * 1.2 * dt;
      const way = old ? handGoes(old, goal) : 0;
      const limb = way > most ? mixLimb(old, goal, most / way) : goal;
      this.held[name] = { limb, at: time };
      return limb;
    });

    // At a desk the hips only shift above the feet; in full view the feet go along.
    const lean = (x * 1.6 * s.leanGain * (1 - 0.8 * wd) + move.x) * (1 - wb);
    const [placeX, placeZ] = this.#stroll(time, dt, s.mode !== 'webcam' && !pose.move);
    // Legs that are in view show jumps and crouches best. Otherwise the shoulders do.
    const wl = ease('legs', wb > 0.05 && now - this.legsAt < 350, 0.12);
    const jump = (this.calm.at('jump', time)?.[4] ?? 0) * PLACE;
    const wh = ease('hop', !pose.move && now - this.hopAt < 350, 0.12);
    const [leap, sink] = (this.calm.at('hop', time) ?? [...STILL, 0, 0]).slice(4).map((n) => n * PLACE * wh * (1 - wl));
    const nods = y * (y > 0 ? 0.4 : 0.6) * s.bodyGain * (1 - 0.6 * wd) * (1 - smoothstep(0.2, 1.5, leap)) * (1 - wb);
    const rise = (move.limbs ? -move.sink * (1 - wb) : stands ? Math.min(nods, sink) : nods) + breathes * 0.07 * breath * (1 - wb);
    this.pace = lerp(this.pace, move.speed, 1 - Math.exp(-dt / 0.2));
    const carry = this.pace * dt;
    this.travel += carry;
    const { height: stood, legs } = this.feet.next(time, {
      x: placeX,
      z: placeZ,
      lean,
      pelvis,
      legs: [limbs[2], limbs[3]],
      up: jump * wb * wl + leap,
      rise,
      gait: move.feet && move.feet.map((foot) => ({ ...foot, to: [foot.to[0], foot.to[1] * (move.speed ? this.pace / move.speed : 1)] })),
      carry,
    });

    const height = lerp(stood, leap + rise, ws);
    const eyes = pose.shut ? [1, 1] : this.#eyes(time, s, seesFace && this.face.eyes);
    const sat = (leg, side) => (ws < 0.002 ? leg : mixLimb(leg, seated(side, time), smoothstep(0, 1, ws)));

    return {
      o: [placeX + lean, height, placeZ],
      p: pelvis,
      b: qMul(qConj(pelvis), torso),
      h: neck,
      l: [...[0, 1].map((i) => raise(limbs[i], shrugs[i])), sat(legs[0], 'L'), sat(legs[1], 'R')],
      g: this.travel,
      e: eyes,
      f: this.#liveFace(time, dt, s, eyes, mouth, seesFace),
      m: mouth,
      t: move.limbs ? Math.min(0.02, tuning(s.sense).follow) : tuning(s.sense).follow, // nothing trembles in a ready-made move
      s: Math.round(ws * 100) / 100,
    };
  }

  // Where the character stands now. Whoever leaves the picture stays where they were.
  #stroll(time, dt, roams) {
    const at = roams && this.placeAt > NEVER ? this.calm.at('place', time).slice(4).map((n) => n * PLACE) : [0, 0];
    const off = at.map((n, i) => n - this.spot[i]);
    const part = Math.min(1 - Math.exp(-dt / (roams ? 0.05 : 0.3)), (RUNS * dt) / Math.max(1e-6, Math.hypot(...off)));
    this.spot = this.spot.map((n, i) => n + off[i] * part);
    return this.spot;
  }

  // How far the shoulders are turned and tilted from the way they usually are.
  #shoulderTurn(time, usual) {
    const at = this.calm.at('turn', time);
    if (!at || !usual) return [0, 0];
    const [yaw] = qToYPR(qMul(qFromYPR(-usual[0], 0, 0), at.slice(0, 4)));
    return [yaw, clamp(at[4] - usual[1], -0.6, 0.6)];
  }

  // A hand that is lost for a moment stays bent, then it goes straight.
  #fold(side, time, amount, ease) {
    const w = ease(`H${side}`, time - this.handsAt[side] < 400, 0.16);
    const fold = (this.calm.at(`H${side}`, time) ?? [...STILL, 0, 0]).slice(4);
    const k = w * foldShown(Math.hypot(...fold), amount);
    return fold.map((n) => n * k);
  }

  #eyes(time, s, eyes) {
    const dt = clamp((time - (this.lidsAt ?? time)) / 1000, 0, 0.1);
    this.lidsAt = time;
    if (eyes && s.blinkTracking) {
      const { covered, smile = 0 } = eyes;
      // A face that has just left the picture doesn't keep its eyes shut.
      const gone = time - this.faceAt > GONE;
      // A wink alone must not close both eyes.
      const both = lerp(Math.min(eyes.left, eyes.right), Math.max(eyes.left, eyes.right), 0.3);
      // Whoever laughs narrows the eyes without closing them.
      const mark = Math.max(0.12, 0.9 - s.blinkSensitivity * 0.8) + 0.14 * smoothstep(0.3, 0.9, smile);
      const shut = ['left', 'right'].map((side) => {
        const other = eyes[side === 'left' ? 'right' : 'left'];
        const value = s.separateEyes ? eyes[side] : both;
        const lid = this.lids[side];
        // Eyes behind a hand can't be seen, so they stay open.
        if (covered?.eyes || gone) lid.lift(value);
        // Winks score lower than blinks, but one eye clearly leads.
        else lid.next(value, s.separateEyes ? mark - 0.6 * Math.max(0, value - other) : mark, time, dt, covered?.close ? 90 : 0, lerp(0.35, 0.18, smoothstep(0.4, 0.8, smile)));
        return lid.shut;
      });
      const itself = s.autoBlink === 'always' && this.#blinks(time);
      if (s.autoBlink !== 'always') this.blinkAt = time + 2500;
      const [left, right] = shut;
      // One eye is often a picture ahead of the other.
      if (left === right) this.apartAt = time;
      const next = left === right || time - this.apartAt >= WINK ? [+left, +right] : this.eyesShown;
      const opens = next.some((shut, i) => shut < this.eyesShown[i]);
      if (next.some((shut, i) => shut !== this.eyesShown[i]) && !(opens && time - this.eyesAt < BLINK)) {
        this.eyesShown = next;
        this.eyesAt = time;
      }
      return itself ? [1, 1] : [...this.eyesShown];
    }
    for (const lid of Object.values(this.lids)) lid.lift(0);
    this.eyesShown = [0, 0];
    const shut = +(s.autoBlink !== 'never' && this.#blinks(time));
    return [shut, shut];
  }

  // Blinking by itself, every few seconds.
  #blinks(time) {
    if (time > this.blinkAt + 130) this.blinkAt = time + 1800 + Math.random() * 3800;
    return time >= this.blinkAt;
  }

  // The face without steps: lids that sink, eyes that wander, a mouth that opens as far
  // as it is open.
  #liveFace(time, dt, s, shut, mouth, seesFace) {
    const seen = seesFace && this.face.live && this.calm.at('live', time);
    let look = [0, 0, 0, 0, 0, 0];
    if (seen) {
      const usual = this.neutral?.live ?? [];
      const [aside, up, brow, smile, uneven, wide, corners] = [0, 1, 2, 3, 4, 5, 6].map((i) => (seen[4 + i] ?? 0) - (usual[i] ?? 0));
      const clear = (n, edge) => Math.sign(n) * Math.max(0, Math.abs(n) - edge);
      const brows = clear(brow, 0.16);
      // Less of a smile than usual is no sad face yet: that takes real frowning, which
      // pulls down the corners of closed lips.
      const sad = Math.max(-seen[7] * 1.8, (Math.max(0, -corners - 0.45) / 0.7) * (1 - smoothstep(0.05, 0.2, this.live[6])) * (1 - smoothstep(0.05, 0.2, seen[7])));
      const glad = Math.max(0, smile) * 2;
      // A smile makes the mouth wider by itself.
      const width = clear(wide - Math.max(0, smile) * 0.9, 0.2);
      look = [Math.tanh(aside * 2.2), Math.tanh(up * 2), brows * (brows > 0 ? 1.15 : 1.5), glad > 0 ? glad : -sad, clear(uneven, 0.14) * 1.3, width * (width > 0 ? 1.2 : 1.5)].map((n) => clamp(n, -1, 1));
    } else if (s.idle) {
      // Nobody stares at one point: the eyes jump somewhere, and mostly back again.
      if (time > this.glance.at) this.glance = { at: time + 900 + Math.random() * 2800, to: Math.random() < 0.55 ? [0, 0] : [Math.random() * 1.4 - 0.7, Math.random() * 0.7 - 0.3] };
      look = [...this.glance.to, 0, 0, 0, 0];
    }
    // A lid on its way down is seen half down, unless it only trembles.
    const mark = Math.max(0.12, 0.9 - s.blinkSensitivity * 0.8) + 0.05;
    const eyes = seesFace && time - this.faceAt < GONE && s.blinkTracking && !this.face.eyes?.covered?.eyes ? this.face.eyes : null;
    const lids = ['left', 'right'].map((side, i) => {
      if (shut[i]) return 1;
      const lid = this.lids[side];
      const score = eyes && (s.separateEyes ? eyes[side] : (eyes.left + eyes.right) / 2);
      if (!eyes) return 0;
      // Whoever looks down or laughs has narrower eyes.
      const [low, glad] = [Math.max(0, -look[1]), Math.max(0, look[3])];
      const sinks = 0.62 * smoothstep(0.25, 1, (score - lid.open) / Math.max(0.1, mark - lid.open));
      return Math.max(sinks * (1 - 0.5 * glad) + 0.12 * low, 0.22 * glad);
    });
    // Without a camera only the loudness is known.
    const open = jawOpen(s.mouthSensitivity) * 0.7;
    const jaw = seesFace && s.mouth !== 'mic' ? clamp((this.face.jaw - open) / (0.72 - open), 0, 1) : 0;
    const heard = s.mouth !== 'cam' && this.micMouth !== null ? this.micOpen : 0;
    const wide = s.mouth === 'off' ? -1 : !mouth ? 0 : clamp(Math.max(jaw, heard, mouth === 2 ? 0.75 : 0.16), 0, 1);
    const next = [...look.slice(0, 4), ...lids, wide, look[4], look[5]];
    const pace = [0.045, 0.045, 0.05, 0.055, ...[0, 1].map((i) => (lids[i] > this.live[4 + i] ? 0.022 : 0.045)), wide > this.live[6] ? 0.035 : 0.067, 0.05, 0.05];
    this.live = this.live.map((n, i) => lerp(n, next[i], 1 - Math.exp(-dt / pace[i])));
    return this.live.map((n) => Math.round(n * 1000) / 1000);
  }

  #mouth(time, s, seesFace) {
    if (s.mouth === 'off') return 0;
    const heard = s.mouth !== 'cam' ? this.micMouth : null;
    if (s.mouth === 'mic') {
      this.jawMouth.reset();
      return heard ?? 0;
    }
    const jaw = seesFace ? this.face.jaw : 0;
    const open = jawOpen(s.mouthSensitivity);
    // With a microphone, loudness tells a shout from an "aah".
    const loudWait = heard === null ? 45 : 300;
    const seen = this.jawMouth.next(time, jaw, open, open * jawWide(s.mouthWide), { slack: open * 0.22, hold: s.mouthHold, loudWait });
    // Both at once: other voices in the room move nothing.
    if (s.mouth === 'agree' && heard !== null && seesFace) return seen ? heard : 0;
    return Math.max(seen, heard ?? 0);
  }
}

// Keeps a view smooth between frames that arrive at uneven times.
export function followFrame(shown, target, dt) {
  if (!shown) return structuredClone(target);
  const t = 1 - Math.exp(-dt / target.t);
  return {
    o: target.o.map((n, i) => lerp(shown.o[i] ?? n, n, t)),
    p: qSlerp(shown.p, target.p, t),
    b: qSlerp(shown.b, target.b, t),
    h: qSlerp(shown.h, target.h, t),
    l: shown.l.map((limb, i) => mixLimb(limb, target.l[i], t)),
    e: target.e,
    m: target.m,
    g: lerp(shown.g ?? 0, target.g ?? 0, t),
    s: lerp(shown.s ?? 0, target.s ?? 0, t),
    f: target.f && shown.f ? shown.f.map((n, i) => lerp(n, target.f[i], t)) : target.f,
    t: target.t,
  };
}

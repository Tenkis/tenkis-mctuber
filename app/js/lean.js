// Leaning forward and back. One camera can't measure it, and the pose model's idea
// of depth is poor: it says 5 to 27 degrees forward for somebody standing straight,
// and nearly the same for somebody leaning back. But a lean leaves five small marks
// at once, compared with the way this person stands, and together they tell:
// which angle would leave marks like these?
import { clamp, lerp, smoothstep } from './solver.js';

const DEG = 180 / Math.PI;
const mix = (a, b, t) => a.map((n, i) => lerp(n, b[i], t));

// Measured with a 3D figure leaning by known angles, two builds, seen by five
// cameras. Per angle: the model's depth in degrees; in percent how much longer the
// torso, the shoulders and the legs look; how much the nose rose above the ears.
const ANGLES = [-45, -30, -20, -10, 0, 10, 20, 30, 40, 50, 60];
const MARKS = [
  // a camera near the floor
  [[-20, -37, -16, -11, 4], [2, -18, -6, -3, 1], [0, -9, -3, -1, 2], [0, -3, -1, -1, 1], [0, 0, 0, 0, 0], [2, 2, 2, 0, 0], [4, 4, 4, 0, -1], [10, 3, 5, -1, -4], [18, -2, 6, -2, -8], [25, -11, 6, -4, -10], [33, -21, 5, -7, -13]],
  // at the height of the waist, or far away
  [[2, -23, -10, -7, 4], [2, -9, -4, -3, 3], [1, -4, -2, 0, 2], [-2, -1, -1, 0, 1], [0, 0, 0, 0, 0], [3, 0, 1, 0, -2], [8, -3, 1, -1, -4], [17, -9, 2, -1, -9], [28, -25, 1, 0, -12], [38, -42, 1, -1, -17], [50, -66, -1, -2, -22]],
  // at the height of the eyes, or higher
  [[-2, -11, -8, -10, 6], [-4, -2, -4, -4, 5], [-5, 1, -2, -2, 4], [-5, 1, -1, -1, 3], [0, 0, 0, 0, 0], [6, -3, 0, 0, -3], [15, -10, 1, 1, -6], [26, -28, 0, 2, -10], [38, -53, 2, 3, -15], [49, -77, 1, 1, -18], [56, -105, -2, -8, -21]],
];
const [DEPTH, TORSO, SHOULDERS, LEGS, NOD] = [0, 1, 2, 3, 4];
const SIZES = [TORSO, SHOULDERS, LEGS];

// How far each mark strays by itself, and with every percent it should have changed.
const STRAY = [[5.5, 0.07], [1.6, 0.08], [4, 0.08], [3.3, 0.13], [1.7, 0.1]];
const WALK = 8; // percent that everything may have grown by coming nearer
const STEP = 1.2; // percent it may have grown per percent that the feet moved
const USUALLY = 22; // degrees
// With still feet and a face in view, large angles count as less rare and sizes as surer.
const BOLD = 0.3;
const SHARP = 1.3;
// Percent that the nose sinks per degree of looking down, and rises per degree of
// looking up; and how much the rest of the nod still counts.
const LOOK_DOWN = 0.2;
const LOOK_UP = 0.1;
const HEARD = 0.4;

const GUESSES = [];
for (const camera of MARKS) {
  for (let angle = ANGLES[0]; angle <= ANGLES.at(-1); angle += 2.5) {
    const i = Math.min(ANGLES.findLastIndex((a) => a <= angle), ANGLES.length - 2);
    const marks = mix(camera[i], camera[i + 1], (angle - ANGLES[i]) / (ANGLES[i + 1] - ANGLES[i]));
    const weights = marks.map((m, k) => 1 / (STRAY[k][0] + STRAY[k][1] * Math.abs(m)) ** 2);
    const doubt = weights.reduce((sum, w) => sum - Math.log(w) / 2, 0);
    GUESSES.push({ angle, marks, weights, rare: (angle / USUALLY) ** 2 / 2, doubt });
  }
}

// Marks are faint, those of leaning back most of all, so the best guess is a timid
// one. Once it is clear which way it goes, it is taken further: less so when `sure`,
// but small bows then count as well.
const outright = (angle, sure) => {
  const back = lerp(0.75, 0.3, sure) * smoothstep(5, 16, -angle);
  const bow = 0.15 * smoothstep(8, 18, angle) + 0.7 * sure * smoothstep(2, 6, angle) * (1 - smoothstep(12, 26, angle));
  return Math.max(-45, angle * (1 + back + bow));
};

// The angle that explains `seen` best: every guess counts as much as it fits. One
// mark that is far off, such as shoulders hidden by an arm, hardly spoils a guess.
// `reach`: how much the person can have walked. `gaze`: 1 with the face in view.
// `calm`: 1 when seen from the front with hanging arms.
function explain(seen, sizes, reach, gaze, calm) {
  // Still feet, hanging arms and a face in view leave little else that could change the marks.
  const sure = gaze * calm * (1 - smoothstep(2, 5, reach));
  const trust = lerp(1, HEARD, gaze);
  const [bold, sharp] = [lerp(1, BOLD, sure), lerp(1, SHARP, sure)];
  let [sum, angle, walked] = [0, 0, 0];
  for (const { angle: guess, marks, weights: usual, rare, doubt } of GUESSES) {
    const weights = usual.map((w, k) => (SIZES.includes(k) ? w * sharp : w));
    const off = seen.map((n, k) => n - marks[k]);
    // Coming nearer makes torso, shoulders and legs grow alike: that is let off.
    let walk = 0;
    for (let round = 0; round < 3; round++) {
      let [pull, weight] = [0, 1 / reach ** 2];
      for (const k of sizes) {
        const w = weights[k] / (1 + ((off[k] - walk) ** 2 * weights[k]) / 4);
        pull += w * off[k];
        weight += w;
      }
      walk = pull / weight;
    }
    let cost = rare * bold + doubt + (walk / reach) ** 2 / 2;
    for (let k = 0; k < off.length; k++) {
      if (k === LEGS && !sizes.includes(LEGS)) continue;
      const left = SIZES.includes(k) ? off[k] - walk : off[k];
      cost += 2 * Math.log(1 + (left * left * weights[k]) / 4) * (k === NOD ? trust : 1);
    }
    const share = Math.exp(-cost);
    sum += share;
    angle += share * guess;
    walked += share * walk;
  }
  return { angle: outright(angle / sum, sure), walked: walked / sum };
}

export class Lean {
  constructor() {
    this.reset();
  }

  reset() {
    this.usual = null; // the marks of standing straight
    this.average = null;
    this.place = this.feet = null; // where the feet usually are, and where they are now
    this.settled = false;
    this.knowsLegs = false;
    this.quietSince = this.time = this.straightAt = null;
  }

  // The way you stand right now is straight.
  center() {
    if (!this.average) return;
    this.usual = [...this.average];
    this.place = this.feet;
    this.settled = true;
  }

  // `spine`: hips to shoulders, in avatar space. From the picture: `long` the torso,
  // `wide` the shoulders, `nod` the nose above the ears, `leg` a leg, or
  // null with the feet out of view. `facing`: 1
  // from the front, 0 from the side. `arms`: 0 hanging, 1 straight up; they pull the
  // shoulders up and together. `feet`: their middle, or null; they stay when somebody
  // leans and move when somebody walks. `gaze`: 1 when the face itself tells where the
  // head points, which is `tilt`: how far it looks down. Returns the spine's direction
  // with a believable lean.
  next(spine, { long, wide, nod, leg, facing, arms, feet = null, gaze = 0, tilt = 0 }, time) {
    const flat = Math.hypot(spine[0], spine[1]) || 1e-6;
    const depth = Math.atan2(spine[2], flat) * DEG;
    const front = Math.max(facing, 0.3);
    const aside = 1 - front;
    const percent = (n) => Math.log(Math.max(n, 1e-6)) * 100;
    // Raised arms and a turned body leave marks of their own: those are taken off.
    const now = [
      depth + 40 * aside,
      percent(long) - 5 * arms + 2 * aside,
      percent(wide / front) + 16 * arms - 14 * aside,
      leg === null ? null : percent(leg),
      // Looking up or down moves the nose as well: only the rest comes from a lean.
      ((nod * front) / Math.max(wide, 1e-6)) * 100 + 25 * aside + gaze * tilt * DEG * (tilt > 0 ? LOOK_DOWN : LOOK_UP),
    ];
    if (leg === null) now[LEGS] = this.usual?.[LEGS] ?? 0;
    else if (this.usual && !this.knowsLegs) this.usual[LEGS] = this.average[LEGS] = now[LEGS];
    this.knowsLegs ||= leg !== null;
    const usual = this.usual ?? now;
    const seen = now.map((n, i) => n - usual[i]);
    const sizes = leg === null ? SIZES.filter((k) => k !== LEGS) : SIZES;
    this.feet = feet;
    this.place ??= feet;
    const moved = feet ? (Math.hypot(feet[0] - this.place[0], feet[1] - this.place[1]) / Math.exp(usual[TORSO] / 100)) * 100 : Infinity;
    const { angle, walked } = explain(seen, sizes, clamp(moved * STEP, 1.2, WALK), gaze, (1 - smoothstep(0.15, 0.5, arms)) * smoothstep(0.75, 0.95, facing));
    this.#learn(now, seen, sizes, angle, walked, moved, facing > 0.85 && arms < 0.35 && depth < 40 && Math.abs(spine[0]) < 0.26 * flat, time);

    // From the side the picture shows the lean by itself; depth only adds to it.
    const beside = seen[DEPTH] * smoothstep(10, 20, Math.abs(seen[DEPTH]));
    const lean = lerp(beside, angle, smoothstep(0.5, 0.8, facing)) / DEG;
    return [(spine[0] / flat) * Math.cos(lean), (spine[1] / flat) * Math.cos(lean), Math.sin(lean)];
  }

  #learn(now, seen, sizes, angle, walked, moved, stands, time) {
    const dt = clamp((time - (this.time ?? time)) / 1000, 0.001, 0.25);
    this.time = time;
    const part = (seconds) => 1 - Math.exp(-dt / seconds);
    this.average = this.average ? mix(this.average, now, part(0.3)) : now;
    const still = Math.abs(now[DEPTH] - this.average[DEPTH]) < 6 && Math.abs(now[TORSO] - this.average[TORSO]) < 4;
    if (!stands || !still) this.quietSince = time;
    this.quietSince ??= time;
    if (!stands) return;
    this.usual ??= now;

    // Walking about changes the size of everything, not the way somebody stands.
    const near = 1 - smoothstep(3, 9, Math.abs(angle));
    const way = Math.sign(walked);
    const step = Math.max(0, Math.min(way * walked, ...sizes.map((k) => way * seen[k])));
    const walks = smoothstep(1.5, 5, moved);
    for (const k of sizes) this.usual[k] += way * step * part(1.2) * near * walks;

    // No lean makes a torso look so much longer: this person was bent until now and
    // has just straightened up. That is learned at once; any other pose, only if it
    // is held for very long.
    const longer = seen[TORSO] - Math.max(...sizes.filter((k) => k !== TORSO).map((k) => seen[k]));
    const quiet = time - this.quietSince;
    if (this.feet) this.place = mix(this.place, this.feet, this.settled ? Math.max(part(2.5) * walks, part(near > 0.5 && quiet > 350 ? 4 : 60)) : part(0.2));
    if (quiet > 350 && (longer > 10 || (longer > 4 && seen[DEPTH] < -11))) this.straightAt = time;
    const straighter = this.straightAt !== null && time - this.straightAt < 1000;
    if (quiet < (!this.settled || straighter || near > 0.5 ? 350 : 15000)) return;
    this.usual = mix(this.usual, now, part(!this.settled || straighter ? 0.25 : 60));
    if (quiet > 1200) this.settled = true;
  }
}

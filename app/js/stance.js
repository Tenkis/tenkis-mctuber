// Straight legs, measured by a camera, are never quite straight: hips are wider
// than knees, shins seem to point back by 25 degrees and toes point outwards. Block legs show
// that as knock-knees. So the way you stand still is learned and taken as straight.
import { addScaled, clamp, cross, dot, lerp, normalize, qRotate, smoothstep } from './solver.js';

const DOWN = [0, -1, 0];
const angleTo = (a, b) => Math.acos(clamp(dot(a, b), -1, 1));

// Turns `v` the way that takes `from` to `to`, by a part of that angle.
function turn(v, from, to, part) {
  const angle = angleTo(from, to) * part;
  if (angle < 1e-5) return v;
  const axis = normalize(cross(from, to)).map((n) => n * Math.sin(angle / 2));
  return qRotate([...axis, Math.cos(angle / 2)], v);
}

// Small leftovers vanish, clear moves stay whole. A camera sees sideways well,
// but only guesses how far something is, so depth has to be clearer to count.
const settle = ([x, y, z]) => normalize([x * smoothstep(0.03, 0.16, Math.abs(x)), y, z * smoothstep(0.1, 0.42, Math.abs(z))]);

// Leans a direction towards the viewer (or away, with a negative angle).
const tilt = (v, angle) => {
  const ahead = normalize(addScaled([0, 0, 1], v, -v[2]));
  return addScaled(v.map((n) => n * Math.cos(angle)), ahead, Math.sin(angle));
};

const headingOf = (foot) => Math.atan2(foot[0], foot[2]);
const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));

export class Stance {
  constructor() {
    this.reset();
  }

  reset() {
    this.legs = {};
  }

  // The way you stand right now is straight.
  center() {
    for (const leg of Object.values(this.legs)) {
      if (!leg.now || !this.#stands(leg.now)) continue;
      leg.usual = leg.now;
      leg.settled = true;
    }
  }

  // Could this be somebody just standing there?
  #stands({ thigh, shin, heading }) {
    return thigh[1] < 0 && shin[1] < 0 && Math.abs(thigh[0]) < 0.2 && Math.abs(shin[0]) < 0.24
      && Math.abs(thigh[2]) < 0.32 && shin[2] > -0.62 && shin[2] < 0.25 && Math.abs(heading) < 1;
  }

  // Directions in hip space: hip to knee, knee to ankle, heel to toe. `reach` is
  // how long the leg looks: [in torso lengths, in the picture].
  next(side, thighDir, shinDir, foot, [reach, seen], time) {
    const now = { thigh: normalize(thighDir), shin: normalize(shinDir), heading: headingOf(foot), reach };
    const leg = (this.legs[side] ??= { usual: null, stillSince: time, time });
    const dt = clamp((time - leg.time) / 1000, 0.001, 0.25);
    const speed = leg.now ? (angleTo(now.thigh, leg.now.thigh) + angleTo(now.shin, leg.now.shin)) / dt : 0;
    Object.assign(leg, { now, time });

    const stands = this.#stands(now);
    if (!stands || speed > 0.5) leg.stillSince = time;
    if (stands) leg.usual ??= now;
    // The first quiet moment is learned fast. After that the habit only follows
    // small drifts, or a new stance kept for long: a held pose is no habit.
    const quiet = time - leg.stillSince;
    const near = leg.usual && angleTo(now.thigh, leg.usual.thigh) < 0.15 && angleTo(now.shin, leg.usual.shin) < 0.15 && Math.abs(reach / leg.usual.reach - 1) < 0.04;
    if (stands && quiet > (!leg.settled || near ? 400 : 6000)) {
      const t = 1 - Math.exp(-dt / (leg.settled ? 1.5 : 0.25));
      if (quiet > 1200) leg.settled = true;
      const mix = (key) => normalize(leg.usual[key].map((n, i) => lerp(n, now[key][i], t)));
      leg.usual = { thigh: mix('thigh'), shin: mix('shin'), heading: lerp(leg.usual.heading, now.heading, t), reach: lerp(leg.usual.reach, reach, t) };
    }

    // A lifted leg is measured well; only near standing does the habit count.
    const usual = leg.usual ?? { thigh: DOWN, shin: DOWN, heading: 0, reach };
    const straighten = (key) => settle(turn(now[key], usual[key], DOWN, 1 - smoothstep(0.6, 1.3, angleTo(now[key], DOWN))));
    let [upper, lower] = [straighten('thigh'), straighten('shin')];

    // A leg that looks shorter than usual is bent, whatever the depth says. It has
    // to be shorter both ways: raised arms stretch the torso, and stepping back
    // makes everything smaller.
    if (!leg.seen || Math.abs(reach / usual.reach - 1) < 0.04) leg.seen = lerp(leg.seen ?? seen, seen, 1 - Math.exp(-dt / 0.5));
    const short = clamp(1 - Math.max(reach / usual.reach, seen / leg.seen), 0, 0.8);
    const needed = Math.acos(1 - short) * smoothstep(0.02, 0.08, short);
    const extra = Math.max(0, needed - (Math.asin(clamp(Math.abs(upper[2]), 0, 1)) + Math.asin(clamp(Math.abs(lower[2]), 0, 1))) / 2);
    if (extra > 0) [upper, lower] = [tilt(upper, extra), tilt(lower, -extra)];

    const off = wrap(now.heading - usual.heading);
    const heading = off * smoothstep(0.12, 0.5, Math.abs(off));
    const flat = Math.hypot(foot[0], foot[2]);
    return {
      upper,
      lower,
      forward: [Math.sin(heading) * flat, foot[1], Math.cos(heading) * flat],
    };
  }
}

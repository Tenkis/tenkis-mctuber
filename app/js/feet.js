// Real steps. A foot that stands on the floor stays exactly where it is while the
// body moves above it. When it gets left behind, it is lifted and put down at its
// new place, one foot after the other.
import { addScaled, clamp, cross, dot, length, lerp, normalize, qAboutX, qConj, qMul, qRotate, smoothstep } from './solver.js';

const HIP = 12; // height of the hips above the floor
const HALF = 6; // thigh and shin
const REACH = 11.995; // a leg as good as straight
const SIDE = [1, -1]; // left, right

const BEHIND = 2; // a foot this far from where it belongs takes a step
const UNTIDY = 1.4; // and this far once everything is calm
const LOOSE = 0.2; // a leg at rest hardly touches the floor
const LOST = 4; // so far that waiting for the other foot would look odd
const APART = 3.6; // feet don't land on each other
const GUESSED = 0.5; // how much counts where a leg points in depth: a camera only guesses that
const LIFTS = 1.3; // higher than this and the camera saw a real lift

// From the hip joint to the sole.
export function legVector(leg) {
  const q = leg.slice(0, 4);
  const lower = qMul(q, qAboutX(-leg[4]));
  return addScaled(qRotate(q, [0, -HALF, 0]), qRotate(lower, [0, -HALF, 0]), 1);
}

const between = (a, b) => {
  const w = 1 + dot(a, b);
  if (w < 1e-4) return [1, 0, 0, 0];
  const q = [...cross(a, b), w];
  const l = Math.hypot(...q);
  return q.map((n) => n / l);
};

// The same leg with its sole somewhere else. The knee keeps facing the same way.
export function reachTo(leg, target) {
  const bend = -2 * Math.acos(clamp(length(target), 2.5, REACH) / (2 * HALF));
  const q = leg.slice(0, 4);
  const now = qRotate(q, normalize([0, -1 - Math.cos(bend), Math.sin(bend)]));
  return [...qMul(between(now, normalize(target)), q), bend, leg[5]];
}

export class Feet {
  constructor() {
    this.feet = null; // each { at: [x, z], y, step, air, want, speed, off, calmAt, ahead, set }
    this.last = -1; // whose step it was
    this.time = 0;
    this.sunk = 0;
  }

  // x, z: where the body stands; lean: how far the hips move over the feet
  // legs: the two legs as the pose or the camera has them, `pelvis` their hips
  // up: hips lifted by a jump; rise: hips lifted or lowered above standing feet
  // gait: null, or for each foot { swing: 0..1 or null, to: [x, z] from there, lift }
  // carry: how far the floor moved backwards (walking on the spot)
  // Returns the hips' height and both legs.
  next(time, { x, z = 0, lean = 0, pelvis, legs, up = 0, rise = 0, gait = null, carry = 0 }) {
    const dt = clamp((time - this.time) / 1000, 0.001, 0.1);
    const fresh = !this.feet || time - this.time > 700 || time < this.time;
    this.time = time;

    const sockets = SIDE.map((side) => qRotate(pelvis, [2 * side, 0, 0]));
    const soles = legs.map((leg, i) => addScaled(sockets[i], qRotate(pelvis, legVector(leg)), 1));
    // The lower foot stands on the floor.
    const standing = -Math.min(soles[0][1], soles[1][1]) - HIP;
    const wanted = soles.map((sole) => ({ at: [x + sole[0], z + sole[2]], ahead: sole[2], y: Math.max(0, HIP + standing + up + sole[1]) }));
    const across = qRotate(pelvis, [1, 0, 0]);
    const lateral = normalize([across[0], 0, across[2]]);

    if (fresh) {
      this.feet = wanted.map(({ at, ahead, y }) => ({ at: [...at], ahead, set: ahead, y: Math.min(y, LOOSE), step: null, air: 0, want: [...at], speed: [0, 0], off: null, calmAt: time }));
      this.sunk = 0;
    }
    const soft = 1 - Math.exp(-dt / 0.06);
    this.feet.forEach((foot, i) => {
      const { at, ahead } = wanted[i];
      foot.ahead = ahead;
      if (!fresh) foot.speed = foot.speed.map((v, k) => lerp(v, clamp((at[k] - foot.want[k]) / dt, -90, 90), soft));
      foot.want = at;
      if (!foot.step && !foot.air) foot.at[1] -= carry;
    });

    if (gait) gait.forEach((plan, i) => this.#dance(this.feet[i], plan, [x, z], time));
    else {
      this.feet.forEach((foot, i) => this.#follow(foot, wanted[i], up, time));
      this.#decide(time);
    }
    this.feet.forEach((foot, i) => {
      if (foot.step && !gait) this.#stride(foot, this.feet[1 - i], SIDE[i], lateral, time);
      if (foot.step || foot.air) return;
      foot.y = lerp(foot.y, Math.min(wanted[i].y, LOOSE), 1 - Math.exp(-dt / 0.03));
      if (gait) return;
      // What is left is less than a step: too slow to be seen.
      const calm = 1 - Math.exp(-dt / 1.5);
      if (Math.hypot(foot.want[0] - foot.at[0], foot.want[1] - foot.at[1]) < UNTIDY) {
        foot.at = foot.at.map((n, k) => lerp(n, foot.want[k], calm));
        foot.set = lerp(foot.set, foot.ahead, calm);
      }
    });

    return this.#stand({ hips: [x + lean, z], want: standing + up + rise, tip: Math.max(0, rise), pelvis, legs, sockets, dt });
  }

  // A foot that the camera sees in the air goes where it goes; on the floor it rests.
  #follow(foot, wanted, up, time) {
    if (!foot.air) {
      if (wanted.y < LIFTS && up < 0.4) return;
      foot.air = time;
      foot.low = 0;
      foot.step = null;
      foot.off = [foot.at[0] - wanted.at[0], foot.at[1] - wanted.at[1], foot.y - wanted.y];
    }
    const left = 1 - smoothstep(0, 150, time - foot.air);
    foot.at = wanted.at.map((n, k) => n + foot.off[k] * left);
    foot.y = Math.max(0, wanted.y + foot.off[2] * left);
    foot.set = foot.ahead;
    foot.low = wanted.y < LIFTS && up < 0.4 ? foot.low || time : 0;
    if ((wanted.y < 0.7 && up < 0.2) || (foot.low && time - foot.low > 250)) foot.air = 0;
  }

  // Which foot moves next, if any.
  #decide(time) {
    const away = this.feet.map((foot) => {
      const off = foot.want.map((n, k) => n - foot.at[k]);
      // Where the body stands is known well, where a leg points in depth isn't.
      const leg = foot.ahead - foot.set;
      const far = Math.hypot(off[0], off[1] - leg * (1 - GUESSED));
      if (far < UNTIDY || foot.step || foot.air || Math.hypot(...foot.speed) > 1.5) foot.calmAt = time;
      return { off, far };
    });
    const free = (i) => !this.feet[i].step && !this.feet[i].air;
    // Whoever hurries takes longer steps.
    const due = (i) => free(i) && (away[i].far > BEHIND + clamp(Math.hypot(...this.feet[i].speed) * 0.09 - 0.6, 0, 2) || time - this.feet[i].calmAt > 800);
    const other = (i) => this.feet[1 - i];
    const ready = [0, 1].filter((i) => {
      if (!due(i)) return false;
      if (free(1 - i)) return true;
      // Running: the next foot leaves before this one is down.
      return away[i].far > LOST && (!other(i).step || time - other(i).step.start > other(i).step.time * 0.45);
    });
    if (!ready.length) return;
    // The foot on the side one goes to starts, then they take turns.
    const score = (i) => away[i].far + 0.5 * Math.sign(SIDE[i] * away[i].off[0]) - (this.last === i ? 1.5 : 0);
    const i = ready.sort((a, b) => score(b) - score(a))[0];
    const foot = this.feet[i];
    const quick = Math.hypot(...foot.speed);
    foot.step = { start: time, time: 1000 * clamp(0.3 - quick * 0.012, 0.1, 0.3), from: [...foot.at], y: foot.y, to: null };
    this.last = i;
  }

  #stride(foot, other, side, lateral, time) {
    const { step } = foot;
    const part = clamp((time - step.start) / step.time, 0, 1);
    if (part < 0.6 || !step.to) {
      // Aim at where the foot belongs by the time it lands.
      const rest = (step.time * (1 - part)) / 1000 + 0.05;
      step.to = foot.want.map((n, k) => n + clamp(foot.speed[k] * rest, -2.5, 2.5));
      if (!other.air) {
        const gap = (a, b) => side * ((a[0] - b[0]) * lateral[0] + (a[1] - b[1]) * lateral[2]);
        const short = Math.min(APART, gap(foot.want, other.want)) - gap(step.to, other.step?.to ?? other.at);
        if (short > 0) step.to = [step.to[0] + lateral[0] * side * short, step.to[1] + lateral[2] * side * short];
      }
      step.lift = clamp(0.7 + 0.3 * Math.hypot(step.to[0] - step.from[0], step.to[1] - step.from[1]), 0.9, 3);
    }
    this.#swing(foot, part, step);
  }

  // Steps that belong to a ready-made move.
  #dance(foot, { swing, to, lift }, place, time) {
    foot.air = 0;
    foot.calmAt = time;
    if (swing === null) {
      if (foot.step) foot.at = [...(foot.step.to ?? foot.at)];
      foot.step = null;
      return;
    }
    if (!foot.step?.planned) foot.step = { planned: true, since: swing, from: [...foot.at], y: foot.y, start: time, time: 250 };
    const { step } = foot;
    step.to = place.map((n, k) => n + to[k]);
    step.lift = lift;
    this.#swing(foot, clamp((swing - step.since) / Math.max(0.01, 1 - step.since), 0, 1), step);
  }

  // Up first, then over, and down on a place that no longer moves.
  #swing(foot, part, { from, to, y, lift }) {
    const over = smoothstep(0.12, 0.85, part);
    foot.at = from.map((n, k) => lerp(n, to[k], over));
    foot.y = y * (1 - part) + lift * Math.sin(Math.PI * part) ** 0.85;
    if (part >= 1 && !foot.step.planned) {
      foot.at = [...to];
      foot.set = foot.ahead;
      foot.step = null;
      foot.y = 0;
    }
  }

  // Hips as high as wanted, but no higher than the standing legs allow.
  #stand({ hips, want, tip, pelvis, legs, sockets, dt }) {
    const spot = this.feet.map((foot, i) => [foot.at[0] - hips[0] - sockets[i][0], foot.at[1] - hips[1] - sockets[i][2]]);
    const most = (far) => Math.sqrt(Math.max(0, REACH ** 2 - far ** 2));
    let high = want;
    this.feet.forEach((foot, i) => {
      if (foot.step || foot.air) return;
      high = Math.min(high, most(Math.hypot(...spot[i])) + foot.y + tip - HIP - sockets[i][1]);
    });
    this.sunk = lerp(this.sunk, clamp(want - high, 0, 2), 1 - Math.exp(-dt / 0.045));
    const height = want - this.sunk;
    const back = qConj(pelvis);
    return {
      height,
      legs: legs.map((leg, i) => {
        const far = Math.hypot(...spot[i]);
        const near = Math.min(1, (REACH - 0.6) / Math.max(far, 1e-6));
        const [sx, sz] = spot[i].map((n) => n * near);
        // Out of reach: the heel comes up, the foot doesn't slide.
        const drop = Math.min(HIP + height + sockets[i][1] - this.feet[i].y - tip, most(far * near));
        return reachTo(leg, qRotate(back, [sx, -drop, sz]));
      }),
    };
  }
}

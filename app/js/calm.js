// Keeps what the camera measures from trembling. Whoever holds still is shown
// still: changes no larger than the camera's own trembling only seep in slowly,
// and the larger one is, the sooner it is there. Between two camera pictures the
// movement goes on evenly instead of in jumps.
//
// A value is [qx, qy, qz, qw, ...numbers of about the size of an angle].
import { clamp, lerp, qAngle, qConj, qMul, qSlerp } from './solver.js';

const EDGE = 6; // a change this many times the trembling is half through at once
const SEEP = 0.6; // seconds in which the smallest changes arrive
const LOST = 450; // milliseconds without a measurement: start afresh
const apart = (a, b) => qAngle(qMul(qConj(a), b));
const turnOf = (value) => value.slice(0, 4);
const mix = (a, b, t) => [...qSlerp(turnOf(a), turnOf(b), t), ...a.slice(4).map((n, i) => lerp(n, b[4 + i], t))];

export class Calm {
  constructor() {
    this.parts = {};
  }

  // Takes a measurement, returns the calm value.
  put(name, value, time) {
    const old = this.parts[name];
    if (!old || time - old.at > LOST || time < old.at) {
      this.parts[name] = { value, from: value, past: [{ value, time }], noise: value.map(() => 0.004), at: time, every: old?.every ?? 33 };
      return value;
    }
    const dt = clamp((time - old.at) / 1000, 0.001, 0.25);
    const from = this.at(name, time);
    old.every = lerp(old.every, clamp(time - old.at, 8, 110), 0.15);
    const bends = this.#bends(old.past, value, time);
    const seep = 1 - Math.exp(-dt / SEEP);
    const step = (index, off) => {
      const { noise } = old;
      if (bends) noise[index] = clamp(noise[index] * Math.exp((bends[index] > noise[index] ? 0.7 : -1.3) * Math.min(dt, 0.07)), 0.001, 0.03);
      const clear = (off / (EDGE * noise[index])) ** 2;
      return Math.max(seep, clear / (1 + clear));
    };
    const [before, turned] = [turnOf(old.value), turnOf(value)];
    old.value = [
      ...qSlerp(before, turned, step(0, apart(before, turned))),
      ...value.slice(4).map((n, i) => lerp(old.value[4 + i], n, step(1 + i, Math.abs(n - old.value[4 + i])))),
    ];
    Object.assign(old, { from, at: time });
    return old.value;
  }

  // How much the path bends within a fifth of a second. A real move goes on the way
  // it went, so what bends is mostly the camera's trembling. The calmest moments tell.
  #bends(past, value, time) {
    past.push({ value, time });
    while (past.length > 2 && time - past[1].time >= 200) past.shift();
    const middle = past.findLast((p) => time - p.time >= 95);
    const first = past[0];
    if (!middle || middle === first || time - first.time < 190) return null;
    const turn = (a, b) => qMul(qConj(turnOf(a.value)), turnOf(b.value));
    const last = { value };
    return [
      qAngle(qMul(qConj(turn(first, middle)), turn(middle, last))) / 2.45,
      ...value.slice(4).map((n, i) => Math.abs(n - 2 * middle.value[4 + i] + first.value[4 + i]) / 2.45),
    ];
  }

  // Where the part is on its way to the newest measurement.
  at(name, time) {
    const part = this.parts[name];
    return part && mix(part.from, part.value, clamp((time - part.at) / (part.every * 0.95), 0, 1));
  }
}

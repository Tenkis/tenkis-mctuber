// Jumps and crouches told from the shoulders alone, for when no legs are in view.
// Heights are in shoulder widths, going up.
import { clamp, lerp } from './solver.js';

const LEAP = 2.4; // widths per second: nobody gets out of a chair that fast
const FLIGHT = 850; // milliseconds: whoever stays up longer got up or climbed onto something
const MEMORY = 8000; // whoever crouches and gets up again within this is just standing again
const PIXELS = 9; // of the character in one shoulder width

const dtOf = (last, time) => (last ? clamp((time - last.time) / 1000, 0, 0.2) : 0);

export class Hop {
  constructor() {
    this.reset();
  }

  reset() {
    this.level = null; // where the shoulders usually are
    this.stood = null; // where they were before going down
    this.stoodAt = 0;
    this.past = [];
    this.since = null; // when this jump began
  }

  // Returns how many pixels the feet are in the air, and how far the hips sink.
  next(y, time) {
    const last = this.past.at(-1);
    if (last && time - last.time > 400) this.reset();
    this.level ??= y;
    if (this.stood === null || this.level > this.stood - 0.12 || time - this.stoodAt > MEMORY) {
      this.stood = this.stood === null || time - this.stoodAt > MEMORY ? this.level : Math.max(this.level, lerp(this.stood, this.level, 1 - Math.exp(-dtOf(last, time) / 4)));
      this.stoodAt = time;
    }
    const floor = Math.max(this.level, this.stood);
    const dt = dtOf(last, time);
    this.past.push({ y, time });
    while (this.past.length > 2 && time - this.past[1].time >= 60) this.past.shift();
    const [first] = this.past;
    const speed = time - first.time > 30 ? ((y - first.y) * 1000) / (time - first.time) : 0;
    const follow = (seconds) => (this.level = lerp(this.level, y, 1 - Math.exp(-dt / seconds)));

    if (this.since === null && speed > LEAP && y - floor > 0.08) this.since = time;
    if (this.since !== null) {
      const over = time - this.since > FLIGHT;
      if (!over && (y - floor > 0.06 || speed > 0)) return { up: clamp((y - floor - 0.05) * PIXELS, 0, 12), sink: 0 };
      this.since = null;
      if (over) this.level = this.stood = y;
      return { up: 0, sink: 0 };
    }
    // Getting up is taken in quickly. Crouching lasts for a while, sitting down for good.
    const off = y - this.level;
    follow(off > 0 ? 0.35 : off < -0.7 ? 2.5 : 7);
    return { up: 0, sink: clamp((off + 0.06) * PIXELS * 0.7, -4.5, 0) };
  }
}

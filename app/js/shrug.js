// Shoulders that go up. A camera at a desk sees it by how near they come to the ears. How
// long somebody's neck looks is learned while they sit there.
import { clamp, lerp, smoothstep } from './solver.js';

export const SHRUG = {
  most: 2.8, // pixels a shoulder goes up
  edge: [0.1, 0.42], // how much nearer to the ears, in widths between the ears: the first is no shrug yet
  tilt: 1.1, // how much a shoulder higher than the other counts
  longer: 1500, // milliseconds in which a neck that looks longer is believed
  shorter: 25000, // and a shorter one
};

export class Shrug {
  constructor() {
    this.wide = null;
    this.neck = null;
    this.usual = 0;
    this.at = 0;
  }

  // `head`: as of `headIn`. `shoulders`: the middle between them in the picture, in the same
  // lengths. `tilt`: how much higher the character's left one is, as an angle. `ahead`:
  // whether the face looks to the camera. Returns pixels for both: [left, right].
  next({ ears, wide }, shoulders, tilt, ahead, time) {
    const dt = clamp(time - this.at, 0, 100);
    this.at = time;
    const part = (ms) => 1 - Math.exp(-dt / ms);
    // A head that turns looks narrower, not smaller.
    this.wide = this.wide ? lerp(this.wide, wide, part(wide > this.wide ? 200 : ahead ? 2500 : 20000)) : wide;
    const long = Math.hypot(shoulders[0] - ears[0], shoulders[1] - ears[1]) / (2 * this.wide);
    if (this.neck === null) [this.neck, this.usual] = [long, clamp(tilt, -0.15, 0.15)];
    if (ahead) {
      this.neck = lerp(this.neck, long, part(long > this.neck ? SHRUG.longer : SHRUG.shorter));
      this.usual = lerp(this.usual, clamp(tilt, -0.3, 0.3), part(9000));
    }
    const nearer = this.neck - long;
    const more = clamp(tilt - this.usual, -0.4, 0.4) * SHRUG.tilt;
    return [nearer + more, nearer - more].map((n) => smoothstep(...SHRUG.edge, n) * SHRUG.most);
  }
}

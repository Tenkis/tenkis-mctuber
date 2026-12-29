// What hangs loosely lags behind: hair behind the head, a cape behind the body. Every
// view works this out by itself from the movement it shows. Pure, apart from the clock.
import { clamp, qMul, qToYPR } from './solver.js';

const STEP = 1 / 120;
const nearest = (from, to) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from));

// A weight on a spring that follows a turn, given as [yaw, pitch, roll].
class Spring {
  constructor(stiffness, damping) {
    this.stiffness = stiffness;
    this.damping = damping;
    this.at = null;
  }

  next(target, dt) {
    if (!this.at || dt > 0.25) {
      this.at = [...target];
      this.speed = target.map(() => 0);
    }
    this.left = (this.left ?? 0) + dt;
    for (; this.left >= STEP; this.left -= STEP) {
      this.at.forEach((n, i) => {
        this.speed[i] += ((target[i] - n) * this.stiffness - this.speed[i] * this.damping) * STEP;
        this.at[i] += this.speed[i] * STEP;
      });
    }
    return this.at;
  }
}

export class Sway {
  constructor() {
    this.hair = new Spring(170, 11);
    this.cape = new Spring(60, 9);
    this.turn = null;
  }

  // frame: what is shown. Returns how far the hair lags behind the head, as a turn
  // [x, y, z], and how the cape hangs: [away from the back, to the side].
  next(frame, seconds, dt) {
    const torso = qMul(frame.p, frame.b);
    const head = qToYPR(qMul(torso, frame.h));
    const [yaw, pitch, roll] = qToYPR(torso);
    // Turning round and round must not jump at half a turn.
    if (this.turn) {
      head[0] = nearest(this.turn[0], head[0]);
      this.turn = [head[0], nearest(this.turn[1], yaw)];
    } else this.turn = [head[0], yaw];

    const behind = this.hair.next(head, dt).map((n, i) => clamp(n - head[i], -0.6, 0.6));
    const speed = this.last && dt > 0 ? clamp((this.turn[1] - this.last.turn) / dt, -12, 12) : 0;
    const height = frame.o[1];
    const falls = this.last && dt > 0 ? clamp((this.last.height - height) / dt / 60, -0.5, 1) : 0;
    const walks = this.last && dt > 0 ? clamp(((frame.g ?? 0) - this.last.travel) / dt / 13, 0, 1.4) : 0;
    this.last = { turn: this.turn[1], height, travel: frame.g ?? 0 };
    const breeze = 0.03 * Math.sin(seconds * 1.3) + 0.012 * Math.sin(seconds * 3.1);
    // It hangs straight down from the shoulders, whichever way the body leans.
    const away = breeze + Math.min(Math.abs(speed) * 0.12, 0.6) + Math.max(0, falls) * 0.9 + walks * 0.28 + Math.max(0, pitch) * 0.8;
    const [back, side] = this.cape.next([away, clamp(-speed * 0.1, -0.5, 0.5) - roll * 0.7], dt);
    return { hair: [behind[1], behind[0], behind[2]], cape: [back, side] };
  }
}

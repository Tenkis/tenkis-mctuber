// Keeps arms from leaping. In a blurred picture the model may turn an arm round from one
// picture to the next, or the palm. No real arm does that, so here each part takes the
// time it would need: as fast as it moves in the picture, and a little more.
import { clamp, dot, lerp, normalize, qAboutX, qMul, qRotate, smoothstep } from './solver.js';

export const PACE = {
  calm: 5, // radians a second a bone may turn without moving in the picture
  follows: 1.6, // times as fast as it does there
  most: 11, // no arm is faster at a desk
  dance: 24, // nor anywhere else
  doubt: 0.5, // radians a second a bone turns that the model only guesses at
  sees: [0.5, 0.8], // how sure of the wrist the model is where it guesses, and where it doesn't
  alone: [0.68, 0.92], // the same for a wrist in the picture where no hand has been found for a while
  turn: 12, // the same for the palm, with the hand in view
  guess: 5, // and without
};
const LOST = 250; // milliseconds: an arm seen after a longer while starts afresh
const UP = 2500; // milliseconds: that long an arm stays up unseen
const TWIST = 1.9; // radians a forearm turns at most

// The twist of a forearm, which jumps from one end to the other when the palm turns past what
// a forearm can do. Here it stays there, and goes back the way it came. `joint`: how the
// forearm is turned without it. `old`: what this returned a moment ago, or null. `most`: how
// far it turns at most, in radians. Returns { twist, across: where the palm looks }.
export function turnOn(old, joint, wanted, most) {
  const [x, z] = [[1, 0, 0], [0, 0, 1]].map((axis) => qRotate(joint, axis));
  let twist = wanted;
  if (old) {
    const near = (angle) => angle + Math.PI * 2 * Math.round((old.twist - angle) / (Math.PI * 2));
    // Where the palm looked, seen from the arm as it is now.
    const was = clamp(near(Math.atan2(dot(old.across, x), dot(old.across, z))), -TWIST, TWIST);
    twist = was + clamp(clamp(near(wanted), -TWIST, TWIST) - was, -most, most);
  }
  twist = clamp(twist, -TWIST, TWIST);
  return { twist, across: x.map((n, i) => n * Math.sin(twist) + z[i] * Math.cos(twist)) };
}

// From direction `a` towards `b`, by no more than `most` radians.
export function towards(a, b, most) {
  const angle = Math.acos(clamp(dot(a, b), -1, 1));
  if (angle <= most || angle < 1e-4) return b;
  let aside = b.map((n, i) => n - a[i] * dot(a, b));
  // Right behind: an arm turns round in front of the body.
  if (Math.hypot(...aside) < 0.02) aside = [0, 0, 1].map((n, i) => n - a[i] * a[2]);
  if (Math.hypot(...aside) < 0.02) aside = [0, -1, 0];
  aside = normalize(aside);
  return normalize(a.map((n, i) => n * Math.cos(most) + aside[i] * Math.sin(most)));
}

export class Pace {
  constructor(tune = PACE) {
    this.tune = tune;
    this.bones = {};
    this.palms = {};
    this.trust = {};
  }

  // How much of an arm is guessed, 0 to 1. A blur is unclear for a moment only; a hand above
  // the picture for as long as it is there, and then the model moves it about by itself.
  // `seen`: how sure the model is of the wrist. `hand`: the hand model has found the hand.
  doubt(side, seen, hand, time) {
    const old = this.trust[side];
    const found = hand ? time : (old?.found ?? time);
    const sure = hand ? 1 : smoothstep(...(time - found > 500 ? this.tune.alone : this.tune.sees), seen);
    const dt = old ? clamp(time - old.at, 0, 1000) : 0;
    const value = !old || dt > LOST ? Math.max(sure, 0.5) : lerp(old.value, sure, 1 - Math.exp(-dt / (sure > old.value ? 60 : 350)));
    this.trust[side] = { value, at: time, found: dt > LOST && !hand ? time : found };
    return 1 - value;
  }

  // An arm that is out of view, but stays the way it was.
  wait(side, time) {
    for (const part of [this.bones[`upper${side}`], this.bones[`fore${side}`], this.palms[side]]) if (part) part.at = time;
  }

  // `way`: where a bone points. `ends`: [x, y] from one of its ends to the other in the
  // picture, in lengths of the bone, or null where that isn't known.
  // `doubt`: as told by `doubt`.
  bone(name, way, ends, time, most = this.tune.most, doubt = 0) {
    const { tune } = this;
    const to = normalize(way);
    const old = this.bones[name];
    if (!old || time - old.at > LOST || time < old.at) {
      this.bones[name] = { way: to, ends, quick: 0, at: time };
      return to;
    }
    const dt = clamp((time - old.at) / 1000, 0.001, 0.1);
    const moves = ends && old.ends ? Math.hypot(ends[0] - old.ends[0], ends[1] - old.ends[1]) / dt : most;
    // What moved a moment ago may still have to catch up.
    const quick = Math.max(moves, old.quick * Math.exp(-dt / 0.08));
    const shown = towards(old.way, to, lerp(Math.min(most, tune.calm + tune.follows * quick), tune.doubt, smoothstep(0.4, 0.8, doubt)) * dt);
    this.bones[name] = { way: shown, ends, quick, at: time };
    return shown;
  }

  // The same limb of `solveLimb` with its palm turned no faster than palms turn.
  palm(name, limb, sees, time) {
    const [bend, wanted] = limb.slice(4);
    const last = this.palms[name];
    const old = last && time - last.at <= LOST && time >= last.at ? last : null;
    const dt = old ? clamp((time - old.at) / 1000, 0.001, 0.1) : 0;
    const now = turnOn(old, qMul(limb.slice(0, 4), qAboutX(-bend)), wanted, (sees ? this.tune.turn : this.tune.guess) * dt);
    this.palms[name] = { ...now, at: time };
    return [...limb.slice(0, 5), now.twist];
  }
}

// Hands above the picture: the model takes such arms for hanging ones, or has them
// somewhere behind the back, from one picture to the next. No arm comes down that fast,
// so it stays up until it's seen up there again or on its way down.
export class Raised {
  constructor() {
    this.arms = {};
  }

  // Does this arm stay up, whatever the model says? `image`: its shoulder, elbow and wrist
  // in the picture, `world`: the same in metres. `shows`: is it seen well enough to follow
  // it, `hand`: with the hand on it.
  stays(side, [shoulder, elbow, wrist], world, { shows, hand }, now) {
    if (shows && wrist.y < 0.25 && wrist.y < elbow.y && elbow.y < shoulder.y + 0.1) {
      this.arms[side] = { at: now, y: wrist.y, last: wrist.y, seen: now, leapt: false, lower: null, front: null, sunk: null };
      return false;
    }
    const arm = this.arms[side];
    if (!arm) return false;

    // An arm that is really lowered passes through every height, however badly it's seen.
    if (Math.abs(wrist.y - arm.last) > Math.max(0.2, ((now - arm.seen) / 1000) * 7)) arm.leapt = true;
    Object.assign(arm, { last: wrist.y, seen: now });
    if (!arm.leapt && wrist.y > 0.35) {
      if (wrist.y > 0.45) delete this.arms[side];
      return false;
    }

    // Now and then the model has the elbow above the shoulder. With an arm that hangs it never does.
    if (elbow.y < shoulder.y - 0.03) arm.at = now;
    // A lowered arm passes in front of the body, not behind it.
    const [bent, away] = [world[1].z - world[0].z, world[2].z - world[0].z];
    const comes = shows && Math.max(bent, away) < 0.12 && wrist.y - arm.y < 0.3 && wrist.visibility > 0.5;
    if (comes && wrist.y < 0.45) {
      Object.assign(arm, { at: now, y: wrist.y, lower: null, front: null, sunk: null, held: undefined });
      return false;
    }
    arm.front = away < -0.22 && wrist.y < 1 ? (arm.front ?? now) : null;
    arm.lower = shows && wrist.visibility > 0.65 ? (arm.lower ?? now) : null;
    // Dropped at once, faster than any height could be seen: elbow and wrist both stay low.
    const low = elbow.visibility > 0.8 && wrist.visibility > 0.58 && elbow.y > shoulder.y + 0.15 && wrist.y > shoulder.y;
    arm.sunk = low ? (arm.sunk ?? now) : null;
    const seen = (arm.sunk !== null && now - arm.sunk > 160) || comes || (shows && hand) || (arm.front !== null && now - arm.front > 60) || (arm.lower !== null && now - arm.lower > 250);
    if (!seen && now - arm.at < UP) {
      arm.held ??= now;
      return true;
    }
    delete this.arms[side];
    return false;
  }

  // Has the model been wrong about an arm for a while? Then it had better search again.
  lost(now) {
    return Object.values(this.arms).some((arm) => arm.held !== undefined && now - arm.held > 250 && now - arm.seen < 200);
  }
}

// Now and then the pose model takes somebody's front for their back: from one picture
// to the next left and right swap places and near becomes far, often to and fro. Or
// an arm before the chest makes both shoulders fall together. No body moves like
// that, so such pictures are put right, or left out.
import { clamp, dot, lerp, qFromYPR, qMul, qToYPR } from './solver.js';

const [LEFT, RIGHT] = [11, 12]; // shoulders
const TWIN = [0, 4, 5, 6, 1, 2, 3]; // nose and eyes; from the ears on, pairs are neighbours
const twin = (i) => TWIN[i] ?? (i % 2 ? i + 1 : i - 1);
const turnRound = (points) => points.map((_, i) => ({ ...points[twin(i)], z: -points[twin(i)].z }));

export class Facing {
  constructor() {
    this.reset();
  }

  reset() {
    this.broad = null; // how far apart the shoulders usually are, in metres
    this.last = null; // from the right shoulder to the left one: [sideways, depth]
    this.soundAt = this.oddSince = null;
  }

  // Both sets of body points as they should be, or null for a picture to skip.
  // `face`: a large face looks into the camera, so this can't be somebody's back.
  // `glimpse`: a face was found on a small, distant head. That happens with the back of a
  // head too, so it only counts together with a body that looks like a front.
  // `cuts`: a video may show somebody else, or another side, from one picture to the next.
  next(world, image, time, { face = false, glimpse = false, cuts = true } = {}) {
    const [l, r] = [world[LEFT], world[RIGHT]];
    const seen = [l.x - r.x, l.z - r.z];
    const size = Math.hypot(...seen, l.y - r.y);
    const lately = this.soundAt !== null && time - this.soundAt < 400;
    const collapsed = this.broad && size < this.broad * 0.7;
    if (collapsed && lately) return null;
    this.broad = this.broad && !collapsed ? lerp(this.broad, size, 0.03) : size;
    this.soundAt = time;

    const other = [-seen[0], seen[1]];
    if (face && seen[0] < -0.35 * size) {
      this.last = other;
      this.oddSince = null;
      return { world: turnRound(world), image: turnRound(image) };
    }
    this.fronts = glimpse && seen[0] > 0.35 * size ? (this.fronts ?? 0) + 1 : 0;
    if (this.fronts > 3) {
      this.last = seen;
      this.oddSince = null;
      return { world, image };
    }
    const { last } = this;
    this.last = seen;
    if (!last || !lately) {
      this.oddSince = null;
      return { world, image };
    }
    const from = (a) => Math.hypot(a[0] - last[0], a[1] - last[1]);
    // Turning round for real goes past the side view and never jumps. But a video
    // can cut to somebody's back: whatever lasts a second is believed.
    const odd = this.oddSince === null ? from(seen) > this.broad * 0.6 && from(other) < from(seen) * 0.6 : from(other) < from(seen);
    if (!odd || time - (this.oddSince ??= time) > (cuts ? 1000 : 5000)) {
      this.oddSince = null;
      return { world, image };
    }
    this.last = other;
    if (time - this.oddSince < 250) return null; // mostly over by then
    return { world: turnRound(world), image: turnRound(image) };
  }
}

// Elbows and hands sometimes leap away for a single picture and come back. A leap
// is believed once the next picture shows it too.
export class Patience {
  constructor() {
    this.kept = {};
  }

  next(name, v, time) {
    const old = this.kept[name];
    const near = (a) => dot(a, v) > 0.7 * Math.hypot(...a) * Math.hypot(...v); // within 45 degrees
    const fresh = old && time - old.at < 150;
    if (!fresh || near(old.v) || (old.leap && near(old.leap))) {
      this.kept[name] = { v, at: time, leap: null };
      return v;
    }
    old.leap = v; // `at` stays: whatever keeps leaping about is let through as well
    return old.v;
  }
}

// A camera seldom hangs level and looks straight at a face, and the two show differently.
// How the camera hangs is part of the picture: it tips a head that looks at it up or
// down, and one that looks past it sideways. Where somebody looks most of the time, a
// screen below the camera say, is part of the nod, whichever way the head is turned.
const TILTS = 600;
const MOST = 0.6; // radians: nobody usually looks further up or down than this
const HANGS = 0.26; // radians: cameras hang no more tilted than this
const DOUBT = 30; // so many looks to the side are needed before the camera is blamed

export class Ahead {
  // At the computer everybody looks down at the screen and the keys, on the floor nobody does.
  #nods = { floor: [], desk: [] };
  #turns = { looks: 0, aside: 0, square: 0, roll: 0, both: 0 };
  #looks = 0;
  #fixed = false;
  camera = 0; // how far the camera looks down, in radians
  nod = 0; // how far down somebody usually looks

  // `q`: a head as the camera sees it. Returns it as it is in the room, straight ahead
  // being where this person usually looks. `upright`: a bent body tells nothing about that.
  next(q, { desk = false, upright = true } = {}) {
    if (!this.#fixed) this.#hangs(qToYPR(q));
    const [yaw, pitch, roll] = qToYPR(qMul(qFromYPR(0, -this.camera, 0), q));
    if (!this.#fixed) this.#usual(pitch, this.#nods[desk ? 'desk' : 'floor'], upright || desk);
    return qFromYPR(yaw, pitch - this.nod, roll);
  }

  // A head that tilts to one side whenever it turns left and to the other whenever it
  // turns right doesn't tilt: the camera does.
  #hangs([yaw, , roll]) {
    if (Math.abs(yaw) > 1.1 || Math.abs(roll) > 0.6) return;
    const t = this.#turns;
    const aside = Math.sin(yaw);
    for (const [key, value] of Object.entries({ looks: 1, aside, square: aside ** 2, roll, both: aside * roll })) t[key] += value;
    const spread = t.square - t.aside ** 2 / t.looks;
    this.camera = clamp((t.both - (t.aside * t.roll) / t.looks) / (spread + DOUBT), -HANGS, HANGS);
    if (spread > 10 * DOUBT) for (const key of Object.keys(t)) t[key] *= 0.5;
  }

  #usual(pitch, nods, tells) {
    if (tells && this.#looks++ % 5 === 0) {
      nods.push(pitch);
      if (nods.length > TILTS) nods.shift();
    }
    if (!nods.length) return;
    const middle = [...nods].sort((a, b) => a - b)[nods.length >> 1];
    this.nod += (clamp(middle, -MOST, MOST) - this.nod) * (this.#looks < 20 ? 0.3 : 0.05);
  }

  // The user says that this is straight ahead: nothing left to learn.
  center() {
    this.#fixed = true;
  }
}

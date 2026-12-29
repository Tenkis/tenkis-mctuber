// Where somebody stands in the room: how far from the camera, and how far aside. The
// body model knows how large the parts of a body are, in metres; the picture shows how
// large they look. Head, elbows and hips will do, so the feet need not be in view.
import { clamp, lerp, smoothstep } from './solver.js';

const POINTS = [0, 7, 8, 11, 12, 13, 14, 23, 24]; // nose, ears, shoulders, elbows, hips
export const VIEW = 1 / (2 * Math.tan(Math.PI / 8)); // a camera's usual height of view is 45 degrees
export const PER_METRE = 22; // pixels of the character

const ASIDE = 22; // this far the character goes to either side
const BACK = -20;
const FRONT = 14; // any nearer and the head leaves the picture
const CUT = 0.7; // metres from one picture to the next: a video cut to another view
const FIRM = 0.13; // metres: less than this is somebody bowing or turning, not walking
const BENT = 0.45; // metres more for every radian of a bow
const DRAG = 2.5; // seconds in which the middle comes after somebody who stays outside
const SETTLES = 1.2; // seconds on the floor before its middle is known
const LATELY = 8; // seconds
const ALONG = 0.8; // how much of the way the middle comes along, per metre somebody moves

// { aside, far } of the hips, in metres, or null. Left and right as in the picture.
export function spotOf(image, world, aspect) {
  const all = POINTS.map((i) => ({
    u: [(image[i].x - 0.5) * aspect, image[i].y - 0.5],
    p: [world[i].x, world[i].y],
    w: (image[i].visibility ?? 1) ** 2,
  }));
  const weight = all.reduce((sum, { w }) => sum + w, 0);
  if (weight < 2) return null;
  const mean = (key, k) => all.reduce((sum, one) => sum + one.w * one[key][k], 0) / weight;
  const [u, p] = ['u', 'p'].map((key) => [mean(key, 0), mean(key, 1)]);
  let [both, looks] = [0, 0];
  for (const one of all) {
    for (const k of [0, 1]) {
      both += one.w * (one.u[k] - u[k]) * (one.p[k] - p[k]);
      looks += one.w * (one.u[k] - u[k]) ** 2;
    }
  }
  if (looks < 1e-6 || both <= 0) return null;
  const far = (VIEW * both) / looks;
  return { far, aside: (far * u[0]) / VIEW - p[0] };
}

// Whole up to most of the way, then ever less, and never past the edge.
const within = (n, edge) => {
  const free = edge * 0.7;
  return Math.abs(n) <= free ? n : Math.sign(n) * (free + (edge - free) * Math.tanh((Math.abs(n) - free) / (edge - free)));
};

// Turns that into a place on the floor, in pixels: [to the right, towards the viewer].
export class Walk {
  constructor() {
    this.reset();
  }

  reset() {
    this.home = null; // where the middle of the floor is, in the room
    this.mean = null; // where somebody has mostly been lately
    this.last = null;
    this.stood = 0; // seconds somebody has been in full view
    this.held = null; // how far away, once it is clear that somebody walks
    this.walks = false;
    this.share = 0; // 1 on the floor, 0 at the computer
  }

  // Has somebody gone and stood on the floor yet?
  get stands() {
    return this.stood >= SETTLES;
  }

  // The way you stand right now is in the middle.
  center() {
    if (!this.last) return;
    this.home = { ...this.last };
    this.mean = { ...this.last };
    this.held = this.last.far;
    this.stood = SETTLES;
  }

  // `whole`: the hips are in view as well, so this is somebody standing on the floor.
  // `lean`: how far they bend, in radians. `cuts`: a video may jump to another view.
  next({ aside, far }, whole, gain, time, { lean = 0, cuts = false } = {}) {
    const { last } = this;
    const dt = last ? clamp((time - last.time) / 1000, 0, 0.2) : 0;
    this.last = { aside, far, time };
    this.home ??= { aside, far };
    this.mean ??= { aside, far };
    this.held ??= far;
    const { home, mean } = this;
    if (cuts && last && time - last.time < 200 && Math.hypot(aside - last.aside, far - last.far) > CUT) {
      for (const spot of [home, mean]) {
        spot.aside += aside - last.aside;
        spot.far += far - last.far;
      }
      this.held += far - last.far;
    }

    // Whoever switched the camera on is still at the computer: the middle of the floor
    // is where they go and stand.
    if (whole) this.stood += dt;
    if (!this.stands) {
      Object.assign(home, { aside, far });
      Object.assign(mean, home);
      this.held = far;
      return [0, 0];
    }

    // Bowing and turning change the size a little: only a clear change is a step.
    if (Math.abs(far - this.held) > FIRM + BENT * Math.abs(lean)) {
      this.walks = true;
      this.restsAt = time;
    }
    if (this.walks) {
      const before = this.held;
      this.held = lerp(this.held, far, 1 - Math.exp(-dt / 0.05));
      if (Math.abs(this.held - before) > 0.12 * dt) this.restsAt = time;
      if (time - this.restsAt > 700) this.walks = false;
    }

    // Back at the computer the character waits in the middle of the floor.
    this.share = clamp(this.share + (whole ? dt / 0.8 : -dt / 2), 0, 1);
    if (whole) this.#comesAlong(aside, last ? Math.abs(aside - last.aside) : 0, last && this.walks ? Math.abs(far - last.far) : 0, gain, dt);
    const toViewer = (home.far - this.held) * PER_METRE * gain;
    const share = smoothstep(0, 1, this.share);
    return [within((aside - home.aside) * PER_METRE, ASIDE) * share, within(toViewer, toViewer > 0 ? FRONT : -BACK) * share];
  }

  // The middle of the floor goes where somebody mostly dances: a little with every
  // step, which nobody sees, and never while they stand.
  #comesAlong(aside, sideways, along, gain, dt) {
    const edges = { aside: [ASIDE, ASIDE], far: [-BACK / Math.max(0.2, gain), FRONT / Math.max(0.2, gain)] };
    const moved = { aside: sideways, far: along };
    for (const [key, value] of [['aside', aside], ['far', this.held]]) {
      this.mean[key] = lerp(this.mean[key], value, 1 - Math.exp(-dt / LATELY));
      const off = value - this.home[key];
      const edge = edges[key][off > 0 ? 0 : 1] / PER_METRE;
      // Outside the floor nothing moves any more, so its middle can come along sooner.
      const over = Math.sign(off) * Math.max(0, Math.abs(off) - edge);
      this.home[key] += over * (1 - Math.exp(-dt / DRAG)) + (this.mean[key] - this.home[key]) * (1 - Math.exp(-Math.min(moved[key], 0.1) * ALONG));
    }
  }
}

// Is this still the same person? With nobody in view the body model soon takes a
// microphone or a chair for somebody. But nobody is over there from one moment to the
// next, so a body that is suddenly elsewhere has to show a face, or walk.
export class Known {
  constructor() {
    this.spot = null; // where the known person was last seen: { aside, far, at }
    this.other = null; // where somebody else turned up
  }

  // `spot`: { aside, far } in metres. `face`: a face belongs to this body.
  next({ aside, far }, face, time) {
    const { spot } = this;
    const gone = spot ? (time - spot.at) / 1000 : 0;
    const reach = spot && 0.35 + 0.15 * Math.min(far, spot.far) + Math.min(0.5, gone * 0.7);
    if (!spot || face || Math.hypot(aside - spot.aside, far - spot.far) < reach || this.#walks(aside, far, time)) {
      this.spot = { aside, far, at: time };
      this.other = null;
      return true;
    }
    return false;
  }

  // Things stay where they are.
  #walks(aside, far, time) {
    if (!this.other || time - this.other.at > 1000) this.other = { aside, looks: 0 };
    this.other.at = time;
    this.other.looks = Math.abs(aside - this.other.aside) > 0.25 * far ? this.other.looks + 1 : 0;
    return this.other.looks > 8;
  }
}

// How a jump or a crouch shows in the picture depends on how near somebody is, and
// that changes quickly. How wide the shoulders really are doesn't.
export const steadyWidth = (known, looksWide, far, facing) => {
  const metres = (looksWide * far) / VIEW;
  return known ? lerp(known, metres, 0.03 * smoothstep(0.6, 0.95, facing)) : metres;
};
export const widthAt = (metres, far) => (metres * VIEW) / far;

// What the points of a face and of the hands say about mouth and eyes.
import { clamp, cross, dot, lerp, normalize, smoothstep } from './solver.js';

const FINGERS = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [0, 9, 10, 11, 12], [0, 13, 14, 15, 16], [0, 17, 18, 19, 20], [5, 9, 13, 17]];
const BONES = FINGERS.flatMap((line) => line.slice(1).map((to, i) => [line[i], to]));
const [FOREHEAD, CHIN, UPPER_LIP, LOWER_LIP] = [10, 152, 13, 14];
const EYES = [[33, 133], [263, 362]];

const RAISE = 0.055; // brows this much higher than usual are clearly raised

const flat = (point, aspect) => [point.x * aspect, point.y];
const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const middle = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

// How far the lips are apart, 0..1. Speech hardly moves the jaw, but it does part the
// lips. Whoever's lips never quite meet has that learned as closed.
export class Lips {
  constructor() {
    this.rest = 0.004;
    this.at = null;
  }

  next(points, aspect, pixels, time) {
    const [top, chin, upper, lower] = [FOREHEAD, CHIN, UPPER_LIP, LOWER_LIP].map((i) => flat(points[i], aspect));
    const face = Math.max(1e-6, apart(top, chin));
    const gap = apart(upper, lower) / face;
    const dt = this.at === null ? 0 : clamp((time - this.at) / 1000, 0, 0.2);
    this.at = time;
    this.rest = Math.min(0.015, lerp(this.rest, gap, 1 - Math.exp(-dt / (gap < this.rest ? 0.3 : 25))));
    // In a small face half a pixel is a lot.
    const blur = Math.max(0, 0.6 / (face * pixels) - 0.003);
    return clamp(1.4 * Math.sqrt(Math.max(0, gap - this.rest - blur)), 0, 1);
  }
}

// Is a hand before the eyes or the mouth? Distances in face heights.
export function coveredBy(hands, points, aspect) {
  const place = (i) => flat(points[i], aspect);
  const face = Math.max(1e-6, apart(place(FOREHEAD), place(CHIN)));
  const targets = { eyes: EYES.map(([a, b]) => middle(place(a), place(b))), mouth: [middle(place(UPPER_LIP), place(LOWER_LIP))] };
  const nearest = { eyes: Infinity, mouth: Infinity };
  for (const hand of hands) {
    for (const [a, b] of hand.length === 2 ? [[0, 1]] : BONES) {
      const [from, to] = [flat(hand[a], aspect), flat(hand[b], aspect)];
      const line = [to[0] - from[0], to[1] - from[1], 0];
      for (const [name, spots] of Object.entries(targets)) {
        for (const spot of spots) {
          const part = clamp(dot([spot[0] - from[0], spot[1] - from[1], 0], line) / Math.max(1e-9, dot(line, line)), 0, 1);
          nearest[name] = Math.min(nearest[name], apart(spot, [from[0] + line[0] * part, from[1] + line[1] * part]) / face);
        }
      }
    }
  }
  return { eyes: nearest.eyes < 0.15, mouth: nearest.mouth < 0.07, close: nearest.eyes < 0.55 };
}

const CORNERS = { left: [263, 362], right: [33, 133] }; // of the eyes, the outer one first
const BROWS = { left: [334, 296, 336, 293], right: [105, 66, 107, 63] };
const [NOSE, LIPS_RIGHT, LIPS_LEFT] = [1, 61, 291];
const DEEP = 0.8; // the model guesses faces a little too deep
const HALF_VIEW = Math.tan((63 * Math.PI) / 360); // the camera the face model imagines

// Brows and mouth as they would look on a face turned straight to the camera, in widths
// of the eyes: how high the brows are, how high the corners of the mouth are above the
// middle of the lips, and how wide the mouth is. Whoever nods or moves about must not
// seem to frown. `m`: the matrix that comes with the points.
export function faceShape(points, m, aspect) {
  const nose = points[NOSE];
  // Off the middle of the picture a face is seen from the side, about half as much as
  // the matrix leaves out.
  const z = normalize([-(nose.x - 0.5) * aspect, nose.y - 0.5, 1 / HALF_VIEW]);
  const x = normalize(cross([0, 1, 0], z));
  const y = cross(z, x);
  const straight = (i) => {
    const [a, b, c] = [(points[i].x - nose.x) * aspect, nose.y - points[i].y, (nose.z - points[i].z) * aspect * DEEP];
    const seen = [0, 1, 2].map((k) => x[k] * a + y[k] * b + z[k] * c);
    return [0, 1].map((k) => dot(m.slice(k * 4, k * 4 + 3), seen));
  };
  const mean = (list) => list.map(straight).reduce((sum, p) => [sum[0] + p[0] / list.length, sum[1] + p[1] / list.length], [0, 0]);
  const size = Math.max(1e-6, apart(straight(CORNERS.left[0]), straight(CORNERS.right[0])));
  const [left, right] = ['left', 'right'].map((side) => (mean(BROWS[side])[1] - mean(CORNERS[side])[1]) / size);
  const [a, b, lips] = [straight(LIPS_LEFT), straight(LIPS_RIGHT), mean([UPPER_LIP, LOWER_LIP])];
  return { left, right, corners: ((a[1] + b[1]) / 2 - lips[1]) / size, wide: apart(a, b) / size, size: size / Math.hypot(m[0], m[1], m[2]) };
}

// Where the eyes look, and what brows and mouth do: [to the avatar's left, up, brows up,
// smile, left brow higher than the right, mouth wide, corners of the mouth up], each
// about -1..1 around what is usual for this face. `score`: the face model's
// blendshapes, `shape`: from faceShape, `pixels`: the height of the picture.
export function expression(score, mirror, shape = null, pixels = 720) {
  const of = (name) => ((score[`${name}Left`] ?? 0) + (score[`${name}Right`] ?? 0)) / 2;
  const aside = ((score.eyeLookOutLeft ?? 0) + (score.eyeLookInRight ?? 0) - (score.eyeLookInLeft ?? 0) - (score.eyeLookOutRight ?? 0)) / 2;
  const higher = ((score.browOuterUpLeft ?? 0) - (score.browOuterUpRight ?? 0) - (score.browDownLeft ?? 0) + (score.browDownRight ?? 0)) / 2;
  // The blendshapes hardly notice some brows, so the points count for more. In a small
  // face half a pixel is a lot.
  const sure = shape ? smoothstep(25, 60, shape.size * pixels) : 0;
  const measured = (n) => (shape ? n(shape) * sure : 0);
  const raised = ((score.browInnerUp ?? 0) + of('browOuterUp')) / 2 - of('browDown');
  const uneven = higher * lerp(2, 0.8, sure) + measured(({ left, right }) => (left - right) / 2 / RAISE);
  return [
    mirror ? -aside : aside,
    of('eyeLookUp') - of('eyeLookDown'),
    raised * lerp(2, 0.8, sure) + measured(({ left, right }) => (left + right) / 2 / RAISE),
    of('mouthSmile') - of('mouthFrown'),
    mirror ? -uneven : uneven,
    measured(({ wide }) => wide / 0.16),
    measured(({ corners }) => corners / 0.05),
  ];
}

const QUICK = 170; // milliseconds a lid needs at most to go down in a blink

// One eyelid. It closes at a mark and opens as soon as the lid is clearly on its way
// up again, instead of waiting until the eye is wide open. A camera often misses the
// moment a blink is deepest, so a lid that drops all at once counts before the mark.
export class Lid {
  constructor() {
    this.shut = false;
    this.open = 0.2; // the score of an open eye
    this.peak = 0;
    this.low = 0; // lowest score since the lid went up
    this.since = null;
    this.past = []; // the last scores: [time, score]
    this.quickAt = null; // since when it is shut for having dropped, not for its score
  }

  // `wait`: milliseconds the score has to stay above the mark. `way`: the part of the
  // way back that counts as open.
  next(score, mark, time, dt, wait = 0, way = 0.35) {
    // Down and up again within a moment is a blink, even where a hand calls for patience.
    const blinked = wait && this.since !== null && score <= mark && time - this.since < QUICK;
    this.since = score > mark ? this.since ?? time : null;
    this.past = this.past.filter(([at]) => time - at <= QUICK && at < time);
    const drops = !wait && score > mark * 0.75 && score - Math.min(score, ...this.past.map(([, old]) => old)) > mark * 0.84;
    this.past.push([time, score]);
    if (this.shut) {
      this.peak = Math.max(score, lerp(this.peak, score, 1 - Math.exp(-dt / 1.5)));
      if (score > mark) this.quickAt = null;
      // Eyes that drop and stay half open look down at something.
      const looks = this.quickAt !== null && time - this.quickAt > QUICK;
      if (looks || score < this.peak - way * Math.max(0.1, this.peak - this.open) || score < mark * 0.6) {
        this.shut = false;
        this.low = score;
      }
    } else {
      if (score < mark * 0.8) this.open = lerp(this.open, Math.min(score, 0.4), 1 - Math.exp(-dt / 2));
      this.low = score < mark * 0.75 ? 0 : Math.min(this.low, score);
      const deep = this.since !== null && time - this.since >= wait;
      if (((deep || drops) && score > this.low + 0.08) || blinked) {
        this.shut = true;
        this.peak = score;
        this.quickAt = deep ? null : time;
      }
    }
    return this.shut;
  }

  lift(score) {
    this.shut = false;
    this.since = null;
    this.past = [];
    this.low = score;
  }
}

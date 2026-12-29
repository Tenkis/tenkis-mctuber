// Hands at the head: over the eyes, at the mouth, on the hair. The character's head is far
// larger than a person's, so a hand that is just moved the same way ends up at its neck.
// What counts is where on the head the hand is, and there the character's goes as well.
import { VIEW } from './place.js';
import { clamp, lerp, smoothstep } from './solver.js';

const EAR = 0.075; // metres from the middle of a head to an ear
// How high something is: 0 at the mouth, 1 at the eyes, and there on the character, in pixels above its neck.
const HEIGHTS = [
  [-1.6, -2.5],
  [-0.65, 0],
  [0, 1.6],
  [1, 3.6],
  [2.7, 8],
  [3.2, 10],
];
const LEAP = 0.12; // picture heights: no hand gets this far between two pictures
const RESTS = 2500; // milliseconds: that long a hand stays unseen
const PALM = 0.075; // metres from the wrist, as the body model has it, to the middle of the hand
const SIDE = 2.2; // pixels in front of the ears: where a hand beside the head or on top of it is
const OUT = 6.1; // from the middle of the head to that of a hand that touches it

function heightOf(u) {
  const to = HEIGHTS.findIndex(([at]) => u < at);
  if (to < 1) return HEIGHTS.at(to)[1];
  const [[a, low], [b, high]] = [HEIGHTS[to - 1], HEIGHTS[to]];
  return lerp(low, high, (u - a) / (b - a));
}

// The head in the picture, from the body's points: { middle, wide, tall, aside } with
// lengths in picture heights. `far`: metres to the shoulders.
export function headIn(image, far, aspect) {
  const at = (i) => [image[i].x * aspect, image[i].y];
  const middle = (a, b) => a.map((n, i) => (n + b[i]) / 2);
  const [ears, eyes, mouth] = [[7, 8], [2, 5], [9, 10]].map(([a, b]) => middle(at(a), at(b)));
  const line = at(7).map((n, i) => n - at(8)[i]);
  const wide = Math.max(Math.hypot(...line) / 2, far ? (EAR * VIEW) / far : 0, 1e-3);
  const roll = Math.abs(line[0]) > wide * 0.5 ? clamp(Math.atan(line[1] / line[0]), -0.7, 0.7) : 0;
  const down = [-Math.sin(roll), Math.cos(roll)];
  const off = mouth.map((n, i) => n - eyes[i]);
  // Seen from below or above, eyes and mouth look nearer to each other than they are.
  const tall = Math.max(off[0] * down[0] + off[1] * down[1], wide * 0.75);
  return { ears, mouth, wide, tall, down };
}

// Where on the character's head a hand is that is seen `at` a place of the picture:
// { at: [x, y, z] in pixels from the neck, away: how far off the head, in half its widths }.
export function onHead(at, head, aspect, mirror) {
  const { ears, mouth, wide, tall, down } = head;
  const point = [at.x * aspect, at.y];
  const along = (from, way) => (point[0] - from[0]) * way[0] + (point[1] - from[1]) * way[1];
  const x = (along(ears, [down[1], -down[0]]) / wide) * (mirror ? -1 : 1);
  const u = -along(mouth, down) / tall;
  const jaw = 1 - 0.5 * clamp(-u / 0.65, 0, 1);
  const away = Math.hypot(Math.max(0, Math.abs(x) - jaw), Math.max(0, u - 2.7, -0.65 - u) * (tall / wide));
  const aside = clamp(x * 4.4, -OUT, OUT);
  const y = heightOf(u);
  // In front of the face, but at the side or on top of the head it is no farther out than that.
  const rim = Math.min(1, Math.max(Math.abs(aside) / OUT, Math.max(0, y - 4) / OUT));
  const front = Math.sqrt(1 - rim ** 4);
  // Beside the cheek there is no head in the way of an arm that is stretched to the camera.
  const beside = (1 - front) * (1 - smoothstep(3, 6, y));
  return { at: [aside, y, SIDE + (OUT - SIDE) * front], away, beside };
}

// The middle of a hand the hand model doesn't find, as when it lies flat on a face: the body
// model then has all of it at the wrist. It goes on from there the way the forearm comes.
export function palmFrom(elbow, wrist, knuckles, far, aspect) {
  const way = (a, b) => [(b.x - a.x) * aspect, b.y - a.y];
  const [arm, hand] = [way(elbow, wrist), way(wrist, knuckles)];
  const [long, short] = [Math.hypot(...arm), Math.hypot(...hand)];
  const palm = (PALM * VIEW) / far;
  const along = [0, 1].map((i) => (arm[i] / Math.max(long, 1e-3)) * palm + hand[i] * 1.5);
  const k = Math.max(palm, short * 1.1) / Math.max(1e-3, Math.hypot(...along));
  return { x: wrist.x + (along[0] * k) / aspect, y: wrist.y + along[1] * k };
}

// How much a hand is at the head. `far`: metres to the shoulders, `hand`: to the hand by
// its size, or null, and how `sure` that is. `reach`: metres the wrist is nearer than the
// shoulder. `seen`: how well the body model sees the wrist: behind the head hardly.
// `raised`: how far the elbow is up, -1 to 1. `rests`: it has been there for a moment, and
// is only believed to leave when that is clear.
export function touches({ away, beside }, { far, hand = null, sure = 0, reach, seen = 1, raised = 0, rests = false }) {
  const more = rests ? 1 : 0;
  const near = 1 - smoothstep(0.25 + 0.35 * more, 0.8 + 0.5 * more, away);
  const bySize = hand ? smoothstep(0.5, 0.7, hand / far) * (1 - smoothstep(1.25, 1.5, hand / far)) : 1;
  const byArm = 1 - smoothstep(lerp(0.47, 0.32, beside), lerp(0.515, 0.4, beside), reach - 0.1 * more);
  const [low, high] = (raised > 0.2 ? [0.6, 0.75] : [0.48, 0.62]).map((n) => n - 0.1 * more);
  return near * lerp(byArm * smoothstep(low, high, seen), bySize * lerp(1, byArm, beside), hand ? sure : 0);
}

const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// A hand that lies on the face is lost by the body model every now and then: it takes the
// arm for one that hangs, or the other hand for it. No hand is somewhere else from one
// picture to the next, so it stays where it was.
export class Rests {
  constructor() {
    this.hands = {};
  }

  // `wrist`: where it is in the picture. `touch`: { at: where on the head, weight }, as it was
  // just seen. `sees`: by the hand model. Returns the same without what is only trembling: a
  // hand at rest goes somewhere else when that has been seen for longer than a moment.
  put(side, wrist, touch, sees, time) {
    const old = this.hands[side];
    const fresh = old && time - old.at < 300;
    const there = touch.weight > 0.6;
    if (!fresh || time - old.since < 200) {
      this.hands[side] = there ? { since: fresh ? old.since : time, wrist, at: time, spot: touch.at, off: null, out: null } : null;
      return touch;
    }
    const far = Math.hypot(...touch.at.map((n, i) => n - old.spot[i]));
    const moves = !there || far > 0.8;
    const off = moves ? (old.off ?? time) : null;
    // It went away step by step: that is no mistake.
    const sure = wrist.visibility > 0.8;
    const went = sure && !old.leapt && apart(wrist, old.wrist) > LEAP;
    const waits = moves && !sees && !went && time - off < (sure ? 300 : 1500);
    if (!there && !waits) {
      this.hands[side] = null;
      return touch;
    }
    const part = waits ? 0 : moves ? 0.3 : 0.08;
    const spot = old.spot.map((n, i) => lerp(n, touch.at[i], part));
    this.hands[side] = { ...old, wrist: waits ? old.wrist : wrist, at: time, spot, off, out: null };
    return { at: spot, weight: waits ? 1 : touch.weight };
  }

  has(side, time) {
    const rest = this.hands[side];
    return Boolean(rest) && rest.at - rest.since > 150 && time - rest.at < 300;
  }

  // Does the hand stay where it was, whatever the model says?
  stays(side, wrist, seesHand, time) {
    const rest = this.hands[side];
    if (!rest || rest.at - rest.since < 200 || seesHand) return false;
    if (apart(wrist, rest.last ?? rest.wrist) > LEAP) rest.leapt = true;
    rest.last = wrist;
    if (apart(wrist, rest.wrist) < LEAP && wrist.visibility > 0.5) {
      rest.leapt = false;
      return false;
    }
    if (!rest.leapt && wrist.visibility > 0.8) return false;
    // Below the picture for a while: then it did go down.
    rest.out = wrist.y > 1 ? (rest.out ?? time) : null;
    if (time - rest.at < RESTS && !(rest.out !== null && time - rest.out > 300)) return true;
    this.hands[side] = null;
    return false;
  }
}

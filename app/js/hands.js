// Which hand belongs to which arm. The body model often loses a wrist near the edge of
// the picture, or thinks it is below, while the hand model still sees the whole hand.
// Then the hand tells where the wrist is.
import { VIEW } from './place.js';
import { BONES, handFar } from './reach.js';
import { smoothstep } from './solver.js';

const LONG = BONES[1] / 0.95; // metres from elbow to wrist
const ENOUGH = 14; // times

// Is most of this hand where the face is?
function covers(points, face) {
  if (!face) return false;
  const [xs, ys] = ['x', 'y'].map((k) => face.map((p) => p[k]));
  const [left, right, top, low] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return points.filter(({ x, y }) => x > left && x < right && y > top && y < low + (low - top) * 0.15).length > points.length * 0.6;
}

// `hands`: { landmarks, worldLandmarks }. `image`: the body's points in the picture.
// `sides`: numbers of the points of the character's arms. `last`: what this returned a
// moment ago. Returns for either arm null or { index, far, sure, lost, times }: the hand, how
// far away it is in metres, how sure that is, whether the body model has lost the wrist, and
// how many times in a row it was found this way. `face`: points of the face, if it is seen now.
export function pairHands(hands, image, sides, aspect, share = 1, last = null, face = null) {
  const found = { L: null, R: null };
  if (!hands) return found;
  const all = hands.landmarks.map((points, index) => ({ index, at: points[0], onFace: covers(points, face), ...handFar(points, hands.worldLandmarks[index], aspect) }));
  const taken = new Set();
  const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const pairs = ['L', 'R'].flatMap((side) => all.map((hand) => {
    const from = apart(hand.at, image[sides[side].wrist]);
    // A hand that is still where it was is still the same one, even when the body model
    // has just taken the other hand for it.
    const same = last?.[side] && apart(hand.at, last[side].at) < 0.05 * share;
    return { side, hand, from, same, cost: same ? Math.min(from, 0.03 * share) : from };
  }));
  pairs.sort((a, b) => a.cost - b.cost);
  for (const { side, hand, from, same } of pairs) {
    if (found[side] || taken.has(hand.index) || (!same && from >= 0.14 * share)) continue;
    const lost = from >= 0.14 * share;
    if (lost && !hand.far) continue;
    found[side] = lost ? { ...hand, lost, from: hands, times: last[side].lost ? last[side].times + (last[side].from === hands ? 0 : 1) : ENOUGH } : { ...hand, lost };
    taken.add(hand.index);
  }

  const free = [];
  for (const hand of all) {
    if (taken.has(hand.index) || !hand.far) continue;
    for (const side of ['L', 'R']) {
      if (found[side]) continue;
      const { shoulder, elbow, wrist } = sides[side];
      const [top, bend, end] = [shoulder, elbow, wrist].map((i) => image[i]);
      const outside = end.x < 0 || end.x > 1 || end.y < 0 || end.y > 1;
      // A wrist the body model sees well is where it says, unless the hand was this arm's already.
      if (!outside && end.visibility > 0.8 && !last?.[side]?.lost) continue;
      const long = (Math.hypot((hand.at.x - bend.x) * aspect, hand.at.y - bend.y) * hand.far) / VIEW;
      const other = image[sides[side === 'L' ? 'R' : 'L'].shoulder];
      const across = Math.abs(hand.at.x - top.x) > Math.abs(hand.at.x - other.x);
      if (bend.visibility > 0.3 && bend.y < 1.1 && long < LONG * 1.35) free.push({ side, hand, cost: long / LONG + (across ? 0.6 : 0) });
    }
  }
  free.sort((a, b) => a.cost - b.cost);
  for (const { side, hand, cost } of free) {
    if (found[side] || taken.has(hand.index) || cost > 1.6) continue;
    const before = last?.[side]?.lost ? last[side] : { times: 0 };
    found[side] = { ...hand, lost: true, from: hands, times: before.times + (before.from === hands ? 0 : 1) };
    taken.add(hand.index);
  }
  return found;
}

// The hand model sees a hand in a cushion now and then, but not twice. In a face it does for
// a moment.
export const isThere = (hand) => (hand && (!hand.lost || hand.times >= (hand.onFace ? ENOUGH : 2)) ? hand : null);

// One hand is up, and the model gives it to both arms, or lifts the other forearm halfway to
// it: the arm that it's less sure of only borrows it. `mine`, `other`: which points of the
// body are the two arms.
export function borrows(image, mine, other, aspect) {
  const [wrist, elbow, shoulder, taken, across] = [mine.wrist, mine.elbow, mine.shoulder, other.wrist, other.shoulder].map((i) => image[i]);
  const apart = (a, b) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
  const wide = Math.max(0.02, apart(shoulder, across));
  const less = taken.visibility - wrist.visibility;
  const same = wrist.visibility < 0.65 && less > 0.15 && wrist.y < shoulder.y + wide * 0.15 && apart(wrist, taken) < wide * 0.9;
  const halfway = wrist.visibility < 0.55 && less > 0.22 && taken.y < across.y && elbow.y > shoulder.y + wide * 0.15 && wrist.y < elbow.y + wide * 0.1;
  return same || halfway;
}

// At a desk the model likes to take a microphone or a lamp beside somebody for the forearm
// that is out of view: far out, low, and with no hand at its end. `mine`, `other`: as above.
export function isThing(image, mine, other, aspect) {
  const [wrist, elbow, shoulder, across] = [mine.wrist, mine.elbow, mine.shoulder, other.shoulder].map((i) => image[i]);
  const wide = (shoulder.x - across.x) * aspect;
  const out = ((wrist.x - shoulder.x) * aspect) / (Math.sign(wide) * Math.max(0.02, Math.abs(wide)));
  return out > 0.6 && wrist.y > 0.78 && elbow.y > 0.93 && wrist.visibility < 0.85;
}

// The body's points with the wrist put where the hand is: [image, world].
export function wristAtHand(image, world, { elbow, wrist }, hand, aspect) {
  const [from, to] = [image[elbow], hand.at];
  let depth = 0;
  let flat = [0, 0];
  for (let i = 0; i < 6; i++) {
    const metres = (hand.far + depth / 2) / VIEW;
    flat = [(to.x - from.x) * aspect * metres, (to.y - from.y) * metres];
    depth = Math.sqrt(Math.max(0, LONG ** 2 - flat[0] ** 2 - flat[1] ** 2));
  }
  const long = Math.max(LONG, Math.hypot(...flat));
  const [seen, body] = [[...image], [...world]];
  seen[wrist] = { ...image[wrist], x: to.x, y: to.y, visibility: Math.max(0.9, image[wrist].visibility) };
  const at = world[elbow];
  body[wrist] = { ...world[wrist], x: at.x + (flat[0] / long) * LONG, y: at.y + (flat[1] / long) * LONG, z: at.z - (depth / long) * LONG };
  return [seen, body];
}

// How much of a forearm's lean the hand's size may correct: the elbow has to be in the picture, or nearly.
export const elbowShows = ({ x, y }) => 1 - smoothstep(0.5, 0.56, Math.max(Math.abs(x - 0.5), Math.abs(y - 0.5)));

// Which arms follow the camera.
export class Sight {
  constructor() {
    this.arms = {};
    this.believed = {}; // how sure the body model was of each wrist a moment ago
  }

  // `elbow`, `wrist`: where the body model has them in the picture. `inside`: the wrist
  // counts as in view. `hand`: a hand was found there. `enough`: how sure is sure enough.
  next(side, elbow, wrist, { inside, hand, enough }, time) {
    const seen = this.arms[side];
    // One picture with an arm in it isn't yet an arm that is followed. One that is may fade
    // a little: what is only just visible comes and goes.
    const lately = seen && time - seen.last < (seen.sure ? 250 : 80);
    const follows = lately && seen.sure;
    // With a hand held up in front of the camera the wrist is often at the lower edge or
    // just below, and the arm must not drop every time. Nor when a hand is a blur, as long
    // as the elbow shows well.
    const bends = elbow.y < 1.04;
    const edge = bends && wrist.x > 0 && wrist.x < 1 && wrist.y > 0.85 && wrist.y < 1.16;
    const stays = follows && time - seen.since > 400 && (edge || (inside && bends && elbow.visibility > 0.55)) && wrist.visibility > 0.22;
    const sees = hand || this.#belief(side, wrist.visibility, bends, time) >= enough * (follows ? 0.6 : 1);
    if (!stays && !(inside && sees)) return false;
    const arm = (this.arms[side] = lately ? seen : { since: time, sure: false });
    arm.last = time;
    arm.sure ||= time - arm.since >= 50;
    return arm.sure;
  }

  // The model is slow to believe what it sees: a hand that comes up is there long before
  // it says so. Where its belief is heading is clear earlier.
  #belief(side, now, bends, time) {
    const was = this.believed[side];
    const gains = was && time - was.at < 250 ? ((now - was.value) / Math.max(1, time - was.at)) * 1000 : 0; // per second
    if (!was || time - was.at > 60) this.believed[side] = { value: now, at: time };
    return bends && now > 0.33 && gains > 0.8 ? now + 0.25 : now;
  }
}

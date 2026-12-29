// How far an arm reaches towards the camera or away from it. The body model hardly
// knows: an arm straight at the lens is drawn as one that hangs or spreads. But a
// camera shows more than that. A bone that points at it looks short, and what comes
// near looks large. From how far away the shoulder is and how long arms are follows
// where elbow and wrist can be: on the ray through that point of the picture, one
// bone's length from the joint before. A ray meets that sphere twice, in front and
// behind, so there are up to four ways to hold an arm that all look alike. Which one it
// is, is told by what the body model believes, how large the hand looks, what a
// shoulder and an elbow can do, and how the arm was held a moment ago.
import { VIEW } from './place.js';
import { addScaled, clamp, dot, length, lerp, normalize, smoothstep, sub } from './solver.js';

export const BONES = [0.27, 0.245].map((n) => n * 0.95); // metres, of a body as the model imagines it: upper arm, forearm
const CLOSEST = 0.08; // metres: nothing is nearer to the lens
export const TUNE = {
  // How far each half of an arm points at the camera, from signs weighed on films of a 3D
  // figure with a known answer: where the model puts the upper arm, how much longer the
  // forearm looks than it is (per metre), and how much nearer than the shoulder the hand
  // looks (per factor e).
  upper: [0.13, 1.12, 1.27, 0],
  fore: [0.39, 1.06, 2.13, 0],
  // The same with a hand in view, which tells most of all.
  upperByHand: [0.02, 0.57, 1.35, 0.79],
  foreByHand: [0.24, 0.45, 1.38, 0.75],
  marks: 4,
  timid: 1.2, // such an estimate stays too near the middle
  model: 1.5, // how much the model's direction counts
  limit: 14, // past what a joint can do
  stretch: 6, // a bone that looks longer than it could
  behind: [1.4, 1.8], // times as far as the shoulder: no hand is
  hand: 6, // a wrist farther or nearer than the hand looks
  jump: 5, // an arm that leaps from one way to another
  memory: 0.35, // seconds
  sure: 2, // lead over the next best way that makes one certain
  fits: [2, 5], // cost of a way that is believed, and of one that isn't
  near: [0.3, 0.7], // how alike the forearm has to be to what the model sees: cosine
  plane: [0.1, 0.3], // depth of a forearm the model sees in the picture's plane, and of one it doesn't
  across: [0.72, 0.86], // a forearm the model sees lie this far across the chest does lie there
  flat: [0.3, 0.62], // depth of a bone: less than the first is left to the model
  bySize: 0.8, // how much the size of a hand corrects a forearm that leans to the camera
};

// Where a ray from the camera meets a sphere: [nearer, farther], and how much is missing.
function meet(ray, from, size) {
  const a = dot(ray, ray);
  const middle = dot(ray, from) / a;
  const rest = middle ** 2 - (dot(from, from) - size ** 2) / a;
  if (rest > 0) return { ways: [middle - Math.sqrt(rest), middle + Math.sqrt(rest)].map((n) => ray.map((r) => r * n)), short: 0 };
  const point = ray.map((r) => r * middle);
  return { ways: [point], short: length(sub(point, from)) / size - 1 };
}

// How far a bone goes past what a body can do. `side`: 1 for the character's left arm.
function strain(upper, fore, side) {
  const inward = -side * upper[0];
  const back = lerp(lerp(-0.72, -0.32, smoothstep(-0.8, -0.2, upper[1])), 0.1, smoothstep(0.05, 0.4, inward));
  const past = Math.max(0, back - upper[2]);
  // An elbow folds forward, unless the arm is held up.
  const fold = addScaled(fore, upper, -dot(fore, upper));
  const wrong = Math.max(0, -fold[2] - 0.12) * (1 - smoothstep(0.2, 0.75, upper[1]));
  return past + wrong;
}

// The direction from the camera through a point of the picture. `flip`: seen as in a mirror.
export const rayOf = ({ x, y }, aspect, flip) => [((flip ? 0.5 - x : x - 0.5) * aspect) / VIEW, (0.5 - y) / VIEW, -1];

// How far away a hand is, in metres, by how large it looks, and how sure that is: a hand
// of a few pixels tells nothing.
export function handFar(points, world, aspect) {
  const middle = (all, k) => all.reduce((sum, p) => sum + p[k], 0) / all.length;
  const [seen, real] = [points, world].map((all) => ['x', 'y'].map((k) => middle(all, k)));
  let [both, looks] = [0, 0];
  points.forEach((point, i) => {
    ['x', 'y'].forEach((k, j) => {
      const wide = k === 'x' ? aspect : 1;
      const u = (point[k] - seen[j]) * wide;
      both += u * (world[i][k] - real[j]);
      looks += u * u;
    });
  });
  if (looks < 1e-9 || both <= 0) return { far: null, sure: 0 };
  return { far: (VIEW * both) / looks, sure: smoothstep(0.01, 0.016, Math.sqrt(looks / points.length)) };
}

export class Reach {
  constructor(tune = TUNE) {
    this.tune = tune;
    this.arms = {};
  }

  // `rays`: through shoulder, elbow and wrist. `far`: metres to the shoulder. `model`: the
  // two bones as the body model has them. `toBody`: turns a direction into the chest's
  // space. `hand`: metres to the hand by its size, or null, and how `sure` that is.
  // `clear`: how well elbow and wrist show, 0 to 1. `elbow`: the same for the elbow, which
  // may be on the edge. Returns the two bones, as directions.
  next(name, { rays, far, model, toBody, hand = null, sure = 0, clear = 1, elbow = 0 }, time) {
    const { tune } = this;
    const [seenUpper, seenFore] = model.map(normalize);
    if (!(far > 0.25)) return { upper: seenUpper, fore: seenFore };
    const shoulder = rays[0].map((n) => n * far);
    const old = this.arms[name];
    const dt = old ? clamp((time - old.at) / 1000, 0.001, 1) : 1;
    // In front or behind? What is near looks large, and the model has an idea as well.
    const looks = length(sub(rays[2], rays[1])) * far;
    const nearer = hand === null ? 0 : clamp(Math.log(far / hand), -0.8, 0.8);
    // A hand that seems far behind the shoulder is only seen from its edge.
    if (hand !== null) sure *= 1 - smoothstep(...tune.behind, hand / far);
    const seesHand = hand === null ? 0 : sure;
    const signs = [1, seenUpper[2], clamp(looks - BONES[1], -0.3, 0.3), nearer];
    const comes = (weights) => weights.reduce((sum, w, i) => sum + w * signs[i], 0);
    const [upperComes, foreComes] = ['upper', 'fore'].map((bone) => clamp(lerp(comes(tune[bone]), comes(tune[`${bone}ByHand`]), seesHand) * tune.timid, -1, 1));
    // A forearm the model sees in the picture's plane is there.
    const foreAt = lerp(seenFore[2], foreComes, smoothstep(...tune.plane, Math.abs(seenFore[2])));
    const ways = [];
    const first = meet(rays[1], shoulder, BONES[0]);
    for (const elbow of first.ways) {
      const second = meet(rays[2], elbow, BONES[1]);
      for (const wrist of second.ways) {
        const [upper, fore] = [normalize(sub(elbow, shoulder)), normalize(sub(wrist, elbow))];
        const cost =
          tune.model * (2 - dot(upper, seenUpper) - dot(fore, seenFore)) +
          tune.limit * strain(toBody(upper), toBody(fore), name === 'L' ? 1 : -1) +
          tune.stretch * (first.short + second.short) +
          (hand === null ? 0 : tune.hand * sure * Math.min(1, Math.abs(Math.log(Math.max(CLOSEST, -wrist[2]) / hand)))) +
          tune.marks * ((upper[2] - upperComes) ** 2 + (fore[2] - foreAt) ** 2);
        ways.push({ upper, fore, cost, alone: cost });
      }
    }
    // Whatever was likely a moment ago stays likely, and an arm doesn't leap.
    if (old && dt < 0.4) {
      const keep = Math.exp(-dt / tune.memory);
      const room = 0.1 + dt * 3;
      for (const way of ways) {
        way.cost += keep * Math.min(...old.ways.map((was) => was.total + tune.jump * Math.max(0, length(sub(way.upper, was.upper)) + length(sub(way.fore, was.fore)) - room)));
      }
    }
    const least = Math.min(...ways.map((way) => way.cost));
    for (const way of ways) way.total = Math.min(12, way.cost - least);
    this.arms[name] = { ways, at: time };
    const best = ways.find((way) => way.total === 0);
    const lead = Math.min(12, ...ways.filter((way) => dot(way.upper, best.upper) + dot(way.fore, best.fore) < 1.6).map((way) => way.total));
    // Where no way fits well, the distance or the points themselves are wrong. An arm held
    // up is seen well by the model, and near its end the distance is off the most.
    const up = smoothstep(0.35, 0.75, seenFore[1]) * smoothstep(0, 0.5, seenUpper[1]);
    const trust = clear * smoothstep(0, tune.sure, lead) * (1 - smoothstep(...tune.fits, best.alone)) * (1 - up) * smoothstep(...tune.near, dot(best.fore, seenFore));
    const lies = smoothstep(...tune.across, (name === 'L' ? -1 : 1) * seenFore[0]) * smoothstep(0, 0.2, seenFore[2] + 0.2);
    const mix = (seen, found, sure = 1) => normalize(seen.map((n, i) => lerp(n, found[i], trust * sure * smoothstep(...tune.flat, Math.max(Math.abs(found[2]), Math.abs(seen[2]) - 0.1)))));
    const fore = mix(seenFore, best.fore, 1 - lies);
    return { upper: mix(seenUpper, best.upper), fore: hand === null ? fore : this.#bySize(fore, rays, hand, sure * elbow * (1 - lies) * tune.bySize) };
  }

  // The model likes to have a raised forearm lean to the camera. But how large the hand
  // looks tells how long the forearm would be there. One that looks long is upright.
  #bySize(fore, rays, hand, sure) {
    if (sure <= 0) return fore;
    const wrist = rays[2].map((n) => n * hand);
    const ways = meet(rays[1], wrist, BONES[1]).ways.map((elbow) => normalize(sub(wrist, elbow)));
    const [near] = ways.sort((a, b) => dot(b, fore) - dot(a, fore));
    return Math.abs(near[2]) < Math.abs(fore[2]) ? normalize(fore.map((n, i) => lerp(n, near[i], sure))) : fore;
  }
}

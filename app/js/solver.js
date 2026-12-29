// Turns raw tracking data into joint rotations. No DOM, no three.js.
//
// Avatar space: +x is the avatar's left (right side of the screen), +y is up,
// +z points at the viewer. Quaternions are [x, y, z, w].

export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (lo, hi, n) => {
  const t = clamp((n - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
};

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const addScaled = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a) => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a) => {
  const l = length(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const perpendicular = (a, axis) => addScaled(a, axis, -dot(a, axis));

export const qMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
// How far a quaternion turns, in radians.
export const qAngle = (q) => 2 * Math.acos(clamp(Math.abs(q[3]), 0, 1));
export const qConj = (q) => [-q[0], -q[1], -q[2], q[3]];
export const qRotate = (q, p) => qMul(qMul(q, [p[0], p[1], p[2], 0]), qConj(q)).slice(0, 3);

export function qSlerp(a, b, t) {
  let cos = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const sign = cos < 0 ? -1 : 1;
  cos = Math.min(1, cos * sign);
  const angle = Math.acos(cos);
  const s = Math.sin(angle);
  const wa = s < 1e-5 ? 1 - t : Math.sin((1 - t) * angle) / s;
  const wb = (s < 1e-5 ? t : Math.sin(t * angle) / s) * sign;
  const q = a.map((n, i) => n * wa + b[i] * wb);
  const l = Math.hypot(...q) || 1;
  return q.map((n) => n / l);
}

// Yaw, then pitch, then roll (radians), the order a neck turns in.
export function qFromYPR(yaw, pitch, roll) {
  const [cy, sy] = [Math.cos(yaw / 2), Math.sin(yaw / 2)];
  const [cx, sx] = [Math.cos(pitch / 2), Math.sin(pitch / 2)];
  const [cz, sz] = [Math.cos(roll / 2), Math.sin(roll / 2)];
  return qMul(qMul([0, sy, 0, cy], [sx, 0, 0, cx]), [0, 0, sz, cz]);
}

export function qToYPR([x, y, z, w]) {
  const pitch = Math.asin(clamp(2 * (w * x - y * z), -1, 1));
  const yaw = Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y));
  const roll = Math.atan2(2 * (x * y + w * z), 1 - 2 * (x * x + z * z));
  return [yaw, pitch, roll];
}

export function qFromBasis(x, y, z) {
  const trace = x[0] + y[1] + z[2];
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    return [(y[2] - z[1]) / s, (z[0] - x[2]) / s, (x[1] - y[0]) / s, s / 4];
  }
  if (x[0] > y[1] && x[0] > z[2]) {
    const s = Math.sqrt(1 + x[0] - y[1] - z[2]) * 2;
    return [s / 4, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s];
  }
  if (y[1] > z[2]) {
    const s = Math.sqrt(1 + y[1] - x[0] - z[2]) * 2;
    return [(y[0] + x[1]) / s, s / 4, (z[1] + y[2]) / s, (z[0] - x[2]) / s];
  }
  const s = Math.sqrt(1 + z[2] - x[0] - y[1]) * 2;
  return [(z[0] + x[2]) / s, (z[1] + y[2]) / s, s / 4, (x[1] - y[0]) / s];
}

// MediaPipe's face matrix: column-major 4x4, same axes as avatar space.
export function headFromMatrix(m, mirror) {
  const q = qFromBasis(
    normalize([m[0], m[1], m[2]]),
    normalize([m[4], m[5], m[6]]),
    normalize([m[8], m[9], m[10]]),
  );
  return mirror
    ? { q: [q[0], -q[1], -q[2], q[3]], p: [-m[12], m[13], m[14]] }
    : { q, p: [m[12], m[13], m[14]] };
}

// MediaPipe world points have y down and z away from the camera.
export const toAvatarSpace = (p, mirror) => [mirror ? -p.x : p.x, -p.y, -p.z];

const basis = (x, up) => {
  const y = normalize(perpendicular(up, x));
  return { x, y, z: cross(x, y) };
};
export const basisToQ = ({ x, y, z }) => qFromBasis(x, y, z);

export const torsoBasis = (shoulderL, shoulderR, up = [0, 1, 0]) => basis(normalize(sub(shoulderL, shoulderR)), up);

// From the middle of the hips to the middle of the shoulders.
export const spineOf = (shoulderL, shoulderR, hipL, hipR) => shoulderL.map((n, i) => (n + shoulderR[i] - hipL[i] - hipR[i]) / 2);

// Chest and hips turn separately. The spine sets the chest's up direction; the
// hips take half of it, because a bend happens between the two. The shoulders' slope is
// measured poorly and a shrug is no lean: from the front only a part of it tips the chest.
const SLOPE = 0.3;
export function bodyBases(shoulderL, shoulderR, hipL, hipR, spine = normalize(spineOf(shoulderL, shoulderR, hipL, hipR))) {
  return {
    torso: upright(torsoBasis(shoulderL, shoulderR, spine), spine),
    pelvis: torsoBasis(hipL, hipR, normalize([spine[0], spine[1] + 1, spine[2]])),
  };
}

const upright = ({ x, y }, spine) => {
  const slope = lerp(1, SLOPE, smoothstep(0.3, 0.8, Math.abs(x[0]))); // from the side the spine's depth is the worse one
  const up = normalize(spine.map((n, i) => lerp(n, y[i], slope)));
  const across = normalize(perpendicular(x, up));
  return { x: across, y: up, z: cross(across, up) };
};

// Head direction from the ears and nose, for when the face itself is too far
// away or turned too much for the face model.
export function headFromPoints(earL, earR, nose) {
  const x = normalize(sub(earL, earR));
  const middle = earL.map((n, i) => (n + earR[i]) / 2);
  const z = normalize(perpendicular(sub(nose, middle), x));
  return qFromBasis(x, cross(z, x), z);
}

export const toLocal = (basis, d) => [dot(d, basis.x), dot(d, basis.y), dot(d, basis.z)];

// Forward direction of an arm that swings from hanging down to `upper` without twisting.
function restForward(upper) {
  // Shortest rotation taking (0,-1,0) to `upper`, applied to (0,0,1).
  const w = 1 - upper[1];
  const swung = w < 1e-4
    ? [0, 0, 1]
    : qRotate(normalizeQ([-upper[2], 0, upper[0], w]), [0, 0, 1]);
  const nearTop = smoothstep(0.85, 0.99, upper[1]);
  const mixed = normalize([lerp(swung[0], 0, nearTop), lerp(swung[1], 0, nearTop), lerp(swung[2], 1, nearTop)]);
  return normalize(perpendicular(mixed, upper));
}

const normalizeQ = (q) => {
  const l = Math.hypot(...q) || 1;
  return q.map((n) => n / l);
};

// Directions of the two halves of an arm or leg, in torso or hip space.
//   fold     1 when the lower half folds forward (elbow), -1 when backward (knee)
//   forward  known forward direction (toes), or null
//   across   pinky-to-index direction of the hand, or null
// `bend` is signed the same way as `fold`.
export function solveLimb(upperDir, lowerDir, { fold = 1, forward = null, across = null } = {}) {
  const upper = normalize(upperDir);
  const lower = normalize(lowerDir);
  const bend = fold * Math.acos(clamp(dot(upper, lower), -1, 1));

  // The joint only folds one way, so the lower half tells how the upper half is
  // twisted. An almost straight limb says nothing: fall back to a relaxed twist.
  let rest = restForward(upper);
  if (forward) {
    const hint = perpendicular(normalize(forward), upper);
    if (length(hint) > 0.3) rest = normalize(hint);
  }
  const side = perpendicular(lower, upper);
  // With the toes in view, a slight bend needn't guess the twist.
  const certainty = forward ? smoothstep(0.35, 0.8, length(side)) : smoothstep(0.15, 0.5, length(side));
  let z = addScaled(rest.map((n) => n * (1 - certainty)), normalize(side), certainty * fold);
  z = length(z) < 1e-3 ? rest : normalize(perpendicular(z, upper));

  const y = [-upper[0], -upper[1], -upper[2]];
  const x = cross(y, z);
  const q = qFromBasis(x, y, z);

  let twist = 0;
  if (across) {
    const joint = qMul(q, qAboutX(-bend));
    twist = clamp(Math.atan2(dot(across, qRotate(joint, [1, 0, 0])), dot(across, qRotate(joint, [0, 0, 1]))), -1.9, 1.9);
  }
  return [...q, bend, twist];
}

// How a hand bends at the wrist, as [towards x, towards z] of the forearm, in radians.
// `along` goes from the wrist to the knuckles, `fingers` from there to their tips and
// `across` from the little finger to the index finger. A hand of blocks has no
// fingers, so where they point counts as much as the palm; those of a fist, `open` 0,
// don't. Tilting it sideways, towards the thumb, looks crooked and is mostly left out.
export function palmBend(limb, along, fingers, across, open = 1) {
  const fore = qMul(limb.slice(0, 4), qAboutX(-limb[4]));
  const local = (v) => qRotate(qConj(fore), v);
  const hand = normalize(local(addScaled(normalize(along), normalize(fingers), open)));
  const angle = Math.acos(clamp(-hand[1], -1, 1));
  const [x, z] = [hand[0], hand[2]];
  const off = Math.hypot(x, z);
  if (off < 1e-4) return [0, 0];
  // The way the palm looks is the way a wrist folds.
  const palm = local(normalize(cross(across, along)));
  const flat = Math.hypot(palm[0], palm[2]);
  const straight = [x / off, z / off];
  const fold = flat < 0.3 ? straight : [palm[0] / flat, palm[2] / flat];
  const folds = straight[0] * fold[0] + straight[1] * fold[1];
  const tilts = straight[0] * -fold[1] + straight[1] * fold[0];
  // An open hand is hardly ever measured quite straight.
  const shown = clamp(folds * angle * 1.1, -1.55, 1.55) * smoothstep(0.3, 0.9, Math.abs(folds * angle));
  const aside = clamp(tilts * angle * 0.35, -0.3, 0.3);
  return [fold[0] * shown - fold[1] * aside, fold[1] * shown + fold[0] * aside];
}

export const qAboutX = (angle) => [Math.sin(angle / 2), 0, 0, Math.cos(angle / 2)];

// Turns a rotation up or down in strength around its own axis.
export function qScale(q, amount) {
  const w = q[3] < 0 ? -1 : 1;
  const half = Math.acos(clamp(q[3] * w, -1, 1));
  const s = Math.sin(half);
  if (s < 1e-5) return [0, 0, 0, 1];
  const k = (Math.sin(half * amount) / s) * w;
  return [q[0] * k, q[1] * k, q[2] * k, Math.cos(half * amount)];
}

// Closed eyes also score as "looking down", so that only cancels the small part
// of a blink score that really comes from a lowered gaze.
export function eyeClosedness(blink, lookDown, neutral = 0) {
  const lowered = Math.max(0, lookDown - 0.5) * 0.3;
  return clamp((blink - lowered - neutral) / Math.max(0.2, 1 - neutral), 0, 1);
}

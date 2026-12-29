// Every setting and what it starts with. Pure data, also used by the tests.
export const LIGHTS = {
  studyo: { ambient: 0.55, sunColor: '#fff6e8', sunPower: 0.6, sunAngle: -35, sunHeight: 42, fillColor: '#cfe0ff', fillPower: 0.15, rimColor: '#ffd9a0', rimPower: 0.5 },
  gunbatimi: { ambient: 0.35, sunColor: '#ff9a4d', sunPower: 1, sunAngle: -62, sunHeight: 16, fillColor: '#7a6cff', fillPower: 0.3, rimColor: '#ff5f3d', rimPower: 1 },
  gece: { ambient: 0.22, sunColor: '#8fb4ff', sunPower: 0.55, sunAngle: 40, sunHeight: 58, fillColor: '#24407a', fillPower: 0.35, rimColor: '#c9dcff', rimPower: 0.9 },
  neon: { ambient: 0.25, sunColor: '#ff4fa3', sunPower: 0.75, sunAngle: -70, sunHeight: 20, fillColor: '#21d4e8', fillPower: 0.8, rimColor: '#c4ff3d', rimPower: 0.8 },
};
export const VIEW = { zoom: 1, offX: 0, offY: 0, camYaw: 0, camPitch: 0 };

export const DEFAULTS = {
  version: 1,
  language: '', // '' = the computer's
  skin: null, // { name, png, detectedSlim, slim, expr, auto, painter }
  armType: 'auto',
  cameraId: '',
  cameraSize: 'auto',
  cameraFps: 60,
  autoStart: false, // camera and microphone go on again when the app opens
  wasOn: { camera: false, mic: false },
  micId: '',
  showCamera: true,
  mirror: true,
  mode: 'webcam', // or 'near' or 'body', or 'video' while copying a recorded video
  cameraMode: 'webcam', // the one to go back to after a video
  setups: { webcam: {}, near: {}, body: {}, video: {} }, // what each mode was left at
  stool: false, // under the character at a desk; without it the character just stands calmly
  sense: 0.5,
  armTracking: true,
  bodyTracking: false, // follows from the mode
  fast: false,
  headGain: 1,
  bodyGain: 1,
  leanGain: 1,
  depthGain: 1, // how far the character walks to the front and back; 0 not at all
  invertNod: false,
  headCalm: 0.5, // 0 follows at once, 1 glides
  headSpeed: 20, // the head turns this fast at most, in radians per second; 20 is no limit
  blinkTracking: true,
  autoBlink: 'alone', // or 'always' or 'never': blinks by itself, while no camera sees the eyes
  eye: 'both', // or the one that both of the character's eyes follow
  separateEyes: false,
  blinkSensitivity: 0.6,
  hold: 1, // seconds; 30 is forever
  mouth: 'both',
  mouthSensitivity: 0.5,
  mouthWide: 0.5, // how far a mouth must open to be a loud one
  mouthHold: 90, // milliseconds
  micBoost: 0, // dB
  previewSize: 'medium',
  previewBare: false, // the camera picture stays when everything else is hidden
  lines: 'lines', // or 'mesh', 'points', 'off'
  armCalm: 0.5,
  armSeen: 0.5, // how clearly an arm must be in view
  armDepth: 1, // how much of what is guessed about near and far
  armModel: 'full', // or 'lite': quicker, but less exact
  armEvery: 1, // arms are looked for in every picture, every second or every third
  wrists: true,
  wristFold: 0.45, // how far; 0 is an arm in one piece
  lockView: false,
  talkMove: 1,
  noise: true,
  videoShape: 'wide', // or 'tall'
  cameraOut: 1080, // the height of what our own camera sends, or 720
  recordSound: false,
  clipSound: true,
  clipLoop: true,
  talkAt: -48,
  loudAt: -26,
  pose: 'rahat',
  // One key each, or none. The same key again goes back to standing.
  keys: { rahat: '0', bel: '', kavusuk: '', salla: '1', kafa: '2', kutla: '3', kalp: '4', dusun: '5', yuz: '6', omuz: '7', alkis: '8', dans: '9', tpoz: '', yuru: '' },
  textSize: 1,
  idle: true,
  idleAmount: 1,
  breathAmount: 1,
  restBend: 15, // degrees an arm that hangs down is bent
  showFps: false,
  lightMarks: false,
  look: {
    outer: true,
    depth: 1,
    flat: false, // the outer layer without thickness, as in the game
    gloss: 0,
    size: 1,
    elbowRow: 6,
    aim: 'wrist', // what arms without elbows point at, or 'elbow'
    twist: 1, // arms turn along with the hands
    twistOff: 0, // degrees
    legs: true,
    elbows: true,
    holes: false,
    hair: 1,
    cape: { kind: 'none', color: '#b3262e', swing: 1, tilt: 6, thick: 1, png: '', name: '' },
    tag: { on: false, text: '', name: '', size: 1, color: '#ffffff', back: 0.35, backColor: '#000000', shadow: true, font: 'dots', way: 'still', height: 9.4 },
    live: true, // lids, pupils and mouth move without steps
    pupils: 'auto',
    pupilColor: '#2b1a12',
    brows: true,
    rig: null, // the face put together in the designer
    follow: false,
    ambientColor: '#ffffff',
    skyColor: '#cfe3ff',
    groundColor: '#6b5a48',
    skyPower: 0,
    lights: [], // added ones, see NEW_LIGHT
    shadowSize: 2048,
    exposure: 1,
    shadowPower: 1,
    fov: 24,
    framing: 'bel',
    ...VIEW,
    shading: true,
    shadows: true,
    ...LIGHTS.studyo,
    bg: { type: 'none', color: '#7cc451', rev: 0, media: null, fit: 'cover', blur: 0, dim: 0 },
    bgInObs: false,
    bgInCamera: true,
    items: { L: 'none', R: 'none', png: '' },
    floor: 'none',
    effect: 'none',
    tone: 'none',
    edge: 'none',
    edgeColor: '#ffffff',
    drift: false,
    fps: 60,
    scale: 1,
  },
};

// Sitting at a desk, standing near the camera, whole body, recorded video. Each keeps
// its own camera, sensitivity and view.
export const MODES = {
  webcam: { sense: 0.5, framing: 'bel' },
  near: { sense: 0.65, framing: 'tam' },
  body: { sense: 0.75, framing: 'tam' },
  video: { sense: 0.8, framing: 'tam', mirror: false },
};
export const SETUP = ['cameraId', 'mirror', 'sense', 'armTracking'];
export const SETUP_VIEW = ['framing', ...Object.keys(VIEW)];
export const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// Saved values win, but only where the shape still matches.
export function merge(base, saved) {
  if (!isObject(saved)) return structuredClone(base);
  const out = {};
  for (const [key, value] of Object.entries(base)) {
    const other = saved[key];
    if (isObject(value)) out[key] = merge(value, other);
    else if (other === undefined || (value !== null && typeof other !== typeof value)) out[key] = value;
    else out[key] = other;
  }
  return out;
}

export const NEW_LIGHT = {
  sun: { on: true, kind: 'sun', color: '#ffffff', power: 0.6, x: 30, y: 45, z: 35, range: 0, shadow: false },
  lamp: { on: true, kind: 'lamp', color: '#ffb35a', power: 0.8, x: 14, y: 26, z: 14, range: 0, shadow: false },
};

// One letter or number. C centers and H hides the menus.
export const isPoseKey = (key) => /^[\p{L}\p{N}]$/u.test(key) && !['c', 'h'].includes(key);

// merge() leaves lists alone, so their entries are looked at here. Changes `s`.
export function tidy(s, saved) {
  // Up to 1.3 the lines over the camera picture were either there or not.
  if (saved?.showLines === false && saved.lines === undefined) s.lines = 'off';
  if (saved?.autoBlink === false) s.autoBlink = 'never';
  for (const [pose, key] of Object.entries(s.keys)) if (!isPoseKey(key)) s.keys[pose] = '';
  const lights = Array.isArray(s.look.lights) ? s.look.lights : [];
  s.look.lights = lights.filter((light) => isObject(light) && Object.hasOwn(NEW_LIGHT, light.kind)).slice(0, 8).map((light) => merge(NEW_LIGHT[light.kind], light));
  return s;
}

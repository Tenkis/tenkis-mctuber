import { CapePicker } from './cape-picker.js';
import { DEFAULTS, LIGHTS, MODES, NEW_LIGHT, isObject, isPoseKey, merge, SETUP, SETUP_VIEW, tidy, VIEW } from './defaults.js';
import { Designer, rigOf } from './designer.js';
import { FaceEditor } from './editor.js';
import { LANGUAGES, setLanguage, t, translate } from './i18n.js';
import { CAPE_NAMES, isCape } from './cape.js';
import { tidyRig } from './face-rig.js';
import { FLOOR_NAMES } from './ground.js';
import { drawIcons } from './icons.js';
import { ITEM_NAMES } from './items.js';
import { Mic } from './mic.js';
import { isActing, jawOpen, jawWide, POSES, Rig } from './motion.js';
import { PARTICLE_NAMES } from './particles.js';
import { Player, pointInVideo } from './player.js';
import { Recorder } from './recorder.js';
import { pen } from './pen.js';
import { choice, command, el, flag, MAC, showRange, slider, tint, undoes } from './rows.js';
import { setupSearch } from './search.js';
import { autoExpressions, PAINTER, paintedBefore } from './auto-face.js';
import { composeFace, EXPRESSIONS, normalizeSkin, packExpressions, readFace, unpack, unpackExpressions } from './skin-core.js';
import { clamp } from './solver.js';
import { EDGE_NAMES, FRAMINGS, Stage, TONE_NAMES, readImage } from './stage.js';
import { Tracker } from './tracker.js';

const $ = (id) => document.getElementById(id);
const bridge = window.mctuber;
// Texts that name a system's own settings have one version for each.
const SYSTEM = { darwin: 'Mac', linux: 'Linux' }[bridge.system] ?? '';
const problemText = (device, problem) => t(`${device}${problem}${problem === 'Denied' ? SYSTEM : ''}`);

// ---- Settings ---------------------------------------------------------------

const saved = await bridge.load();
const s = tidy(merge(DEFAULTS, saved), saved);
const pick = (from, keys) => Object.fromEntries(keys.map((key) => [key, from[key]]));
for (const mode of Object.keys(MODES)) s.setups[mode] = isObject(saved?.setups?.[mode]) ? saved.setups[mode] : {};

let activeMode = s.mode;
function enterMode(mode) {
  s.setups[activeMode] = { ...pick(s, SETUP), ...pick(s.look, SETUP_VIEW) };
  // The first time, a mode starts with the camera that is already in use.
  const setup = { ...pick(s, ['cameraId', 'mirror']), armTracking: true, ...VIEW, ...MODES[mode], ...s.setups[mode] };
  Object.assign(s, pick(setup, SETUP), { mode, bodyTracking: mode !== 'webcam' });
  Object.assign(s.look, pick(setup, SETUP_VIEW));
  if (mode !== 'video') s.cameraMode = mode;
  activeMode = mode;
}
// A video isn't opened again by itself, so start at the camera.
enterMode(s.mode === 'video' ? s.cameraMode : s.mode);
const read = (path) => path.split('.').reduce((o, key) => o[key], s);
function write(path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  keys.reduce((o, key) => o[key], s)[last] = value;
}

function later(action, ms) {
  let timer = 0;
  const run = () => {
    clearTimeout(timer);
    timer = 0;
    action();
  };
  const schedule = () => (timer ||= setTimeout(run, ms));
  schedule.flush = () => timer && run();
  return schedule;
}
const save = later(() => bridge.save(s), 400);
let replaced = false; // other settings are on the disk by now
addEventListener('pagehide', () => {
  if (replaced) return;
  publishSkin.flush();
  save.flush();
});

// ---- Pieces -----------------------------------------------------------------

// Without a working graphics driver there is nothing to draw with.
function openStage() {
  try {
    return new Stage($('stage'), 'studio');
  } catch (err) {
    setLanguage(s.language);
    Object.assign($('notice'), { textContent: t('noGraphics'), hidden: false });
    throw err;
  }
}
const stage = openStage();
const rig = new Rig();
const tracker = new Tracker(rig, s);
const mic = new Mic();
const player = new Player($('clip-video'));
const recorder = new Recorder({ open: bridge.recordOpen, write: bridge.recordWrite, close: bridge.recordClose });
let skin = null; // { img, k, slim, expr, auto }

let noticeTimer = 0;
// `offer` is [label, action]: a button that solves it.
function notify(text, good = false, offer) {
  clearTimeout(noticeTimer);
  $('notice').classList.toggle('good', good);
  $('notice').textContent = text;
  if (offer) {
    const button = Object.assign(document.createElement('button'), { textContent: offer[0], onclick: offer[1] });
    $('notice').append(button);
  }
  $('notice').hidden = !text;
  // Long enough to read it, and to do what it says.
  if (text) noticeTimer = setTimeout(() => notify(''), offer ? 30000 : Math.max(9000, text.length * 120));
}

const publishLook = later(() => bridge.publish('look', s.look), 40);
function lookChanged() {
  stage.setLook(s.look);
  recorder.setLook(s.look);
  publishLook();
  save();
}

// ---- Skin -------------------------------------------------------------------

function encode(img) {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.getContext('2d').putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  return canvas.toDataURL('image/png');
}

const publishSkin = later(() => {
  Object.assign(s.skin, { png: encode(skin.img), slim: skin.slim, expr: packExpressions(skin.expr), auto: [...skin.auto], painter: PAINTER });
  recorder.setSkin(s.skin);
  bridge.publish('skin', { png: s.skin.png, slim: s.skin.slim, expr: s.skin.expr });
  save();
}, 200);

// A face as you would see it: the outer layer over the base.
function drawFace(canvas, eyesShut, mouth) {
  const n = 8 * skin.k;
  const face = composeFace(readFace(skin.img, skin.k), skin.expr, skin.k, { left: eyesShut, right: eyesShut }, mouth);
  canvas.width = canvas.height = n;
  const image = new ImageData(n, n);
  for (let i = 0; i < n * n; i++) image.data.set(unpack((face[n * n + i] & 255) > 127 ? face[n * n + i] : face[i]), i * 4);
  pen(canvas).putImageData(image, 0, 0);
}

function skinChanged() {
  stage.avatar.setSkin(skin);
  drawFace($('skin-face'), false, 0);
  const looks = [[false, 0], [true, 0], [false, 1], [false, 2]];
  $('faces').querySelectorAll('canvas').forEach((canvas, i) => drawFace(canvas, ...looks[i]));
  publishSkin();
}

const wantsSlim = () => (s.armType === 'auto' ? s.skin.detectedSlim : s.armType === 'slim');
async function useSkin(name, png, saved = {}) {
  const { img, k, slim } = normalizeSkin(await readImage(png));
  const face = readFace(img, k);
  const fresh = autoExpressions(face, k);
  const expr = saved.expr ? unpackExpressions(saved.expr, k) : fresh;
  // Faces drawn by hand stay. The others follow when the painting gets better.
  const auto = new Set(!saved.expr ? EXPRESSIONS : Array.isArray(saved.auto) ? saved.auto : paintedBefore(face, expr, k));
  if (saved.painter !== PAINTER) for (const name of auto) expr[name] = fresh[name];
  s.skin = { name, png, detectedSlim: saved.detectedSlim ?? slim, slim, expr: null };
  skin = { img, k, slim: wantsSlim(), expr, auto };
  $('skin-name').textContent = name;
  s.look.tag.name = name;
  $('tag-text').placeholder = name;
  // Parts nobody touched follow the skin.
  if (s.look.rig) s.look.rig = s.look.rig.auto === false ? tidyRig(s.look.rig, rigOf(skin)) : freshRig(s.look.rig);
  lookChanged();
  skinChanged();
  editor.open(skin);
  drawPalette();
}

// The parts of the designed face as the skin has them.
const freshRig = (old) => ({ ...rigOf(skin), eyes: old?.eyes === true, mouth: old?.mouth === true, rev: (Number(old?.rev) || 0) + 1 });

const useDefaultSkin = () => useSkin('Tenki', '/img/tenki.png');

async function openSkinFile(file) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  try {
    await useSkin(file.name.replace(/\.png$/i, ''), url);
    notify('');
  } catch (err) {
    console.info('skin refused:', err.message);
    notify(err instanceof RangeError ? t('skinSize') : t('skinBad'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Windows doesn't know the type of every file. Its name tells as well.
const isPng = (file) => file.type === 'image/png' || /\.png$/i.test(file.name);
const isPicture = (file) => file.type.startsWith('image/') || /\.(png|jpe?g|jfif|webp|gif|avif|bmp)$/i.test(file.name);
const isVideo = (file) => file.type.startsWith('video/') || /\.(mp4|m4v|mov|mkv|webm|avi|flv|wmv|mpe?g|m2?ts|3gp|ogv)$/i.test(file.name);

// A dropped picture: a skin or a cape by its size, or else the background.
async function openPicture(file) {
  const { width, height } = await createImageBitmap(file).catch(() => ({}));
  const skinSized = isPng(file) && width >= 64 && width <= 1024 && width % 64 === 0 && (height === width || height * 2 === width);
  if (!width && !isPng(file)) return notify(t('dropBad'));
  // Something this small was meant to be a skin.
  if (!width || skinSized || (Math.max(width, height) <= 128 && !isCape({ width, height }))) return openSkinFile(file);
  if (isPng(file) && isCape({ width, height })) {
    const url = URL.createObjectURL(file);
    wearCape('', encode(await readImage(url)));
    URL.revokeObjectURL(url);
    return notify('');
  }
  try {
    const background = await bridge.dropBackground(file);
    if (!background) return notify(t('dropBad'));
    showBackground(background);
    notify('');
  } catch (err) {
    backgroundFailed(err);
  }
}

function wearCape(name, png) {
  Object.assign(s.look.cape, { kind: 'file', png, name });
  showSettings();
  lookChanged();
}

$('skin-file').addEventListener('change', (e) => {
  openSkinFile(e.target.files[0]);
  e.target.value = '';
});
$('skin-default').addEventListener('click', useDefaultSkin);
$('skin-user').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('user-name').value.trim();
  const button = e.target.querySelector('button');
  if (!name || button.disabled) return;
  button.disabled = true;
  const found = await bridge.fetchSkin(name);
  button.disabled = false;
  if (found.error) return notify(found.error === 'offline' ? t('userOffline') : t('userMissing'));
  if (found.cape) Object.assign(s.look.cape, { kind: 'file', png: found.cape, name: found.name });
  await useSkin(found.name, found.png, { detectedSlim: found.slim });
  showSettings();
  $('user-name').value = '';
  notify('');
});
addEventListener('dragover', (e) => {
  e.preventDefault();
  document.body.classList.add('dropping');
});
addEventListener('dragleave', (e) => e.relatedTarget || document.body.classList.remove('dropping'));
addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('dropping');
  const [file] = e.dataTransfer.files;
  if (!file) return;
  if (/\.json$/i.test(file.name)) return openSettings(file);
  if (isPicture(file)) return openPicture(file);
  if (!isVideo(file)) return notify(t('dropBad'));
  if (openTab !== 'tab-clip' || document.body.classList.contains('folded')) selectTab($('tab-clip'));
  openClip(file);
});

// ---- Face editor --------------------------------------------------------------

const editor = new FaceEditor($('editor'), {
  onEdit: () => {
    skinChanged();
    if (editor.target === 'normal') drawPalette();
  },
  onColor: setColor,
});

function setColor(hex) {
  $('color').value = hex;
  editor.set({ color: hex });
  for (const b of $('palette').children) b.setAttribute('aria-pressed', b.title === hex);
}

function drawPalette() {
  $('palette').replaceChildren(
    ...editor.palette().map((hex) => {
      const b = document.createElement('button');
      b.title = hex;
      b.style.backgroundColor = hex;
      b.setAttribute('aria-pressed', hex === editor.color);
      b.addEventListener('click', () => setColor(hex));
      return b;
    }),
  );
}

function onChoice(name, use) {
  for (const input of document.getElementsByName(name)) input.addEventListener('change', () => input.checked && use(input.value));
}
onChoice('face', (target) => {
  editor.set({ target });
  showEditor();
});
onChoice('layer', (layer) => editor.set({ layer: layer === 'auto' ? layer : Number(layer) }));
onChoice('tool', (tool) => editor.set({ tool }));
$('color').addEventListener('input', (e) => setColor(e.target.value));
$('undo').addEventListener('click', () => editor.undo());
$('auto-face').addEventListener('click', () => editor.regenerate());
$('face-clear').addEventListener('click', () => editor.copyFrom());
$('face-copy').addEventListener('change', (e) => {
  editor.copyFrom(e.target.value);
  e.target.value = '';
});
for (const side of ['front', 'back', 'right', 'left', 'top', 'bottom']) {
  const option = new Option('', side);
  option.dataset.t = `side_${side}`;
  $('side').append(option);
}
$('side').addEventListener('change', (e) => {
  editor.set({ side: e.target.value });
  drawPalette();
});

// Faces can be copied from each other, all but the normal one.
function showEditor() {
  const normal = editor.target === 'normal';
  $('auto-face').disabled = normal;
  $('face-more').hidden = normal;
  const others = EXPRESSIONS.filter((name) => name !== editor.target);
  $('face-copy').replaceChildren(new Option(t('copyFrom'), ''), ...others.map((name) => new Option(t(`face_${name}`), name)));
}

// ---- Face designer --------------------------------------------------------------

const designer = new Designer($('designer'), { onChange: () => (showSettings(), lookChanged()) });
const rigSwitches = [[$('rig-eyes'), 'eyes'], [$('rig-mouth'), 'mouth']];
for (const [input, key] of rigSwitches) {
  input.addEventListener('input', () => {
    s.look.rig ??= freshRig();
    s.look.rig[key] = input.checked;
    s.look.rig.rev++;
    lookChanged();
  });
}
$('designer-open').addEventListener('click', () => {
  s.look.rig ??= { ...freshRig(), eyes: true, mouth: true };
  designer.open(skin, s.look.rig);
  showSettings();
  lookChanged();
});

// ---- Sections ------------------------------------------------------------------

const tabs = [...document.querySelectorAll('[role=tab]')];
let openTab = 'tab-character';
function selectTab(tab) {
  // Clicking the open section folds the panel away, leaving the stage alone.
  document.body.classList.toggle('folded', tab.id === openTab && !document.body.classList.contains('folded'));
  openTab = tab.id;
  for (const other of tabs) {
    const on = other === tab;
    other.setAttribute('aria-selected', on);
    other.tabIndex = on ? 0 : -1;
    $(other.getAttribute('aria-controls')).hidden = !on;
  }
}
tabs.forEach((tab, i) => {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = tabs[(i + step + tabs.length) % tabs.length];
    selectTab(next);
    next.focus();
  });
});

// ---- Generated choices ----------------------------------------------------------

function radios(host, name, key, values, prefix) {
  for (const value of values) {
    const row = document.createElement('label');
    const input = Object.assign(document.createElement('input'), { type: 'radio', name, value });
    input.dataset.key = key;
    const span = document.createElement('span');
    span.dataset.t = prefix + value;
    row.append(input, span);
    host.append(row);
  }
}
radios($('poses'), 'pose', 'pose', Object.keys(POSES), 'pose_');
for (const input of document.getElementsByName('pose')) input.parentElement.append(document.createElement('kbd'));
for (const pose of Object.keys(POSES)) {
  const input = el('input', { maxLength: 1, spellcheck: false, autocomplete: 'off', value: s.keys[pose] ?? '' });
  input.dataset.pose = pose;
  const span = el('span');
  span.dataset.t = `pose_${pose}`;
  $('pose-keys').append(el('label', { className: 'pick key' }, span, input));
  input.addEventListener('focus', () => input.select());
  input.addEventListener('input', () => {
    const key = input.value.toLowerCase();
    // One pose per key: the newest wins.
    if (isPoseKey(key)) for (const other of Object.keys(s.keys)) if (s.keys[other] === key) s.keys[other] = '';
    s.keys[pose] = isPoseKey(key) ? key : '';
    showPoseKeys();
    save();
  });
}
function showPoseKeys() {
  for (const input of document.getElementsByName('pose')) input.parentElement.querySelector('kbd').textContent = (s.keys[input.value] ?? '').toUpperCase();
  for (const input of $('pose-keys').querySelectorAll('input')) input.value = (s.keys[input.dataset.pose] ?? '').toUpperCase();
}
function setPose(name) {
  s.pose = name;
  showSettings();
  save();
}
for (const [id, names, prefix] of [
  ['item-right', ITEM_NAMES, 'item_'],
  ['item-left', ITEM_NAMES, 'item_'],
  ['cape', CAPE_NAMES, 'cape_'],
  ['floors', FLOOR_NAMES, 'floor_'],
  ['effects', PARTICLE_NAMES, 'effect_'],
  ['tones', TONE_NAMES, 'tone_'],
  ['edges', EDGE_NAMES, 'edge_'],
]) {
  for (const name of names) {
    const option = new Option('', name);
    option.dataset.t = name === 'none' ? 'none' : prefix + name;
    $(id).append(option);
  }
}
radios($('framings'), 'framing', 'look.framing', Object.keys(FRAMINGS), 'frame_');
for (const [name, light] of Object.entries(LIGHTS)) {
  const b = document.createElement('button');
  const swatch = document.createElement('i');
  swatch.style.background = `linear-gradient(100deg, ${light.sunColor}, ${light.fillColor} 60%, ${light.rimColor})`;
  const span = document.createElement('span');
  span.dataset.t = `light_${name}`;
  b.append(swatch, span);
  b.addEventListener('click', () => {
    Object.assign(s.look, light, { shading: true });
    showSettings();
    lookChanged();
  });
  $('lights').append(b);
}
drawIcons(document);

// ---- Binding settings to controls -------------------------------------------------

const controls = [...document.querySelectorAll('[data-key]')];
function showSettings() {
  for (const control of controls) {
    const value = read(control.dataset.key);
    if (control.type === 'checkbox') control.checked = value;
    else if (control.type === 'radio') control.checked = control.value === value;
    else control.value = value;
    if (control.type === 'range') showRange(control, control.parentElement.querySelector('output'), control.dataset.unit);
    if (control.dataset.needs) control.disabled = !read(control.dataset.needs);
  }
  const { type } = s.look.bg;
  $('bg-media').checked = type === 'image' || type === 'video';
  $('bg-color-row').hidden = type !== 'color';
  $('bg-more').hidden = type !== 'image' && type !== 'video';
  $('camera').dataset.size = s.previewSize;
  $('edge-color').hidden = s.look.edge === 'none';
  $('item-pick').hidden = ![s.look.items.L, s.look.items.R].includes('file');
  $('mode-hint').textContent = t({ webcam: 'modeWebcamHint', near: 'modeNearHint', body: 'modeBodyHint', video: 'clipNow' }[s.mode]);
  $('stool').hidden = s.mode !== 'webcam';
  $('tag-more').hidden = !s.look.tag.on;
  $('cape-color').hidden = s.look.cape.kind !== 'plain';
  $('cape-pick').hidden = s.look.cape.kind !== 'file';
  $('cape-more').hidden = s.look.cape.kind === 'none';
  $('cape-name').hidden = s.look.cape.kind !== 'file' || !s.look.cape.name;
  $('cape-name').textContent = s.look.cape.name;
  $('aim-row').hidden = s.look.elbows;
  $('live-more').hidden = !s.look.live;
  $('pupil-color').hidden = s.look.pupils !== 'on';
  for (const [input, key] of rigSwitches) input.checked = s.look.rig?.[key] ?? false;
  for (const node of [document.querySelector('.panel'), $('designer'), $('capes')]) node.style.setProperty('--text-size', s.textSize);
  document.body.classList.toggle('keep-preview', s.previewBare);
  $('draw-status').hidden = !s.showFps;
  showPoseKeys();
  $('clip-picture').classList.toggle('mirrored', s.mirror);
  const mark = (db) => `${clamp((db + 80) / 80, 0, 1) * 100}%`;
  $('mark-talk').style.left = mark(s.talkAt);
  $('mark-loud').style.left = mark(s.loudAt);
  const open = jawOpen(s.mouthSensitivity);
  $('mark-open').style.left = `${open * 100}%`;
  $('mark-wide').style.left = `${Math.min(1, open * jawWide(s.mouthWide)) * 100}%`;
}

const showCamera = () => {
  $('camera').hidden = !(tracker.running && s.showCamera) || player.open;
  $('camera').classList.toggle('mirrored', s.mirror);
};
const reloadModels = () => (opening ? (again = true) : tracker.running && tracker.loadModels().catch(trackingFailed));

// What else has to happen when a setting changes.
const EFFECTS = {
  armType: () => {
    skin.slim = wantsSlim();
    skinChanged();
  },
  mode: () => {
    if (player.open) return closeClip(s.mode);
    enterMode(s.mode);
    lookChanged();
    listDevices();
    restartCamera(); // another camera, or a sharper picture
  },
  cameraId: () => {
    showObsHint();
    restartCamera();
  },
  clipSound: () => player.setSound(s.clipSound),
  clipLoop: () => (player.loop = s.clipLoop),
  cameraSize: () => restartCamera(),
  cameraOut: () => sizeCameraOut(),
  'look.fps': () => sizeCameraOut(),
  // Few cameras send as many pictures as asked for.
  cameraFps: async () => {
    await restartCamera();
    const { frameRate } = tracker.stream?.getVideoTracks()[0]?.getSettings() ?? {};
    if (frameRate < s.cameraFps - 1) notify(t('cameraSlow').replace('{n}', Math.round(frameRate)));
  },
  lightMarks: () => {
    stage.marks = s.lightMarks;
    stage.setLook(s.look);
  },
  micId: () => mic.running && startMic(),
  noise: () => mic.running && startMic(),
  mirror: () => {
    rig.clearTracking();
    if (player.open) rig.faceForward();
    showCamera();
  },
  showCamera,
  stool: () => {
    s.look.framing = s.stool ? 'tam' : 'bel'; // a stool out of view is no use
    lookChanged();
  },
  armTracking: reloadModels,
  armModel: reloadModels,
  fast: () => {
    Object.assign(s.look, s.fast ? { fps: 30, scale: 0.75, shadows: false } : { fps: 60, scale: 1, shadows: true });
    s.armModel = s.fast ? 'lite' : 'full';
    lookChanged();
    sizeCameraOut();
    if (player.open) reloadModels();
    else restartCamera();
  },
};

for (const control of controls) {
  control.addEventListener('input', () => {
    if (control.type === 'radio' && !control.checked) return;
    const { key } = control.dataset;
    const number = control.type === 'range' || control.dataset.type === 'number';
    write(key, control.type === 'checkbox' ? control.checked : number ? Number(control.value) : control.value);
    EFFECTS[key]?.();
    if (key.startsWith('look.')) lookChanged();
    showSettings();
    save();
  });
}

// ---- Language -------------------------------------------------------------------------

for (const [code, name] of Object.entries(LANGUAGES)) $('language').append(new Option(name, code));

function useLanguage() {
  const code = setLanguage(s.language);
  document.documentElement.lang = code;
  $('language').value = code;
  translate(document);
  if (SYSTEM) {
    $('cam-out-hint').textContent = t('camOutElsewhere');
    $('call-hint').textContent = t('callElsewhere');
  }
  showEditor();
  showTrackingButtons();
  showStatus();
  showSettings();
  showLamps();
  showCameraOut();
  designer.renew();
  finder.clear();
  listDevices();
}
$('language').addEventListener('change', (e) => {
  s.language = e.target.value;
  useLanguage();
  save();
});

// ---- Added lights ---------------------------------------------------------------------

function showLamps() {
  const count = { lamp: 0, sun: 0 };
  $('lamps').replaceChildren(
    ...s.look.lights.map((light, i) => {
      const bar = (key, field, range) => slider(key, range, () => light[field], (value) => ((light[field] = value), lookChanged()));
      const change = (field) => [() => light[field], (value) => ((light[field] = value), lookChanged())];
      const sun = light.kind === 'sun';
      const dot = el('i');
      const summary = el('summary', {}, dot, `${t(`${light.kind}Kind`)} ${++count[light.kind]}`);
      const color = tint('color', () => light.color, (value) => {
        light.color = dot.style.background = value;
        lookChanged();
      });
      dot.style.background = light.color;
      const card = el(
        'details',
        { className: 'lamp-card', open: light === newLamp },
        ...[summary, flag('lampOn', ...change('on')), color, bar('lampPower', 'power', [0, 3, 0.05])],
        ...[['lampX', 'x'], ['lampY', 'y'], ['lampZ', 'z']].map(([key, field]) => bar(key, field, [-60, 60, 1, 'px'])),
        ...(sun ? [] : [slider('lampRange', [0, 150, 5, 'reach'], () => light.range, (value) => ((light.range = value), lookChanged()))]),
        flag('lampShadow', ...change('shadow')),
        el('button', {
          className: 'quiet', textContent: t('lampRemove'),
          onclick: () => {
            s.look.lights.splice(i, 1);
            showLamps();
            lookChanged();
          },
        }),
      );
      return card;
    }),
  );
  for (const button of [$('lamp-add'), $('sun-add')]) button.disabled = s.look.lights.length >= 8;
}
let newLamp = null;
for (const [button, kind] of [[$('lamp-add'), 'lamp'], [$('sun-add'), 'sun']]) {
  button.addEventListener('click', () => {
    newLamp = { ...NEW_LIGHT[kind] };
    s.look.lights.push(newLamp);
    s.look.shading = true;
    showSettings();
    showLamps();
    lookChanged();
  });
}

const finder = setupSearch({ input: $('search'), none: $('search-none'), panel: document.querySelector('.panel') });

// ---- Background --------------------------------------------------------------------

async function pickBackground() {
  showBackground(await bridge.pickBackground(t('bgPick')).catch(backgroundFailed));
}
function backgroundFailed(err) {
  console.error(err);
  notify(t('bgFail'));
  return null;
}
function showBackground(media) {
  if (media) Object.assign(s.look.bg, { type: media.type, rev: media.rev, media: media.type });
  showSettings();
  lookChanged();
}
$('bg-pick').addEventListener('click', pickBackground);
$('bg-address').addEventListener('submit', async (e) => {
  e.preventDefault();
  const [input, button] = e.target.elements;
  if (!input.value.trim() || button.disabled) return;
  button.disabled = true;
  const media = await bridge.fetchBackground(input.value.trim());
  button.disabled = false;
  if (!media) return notify(t('bgAddressBad'));
  input.value = '';
  notify('');
  showBackground(media);
});
$('bg-remove').addEventListener('click', async () => {
  Object.assign(s.look.bg, { type: 'none', media: null });
  showSettings();
  lookChanged();
  await bridge.removeBackground();
});
$('bg-media').addEventListener('change', () => {
  if (!s.look.bg.media) return pickBackground();
  s.look.bg.type = s.look.bg.media;
  showSettings();
  lookChanged();
});

// A picture file for something the character wears or holds.
function onPicture(id, fits, use, refused) {
  $(id).addEventListener('change', async (e) => {
    const [file] = e.target.files;
    e.target.value = '';
    if (!file) return;
    const url = URL.createObjectURL(file);
    try {
      const image = await readImage(url);
      if (!fits(image)) throw new Error(`${image.width} x ${image.height}`);
      use(encode(image));
      notify('');
      lookChanged();
    } catch (err) {
      console.info('picture refused:', err.message);
      notify(t(refused));
    } finally {
      URL.revokeObjectURL(url);
    }
  });
}
onPicture('item-file', (image) => Math.max(image.width, image.height) <= 64, (png) => (s.look.items.png = png), 'itemBad');
onPicture('cape-file', isCape, (png) => wearCape('', png), 'capeBad');

const capes = new CapePicker(
  { dialog: $('capes'), grid: $('capes-grid'), search: $('capes-search'), note: $('capes-note'), close: $('capes-close') },
  { list: bridge.listCapes, picture: bridge.fetchCape, onPick: wearCape },
);
$('cape-open').addEventListener('click', () => capes.open(s.look.cape.name));

// ---- Moving the view -----------------------------------------------------------------

const view = $('stage');
view.addEventListener('pointerdown', (e) => {
  if (e.button > 2 || s.lockView) return;
  view.setPointerCapture(e.pointerId);
  const slide = e.shiftKey || e.button !== 0;
  let [x, y] = [e.clientX, e.clientY];
  const move = (m) => {
    const [dx, dy] = [m.clientX - x, m.clientY - y];
    [x, y] = [m.clientX, m.clientY];
    const { look } = s;
    if (slide) {
      look.offX = clamp(look.offX + dx / view.clientWidth, -0.8, 0.8);
      look.offY = clamp(look.offY - dy / view.clientHeight, -0.8, 0.8);
    } else {
      look.camYaw = ((look.camYaw - dx * 0.4 + 540) % 360) - 180;
      look.camPitch = clamp(look.camPitch + dy * 0.3, -50, 80);
    }
    lookChanged();
  };
  const end = () => {
    view.removeEventListener('pointermove', move);
    view.removeEventListener('pointerup', end);
    view.removeEventListener('pointercancel', end);
  };
  view.addEventListener('pointermove', move);
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);
});
view.addEventListener('contextmenu', (e) => e.preventDefault());
view.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    if (s.lockView) return;
    s.look.zoom = clamp(s.look.zoom * Math.exp(-e.deltaY * 0.0012), 0.4, 4);
    lookChanged();
  },
  { passive: false },
);
function resetView() {
  Object.assign(s.look, VIEW);
  lookChanged();
}
view.addEventListener('dblclick', () => s.lockView || resetView());
$('view-reset').addEventListener('click', resetView);

// ---- Camera and microphone --------------------------------------------------------------

// Following our own camera, the character would follow itself.
let ownCamera = "Tenki's MCTuber";
const isOwn = ({ kind, label }) => kind === 'videoinput' && label.startsWith(ownCamera);
async function firstCamera() {
  const cameras = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  if (!cameras.some(isOwn)) return ''; // the browser may choose
  const other = cameras.find((d) => !isOwn(d));
  if (!other) throw Object.assign(new Error('only our own camera'), { name: 'NotFoundError' });
  return other.deviceId;
}

let listing = 0;
async function listDevices() {
  const turn = ++listing;
  const devices = await navigator.mediaDevices.enumerateDevices();
  if (turn !== listing) return; // a slow, older answer
  for (const [select, kind, key] of [[$('camera-list'), 'videoinput', 'cameraId'], [$('mic-list'), 'audioinput', 'micId']]) {
    const found = devices.filter((d) => d.kind === kind && d.deviceId && !['default', 'communications'].includes(d.deviceId) && !isOwn(d));
    select.replaceChildren(new Option(t('deviceDefault'), ''), ...found.map((d) => new Option(d.label || d.deviceId.slice(0, 8), d.deviceId)));
    // An unplugged device stays saved, and comes back when it is plugged in.
    select.value = found.some((d) => d.deviceId === s[key]) ? s[key] : '';
  }
  showObsHint();
}

// OBS keeps a camera to itself. Its own virtual camera passes the picture on.
const obsCamera = () => [...$('camera-list').options].find((o) => o.label.startsWith('OBS Virtual Camera'))?.value;
const fromObs = () => !!obsCamera() && $('camera-list').value === obsCamera();
const showObsHint = () => ($('obs-camera-hint').hidden = !fromObs());
function takeFromObs() {
  s.cameraId = $('camera-list').value = obsCamera();
  save();
  showObsHint();
  startCamera();
}
navigator.mediaDevices.addEventListener('devicechange', listDevices);
// Phone camera apps don't always announce themselves, so look again when asked.
for (const id of ['camera-list', 'mic-list']) $(id).addEventListener('pointerenter', listDevices);

const PROBLEMS = { NotAllowedError: 'Denied', NotFoundError: 'Missing', OverconstrainedError: 'Missing', NotReadableError: 'Busy', AbortError: 'Busy', NoPicture: 'NoPicture' };
function trackingFailed(err) {
  console.error(err);
  const problem = PROBLEMS[err?.name];
  if (problem === 'Busy' && obsCamera() && !fromObs()) return notify(t('camBusyObs'), false, [t('camFromObs'), takeFromObs]);
  notify(problem ? problemText('cam', problem) : t('trackFail'));
}

let opening = false;
let again = false; // something was changed while it was opening
function showTrackingButtons() {
  const button = $('camera-toggle');
  button.disabled = opening;
  const filming = tracker.running && !player.open;
  button.textContent = opening ? t('camOpening') : filming ? t('camStop') : t('camStart');
  button.setAttribute('aria-pressed', filming);
  $('calibrate').disabled = !tracker.running;
  showCamera();
}

const restartCamera = () => (opening ? (again = true) : tracker.running && !player.open && startCamera());

// The camera or the video is open, or it failed. What was changed meanwhile counts as well.
function opened() {
  opening = false;
  const changed = again;
  again = false;
  if (changed && player.open) reloadModels();
  else if (changed) return startCamera();
  showTrackingButtons();
}

async function startCamera() {
  if (opening) return;
  clearTimeout(retries.videoinput);
  if (player.open) closeClip();
  if (isActing(s.pose)) setPose('rahat'); // it would hide what the camera sees
  notify('');
  opening = true;
  showTrackingButtons();
  const known = [...$('camera-list').options].some((o) => o.value === s.cameraId);
  try {
    const obs = fromObs();
    await tracker.start((known && s.cameraId) || (await firstCamera()), { asIs: obs });
    $('camera-video').srcObject = tracker.stream;
    $('camera-video').play().catch(() => {});
    // Not started in OBS yet: it shows a still picture without anybody in it.
    const { stream } = tracker;
    if (obs) setTimeout(() => tracker.stream === stream && stream && !rig.sees(performance.now()) && notify(t('obsCameraHint')), 4000);
  } catch (err) {
    tracker.stop();
    trackingFailed(err);
  }
  remember();
  listDevices();
  return opened();
}

// What was on, for the next time the app opens.
function remember() {
  const on = { camera: tracker.running && !player.open, mic: mic.running };
  if (on.camera === s.wasOn.camera && on.mic === s.wasOn.mic) return;
  s.wasOn = on;
  save();
}

// A cable that slipped out is back in a moment: try again by ourselves for a while.
const retries = {}; // timers by kind of device
function comeBack(kind, key, needless, start, tries = 90) {
  clearTimeout(retries[kind]);
  retries[kind] = setTimeout(async () => {
    if (needless()) return;
    const here = (await navigator.mediaDevices.enumerateDevices()).some((d) => d.kind === kind && (!s[key] || d.deviceId === s[key]));
    if (here) return start();
    if (tries > 1) comeBack(kind, key, needless, start, tries - 1);
  }, 2000);
}

tracker.onLost = (err) => {
  showTrackingButtons();
  notify(err ? t('trackFail') : t('camLost'));
  if (!err) comeBack('videoinput', 'cameraId', () => tracker.running || opening || player.open, startCamera);
};

mic.onLost = () => {
  $('mic-toggle').setAttribute('aria-pressed', false);
  notify(t('micLost'));
  comeBack('audioinput', 'micId', () => mic.running, startMic);
};

// ---- A recorded video instead of the camera --------------------------------------------------------------------

function showPlayer(on) {
  $('clip-player').hidden = !on;
  $('panel-clip').classList.toggle('loaded', on);
  $('clip-pick').classList.toggle('primary', !on);
}

async function openClip(file) {
  if (!file || opening) return;
  notify('');
  if (player.open) tracker.stop();
  try {
    await player.load(file);
  } catch (err) {
    console.info('video refused:', err.message);
    if (activeMode === 'video') closeClip();
    return notify(t('clipBad'));
  }
  const { videoWidth, videoHeight } = player.video;
  $('clip-picture').classList.toggle('wide', videoWidth > videoHeight);
  showPlayer(true);
  if (activeMode !== 'video') enterMode('video');
  if (isActing(s.pose)) setPose('rahat');
  lookChanged();
  opening = true;
  showTrackingButtons();
  showSettings();
  try {
    await tracker.follow(player.video);
  } catch (err) {
    trackingFailed(err);
  }
  if (!player.open) again = false; // closed meanwhile
  opened();
  if (player.open) player.play();
}

function closeClip(mode = s.cameraMode) {
  if (recorder.running) toggleRecording();
  tracker.stop();
  player.close();
  showPlayer(false);
  enterMode(mode);
  lookChanged();
  showTrackingButtons();
  showSettings();
  listDevices();
}

$('clip-file').addEventListener('change', (e) => {
  openClip(e.target.files[0]);
  e.target.value = '';
});
$('clip-close').addEventListener('click', () => closeClip());
$('clip-obs').addEventListener('click', async () => {
  await bridge.copy($('obs-url').value);
  notify(t('clipObsDone'), true);
});
// Show as much of the character as the video shows of the person.
tracker.onPerson = (closeUp) => {
  if (closeUp === (s.look.framing !== 'tam')) return;
  s.look.framing = closeUp ? 'bel' : 'tam';
  lookChanged();
  showSettings();
};
$('clip-toggle').addEventListener('click', () => player.toggle());
$('clip-time').addEventListener('input', (e) => player.goTo(Number(e.target.value)));
player.video.addEventListener('seeked', () => tracker.jumped());
$('clip-picture').addEventListener('click', (e) => {
  const point = pointInVideo(player.video, $('clip-picture').getBoundingClientRect(), e.clientX, e.clientY, s.mirror);
  if (point) tracker.choosePerson(point).catch(trackingFailed);
});

// The whole video with the character in it: from start to end, with its sound.
let recordToEnd = false;
$('clip-record').addEventListener('click', async () => {
  if (recorder.running) return toggleRecording();
  player.video.pause();
  await player.restart();
  await toggleRecording();
  recordToEnd = recorder.running;
  player.play();
});
player.onEnd = () => {
  if (!recordToEnd || !recorder.running) return false;
  toggleRecording();
  return true;
};

const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
function showClip() {
  const { currentTime, duration, paused } = player.video;
  const done = duration > 0 ? currentTime / duration : 0;
  $('clip-time').value = done;
  $('clip-time').style.setProperty('--fill', `${done * 100}%`);
  $('clip-clock').textContent = duration > 0 && Number.isFinite(duration) ? `${clock(currentTime)} / ${clock(duration)}` : clock(currentTime);
  $('clip-toggle').classList.toggle('playing', !paused);
  tracker.sketch(clipLines);
}

$('camera-toggle').addEventListener('click', () => {
  if (!tracker.running || player.open) return startCamera();
  tracker.stop();
  $('camera-video').srcObject = null;
  remember();
  showTrackingButtons();
});

// Standing far from the computer, you need time to walk back into place: 3, 2, 1 on the button first.
const waiting = new Set();
async function countDown(button) {
  if (s.mode !== 'body') return;
  waiting.add(button);
  for (let left = 3; left > 0; left--) {
    button.querySelector('span').textContent = left;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  waiting.delete(button);
}

async function calibrate() {
  const button = $('calibrate');
  if (!tracker.running || waiting.has(button)) return;
  await countDown(button);
  button.querySelector('span').textContent = t('center');
  if (tracker.running && !tracker.calibrate()) notify(t('notSeen'));
}
$('calibrate').addEventListener('click', calibrate);

async function startMic() {
  clearTimeout(retries.audioinput);
  const known = [...$('mic-list').options].some((o) => o.value === s.micId);
  try {
    await mic.start(known ? s.micId : '', s.noise);
  } catch (err) {
    console.error(err);
    notify(problemText('mic', PROBLEMS[err.name] ?? 'Busy'));
  }
  $('mic-toggle').setAttribute('aria-pressed', mic.running);
  remember();
  listDevices();
}
$('mic-toggle').addEventListener('click', () => {
  if (!mic.running) return startMic();
  mic.stop();
  remember();
  $('mic-toggle').setAttribute('aria-pressed', false);
});

// ---- Recording ------------------------------------------------------------------------------

async function computerSound() {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, autoGainControl: false, noiseSuppression: false } });
  stream.getVideoTracks().forEach((track) => track.stop());
  return stream;
}

let recordBusy = false;
let sound = null;
async function toggleRecording() {
  if (recordBusy) return;
  recordBusy = true;
  $('saved').hidden = true;
  notify('');
  try {
    if (!recorder.running) {
      await countDown($('record'));
      sound = s.recordSound ? await computerSound() : null;
      publishSkin.flush();
      await recorder.start({
        shape: s.videoShape,
        look: s.look,
        skin: s.skin,
        frame: lastFrame,
        fast: s.fast,
        sounds: [mic.stream, sound, player.open && s.clipSound ? player.stream : null].filter((stream) => stream?.getAudioTracks().length),
      });
      recorder.stopped.catch(() => recorder.running && toggleRecording());
    } else {
      recordToEnd = false;
      const { file, cut } = await recorder.stop();
      if (!file) notify(t('recordFail'));
      else {
        if (cut) notify(t(`recordCut${cut}`));
        $('saved-file').textContent = file.split(/[\\/]/).pop();
        $('saved').hidden = false;
        setTimeout(() => ($('saved').hidden = true), 12000);
      }
    }
  } catch (err) {
    console.error(err);
    await recorder.stop().catch(() => {});
    notify(t('recordFail'));
  }
  if (!recorder.running) sound?.getTracks().forEach((track) => track.stop());
  recordBusy = false;
  showRecording();
}
function showRecording() {
  const button = $('record');
  if (waiting.has(button)) return;
  button.querySelector('span').textContent = recorder.running ? `${t('recordStop')} ${clock(recorder.seconds)}` : t('record');
  button.setAttribute('aria-pressed', recorder.running);
  $('clip-record').textContent = recorder.running ? t('recordStop') : t('clipRecord');
}
$('record').addEventListener('click', toggleRecording);
$('saved-file').addEventListener('click', () => bridge.showVideo($('saved-file').textContent));
$('open-videos').addEventListener('click', () => bridge.showVideo(''));

addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  if (undoes(e)) {
    // In a text field that takes back what was typed.
    const typing = e.target.matches('input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file])');
    return typing || editor.undo();
  }
  if (command(e) && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    document.body.classList.remove('folded', 'bare');
    return $('search').focus();
  }
  if (e.ctrlKey || e.altKey || e.metaKey || e.target.matches('select, input:not([type=checkbox], [type=radio], [type=range])')) return;
  const key = e.key.toLowerCase();
  if (key === 'c') calibrate();
  const pose = Object.keys(s.keys).find((name) => s.keys[name] === key);
  if (pose && !e.repeat) setPose(s.pose === pose ? 'rahat' : pose);
  if (key === 'h') document.body.classList.toggle('bare');
});

// ---- Output -------------------------------------------------------------------------------

let viewers = 0;
bridge.onStatus((status) => {
  viewers = status.viewers;
  $('obs-url').value = status.url;
  $('obs-status').hidden = !status.obs;
  $('output-toggle').setAttribute('aria-pressed', status.output);
  camera = status.camera;
  showCameraOut();
  if (camera.name && camera.name !== ownCamera) {
    ownCamera = camera.name;
    listDevices();
  }
});

// Our own camera, which other programs find in their list.
let camera = { state: 'none', name: '', watching: 0 };
function showCameraOut() {
  const there = camera.state !== 'none';
  $('cam-out-install').hidden = there || Boolean(SYSTEM);
  $('cam-out-more').hidden = $('cam-out-state').hidden = !there;
  $('cam-out-remove').hidden = camera.state !== 'ours';
  const text = camera.watching < 0 ? 'camOutAdmin' : camera.watching ? 'camOutLive' : 'camOutReady';
  $('cam-out-state').textContent = t(text).replace('{name}', camera.name).replace('{n}', camera.watching);
}
for (const button of document.querySelectorAll('.undo')) button.title = MAC ? '⌘Z' : 'Ctrl+Z';
const sizeCameraOut = () => bridge.cameraSize({ height: s.cameraOut, fps: s.look.fps });
for (const [button, order, done] of [[$('cam-out-install'), 'install', 'camOutDone'], [$('cam-out-remove'), 'remove', 'camOutGone']]) {
  button.addEventListener('click', async () => {
    button.disabled = true;
    const went = await bridge.changeCamera(order);
    button.disabled = false;
    notify(t({ done, refused: 'camOutRefused' }[went] ?? 'camOutFailed'), went === 'done');
  });
}
$('output-toggle').addEventListener('click', () => bridge.toggleOutput(t('output')));
$('obs-copy').addEventListener('click', async () => {
  await bridge.copy($('obs-url').value);
  $('obs-copy').textContent = t('copied');
  setTimeout(() => ($('obs-copy').textContent = t('copy')), 1500);
});

// ---- Settings as a file ----------------------------------------------------------------------

async function replaceSettings(next) {
  replaced = true;
  await bridge.save(next);
  location.reload();
}

$('settings-export').addEventListener('click', () => {
  publishSkin.flush();
  // The background stays on this computer: it can be a long video.
  const look = { ...s.look, bg: { ...s.look.bg, type: s.look.bg.type === s.look.bg.media ? 'none' : s.look.bg.type, media: null } };
  const url = URL.createObjectURL(new Blob([JSON.stringify({ ...s, look })], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: url, download: "Tenki's MCTuber.json" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
});

async function openSettings(file) {
  const found = await file.text().then(JSON.parse).catch(() => null);
  if (!isObject(found) || !isObject(found.look) || !isObject(found.skin)) return notify(t('backupBad'));
  await replaceSettings({ ...merge(DEFAULTS, found), setups: isObject(found.setups) ? found.setups : {} });
}
$('settings-import').addEventListener('change', (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  if (file) openSettings(file);
});

// Asks once more on the button itself.
let resetTimer = 0;
$('settings-reset').addEventListener('click', (e) => {
  if (resetTimer) return replaceSettings({ language: s.language });
  e.target.textContent = t('backupSure');
  resetTimer = setTimeout(() => {
    resetTimer = 0;
    e.target.textContent = t('backupReset');
  }, 4000);
});

// ---- Main loop ------------------------------------------------------------------------------

function showStatus() {
  const seen = tracker.running && rig.sees(performance.now());
  $('tracking-status').textContent = !tracker.running ? t('stOff') : seen ? `${t('stTracking')} · ${Math.round(tracker.fps)} fps` : t(player.open ? 'stPerson' : 'stSearching');
  $('tracking-status').classList.toggle('on', seen);
  if (s.showFps) $('draw-status').textContent = `${t('stDraws')} · ${Math.round(stage.fps)} fps`;
}

// While a face is being drawn, the character wears it.
const PREVIEW = { closed: { e: [1, 1], m: 0 }, talk: { e: [0, 0], m: 1 }, loud: { e: [0, 0], m: 2 }, normal: { e: [0, 0], m: 0 } };
const lines = $('camera-lines').getContext('2d');
const clipLines = $('clip-lines').getContext('2d');
const round = (n) => Math.round(n * 1e4) / 1e4;

let ticks = 0;
let lastFrame = null;
function tick() {
  const now = performance.now();
  rig.micMouth = mic.update(now, s.talkAt, s.loudAt, s.mouthHold, s.micBoost);
  rig.micOpen = mic.open(s.talkAt, s.loudAt);
  const frame = rig.next(now, s);
  const live = frame.f;
  if (openTab === 'tab-face' && !document.body.classList.contains('folded') && editor.target !== 'normal') Object.assign(frame, PREVIEW[editor.target], { f: null });
  if (ticks % 2 === 0) designer.draw(live);
  lastFrame = frame;
  stage.setFrame(frame);
  recorder.setFrame(frame);
  if (viewers || ticks % 60 === 0) {
    const [o, p, b, h] = [frame.o, frame.p, frame.b, frame.h].map((part) => part.map(round));
    bridge.publish('pose', { ...frame, o, p, b, h, l: frame.l.map((limb) => limb.map(round)) });
  }
  if (ticks % 3 === 0) {
    $('mic-level').style.transform = `scaleX(${clamp((mic.db + 80) / 80, 0, 1)})`;
    $('jaw-level').style.transform = `scaleX(${clamp(rig.face?.jaw ?? 0, 0, 1)})`;
    if (player.open) showClip();
    else if (tracker.running && s.showCamera) tracker.sketch(lines);
  }
  if (ticks % 30 === 0) showStatus();
  if (ticks % 15 === 0) showRecording();
  ticks++;
}

if (s.skin?.png) {
  await useSkin(s.skin.name, s.skin.png, s.skin).catch((err) => {
    console.error(err);
    return useDefaultSkin();
  });
} else await useDefaultSkin();

player.setSound(s.clipSound);
player.loop = s.clipLoop;
stage.marks = s.lightMarks;
sizeCameraOut();
useLanguage();
setColor(editor.color);
lookChanged();
setInterval(tick, 1000 / 60);
if (s.autoStart) {
  const { camera, mic: heard } = s.wasOn;
  await listDevices();
  if (camera) startCamera();
  if (heard) startMic();
}

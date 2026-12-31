const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, nativeTheme, powerSaveBlocker, session, shell, systemPreferences } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createCameraOut } = require('./camera-out.js');
const { createServer } = require('./server.js');
const { WebmFile } = require('./webm.js');

const NAME = "Tenki's MCTuber";
const PORT = 8420;
const WINDOWS = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const ICON = path.join(__dirname, WINDOWS ? 'build/icon.ico' : 'build/icon.png');

// Keep tracking and drawing at full speed while a full-screen game covers us.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-background-timer-throttling');
// After a crash of the graphics driver the character is to be drawn again, not refused.
app.disableDomainBlockingFor3DAPIs();

let studio = null;
let output = null;
let origin = '';
let viewers = 0;

const server = createServer({
  root: __dirname,
  onViewers: (count) => {
    viewers = count;
    stayAwake();
    sendStatus();
  },
});

// The bridge can't run from inside the packed app, so it lies next to it.
const cameraOut = createCameraOut({
  bridge: path.join(app.isPackaged ? process.resourcesPath : __dirname, 'camera/Tenkis-MCTuber-Camera.exe'),
  onChange: () => sendStatus(),
  prepare: lockDown,
});

// A Mac slows down apps that are covered by others. Not this one while somebody watches.
let awake = null;
function stayAwake() {
  if (!MAC || Boolean(viewers) === (awake !== null)) return;
  if (viewers) awake = powerSaveBlocker.start('prevent-app-suspension');
  else {
    powerSaveBlocker.stop(awake);
    awake = null;
  }
}

const settingsFile = () => path.join(app.getPath('userData'), 'ayarlar.json');
const backgroundDir = () => path.join(app.getPath('userData'), 'arka-plan');

function sendStatus() {
  if (!studio || studio.isDestroyed()) return;
  // Our own windows are viewers too, but not what "OBS connected" means.
  studio.webContents.send('status', {
    url: `${origin}/overlay`,
    obs: Math.max(0, viewers - (output ? 1 : 0) - (cameraOut.drawing ? 1 : 0)),
    output: Boolean(output),
    camera: cameraOut.status,
    viewers,
  });
}

function lockDown(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`${origin}/`)) event.preventDefault();
  });
}

function openStudio() {
  studio = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#3a404c' : '#d3d7d2',
    title: NAME,
    icon: ICON,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  lockDown(studio);
  studio.once('ready-to-show', () => studio.show());
  studio.on('closed', () => {
    studio = null;
    app.quit();
  });
  studio.loadURL(`${origin}/`);
}

function toggleOutput(label) {
  if (output) return output.close();
  output = new BrowserWindow({
    width: 960,
    height: 540,
    minWidth: 240,
    minHeight: 180,
    backgroundColor: '#00b140',
    title: `${NAME} - ${String(label).slice(0, 60)}`,
    icon: ICON,
    webPreferences: { backgroundThrottling: false },
  });
  lockDown(output);
  output.on('page-title-updated', (event) => event.preventDefault());
  output.on('closed', () => {
    output = null;
    sendStatus();
  });
  output.loadURL(`${origin}/overlay?pencere=1`);
  sendStatus();
}

async function readSettings() {
  try {
    return JSON.parse(await fs.readFile(settingsFile(), 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.error('Ayarlar okunamadı', err);
      await fs.copyFile(settingsFile(), `${settingsFile()}.bozuk`).catch(() => {});
    }
    return null;
  }
}

// Writes go through a temp file, so a crash can't leave half a settings file.
let saving = Promise.resolve();
function writeSettings(settings) {
  const body = JSON.stringify(settings);
  saving = saving
    .then(async () => {
      const temp = `${settingsFile()}.tmp`;
      await fs.writeFile(temp, body);
      await fs.rename(temp, settingsFile());
    })
    .catch((err) => console.error('Ayarlar kaydedilemedi', err));
  return saving;
}

async function findBackground() {
  const [name] = (await fs.readdir(backgroundDir()).catch(() => [])).sort().reverse();
  server.setBackground(name ? path.join(backgroundDir(), name) : null);
}

const IMAGES = ['png', 'jpg', 'jpeg', 'jfif', 'webp', 'gif', 'avif', 'bmp'];
const VIDEOS = ['mp4', 'webm'];

async function pickBackground(label) {
  const { canceled, filePaths } = await dialog.showOpenDialog(studio, {
    title: String(label),
    properties: ['openFile'],
    filters: [{ name: String(label), extensions: [...IMAGES, ...VIDEOS] }],
  });
  return canceled ? null : useBackground(filePaths[0]);
}

// Downloads a picture or video from an address that was typed in, and keeps it here.
const MOST_BYTES = 300e6;
async function fetchBackground(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  const temp = path.join(app.getPath('temp'), `mctuber-${Date.now()}`);
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
    const [kind, name] = (res.headers.get('content-type') ?? '').split(';')[0].trim().split('/');
    const ext = name === 'jpeg' ? 'jpg' : name;
    if (!res.ok || !(kind === 'image' ? IMAGES : kind === 'video' ? VIDEOS : []).includes(ext)) return null;
    if (Number(res.headers.get('content-length')) > MOST_BYTES) return null;
    const file = `${temp}.${ext}`;
    const out = await fs.open(file, 'w');
    let size = 0;
    try {
      for await (const part of res.body) {
        if ((size += part.length) > MOST_BYTES) return null;
        await out.write(part);
      }
      return await useBackground(file);
    } finally {
      await out.close();
      await fs.rm(file).catch(() => {});
    }
  } catch (err) {
    console.error('background by address failed', err);
    return null;
  }
}

async function useBackground(file) {
  const ext = path.extname(String(file)).slice(1).toLowerCase();
  if (![...IMAGES, ...VIDEOS].includes(ext)) return null;
  // Keep our own copy, so moving the original doesn't break the scene.
  const rev = Date.now();
  await fs.mkdir(backgroundDir(), { recursive: true });
  const target = path.join(backgroundDir(), `${rev}.${ext}`);
  await fs.copyFile(file, target);
  server.setBackground(target);
  await clearBackgrounds(path.basename(target));
  return { type: VIDEOS.includes(ext) ? 'video' : 'image', rev, name: path.basename(file) };
}

// Removes our copies, all but `keep`.
async function clearBackgrounds(keep) {
  for (const name of await fs.readdir(backgroundDir()).catch(() => [])) {
    if (name !== keep) await fs.rm(path.join(backgroundDir(), name)).catch(() => {});
  }
}

async function removeBackground() {
  server.setBackground(null);
  await clearBackgrounds(null);
}

// The names of Minecraft's capes: the list that comes with the app, and newer ones from
// a public list if it can be reached. Asked for when the window of capes is opened.
const CAPE_HASH = /^[0-9a-f]{32,64}$/;
async function listCapes() {
  const { capes } = JSON.parse(await fs.readFile(path.join(__dirname, 'app/capes.json'), 'utf8'));
  const newer = await fetch('https://api.mineskin.org/v2/capes', { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(4000) })
    .then((res) => (res.ok ? res.json() : {}))
    .catch(() => ({}));
  const known = new Set(capes.map(({ hash }) => hash));
  for (const { alias, url } of Array.isArray(newer.capes) ? newer.capes : []) {
    const hash = String(url ?? '').split('/').pop();
    if (typeof alias !== 'string' || !CAPE_HASH.test(hash) || known.has(hash)) continue;
    known.add(hash);
    capes.push({ name: alias.slice(0, 40), hash });
  }
  return capes;
}

// The picture of a cape as a data address, kept for the next time.
async function fetchCape(hash) {
  if (!CAPE_HASH.test(hash)) return null;
  const dir = path.join(app.getPath('userData'), 'pelerinler');
  const file = path.join(dir, `${hash}.png`);
  let png = await fs.readFile(file).catch(() => null);
  if (!png) {
    const res = await fetch(`https://textures.minecraft.net/texture/${hash}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (!res?.ok) return null;
    png = Buffer.from(await res.arrayBuffer());
    if (png.length > 200000 || png.subarray(0, 4).toString('hex') !== '89504e47') return null;
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(file, png);
  }
  return `data:image/png;base64,${png.toString('base64')}`;
}

// The skin of a player, only when a name is typed in.
async function fetchSkin(name) {
  if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) return { error: 'missing' };
  const get = async (url) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (res.status === 204 || res.status === 404) return null;
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    return res;
  };
  try {
    const player = await (await get(`https://api.mojang.com/users/profiles/minecraft/${name}`))?.json();
    const profile = player && (await (await get(`https://sessionserver.mojang.com/session/minecraft/profile/${player.id}`))?.json());
    const property = profile?.properties.find((p) => p.name === 'textures');
    const { SKIN: skin, CAPE: cape } = property ? JSON.parse(Buffer.from(property.value, 'base64').toString()).textures : {};
    if (!skin) return { error: 'missing' };
    const picture = async (url) => {
      const { hostname, pathname } = new URL(url);
      if (hostname !== 'textures.minecraft.net') throw new Error(`unexpected skin address ${hostname}`);
      const png = Buffer.from(await (await get(`https://${hostname}${pathname}`)).arrayBuffer());
      return `data:image/png;base64,${png.toString('base64')}`;
    };
    const png = await picture(skin.url);
    // Without the cape the skin is still worth having.
    return { name: player.name, png, slim: skin.metadata?.model === 'slim', cape: cape ? await picture(cape.url).catch(() => null) : null };
  } catch (err) {
    console.error('skin by name failed', err);
    return { error: 'offline' };
  }
}

// Recordings go to Videos/Tenki's MCTuber, one file at a time.
const videoDir = () => path.join(app.getPath('videos'), NAME);
let recording = null; // { file, handle, webm, size, writing, broken }

async function openRecording(ext) {
  if (!['mp4', 'webm'].includes(ext)) throw new Error('unknown video type');
  await closeRecording();
  await fs.mkdir(videoDir(), { recursive: true });
  const now = new Date();
  const two = (n) => String(n).padStart(2, '0');
  const day = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join('-');
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join('.');
  const file = path.join(videoDir(), `${day} ${time}.${ext}`);
  recording = { file, handle: await fs.open(file, 'wx'), webm: ext === 'webm' ? new WebmFile() : null, size: 0, writing: Promise.resolve(), broken: false };
}

function writeRecording(bytes) {
  const to = recording;
  if (!to) return undefined;
  const part = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  to.writing = to.writing.then(async () => {
    const out = to.webm ? to.webm.add(part) : part;
    await to.handle.writeFile(out);
    to.size += out.length;
  });
  to.writing.catch(() => (to.broken = true));
  return to.writing;
}

// Gives the file, or null if there is nothing in it.
async function closeRecording() {
  const done = recording;
  recording = null;
  if (!done) return null;
  const { file, handle, webm, writing } = done;
  await writing.catch(() => {});
  try {
    const { tail, patches } = webm?.finish(!done.broken) ?? { tail: [], patches: [] };
    if (tail.length) await handle.writeFile(tail);
    for (const { at, bytes } of patches) await handle.write(bytes, 0, bytes.length, at);
  } catch (err) {
    console.error('the end of the recording is missing', err);
  }
  await handle.close();
  if (done.size) return file;
  await fs.rm(file).catch(() => {});
  return null;
}

async function showVideo(name) {
  await fs.mkdir(videoDir(), { recursive: true });
  if (name) shell.showItemInFolder(path.join(videoDir(), path.basename(String(name))));
  else await shell.openPath(videoDir());
}

function handle(channel, action) {
  ipcMain.handle(channel, (event, ...args) => {
    if (event.sender !== studio?.webContents) throw new Error('İzin yok');
    return action(...args);
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!studio) return;
    if (studio.isMinimized()) studio.restore();
    studio.focus();
  });

  app.whenReady().then(async () => {
    // On a Mac, quitting, copying and pasting by key come from the menu. Undo is left out: the
    // face editor has its own.
    Menu.setApplicationMenu(MAC ? Menu.buildFromTemplate([{ role: 'appMenu' }, { label: 'Edit', submenu: ['cut', 'copy', 'paste', 'selectAll'].map((role) => ({ role })) }, { role: 'windowMenu' }]) : null);
    let port;
    try {
      port = await server.listen(PORT);
    } catch (err) {
      dialog.showErrorBox(NAME, err.message);
      return app.quit();
    }
    origin = `http://127.0.0.1:${port}`;

    // Only our own page may use the camera and microphone.
    const allowed = (contents, permission) =>
      contents === studio?.webContents && ['media', 'speaker-selection', 'display-capture'].includes(permission);
    session.defaultSession.setPermissionRequestHandler(async (contents, permission, done, { mediaTypes = [] }) => {
      if (!allowed(contents, permission)) return done(false);
      // A Mac asks the person once for each, and gives a black picture or silence without a yes.
      for (const type of MAC && permission === 'media' ? mediaTypes : []) {
        if (!(await systemPreferences.askForMediaAccess(type === 'video' ? 'camera' : 'microphone'))) return done(false);
      }
      done(true);
    });
    session.defaultSession.setPermissionCheckHandler((contents, permission) => allowed(contents, permission));

    handle('load', readSettings);
    handle('save', writeSettings);
    handle('pick-background', pickBackground);
    handle('use-background', useBackground);
    handle('fetch-background', (address) => fetchBackground(String(address)));
    handle('remove-background', removeBackground);
    handle('toggle-output', toggleOutput);
    handle('change-camera', (order) => cameraOut.change(order === 'remove' ? 'remove' : 'install'));
    handle('camera-size', (size) => cameraOut.setSize(Object(size)));
    handle('list-capes', listCapes);
    handle('fetch-cape', fetchCape);
    handle('fetch-skin', fetchSkin);
    handle('record-open', openRecording);
    handle('record-write', writeRecording);
    handle('record-close', closeRecording);
    handle('show-video', showVideo);
    // Asking for the computer's sound comes with a picture: hand over our own
    // window, never the screen.
    session.defaultSession.setDisplayMediaRequestHandler((request, done) => {
      if (request.frame === studio?.webContents.mainFrame) done({ video: request.frame, audio: 'loopback' });
      else done({});
    });
    handle('status', sendStatus);
    handle('copy', (text) => clipboard.writeText(String(text)));
    ipcMain.on('publish', (event, name, data) => {
      if (event.sender === studio?.webContents && ['skin', 'look', 'pose'].includes(name)) server.publish(name, data);
    });

    await findBackground();
    openStudio();
    if (WINDOWS) cameraOut.start(origin).catch((err) => console.error('camera output failed', err));
  });

  // Settings and a running recording are finished before the app goes away.
  let finished = false;
  app.on('will-quit', (event) => {
    if (finished) return;
    event.preventDefault();
    cameraOut.stop();
    saving.then(closeRecording).finally(() => {
      finished = true;
      server.close();
      // Asked for right here, a second quit is ignored: the first is still ending.
      setImmediate(() => app.quit());
    });
  });
}

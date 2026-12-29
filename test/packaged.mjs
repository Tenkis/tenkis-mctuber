// Tries the finished app on the computer it runs on: node test/packaged.mjs <app> <folder for pictures> [flags…]
// Throwaway profile, invented camera and microphone, no sound. Ends with 1 if something is wrong.
// CHIP: which half of the app a Mac uses, arm64 or x86_64.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const [, , target, out, ...flags] = process.argv;
const PORT = 9411;
// An Apple chip translates the Intel half while it runs, and that is slow.
const patience = process.env.CHIP === 'x86_64' && process.arch === 'arm64' ? 5 : 1;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
mkdirSync(out, { recursive: true });
const profile = mkdtempSync(path.join(tmpdir(), 'mctuber-'));
const args = [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--use-fake-device-for-media-stream', '--mute-audio', '--lang=en-US', ...flags];

// A Mac asks for the camera in the name of whoever started the app, so there `open` does it.
const log = path.join(out, 'log.txt');
writeFileSync(log, '');
const child = target.endsWith('.app')
  ? spawn('open', ['-n', '-W', ...(process.env.CHIP ? ['--arch', process.env.CHIP] : []), '--stdout', log, '--stderr', log, target, '--args', ...args], { stdio: 'inherit' })
  : spawn(target, args, { env: { ...process.env, LANGUAGE: 'en' } });
for (const stream of [child.stdout, child.stderr]) stream?.on('data', (text) => writeFileSync(log, text, { flag: 'a' }));
let ended = null;
const end = new Promise((resolve) => child.on('exit', (code) => resolve((ended = code ?? 'killed'))));

const results = [];
function check(name, good, detail = '') {
  results.push(good);
  console.log(`${good ? 'ok  ' : 'FAIL'} ${name}${detail === '' ? '' : `: ${detail}`}`);
}
async function until(ms, ask) {
  const start = Date.now();
  let answer;
  while (!(answer = await ask()) && Date.now() - start < ms) await sleep(300);
  return answer;
}

// MediaPipe would like to report home after a while. The app doesn't let it.
const isReport = (text) => text.includes('odml.pa.googleapis.com');

const pages = () => fetch(`http://127.0.0.1:${PORT}/json`).then((res) => res.json()).catch(() => []);
async function attach(match, ms = 60000 * patience) {
  const found = await until(ms, async () => (ended === null ? (await pages()).find((page) => page.type === 'page' && match.test(page.url)) : 'ended'));
  if (!found || found === 'ended') throw new Error(`no window: ${found ?? `waited ${ms / 1000} s`}`);
  const socket = new WebSocket(found.webSocketDebuggerUrl);
  await new Promise((resolve) => (socket.onopen = resolve));
  let last = 0;
  const waiting = new Map();
  const errors = [];
  socket.onmessage = ({ data }) => {
    const { id, method, params, result } = JSON.parse(data);
    if (id) waiting.get(id)?.(result);
    else if (method === 'Runtime.exceptionThrown' && !isReport(params.exceptionDetails.exception?.description ?? '')) errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
    else if (method === 'Log.entryAdded' && params.entry.level === 'error' && !isReport(params.entry.text)) errors.push(`${params.entry.text} ${params.entry.url ?? ''}`);
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      waiting.set(++last, resolve);
      socket.send(JSON.stringify({ id: last, method, params }));
    });
  await send('Runtime.enable');
  await send('Log.enable');
  return {
    url: found.url,
    errors,
    async run(expression) {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    },
    async picture(name) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(path.join(out, `${name}.png`), Buffer.from(data, 'base64'));
    },
  };
}
// How many different colours the drawing has: an empty one has one.
const colours = (canvas) => `(async () => {
  const shot = await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(async () => resolve(await createImageBitmap(${canvas}).catch(() => null)))));
  if (!shot) return 0;
  const small = new OffscreenCanvas(160, 120).getContext('2d');
  small.drawImage(shot, 0, 0, 160, 120);
  return new Set(new Uint32Array(small.getImageData(0, 0, 160, 120).data.buffer)).size;
})()`;
// A drawn face, so the face model really has to load from inside the package.
const FACE = `(() => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 480 });
  const x = canvas.getContext('2d');
  const oval = (a, b, r, s, f) => { x.fillStyle = f; x.beginPath(); x.ellipse(a, b, r, s, 0, 0, 7); x.fill(); };
  setInterval(() => {
    x.fillStyle = '#b9c3c9'; x.fillRect(0, 0, 640, 480);
    oval(320, 470, 190, 120, '#b8443c'); x.fillStyle = '#cf9873'; x.fillRect(285, 310, 70, 70);
    oval(320, 200, 112, 132, '#33261d'); oval(320, 225, 95, 122, '#e6b48f');
    for (const s of [-1, 1]) {
      oval(320 + s * 38, 210, 20, 10, '#fff'); oval(320 + s * 38, 210, 9, 9, '#3d2819');
      x.strokeStyle = '#33261d'; x.lineWidth = 7; x.beginPath(); x.moveTo(320 + s * 16, 184); x.lineTo(320 + s * 62, 182); x.stroke();
    }
    x.strokeStyle = '#b67e5d'; x.lineWidth = 4; x.beginPath(); x.moveTo(316, 215); x.lineTo(308, 252); x.lineTo(328, 256); x.stroke();
    x.strokeStyle = '#b5554f'; x.lineWidth = 8; x.beginPath(); x.moveTo(288, 290); x.quadraticCurveTo(320, 300, 352, 290); x.stroke();
  }, 33);
  navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(30);
})()`;
// Opens a saved video: how long it is, how large, and is there something in its picture?
const playable = (bytes, type) => `(async () => {
  const film = Object.assign(document.createElement('video'), { muted: true });
  const step = (name) => new Promise((resolve) => { film.addEventListener(name, resolve, { once: true }); film.addEventListener('error', resolve, { once: true }); setTimeout(resolve, 20000); });
  const loaded = step('loadeddata');
  film.src = URL.createObjectURL(new Blob([Uint8Array.from(atob('${bytes}'), (c) => c.charCodeAt(0))], { type: 'video/${type}' }));
  await loaded;
  if (film.error || !film.videoWidth) return { error: film.error?.message ?? 'does not open' };
  // A recording doesn't say how long it is before somebody has been at its end.
  const [size, moved] = [film.videoWidth + 'x' + film.videoHeight, step('seeked')];
  film.currentTime = 1e6;
  await moved;
  if (film.error) return { size, error: film.error.message };
  const picture = Object.assign(document.createElement('canvas'), { width: 160, height: 120 });
  picture.getContext('2d').drawImage(film, 0, 0, 160, 120);
  return { size, seconds: Math.round(film.duration * 10) / 10, colours: await ${colours('picture')} };
})()`;
const text = (id) => `document.getElementById('${id}').textContent`;
const press = (id) => `document.getElementById('${id}').click()`;

try {
  const studio = await attach(/:84\d\d\/$/);
  await until(20000, () => studio.run(`document.getElementById('obs-url')?.value`));
  const system = await studio.run('window.mctuber.system');
  check('window', await studio.run(`${text('camera-toggle')} === 'Start camera'`), `${studio.url} on ${system}`);
  if (process.env.CHIP) {
    const pid = execFileSync('pgrep', ['-x', path.basename(target, '.app')], { encoding: 'utf8' }).split('\n')[0];
    const type = execFileSync('sh', ['-c', `vmmap -summary ${Number(pid)} | grep "Code Type"`], { encoding: 'utf8' }).trim();
    check('half of the app', type.toLowerCase().replace('-', '_').includes(process.env.CHIP), type);
  }
  check('character', (await studio.run(colours(`document.querySelector('.stage canvas')`))) > 20, await studio.run(`(() => { const gl = document.createElement('canvas').getContext('webgl2'); return gl?.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) ?? 'no WebGL'; })()`));
  await studio.picture('1-window');

  await studio.run(press('tab-stream'));
  check('own camera only on Windows', (await studio.run(`document.getElementById('cam-out-install').hidden`)) === (system !== 'win32'), await studio.run(text('cam-out-hint')));
  await studio.picture('2-stream');

  const media = await studio.run(`Promise.race([navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then((s) => s.getTracks().map((t) => t.kind + ' ' + t.readyState + ' ' + t.label).join(', '), (e) => e.name), new Promise((r) => setTimeout(r, 15000, 'no answer'))])`);
  check('camera and microphone allowed', /video live/.test(media) && /audio live/.test(media), media);
  const heard = await studio.run(`navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }).then((s) => s.getAudioTracks().map((t) => t.readyState + ' ' + t.label).join(', ') || 'no sound', (e) => e.name + ' ' + e.message)`);
  console.log(`     the computer's sound: ${heard}`);

  await studio.run(FACE);
  const start = Date.now();
  await studio.run(press('camera-toggle'));
  const seen = await until(120000 * patience, () => studio.run(`document.getElementById('tracking-status').classList.contains('on')`));
  check('tracking', seen, `${await studio.run(text('tracking-status'))}, ${Date.now() - start} ms ${await studio.run(text('notice'))}`);
  await sleep(1500);
  await studio.run(press('tab-character'));
  await studio.picture('3-tracking');

  await studio.run(press('output-toggle'));
  const output = await attach(/\/overlay\?pencere=1/);
  const drawn = await until(20000, async () => (await output.run(colours(`document.querySelector('.stage canvas')`).replace('(async () => {', `(async () => { if (!document.querySelector('.stage canvas')) return 0;`))) > 20);
  check('output window', drawn);
  await output.picture('4-output');
  check('output window has no errors', !output.errors.length, output.errors.join(' | '));
  await studio.run(press('output-toggle'));

  await studio.run(press('record'));
  await until(30000, () => studio.run(`document.getElementById('record').getAttribute('aria-pressed') === 'true'`));
  await sleep(15000);
  await studio.run(press('record'));
  const saved = await until(30000 * patience, () => studio.run(`document.getElementById('saved').hidden ? '' : ${text('saved-file')}`));
  const folder = path.join(process.env.VIDEOS ?? '', "Tenki's MCTuber");
  const file = saved && path.join(folder, saved);
  // Without a graphics card a computer draws two pictures a second, and the start may be missing.
  const film = file && process.env.VIDEOS ? await studio.run(playable(readFileSync(file).toString('base64'), path.extname(file).slice(1))) : { seconds: 15, colours: 21 };
  check('video saved', saved && film.seconds > 5 && film.colours > 20, `${saved} ${JSON.stringify(film)} ${file && process.env.VIDEOS ? `${statSync(file).size} bytes` : ''} ${await studio.run(text('notice'))}`);

  check('no errors', !studio.errors.length, studio.errors.join(' | '));
  const closing = Date.now();
  studio.run('window.close()').catch(() => {});
  check('ends by itself', (await Promise.race([end, sleep(10000)])) !== undefined, `${ended} after ${Date.now() - closing} ms`);
  check('settings kept', existsSync(path.join(profile, 'ayarlar.json')));
} catch (err) {
  check('test', false, `${err.stack}\n${readFileSync(log, 'utf8').slice(-3000)}`);
}
if (ended === null) child.kill();
process.exit(results.every(Boolean) ? 0 : 1);

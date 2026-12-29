// The character as a camera of its own, for OBS, Discord and whatever else has a camera list.
// Windows only: a Mac wants a signed system extension for it, Linux a kernel module.
// camera/bridge.cs talks to the camera. While a program has it open, a page nobody sees draws
// the character, and every picture of it goes to the bridge. Otherwise nothing is drawn.
const { BrowserWindow } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');

const IDLE = 3000; // how long to keep drawing after the last one stopped watching, in ms
const AGAIN = 2000; // before the bridge is started again

function createCameraOut({ bridge, onChange, prepare }) {
  let state = 'none'; // or 'ours', or 'other': another program brought the same camera along
  let name = '';
  let watching = 0; // programs, or -1: one runs as administrator and can't be reached
  let origin = '';
  let child = null;
  let page = null;
  let rest = 0;
  let size = { width: 1920, height: 1080, fps: 60 };

  const run = (order) =>
    new Promise((resolve) => {
      const once = spawn(bridge, [order], { windowsHide: true });
      let said = '';
      once.stdout.setEncoding('utf8').on('data', (text) => (said += text));
      once.on('error', (err) => {
        console.error('camera bridge failed', err);
        resolve({ code: 1, said });
      });
      once.on('close', (code) => resolve({ code, said }));
    });

  async function look() {
    const { said } = await run('state');
    [state = 'none', name = ''] = said.trimEnd().split('\t');
    state ||= 'none';
    if (state === 'none') stop();
    else serve();
    onChange();
  }

  function serve() {
    if (child) return;
    const mine = (child = spawn(bridge, ['serve'], { windowsHide: true }));
    // It ends when the app does, also in the middle of a picture.
    mine.stdin.on('error', () => {});
    mine.on('error', (err) => console.error('camera bridge failed', err));
    let line = '';
    mine.stdout.setEncoding('utf8').on('data', (text) => {
      const lines = (line + text).split('\n');
      line = lines.pop();
      if (!lines.length || child !== mine) return;
      watching = Number(lines.at(-1));
      watch();
      onChange();
    });
    mine.on('close', () => {
      if (child !== mine) return;
      child = null;
      watching = 0;
      watch();
      onChange();
      setTimeout(() => state !== 'none' && serve(), AGAIN); // it wasn't told to end
    });
  }

  function stop() {
    state = 'none';
    const ending = child;
    child = null;
    watching = 0;
    ending?.stdin.end();
    close();
  }

  function watch() {
    clearTimeout(rest);
    if (watching > 0) open();
    else rest = setTimeout(close, IDLE);
  }

  function close() {
    clearTimeout(rest);
    const old = page;
    page = null;
    old?.destroy();
  }

  function open() {
    if (page) return;
    const { width, height } = size;
    // Windows keeps a window inside the screen, so it is half the size and drawn twice as fine.
    const mine = (page = new BrowserWindow({
      width: width / 2,
      height: height / 2,
      useContentSize: true,
      show: false,
      frame: false,
      transparent: true,
      webPreferences: { offscreen: { deviceScaleFactor: 2 }, backgroundThrottling: false },
    }));
    prepare(mine);
    const { webContents } = mine;
    webContents.setFrameRate(size.fps);
    const header = Buffer.alloc(16);
    header.write('MCT1');
    let busy = false;
    let late = false;
    webContents.on('paint', (_event, _dirty, image) => {
      if (page !== mine || !child) return;
      // The bridge is still taking the one before: the next picture will do.
      if (busy) return void (late = true);
      const now = image.getSize();
      if (now.width < 4 || now.height < 4) return;
      busy = true;
      header.writeInt32LE(now.width, 4);
      header.writeInt32LE(now.height, 8);
      child.stdin.write(Buffer.from(header));
      child.stdin.write(image.toBitmap(), () => {
        busy = false;
        if (late && page === mine) webContents.invalidate();
        late = false;
      });
    });
    mine.on('closed', () => {
      if (page === mine) page = null;
    });
    mine.loadURL(`${origin}/overlay?kamera=1`);
  }

  return {
    start(address) {
      origin = address;
      return look();
    },
    // Both ask Windows for the administrator's yes. Tells how it went: done, refused or failed.
    async change(order) {
      if (order === 'remove') stop();
      const { code } = await run(order);
      await look();
      return ['done', 'failed', 'refused'][code] ?? 'failed';
    },
    setSize({ height, fps }) {
      const next = { height: height === 720 ? 720 : 1080, fps: Math.min(60, Math.max(1, Math.round(fps) || 60)) };
      next.width = (next.height * 16) / 9;
      const other = next.height !== size.height;
      size = next;
      if (!page) return;
      if (other) {
        close();
        watch();
      } else page.webContents.setFrameRate(size.fps);
    },
    get status() {
      return { state, name, watching };
    },
    get drawing() {
      return Boolean(page);
    },
    stop,
  };
}

module.exports = { createCameraOut };

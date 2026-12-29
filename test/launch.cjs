// Starts the real app for tests: throwaway profile, windows kept off the screen.
// GET http://127.0.0.1:<MCTUBER_CONTROL>/close or /minimize drives the main window,
// /copied tells what the app put on the clipboard. The real one is left alone.
// Windows gets no camera either: MCTUBER_CAMERA says whether it has one (none, ours, other,
// or refused: none, and the permission isn't given).
const { app, BrowserWindow, clipboard } = require('electron');
const processes = require('node:child_process');
const { EventEmitter } = require('node:events');
const http = require('node:http');
const path = require('node:path');
const { PassThrough } = require('node:stream');
// A failing test ends quietly instead of opening an error window.
process.on('uncaughtException', (err) => {
  console.error(err);
  app.exit(1);
});
let cameraState = process.env.MCTUBER_CAMERA ?? 'none';
const { spawn } = processes;
processes.spawn = (file, [order], ...rest) => {
  if (order === 'serve') return spawn(file, [order], ...rest);
  const fake = Object.assign(new EventEmitter(), { stdout: new PassThrough() });
  setTimeout(() => {
    const refused = cameraState === 'refused';
    if (order !== 'state' && !refused) cameraState = order === 'install' ? 'ours' : 'none';
    fake.stdout.end(order === 'state' ? `${refused ? 'none' : cameraState}\t${{ ours: "Tenki's MCTuber", other: 'Unity Video Capture' }[cameraState] ?? ''}\n` : '');
    fake.stdout.on('end', () => setImmediate(() => fake.emit('close', order !== 'state' && refused ? 2 : 0)));
  }, 50);
  return fake;
};
let copied = '';
clipboard.writeText = (text) => (copied = text);
app.setPath('userData', process.env.MCTUBER_PROFILE);
app.setPath('videos', process.env.MCTUBER_PROFILE);
app.on('browser-window-created', (_event, win) => {
  // Saved files go to the throwaway profile, without asking.
  if (!win.webContents.session.listenerCount('will-download')) {
    win.webContents.session.on('will-download', (_e, item) => item.setSavePath(path.join(process.env.MCTUBER_PROFILE, item.getFilename())));
  }
  win.setPosition(-6000, 0);
  win.show = () => win.showInactive();
});
http
  .createServer((req, res) => {
    res.end(req.url === '/copied' ? copied : 'ok');
    const main = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('/overlay'));
    if (['close', 'minimize', 'restore'].includes(req.url.slice(1))) main?.[req.url.slice(1)]();
  })
  .listen(Number(process.env.MCTUBER_CONTROL), '127.0.0.1');
require('../main.js');

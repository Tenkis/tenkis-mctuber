// For the test branch only: does the app hear a tone that another program plays?
// node test/sound-probe.mjs <app> <command that plays tone.wav> [flags…]
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const [, , target, playing, ...flags] = process.argv;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rate = 48000;
const wav = Buffer.alloc(44 + rate * 2 * 60);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
for (let i = 0; i < rate * 60; i++) wav.writeInt16LE(Math.round(9000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
writeFileSync('tone.wav', wav);
const player = spawn(playing, ['tone.wav'], { stdio: 'inherit' });
player.on('exit', (code) => console.log(`${playing} ended with ${code}`));

const profile = mkdtempSync(path.join(tmpdir(), 'mctuber-'));
const args = [`--user-data-dir=${profile}`, '--remote-debugging-port=9422', ...flags];
const child = target.endsWith('.app') ? spawn('open', ['-n', '-W', target, '--args', ...args]) : spawn(target, args);
let page;
for (let i = 0; i < 80 && !page; i++) {
  await sleep(500);
  page = (await fetch('http://127.0.0.1:9422/json').then((res) => res.json()).catch(() => [])).find(({ type, url }) => type === 'page' && /:84\d\d\/$/.test(url));
}
if (!page) throw new Error('no window');
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve) => (socket.onopen = resolve));
await sleep(3000);
const answer = new Promise((resolve) => (socket.onmessage = ({ data }) => resolve(JSON.parse(data).result)));
socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { awaitPromise: true, returnByValue: true, userGesture: true, expression: `(async () => {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, autoGainControl: false, noiseSuppression: false } });
  const tracks = stream.getTracks().map((t) => t.kind + ' ' + t.readyState + ' ' + t.label).join(', ');
  if (!stream.getAudioTracks().length) return tracks + ' : no sound track';
  const context = new AudioContext();
  const ear = context.createAnalyser();
  context.createMediaStreamSource(stream).connect(ear);
  let loudest = 0;
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const wave = new Float32Array(ear.fftSize);
    ear.getFloatTimeDomainData(wave);
    loudest = Math.max(loudest, ...wave.map(Math.abs));
  }
  return tracks + ' : loudest ' + loudest.toFixed(4) + (loudest > 0.01 ? ' HEARD' : ' SILENT') + ', muted ' + stream.getAudioTracks()[0].muted;
})().catch((e) => e.name + ': ' + e.message)` } }));
const result = await Promise.race([answer, sleep(30000)]);
console.log(`RESULT ${JSON.stringify(result?.result?.value ?? result ?? 'no answer')}`);
player.kill();
child.kill();
process.exit(0);

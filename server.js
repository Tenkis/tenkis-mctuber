// Local web server: serves the app's own files and streams the avatar to OBS.
// Listens on this computer only.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
].join('; ');

function createServer({ root, onViewers = () => {} }) {
  const mounts = [
    ['/vendor/three/', path.join(root, 'node_modules/three/build')],
    ['/vendor/mp/', path.join(root, 'node_modules/@mediapipe/tasks-vision')],
    ['/models/', path.join(root, 'models')],
    ['/', path.join(root, 'app')],
  ];
  const pages = { '/': '/studio.html', '/overlay': '/overlay.html' };
  const viewers = new Set();
  const last = new Map(); // newest message per event, replayed to new viewers
  let background = null;

  function sendFile(req, res, file) {
    fs.stat(file, (err, info) => {
      if (err || !info.isFile()) return res.writeHead(404).end();
      const headers = {
        'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
        'Content-Security-Policy': CSP,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-cache',
        'Accept-Ranges': 'bytes',
      };
      // Videos seek and loop with range requests.
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
      let start = 0;
      let end = info.size - 1;
      let status = 200;
      if (range && (range[1] || range[2])) {
        start = range[1] ? Number(range[1]) : Math.max(0, info.size - Number(range[2]));
        if (range[1] && range[2]) end = Math.min(end, Number(range[2]));
        if (start > end) return res.writeHead(416, { 'Content-Range': `bytes */${info.size}` }).end();
        status = 206;
        headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`;
      }
      headers['Content-Length'] = info.size === 0 ? 0 : end - start + 1;
      res.writeHead(status, headers);
      if (req.method === 'HEAD' || info.size === 0) return res.end();
      const stream = fs.createReadStream(file, { start, end });
      stream.on('error', () => res.destroy());
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    });
  }

  function openStream(req, res) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    for (const [event, body] of last) res.write(`event: ${event}\ndata: ${body}\n\n`);
    viewers.add(res);
    onViewers(viewers.size);
    res.on('close', () => {
      viewers.delete(res);
      onViewers(viewers.size);
    });
  }

  const server = http.createServer((req, res) => {
    // A web page elsewhere must not reach us through a DNS trick.
    const { port } = server.address();
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) return res.writeHead(403).end();
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();

    let url;
    try {
      url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch {
      return res.writeHead(400).end();
    }
    if (url === '/events') return openStream(req, res);
    if (url === '/media/background') return background ? sendFile(req, res, background) : res.writeHead(404).end();
    url = pages[url] ?? url;

    for (const [prefix, dir] of mounts) {
      if (!url.startsWith(prefix)) continue;
      const file = path.join(dir, url.slice(prefix.length));
      if (!file.startsWith(dir + path.sep)) return res.writeHead(403).end();
      return sendFile(req, res, file);
    }
    res.writeHead(404).end();
  });

  return {
    async listen(port, attempts = 10) {
      for (let i = 0; i < attempts; i++) {
        try {
          await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(port ? port + i : 0, '127.0.0.1', () => {
              server.off('error', reject);
              resolve();
            });
          });
          return server.address().port;
        } catch (err) {
          if (err.code !== 'EADDRINUSE') throw err;
        }
      }
      throw new Error(`Ports ${port}-${port + attempts - 1} are all in use.`);
    },
    publish(event, data) {
      const body = JSON.stringify(data);
      last.set(event, body);
      for (const res of viewers) {
        // A stalled viewer skips poses instead of piling them up in memory.
        if (event === 'pose' && res.writableLength > 65536) continue;
        res.write(`event: ${event}\ndata: ${body}\n\n`);
      }
    },
    setBackground(file) {
      background = file;
    },
    close() {
      for (const res of viewers) res.destroy();
      server.close();
    },
  };
}

module.exports = { createServer };

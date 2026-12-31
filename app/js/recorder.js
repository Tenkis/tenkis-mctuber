// Records the scene to a video file: background, character and sound together.
import { Stage } from './stage.js';

const SHAPES = { wide: [1920, 1080], tall: [1080, 1920] };
const WITH_BACKGROUND = ['video/mp4;codecs=avc1.64002A,mp4a.40.2', 'video/mp4;codecs=avc1.64002A,opus', 'video/webm;codecs=vp9,opus', 'video/webm'];
const SEE_THROUGH = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus'];

// Like CSS object-fit, `spill` pixels larger on every side.
function drawPicture(ctx, media, fit, spill) {
  const [width, height] = [ctx.canvas.width + 2 * spill, ctx.canvas.height + 2 * spill];
  const [w, h] = [media.videoWidth || media.naturalWidth, media.videoHeight || media.naturalHeight];
  if (!w || !h) return;
  if (fit === 'tile' && media.tagName === 'IMG') {
    ctx.fillStyle = ctx.createPattern(media, 'repeat');
    return ctx.fillRect(0, 0, width, height);
  }
  const both = [width / w, height / h];
  const [sx, sy] = fit === 'fill' ? both : [0, 0].fill({ contain: Math.min(...both), cover: Math.max(...both) }[fit] ?? 1);
  ctx.drawImage(media, (width - w * sx) / 2 - spill, (height - h * sy) / 2 - spill, w * sx, h * sy);
}

export class Recorder {
  // `file` has open(ext), write(bytes) and close(), each returning a promise.
  constructor(file) {
    this.file = file;
    this.running = false;
  }

  get seconds() {
    return this.running ? (performance.now() - this.startedAt) / 1000 : 0;
  }

  // Its own stage, so the video has the same size whatever the window does.
  async start({ shape, look, skin, frame, fast, sounds }) {
    const [width, height] = SHAPES[shape].map((n) => (fast ? (n * 2) / 3 : n));
    this.host = Object.assign(document.createElement('div'), { className: 'stage' });
    this.host.style.cssText = `position:fixed;left:-9999px;top:0;width:${width / devicePixelRatio}px;height:${height / devicePixelRatio}px`;
    document.body.append(this.host);
    this.stage = new Stage(this.host, 'studio');
    this.setLook(look);
    this.stage.setFrame(frame);
    await this.stage.setSkin(skin);

    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const ctx = canvas.getContext('2d');
    this.stage.onDraw = () => {
      ctx.clearRect(0, 0, width, height);
      const { backdrop, figure } = this.stage.filters(height);
      ctx.filter = backdrop;
      const { backgroundColor } = this.stage.backdrop.style;
      if (backgroundColor) {
        ctx.fillStyle = backgroundColor;
        ctx.fillRect(0, 0, width, height);
      }
      if (this.stage.backdrop.firstChild) {
        const { fit, spill, filter } = this.stage.picture(height);
        ctx.filter = [filter, backdrop].filter((f) => f && f !== 'none').join(' ') || 'none';
        drawPicture(ctx, this.stage.backdrop.firstChild, fit, spill);
      }
      ctx.filter = figure;
      ctx.drawImage(this.stage.canvas, 0, 0, width, height);
      ctx.filter = 'none';
    };

    const video = canvas.captureStream(fast ? 30 : 60);
    const mimeType = (look.bg.type === 'none' ? SEE_THROUGH : WITH_BACKGROUND).find((m) => MediaRecorder.isTypeSupported(m));
    const media = new MediaRecorder(new MediaStream([...video.getVideoTracks(), ...this.#mix(sounds)]), {
      mimeType,
      videoBitsPerSecond: fast ? 6e6 : 14e6,
      audioBitsPerSecond: 192e3,
    });
    this.media = media;
    await this.file.open(mimeType.includes('mp4') ? 'mp4' : 'webm');
    // Written piece by piece, so a crash costs a second and not the whole video.
    // `stopped` fails as soon as nothing more can be recorded, and `cut` says why.
    this.writing = Promise.resolve();
    this.cut = null;
    this.stopped = new Promise((resolve, reject) => {
      const end = (why, err) => {
        console.warn('the recording ends early:', err.message);
        this.cut ??= why;
        reject(err);
      };
      media.onstop = resolve;
      media.onerror = (e) => end('Graphics', e.error);
      media.ondataavailable = ({ data }) => {
        if (!data.size || this.cut) return;
        this.writing = this.writing.then(async () => this.file.write(new Uint8Array(await data.arrayBuffer())));
        this.writing.catch((err) => end('Disk', err));
      };
      // MP4 describes its pictures once, and those made by a driver that started anew are different.
      if (mimeType.includes('mp4')) this.stage.onLost = () => end('Graphics', new Error('the graphics driver started anew'));
    });
    this.stopped.catch(() => {});
    media.start(1000);
    this.startedAt = performance.now();
    this.running = true;
  }

  // Microphone and computer sound become one track: players only play the first.
  #mix(sounds) {
    if (!sounds.length) return [];
    this.audio = new AudioContext();
    const out = this.audio.createMediaStreamDestination();
    for (const stream of sounds) this.audio.createMediaStreamSource(stream).connect(out);
    return out.stream.getAudioTracks();
  }

  // Full resolution, whatever the preview uses.
  setLook(look) {
    this.stage?.setLook({ ...look, scale: 1 });
  }

  setSkin(skin) {
    this.stage?.setSkin(skin);
  }

  setFrame(frame) {
    this.stage?.setFrame(frame);
  }

  // Resolves to { file: path of what was saved, or null, cut: 'Disk', 'Graphics' or null }.
  async stop() {
    this.running = false;
    try {
      if (this.media?.state === 'recording') {
        this.media.stop();
        await this.stopped;
      }
      await this.writing;
    } catch {
      // `cut` says it
    } finally {
      this.stage?.dispose();
      this.host?.remove();
      this.audio?.close();
      this.stage = this.host = this.audio = this.media = null;
    }
    return { file: await this.file.close(), cut: this.cut };
  }
}

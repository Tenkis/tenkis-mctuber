// The recorded video: opens a file, plays it, and lends its sound to the recorder.
export class Player {
  constructor(video) {
    this.video = video;
    this.loop = true;
    this.onEnd = () => {};
    video.addEventListener('ended', () => {
      if (!this.onEnd() && this.loop) this.restart().then(() => this.play());
    });
  }

  get open() {
    return Boolean(this.url);
  }

  async load(file) {
    this.close();
    this.url = URL.createObjectURL(file);
    try {
      await new Promise((resolve, reject) => {
        this.video.onloadeddata = resolve;
        this.video.onerror = () => reject(this.video.error);
        this.video.src = this.url;
      });
      // A sound file, or a video this computer can only play the sound of.
      if (!this.video.videoWidth) throw new Error('no picture in this file');
      if (this.video.duration === Infinity) await this.#measure();
    } catch (err) {
      this.close();
      throw err;
    }
  }

  close() {
    if (!this.url) return;
    this.video.onloadeddata = this.video.onerror = null;
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    URL.revokeObjectURL(this.url);
    this.url = null;
  }

  play() {
    this.#wire();
    return this.video.play().catch((err) => console.info('video did not play:', err.message));
  }

  toggle() {
    if (this.video.paused) this.play();
    else this.video.pause();
  }

  // Some videos don't say how long they are, such as those a browser recorded. Going to
  // the end tells.
  async #measure() {
    await new Promise((resolve) => {
      this.video.addEventListener('durationchange', resolve, { once: true });
      setTimeout(resolve, 5000);
      this.video.currentTime = 1e7;
    });
    await this.restart();
  }

  // `part`: 0 is the beginning, 1 the end.
  goTo(part) {
    const { duration } = this.video;
    if (Number.isFinite(duration)) this.video.currentTime = part * duration;
  }

  // Resolves once the first picture is there.
  restart() {
    return new Promise((resolve) => {
      this.video.addEventListener('seeked', resolve, { once: true });
      this.video.currentTime = 0;
    });
  }

  // Sound goes to the speakers and, as a stream, to whoever records.
  #wire() {
    if (this.context) return this.context.resume();
    this.context = new AudioContext();
    this.gain = new GainNode(this.context, { gain: this.sound === false ? 0 : 1 });
    const out = this.context.createMediaStreamDestination();
    this.context.createMediaElementSource(this.video).connect(this.gain);
    this.gain.connect(this.context.destination);
    this.gain.connect(out);
    this.stream = out.stream;
  }

  setSound(on) {
    this.sound = on;
    if (this.gain) this.gain.gain.value = on ? 1 : 0;
  }
}

// Where in the picture a click on a letterboxed video lands, from 0 to 1.
export function pointInVideo(video, box, clientX, clientY, mirrored) {
  const scale = Math.min(box.width / video.videoWidth, box.height / video.videoHeight);
  const [w, h] = [video.videoWidth * scale, video.videoHeight * scale];
  const x = (clientX - box.left - (box.width - w) / 2) / w;
  const y = (clientY - box.top - (box.height - h) / 2) / h;
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? [mirrored ? 1 - x : x, y] : null;
}

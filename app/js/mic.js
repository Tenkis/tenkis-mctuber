// Microphone loudness -> mouth level.
import { Mouth } from './mouth.js';

export class Mic {
  constructor() {
    this.db = -100;
    this.mouth = new Mouth();
  }

  get running() {
    return Boolean(this.stream);
  }

  async start(deviceId, noiseSuppression) {
    this.stop();
    const turn = (this.turn = (this.turn ?? 0) + 1);
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, autoGainControl: false, noiseSuppression },
    });
    if (turn !== this.turn) return stream.getTracks().forEach((t) => t.stop());
    this.stream = stream;
    stream.getAudioTracks()[0].addEventListener('ended', () => {
      if (this.stream !== stream) return;
      this.stop();
      this.onLost?.();
    });
    this.context = new AudioContext();
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 1024;
    this.samples = new Float32Array(this.analyser.fftSize);
    this.context.createMediaStreamSource(stream).connect(this.analyser);
    await this.context.resume();
  }

  stop() {
    this.turn = (this.turn ?? 0) + 1;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.context?.close();
    this.stream = this.context = this.analyser = null;
    this.db = -100;
    this.mouth.reset();
  }

  // How far a mouth opens at this loudness, 0..1.
  open(talkAt, loudAt) {
    return Math.max(0, Math.min(1, (this.db - talkAt) / Math.max(12, (loudAt - talkAt) * 1.5)));
  }

  // Call once per frame. Thresholds are in dB (0 is the loudest possible). `hold`
  // milliseconds keep the mouth from fluttering inside a syllable. Gives null while
  // the microphone is off. `boost`: dB on top, for a quiet microphone.
  update(now, talkAt, loudAt, hold, boost = 0) {
    if (!this.analyser) return null;
    this.analyser.getFloatTimeDomainData(this.samples);
    let sum = 0;
    for (const s of this.samples) sum += s * s;
    this.db = Math.max(-100, Math.min(0, 10 * Math.log10(sum / this.samples.length + 1e-10) + boost));
    return this.mouth.next(now, this.db, talkAt, Math.max(loudAt, talkAt + 1), { slack: 4, hold, talkWait: 20 });
  }
}

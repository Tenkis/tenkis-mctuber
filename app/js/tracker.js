// Webcam in, face and arm targets out. Everything runs on this computer.
import { FaceLandmarker, FilesetResolver, HandLandmarker, PoseLandmarker } from '/vendor/mp/vision_bundle.mjs';
import { Ahead, Facing, Patience } from './facing.js';
import { Focus, HeadWindow, squareAroundHead } from './focus.js';
import { Hop } from './hop.js';
import { Lean } from './lean.js';
import { OneEuro, tuning } from './motion.js';
import { Known, spotOf, steadyWidth, VIEW, Walk, widthAt } from './place.js';
import { PACE, Pace, Raised } from './pace.js';
import { borrows, elbowShows, isThere, isThing, pairHands, Sight, wristAtHand } from './hands.js';
import { BONES as LONG, rayOf, Reach } from './reach.js';
import { coveredBy, expression, faceShape, Lips } from './signs.js';
import {
  addScaled, basisToQ, bodyBases, clamp, eyeClosedness, headFromMatrix, headFromPoints, length,
  lerp, normalize, palmBend, qAngle, qConj, qFromYPR, qMul, qSlerp, qToYPR, smoothstep, solveLimb, spineOf,
  sub, toAvatarSpace, toLocal, torsoBasis,
} from './solver.js';
import { Shrug } from './shrug.js';
import { Stance } from './stance.js';
import { headIn, onHead, palmFrom, Rests, touches } from './touch.js';

// MediaPipe body point numbers, from the person's own left and right.
const BODY = {
  left: { ear: 7, shoulder: 11, elbow: 13, wrist: 15, pinky: 17, index: 19, hip: 23, knee: 25, ankle: 27, heel: 29, toe: 31 },
  right: { ear: 8, shoulder: 12, elbow: 14, wrist: 16, pinky: 18, index: 20, hip: 24, knee: 26, ankle: 28, heel: 30, toe: 32 },
};
const NOSE = 0;
const NOD = 6; // radians of looking down per shoulder width that the nose sinks
const DEEP = 0.35; // how much a change of depth alone may hurry the smoothing
const SLOW = 34; // milliseconds for one picture: more, and the models take turns
const HEAD = 0.88; // how sure the body model is of nose and ears, at least, when there really is a head
const LEAP = 0.6; // radians: no head turns that far from one picture to the next
const { left, right } = BODY;
const BONES = [
  [left.shoulder, right.shoulder], [left.hip, right.hip],
  ...[left, right].flatMap((s) => [[s.shoulder, s.elbow], [s.elbow, s.wrist], [s.shoulder, s.hip], [s.hip, s.knee], [s.knee, s.ankle], [s.heel, s.toe]]),
];
const linesOf = (parts) => parts.flatMap((part) => FaceLandmarker[`FACE_LANDMARKS_${part}`].map(({ start, end }) => [start, end]));
const FEATURES = linesOf(['FACE_OVAL', 'LEFT_EYE', 'RIGHT_EYE', 'LEFT_EYEBROW', 'RIGHT_EYEBROW', 'LEFT_IRIS', 'RIGHT_IRIS', 'LIPS']);
const MESH = linesOf(['TESSELATION']);
const ARMS = /^(upper|fore|palm)/;

// Directions as the camera sees them.
const CAMERA = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const HANGING = solveLimb([0, -1, 0], [0, -1, 0], { fold: -1 });

// A spine that leans aside as measured, and neither forward nor back.
const upended = ([x, y]) => [x / (Math.hypot(x, y) || 1), y / (Math.hypot(x, y) || 1), 0];
const emptyPicture = () => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 36 });
  canvas.getContext('2d').fillRect(0, 0, 64, 36);
  return canvas;
};

const faceHeight = (points, aspect) => Math.hypot((points[10].x - points[152].x) * aspect, points[10].y - points[152].y);

export class Tracker {
  constructor(rig, options) {
    this.rig = rig;
    this.options = options; // the live settings object
    this.camera = Object.assign(document.createElement('video'), { muted: true, playsInline: true });
    this.video = this.camera; // or a recorded video
    this.focus = null; // only for recorded videos
    this.models = {};
    this.stale = false; // some models are gone and have to be made again
    this.tune = tuning(0.5);
    this.running = false;
    this.neutralBlink = 0;
    this.fps = 0;
    this.#resetFilters();
  }

  #freshFilters() {
    // Filters are made on first use: this.filters.<name>
    this.filters = new Proxy({}, { get: (all, name) => (all[name] ??= new OneEuro()) });
  }

  #resetFilters() {
    this.#freshFilters();
    this.facing = new Facing();
    this.patience = new Patience();
    this.towards = new Reach();
    this.pace = new Pace();
    this.raised = new Raised();
    this.rests = new Rests();
    this.palms = {};
    this.shrug = new Shrug();
    this.stance = new Stance();
    this.lean = new Lean();
    this.floor = null;
    this.footings = [];
    this.bodySize = null;
    this.torsoLong = null; // in shoulder widths
    this.sizedAt = null; // from how far away sizes are compared, in metres
    this.walk = new Walk();
    this.known = new Known();
    this.stranger = null; // since when a body is in view that nobody knows
    this.broad = null; // the shoulders, in metres
    this.far = this.spot = null; // how far away somebody is, in metres
    this.legAt = { L: -1e9, R: -1e9 }; // when each leg was last in view
    this.grasped = { L: -1e9, R: -1e9 }; // and each hand, by the hand model
    this.glimpsedAt = -1e9;
    this.provenAt = -1e9; // when a face showed that this is a person
    this.standsAt = -1e9; // when hips were last in view, so that this is somebody standing
    this.earsToFace = this.earsTurn = null;
    this.ahead = new Ahead();
    this.faceTurn = null;
    this.faceAt = 0; // not seen yet
    this.openTurn = this.faceTall = null; // with no hand in front of it
    this.coveredAt = -Infinity;
    this.leaning = 0;
    this.earsLevel = null; // how the head tilts sideways, by the ears in the picture
    this.nod = this.nodAhead = null; // the nose above the ears, in shoulder widths
    this.near = false;
    this.gaze = 0;
    this.hidden = {};
    this.sight = new Sight();
    this.glances = 0;
    this.hands = this.paired = null;
    this.handsAt = this.wristsAt = -1e9;
    this.lips = new Lips();
    this.hop = new Hop();
    this.leaps = 0;
    this.costs = { face: 8, pose: 8, hands: 8 };
  }

  // Everything measured in metres shares one filter setting.
  #steady(name, values, now, deep) {
    return this.filters[name].tune(ARMS.test(name) ? this.tune.arm : this.tune.limb).next(values, now, deep);
  }

  async #load(name, Task, file, extra) {
    this.models[name] ??= await this.#create(Task, file, extra);
  }

  async #create(Task, file, extra) {
    this.fileset ??= await FilesetResolver.forVisionTasks('/vendor/mp/wasm');
    const create = async (delegate) => {
      const canvas = new OffscreenCanvas(1, 1);
      let model = null;
      let lost = false;
      canvas.addEventListener('webglcontextlost', () => {
        lost = true;
        if (model) this.#drop(model);
      });
      model = await Task.createFromOptions(this.fileset, {
        baseOptions: { modelAssetPath: `/models/${file}`, delegate },
        canvas,
        runningMode: 'VIDEO',
        ...extra,
      });
      if (lost) throw new Error('the graphics driver started anew');
      return model;
    };
    return create('GPU').catch((err) => {
      console.warn(`${file}: no GPU, using the processor`, err);
      return create('CPU');
    });
  }

  // The graphics driver started anew: it crashed, or was updated. A model made before that
  // finds nothing any more and doesn't say so.
  #drop(model) {
    const name = Object.keys(this.models).find((key) => this.models[key] === model);
    if (name) delete this.models[name];
    else if (this.people === model) this.people = null;
    else return; // not in use any more
    this.stale = true;
    try {
      model.close();
    } catch (err) {
      console.info('a lost model did not close:', err.message);
    }
  }

  // Arms and body have a light model as well, for slow computers. It can be changed
  // while the camera runs: the old one works until the new one is ready.
  async #loadPose() {
    const wanted = () => (this.options.armModel === 'lite' ? 'lite' : 'full');
    const kind = wanted();
    if (this.models.pose && this.poseKind === kind) return;
    const model = await this.#create(PoseLandmarker, `pose_landmarker_${kind}.task`, {});
    // Changed back meanwhile, or somebody else was quicker.
    if (kind !== wanted() || (this.models.pose && this.poseKind === kind)) return model.close();
    this.models.pose?.close();
    this.models.pose = model;
    this.poseKind = kind;
  }

  // One after the other, so that none is made twice.
  loadModels() {
    const before = this.loading ?? Promise.resolve();
    return (this.loading = before.catch(() => {}).then(() => this.#loadMissing()));
  }

  async #loadMissing() {
    this.stale = false;
    await this.#load('face', FaceLandmarker, 'face_landmarker.task', {
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
      // A little less than usual: keeps hold of a face that turns far aside.
      minFacePresenceConfidence: 0.4,
      minTrackingConfidence: 0.4,
    });
    if (!this.options.armTracking && !this.options.bodyTracking) return;
    await this.#loadPose();
    if (this.options.armTracking && !this.options.fast) await this.#load('hands', HandLandmarker, 'hand_landmarker.task', { numHands: 2 });
  }

  // `asIs`: OBS squeezes its picture into any size asked for, so ask for none.
  async start(deviceId, { asIs = false } = {}) {
    this.stop();
    const turn = (this.turn = (this.turn ?? 0) + 1);
    const device = deviceId ? { deviceId: { exact: deviceId } } : {};
    // Whoever stands is further away and moves fast: more pixels.
    const [width, height] = { low: [640, 360], high: [1280, 720], full: [1920, 1080] }[this.options.cameraSize] ?? (this.options.mode === 'webcam' ? [640, 360] : [1280, 720]);
    const wish = { width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: this.options.fast ? 30 : this.options.cameraFps } };
    const open = (video) => navigator.mediaDevices.getUserMedia({ video });
    // Phone cameras such as DroidCam may refuse any wish and only open as they are.
    const stream = await open(asIs ? device : { ...device, ...wish }).catch((err) => {
      if (!['NotReadableError', 'AbortError', 'OverconstrainedError'].includes(err.name)) throw err;
      return open(deviceId ? device : true);
    });
    const stopStream = () => stream.getTracks().forEach((t) => t.stop());
    try {
      this.camera.srcObject = stream;
      await this.#picture();
      await this.loadModels();
    } catch (err) {
      stopStream();
      throw err;
    }
    if (turn !== this.turn) return stopStream(); // stopped or restarted meanwhile
    this.stream = stream;
    // A browser may pause a video nobody sees.
    this.camera.onpause = () => this.stream === stream && this.camera.play().catch(() => {});
    stream.getVideoTracks()[0].addEventListener('ended', () => {
      if (this.stream !== stream) return;
      this.stop();
      this.onLost?.();
    });
    this.#begin(turn);
  }

  // Copies the person in a video file instead of the one at the camera.
  async follow(video) {
    this.stop();
    const { turn } = this;
    await this.loadModels();
    if (turn !== this.turn) return;
    this.video = video;
    this.focus = new Focus(video);
    this.rig.faceForward();
    this.#begin(turn);
  }

  // The video jumped to another moment.
  jumped() {
    this.#freshFilters();
    this.focus?.lose();
  }

  // Finds everybody in the picture and follows the one at `point`, or the most
  // prominent one.
  async choosePerson(point) {
    const { focus } = this;
    // Looking for people is slow, so in vain only twice a second.
    if (!focus || this.choosing || (!point && performance.now() - focus.askedAt < 500)) return;
    this.choosing = true;
    try {
      this.people ??= await this.#create(PoseLandmarker, 'pose_landmarker_full.task', { runningMode: 'IMAGE', numPoses: 6 });
      if (focus !== this.focus) return;
      focus.askedAt = performance.now();
      if (!focus.pick((picture) => this.people.detect(picture).landmarks, point)) return;
      if (point || !focus.introduced) this.onPerson?.(focus.closeUp);
      focus.introduced = true;
      if (point) {
        // Somebody new: their size, their legs and their place on the stage.
        this.#resetFilters();
        this.rig.faceForward();
      } else this.#freshFilters();
    } finally {
      this.choosing = false;
    }
  }

  #begin(turn) {
    this.#resetFilters();
    this.bodySeen = this.faceSeen = null;
    this.running = true;
    this.count = 0;
    this.pictures = 0;
    this.gap = 33; // milliseconds from one picture to the next
    this.pause = 33; // and from one look at them to the next
    this.lastAt = this.toldAt = performance.now();
    // A file already shows its first picture. The first look takes seconds, so it comes
    // before the video plays.
    this.told = true;
    const { video } = this;
    const tell = () => {
      if (turn !== this.turn) return;
      this.told = true;
      this.toldAt = performance.now();
      video.requestVideoFrameCallback(tell);
    };
    if (this.focus) video.requestVideoFrameCallback(tell);
    this.#loop(turn);
  }

  // How many new pictures there are. A video's clock also runs on between two pictures,
  // so it can't tell: the same one looked at twice makes everything move in jumps.
  #news(now) {
    const count = this.video.getVideoPlaybackQuality().totalVideoFrames;
    const more = count < this.pictures ? 1 : count - this.pictures; // less: it began anew
    // Files are counted a little before they are shown, so there the browser tells. It
    // keeps quiet about a minimised window.
    if (this.focus && !this.told && (!more || now - this.toldAt < 200)) return 0;
    this.told = false;
    this.pictures = count;
    return this.focus ? 1 : more;
  }

  // A phone camera app that isn't connected opens fine and then sends nothing.
  #picture() {
    let timer;
    const tooLong = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('no picture from the camera'), { name: 'NoPicture' })), 10000);
    });
    return Promise.race([this.camera.play(), tooLong]).finally(() => clearTimeout(timer));
  }

  stop() {
    this.turn = (this.turn ?? 0) + 1;
    this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.camera.srcObject = null;
    this.video = this.camera;
    this.focus = null;
    this.rig.clearTracking();
  }

  calibrate() {
    this.neutralBlink = Math.min(0.45, this.rawBlink ?? 0);
    this.stance.center();
    this.lean.center();
    this.ahead.center();
    this.walk.center();
    return this.rig.calibrate(performance.now());
  }

  // Lines over the camera picture, so you can see what is being followed.
  sketch(ctx) {
    // Shaped like the picture, so that both are letterboxed the same way.
    const { canvas } = ctx;
    const shape = Math.round((canvas.width * this.video.videoHeight) / (this.video.videoWidth || 1)) || canvas.height;
    if (canvas.height !== shape) canvas.height = shape;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    const { lines } = this.options;
    if (lines === 'off') return;
    ctx.fillStyle = '#8ed464';
    ctx.strokeStyle = '#8ed464';
    ctx.lineCap = 'round';
    const now = performance.now();
    // The face is out of view, but the character still keeps its last pose.
    const lost = this.faceSeen && now - this.faceSeen.at > 300;
    const kept = (seen) => seen && now - seen.at < (seen === this.faceSeen && lost && !this.focus ? Math.max(300, this.options.hold * 1000) : 300);
    const paint = (seen) => {
      ctx.fillStyle = ctx.strokeStyle = seen === this.faceSeen && lost ? '#f0a04b' : '#8ed464';
      ctx.setLineDash(seen === this.faceSeen && lost ? [6, 6] : []);
    };
    const draw = (seen, pairs, lineWidth, visible) => {
      if (!kept(seen)) return;
      paint(seen);
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      for (const [a, b] of pairs) {
        const [p, q] = [seen.points[a], seen.points[b]];
        if (visible && (p.visibility < this.tune.visibility || q.visibility < this.tune.visibility)) continue;
        ctx.moveTo(p.x * width, p.y * height);
        ctx.lineTo(q.x * width, q.y * height);
      }
      ctx.stroke();
    };
    if (lines === 'points') {
      const dots = (seen, size, wanted) => {
        if (!kept(seen)) return;
        paint(seen);
        for (const p of seen.points) if (wanted(p)) ctx.fillRect(p.x * width - size / 2, p.y * height - size / 2, size, size);
      };
      dots(this.faceSeen, 2, () => true);
      dots(this.bodySeen, 7, (p) => p.visibility >= this.tune.visibility);
      return;
    }
    if (lines === 'mesh') draw(this.faceSeen, MESH, 0.7, false);
    draw(this.faceSeen, FEATURES, 2, false);
    draw(this.bodySeen, BONES, 4, true);
    // From the middle of the head through the nose: this way it looks.
    if (!kept(this.faceSeen)) return;
    paint(this.faceSeen);
    const [nose, one, other] = [1, 234, 454].map((i) => this.faceSeen.points[i]);
    const [x, y] = [(one.x + other.x) / 2, (one.y + other.y) / 2];
    const [toX, toY] = [(nose.x + (nose.x - x) * 2) * width, (nose.y + (nose.y - y) * 2) * height];
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(nose.x * width, nose.y * height);
    ctx.lineTo(toX, toY);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(toX, toY, 5, 0, 2 * Math.PI);
    ctx.fill();
  }

  // A plain timer instead of requestAnimationFrame: a full-screen game in front
  // must not pause tracking.
  #loop(turn) {
    if (turn !== this.turn) return;
    if (this.stale) return void this.#renew(turn);
    let wait = 5;
    const { video } = this;
    // A paused video keeps its pose: the same picture, looked at now and then.
    const now = performance.now();
    const still = video.paused && now - this.lastAt > 100;
    const news = video.readyState >= 2 ? this.#news(now) : 0;
    if (news || (still && video.readyState >= 2)) {
      if (news) this.gap = lerp(this.gap, clamp((now - this.lastAt) / news, 8, 100), 0.1);
      try {
        this.#detect(now);
        this.failures = 0;
      } catch (err) {
        this.failures = (this.failures ?? 0) + 1;
        console.error(err);
        if (this.failures > 20) {
          this.stop();
          this.onLost?.(err);
          return;
        }
      }
      // On a very slow computer nobody is gone just because the next look takes its time.
      this.pause = lerp(this.pause, now - this.lastAt, 0.3);
      this.fps = lerp(this.fps, 1000 / Math.max(1, this.pause), 0.2);
      this.rig.patience = clamp(this.pause * 2.5, 600, 2500);
      this.lastAt = now;
      wait = 1;
    }
    setTimeout(() => this.#loop(turn), wait);
  }

  // Makes the lost models again, once the driver has had a moment, and goes on.
  async #renew(turn) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (turn !== this.turn) return;
    try {
      await this.loadModels();
    } catch (err) {
      if (turn !== this.turn) return;
      this.stop();
      return this.onLost?.(err);
    }
    this.#loop(turn);
  }

  // The one slider for everything, and what head and arms were set to apart from it.
  #tuned() {
    const { sense, headCalm, armCalm, armSeen } = this.options;
    const apart = (calm) => tuning(clamp(sense + (0.5 - calm) * 1.2, -0.3, 1.3));
    const base = tuning(sense);
    return { ...base, head: apart(headCalm).head, arm: apart(armCalm).limb, armSeen: clamp(base.visibility + (armSeen - 0.5) * 0.8, 0.1, 0.95) };
  }

  // Runs one model and remembers how long that takes on this computer.
  #run(name, picture, now) {
    const start = performance.now();
    const result = this.models[name].detectForVideo(picture, now);
    this.costs[name] = lerp(this.costs[name], Math.min(200, performance.now() - start), 0.05);
    return result;
  }

  #detect(now) {
    const { models, options, focus, costs } = this;
    const picture = focus?.draw() ?? this.video;
    const inPicture = (points) => focus?.toPicture(points) ?? points;
    this.tune = this.#tuned();
    const turn = this.count++;
    const even = turn % 2 === 0;
    const wholeBody = focus ? !focus.closeUp || this.#stepsBack(now) : options.mode === 'body';
    const usePose = models.pose && (options.armTracking || options.bodyTracking);
    const useHands = models.hands && options.armTracking && !options.fast;
    const cost = costs.face + costs.pose + costs.hands / 3;
    // Somebody dancing is not to wait for the face, unless there is time for both.
    const inTurns = cost > (wholeBody ? Math.min(SLOW, this.gap * 0.8) : SLOW);

    // On slow computers one camera picture never waits for all three models. Otherwise
    // face and arms are measured in every picture. Hands only tell where they point:
    // now and then will do.
    if (even || !(wholeBody && inTurns) || !usePose) {
      const body = wholeBody && usePose && this.bodySeen && now - this.bodySeen.at < 300 ? this.bodySeen.points : null;
      // Something that only looks like a body mustn't hide a real face elsewhere.
      const head = body && !(this.stranger && turn % 4 > 1) && this.#headWindow(body);
      if (head) this.#face(this.#run('face', head.draw(body), now), (points) => head.toPicture(points), now, true, head.aside);
      else this.#face(this.#run('face', picture, now), inPicture, now, wholeBody);
    }
    // Without a wrist in view there are hardly any hands to look for.
    const every = Math.max(1, Math.round((now - this.wristsAt < 500 ? 50 : 200) / this.gap));
    const often = inTurns ? !even : turn % every === every - 1;
    if (useHands && often) {
      const { landmarks, worldLandmarks } = this.#run('hands', picture, now);
      this.hands = { landmarks: landmarks.map(inPicture), worldLandmarks };
      this.handsAt = now;
    }
    else if (!useHands) this.hands = null;
    const due = options.armEvery > 1 ? turn % options.armEvery === 0 : even || !inTurns || wholeBody;
    if (usePose && due) {
      // The body model stays with what it has found. An empty picture makes it search again.
      const anew = (this.stranger && now - this.stranger > 500) || (this.raised.lost(now) && now - (this.soughtAt ?? 0) > 600);
      if (anew) this.soughtAt = now;
      if (anew && this.stranger) this.stranger = now;
      const { landmarks, worldLandmarks } = this.#run('pose', anew ? (this.empty ??= emptyPicture()) : picture, now);
      const body = landmarks[0] && inPicture(landmarks[0]);
      this.#body(worldLandmarks[0], body, now);
      if (focus) this.#keepFocus(body, now);
    }
  }

  // Everybody is looked at once somebody turns up; then only one of them.
  #keepFocus(body, now) {
    const { focus } = this;
    if (body) {
      this.bodyAt = now;
      if (focus.found) focus.follow(body);
      else this.choosePerson().catch((err) => console.error(err));
    } else if (focus.found && now - this.bodyAt > 400) focus.lose();
  }

  // Somebody a video begins close up with, and who walks away from the camera later.
  #stepsBack(now) {
    if (!this.bodySeen || now - this.bodySeen.at > 300) return this.back;
    const { videoWidth, videoHeight } = this.video;
    const size = squareAroundHead(this.bodySeen.points, videoWidth, videoHeight)?.[2];
    return (this.back = size < (this.back ? 0.26 : 0.22) * Math.max(videoWidth, videoHeight));
  }

  // Somebody far away has too small a face for the model, so the head is enlarged.
  // Somebody close by is seen better in the whole picture.
  #headWindow(body) {
    const size = squareAroundHead(body, this.video.videoWidth, this.video.videoHeight)?.[2];
    if (!size) return null;
    const share = size / this.video.videoHeight;
    this.near = share > (this.near ? 0.5 : 0.55);
    if (this.near) return null;
    if (this.heads?.video !== this.video) this.heads = new HeadWindow(this.video);
    return this.heads;
  }

  // `whole`: somebody stands there, not at a desk. `far`: the face comes from the enlarged head, seen
  // from this angle. Eyes and mouth count only while they aren't too blurred.
  #face(result, inPicture, now, whole = false, far = null) {
    const matrix = result.facialTransformationMatrixes[0];
    if (!matrix) return;
    const { mirror } = this.options;
    const head = headFromMatrix(matrix.data, mirror);
    if (Math.abs(qToYPR(head.q)[0]) < 0.8) this.glimpsedAt = now;
    // Ears and nose must agree, or it is the back of a head.
    if (far && !this.stranger && this.earsTurn && qAngle(qMul(qConj(this.earsTurn), head.q)) > 1) return;
    const points = inPicture(result.faceLandmarks[0]);
    // Between the fingers of a hand on the face a second, tiny face is found at times.
    if (!whole && !far && this.#tiny(points) && this.#handOnFace(now)) return;
    this.faceSeen = { points, at: now };
    if (this.stranger && !this.#facesOf(this.bodySeen.points)) {
      if (far) return;
    } else this.provenAt = now;
    if (whole) {
      if (far && this.earsLevel != null) {
        // A small face is seen tilted sideways at times, most of all one that looks up.
        const [yaw, tilt, roll] = qToYPR(head.q);
        const ears = this.earsLevel;
        const believed = lerp(clamp(roll, ears - 0.14, ears + 0.14), ears, smoothstep(0.35, 0.6, -tilt));
        head.q = qFromYPR(yaw, tilt, lerp(believed, roll, smoothstep(0.4, 0.8, Math.abs(yaw))));
      }
      if (far) head.q = qMul(qFromYPR(mirror ? far[0] : -far[0], far[1], 0), head.q);
      head.q = this.ahead.next(head.q, { desk: !this.walk.stands, upright: now - this.standsAt < 400 && Math.abs(this.leaning) < 0.15 });
    }
    if (far) {
      const [yaw, pitch, roll] = this.filters.farHead.tune(this.tune.head).next(qToYPR(head.q), now);
      this.faceAt = now;
      this.faceTurn = qFromYPR(yaw, pitch, roll);
      if (Math.abs(pitch) < 0.15 && this.nod != null) this.nodAhead = lerp(this.nodAhead ?? this.nod, this.nod, 0.05);
      // Mouth and eyes, as long as there is enough of them in the video to be enlarged.
      const pixels = this.heads.square[2];
      this.lipsClear = pixels > (this.lipsClear ? 90 : 105);
      this.eyesClear = pixels > (this.eyesClear ? 125 : 140);
      const seen = this.lipsClear ? this.#mimic(result, result.faceLandmarks[0], 1, pixels, this.#covered(points, now), now) : { jaw: 0 };
      this.rig.setFace({ q: this.faceTurn, p: this.facePlace ?? null, eyes: this.eyesClear ? seen.eyes ?? null : null, live: this.eyesClear ? seen.live : undefined, jaw: seen.jaw, sure: true }, now);
      return;
    }
    // A head that leaps for a picture or two is a mistake of the model.
    const leaps = this.faceQ && now - this.faceAt < 400 && qAngle(qMul(qConj(this.faceQ), head.q)) > LEAP;
    if (leaps && ++this.leaps <= 3) return;
    this.leaps = 0;
    this.faceQ = head.q;
    this.nearFaceAt = now;
    const [yaw, pitch, roll, x, y] = this.filters.head
      .tune(this.tune.head)
      .next([...qToYPR(head.q), head.p[0] / 20, head.p[1] / 20], now);

    this.faceAt = now;
    this.faceTurn = qFromYPR(yaw, pitch, roll);
    this.facePlace = this.#overFeet([x * 20, y * 20], now);
    const { videoWidth, videoHeight } = this.video;
    const aspect = videoWidth / videoHeight;
    const covered = this.#covered(points, now);
    // What a hand has begun to cover is seen crooked, so then this follows slowly.
    this.openTurn = this.openTurn && (covered.eyes || covered.mouth) ? qSlerp(this.openTurn, this.faceTurn, 0.1) : this.faceTurn;
    this.faceTall = lerp(this.faceTall ?? faceHeight(points, aspect), faceHeight(points, aspect), 0.1);
    this.rig.setFace({ q: this.faceTurn, p: this.facePlace, ...this.#mimic(result, points, aspect, videoHeight, covered, now), sits: !whole && !this.focus, sure: true }, now);
  }

  #covered(points, now) {
    return coveredBy(this.#handsNear(now), points, this.video.videoWidth / this.video.videoHeight);
  }

  // What eyes, brows and mouth do. `aspect` and `pixels`: width to height, and height, of
  // the picture that the points were measured in.
  #mimic(result, points, aspect, pixels, covered, now) {
    const { mirror } = this.options;
    const score = {};
    for (const c of result.faceBlendshapes[0]?.categories ?? []) score[c.categoryName] = c.score;
    const blinkOf = (side) => score[`eyeBlink${side}`] ?? 0;
    this.rawBlink = (blinkOf('Left') + blinkOf('Right')) / 2;
    const eye = (side) => eyeClosedness(blinkOf(side), score[`eyeLookDown${side}`] ?? 0, this.neutralBlink);
    // Blinks last a tenth of a second: hardly filtered.
    const [left, right] = this.filters.eyes
      .tune({ minCutoff: 14, beta: 2 })
      .next((mirror ? ['Right', 'Left'] : ['Left', 'Right']).map((side) => eye({ left: 'Left', right: 'Right' }[this.options.eye] ?? side)), now);
    const lips = this.lips.next(points, aspect, pixels, now);
    const jaw = covered.mouth ? 0 : Math.max(lips, (score.jawOpen ?? 0) - (score.mouthClose ?? 0) * 0.5, 0);
    const smile = ((score.mouthSmileLeft ?? 0) + (score.mouthSmileRight ?? 0)) / 2;
    const matrix = result.facialTransformationMatrixes[0].data;
    return { eyes: { left, right, smile, covered }, live: expression(score, mirror, faceShape(points, matrix, aspect), pixels), jaw };
  }

  #tiny(points) {
    return Boolean(this.faceTall) && faceHeight(points, this.video.videoWidth / this.video.videoHeight) < this.faceTall * 0.65;
  }

  // At a desk: is the face gone from view because a hand is in front of it?
  #handOnFace(now) {
    if (this.options.mode !== 'webcam' || this.focus || !this.faceSeen || !this.openTurn || now - this.nearFaceAt > 20000) return false;
    const { eyes, mouth, close } = coveredBy(this.#handsNear(now), this.faceSeen.points, this.video.videoWidth / this.video.videoHeight);
    if (eyes || mouth || close) this.coveredAt = now;
    return now - this.coveredAt < 400;
  }

  // All hands as the hand model saw them a moment ago. It misses some, such as a
  // flat hand on the face, so where the body model has them counts as well.
  #handsNear(now) {
    const hands = this.hands && now - this.handsAt < 300 ? [...this.hands.landmarks] : [];
    const body = this.bodySeen && now - this.bodySeen.at < 150 ? this.bodySeen.points : null;
    for (const { wrist, index } of body ? [left, right] : []) {
      const [from, to] = [body[wrist], body[index]];
      if (from.visibility < 0.5) continue;
      hands.push([from, { x: from.x + (to.x - from.x) * 1.8, y: from.y + (to.y - from.y) * 1.8 }]);
    }
    return hands;
  }

  // Does the face that was just seen belong to this body?
  #facesOf(body) {
    const [face, nose] = [this.faceSeen.points[1], body[NOSE]];
    const { left, right } = BODY;
    const wide = Math.hypot(body[left.shoulder].x - body[right.shoulder].x, body[left.shoulder].y - body[right.shoulder].y);
    return Math.hypot(face.x - nose.x, face.y - nose.y) < Math.max(0.04, wide * 0.6);
  }

  // Somebody came back, maybe at another place: nothing glides over from there.
  #freshBody() {
    this.stranger = null;
    this.facing = new Facing();
    this.hop.reset();
    this.towards = new Reach();
    this.pace = new Pace();
    this.raised = new Raised();
    this.rests = new Rests();
    this.palms = {};
    this.shrug = new Shrug();
    this.earsTurn = null;
    for (const name of Object.keys(this.filters)) if (name !== 'farHead') delete this.filters[name];
  }

  #body(seenWorld, seenImage, now) {
    if (!seenWorld || !seenImage) return;
    const spot = spotOf(seenImage, seenWorld, this.video.videoWidth / this.video.videoHeight);
    if (spot && !this.focus && !this.known.next(spot, now - this.provenAt < 200, now)) {
      this.stranger ??= now;
      this.bodySeen = { points: seenImage, at: now };
      return;
    }
    if (this.stranger) this.#freshBody();
    this.bodySeen = { points: seenImage, at: now };
    const face = this.faceQ && now - this.nearFaceAt < 200 && Math.abs(qToYPR(this.faceQ)[0]) < 0.8;
    const sound = this.facing.next(seenWorld, seenImage, now, { face, glimpse: now - this.glimpsedAt < 120, cuts: Boolean(this.focus) });
    if (!sound) return;
    let { world, image } = sound;
    const { rig, options } = this;
    const { mirror } = options;
    const point = (i) => toAvatarSpace(world[i], mirror);
    const sides = mirror ? { L: BODY.right, R: BODY.left } : { L: BODY.left, R: BODY.right };
    const inside = (i, margin = 0.02) => {
      const p = image[i];
      return p.x > -margin && p.x < 1 + margin && p.y > -margin && p.y < 1 + margin;
    };
    const sure = (i, margin) => image[i].visibility >= this.tune.visibility && inside(i, margin);
    if (!sure(sides.L.shoulder, 0.1) || !sure(sides.R.shoulder, 0.1)) return;

    // Whoever gets up from the desk leaves a chair and an arm in the picture, and the model
    // makes a body of them. It is hardly sure of the head then.
    const head = [NOSE, sides.L.ear, sides.R.ear];
    const behind = now - this.faceAt > 120 && this.#handOnFace(now);
    const real = !this.faceAt || now - this.faceAt < 250 || behind || head.every((i) => image[i].visibility >= HEAD);
    if (!real && options.mode === 'webcam') return rig.leave(now);

    // Behind a hand the head stays the way it was last seen. Ears and nose are only guessed there.
    if (behind) rig.setFace({ q: this.openTurn, p: this.facePlace ?? null, eyes: null, jaw: 0, sure: true }, now);
    // A head above the edge of the picture is only a guess of the model.
    else if (real && head.filter((i) => inside(i)).length > 1) this.#headFromBody(point, sides, now);

    const [sL, sR] = ['L', 'R'].map((s) => this.#steady(`shoulder${s}`, point(sides[s].shoulder), now));
    const line = sub(sL, sR);
    this.#walks(image, world, inside, mirror, now);
    const height = this.#height(image, sides, line);
    const deskHead = options.mode === 'webcam' && !this.focus && real ? headIn(image, spot?.far, this.video.videoWidth / this.video.videoHeight) : null;
    // Shoulders that look as wide as ever aren't turned far, whatever depth is guessed.
    const most = Math.acos(clamp((this.looksWide / this.wide - 0.12) / 0.88, 0, 1)) + 0.3;
    const measured = Math.atan2(-line[2], line[0]);
    const turned = this.looksWide / this.wide > 0.6 ? clamp(measured, -most, most) : measured;
    // Sideways the shoulders look narrow, so how much they are tilted is taken from their full width.
    const tilt = Math.asin(clamp(line[1] / Math.max(0.05, Math.hypot(...line)), -1, 1));
    rig.setShoulders([turned, tilt], now);
    if (deskHead) {
      const wide = this.video.videoWidth / this.video.videoHeight;
      const [a, b] = [image[sides.L.shoulder], image[sides.R.shoulder]];
      const ahead = this.faceTurn && now - this.faceAt < 200 && Math.hypot(...qToYPR(this.faceTurn).slice(0, 2)) < 0.4;
      rig.setShrug(this.shrug.next(deskHead, [((a.x + b.x) / 2) * wide, (a.y + b.y) / 2], tilt, ahead, now), now);
    }

    let torso = torsoBasis(sL, sR);
    // The knees are often just below the picture. The hips alone tell how somebody stands,
    // and once they are found they may fade a little.
    const known = now - this.standsAt < 300;
    const shows = (i) => image[i].visibility >= this.tune.visibility * (known ? 0.7 : 1) && inside(i, known ? 0.12 : 0.04);
    const stands = options.bodyTracking && shows(sides.L.hip) && shows(sides.R.hip);
    // Getting up from the chair is no jump.
    if (options.mode === 'body' && !this.walk.stands) this.hop.reset();
    else if (!this.focus) rig.setHop(this.hop.next(stands ? this.#byHips(image, sides, height) : height, now), now);
    if (stands) {
      this.standsAt = now;
      const [hL, hR] = ['L', 'R'].map((s) => this.#steady(`hip${s}`, point(sides[s].hip), now));
      const straight = spineOf(sL, sR, hL, hR);
      const build = this.#build(image, sides, point, line, now);
      // At the computer nobody stands the way they do on the floor.
      if (!this.walk.stands) this.lean.reset();
      const spine = this.walk.stands ? this.lean.next(straight, build, now) : upended(straight);
      this.leaning = Math.asin(clamp(spine[2], -1, 1));
      const bases = bodyBases(sL, sR, hL, hR, spine);
      torso = bases.torso;
      const jump = this.#jump(image, sides, [sides.L, sides.R].every(({ knee, ankle }) => sure(knee) && sure(ankle, 0.05)), now);
      rig.setBody({ torso: basisToQ(bases.torso), pelvis: basisToQ(bases.pelvis), jump }, now);

      for (const side of ['L', 'R']) {
        const { hip, knee, ankle, heel, toe } = sides[side];
        // A leg below the picture stands. One that swings up into it doesn't.
        if (!sure(ankle, 0.05) || image[knee].visibility < this.tune.visibility * 0.7) {
          // Back on the floor after a kick: it doesn't hang in the air until it's forgotten.
          if (image[ankle].y > 1 && now - this.legAt[side] < 500) rig.setLimb(`L${side}`, HANGING, now);
          continue;
        }
        this.legAt[side] = now;
        const local = (name, from, to) => toLocal(bases.pelvis, this.#steady(`${name}${side}`, sub(point(to), point(from)), now, DEEP));
        const leg = this.stance.next(side, local('thigh', hip, knee), local('shin', knee, ankle), local('foot', heel, toe), this.#reach(image, sides, side, now), now);
        rig.setLimb(`L${side}`, solveLimb(leg.upper, leg.lower, { fold: -1, forward: leg.forward }), now);
      }
    }

    if (!options.armTracking) return;
    const aspect = this.video.videoWidth / this.video.videoHeight;
    // At a desk nobody can tell well how far the chest is turned, but where an arm points can
    // be seen. So it is measured from the camera, and the character's chest is taken off later.
    const desk = options.mode === 'webcam' && !this.focus;
    const frame = desk ? CAMERA : torso;
    this.paired = pairHands(now - this.handsAt > 300 ? null : this.hands, image, sides, aspect, this.focus?.share, this.paired, now - this.nearFaceAt < 200 ? this.faceSeen?.points : null);
    this.held = { L: isThere(this.paired.L), R: isThere(this.paired.R) };
    for (const side of ['L', 'R']) if (this.held[side]?.lost) [image, world] = wristAtHand(image, world, sides[side], this.held[side], aspect);
    for (const side of ['L', 'R']) {
      const ids = sides[side];
      const held = this.held[side];
      const hand = held && this.hands.worldLandmarks[held.index];
      const other = sides[side === 'L' ? 'R' : 'L'];
      if (hand) this.grasped[side] = now;
      const thing = desk && now - this.grasped[side] > 1000 && isThing(image, ids, other, aspect);
      const shows = !thing && (hand || !borrows(image, ids, other, aspect)) && this.sight.next(side, image[ids.elbow], image[ids.wrist], { inside: inside(ids.wrist, hand ? 0.12 : 0.02) || this.#reachesOut(image, ids, inside), hand: Boolean(hand), enough: this.tune.armSeen }, now);
      const [seen, deep] = [image, world].map((points) => [ids.shoulder, ids.elbow, ids.wrist].map((i) => points[i]));
      const up = this.raised.stays(side, seen, deep, { shows, hand: Boolean(hand) }, now) || (desk && this.rests.stays(side, seen[2], Boolean(hand), now));
      if (up || !shows) {
        if (this.#hide(`A${side}`, up || (!thing && inside(ids.wrist)), now, up, image[ids.wrist].y > 1.02)) this.pace.wait(side, now);
        continue;
      }
      this.wristsAt = now;
      this.hidden[`A${side}`] = null;
      const local = (name, value) => toLocal(frame, this.#steady(`${name}${side}`, value, now, DEEP));
      const model = [[ids.shoulder, ids.elbow], [ids.elbow, ids.wrist]].map(([from, to]) => sub(point(to), point(from)));
      const bones = this.#towards(side, ids, { image, spot, model, torso, shoulder: point(ids.shoulder) }, now);
      const ends = spot && this.#ends(ids, image, spot.far);
      const doubt = desk ? this.pace.doubt(side, image[ids.wrist].visibility, Boolean(hand), now) : 0;
      const [upper, fore] = ['upper', 'fore'].map((name, i) => {
        const [x, y, z] = bones[i];
        const way = local(name, this.patience.next(`${name}${side}`, [x, y, z * options.armDepth], now));
        return this.pace.bone(`${name}${side}`, way, ends && ends[i], now, desk ? undefined : PACE.dance, doubt);
      });
      const across = local('palm', this.#palm(hand, ids, point, mirror));
      const limb = this.pace.palm(side, solveLimb(upper, fore, { across }), !!hand, now);
      rig.setLimb(`A${side}`, limb, now, desk);
      if (desk) {
        const touch = deskHead && this.#touch(side, ids, held, image, deskHead, bones, spot, now);
        rig.setTouch(side, touch && this.rests.put(side, seen[2], touch, Boolean(hand), now), now);
      }
      if (options.wrists && hand && this.handsAt === now) rig.setHand(side, this.#bend(limb, hand, frame, mirror), now);
    }
  }

  // Upper arm and forearm, with how far they reach towards the camera or away from it.
  #towards(side, ids, { image, spot, model, torso, shoulder }, now) {
    if (!spot) return model;
    const { mirror } = this.options;
    const aspect = this.video.videoWidth / this.video.videoHeight;
    const hand = this.held[side] ?? { far: null, sure: 0 };
    const { upper, fore } = this.towards.next(side, {
      rays: [ids.shoulder, ids.elbow, ids.wrist].map((i) => rayOf(image[i], aspect, mirror)),
      far: spot.far - shoulder[2],
      model,
      toBody: (v) => toLocal(torso, v),
      hand: hand.far,
      sure: hand.sure,
      // At the edge of the picture an elbow or a wrist is only guessed.
      clear: 1 - smoothstep(0.85, 0.96, Math.max(...[ids.elbow, ids.wrist].flatMap((i) => [image[i].x, image[i].y]).map((n) => Math.abs(n - 0.5) * 2))),
      elbow: elbowShows(image[ids.elbow]),
    }, now);
    return [upper, fore].map((way, i) => way.map((n) => n * length(model[i])));
  }

  // Where on the head a hand is, if it is there: { at, weight }.
  #touch(side, ids, held, image, head, bones, spot, now) {
    const aspect = this.video.videoWidth / this.video.videoHeight;
    const middle = (points) => ['x', 'y'].reduce((at, k) => ({ ...at, [k]: points.reduce((sum, p) => sum + p[k], 0) / points.length }), {});
    const [elbow, wrist] = [image[ids.elbow], image[ids.wrist]];
    const far = spot?.far ?? 1;
    let at = palmFrom(elbow, wrist, middle([image[ids.index], image[ids.pinky]]), far, aspect);
    // Where the middle of the hand really is, compared to that, is seen whenever the hand is.
    if (held) {
      const seen = middle(this.hands.landmarks[held.index]);
      const off = { x: clamp(seen.x - at.x, -0.1, 0.1), y: clamp(seen.y - at.y, -0.15, 0.15) };
      const old = this.palms[side] ?? off;
      this.palms[side] = { x: lerp(old.x, off.x, 0.2), y: lerp(old.y, off.y, 0.2) };
      at = seen;
    } else if (this.palms[side]) at = { x: at.x + this.palms[side].x, y: at.y + this.palms[side].y };
    const place = onHead(at, head, aspect, this.options.mirror);
    const [upper, fore] = bones.map((bone) => normalize(bone)[2]);
    // A forearm that looks long doesn't point at the camera.
    const looks = (Math.hypot((wrist.x - elbow.x) * aspect, wrist.y - elbow.y) * (far - Math.max(0, upper) * 0.27)) / VIEW;
    const comes = Math.min(fore, Math.sqrt(1 - Math.min(1, looks / 0.25) ** 2));
    return { at: place.at, weight: touches(place, { far, hand: held?.far, sure: held?.sure, reach: upper * 0.27 + comes * 0.25, seen: wrist.visibility, rests: this.rests.has(side, now), raised: normalize(bones[0])[1] }) };
  }

  // Upper arm and forearm as they lie in the picture, in lengths of the bone.
  #ends(ids, image, far) {
    const aspect = this.video.videoWidth / this.video.videoHeight;
    const [shoulder, elbow, wrist] = [ids.shoulder, ids.elbow, ids.wrist].map((i) => rayOf(image[i], aspect, false));
    return [[shoulder, elbow], [elbow, wrist]].map(([from, to], i) => [0, 1].map((k) => ((to[k] - from[k]) * far) / LONG[i]));
  }

  // How high the shoulders are, in shoulder widths. Seen from the side they look
  // narrower, which the body model's depth makes up for.
  #height(image, sides, line) {
    const aspect = this.video.videoWidth / this.video.videoHeight;
    const [a, b] = [image[sides.L.shoulder], image[sides.R.shoulder]];
    const facing = Math.hypot(line[0], line[1]) / Math.max(1e-6, Math.hypot(...line));
    this.looksWide = Math.hypot((a.x - b.x) * aspect, a.y - b.y);
    const wide = this.looksWide / Math.max(0.35, facing);
    // Somebody seen from the side has no width to measure: what was known stays, as it
    // looks from where they stand now.
    if (this.far) {
      this.broad = steadyWidth(this.broad, wide, this.far, facing);
      this.wide = widthAt(this.broad, this.far);
    } else this.wide ??= wide;
    return (0.5 - (a.y + b.y) / 2) / Math.max(0.05, this.wide);
  }

  // Bowing lowers the shoulders and raised arms lift them, but the hips stay. So the hips
  // tell a crouch or a jump, as high as the shoulders would be above them.
  #byHips(image, sides, height) {
    const hips = (0.5 - (image[sides.L.hip].y + image[sides.R.hip].y) / 2) / Math.max(0.05, this.wide);
    const above = height - hips;
    this.torsoLong = lerp(this.torsoLong ?? above, above, Math.abs(this.leaning) < 0.2 ? 0.02 : 0);
    return hips + this.torsoLong;
  }

  // An arm pointing at the camera is hard to see for a moment, but it is still
  // there. One that left the picture isn't, and one that went down stays down, even if the
  // model puts it back in later. Returns whether it stays the way it was.
  #hide(name, inside, now, sure, below) {
    const hidden = (this.hidden[name] ??= { at: now, down: null });
    if (below && !sure) hidden.down ??= now;
    else if (hidden.down && now - hidden.down < 150) hidden.down = null;
    const stays = inside && (sure || (!hidden.down && now - hidden.at < 1500));
    if (stays) this.rig.holdLimb(name, now);
    return stays;
  }

  // A hand that leaves the picture sideways or at the top, with the elbow in view.
  #reachesOut(image, { elbow, wrist }, inside) {
    return image[wrist].visibility > 0.6 && image[wrist].y < 1 && inside(elbow);
  }

  // What tells a bow from standing: how long the torso and how wide the shoulders
  // look, how much the shoulders face the camera, and how high the arms are.
  #build(image, sides, point, line, now) {
    const aspect = this.video.videoWidth / this.video.videoHeight;
    const at = (part, side) => [image[sides[side][part]].x * aspect, image[sides[side][part]].y];
    const [sL, sR, hL, hR] = [at('shoulder', 'L'), at('shoulder', 'R'), at('hip', 'L'), at('hip', 'R')];
    const long = Math.hypot(sL[0] + sR[0] - hL[0] - hR[0], sL[1] + sR[1] - hL[1] - hR[1]) / 2;
    const wide = Math.hypot(sL[0] - sR[0], sL[1] - sR[1]);
    const raised = ['L', 'R'].map((s) => {
      const arm = sub(point(sides[s].elbow), point(sides[s].shoulder));
      return smoothstep(0.2, 0.6, (arm[1] / Math.max(0.05, Math.hypot(...arm)) + 1) / 2);
    });
    // The nose's height above the ears, measured square to the line between them.
    const [eL, eR, nose] = [at('ear', 'L'), at('ear', 'R'), [image[NOSE].x * aspect, image[NOSE].y]];
    const level = [Math.abs(eL[0] - eR[0]) + wide * 0.1, (eL[1] - eR[1]) * Math.sign(eL[0] - eR[0])];
    const off = [nose[0] - (eL[0] + eR[0]) / 2, nose[1] - (eL[1] + eR[1]) / 2];
    const nod = (off[0] * level[1] - off[1] * level[0]) / Math.hypot(...level);
    const legs = ['L', 'R'].map((s) => {
      const [hip, knee, ankle] = ['hip', 'knee', 'ankle'].map((part) => at(part, s));
      return Math.hypot(hip[0] - knee[0], hip[1] - knee[1]) + Math.hypot(knee[0] - ankle[0], knee[1] - ankle[1]);
    });
    const [steadyLong, steadyWide, steadyNod, leg, arms] = this.#steady('build', [long, wide, nod, (legs[0] + legs[1]) / 2, (raised[0] + raised[1]) / 2], now);
    const shows = ['L', 'R'].every((s) => image[sides[s].ankle].visibility > 0.5);
    const feet = shows ? this.#steady('feet', [0, 1].map((k) => (at('ankle', 'L')[k] + at('ankle', 'R')[k]) / 2), now) : null;
    const sees = this.faceAt && now - this.faceAt < 250;
    this.gaze = clamp(this.gaze + (sees ? 0.05 : -0.05), 0, 1);
    // Whoever comes nearer looks larger: sizes are compared as from one metre away.
    // With the feet in view they tell that by themselves.
    if (!shows || !this.sizedAt) this.sizedAt = this.walk.held ?? 1;
    const near = this.sizedAt;
    this.nod = steadyNod / Math.max(0.01, steadyWide);
    this.earsLevel = Math.atan2(eR[1] - eL[1], Math.abs(eL[0] - eR[0]));
    return { long: steadyLong * near, wide: steadyWide * near, nod: steadyNod * near, leg: shows ? leg * near : null, feet, gaze: this.gaze, tilt: this.faceTurn ? qToYPR(this.faceTurn)[1] : 0, facing: Math.hypot(line[0], line[1]) / Math.max(1e-6, Math.hypot(...line)), arms };
  }

  // How long a leg looks: measured in torsos, and in picture heights.
  #reach(image, sides, side, now) {
    const aspect = this.video.videoWidth / this.video.videoHeight;
    const at = (i) => [image[i].x * aspect, image[i].y];
    const { hip, ankle } = sides[side];
    const between = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const middle = (part) => [0, 1].map((k) => (at(sides.L[part])[k] + at(sides.R[part])[k]) / 2);
    const torso = Math.max(0.03, between(middle('hip'), middle('shoulder')));
    const leg = between(at(hip), at(ankle));
    return this.#steady(`reach${side}`, [leg / torso, leg], now);
  }

  // Whoever walks takes the head along. That is no leaning, so it is taken off.
  #overFeet([x, y], now) {
    if (this.options.mode === 'webcam' || this.focus || !this.spot || now - this.spot.at > 400) return [x, y];
    return [x - this.spot.aside * 100, y];
  }

  // Where somebody stands on the floor. At a desk nobody walks about.
  #walks(image, world, inside, mirror, now) {
    const { left: l, right: r } = BODY;
    const spot = spotOf(image, world, this.video.videoWidth / this.video.videoHeight);
    if (!spot) return;
    const [aside, far] = this.filters.spot.tune({ minCutoff: 1.6, beta: 4 }).next([spot.aside, spot.far], now);
    this.far = far;
    this.spot = { aside: mirror ? -aside : aside, far, at: now };
    if (this.options.mode === 'webcam' && !this.focus) return;
    // Somebody this near is still at the computer.
    if (this.focus) this.walk.stood = Infinity; // a video shows somebody dancing
    this.away = far > (this.away ? 0.75 : 0.9) && [l.hip, r.hip].every((i) => image[i].visibility > 0.5 && inside(i, 0.05));
    const whole = this.away || Boolean(this.focus) || this.options.mode === 'near';
    const [x, z] = this.walk.next({ aside: mirror ? -aside : aside, far }, whole, this.options.depthGain, now, { lean: this.leaning, cuts: Boolean(this.focus) });
    this.rig.setPlace({ x, z }, now);
  }

  // How far the feet are above the floor, in avatar pixels: a torso is 12 of them, on
  // screen too. Null with no feet in view.
  #jump(image, sides, seen, now) {
    const aspect = this.video.videoWidth / this.video.videoHeight;
    const middle = (part) => [((image[sides.L[part]].x + image[sides.R[part]].x) / 2) * aspect, (image[sides.L[part]].y + image[sides.R[part]].y) / 2];
    const [hips, chest] = [middle('hip'), middle('shoulder')];
    // Bending makes the torso look shorter for a moment, so its size adapts slowly.
    const size = Math.hypot(hips[0] - chest[0], hips[1] - chest[1]);
    this.bodySize = this.bodySize ? lerp(this.bodySize, size, size > this.bodySize ? 0.06 : 0.01) : size;
    if (!seen) {
      this.floor = null;
      this.footings = [];
      return null;
    }

    // The floor is where the lower foot usually is. It follows down soon and up
    // slowly, so a jump leaves it behind but walking away from the camera doesn't.
    // A foot seen far too low in a single picture is a mistake, not the floor.
    const foot = Math.max(image[sides.L.ankle].y, image[sides.R.ankle].y);
    this.footings.push({ foot, now });
    while (this.footings.length > 2 && now - this.footings[1].now >= 100) this.footings.shift();
    const low = Math.min(...this.footings.map((footing) => footing.foot));
    this.floor = this.floor === null || low > this.floor ? low : lerp(this.floor, foot, 0.012);
    const jump = clamp(((this.floor - foot) * 12) / Math.max(0.03, this.bodySize) - 1.2, 0, 12);
    return this.filters.place.tune({ minCutoff: 3, beta: 0.4 }).next([jump], now)[0];
  }

  // Ears and nose keep the head going when the face model loses it. While both
  // work, the difference between them is learned.
  #headFromBody(point, sides, now) {
    const [earL, earR, nose] = [
      ['earL', sides.L.ear],
      ['earR', sides.R.ear],
      ['nose', NOSE],
    ].map(([name, i]) => this.#steady(name, point(i), now));
    const turn = headFromPoints(earL, earR, nose);
    this.earsTurn = turn;
    if (this.faceAt && now - this.faceAt < 120) {
      const difference = qMul(qConj(turn), this.faceTurn);
      this.earsToFace = this.earsToFace ? qSlerp(this.earsToFace, difference, 0.05) : difference;
    } else if (!this.faceAt || now - this.faceAt > 250) {
      // Too far away to ever see the face: ears and nose alone are some degrees
      // off, so where the head points most of the time is straight ahead.
      if (!this.faceAt && qAngle(turn) < 0.45) {
        this.glances = (this.glances ?? 0) + 1;
        this.earsToFace = qSlerp(this.earsToFace ?? qConj(turn), qConj(turn), Math.max(1 / this.glances, 0.003));
      }
      let q = qMul(turn, this.earsToFace ?? [0, 0, 0, 1]);
      // The face was in view and is not any more: whoever looks down hides it, and
      // then the nose sinks below the ears.
      const [yaw, pitch, roll] = qToYPR(q);
      if (this.nodAhead != null && now - this.faceAt < 20000 && Math.abs(yaw) < 0.7) {
        const down = clamp((this.nodAhead - this.nod - 0.015) * NOD, 0, 0.8);
        if (down > pitch) q = qFromYPR(yaw, down, roll);
      }
      this.rig.setFace({ q, p: this.facePlace ?? null, eyes: null, jaw: 0 }, now);
    }
  }

  // Direction from the little finger's knuckle to the index finger's knuckle.
  #palm(hand, ids, point, mirror) {
    if (!hand) return sub(point(ids.index), point(ids.pinky));
    return sub(toAvatarSpace(hand[5], mirror), toAvatarSpace(hand[17], mirror));
  }

  // How the hand is bent at the wrist.
  #bend(limb, hand, frame, mirror) {
    const at = (i) => toAvatarSpace(hand[i], mirror);
    const [wrist, index, long, little] = [0, 5, 9, 17].map(at);
    const along = [0, 1, 2].map((k) => (index[k] + long[k] + little[k]) / 3 - wrist[k]);
    // From the knuckles to the tips, and how straight the fingers are on the way.
    let [fingers, straight] = [[0, 0, 0], 0];
    for (const first of [5, 9, 13, 17]) {
      const joints = [0, 1, 2, 3].map((i) => at(first + i));
      const way = sub(joints[3], joints[0]);
      const bones = [1, 2, 3].reduce((sum, i) => sum + length(sub(joints[i], joints[i - 1])), 0);
      fingers = addScaled(fingers, way, 0.25);
      straight += length(way) / Math.max(1e-6, bones) / 4;
    }
    return palmBend(limb, toLocal(frame, along), toLocal(frame, fingers), toLocal(frame, sub(index, little)), smoothstep(0.45, 0.68, straight));
  }
}

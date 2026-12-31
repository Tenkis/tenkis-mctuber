// The view that draws the avatar: used by the studio, OBS and the output window.
import * as THREE from '/vendor/three/three.module.js';
import { Avatar } from './avatar.js';
import { Ground } from './ground.js';
import { Lamps, makeSun, setShadow } from './lamps.js';
import { followFrame } from './motion.js';
import { Particles } from './particles.js';
import { Seat } from './seat.js';
import { normalizeSkin, unpackExpressions } from './skin-core.js';
import { NameTag, TAG_HEIGHT } from './tag.js';

export const FRAMINGS = {
  yakin: { center: 25.6, height: 17.5 },
  bel: { center: 23.1, height: 25 }, // from the belt up: no legs
  tam: { center: 16.6, height: 40 },
};

const NECK = 24; // height of the head's pivot while standing

export const GREEN = '#00b140';

// Colour moods, as CSS filters: the page and the video recorder both know them.
const TONES = {
  none: '',
  vivid: 'saturate(1.4) contrast(1.06)',
  soft: 'saturate(0.8) contrast(0.92) brightness(1.08)',
  warm: 'sepia(0.3) saturate(1.35)',
  retro: 'sepia(0.6) contrast(1.12) saturate(1.2)',
  mono: 'grayscale(1) contrast(1.12)',
};
export const TONE_NAMES = Object.keys(TONES);
export const EDGE_NAMES = ['none', 'line', 'glow'];

export async function readImage(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

// `mode`: 'studio' and 'window' always show the background; 'obs' and 'camera' as set.
export class Stage {
  constructor(host, mode) {
    this.host = host;
    this.mode = mode;
    this.backdrop = document.createElement('div');
    this.backdrop.className = 'backdrop';
    host.append(this.backdrop);
    this.#makeRenderer();
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(24, 1, 1, 1200);
    this.avatar = new Avatar();
    this.figure = new THREE.Group(); // the character and what belongs to its size
    this.figure.add(this.avatar.root);
    this.scene.add(this.figure);

    this.ambient = new THREE.AmbientLight();
    this.sky = new THREE.HemisphereLight();
    this.sun = makeSun();
    this.fill = new THREE.DirectionalLight();
    this.rim = new THREE.DirectionalLight();
    this.lamps = new Lamps(this.scene);
    this.scene.add(this.ambient, this.sky, this.sun, this.sun.target, this.fill, this.rim);
    this.particles = new Particles(this.scene);
    this.ground = new Ground(this.scene);
    this.seat = new Seat(this.figure);
    this.tag = new NameTag(this.scene);

    this.last = 0;
    this.seconds = 0;
    this.fps = 0;
    this.resizer = new ResizeObserver(() => this.#resize());
    this.resizer.observe(host);
    requestAnimationFrame((t) => this.#tick(t));
  }

  // The canvas and what draws on it. Both are made anew once the graphics driver has started
  // anew: the old canvas shows its pictures again, but doesn't give them to a recording.
  #makeRenderer() {
    const canvas = document.createElement('canvas');
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    renderer.setClearColor(0, 0);
    renderer.shadowMap.type = THREE.PCFShadowMap;
    canvas.addEventListener('webglcontextlost', () => this.gone || this.onLost?.());
    canvas.addEventListener('webglcontextrestored', () => {
      if (this.gone || this.canvas !== canvas) return;
      try {
        this.#makeRenderer();
      } catch (err) {
        console.warn('still drawing on the old canvas:', err.message);
      }
    });
    if (this.canvas) {
      renderer.shadowMap.enabled = this.renderer.shadowMap.enabled;
      this.canvas.replaceWith(canvas);
      this.renderer.dispose();
    } else this.host.append(canvas);
    Object.assign(this, { canvas, renderer, size: null });
    this.#resize();
  }

  setLook(look) {
    this.look = look;
    const { avatar, sun, fill, rim, ambient, sky } = this;
    this.figure.scale.setScalar(look.size);
    avatar.setModel({
      ...{ depth: look.depth, flat: look.flat, outer: look.outer, legs: look.legs, elbows: look.elbows, elbowRow: look.elbowRow },
      ...{ aim: look.aim, twist: look.twist, twistOff: look.twistOff, gloss: look.gloss, holes: look.holes, hair: look.hair },
      live: { live: look.live, pupils: look.pupils, pupilColor: look.pupilColor, brows: look.brows, rig: look.rig },
    });
    this.tag.set(look.tag);
    this.particles.set(look.effect);
    this.ground.set(look.floor);
    this.#setItems(look.items);
    this.#setCape(look.cape);

    // Lambert surfaces divide by pi, so pi means "show the texture as it is".
    const bright = Math.PI * look.exposure;
    ambient.intensity = bright * (look.shading ? look.ambient : 1);
    ambient.color.set(look.shading ? look.ambientColor : '#ffffff');
    for (const light of [sun, fill, rim, sky]) light.visible = look.shading;
    sky.color.set(look.skyColor);
    sky.groundColor.set(look.groundColor);
    sky.intensity = bright * look.skyPower;
    if (look.shading) {
      const az = (look.sunAngle * Math.PI) / 180;
      const el = (look.sunHeight * Math.PI) / 180;
      sun.position.set(Math.sin(az) * Math.cos(el) * 60, 18 + Math.sin(el) * 60, Math.cos(az) * Math.cos(el) * 60);
      sun.color.set(look.sunColor);
      sun.intensity = bright * look.sunPower;
      fill.position.set(-Math.sin(az) * 50, 24, 40);
      fill.color.set(look.fillColor);
      fill.intensity = bright * look.fillPower;
      rim.position.set(-Math.sin(az) * 30 - 10, 40, -50);
      rim.color.set(look.rimColor);
      rim.intensity = bright * look.rimPower;
    }
    const shadows = look.shading && look.shadows;
    setShadow(sun, shadows, look.shadowSize, look.shadowPower);
    this.lamps.set(look.lights, { bright, shaded: look.shading, shadows, size: look.shadowSize, power: look.shadowPower });
    this.lamps.mark(this.marks ? [sun, fill, rim, ...this.lamps.lights] : null);
    if (this.renderer.shadowMap.enabled !== shadows) {
      this.renderer.shadowMap.enabled = shadows;
      for (const material of avatar.materials) material.needsUpdate = true;
    }
    this.#setBackdrop(look);
    this.#resize();
  }

  // A picture that came along with the look. Undefined: a newer one is on its way.
  async #pictureOf(name, png) {
    this.pictures ??= {};
    if (this.pictures[name]?.png !== png) {
      const mine = (this.pictures[name] = { png, image: null });
      if (png) mine.image = await readImage(png).catch(() => null);
      if (this.pictures[name] !== mine) return undefined;
    }
    return this.pictures[name].image;
  }

  async #setItems({ L, R, png }) {
    const picture = await this.#pictureOf('item', png);
    if (picture !== undefined) this.avatar.setItems({ L, R }, picture);
  }

  async #setCape(cape) {
    const picture = await this.#pictureOf('cape', cape.png);
    if (picture !== undefined) this.avatar.setCape(cape, picture);
  }

  // Filters for a picture this many pixels high: the mood alone for the
  // background, plus the outline or glow for the character.
  filters(height) {
    const { tone, edge, edgeColor } = this.look;
    const mood = TONES[tone] ?? '';
    const px = (n) => `${(height * n).toFixed(1)}px`;
    const line = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, y]) => `drop-shadow(${px(x * 0.005)} ${px(y * 0.005)} 0 ${edgeColor})`);
    const glow = [0.012, 0.03].map((n) => `drop-shadow(0 0 ${px(n)} ${edgeColor})`);
    const around = { line, glow }[edge] ?? [];
    return { backdrop: mood || 'none', figure: [mood, ...around].filter(Boolean).join(' ') || 'none' };
  }

  // How a background picture lies in a frame this many pixels high.
  picture(height) {
    const { fit, blur, dim } = this.look.bg;
    const soft = blur * height * 0.03;
    return {
      fit,
      // A blurred edge would let the page shine through, so it lies outside.
      spill: fit === 'cover' || fit === 'fill' ? soft * 2 : 0,
      filter: [soft && `blur(${soft.toFixed(1)}px)`, dim && `brightness(${1 - dim})`].filter(Boolean).join(' '),
    };
  }

  #setBackdrop({ bg, bgInObs, bgInCamera }) {
    let { type } = bg;
    if ((this.mode === 'obs' && !bgInObs) || (this.mode === 'camera' && !bgInCamera)) type = 'none';
    if (this.mode === 'window' && type === 'none') type = 'green';
    const src = type === 'image' || type === 'video' ? `/media/background?${bg.rev}` : '';
    const key = `${type}|${src}|${type === 'color' ? bg.color : ''}`;
    if (key === this.backdropKey) return;
    this.backdropKey = key;
    this.backdrop.replaceChildren();
    this.backdrop.style.backgroundImage = '';
    this.backdrop.dataset.type = type;
    this.backdrop.style.backgroundColor = type === 'color' ? bg.color : type === 'green' ? GREEN : '';
    if (!src) return;
    const media = document.createElement(type === 'video' ? 'video' : 'img');
    if (type === 'video') Object.assign(media, { muted: true, loop: true, autoplay: true, playsInline: true });
    else media.alt = '';
    media.src = src;
    this.backdrop.append(media);
  }

  // skin: { png, slim, expr } as saved in the settings.
  async setSkin(skin) {
    const turn = (this.skinTurn = (this.skinTurn ?? 0) + 1);
    const { img, k } = normalizeSkin(await readImage(skin.png));
    if (turn === this.skinTurn) this.avatar.setSkin({ img, k, slim: skin.slim, expr: unpackExpressions(skin.expr, k) });
  }

  setFrame(frame) {
    this.target = frame;
  }

  #resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h || !this.look) return;
    const size = [w, h, Math.min(2, devicePixelRatio) * this.look.scale];
    const changed = String(size) !== String(this.size);
    if (changed) {
      this.size = size;
      this.renderer.setPixelRatio(size[2]);
      this.renderer.setSize(w, h, false);
    }
    this.#resizeBackdrop(w, h);
    this.#aim(this.look.drift ? this.seconds : 0);
    // A new size empties the picture, and the next one may only come after it was shown.
    if (changed && this.shown) this.renderer.render(this.scene, this.camera);
  }

  #resizeBackdrop(w, h) {
    const { backdrop, figure } = this.filters(h);
    this.backdrop.style.filter = backdrop;
    this.canvas.style.filter = figure;
    const media = this.backdrop.firstChild;
    if (!media) return;
    const { fit, spill, filter } = this.picture(h);
    // A pattern of the picture, side by side: only the page can do that.
    const tiled = fit === 'tile' && media.tagName === 'IMG';
    this.backdrop.style.backgroundImage = tiled ? `url("${media.src}")` : '';
    media.style.visibility = tiled ? 'hidden' : '';
    Object.assign(media.style, { objectFit: fit === 'tile' ? 'none' : fit, filter, inset: `${-spill}px`, width: `${w + 2 * spill}px`, height: `${h + 2 * spill}px` });
  }

  // Points the camera. `drift` seconds move it slowly around the character.
  #aim(drift) {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    const { look, camera } = this;
    // A floor needs room below the feet, and above whoever walks to the front.
    const floored = look.floor !== 'none' && look.floor !== 'shadow';
    const framing = { ...(look.framing === 'tam' && floored ? { center: 14.2, height: 49 } : (FRAMINGS[look.framing] ?? FRAMINGS.bel)) };
    // And a name tag needs room above the head.
    if (look.tag.on) {
      const more = Math.max(0, NECK + 0.9 + look.tag.height + TAG_HEIGHT * look.tag.size - (framing.center + framing.height / 2));
      framing.center += more / 2;
      framing.height += more;
    }
    camera.aspect = w / h;
    // Fit by height; in narrow windows keep both raised arms inside.
    const breathe = 1 + 0.04 * Math.sin(drift * 0.31);
    const height = (Math.max(framing.height, (framing.height * 0.8) / camera.aspect) / look.zoom) * breathe;
    camera.fov = look.fov;
    const distance = height / 2 / Math.tan((look.fov * Math.PI) / 360);
    const yaw = (look.camYaw * Math.PI) / 180 + 0.38 * Math.sin(drift * 0.45);
    const pitch = (look.camPitch * Math.PI) / 180 + 0.07 * Math.sin(drift * 0.27);
    const target = new THREE.Vector3(0, framing.center, 0);
    camera.position.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(distance).add(target);
    if (this.behind) {
      for (const point of [target, camera.position]) point.y -= NECK;
      for (const point of [target, camera.position]) point.applyQuaternion(this.behind.turn).add(this.behind.neck);
    }
    camera.lookAt(target);
    // Slide the picture instead of the camera, so the perspective stays put.
    camera.setViewOffset(w, h, -look.offX * w, look.offY * h, w, h);
    camera.updateProjectionMatrix();
  }

  // The camera goes along with the head, where it goes and where it looks.
  #follow(dt) {
    const { head } = this.avatar;
    if (!this.look.follow || !head) {
      this.behind = null;
      return false;
    }
    head.updateWorldMatrix(true, false);
    const neck = new THREE.Vector3().setFromMatrixPosition(head.matrixWorld);
    const turn = head.getWorldQuaternion(new THREE.Quaternion());
    // Tilting the head must not tilt the picture.
    turn.setFromEuler(Object.assign(new THREE.Euler().setFromQuaternion(turn, 'YXZ'), { z: 0 }));
    this.behind ??= { neck, turn };
    this.behind.neck.lerp(neck, 1 - Math.exp(-dt / 0.06));
    this.behind.turn.slerp(turn, 1 - Math.exp(-dt / 0.06));
    return true;
  }

  #tick(now) {
    if (this.gone) return;
    requestAnimationFrame((t) => this.#tick(t));
    if (!this.look || !this.target) return;
    const elapsed = now - this.last;
    if (this.look.fps && elapsed < 1000 / this.look.fps - 2) return;
    this.last = now;
    this.fps = this.fps * 0.95 + (1000 / Math.max(1, elapsed)) * 0.05;
    this.shown = followFrame(this.shown, this.target, Math.min(0.1, elapsed / 1000));
    this.avatar.apply(this.shown);
    const followed = Boolean(this.behind);
    const follows = this.#follow(Math.min(0.1, elapsed / 1000));
    const seconds = (this.seconds = (performance.timeOrigin + now) / 1000 % 1e5);
    this.particles.update(seconds);
    this.ground.update(seconds, this.shown.g);
    this.seat.update(this.look.legs ? this.shown.s : 0, this.shown.o[0], this.shown.o[2]);
    for (const lamp of this.avatar.lamps) lamp.intensity = this.look.shading ? 13 + 2 * Math.sin(seconds * 11) + Math.sin(seconds * 23) : 0;
    this.avatar.swing(seconds, Math.min(0.3, elapsed / 1000));
    if (this.look.drift || follows || followed) this.#aim(this.look.drift ? seconds : 0);
    this.tag.update(this.avatar.head, this.camera, this.look.size);
    this.renderer.render(this.scene, this.camera);
    this.onDraw?.(); // the picture is only readable right after drawing it
  }

  dispose() {
    this.gone = true;
    this.resizer.disconnect();
    this.particles.dispose();
    this.ground.dispose();
    this.seat.dispose();
    this.tag.dispose();
    this.lamps.dispose();
    this.avatar.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

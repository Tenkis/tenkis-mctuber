// A face that moves without steps: lids slide down over the eyes, pupils look around,
// brows go up and down, and the mouth opens as far as the lips do. Everything is built
// from the painted faces, so it fits any skin and follows what is drawn in the editor.
import * as THREE from '/vendor/three/three.module.js';
import { drawMouth, drawRig, FINE, lipsOf } from './face-rig.js';
import { faceParts } from './face-parts.js';
import { pen } from './pen.js';

const SIZE = 8 * FINE;

const css = ([r, g, b]) => `rgb(${r} ${g} ${b})`;
const step = (n) => Math.round(n * FINE) / FINE;

export class LiveFace {
  constructor() {
    // Two layers side by side: on the face, and on the outer layer over it.
    this.canvas = Object.assign(document.createElement('canvas'), { width: 2 * SIZE, height: SIZE });
    this.ctx = pen(this.canvas);
    this.texture = new THREE.CanvasTexture(this.canvas);
    Object.assign(this.texture, { magFilter: THREE.NearestFilter, minFilter: THREE.LinearFilter, generateMipmaps: false, colorSpace: THREE.SRGBColorSpace });
    this.material = new THREE.MeshPhongMaterial({ map: this.texture, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
    this.sheets = [0, 1].map((layer) => {
      const geometry = new THREE.PlaneGeometry(8, 8);
      const uv = geometry.getAttribute('uv');
      for (let i = 0; i < 4; i++) uv.setX(i, (uv.getX(i) + layer) / 2);
      const sheet = new THREE.Mesh(geometry, this.material);
      sheet.receiveShadow = true;
      return sheet;
    });
    // The face made in the designer lies just above.
    this.rigCanvas = Object.assign(document.createElement('canvas'), { width: 8 * FINE, height: 8 * FINE });
    this.rigCtx = pen(this.rigCanvas);
    this.rigTexture = Object.assign(new THREE.CanvasTexture(this.rigCanvas), { colorSpace: THREE.SRGBColorSpace, anisotropy: 4 });
    this.rigMaterial = new THREE.MeshPhongMaterial({ map: this.rigTexture, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -6 });
    this.rigSheet = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), this.rigMaterial);
    this.rigSheet.receiveShadow = true;
    this.group = new THREE.Group();
    this.group.add(...this.sheets, this.rigSheet);
    this.group.position.y = 4;
  }

  // depth: how far the outer layer stands out.
  setDepth(depth) {
    this.sheets[0].position.z = 4.005;
    this.sheets[1].position.z = 4.005 + depth;
    this.depth = depth;
    this.#placeRig();
  }

  setSkin(normal, expr, k) {
    this.parts = faceParts(normal, expr, k);
    this.lips = lipsOf(this.parts.mouth);
    this.mood = 0;
    this.key = '';
  }

  #placeRig() {
    this.rigSheet.position.z = 4.012 + (this.options?.rig?.layer === 1 ? this.depth ?? 0 : 0);
  }

  // options: { live, pupils: 'auto' | 'on' | 'off', pupilColor, brows, rig }
  setOptions(options) {
    this.options = options;
    this.key = this.rigKey = '';
    this.#placeRig();
  }

  // The parts drawn by hand; everything else is left to the rest of the face.
  #showRig(face) {
    const { rig } = this.options;
    this.rigSheet.visible = Boolean(rig?.eyes || rig?.mouth);
    if (!this.rigSheet.visible) return;
    const key = `${rig.rev}|${face.map((n) => Math.round(n * 60)).join()}`;
    if (key === this.rigKey) return;
    this.rigKey = key;
    drawRig(this.rigCtx, rig, face);
    this.rigTexture.needsUpdate = true;
  }

  show(face) {
    this.#showRig(face);
    const { live, rig } = this.options;
    const [aside, up, brow, smile, lidL, lidR, open, uneven = 0, width = 0] = face;
    for (const sheet of this.sheets) sheet.visible = live && !(rig?.eyes && rig?.mouth);
    if (!this.parts || !this.sheets[0].visible) return;
    const key = face.map((n) => Math.round(n * 40)).join();
    if (key === this.key) return;
    this.key = key;
    this.ctx.clearRect(0, 0, 2 * SIZE, SIZE);
    for (const eye of rig?.eyes ? [] : this.parts.eyes) {
      const lid = eye.side === 'left' ? lidL : lidR;
      const raised = this.options.brows ? Math.max(-1, Math.min(1, brow + (eye.side === 'left' ? uneven : -uneven))) : 0;
      this.#eye(eye, aside, up, lid, raised);
      if (this.options.brows) this.#brow(eye, raised, lid, smile);
    }
    if (this.parts.mouth && !rig?.mouth && open >= 0) this.#mouth(this.parts.mouth, open, smile, width);
    this.texture.needsUpdate = true;
  }

  // In pixels of the skin, from the top left corner of the face.
  #box(layer, color, x0, y0, x1, y1) {
    const [a, b, c, d] = [Math.max(0, x0), Math.max(0, y0), Math.min(8, x1), Math.min(8, y1)].map(step);
    if (c <= a || d <= b) return;
    this.ctx.fillStyle = css(color);
    this.ctx.fillRect((a + 8 * layer) * FINE, b * FINE, (c - a) * FINE, (d - b) * FINE);
  }

  // Many skins have hair where the brows would be, so the eyes show them as well: they
  // widen in surprise, and a frown pushes them down at the nose.
  #eye(eye, aside, up, lid, raised) {
    const { layer, x0, x1, y0, y1, white, closed } = eye;
    if (closed.thin && raised > 0.15 && lid < 0.3) this.#box(layer, white, x0, y0 - raised * 0.38 * (1 - lid / 0.3), x1, y0);
    const pupil = this.#pupil(eye);
    if (pupil && lid < 0.97) {
      this.#box(layer, white, x0, y0, x1, y1);
      // The avatar's left is on the right of its face. Up and down there is less room.
      const [px, py] = [pupil.x + aside * 0.6, pupil.y - up * 0.28 * Math.min(1.6, y1 - y0)];
      this.#box(layer, pupil.color, Math.max(x0, px), Math.max(y0, py), Math.min(x1, px + pupil.w), Math.min(y1, py + pupil.h));
    }
    if (raised < -0.15 && lid < 0.6) {
      const columns = 8;
      for (let i = 0; i < columns; i++) {
        const [a, b] = [i, i + 1].map((n) => x0 + ((x1 - x0) * n) / columns);
        const inward = eye.side === 'right' ? (i + 0.5) / columns : 1 - (i + 0.5) / columns;
        this.#box(layer, closed.lid ?? eye.under, a, y0, b, y0 + Math.min(1, y1 - y0) * -raised * 0.6 * inward);
      }
    }
    if (lid < 0.03) return;
    // The painted closed eye slides down from above, its lashes first.
    const height = y1 - y0;
    const edge = y0 + height * lid;
    if (closed.thin) {
      this.#box(layer, closed.lid, x0, y0, x1, edge);
      this.#box(layer, closed.line, x0, Math.max(y0, edge - 0.34), x1, edge);
      return;
    }
    for (const { x, y, w, h, color } of closed.dots) {
      const top = y - height * (1 - lid);
      this.#box(layer, color, x, Math.max(y0, top), x + w, top + h);
    }
  }

  #pupil({ iris, x0, x1, y0, y1 }) {
    const { pupils, pupilColor } = this.options;
    if (pupils === 'off') return null;
    if (iris) return iris;
    if (pupils !== 'on') return null;
    const w = Math.min(1, (x1 - x0) / 2);
    const h = Math.min(y1 - y0, Math.max(1, (y1 - y0) * 0.75));
    const color = [1, 3, 5].map((i) => parseInt(pupilColor.slice(i, i + 2), 16));
    return { x: (x0 + x1 - w) / 2, y: (y0 + y1 - h) / 2, w, h, color };
  }

  #brow({ layer, x0, x1, y0, side, brow }, raised, lid, smile) {
    if (!brow) return;
    const { color, under, drawn } = brow;
    if (drawn) this.#box(layer, under, x0, y0 - 1, x1, y0);
    // A frown goes down at the nose, a surprise up as a whole.
    const y = y0 - 0.85 - (raised > 0 ? raised * 0.55 : raised * 0.3) + lid * 0.12 - Math.max(0, smile) * 0.08;
    const [nose, temple] = [Math.max(0, -raised) * 0.35, 0];
    const parts = 4;
    for (let i = 0; i < parts; i++) {
      const [a, b] = [x0 + ((x1 - x0) * i) / parts, x0 + ((x1 - x0) * (i + 1)) / parts];
      // The avatar's right eye is on the left, so its nose side is on the right.
      const inward = side === 'right' ? (i + 0.5) / parts : 1 - (i + 0.5) / parts;
      const drop = nose * inward + temple;
      this.#box(layer, color, a, y + drop, b, y + drop + 0.5);
    }
  }

  // The skin's own mouth stays as it is until it has to move.
  #mouth({ layer, under, own }, open, smile, width) {
    // Once a smile has begun, a little less of it is still one.
    this.mood = Math.abs(smile) > (this.mood ? 0.08 : 0.16) ? Math.sign(smile) : 0;
    if (own.length && open < 0.06 && !this.mood) return;
    for (const spot of own) this.#box(layer, under, spot.x, spot.y, spot.x + spot.w, spot.y + spot.h);
    this.ctx.save();
    this.ctx.translate(layer * SIZE, 0);
    this.ctx.beginPath();
    this.ctx.rect(0, 0, SIZE, SIZE);
    this.ctx.clip();
    this.ctx.imageSmoothingEnabled = false;
    drawMouth(this.ctx, { lips: this.lips, rev: 0 }, { smile, open, width, mood: this.mood });
    this.ctx.restore();
  }

  dispose() {
    this.texture.dispose();
    this.material.dispose();
    this.rigTexture.dispose();
    this.rigMaterial.dispose();
    for (const sheet of [...this.sheets, this.rigSheet]) sheet.geometry.dispose();
  }
}

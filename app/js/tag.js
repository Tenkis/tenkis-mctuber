// The name above the head, in letters made of square dots or in smooth ones.
import * as THREE from '/vendor/three/three.module.js';
import { pen } from './pen.js';

const DOTS = '700 16px Consolas, "Courier New", monospace';
const SMOOTH = '600 72px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
export const TAG_HEIGHT = 3; // pixels of the skin

// Letters of whole dots: small text, every pixel either there or not.
function dotted(text) {
  const [rows, line, dot] = [20, 15, 5];
  const small = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  small.font = DOTS;
  const wide = Math.max(1, Math.ceil(small.measureText(text).width));
  Object.assign(small.canvas, { width: wide, height: rows });
  Object.assign(small, { font: DOTS, textBaseline: 'alphabetic', fillStyle: '#fff' });
  small.fillText(text, 0, line);
  const { data } = small.getImageData(0, 0, wide, rows);
  return {
    size: [wide * dot, rows * dot],
    room: [5 * dot, dot],
    shift: dot,
    print(ctx, left, top) {
      for (let y = 0; y < rows; y++) for (let x = 0; x < wide; x++) if (data[(y * wide + x) * 4 + 3] > 140) ctx.fillRect(left + x * dot, top + y * dot, dot, dot);
    },
  };
}

function smooth(text) {
  const measure = document.createElement('canvas').getContext('2d');
  measure.font = SMOOTH;
  return {
    size: [Math.max(1, Math.ceil(measure.measureText(text).width)), 100],
    room: [26, 5],
    shift: 5,
    print(ctx, left, top) {
      Object.assign(ctx, { font: SMOOTH, textBaseline: 'middle' });
      ctx.fillText(text, left, top + 52);
    },
  };
}

const parts = (color) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));

export class NameTag {
  constructor(scene) {
    this.scene = scene;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ transparent: true, toneMapped: false }));
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  // look: { on, text, name, size, color, back, backColor, shadow, font: 'dots' | 'smooth',
  // way: 'still' | 'turns' | 'head', height }
  set(look) {
    this.look = look;
    const text = (look.text || look.name).trim();
    this.mesh.visible = look.on && Boolean(text);
    // A tag that faces the camera is never behind anything.
    const inside = look.way !== 'still';
    Object.assign(this.mesh.material, { depthTest: inside, depthWrite: inside, side: inside ? THREE.DoubleSide : THREE.FrontSide });
    this.mesh.renderOrder = 999;
    const key = JSON.stringify([text, look.color, look.back, look.backColor, look.shadow, look.font]);
    if (!this.mesh.visible || key === this.key) return;
    this.key = key;

    const { size, room, shift, print } = look.font === 'smooth' ? smooth(text) : dotted(text);
    const canvas = Object.assign(document.createElement('canvas'), { width: size[0] + 2 * room[0], height: size[1] + 2 * room[1] });
    const ctx = pen(canvas);
    ctx.fillStyle = `rgb(${parts(look.backColor).join(' ')} / ${look.back})`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (look.shadow) {
      ctx.fillStyle = `rgb(${parts(look.color).map((n) => n >> 2).join(' ')})`;
      print(ctx, room[0] + shift, room[1] + shift);
    }
    ctx.fillStyle = look.color;
    print(ctx, ...room);
    this.ratio = canvas.width / canvas.height;
    this.mesh.material.map?.dispose();
    const map = new THREE.CanvasTexture(canvas);
    Object.assign(map, { magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, colorSpace: THREE.SRGBColorSpace, anisotropy: 8 });
    Object.assign(this.mesh.material, { map, needsUpdate: true });
  }

  // head: the bone of the head, whose origin is the neck. scale: size of the character.
  update(head, camera, scale = 1) {
    if (!this.mesh.visible || !head) return;
    const { size, way, height } = this.look;
    const high = TAG_HEIGHT * size;
    head.updateWorldMatrix(true, false);
    const middle = height + high / 2;
    this.mesh.scale.set(high * this.ratio * scale, high * scale, 1);
    if (way === 'head') {
      this.mesh.position.set(0, middle, 0).applyMatrix4(head.matrixWorld);
      head.getWorldQuaternion(this.mesh.quaternion);
      return;
    }
    this.mesh.position.setFromMatrixPosition(head.matrixWorld);
    this.mesh.position.y += middle * scale;
    if (way === 'still') return this.mesh.quaternion.copy(camera.quaternion);
    // Round with the head, but always upright.
    const ahead = new THREE.Vector3(0, 0, 1).transformDirection(head.matrixWorld);
    this.mesh.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(ahead.x, ahead.z));
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.map?.dispose();
    this.mesh.material.dispose();
  }
}

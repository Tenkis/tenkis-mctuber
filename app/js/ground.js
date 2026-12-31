// A floor of blocks under the character, patterns made up here.
import * as THREE from '/vendor/three/three.module.js';
import { pen } from './pen.js';

// Wide and deep enough to walk about on, with room for a step at every edge.
const [WIDTH, HEIGHT, DEPTH] = [96, 16, 72];
const MIDDLE = -4; // there is more to walk to the back than to the front
const noise = (x, y, salt) => {
  const n = Math.sin(x * 12.9898 + y * 78.233 + salt * 37.719) * 43758.5453;
  return n - Math.floor(n);
};
const pick = (colors, x, y, salt) => colors[Math.floor(noise(x, y, salt) * colors.length)];

const GRASS = ['#6dbb45', '#7bc94f', '#5faa3b', '#6dbb45', '#74c24a'];
const DIRT = ['#8a5a3b', '#7a4e33', '#9b6a47', '#6c442d'];
const STONE = ['#8b9097', '#7e838a', '#989da3', '#858a91'];
const WOOD = ['#b98a55', '#ae7f4c', '#c2955f'];
const DISCO = ['#ff4fa3', '#4db3ff', '#ffc83d', '#6dd15a', '#a06bff', '#ff6a4d'];

// Blocks are 16 pixels wide; `side` is false for the top.
const FLOORS = {
  grass: (x, y, side) => (side && y >= 2 + Math.floor(noise(x, 0, 5) * 3) ? pick(DIRT, x, y, 2) : pick(GRASS, x, y, 1)),
  stone: (x, y) => {
    const seam = x % 16 === 0 || y % 16 === 0 || (noise(x >> 2, y >> 1, 9) > 0.86 && x % 4 !== 0);
    return seam ? '#6a6f76' : pick(STONE, x >> 1, y >> 1, 3);
  },
  wood: (x, y) => {
    const board = Math.floor(y / 4);
    if (y % 4 === 3 || (x + Math.floor(noise(board, 0, 7) * 16)) % 16 === 0) return '#87602f';
    return pick(WOOD, x >> 2, y, 4);
  },
  disco: (x, y, side, beat) => (side || x % 8 === 0 || y % 8 === 0 ? '#1d2027' : pick(DISCO, x >> 3, y >> 3, beat % 97)),
};
export const FLOOR_NAMES = ['none', 'shadow', ...Object.keys(FLOORS)];

function paint(canvas, color, side, beat = 0) {
  const ctx = pen(canvas);
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      ctx.fillStyle = color(x, y, side, beat);
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

// The squares of the dance floor in new colours. They are painted whole, because this
// happens twice a second while somebody dances.
function light(canvas, beat) {
  const ctx = pen(canvas);
  for (let y = 0; y < canvas.height; y += 8) {
    for (let x = 0; x < canvas.width; x += 8) {
      ctx.fillStyle = FLOORS.disco(x + 1, y + 1, false, beat);
      ctx.fillRect(x + 1, y + 1, 7, 7);
    }
  }
}

export class Ground {
  constructor(scene) {
    this.scene = scene;
    this.kind = 'none';
  }

  set(kind) {
    if (kind === this.kind) return;
    this.dispose();
    this.kind = kind;
    if (kind === 'shadow') {
      // Nothing but the shadow, for a picture behind it that has its own floor.
      this.materials = [new THREE.ShadowMaterial({ opacity: 0.35 })];
      this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), this.materials[0]);
      this.mesh.rotation.x = -Math.PI / 2;
      this.mesh.receiveShadow = true;
      this.scene.add(this.mesh);
      return;
    }
    const color = FLOORS[kind];
    if (!color) return;
    const face = (width, height, side) => {
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      paint(canvas, color, side);
      const map = new THREE.CanvasTexture(canvas);
      Object.assign(map, { magFilter: THREE.NearestFilter, minFilter: THREE.LinearMipmapLinearFilter, colorSpace: THREE.SRGBColorSpace, anisotropy: 8, wrapT: THREE.RepeatWrapping });
      return new THREE.MeshLambertMaterial({ map });
    };
    const [end, top, front] = [face(DEPTH, HEIGHT, true), face(WIDTH, DEPTH, false), face(WIDTH, HEIGHT, true)];
    if (kind === 'disco') Object.assign(top, { emissive: new THREE.Color('#ffffff'), emissiveMap: top.map, emissiveIntensity: 0.55 });
    this.top = top;
    this.materials = [end, top, front];
    this.mesh = new THREE.Mesh(new THREE.BoxGeometry(WIDTH, HEIGHT, DEPTH), [end, end, top, front, front, front]);
    this.mesh.position.set(0, -HEIGHT / 2, MIDDLE);
    this.mesh.receiveShadow = true;
    this.scene.add(this.mesh);
  }

  // Whoever walks leaves the floor behind. The dance floor changes colours twice a second.
  update(seconds, travel = 0) {
    if (this.top) this.top.map.offset.y = -((travel / DEPTH) % 1);
    if (this.kind !== 'disco') return;
    const beat = Math.floor(seconds * 2);
    if (beat === this.beat) return;
    this.beat = beat;
    light(this.top.map.image, beat);
    this.top.map.needsUpdate = true;
  }

  dispose() {
    if (!this.mesh) return;
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    for (const material of this.materials) {
      material.map?.dispose();
      material.dispose();
    }
    this.mesh = this.top = null;
  }
}

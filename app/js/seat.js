// The stool somebody sits on at a desk. It stands on the floor and goes along.
import * as THREE from '/vendor/three/three.module.js';
import { pen } from './pen.js';

export const SEAT = 10; // height of its top; the hips of a sitting character are 2 above

const WOOD = ['#b98a55', '#ae7f4c', '#c2955f', '#a87846'];
const grain = (x, y) => {
  const n = Math.sin(x * 12.9898 + y * 78.233 + 41.7) * 43758.5453;
  return n - Math.floor(n);
};

function planks() {
  const canvas = Object.assign(document.createElement('canvas'), { width: 16, height: 16 });
  const ctx = pen(canvas);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      ctx.fillStyle = y % 4 === 3 ? '#87602f' : WOOD[Math.floor(grain(x >> 2, y) * WOOD.length)];
      ctx.fillRect(x, y, 1, 1);
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  return Object.assign(map, { magFilter: THREE.NearestFilter, minFilter: THREE.LinearMipmapLinearFilter, colorSpace: THREE.SRGBColorSpace });
}

// A box whose sides show as many pixels of the picture as they are long.
function block(size, place, material) {
  const geometry = new THREE.BoxGeometry(...size);
  const uv = geometry.getAttribute('uv');
  const [w, h, d] = size;
  [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]].forEach(([across, up], side) => {
    for (let i = side * 4; i < side * 4 + 4; i++) uv.setXY(i, (uv.getX(i) * across) / 16, (uv.getY(i) * up) / 16);
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(...place);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

export class Seat {
  constructor(scene) {
    this.scene = scene;
  }

  // `shown`: 0..1, it grows out of the floor. x, z: where the character sits.
  update(shown, x, z = 0) {
    const visible = shown > 0.02;
    if (visible && !this.group) {
      this.material = new THREE.MeshLambertMaterial({ map: planks() });
      this.group = new THREE.Group();
      this.group.add(block([12, 2, 10], [0, SEAT - 1, -0.5], this.material));
      for (const [lx, lz] of [[-4.5, 3], [4.5, 3], [-4.5, -4], [4.5, -4]]) this.group.add(block([2, SEAT - 2, 2], [lx, (SEAT - 2) / 2, lz], this.material));
      this.group.add(block([7, 1.5, 1], [0, 3, 3], this.material));
      this.scene.add(this.group);
    }
    if (!this.group) return;
    this.group.visible = visible;
    this.group.position.set(x, 0, z);
    this.group.scale.y = Math.max(0.02, shown);
  }

  dispose() {
    if (!this.group) return;
    this.scene.remove(this.group);
    this.group.traverse((part) => part.geometry?.dispose());
    this.material.map.dispose();
    this.material.dispose();
    this.group = null;
  }
}

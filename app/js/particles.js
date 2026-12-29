// Small cubes floating around the character: snow, confetti or sparks.
import * as THREE from '/vendor/three/three.module.js';

const KINDS = {
  snow: { count: 170, size: 0.4, fall: 3.2, sway: 1.2, spin: 0.4, colors: ['#ffffff', '#e4eefc', '#f7fbff'] },
  confetti: { count: 170, size: 0.55, fall: 7, sway: 1.8, spin: 5, colors: ['#ff5a4d', '#ffc83d', '#6dd15a', '#4db3ff', '#c77dff'] },
  sparks: { count: 90, size: 0.42, fall: -2.2, sway: 1, spin: 1, colors: ['#ffe27a', '#fff6cf', '#b8f07a'], glow: true },
};
export const PARTICLE_NAMES = ['none', ...Object.keys(KINDS)];

const HEIGHT = 46;
const random = (i, salt) => {
  const n = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return n - Math.floor(n);
};

export class Particles {
  constructor(scene) {
    this.scene = scene;
    this.kind = 'none';
    this.matrix = new THREE.Matrix4();
    this.turn = new THREE.Quaternion();
    this.angles = new THREE.Euler();
    this.at = new THREE.Vector3();
    this.size = new THREE.Vector3();
  }

  set(kind) {
    if (kind === this.kind) return;
    this.kind = kind;
    this.dispose();
    const look = KINDS[kind];
    if (!look) return;
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), look.count);
    if (look.glow) this.mesh.material = new THREE.MeshBasicMaterial();
    this.mesh.frustumCulled = false;
    const color = new THREE.Color();
    for (let i = 0; i < look.count; i++) this.mesh.setColorAt(i, color.set(look.colors[i % look.colors.length]));
    this.scene.add(this.mesh);
  }

  // Positions depend on time alone, so every viewer shows about the same thing.
  update(seconds) {
    if (!this.mesh) return;
    const { fall, sway, spin, size, glow } = KINDS[this.kind];
    for (let i = 0; i < this.mesh.count; i++) {
      const [a, b, c, d] = [1, 2, 3, 4].map((salt) => random(i, salt));
      const y = (((b * HEIGHT - seconds * fall * (0.7 + d * 0.6)) % HEIGHT) + HEIGHT) % HEIGHT;
      // Kept in front of and behind the body, not inside it.
      const z = c < 0.6 ? -8 - c * 22 : 6 + (c - 0.6) * 16;
      this.at.set((a - 0.5) * 56 + Math.sin(seconds * (0.5 + d) + i) * sway, y, z);
      this.turn.setFromEuler(this.angles.set(seconds * spin * (a - 0.5) + i, seconds * spin * d, i));
      const scale = size * (0.6 + d * 0.8) * (glow ? 0.4 + 0.6 * Math.abs(Math.sin(seconds * 1.3 + i)) : 1);
      this.mesh.setMatrixAt(i, this.matrix.compose(this.at, this.turn, this.size.setScalar(scale)));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    if (!this.mesh) return;
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
    this.mesh = null;
  }
}

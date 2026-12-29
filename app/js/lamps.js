// Lights that were added to the scene by hand, and marks that show where all lights are.
import * as THREE from '/vendor/three/three.module.js';

const MIDDLE = new THREE.Vector3(0, 18, 0);

// A light like the sun, whose shadow covers the character wherever it walks.
export function makeSun() {
  const sun = new THREE.DirectionalLight();
  sun.shadow.normalBias = 0.06;
  sun.shadow.bias = -0.0006;
  Object.assign(sun.shadow.camera, { left: -54, right: 54, top: 46, bottom: -46, near: 1, far: 260 });
  sun.target.position.copy(MIDDLE);
  return sun;
}

export function setShadow(light, on, size, power) {
  light.castShadow = on;
  light.shadow.intensity = power;
  if (light.shadow.mapSize.x === size) return;
  light.shadow.mapSize.set(size, size);
  light.shadow.map?.dispose();
  light.shadow.map = null;
}

export class Lamps {
  constructor(scene) {
    this.group = new THREE.Group();
    this.marks = new THREE.Group();
    this.scene = scene;
    scene.add(this.group, this.marks);
    this.kinds = '';
    this.lights = [];
  }

  // list: { on, kind: 'sun' | 'lamp', color, power, x, y, z, range, shadow }. bright: the
  // strength of a light of power 1.
  set(list, { bright, shaded, shadows, size, power }) {
    const kinds = list.map(({ kind }) => kind).join();
    if (kinds !== this.kinds) {
      this.kinds = kinds;
      for (const light of this.lights) light.dispose();
      this.group.clear();
      this.lights = list.map(({ kind }) => (kind === 'sun' ? makeSun() : new THREE.PointLight('#ffffff', 0, 0, 0)));
      for (const light of this.lights) this.group.add(light, ...(light.target ? [light.target] : []));
    }
    this.lights.forEach((light, i) => {
      const { on, color, power: strength, x, y, z, range, shadow } = list[i];
      light.visible = shaded && on;
      light.color.set(color);
      light.intensity = bright * strength;
      light.position.set(x, y, z);
      if (light.isPointLight) {
        light.distance = range;
        Object.assign(light.shadow, { bias: -0.002, normalBias: 0.1 });
      }
      // Six pictures for a lamp are a lot, so they are smaller.
      setShadow(light, shadows && shadow, light.isPointLight ? Math.min(1024, size) : size, power);
    });
  }

  // Shows where the lights stand: a small block each, and which way it shines.
  mark(lights) {
    for (const mark of this.marks.children) {
      mark.geometry.dispose();
      mark.material.dispose();
    }
    this.marks.clear();
    for (const light of lights ?? []) {
      if (!light.visible || !light.intensity) continue;
      const block = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.4, 2.4), new THREE.MeshBasicMaterial({ color: light.color }));
      block.position.copy(light.position);
      const beam = new THREE.Line(new THREE.BufferGeometry().setFromPoints([light.position, light.position.clone().lerp(MIDDLE, 0.45)]), new THREE.LineBasicMaterial({ color: light.color }));
      this.marks.add(block, beam);
    }
  }

  dispose() {
    this.mark(null);
    for (const light of this.lights) light.dispose();
    this.scene.remove(this.group, this.marks);
  }
}

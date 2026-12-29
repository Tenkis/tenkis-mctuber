// Builds the 3D character out of a skin and poses it. 1 unit = 1 skin pixel,
// feet at y = 0, top of the head at y = 32.
import * as THREE from '/vendor/three/three.module.js';
import { drawCape } from './cape.js';
import { dropItem, makeItem } from './items.js';
import { LiveFace } from './live-face.js';
import { FACE_AT, HEAD_SIDES, PARTS, composeFace, composeSide, faceRects, headAt, partSize, readFace, unpack } from './skin-core.js';
import { smoothstep } from './solver.js';
import { Sway } from './sway.js';

// Each side of a box: corner where its texture starts (in half sizes), the
// directions of its texture's x and y, and which way it looks.
const SIDES = {
  front: { o: [-1, 1, 1], u: [1, 0, 0], v: [0, -1, 0], n: [0, 0, 1] },
  back: { o: [1, 1, -1], u: [-1, 0, 0], v: [0, -1, 0], n: [0, 0, -1] },
  right: { o: [-1, 1, -1], u: [0, 0, 1], v: [0, -1, 0], n: [-1, 0, 0] },
  left: { o: [1, 1, 1], u: [0, 0, -1], v: [0, -1, 0], n: [1, 0, 0] },
  top: { o: [-1, 1, -1], u: [1, 0, 0], v: [0, 0, 1], n: [0, 1, 0] },
  bottom: { o: [-1, -1, -1], u: [1, 0, 0], v: [0, 0, 1], n: [0, -1, 0] },
};

// Heights below the shoulder and hip, where an arm is 12 pixels long from 2 above it.
const KNEE = -6;
const HAND = -8.6;
const elbowAt = (row) => 2 - row;
const wristAt = (elbow) => Math.min(-7, elbow - 1.8);
const MAX_VOXELS_PER_PIXEL = 4;

class QuadSink {
  constructor(center, joint, wrist = null) {
    this.center = center;
    this.joint = joint; // height of the elbow or knee, or null
    this.wrist = wrist; // height of the wrist, or null
    this.bends = joint !== null;
    this.position = [];
    this.normal = [];
    this.uv = [];
    this.index = [];
    this.skinIndex = [];
    this.skinWeight = [];
  }

  // Corners in order around the quad, facing `towards`; uv has one pair per corner.
  quad(corners, uv, towards) {
    const [a, b, c] = corners;
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const flip = n[0] * towards[0] + n[1] * towards[1] + n[2] * towards[2] < 0;
    const l = (Math.hypot(...n) || 1) * (flip ? -1 : 1);
    n = n.map((x) => x / l);
    const first = this.position.length / 3;
    corners.forEach((p, i) => {
      const at = [p[0] + this.center[0], p[1] + this.center[1], p[2] + this.center[2]];
      this.position.push(...at);
      this.normal.push(...n);
      this.uv.push(...uv[i]);
      if (this.bends) this.#weigh(at[1]);
    });
    const order = flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
    this.index.push(...order.map((i) => first + i));
  }

  // Bones: 0 upper half, 1 lower half, 2 hand. A joint is a soft zone. The halves stay
  // boxes: a forearm that twists with the wrist looks like a wrung towel.
  #weigh(y) {
    const fore = 1 - smoothstep(-1.6, 1.6, y - this.joint);
    const hand = this.wrist === null ? 0 : 1 - smoothstep(-1, 1, y - this.wrist);
    this.skinIndex.push(0, 1, 2, 0);
    this.skinWeight.push(1 - fore, fore - hand, hand, 0);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.bends) {
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.skinIndex, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.skinWeight, 4));
    }
    g.setIndex(this.index);
    return g;
  }
}

function buildBase(rects, size, sink) {
  const half = size.map((n) => n / 2);
  for (const [side, [tx, ty, w, h]] of Object.entries(rects)) {
    const { o, u, v, n } = SIDES[side];
    const rows = sink.bends ? h : 1; // bending parts need a vertex row per pixel
    const step = h / rows;
    const at = (x, y) => [0, 1, 2].map((i) => o[i] * half[i] + u[i] * x + v[i] * y);
    const inset = 0.01;
    for (let r = 0; r < rows; r++) {
      const [y0, y1] = [r * step, (r + 1) * step];
      const uv = (x, y) => [(tx + x) / 64, 1 - (ty + y) / 64];
      sink.quad(
        [at(0, y0), at(w, y0), at(w, y1), at(0, y1)],
        [uv(inset, y0 + inset), uv(w - inset, y0 + inset), uv(w - inset, y1 - inset), uv(inset, y1 - inset)],
        n,
      );
    }
  }
}

// The outer layer becomes real blocks, or a thin shell as in the game (`flat`). Every block is wider at the top than at
// the bottom, so neighbouring sides of the box meet cleanly at the corners.
function buildOuter(rects, size, depth, solid, k, sink, flatLayer) {
  const half = size.map((n) => n / 2);
  const grow = half.map((n) => (n + depth) / n);
  const per = Math.min(k, MAX_VOXELS_PER_PIXEL);
  const s = 1 / per;
  for (const [side, [tx, ty, w, h]] of Object.entries(rects)) {
    const { o, u, v, n } = SIDES[side];
    const [cols, rows] = [w * per, h * per];
    const filled = new Uint8Array(cols * rows);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) filled[j * cols + i] = solid(tx + i * s, ty + j * s, s) ? 1 : 0;
    const has = (i, j) => i >= 0 && j >= 0 && i < cols && j < rows && filled[j * cols + i];
    const low = (x, y) => [0, 1, 2].map((a) => o[a] * half[a] + u[a] * x + v[a] * y);
    const high = (x, y) => low(x, y).map((p, a) => p * grow[a]);
    const back = v.map((x) => -x);
    const left = u.map((x) => -x);

    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        if (!has(i, j)) continue;
        const [x0, x1, y0, y1] = [i * s, (i + 1) * s, j * s, (j + 1) * s];
        const uv = (x, y) => [(tx + x) / 64, 1 - (ty + y) / 64];
        const mid = uv((x0 + x1) / 2 + 0.01 / k, (y0 + y1) / 2 + 0.01 / k);
        const flat = [mid, mid, mid, mid];
        const e = 0.04 * s;
        const top = per === k ? flat : [uv(x0 + e, y0 + e), uv(x1 - e, y0 + e), uv(x1 - e, y1 - e), uv(x0 + e, y1 - e)];
        sink.quad([high(x0, y0), high(x1, y0), high(x1, y1), high(x0, y1)], top, n);
        if (flatLayer) continue;
        if (!has(i, j - 1)) sink.quad([low(x0, y0), low(x1, y0), high(x1, y0), high(x0, y0)], flat, back);
        if (!has(i, j + 1)) sink.quad([low(x0, y1), low(x1, y1), high(x1, y1), high(x0, y1)], flat, v);
        if (!has(i - 1, j)) sink.quad([low(x0, y0), low(x0, y1), high(x0, y1), high(x0, y0)], flat, left);
        if (!has(i + 1, j)) sink.quad([low(x1, y0), low(x1, y1), high(x1, y1), high(x1, y0)], flat, u);
      }
    }
  }
}

// The outer layer of the head hangs from its top and lags behind. It never swings into
// the head, only along it or away from it.
function loosen(material, sway) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSway = sway;
    shader.vertexShader = `uniform vec3 uSway;\n${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vec3 off = cross(uSway, vec3(position.x, position.y - 8.0, position.z)) * clamp((8.0 - position.y) / 8.0, 0.0, 1.0);
      if (abs(position.x) > 3.99) off.x = position.x > 0.0 ? max(off.x, 0.0) : min(off.x, 0.0);
      if (abs(position.z) > 3.99) off.z = position.z > 0.0 ? max(off.z, 0.0) : min(off.z, 0.0);
      transformed += off;`,
    );
  };
  return material;
}

const FOLD = new THREE.Vector3();
const TURN = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const ASIDE = new THREE.Vector3(1, 0, 0);
const SHIRT = 0.45; // pixels of the skin that the shirt is drawn nearer

export class Avatar {
  constructor() {
    this.root = new THREE.Group();
    this.pelvis = new THREE.Group();
    this.pelvis.position.y = 12;
    this.torso = new THREE.Group();
    this.pelvis.add(this.torso);
    this.root.add(this.pelvis);
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    // Phong without a highlight is plain matt; the gloss setting adds one.
    this.baseMaterial = new THREE.MeshPhongMaterial();
    this.outerMaterial = new THREE.MeshPhongMaterial({ alphaTest: 0.5 });
    this.hairSway = { value: new THREE.Vector3() };
    this.hairMaterial = loosen(new THREE.MeshPhongMaterial({ alphaTest: 0.5 }), this.hairSway);
    this.hairShadow = loosen(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), this.hairSway);
    this.liveFace = new LiveFace();
    this.capeMaterial = new THREE.MeshPhongMaterial({ side: THREE.DoubleSide, alphaTest: 0.5 });
    this.sway = new Sway();
    this.model = { depth: 1, flat: false, outer: true, legs: true, elbows: true, elbowRow: 6, aim: 'wrist', twist: 0, twistOff: 0, gloss: 0, holes: false, hair: 0, live: null };
    this.meshes = [];
    this.limbs = [];
    this.faceKey = '';
    this.held = {}; // { L, R }: { name, item }
    this.cape = new THREE.Group();
    this.torso.add(this.cape);
  }

  get materials() {
    return [this.baseMaterial, this.outerMaterial, this.hairMaterial, this.capeMaterial, this.liveFace.material, this.liveFace.rigMaterial];
  }

  setSkin({ img, k, slim, expr }) {
    this.skin = { img, k, slim, expr };
    this.normalFace = readFace(img, k);
    this.canvas.width = img.width;
    this.canvas.height = img.height;
    this.ctx.putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
    this.texture?.dispose();
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.liveFace.setSkin(this.normalFace, expr, k);
    for (const material of [this.baseMaterial, this.outerMaterial, this.hairMaterial]) {
      material.map = this.texture;
      material.needsUpdate = true;
    }
    this.faceKey = '';
    this.#rebuild();
  }

  // depth: of the outer layer, flat: without sides. outer, legs: shown or not. elbows: do
  // they bend, elbowRow: how far down. aim: what an arm in one piece points at. twist: how much arms
  // turn with the hands, twistOff: and by how many degrees more. gloss: 0 is matt. holes: see through the skin's empty pixels. hair: how much it swings. live:
  // options of the live and the designed face.
  setModel(model) {
    const { depth, flat, elbowRow, holes, gloss } = this.model;
    this.model = model;
    if (model.gloss !== gloss) {
      for (const material of this.materials) {
        material.specular.setScalar(model.gloss * 0.45);
        material.shininess = 8 + 50 * model.gloss;
      }
    }
    if (model.holes !== holes) {
      // Empty pixels were marked by the smallest step of transparency.
      Object.assign(this.baseMaterial, { alphaTest: model.holes ? 0.998 : 0, side: model.holes ? THREE.DoubleSide : THREE.FrontSide, needsUpdate: true });
    }
    this.liveFace.setOptions(model.live);
    this.outerMaterial.side = this.hairMaterial.side = model.flat ? THREE.DoubleSide : THREE.FrontSide;
    if (!this.skin) return;
    if (model.depth !== depth || model.flat !== flat || model.elbowRow !== elbowRow) this.#rebuild();
    else this.#showParts();
  }

  #showParts() {
    const { outer, legs, depth } = this.model;
    this.liveFace.setDepth(Math.max(0.04, 0.5 * depth));
    this.faceKey = '';
    for (const mesh of this.meshes) mesh.visible = (outer || !mesh.userData.outer) && (legs || !mesh.userData.leg);
    if (this.frame) this.apply(this.frame);
  }

  // names: { L, R }; picture: pixels for items called 'file', or null.
  setItems(names, picture) {
    for (const side of ['L', 'R']) {
      const old = this.held[side];
      if (old?.name === names[side] && (names[side] !== 'file' || old.picture === picture)) continue;
      dropItem(old?.item);
      this.held[side] = { name: names[side], picture, item: makeItem(names[side], picture) };
    }
    this.#hold();
  }

  // cape: { kind, color, swing, tilt, thick }; picture: pixels for a cape called 'file', or null.
  setCape({ kind, color, swing, tilt, thick }, picture) {
    Object.assign(this, { capeSwing: swing, capeTilt: (tilt * Math.PI) / 180 });
    const key = `${kind}|${kind === 'plain' ? color : ''}|${thick}`;
    if (key === this.capeKey && picture === this.capePicture) return;
    Object.assign(this, { capeKey: key, capePicture: picture });
    for (const mesh of [...this.cape.children]) {
      mesh.geometry.dispose();
      mesh.removeFromParent();
    }
    this.capeMaterial.map?.dispose();
    this.capeMaterial.map = null;
    const canvas = drawCape(kind, color, picture);
    if (!canvas) return;
    const map = new THREE.CanvasTexture(canvas);
    Object.assign(map, { magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter, generateMipmaps: false, colorSpace: THREE.SRGBColorSpace });
    Object.assign(this.capeMaterial, { map, needsUpdate: true });
    const sink = new QuadSink([0, -8, 0.5], null);
    buildBase(faceRects([0, 0], [10, 16, 1]), [10, 16, 1], sink);
    const mesh = new THREE.Mesh(sink.build(), this.capeMaterial);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.rotation.y = Math.PI;
    mesh.scale.z = Math.max(0.05, thick);
    this.cape.add(mesh);
  }

  // What a hand holds bends and turns with it.
  #hold() {
    ['L', 'R'].forEach((side, i) => {
      const item = this.held[side]?.item;
      if (!item || !this.limbs[i]) return;
      item.position.set(0, HAND - this.joints[1], 0);
      this.limbs[i].grip.add(item);
    });
  }

  get lamps() {
    return Object.values(this.held).flatMap(({ item }) => item?.lamp ?? []);
  }

  #rebuild() {
    const { img, k, slim, expr } = this.skin;
    for (const mesh of this.meshes) {
      mesh.geometry.dispose();
      mesh.skeleton?.dispose();
      mesh.removeFromParent();
    }
    this.meshes = [];

    // Pixels that any expression can make visible need a block of their own.
    const n = 8 * k;
    const extra = new Set();
    this.painted = new Set(); // sides of the head that expressions change, but the front
    for (const map of Object.values(expr)) {
      for (const [i, c] of map) {
        const side = HEAD_SIDES[Math.floor(i / (2 * n * n))];
        if (side !== 'front') this.painted.add(side);
        const rest = (i % (2 * n * n)) - n * n;
        if (rest < 0 || (c & 255) < 128) continue;
        const [fx, fy] = headAt(side)[1];
        extra.add((fy * k + Math.floor(rest / n)) * img.width + fx * k + (rest % n));
      }
    }
    const elbow = elbowAt(this.model.elbowRow);
    this.joints = [elbow, wristAt(elbow)];
    const solid = (x, y, s) => {
      const [px, py, size] = [Math.round(x * k), Math.round(y * k), Math.max(1, Math.round(s * k))];
      for (let j = py; j < py + size; j++) {
        for (let i = px; i < px + size; i++) {
          const at = j * img.width + i;
          if (img.data[at * 4 + 3] > 127 || extra.has(at)) return true;
        }
      }
      return false;
    };

    this.liveFace.group.removeFromParent();
    const add = (name, parent, position, center, joint = null) => {
      const bends = joint !== null;
      const size = partSize(name, slim);
      const depth = Math.max(0.04, (name === 'head' ? 0.5 : 0.27) * this.model.depth);
      const wrist = name.startsWith('arm') ? this.joints[1] : null;
      const base = new QuadSink(center, joint, wrist);
      buildBase(faceRects(PARTS[name].base, size), size, base);
      const outer = new QuadSink(center, joint, wrist);
      buildOuter(faceRects(PARTS[name].outer, size), size, depth, solid, k, outer, this.model.flat);

      const make = (sink, material) => {
        const mesh = bends ? new THREE.SkinnedMesh(sink.build(), material) : new THREE.Mesh(sink.build(), material);
        mesh.userData = { outer: material !== this.baseMaterial, leg: name.startsWith('leg') };
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        // A leaning torso cuts through the tops of the legs at a flat angle, which
        // tears both patterns apart. So the shirt counts as a little nearer.
        const nearer = name === 'body' ? SHIRT : 0;
        mesh.onBeforeRender = (_, __, camera) => {
          // Steps of a 24 bit depth buffer: they get coarser with the distance squared.
          const steps = (nearer * camera.near * 2 ** 24) / camera.position.lengthSq();
          Object.assign(material, { polygonOffset: nearer > 0, polygonOffsetUnits: -steps });
        };
        this.meshes.push(mesh);
        return mesh;
      };
      const meshes = [make(base, this.baseMaterial), make(outer, name === 'head' ? this.hairMaterial : this.outerMaterial)];
      if (name === 'head') meshes[1].customDepthMaterial = this.hairShadow;

      if (!bends) {
        const group = new THREE.Group();
        group.position.set(...position);
        group.add(...meshes);
        parent.add(group);
        return group;
      }

      const [upper, fore, hand, grip] = [new THREE.Bone(), new THREE.Bone(), new THREE.Bone(), new THREE.Group()];
      fore.position.set(center[0], joint, 0);
      upper.add(fore);
      hand.position.set(0, (wrist ?? joint) - joint, 0);
      fore.add(hand);
      hand.add(grip);
      meshes[0].add(upper);
      const skeleton = new THREE.Skeleton([upper, fore, hand]);
      for (const mesh of meshes) {
        parent.add(mesh);
        mesh.position.set(...position);
        // A hair thinner than the torso, so overlapping flat sides don't flicker.
        mesh.scale.z = 0.985;
      }
      parent.updateMatrixWorld(true);
      skeleton.calculateInverses();
      for (const mesh of meshes) mesh.bind(skeleton, mesh.matrixWorld);
      return { upper, fore, hand, grip };
    };

    for (const group of this.groups ?? []) group.removeFromParent();
    const body = add('body', this.torso, [0, 0, 0], [0, 6, 0]);
    this.head = add('head', this.torso, [0, 12, 0], [0, 4, 0]);
    this.groups = [body, this.head];
    this.head.add(this.liveFace.group);
    body.scale.set(1.01, 1, 1.01); // where it overlaps the legs, the shirt is in front
    const reach = slim ? 0.5 : 1;
    this.limbs = [
      add('armL', this.torso, [5, 10, 0], [reach, -4, 0], elbow),
      add('armR', this.torso, [-5, 10, 0], [-reach, -4, 0], elbow),
      add('legL', this.pelvis, [2, 0, 0], [0, -6, 0], KNEE),
      add('legR', this.pelvis, [-2, 0, 0], [0, -6, 0], KNEE),
    ];
    this.#hold();
    this.#showParts();
  }

  apply(frame) {
    this.frame = frame;
    if (!this.skin) return;
    this.root.position.set(frame.o[0], frame.o[1], frame.o[2] ?? 0);
    this.pelvis.quaternion.set(...frame.p);
    this.torso.quaternion.set(...frame.b);
    // A leaning torso lifts one edge off the legs: sink it until that edge touches.
    const [x, y, z, w] = frame.b;
    this.torso.position.y = -8 * Math.abs(x * y + z * w) - 4 * Math.abs(y * z - x * w);
    this.head.quaternion.set(...frame.h);
    this.limbs.forEach((limb, i) => {
      const [x, y, z, w, bend, twist, foldX = 0, foldZ = 0, ...shoulder] = frame.l[i];
      if (i < 2) limb.upper.position.set(shoulder[0] ?? 0, shoulder[1] ?? 0, shoulder[2] ?? 0);
      limb.upper.quaternion.set(x, y, z, w);
      const stiff = i < 2 && !this.model.elbows;
      // An arm in one piece points to where the hand would be.
      const [above, below] = [-this.joints[0], 10 + this.joints[0]];
      if (stiff && this.model.aim === 'wrist') limb.upper.rotateX(-Math.atan2(below * Math.sin(bend), above + below * Math.cos(bend)));
      // A straight arm turns along with its hand as a whole. A bent one only turns its
      // forearm, and not far: boxes that are wrung look broken.
      const turn = i < 2 ? twist * this.model.twist + ((i ? -1 : 1) * this.model.twistOff * Math.PI) / 180 : 0;
      const bent = stiff ? 0 : smoothstep(0.15, 0.6, Math.abs(bend));
      const whole = turn * (1 - bent);
      const wrung = Math.max(-0.5, Math.min(0.5, turn - whole));
      if (whole) limb.upper.rotateY(whole);
      limb.fore.quaternion.setFromAxisAngle(UP, -whole).multiply(TURN.setFromAxisAngle(ASIDE, stiff ? 0 : -bend)).multiply(TURN.setFromAxisAngle(UP, whole + wrung));
      limb.grip.rotation.y = twist - whole - wrung;
      const fold = stiff ? 0 : Math.hypot(foldX, foldZ);
      limb.hand.quaternion.identity();
      if (fold > 1e-3) limb.hand.quaternion.setFromAxisAngle(FOLD.set(-foldZ / fold, 0, foldX / fold).applyAxisAngle(UP, -whole - wrung), fold);
    });
    // A frame without `f` asks for the painted faces.
    const { live, rig } = this.model.live ?? {};
    const moves = Boolean(frame.f && (live || rig?.eyes || rig?.mouth));
    this.liveFace.group.visible = moves;
    if (moves) this.liveFace.show(frame.f);
    this.#showFace(moves && (live || rig.eyes) ? [0, 0] : frame.e, moves && (live || rig.mouth) ? 0 : frame.m, frame);
  }

  // Lets hair and cape swing. Call once per picture, after apply().
  swing(seconds, dt) {
    if (!this.frame) return;
    const { hair, cape } = this.sway.next(this.frame, seconds, dt);
    this.hairSway.value.set(...hair).multiplyScalar(0.55 * this.model.hair);
    if (!this.cape.children.length) return;
    // Somebody sitting has the stool behind the back.
    const tilt = this.capeTilt + 0.15 * (this.frame.s ?? 0);
    this.cape.position.set(0, 12, -2.05 - 0.27 * this.model.depth * (this.model.outer ? 1 : 0));
    this.cape.rotation.set(Math.max(0.03, tilt + cape[0] * this.capeSwing), 0, cape[1] * this.capeSwing);
  }

  dispose() {
    this.liveFace.dispose();
    this.capeMaterial.map?.dispose();
    this.texture?.dispose();
    for (const material of [...this.materials, this.hairShadow]) material.dispose();
  }

  // The front may be left to the live face, the other sides of the head never are.
  #showFace([left, right], mouth, { e, m }) {
    const key = `${left}${right}${mouth}${this.painted.size ? `${e}${m}` : ''}`;
    if (key === this.faceKey) return;
    this.faceKey = key;
    const { k, expr } = this.skin;
    const face = composeFace(this.normalFace, expr, k, { left, right }, mouth);
    const n = 8 * k;
    const print = (pixels, places) => places.forEach(([fx, fy], layer) => {
      const patch = this.ctx.createImageData(n, n);
      for (let i = 0; i < n * n; i++) patch.data.set(unpack(pixels[layer * n * n + i]), i * 4);
      this.ctx.putImageData(patch, fx * k, fy * k);
    });
    print(face, FACE_AT);
    for (const side of this.painted) print(composeSide(readFace(this.skin.img, k, side), expr, k, side, { left: e[0], right: e[1] }, m), headAt(side));
    this.texture.needsUpdate = true;
  }
}

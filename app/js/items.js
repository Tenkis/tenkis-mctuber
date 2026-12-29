// Things to hold. Drawn here pixel by pixel and turned into blocks; a picture of
// your own works too.
import * as THREE from '/vendor/three/three.module.js';

const COLORS = {
  w: '#eaf7fb', l: '#b9dbe6', s: '#86b3c6', g: '#f2b33d', G: '#c4842a', b: '#8a5a3b', B: '#6c442d',
  m: '#cfd6da', n: '#9aa5ad', k: '#23262d', K: '#343945', r: '#e0402f', R: '#b32c22', y: '#ffd23f',
  t: '#5faa3b', T: '#43832a', f: '#ffe98a', o: '#ff9d2e', p: '#8dff6a', P: '#d9ffc9',
};
const GLOWING = 'fopP';

// `grip`: the row inside the hand. `light`: colour it shines with.
const ITEMS = {
  sword: { grip: 14, rows: ['..w..', '.wls.', '.wls.', '.wls.', '.wls.', '.wls.', '.wls.', '.wls.', '.wls.', '.wls.', '.wls.', 'gwlsG', 'ggGGG', '..b..', '..B..', '..b..', '..g..'] },
  pickaxe: { grip: 11, rows: ['...lll...', '.lwwwwwl.', 'lws.b.lws', 'ls..B..ls', 's...b...s', '....B....', '....b....', '....B....', '....b....', '....B....', '....b....', '....B....', '....b....', '....B....'] },
  mic: { grip: 8, thick: 3, rows: ['.nmn.', 'nmnmn', 'mnmnm', 'nmnmn', '.nmn.', '.rrr.', '.KkK.', '.KkK.', '.KkK.', '.KkK.', '.KkK.', '.kkk.'] },
  torch: { grip: 7, thick: 2, light: '#ff9d3d', rows: ['ff', 'of', 'oo', 'bB', 'Bb', 'bB', 'bb', 'Bb', 'bB', 'bb'] },
  glow: { grip: 11, thick: 2, light: '#8dff6a', rows: [...Array(9).fill('PP').fill('pP', 0, 1), 'kK', 'kk', 'Kk', 'kk'] },
  flower: { grip: 9, rows: ['.rr.rr.', 'rrRrRrr', '.RyyyR.', 'rryoyrr', '.RyyyR.', 'rrRrRrr', '.rrtrr.', '...t...', '.TTt...', '...tTT.', '...t...', '...T...'] },
};
export const ITEM_NAMES = ['none', ...Object.keys(ITEMS), 'file'];

const drawn = ({ rows, grip, thick = 1 }) => ({
  width: rows[0].length,
  height: rows.length,
  thick,
  size: 0.85,
  grip: [rows[0].length / 2, grip + 0.5],
  tilt: 0.85,
  at: (x, y) => (COLORS[rows[y]?.[x]] ? { color: COLORS[rows[y][x]], glow: GLOWING.includes(rows[y][x]) } : null),
});

// Item pictures run from the bottom left (handle) to the top right.
const pictured = (img) => ({
  width: img.width,
  height: img.height,
  thick: 1,
  size: 13.6 / Math.max(img.width, img.height),
  grip: [img.width * 0.22, img.height * 0.78],
  tilt: 0.85 + Math.PI / 4,
  at: (x, y) => {
    const i = (y * img.width + x) * 4;
    if (x < 0 || y < 0 || x >= img.width || y >= img.height || img.data[i + 3] < 128) return null;
    return { color: `rgb(${img.data[i]}, ${img.data[i + 1]}, ${img.data[i + 2]})`, glow: false };
  },
});

const FACES = [
  { step: [0, 0], n: [1, 0, 0], c: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
  { step: [0, 0], n: [-1, 0, 0], c: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]] },
  { step: [1, 0], n: [0, 1, 0], c: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] },
  { step: [-1, 0], n: [0, -1, 0], c: [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]] },
  { step: [0, -1], n: [0, 0, 1], c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
  { step: [0, 1], n: [0, 0, -1], c: [[0, 1, 0], [1, 1, 0], [1, 0, 0], [0, 0, 0]] },
];

// In the hand's space: the item points along +z, which is up when the forearm is
// held out level; its flat side faces x.
function build(shape) {
  const parts = [false, true].map(() => ({ position: [], normal: [], color: [], index: [] }));
  const color = new THREE.Color();
  for (let y = 0; y < shape.height; y++) {
    for (let x = 0; x < shape.width; x++) {
      const pixel = shape.at(x, y);
      if (!pixel) continue;
      const part = parts[+pixel.glow];
      color.set(pixel.color);
      for (const { step, n, c } of FACES) {
        if ((step[0] || step[1]) && shape.at(x + step[0], y + step[1])) continue;
        const first = part.position.length / 3;
        for (const [a, b, d] of c) {
          part.position.push((a - 0.5) * shape.thick * shape.size, (x + b - shape.grip[0]) * shape.size, (shape.grip[1] - y - 1 + d) * shape.size);
          part.normal.push(...n);
          part.color.push(color.r, color.g, color.b);
        }
        part.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
      }
    }
  }
  const group = new THREE.Group();
  parts.forEach((part, glow) => {
    if (!part.index.length) return;
    const geometry = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color']) geometry.setAttribute(name, new THREE.Float32BufferAttribute(part[name], 3));
    geometry.setIndex(part.index);
    const Material = glow ? THREE.MeshBasicMaterial : THREE.MeshLambertMaterial;
    const mesh = new THREE.Mesh(geometry, new Material({ vertexColors: true }));
    mesh.castShadow = !glow;
    mesh.receiveShadow = !glow;
    mesh.frustumCulled = false;
    group.add(mesh);
  });
  group.rotation.x = shape.tilt;
  return group;
}

export function makeItem(name, picture) {
  const shape = name === 'file' ? picture && pictured(picture) : ITEMS[name] && drawn(ITEMS[name]);
  if (!shape) return null;
  const item = build(shape);
  if (ITEMS[name]?.light) {
    item.lamp = new THREE.PointLight(ITEMS[name].light, 1, 60, 1.1);
    item.lamp.position.z = shape.grip[1] * shape.size;
    item.add(item.lamp);
  }
  return item;
}

export function dropItem(item) {
  item?.removeFromParent();
  item?.traverse((part) => {
    part.geometry?.dispose();
    part.material?.dispose();
    if (part.isLight) part.dispose();
  });
}

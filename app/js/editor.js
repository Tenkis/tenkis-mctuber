// Pixel editor for the four faces. "Normal" edits the skin itself; the other
// three store only the pixels that differ from it.
import { autoExpressions } from './auto-face.js';
import { pen } from './pen.js';
import { HEAD_SIDES, pack, readFace, unpack, writeFacePixel } from './skin-core.js';

const SIZE = 280;
const toHex = (c) => `#${unpack(c).slice(0, 3).map((n) => n.toString(16).padStart(2, '0')).join('')}`;
const fromHex = (hex) => pack(...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));

export class FaceEditor {
  constructor(canvas, { onEdit, onColor }) {
    this.canvas = canvas;
    this.ctx = pen(canvas);
    this.onEdit = onEdit;
    this.onColor = onColor;
    this.target = 'normal';
    this.layer = 'auto'; // 0 the head itself, 1 the outer layer, 'auto' whichever shows
    this.side = 'front'; // of the head
    this.tool = 'pen';
    this.color = '#2c3550';
    this.undoStack = [];
    this.cursor = null;

    const ratio = Math.min(2, devicePixelRatio);
    canvas.width = canvas.height = SIZE * ratio;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.button !== 2) return;
      canvas.setPointerCapture(e.pointerId);
      this.stroke = [];
      // The right button takes paint away, Alt picks a colour.
      this.quick = e.button === 2 ? (this.map ? 'revert' : 'erase') : e.altKey ? 'pick' : null;
      this.cursor = null;
      this.#use(this.#cellAt(e));
    });
    canvas.addEventListener('pointermove', (e) => this.stroke && this.#use(this.#cellAt(e)));
    const finish = () => this.#endStroke();
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('keydown', (e) => this.#key(e));
    canvas.addEventListener('blur', () => {
      this.cursor = null;
      this.draw();
    });
  }

  // skin: { img, k, slim, expr, auto }, edited in place. `auto`: the faces that are
  // still as they were painted automatically.
  open(skin) {
    this.skin = skin;
    this.undoStack = [];
    this.draw();
  }

  set(options) {
    Object.assign(this, options);
    this.draw();
  }

  get n() {
    return 8 * this.skin.k;
  }

  get map() {
    return this.target === 'normal' ? null : this.skin.expr[this.target];
  }

  // Where this side begins in the maps of the expressions.
  get #first() {
    return HEAD_SIDES.indexOf(this.side) * 2 * this.n * this.n;
  }

  #normal() {
    return readFace(this.skin.img, this.skin.k, this.side);
  }

  // Colours used on this side of the head, most frequent first.
  palette(limit = 14) {
    const count = new Map();
    for (const c of this.#normal()) if ((c & 255) > 127) count.set(toHex(c), (count.get(toHex(c)) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([hex]) => hex);
  }

  regenerate() {
    if (!this.map) return;
    // Only the front is painted automatically.
    const others = [...this.map].filter(([i]) => i >= 2 * this.n * this.n);
    this.#replace(new Map([...autoExpressions(readFace(this.skin.img, this.skin.k), this.skin.k)[this.target], ...others]));
    this.skin.auto.add(this.target);
    this.onEdit();
  }

  // Starts over from another face; without a name from the normal one.
  copyFrom(name) {
    if (!this.map) return;
    this.#replace(new Map(name ? this.skin.expr[name] : []));
    this.onEdit();
  }

  #replace(fresh) {
    const before = [...new Set([...this.map.keys(), ...fresh.keys()])].map((i) => [i, this.map.get(i)]);
    this.undoStack.push({ target: this.target, before });
    this.map.clear();
    for (const [i, c] of fresh) this.map.set(i, c);
    this.skin.auto.delete(this.target);
    this.draw();
  }

  undo() {
    const step = this.undoStack.pop();
    if (!step) return;
    for (const [i, c] of step.before.reverse()) this.#write(step.target, i, c, step.side);
    this.draw();
    this.onEdit();
  }

  #write(target, index, color, side) {
    this.skin.auto.delete(target);
    if (target === 'normal') writeFacePixel(this.skin.img, this.skin.k, index, color, side);
    else if (color === undefined) this.skin.expr[target].delete(index);
    else this.skin.expr[target].set(index, color);
  }

  #cellAt(e) {
    const box = this.canvas.getBoundingClientRect();
    const x = Math.floor(((e.clientX - box.left) / box.width) * this.n);
    const y = Math.floor(((e.clientY - box.top) / box.height) * this.n);
    return x >= 0 && y >= 0 && x < this.n && y < this.n ? [x, y] : null;
  }

  // Which of the two layers a stroke on this pixel means.
  #layerAt(at, normal, tool) {
    if (this.layer !== 'auto') return this.layer;
    const outer = this.n * this.n + at;
    if (tool === 'revert' && this.map) return this.map.has(this.#first + outer) ? 1 : 0;
    return ((this.map?.get(this.#first + outer) ?? normal[outer]) & 255) > 127 ? 1 : 0;
  }

  #use(cell) {
    if (!cell || !this.skin) return;
    const tool = this.quick ?? this.tool;
    const face = this.#normal();
    const at = cell[1] * this.n + cell[0];
    const layer = this.#layerAt(at, face, tool);
    const here = layer * this.n * this.n + at;
    const index = this.map ? this.#first + here : here;
    const normal = face[here];
    const old = this.map ? this.map.get(index) : normal;
    if (tool === 'pick') {
      const seen = old ?? normal;
      if ((seen & 255) > 127) this.onColor(toHex(seen));
      return;
    }
    let next;
    if (tool === 'pen') next = fromHex(this.color);
    else if (tool === 'revert') next = this.map ? undefined : old;
    else if (layer === 0) return; // the head itself can't have holes
    else next = 0;
    if (this.map && next === normal) next = undefined;
    if (next === old) return;
    this.stroke?.push([index, old]);
    this.#write(this.target, index, next, this.side);
    this.draw();
    this.onEdit();
  }

  #endStroke() {
    if (this.stroke?.length) this.undoStack.push({ target: this.target, side: this.side, before: this.stroke });
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.stroke = this.quick = null;
  }

  #key(e) {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (step) {
      const [x, y] = this.cursor ?? [0, 0];
      this.cursor = this.cursor ? [x + step[0], y + step[1]].map((c) => Math.max(0, Math.min(this.n - 1, c))) : [x, y];
      this.draw();
    } else if ((e.key === ' ' || e.key === 'Enter') && this.cursor) {
      this.stroke = [];
      this.#use(this.cursor);
      this.#endStroke();
    } else return;
    e.preventDefault();
  }

  draw() {
    if (!this.skin) return;
    const { ctx, n, map } = this;
    const size = this.canvas.width;
    const cell = size / n;
    const normal = this.#normal();
    ctx.clearRect(0, 0, size, size);
    const paint = (layer, alpha) => {
      ctx.globalAlpha = alpha;
      for (let i = 0; i < n * n; i++) {
        const c = map?.get(this.#first + layer * n * n + i) ?? normal[layer * n * n + i];
        if ((c & 255) < 128) continue;
        ctx.fillStyle = toHex(c);
        ctx.fillRect(Math.floor((i % n) * cell), Math.floor(Math.floor(i / n) * cell), Math.ceil(cell), Math.ceil(cell));
      }
      ctx.globalAlpha = 1;
    };
    paint(0, this.layer === 1 ? 0.35 : 1);
    if (this.layer !== 0) paint(1, 1);

    if (n <= 32) {
      ctx.strokeStyle = 'rgb(0 0 0 / 0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < n; i++) {
        ctx.moveTo(Math.round(i * cell) + 0.5, 0);
        ctx.lineTo(Math.round(i * cell) + 0.5, size);
        ctx.moveTo(0, Math.round(i * cell) + 0.5);
        ctx.lineTo(size, Math.round(i * cell) + 0.5);
      }
      ctx.stroke();
    }
    // Mark the pixels this expression changes.
    for (const key of map?.keys() ?? []) {
      const i = key - this.#first;
      if (i < 0 || i >= 2 * n * n) continue;
      if (this.layer !== 'auto' && i >= n * n !== (this.layer === 1)) continue;
      const at = i % (n * n);
      const dot = Math.max(2, cell * 0.16);
      ctx.fillStyle = '#f2b33d';
      ctx.fillRect((at % n) * cell + cell - dot * 1.6, Math.floor(at / n) * cell + dot * 0.6, dot, dot);
    }
    if (this.cursor) {
      ctx.strokeStyle = '#f2b33d';
      ctx.lineWidth = 4;
      ctx.strokeRect(this.cursor[0] * cell + 2, this.cursor[1] * cell + 2, cell - 4, cell - 4);
    }
  }
}

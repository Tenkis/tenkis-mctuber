// The face designer: draws the parts of a face, puts them in place and sets how they
// move. Works on a rig, see face-rig.js.
import { faceParts } from './face-parts.js';
import { buildRig, drawRig, FINE, isBlank, mirrored, MOST, PIECES, placeOf, resized, SHAPES, sprite } from './face-rig.js';
import { t } from './i18n.js';
import { choice, el, flag, slider, tint } from './rows.js';
import { readFace, unpack } from './skin-core.js';
import { clamp } from './solver.js';

const PARTS = ['skin', ...PIECES, 'mouth', 'all'];
const TESTS = [['aside', -1, 1], ['up', -1, 1], ['brow', -1, 1], ['lid', 0, 1], ['smile', -1, 1], ['open', 0, 1]];
const STILL = [0, 0, 0, 0, 0, 0, 0, 0, 0];
const hexOf = (c) => `#${unpack(c).slice(0, 3).map((n) => n.toString(16).padStart(2, '0')).join('')}`;

// Parts to start with, out of the face the skin has.
export function rigOf({ img, k, expr }) {
  const n = 8 * k;
  const normal = readFace(img, k);
  const picture = (x0, y0, x1, y1, layer) =>
    sprite(Math.round((x1 - x0) * k), Math.round((y1 - y0) * k), (x, y) => {
      const c = normal[layer * n * n + (Math.round(y0 * k) + y) * n + Math.round(x0 * k) + x];
      return (c & 255) > 127 ? hexOf(c) : null;
    });
  return buildRig(faceParts(normal, expr, k), picture, n);
}

export class Designer {
  constructor(dialog, { onChange }) {
    this.dialog = dialog;
    this.onChange = onChange;
    this.at = Object.fromEntries([...dialog.querySelectorAll('[id^=d-]')].map((found) => [found.id.slice(2), found]));
    Object.assign(this, { part: 'eye', side: 'right', shape: 'closed', tool: 'pen', color: '#2c3550', past: [], tests: null, rows: [] });
    const { at } = this;
    at.close.addEventListener('click', () => dialog.close());
    at.undo.addEventListener('click', () => this.undo());
    at.wipe.addEventListener('click', () => this.#change(() => this.#picture && this.#setPicture(this.part === 'skin' ? null : sprite(this.#picture.w, this.#picture.h))));
    at.color.addEventListener('input', () => this.#setColor(at.color.value));
    for (const [input, key] of [[at.eyes, 'eyes'], [at.mouth, 'mouth']]) input.addEventListener('input', () => this.#change(() => (this.rig[key] = input.checked), key, false));
    for (const input of [at.cols, at.lines]) {
      input.addEventListener('change', () => {
        const [w, h] = [at.cols, at.lines].map((n) => clamp(Math.round(Number(n.value)) || 1, 1, MOST));
        this.#change(() => this.#setPicture(resized(this.#picture, w, h)));
      });
    }
    for (const input of dialog.querySelectorAll('[name=d-tool]')) input.addEventListener('change', () => (this.tool = input.value));
    at.try.addEventListener('input', () => {
      this.tests = at.try.checked ? [...STILL] : null;
      this.#showTests();
    });
    dialog.addEventListener('keydown', (e) => {
      if (!e.ctrlKey || e.key.toLowerCase() !== 'z') return;
      e.preventDefault();
      this.undo();
    });
    this.#paints(at.grid);
    this.#moves(at.face);
  }

  open(skin, rig) {
    Object.assign(this, { skin, rig, past: [] });
    this.dialog.showModal();
    this.#build();
  }

  // ---- Changing ----

  // `what`: changes of the same kind right after each other are undone together.
  #change(action, what = '', byHand = true) {
    const now = performance.now();
    if (!what || what !== this.lastWhat || now - this.lastAt > 700) {
      this.past.push(JSON.stringify(this.rig));
      if (this.past.length > 40) this.past.shift();
    }
    Object.assign(this, { lastWhat: what, lastAt: now });
    action();
    if (byHand) this.rig.auto = false;
    this.#changed();
  }

  #changed() {
    this.rig.rev++;
    this.#show();
    this.onChange();
  }

  undo() {
    const before = this.past.pop();
    if (!before) return;
    const { rev } = this.rig;
    Object.assign(this.rig, JSON.parse(before), { rev });
    this.lastWhat = '';
    this.#build();
    this.#changed();
  }

  // The part that is being worked on, or null for the skin and the whole face.
  get #target() {
    const { part, rig, side } = this;
    if (part === 'mouth') return rig.lips;
    if (!PIECES.includes(part)) return null;
    return rig.own[part] && side === 'left' ? rig.left[part] : rig.right[part];
  }

  get #picture() {
    const { part, rig } = this;
    if (part === 'skin') return rig.skin ?? sprite(8 * this.skin.k, 8 * this.skin.k);
    if (part === 'mouth') return rig.lips.style === 'paint' ? rig.lips.shapes[this.shape] : null;
    return this.#target?.picture ?? null;
  }

  #setPicture(picture) {
    const { part, rig } = this;
    if (part === 'skin') rig.skin = picture && !isBlank(picture) ? picture : null;
    else if (part === 'mouth') rig.lips.shapes[this.shape] = picture;
    else this.#target.picture = picture;
  }

  // ---- The page ----

  #radio(name, value, on, use, ...content) {
    const input = el('input', { type: 'radio', name, value, checked: on });
    input.addEventListener('change', () => use(value));
    return el('label', {}, input, ...content);
  }

  #build() {
    const { at, rig, part } = this;
    at.parts.replaceChildren(
      ...PARTS.map((name) => {
        const thumb = el('canvas', { width: 1, height: 1 });
        thumb.dataset.part = name;
        return this.#radio('d-part', name, name === part, (next) => {
          this.part = next;
          this.#build();
          this.at.parts.querySelector(':checked').focus();
        }, el('span', {}, thumb, t(`part_${name}`)));
      }),
    );
    at.help.textContent = t(`help_${part}`);
    at.sides.hidden = !rig.own[part];
    // The character's right eye is the one we see on the left.
    at.sides.replaceChildren(...[['right', 'eyeOnLeft'], ['left', 'eyeOnRight']].map(([side, key]) => this.#radio('d-side', side, side === this.side, (next) => {
      this.side = next;
      this.#build();
    }, el('span', { textContent: t(key) }))));
    const paints = part === 'mouth' && rig.lips.style === 'paint';
    at.shapes.hidden = !paints;
    at.shapes.replaceChildren(...SHAPES.map((shape) => this.#radio('d-shape', shape, shape === this.shape, (next) => {
      this.shape = next;
      this.#build();
    }, el('span', { textContent: t(`shape_${shape}`) }))));
    at.paint.hidden = !this.#picture;
    at.wipe.hidden = at.paint.hidden;
    at.size.hidden = part === 'skin';
    this.rows = this.#options();
    at.options.replaceChildren(...this.rows);
    this.#showTests();
    this.#palette();
    this.#show();
  }

  #options() {
    const { rig, part } = this;
    const { lips } = rig;
    const bar = (key, host, field, range) => slider(key, range, () => host()[field], (value) => this.#change(() => (host()[field] = value), key));
    const tick = (key, host, field, build = false) => flag(key, () => host()[field], (value) => {
      this.#change(() => (host()[field] = value));
      if (build) this.#build();
    });
    const pick = (key, choices, host, field, build = false) => choice(key, choices, () => host()[field], (value) => {
      this.#change(() => (host()[field] = typeof host()[field] === 'number' ? Number(value) : value));
      if (build) this.#build();
    });
    const dye = (key, host, field) => tint(key, () => host()[field], (value) => this.#change(() => (host()[field] = value), key));
    const [mine, whole, mouth] = [() => this.#target, () => rig, () => lips];
    const place = [0, 8, 0.05, 'px'];
    const off = [-4, 4, 0.05, 'px'];
    const size = [0.1, 8, 0.05, 'px'];
    const apart = () => flag('apart', () => rig.own[part], (value) => {
      this.#change(() => {
        rig.own[part] = value;
        if (value) rig.left[part] = structuredClone(mirrored(rig.right)[part]);
        else this.side = 'right';
      });
      this.#build();
    });
    if (part === 'eye') return [tick('show', mine, 'show'), bar('lampX', mine, 'x', place), bar('upDown', mine, 'y', place), bar('width', mine, 'w', size), bar('height', mine, 'h', size), apart()];
    if (part === 'pupil') {
      return [
        ...[tick('show', mine, 'show'), tick('inside', mine, 'inside'), bar('goAside', mine, 'aside', [0, 3, 0.05, 'px']), bar('goUp', mine, 'up', [0, 3, 0.05, 'px'])],
        ...[bar('lampX', mine, 'x', off), bar('upDown', mine, 'y', off), bar('width', mine, 'w', size), bar('height', mine, 'h', size), apart()],
      ];
    }
    if (part === 'closed') return [pick('blinkWay', [['lid', 'blink_lid'], ['swap', 'blink_swap'], ['none', 'blink_none']], whole, 'blink'), bar('width', mine, 'w', size), bar('height', mine, 'h', size), apart()];
    if (part === 'brow') {
      return [
        ...[tick('show', mine, 'show'), bar('raise', mine, 'raise', [0, 3, 0.05, 'px']), bar('lower', mine, 'lower', [0, 3, 0.05, 'px']), bar('browDrop', whole, 'browDrop', [0, 2, 0.02, 'px'])],
        ...[bar('lampX', mine, 'x', off), bar('upDown', mine, 'y', off), bar('width', mine, 'w', size), bar('height', mine, 'h', size), apart()],
      ];
    }
    if (part === 'mouth') {
      const paint = lips.style === 'paint';
      return [
        pick('lipStyle', [['line', 'style_line'], ['paint', 'style_paint']], mouth, 'style', true),
        ...[bar('lampX', mouth, 'x', place), bar('upDown', mouth, 'y', place), bar('width', mouth, 'w', size)],
        ...(paint ? [bar('height', mouth, 'h', size)] : [bar('thick', mouth, 'thick', [0.03, 1, 0.01, 'px']), bar('curve', mouth, 'curve', [0, 2, 0.05, 'px'])]),
        ...[bar('openMin', mouth, 'openMin', [0, 4, 0.05, 'px']), bar('openMax', mouth, 'openMax', [0.2, 6, 0.05, 'px'])],
        ...[bar('widen', mouth, 'widen', [-2, 4, 0.05, 'px']), bar('widenTalk', mouth, 'widenTalk', [-2, 4, 0.05, 'px'])],
        ...(paint ? [bar('switchAt', mouth, 'switchAt', [0.05, 1, 0.05])] : [dye('lineColor', mouth, 'line'), dye('insideColor', mouth, 'inside'), tick('teeth', mouth, 'showTeeth'), dye('teethColor', mouth, 'teeth')]),
      ];
    }
    if (part === 'skin') return [tick('coverSkin', whole, 'cover'), dye('color', whole, 'coverColor')];
    return [
      pick('hideEye', [['', 'eyeBoth'], ['left', 'eyeOnLeft'], ['right', 'eyeOnRight']], whole, 'hide'),
      pick('rigLayer', [[0, 'layerFace'], [1, 'layerOuter']], whole, 'layer'),
      tick('softPixels', whole, 'smooth'),
      el('button', {
        className: 'wide', textContent: t('rigAuto'), show() {},
        onclick: () => {
          this.#change(() => {
            const { eyes, mouth: speaks, rev } = rig;
            Object.assign(rig, rigOf(this.skin), { eyes, mouth: speaks, rev });
          });
          rig.auto = true;
          this.#build();
        },
      }),
    ];
  }

  #showTests() {
    const { at } = this;
    at.tests.hidden = !this.tests;
    if (!this.tests || at.tests.children.length) return;
    const places = { aside: [0], up: [1], brow: [2], smile: [3], lid: [4, 5], open: [6] };
    at.tests.replaceChildren(...TESTS.map(([name, min, max]) => slider(`try_${name}`, [min, max, 0.02], () => this.tests[places[name][0]], (value) => {
      for (const i of places[name]) this.tests[i] = value;
    })));
  }

  // The window's language changed.
  renew() {
    this.at.tests.replaceChildren();
    if (this.dialog.open) this.#build();
  }

  #palette() {
    const { at } = this;
    if (at.paint.hidden) return;
    const used = new Map();
    const count = (color) => color && used.set(color, (used.get(color) ?? 0) + 1);
    const picture = this.#picture;
    picture.px.forEach(count);
    const own = [...used].sort((a, b) => b[1] - a[1]).slice(0, 9).map(([color]) => color);
    used.clear();
    for (const c of readFace(this.skin.img, this.skin.k)) if ((c & 255) > 127) count(hexOf(c));
    const face = [...used].sort((a, b) => b[1] - a[1]).map(([color]) => color);
    const colors = [...new Set([...own, ...face, '#ffffff', '#000000'])].slice(0, 16);
    at.palette.replaceChildren(...colors.map((color) => {
      const button = el('button', { title: color, onclick: () => this.#setColor(color) });
      button.style.backgroundColor = color;
      return button;
    }));
    this.#setColor(this.color);
  }

  #setColor(color) {
    this.color = this.at.color.value = color;
    if (this.tool === 'pick') {
      this.tool = 'pen';
      this.dialog.querySelector('[name=d-tool][value=pen]').checked = true;
    }
    for (const button of this.at.palette.children) button.setAttribute('aria-pressed', button.title === color);
  }

  #show() {
    const { at, rig } = this;
    for (const row of this.rows) row.show();
    [at.eyes.checked, at.mouth.checked] = [rig.eyes, rig.mouth];
    at.undo.disabled = !this.past.length;
    const picture = this.#picture;
    if (picture) [at.cols.value, at.lines.value] = [picture.w, picture.h];
    this.#drawGrid();
    this.thumbs ||= setTimeout(() => {
      this.thumbs = 0;
      for (const thumb of at.parts.querySelectorAll('canvas')) this.#thumb(thumb);
    }, 80);
  }

  #thumb(canvas) {
    const { rig } = this;
    const { part } = canvas.dataset;
    const ctx = canvas.getContext('2d');
    if (part === 'skin' || part === 'all') {
      Object.assign(canvas, { width: 64, height: 64 });
      this.#drawSkin(ctx, 64);
      if (part === 'all') this.#drawParts(ctx, 64, { ...rig, eyes: true, mouth: true }, STILL);
      return;
    }
    const [x, y, w, h] = placeOf(rig, 'right', part);
    const wide = Math.max(1.2, Math.max(w, h) * 1.15);
    Object.assign(canvas, { width: 64, height: 64 });
    const face = part === 'closed' ? [0, 0, 0, 0, 1, 1, 0, 0] : STILL;
    const all = el('canvas', { width: 8 * FINE, height: 8 * FINE });
    drawRig(all.getContext('2d'), { ...rig, eyes: part !== 'mouth', mouth: part === 'mouth', skin: null, cover: false, hide: '' }, face);
    const [cx, cy] = part === 'closed' ? placeOf(rig, 'right', 'eye') : [x, y];
    ctx.drawImage(all, (cx - wide / 2) * FINE, (cy - wide / 2) * FINE, wide * FINE, wide * FINE, 0, 0, 64, 64);
  }

  // ---- Painting ----

  #cell(e) {
    const picture = this.#picture;
    const box = this.at.grid.getBoundingClientRect();
    const cells = Math.max(picture.w, picture.h);
    return [Math.floor(((e.clientX - box.left) / box.width) * cells - (cells - picture.w) / 2), Math.floor(((e.clientY - box.top) / box.height) * cells - (cells - picture.h) / 2)];
  }

  #paints(canvas) {
    let last = null;
    let tool = 'pen';
    const dot = ([x, y]) => {
      let picture = this.#picture;
      if (x < 0 || y < 0 || x >= picture.w || y >= picture.h) return;
      const i = y * picture.w + x;
      if (tool === 'pick') {
        const color = picture.px[i] ?? (this.part === 'skin' ? this.#skinAt(x, y) : null);
        if (color) this.#setColor(color);
        return;
      }
      const next = tool === 'erase' ? null : this.color;
      if (picture.px[i] === next) return;
      this.#change(() => {
        if (this.part === 'skin') this.rig.skin = picture;
        picture.px[i] = next;
      }, `stroke${this.stroke}`);
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (![0, 2].includes(e.button)) return;
      canvas.setPointerCapture(e.pointerId);
      this.stroke = (this.stroke ?? 0) + 1;
      tool = e.button === 2 ? 'erase' : e.altKey ? 'pick' : this.tool;
      dot((last = this.#cell(e)));
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!last || tool === 'pick') return;
      const next = this.#cell(e);
      const steps = Math.max(Math.abs(next[0] - last[0]), Math.abs(next[1] - last[1]));
      for (let i = 1; i <= steps; i++) dot([0, 1].map((d) => Math.round(last[d] + ((next[d] - last[d]) * i) / steps)));
      last = next;
    });
    for (const end of ['pointerup', 'pointercancel']) canvas.addEventListener(end, () => last && ((last = null), this.#palette()));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  #drawGrid() {
    const picture = this.#picture;
    if (!picture) return;
    const canvas = this.at.grid;
    const cells = Math.max(picture.w, picture.h);
    const step = Math.max(4, Math.floor(640 / cells));
    canvas.width = canvas.height = cells * step;
    const ctx = canvas.getContext('2d');
    const [left, top] = [((cells - picture.w) / 2) * step, ((cells - picture.h) / 2) * step];
    if (this.part === 'skin') this.#drawSkin(ctx, canvas.width);
    picture.px.forEach((color, i) => {
      if (!color) return;
      ctx.fillStyle = color;
      ctx.fillRect(left + (i % picture.w) * step, top + Math.floor(i / picture.w) * step, step, step);
    });
    ctx.fillStyle = 'rgb(128 128 128 / 0.35)';
    for (let x = 0; x <= picture.w; x++) ctx.fillRect(left + x * step - 1, top, 1, picture.h * step);
    for (let y = 0; y <= picture.h; y++) ctx.fillRect(left, top + y * step - 1, picture.w * step, 1);
  }

  // ---- The face ----

  #skinAt(x, y) {
    const n = 8 * this.skin.k;
    const face = readFace(this.skin.img, this.skin.k);
    const c = [face[n * n + y * n + x], face[y * n + x]].find((color) => (color & 255) > 127);
    return c === undefined ? null : hexOf(c);
  }

  #drawSkin(ctx, wide) {
    const n = 8 * this.skin.k;
    if (this.skinDrawn !== this.skin) {
      this.skinDrawn = this.skin;
      this.skinCanvas = el('canvas', { width: n, height: n });
      const small = this.skinCanvas.getContext('2d');
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          small.fillStyle = this.#skinAt(x, y) ?? 'transparent';
          small.fillRect(x, y, 1, 1);
        }
      }
    }
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.skinCanvas, 0, 0, wide, wide);
  }

  #drawParts(ctx, wide, rig, face) {
    this.scratch ??= el('canvas', { width: 8 * FINE, height: 8 * FINE });
    drawRig(this.scratch.getContext('2d'), rig, face);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.scratch, 0, 0, wide, wide);
  }

  // live: the face of the camera, drawn many times a second.
  draw(live) {
    if (!this.dialog.open) return;
    const { rig, part, side } = this;
    const face = [...(this.tests ?? live ?? STILL)];
    if (!this.tests) {
      if (part === 'closed') face[4] = face[5] = 1;
      if (part === 'mouth' && rig.lips.style === 'paint') [face[3], face[6]] = [this.shape.match(/smile/i) ? 1 : this.shape.match(/frown/i) ? -1 : 0, this.shape.startsWith('open') ? 1 : 0];
    }
    const canvas = this.at.face;
    const ctx = canvas.getContext('2d');
    const wide = canvas.width;
    ctx.clearRect(0, 0, wide, wide);
    this.#drawSkin(ctx, wide);
    const eyes = PIECES.includes(part);
    this.#drawParts(ctx, wide, { ...rig, eyes: rig.eyes || eyes || part === 'all', mouth: rig.mouth || part === 'mouth' || part === 'all' }, face);
    if (!eyes && part !== 'mouth') return;
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 2;
    for (const one of eyes ? ['right', 'left'] : ['right']) {
      if (eyes && rig.own[part] && one !== side) continue;
      const [x, y, w, h] = placeOf(rig, one, part).map((v) => (v / 8) * wide);
      const around = [x - w / 2 - 3, y - h / 2 - 3, w + 6, h + 6];
      ctx.strokeStyle = '#13230a';
      ctx.strokeRect(...around);
      ctx.strokeStyle = '#8ed464';
      ctx.lineDashOffset = 6;
      ctx.strokeRect(...around);
      ctx.lineDashOffset = 0;
    }
  }

  // Dragging moves the part, the wheel resizes it.
  #moves(canvas) {
    let last = null;
    const movable = () => this.#target && this.part !== 'closed';
    canvas.addEventListener('pointerdown', (e) => {
      if (this.tool === 'pick' || e.altKey) {
        const box = canvas.getBoundingClientRect();
        const [r, g, b] = canvas.getContext('2d').getImageData(((e.clientX - box.left) / box.width) * canvas.width, ((e.clientY - box.top) / box.height) * canvas.height, 1, 1).data;
        return this.#setColor(`#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`);
      }
      if (!movable()) return;
      canvas.setPointerCapture(e.pointerId);
      const box = canvas.getBoundingClientRect();
      const half = e.clientX - box.left < box.width / 2 ? 'right' : 'left';
      if (this.rig.own[this.part] && half !== this.side) {
        this.side = half;
        this.#build();
      }
      // Both sides are one drawing: the other one moves the other way.
      const turn = PIECES.includes(this.part) && !this.rig.own[this.part] && half === 'left' ? -1 : 1;
      this.stroke = (this.stroke ?? 0) + 1;
      last = { x: e.clientX, y: e.clientY, turn, step: 8 / box.width };
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!last) return;
      const [dx, dy] = [(e.clientX - last.x) * last.step * last.turn, (e.clientY - last.y) * last.step];
      Object.assign(last, { x: e.clientX, y: e.clientY });
      this.#change(() => {
        const part = this.#target;
        const range = ['pupil', 'brow'].includes(this.part) ? [-8, 8] : [0, 8];
        part.x = clamp(part.x + dx, ...range);
        part.y = clamp(part.y + dy, ...range);
      }, `move${this.stroke}`);
    });
    for (const end of ['pointerup', 'pointercancel']) canvas.addEventListener(end, () => (last = null));
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const part = this.#target;
      if (!part) return;
      const by = Math.exp(-e.deltaY * 0.001);
      this.#change(() => {
        part.w = clamp(part.w * by, 0.1, 8);
        if (this.part === 'mouth' && part.style === 'line') part.openMax = clamp(part.openMax * by, 0.2, 6);
        else part.h = clamp(part.h * by, 0.1, 8);
      }, 'wheel');
    }, { passive: false });
  }
}

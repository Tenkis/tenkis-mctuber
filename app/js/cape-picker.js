// Minecraft's own capes to choose from. Only their names come with the app; the pictures
// are loaded from Minecraft's server when this window is opened.
import { t } from './i18n.js';
import { el } from './rows.js';
import { pen } from './pen.js';

const AT_ONCE = 6;

export class CapePicker {
  // list(): [{ name, hash }]. picture(hash): address of the picture, or null.
  constructor({ dialog, grid, search, note, close }, { list, picture, onPick }) {
    Object.assign(this, { dialog, grid, search, note, list, picture, onPick });
    search.addEventListener('input', () => this.#filter());
    close.addEventListener('click', () => dialog.close());
  }

  async open(current) {
    this.dialog.showModal();
    this.search.value = '';
    const turn = (this.turn = (this.turn ?? 0) + 1);
    this.note.textContent = t('capeLoading');
    this.capes ??= await this.list();
    this.grid.replaceChildren(
      ...this.capes.map((cape) => {
        const button = el('button', { title: cape.name, hidden: !cape.png, onclick: () => this.#use(cape) }, el('canvas', { width: 10, height: 16 }), el('span', { textContent: cape.name }));
        button.setAttribute('aria-pressed', cape.name === current);
        cape.button = button;
        return button;
      }),
    );
    const waiting = [...this.capes];
    const work = async () => {
      for (let cape = waiting.shift(); cape && this.dialog.open && turn === this.turn; cape = waiting.shift()) {
        cape.png ??= await this.picture(cape.hash).catch(() => null);
        if (cape.png) await this.#draw(cape).catch(() => (cape.png = null));
        cape.button.hidden = !cape.png;
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    if (turn !== this.turn) return;
    this.note.textContent = this.capes.some((cape) => cape.png) ? '' : t('capeOffline');
    this.#filter();
  }

  // The side that is seen, 10 x 16.
  async #draw({ png, button }) {
    const image = Object.assign(new Image(), { src: png });
    await image.decode();
    const scale = image.naturalWidth / 64;
    const canvas = button.querySelector('canvas');
    Object.assign(canvas, { width: 10 * scale, height: 16 * scale });
    pen(canvas).drawImage(image, scale, scale, 10 * scale, 16 * scale, 0, 0, 10 * scale, 16 * scale);
  }

  #filter() {
    const wanted = this.search.value.trim().toLowerCase();
    for (const { name, png, button } of this.capes ?? []) if (button) button.hidden = !png || !name.toLowerCase().includes(wanted);
  }

  #use({ name, png }) {
    this.onPick(name, png);
    this.dialog.close();
  }
}

// Rows of the menus that are made while the app runs: a name and its control. Each row
// has show(), which brings the control up to date.
import { t } from './i18n.js';

export const MAC = globalThis.mctuber?.system === 'darwin';
// Ctrl, or on a Mac Command, is held.
export const command = (e) => (MAC ? e.metaKey : e.ctrlKey);
export const undoes = (e) => command(e) && e.key.toLowerCase() === 'z';

// "50%", "1.5 s" or "90 ms", written the way each language does.
export function amount(value, unit) {
  if (unit === 'dB') return `${value} dB`;
  if (unit === 'speed' && value >= 20) return t('noLimit');
  if (unit === 'speed') return `${amount(Math.round((value * 180) / Math.PI), 'unit:degree')}/s`;
  if (unit === 'hold' && value >= 30) return t('forever');
  if (unit === 'reach') return value ? String(value) : t('noLimit');
  const wanted = unit === 'hold' ? 'unit:second' : unit;
  const style = wanted === 'px' ? { maximumFractionDigits: 2 } : wanted ? { style: 'unit', unit: wanted.slice(5), unitDisplay: 'short' } : { style: 'percent' };
  return new Intl.NumberFormat(document.documentElement.lang, style).format(value);
}

export function showRange(input, output, unit) {
  output.textContent = amount(Number(input.value), unit);
  input.style.setProperty('--fill', `${((input.value - input.min) / (input.max - input.min)) * 100}%`);
}

export function el(tag, props = {}, ...children) {
  const made = Object.assign(document.createElement(tag), props);
  made.append(...children);
  return made;
}

const name = (key) => el('span', { textContent: t(key) });

export function slider(key, [min, max, step, unit], get, set) {
  const input = el('input', { type: 'range', min, max, step });
  const output = el('output');
  const row = el('label', { className: 'slide' }, name(key), output, input);
  row.show = () => {
    input.value = get();
    showRange(input, output, unit);
  };
  input.addEventListener('input', () => {
    set(Number(input.value));
    showRange(input, output, unit);
  });
  row.show();
  return row;
}

export function flag(key, get, set) {
  const input = el('input', { type: 'checkbox' });
  const row = el('label', { className: 'switch' }, name(key), input);
  row.show = () => (input.checked = get());
  input.addEventListener('input', () => set(input.checked));
  row.show();
  return row;
}

// choices: [[value, key of its name]]
export function choice(key, choices, get, set) {
  const select = el('select', {}, ...choices.map(([value, label]) => new Option(t(label), value)));
  const row = el('label', { className: 'pick' }, name(key), select);
  row.show = () => (select.value = get());
  select.addEventListener('input', () => set(select.value));
  row.show();
  return row;
}

export function tint(key, get, set) {
  const input = el('input', { type: 'color' });
  const row = el('label', { className: 'pick' }, name(key), input);
  row.show = () => (input.value = get());
  input.addEventListener('input', () => set(input.value));
  row.show();
  return row;
}

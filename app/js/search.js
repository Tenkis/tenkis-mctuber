// Finds settings by their names, in all sections at once.
const plain = (text) => text.toLocaleLowerCase('tr').replaceAll('ı', 'i').normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ');
const ROWS = 'label.switch, label.pick, .slide, fieldset, .buttons, .button, .copy, .lights, section > button, .more > input, #editor, .colors, .skin, #lamps > *';

export function setupSearch({ input, none, panel }) {
  const sections = [...panel.querySelectorAll('section')];
  let opened = [];

  function clear() {
    panel.classList.remove('searching');
    for (const el of panel.querySelectorAll('.hit')) el.classList.remove('hit');
    for (const details of opened) details.open = false;
    opened = [];
    none.hidden = true;
  }

  // The heading a row belongs to: the summary around it, and the h2 before it.
  function headings(row, section) {
    const found = [row.closest('details')?.querySelector('summary'), row.closest('.more')?.previousElementSibling];
    let at = row;
    while (at.parentElement !== section) at = at.parentElement;
    while (at && at.tagName !== 'H2') at = at.previousElementSibling;
    return [...found, at].filter(Boolean);
  }

  function search() {
    const words = plain(input.value).split(' ').filter(Boolean);
    clear();
    if (!words.length) return;
    const fits = (text) => words.every((word) => text.includes(word) || (word.endsWith('k') && text.includes(`${word.slice(0, -1)}g`))); // dirsek, dirseğin
    let any = false;
    for (const section of sections) {
      const own = document.getElementById(section.getAttribute('aria-labelledby')).textContent;
      section.dataset.name = own;
      for (const row of section.querySelectorAll(ROWS)) {
        if (row.parentElement.closest(ROWS)) continue; // part of a bigger row
        const heads = headings(row, section);
        if (!fits(plain(row.textContent)) && !fits(plain([row, ...heads].map((el) => el.textContent.slice(0, 300)).join(' ')))) continue;
        any = true;
        row.classList.add('hit');
        // The switch that what it belongs to hangs on.
        row.closest('.more')?.previousElementSibling?.classList.add('hit');
        section.classList.add('hit');
        const details = row.closest('details');
        if (details && !details.open) opened.push(details);
        if (details) details.open = true;
      }
    }
    panel.classList.add('searching');
    none.hidden = any;
  }

  input.addEventListener('input', search);
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    input.value = '';
    clear();
  });
  return { clear: () => ((input.value = ''), clear()), again: () => input.value && search() };
}

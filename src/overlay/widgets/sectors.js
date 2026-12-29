import { el, text, lapTime } from '../dom.js';

export const seconds = (sec, digits = 3) => {
  if (sec === null) return '-';
  const k = 10 ** digits;
  const all = Math.round(sec * k); // rounded first: 59.9996 is 1:00.000, not 60.000
  const min = Math.floor(all / (60 * k));
  const rest = ((all - min * 60 * k) / k).toFixed(digits);
  return min ? `${min}:${rest.padStart(digits + 3, '0')}` : rest;
};
const signed = (v) => (v === null ? '' : `${v < 0 ? '-' : '+'}${Math.abs(v).toFixed(2)}`);

export function create(root, { settings: s }) {
  root.classList.add('panel');
  const cells = [];
  const box = el('div', 'cells');
  const fit = (count) => {
    while (cells.length < count) {
      const name = el('small');
      const time = el('b');
      const note = el('span');
      cells.push({ name, time, note, box: el('div', 'cell', [name, time, note]) });
      box.append(cells[cells.length - 1].box);
    }
    while (cells.length > count) cells.pop().box.remove();
  };
  const optimal = el('b');
  const best = el('b');
  root.append(box);
  if (s.showOptimal) {
    root.append(el('div', 'laps', [el('span', '', ['Optimal lap ', optimal]), el('span', '', ['Best lap ', best])]));
  }

  return (d) => {
    const list = d ? d.sectors : [];
    fit(list.length || 3); // as many as the track has
    cells.forEach((c, i) => {
      const x = list[i];
      if (!x) {
        c.box.className = 'cell';
        text(c.name, `S${i + 1}`);
        text(c.time, '-');
        text(c.note, '');
        return;
      }
      text(c.name, `S${x.n}`);
      if (x.current) {
        c.box.className = 'cell current';
        text(c.time, seconds(x.running, 1));
        text(c.note, x.target === null ? '' : seconds(x.target));
      } else {
        c.box.className = `cell ${x.mark || ''}`;
        text(c.time, seconds(x.sec));
        text(c.note, x.mark === 'void' ? 'not clean' : signed(x.delta));
      }
    });
    text(optimal, lapTime(d && d.optimal));
    text(best, lapTime(d && d.best));
  };
}

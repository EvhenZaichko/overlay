import { el, text, kilo, num, lapText, sessionName, clock, hours, relativeGap } from '../dom.js';
import { driverRow } from './rows.js';
import { rowKeeper, arrange } from './motion.js';

export function create(root, { settings: s }) {
  // The panel is as high as the cars there are: with nobody ahead or behind it has no empty rows.
  const panel = el('div', 'panel');
  root.append(panel);
  const rows = Array.from({ length: s.ahead + 1 + s.behind }, () => driverRow(s, true));
  const keep = rowKeeper(rows);
  const list = el('div', 'list', rows.map((r) => r.row));
  const sof = el('span', 'sof');
  const track = el('span');
  const inc = el('span');
  const kind = el('span', 'dim');
  const time = el('span');
  const total = el('span'); // leaves first when there is little room
  const lap = el('span');
  panel.append(
    s.showHeader ? el('div', 'head', [
      sof, el('span', '', [el('span', 'dim', 'Track '), track]), el('span', '', [el('span', 'dim', '✕ '), inc]),
    ]) : el('div', 'bare'),
    list,
    s.showFooter ? el('div', 'foot', [
      el('span', 'when', [kind, time, total]), el('span', '', [el('span', 'dim', 'Lap '), lap]),
    ]) : el('div', 'bare'),
  );

  return (data) => {
    if (!data) return;
    const { meta: m } = data;
    text(sof, kilo(m.sof));
    text(track, `${num(m.trackTemp, 0)}°`);
    text(inc, m.incidentLimit ? `${m.incidents}/${m.incidentLimit}` : m.incidents);
    text(kind, sessionName(m.type));
    text(time, m.remain === null ? '' : clock(m.remain));
    text(total, m.remain === null ? '' : `/ ${hours(m.total)}`);
    text(lap, lapText(m));

    const slots = new Array(rows.length).fill(null);
    // A frame made for other settings may hold more cars than there are rows: the nearest ones fit.
    const [front, back] = [data.ahead.slice(-s.ahead), data.behind.slice(0, s.behind)];
    front.forEach((c, i) => { slots[s.ahead - front.length + i] = c; });
    slots[s.ahead] = data.me;
    back.forEach((c, i) => { slots[s.ahead + 1 + i] = c; });
    const kept = keep(slots.map((c) => (c ? c.idx : null)));
    // Your row stays where it is: rows missing above move the top of the panel down instead.
    panel.style.transform = `translateY(${(s.ahead - front.length) * s.rowHeight}px)`;
    slots.forEach((c, i) => {
      const cls = !c ? '' : `${i !== s.ahead ? '' : s.highlight ? 'me' : 'mine'} ${c.pit ? 'out' : ''} ${c.laps > 0 ? 'lapping' : c.laps < 0 ? 'lapped' : ''}`;
      kept[i].set(c, cls);
      text(kept[i].gap, c ? relativeGap(c.sec) : '');
    });
    arrange(list, kept.filter((_, i) => slots[i] || i === s.ahead).map((r) => r.row), s.animate);
  };
}

import { el, text, gap } from '../dom.js';

const metres = (m) => (m === null ? '-' : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m >= 200 ? Math.round(m / 10) * 10 : Math.round(m)} m`);

/** What to look at right now: { label, value, near } with `near` 0..1 for the bar. */
function target(d) {
  if (d.inStall) return { label: 'Stopped', value: d.stopped === null ? 'In box' : `${d.stopped.toFixed(1)} s`, near: 1 };
  const served = d.stopped > 2;
  if (d.onPit && !served && d.toStall !== null && d.toStall > -20) {
    return { label: d.toStall < 0 ? 'Box behind you' : 'Your box', value: metres(Math.abs(d.toStall)), near: 1 - d.toStall / 100 };
  }
  if (d.onPit) return { label: 'Pit exit', value: metres(d.toExit), near: d.toExit === null ? 0 : 1 - d.toExit / 100 };
  if (d.toEntry === null && d.toStall > 0 && d.toStall < 1800) return { label: 'Your box', value: metres(d.toStall), near: 0 };
  return { label: 'Pit entry', value: d.toEntry === null ? 'No data' : metres(d.toEntry), near: d.toEntry === null ? 0 : 1 - d.toEntry / 300 };
}

/** Until someone has shown where the entry is, the box itself is the best guess. */
const LANE = 300;

export function nearEntry(d, before) {
  if (d.toEntry !== null) return d.toEntry <= before;
  return d.toStall !== null && d.toStall > 0 && d.toStall <= before + LANE;
}

export function visible(d, s) {
  return s.when === 'always' || d.onPit || (s.when === 'near' && nearEntry(d, s.before));
}

export function create(root, { settings: s, edit }) {
  root.classList.add('panel');
  const label = el('small');
  const value = el('b');
  const speed = el('b');
  const limit = el('small');
  const tile = el('div', 'speed', [speed, limit]);
  const limiter = el('div', 'limiter', [el('small', '', 'Limiter'), el('b', '', 'ACTIVE')]);
  const fill = el('i');
  root.append(el('div', 'top', [el('div', 'target', [label, value]), limiter, tile]));
  if (s.showBar) root.append(el('div', 'bar', fill));

  const places = el('b');
  const loss = el('span');
  const line = (cls) => {
    const name = el('span', 'name');
    const sec = el('span', 'sec');
    return { name, sec, box: el('div', `near ${cls}`, [el('i'), name, sec]) };
  };
  const ahead = line('ahead');
  const behind = line('behind');
  if (s.showForecast) {
    root.append(el('div', 'after', [el('small', '', 'After stop'), places, loss]), ahead.box, behind.box);
  }

  return (d) => {
    root.classList.toggle('on', edit || (!!d && visible(d, s)));
    if (!d) return;
    const now = target(d);
    text(label, d.repair + d.optRepair > 0 && d.onPit
      ? `Repair ${Math.ceil(d.repair)} s${d.optRepair > 0 ? ` + ${Math.ceil(d.optRepair)} opt.` : ''}` : now.label);
    text(value, now.value);
    fill.style.transform = `scaleX(${Math.min(1, Math.max(0, now.near))})`;

    limiter.style.display = d.limiter ? '' : 'none';
    text(speed, Math.round(d.speed));
    text(limit, d.limit === null ? 'KPH' : `LIMIT ${Math.round(d.limit)}`);
    const over = d.limit !== null && d.speed > d.limit + 0.5;
    const close = !d.onPit && d.toEntry !== null && d.toEntry < 300;
    tile.className = `speed ${d.onPit ? (over ? 'over' : 'ok') : close && over ? 'slow' : ''}`;

    const f = d.forecast;
    text(places, `${d.pos ? `P${d.pos}` : '-'} → ${f ? `P${f.pos}` : '-'}`);
    text(loss, f ? `${f.sure ? '' : '~'}${Math.round(f.loss)} s` : 'race only');
    for (const [row, car] of [[ahead, f && f.ahead], [behind, f && f.behind]]) {
      text(row.name, car ? car.name : '-');
      text(row.sec, car ? gap(car) : '');
    }
  };
}

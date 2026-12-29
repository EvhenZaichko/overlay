import { el, svg, text, lapTime, gap, kilo, lapText, progressText, timeOfDay } from '../dom.js';
import { driverRow } from './rows.js';
import { rowKeeper, arrange, flash, roll, placeWatcher } from './motion.js';

const COLUMNS = [['showGap', 'gap', 'Gap'], ['showInterval', 'int', 'Int'], ['showGains', 'gains', 'Last 3 laps'], ['showLast', 'last', 'Last'], ['showBest', 'best', 'Fastest']];

// A full-face helmet looking right: the shell, open at the front, and the visor in it.
const HELMET = ['M11.6 2.5C5.9 2.5 1.5 6.7 1.5 12.2V18.5a2 2 0 0 0 2 2h5.7c.6 0 1.1-.2 1.5-.6l2-1.9h7.8a2 2 0 0 0 2-2v-.8h-8.6A4.4 4.4 0 0 1 9.5 10.8V8.9a1.5 1.5 0 0 1 1.5-1.5h9.6C18.7 4.3 15.5 2.5 11.6 2.5z', 'M11.5 9.4h10c.5 1.1.8 2.3.9 3.8h-8.3a2.6 2.6 0 0 1-2.6-2.6z'];

/** -0.3: three tenths won back on that lap, as in the other lap time differences. */
function gained(sec) {
  if (sec === null) return '-';
  const abs = Math.abs(sec);
  if (abs < 0.05) return '0.0';
  return `${sec > 0 ? '-' : '+'}${abs < 9.95 ? abs.toFixed(1) : Math.min(99, Math.round(abs))}`;
}

export function create(root, { settings: s }) {
  const columns = COLUMNS.filter(([key]) => s[key]);
  const rows = Array.from({ length: s.rows }, () => {
    const cells = Object.fromEntries(columns.map(([, cls]) => [cls, el('div', cls)]));
    const laps = [el('span'), el('span'), el('span')];
    if (cells.gains) cells.gains.append(...laps);
    const driver = driverRow(s);
    if (columns.length) driver.row.append(el('div', 'line', Object.values(cells)));
    return { ...driver, cells, laps };
  });
  const kind = el('span', 'kind');
  const time = el('span');
  const lap = el('span');
  const lapBox = el('span', 'lap', [el('span', 'dim', 'Lap '), lap]); // the leader's
  const local = el('span');
  const dial = svg('svg', { viewBox: '0 0 12 12' }, [svg('circle', { cx: 6, cy: 6, r: 5 }), svg('path', { d: 'M6 3v3l2 1.5' })]);
  const day = el('span', 'day', [dial, local]);
  const count = el('span');
  const drivers = el('span', 'drivers', [svg('svg', { viewBox: '0 0 24 24' }, HELMET.map((d) => svg('path', { d }))), count]);
  const sof = el('span', 'sof');
  const list = el('div');
  const spaces = []; // between classes
  const titles = el('div', 'line', columns.map(([, cls, title]) => el('div', cls, title)));
  root.append(el('div', 'panel', [el('div', 'top', [el('div', 'head', [kind, time, lapBox, ...(s.timeOfDay === 'off' ? [] : [day]), ...(s.showDrivers ? [drivers] : []), sof]), titles]), list]));
  const keep = rowKeeper(rows);
  const place = placeWatcher();
  const records = new Map(); // class -> its fastest lap so far
  let session = null;

  return (data) => {
    if (!data) return;
    const { meta, groups, mixedTires } = data;
    text(kind, (meta.type || 'S')[0]);
    root.classList.toggle('no-places', meta.type !== 'Race'); // names get the room
    root.classList.toggle('no-tires', !mixedTires);
    text(time, progressText(meta)); // without a clock that is the lap already
    lapBox.style.display = meta.type === 'Race' && meta.remain !== null ? '' : 'none';
    text(lap, lapText(meta));
    day.style.display = meta.timeOfDay === null ? 'none' : '';
    if (meta.timeOfDay !== null) text(local, timeOfDay(meta.timeOfDay, s.timeOfDay));
    text(count, meta.drivers);
    text(sof, kilo(meta.sof));

    if (meta.type !== session) {
      session = meta.type;
      place.clear();
      records.clear();
    }
    const kept = keep(groups.flatMap((g) => g.rows.map((c) => c.idx)));
    const now = performance.now();
    let k = 0;
    for (const g of groups) {
      for (const c of g.rows) {
        const r = kept[k++];
        const way = place(c.idx, c.pos, now);
        const was = way && s.animate && s.showPlaces && c.won !== null ? r.won.firstChild.cloneNode(true) : null;
        // The number waits for the place to be kept, so that both change in one go.
        const won = c.won === null || !s.animate ? c.won : c.won + c.pos - place.kept(c.idx);
        r.set({ ...c, won, color: g.color }, `${c.me ? 'me' : ''} ${c.out ? 'out' : ''}`);
        const { gap: gapCell, int, gains, last, best } = r.cells;
        if (gapCell) text(gapCell, gap(c.gap));
        if (int) text(int, gap(c.interval));
        if (gains) {
          r.laps.forEach((cell, i) => {
            const value = c.gains ? gained(c.gains[i]) : '';
            text(cell, value);
            cell.className = value[0] === '+' ? 'lost' : value.length > 1 && value[0] === '-' ? 'won' : '';
          });
        }
        if (last) {
          text(last, lapTime(c.last));
          last.className = `last ${c.improved ? 'improved' : ''}`;
        }
        if (best) {
          text(best, lapTime(c.best));
          best.className = `best ${c.fastest ? 'fastest' : ''}`;
        }
        if (was) roll(r.won, was, way);
        if (c.fastest && c.best !== records.get(g.name)) {
          // Set on the lap just finished, not one that scrolled into view.
          if (best && s.animate && records.has(g.name) && c.best === c.last) flash(best);
          records.set(g.name, c.best);
        }
      }
    }
    let n = 0;
    arrange(list, groups.flatMap((g, i) => [...(i ? [spaces[i] ||= el('div', 'space')] : []), ...g.rows.map(() => kept[n++].row)]), s.animate);
  };
}

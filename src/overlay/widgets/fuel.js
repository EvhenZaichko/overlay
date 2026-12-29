import { el, text, num } from '../dom.js';

const CELLS = 40;
const GALLON = 0.264172; // US gallons in a litre

/** Laps as a driver reads them: 1 LAP, 2.3 LAPS. */
const laps = (n, digits = 1) => `${Math.abs(n).toFixed(digits)} LAP${Math.abs(n).toFixed(digits) === (1).toFixed(digits) ? '' : 'S'}`;

/**
 * What to do about the fuel, in a few words: [headline, detail, tone]. `vol`: writes litres in the unit shown.
 * Without a race to finish it is how long the fuel lasts.
 */
export function planText(d, vol) {
  if (!d.lasts) return ['NO LAP MEASURED YET', '', ''];
  const p = d.plan;
  if (!p) return [`FUEL FOR ${laps(d.lasts.laps)}`, `${Math.round(d.lasts.minutes)} MIN`, ''];
  const margin = `${p.margin < 0 ? '−' : '+'}${laps(p.margin)}`;
  if (p.stops === 0) return [p.tight ? 'NO STOP, BUT TIGHT' : 'NO STOP NEEDED', margin, p.tight ? 'warn' : 'good'];
  return [`${p.stops} STOP${p.stops > 1 ? 'S' : ''} · ${p.add === null ? 'FILL UP' : `ADD ${vol(p.add)}`}`, margin, 'short'];
}

export function create(root, { settings: s }) {
  const fill = el('i');
  const bar = el('div', 'bar', fill);
  const level = el('b');
  const tank = el('span');
  const table = ['avg', 'max', 'min'].map((key) => {
    const cells = ['usage', 'laps', 'refuel', 'finish'].map(() => el('span'));
    return { key, cells, box: el('div', `grid ${key}`, [el('span', '', key.toUpperCase()), ...cells]) };
  });
  const strip = Array.from({ length: CELLS }, () => el('i'));
  const [what, margin] = [el('b'), el('span')];
  const plan = el('div', 'plan', [what, margin]);
  const [used, diff, save] = [el('b'), el('i'), el('span')];
  const live = el('div', 'live', [el('small', '', 'THIS LAP'), used, diff, save]);
  root.append(el('div', 'main', [
    el('h2', '', 'FUEL CALCULATOR'), bar, el('div', 'scale', [el('span', '', 'E'), level, tank]),
    ...(s.showPlan ? [plan] : []),
    el('div', 'grid titles', ['', 'USAGE', 'LAPS', 'REFUEL', 'FINISH'].map((t) => el('span', '', t))),
    ...table.map((r) => r.box),
    ...(s.showLive ? [live] : []),
    el('div', 'pit', [el('span', '', 'PIT'), el('div', 'cells', strip)]),
  ]));
  const log = Array.from({ length: 5 }, () => ['', '', ''].map(() => el('span')));
  if (s.showLog) {
    root.append(el('div', 'log', [
      el('div', 'titles', ['LAP', 'USED', 'DIFF'].map((t) => el('span', '', t))), ...log.map((cells) => el('div', '', cells)),
    ]));
  }

  return (d) => {
    if (!d) return;
    // Litres, or gallons where the sim is set to them.
    const gallons = s.units === 'gal' || (s.units !== 'l' && d.imperial);
    const [k, unit] = gallons ? [GALLON, 'gal'] : [1, 'L'];
    const amount = (v, digits = 1) => num(v === null || v === undefined ? v : v * k, digits);
    const vol = (v, digits = 1) => `${amount(v, digits)} ${unit}`;

    fill.style.transform = `scaleX(${Math.min(1, Math.max(0, d.pct))})`;
    bar.className = `bar ${d.avg.laps !== null && d.avg.laps < 2 ? 'low' : ''}`;
    text(level, vol(d.level));
    text(tank, d.tank ? `${gallons ? amount(d.tank) : Math.round(d.tank)}${unit === 'L' ? 'L' : ' gal'}` : '');
    for (const { key, cells: [usage, lapsLeft, refuel, finish] } of table) {
      const r = d[key];
      // From an earlier session until a lap is measured here: about that much.
      text(usage, `${d.remembered && r.usage ? '~' : ''}${amount(r.usage, 2)}`);
      text(lapsLeft, num(r.laps));
      text(refuel, amount(r.refuel));
      refuel.className = r.refuel > 0 ? 'short' : '';
      text(finish, amount(r.finish));
      finish.className = r.finish > 0 ? 'enough' : '';
    }

    const [headline, detail, tone] = planText(d, vol);
    text(what, headline);
    text(margin, detail);
    plan.className = `plan ${tone}`;

    const l = d.lap;
    live.classList.toggle('none', !l);
    text(used, l ? vol(l.projected ?? l.used, 2) : '-');
    used.title = l && l.projected === null ? 'so far' : '';
    const target = d.plan && d.plan.save;
    // Against what is usual at this place of the lap; with a target to save for, against that.
    const off = l ? l.over ?? l.delta : null;
    text(diff, off === null ? (l && l.projected === null ? 'so far' : '') : `${off < -0.005 * k ? '−' : off > 0.005 * k ? '+' : '±'}${amount(Math.abs(off), 2)}`);
    diff.className = off === null ? '' : off < -0.005 ? 'less' : off > 0.005 ? 'more' : '';
    text(save, target ? `SAVE TO ${amount(target.target, 2)}${target.stops ? '' : ' · NO STOP'}` : '');
    save.className = target ? 'on' : '';

    const at = (fraction) => Math.min(CELLS - 1, Math.floor(fraction * CELLS));
    strip.forEach((cell, i) => {
      const p = d.pit;
      cell.className = !p ? '' : i === at(p.now) ? 'now' : p.from !== null && i >= at(p.from) && i <= at(p.to) ? 'window' : '';
    });
    log.forEach(([lap, usedCell, diffCell], i) => {
      const entry = d.log[i];
      text(lap, entry ? entry.lap : '');
      text(usedCell, entry ? amount(entry.used, 2) : '');
      text(diffCell, entry ? amount(Math.abs(entry.diff * k) < 0.005 ? 0 : entry.diff, 2) : ''); // no -0.00
    });
  };
}

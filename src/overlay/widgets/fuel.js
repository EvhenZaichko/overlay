import { el, text, num } from '../dom.js';

const GALLON = 0.264172; // US gallons in a litre

/** Laps as a driver reads them: 1 LAP, 2.3 LAPS. */
const laps = (n, digits = 1) => `${Math.abs(n).toFixed(digits)} LAP${Math.abs(n).toFixed(digits) === (1).toFixed(digits) ? '' : 'S'}`;

/**
 * What to do about the fuel, in a few words: [headline, detail, tone]. `vol`: writes litres in the unit shown.
 * Without a race to finish it is how long a full tank lasts, the fuel there is being told below; how long that
 * lasts, when the tank is not known. With a stop to make it says on which laps to turn into the pits, and when
 * there is no lap after this one, it says nothing else.
 */
export function planText(d, vol) {
  if (!d.lasts) return ['NO LAP MEASURED YET', '', ''];
  const p = d.plan;
  if (!p) {
    const full = d.tank > 0 && d.avg && d.avg.usage > 0 && d.lasts.laps > 0 ? d.tank / d.avg.usage : null;
    return full === null ? [`FUEL FOR ${laps(d.lasts.laps)}`, `${Math.round(d.lasts.minutes)} MIN`, ''] : [`FULL TANK ${laps(full)}`, `${Math.round((d.lasts.minutes / d.lasts.laps) * full)} MIN`, ''];
  }
  const margin = `${p.margin < 0 ? '−' : '+'}${laps(p.margin)}`;
  if (p.stops === 0) return [p.tight ? 'NO STOP, BUT TIGHT' : 'NO STOP NEEDED', margin, p.tight ? 'warn' : 'good'];
  const add = p.add === null ? 'FILL UP' : `ADD ${vol(p.add)}`;
  const when = d.pit && d.pit.last !== null && d.pit.last !== undefined ? d.pit : null;
  if (when && when.stopNow) return ['PIT THIS LAP', add, 'now'];
  const stops = `${p.stops} STOP${p.stops > 1 ? 'S' : ''} · ${add}`;
  if (d.pit && d.pit.inPits) return [stops, 'IN THE PITS', 'when']; // the stop is being made: no lap to name
  return when ? [stops, `PIT LAP ${when.first < when.last ? `${when.first}–` : ''}${when.last}`, 'when'] : [stops, margin, 'short'];
}

export function create(root, { settings: s }) {
  const fill = el('i');
  const bar = el('div', 'bar', fill);
  const level = el('b');
  const tank = el('span');
  /** A number with what it is counted in beside it, small: no number of the overlay stands bare. */
  const counted = () => {
    const [value, unit] = [el('b'), el('small')];
    return { box: el('span', '', [value, unit]), value, unit };
  };
  const put = (cell, shown, unit) => {
    text(cell.value, shown);
    text(cell.unit, shown === '' || shown === '-' ? '' : unit);
  };
  const table = ['avg', 'max', 'min'].map((key) => {
    const cells = ['usage', 'laps', 'refuel', 'finish'].map(counted);
    return { key, cells, box: el('div', `grid ${key}`, [el('span', '', key.toUpperCase()), ...cells.map((c) => c.box)]) };
  });
  // How long the fuel lasts as it is used now: laps, how far the thirstiest and the thriftiest lap put that off,
  // and in a race what is to spare at the finish, or missing.
  const [forLaps, around, atFinish] = [el('b'), el('i'), el('span')];
  const [what, margin] = [el('b'), el('span')];
  const toGo = el('span'); // laps of the race still to drive: all of the plan stands on it
  const plan = el('div', 'plan', [what, margin]);
  const [used, diff, save] = [el('b'), el('i'), el('span')];
  const live = el('div', 'live', [el('small', '', 'THIS LAP'), used, diff, save]);
  root.append(el('div', 'main', [
    el('h2', '', ['FUEL CALCULATOR', toGo]), bar, el('div', 'scale', [el('span', '', 'E'), level, tank]),
    ...(s.showPlan ? [plan] : []),
    el('div', 'grid titles', ['', 'USAGE', 'LAPS', 'REFUEL', 'FINISH'].map((t) => el('span', '', t))),
    ...table.map((r) => r.box),
    ...(s.showLive ? [live] : []),
    el('div', 'lasts', [el('small', '', 'FUEL FOR'), forLaps, around, atFinish]),
  ]));
  const log = Array.from({ length: 5 }, () => [el('span'), counted(), counted()]);
  if (s.showLog) {
    root.append(el('div', 'log', [
      el('div', 'titles', ['LAP', 'USED', 'DIFF'].map((t) => el('span', '', t))), ...log.map(([lap, used_, diff_]) => el('div', '', [lap, used_.box, diff_.box])),
    ]));
  }

  return (d) => {
    if (!d) return;
    // Litres, or gallons where the sim is set to them.
    const gallons = s.units === 'gal' || (s.units !== 'l' && d.imperial);
    const [k, unit] = gallons ? [GALLON, 'gal'] : [1, 'L'];
    const word = gallons ? 'gal' : 'litres'; // spelt out where a number stands alone in a table
    const amount = (v, digits = 1) => num(v === null || v === undefined ? v : v * k, digits);
    const vol = (v, digits = 1) => `${amount(v, digits)} ${unit}`;

    fill.style.transform = `scaleX(${Math.min(1, Math.max(0, d.pct))})`;
    bar.className = `bar ${d.avg.laps !== null && d.avg.laps < 2 ? 'low' : ''}`;
    text(level, vol(d.level));
    text(tank, d.tank ? `${gallons ? amount(d.tank) : Math.round(d.tank)}${unit === 'L' ? 'L' : ' gal'}` : '');
    for (const { key, cells: [usage, lapsLeft, refuel, finish] } of table) {
      const r = d[key];
      // From an earlier session until a lap is measured here: about that much.
      put(usage, `${d.remembered && r.usage ? '~' : ''}${amount(r.usage, 2)}`, word);
      put(lapsLeft, num(r.laps), 'laps');
      put(refuel, amount(r.refuel), word);
      refuel.box.className = r.refuel > 0 ? 'short' : '';
      put(finish, amount(r.finish), word);
      finish.box.className = r.finish > 0 ? 'enough' : '';
    }

    text(toGo, d.toGo === null || d.toGo === undefined ? '' : `${laps(d.toGo)} TO GO`);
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
    // In the unit shown: half a hundredth of it is where the digits begin to tell a difference.
    const off = l && (l.over ?? l.delta) !== null ? (l.over ?? l.delta) * k : null;
    text(diff, off === null ? (l && l.projected === null ? 'so far' : '') : `${off < -0.005 ? '−' : off > 0.005 ? '+' : '±'}${Math.abs(off).toFixed(2)}`);
    diff.className = off === null ? '' : off < -0.005 ? 'less' : off > 0.005 ? 'more' : '';
    // A hundredth of a litre a lap may be all it takes: then the target must not read like what is used now.
    text(save, target ? `SAVE TO ${amount(target.target, target.by * k < 0.01 ? 3 : 2)}${target.stops ? '' : ' · NO STOP'}` : '');
    save.className = target ? 'on' : '';

    text(forLaps, d.lasts ? laps(d.lasts.laps) : '-');
    const spread = d.lasts && d.min.laps !== null && d.max.laps !== null ? (d.min.laps - d.max.laps) / 2 : 0;
    text(around, spread >= 0.05 ? `±${spread.toFixed(1)}` : '');
    const spare = d.plan ? d.plan.margin : null;
    text(atFinish, spare !== null ? `${spare < 0 ? '−' : '+'}${laps(spare)} AT FINISH` : d.lasts ? `${Math.round(d.lasts.minutes)} MIN` : '');
    atFinish.className = spare === null ? '' : spare < 0 ? 'short' : d.plan.tight ? 'tight' : 'spare';
    log.forEach(([lap, usedCell, diffCell], i) => {
      const entry = d.log[i];
      text(lap, entry ? entry.lap : '');
      put(usedCell, entry ? amount(entry.used, 2) : '', unit);
      put(diffCell, entry ? amount(Math.abs(entry.diff * k) < 0.005 ? 0 : entry.diff, 2) : '', unit); // no -0.00
    });
  };
}

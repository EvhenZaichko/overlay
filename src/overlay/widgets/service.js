import { el, text, num } from '../dom.js';
import { nearEntry } from './pit.js';

const NEWS = 8; // seconds a changed order is shown
const SIDES = { '1111': '4 TIRES', '1100': 'FRONT TIRES', '0011': 'REAR TIRES', '1010': 'LEFT TIRES', '0101': 'RIGHT TIRES', '0000': 'NO TIRES' };

export function visible(d, s) {
  if (s.when === 'always') return true;
  if (d.onPit) return d.inStall || d.status !== 'done';
  if (s.showChange && d.changed !== null && d.changed < NEWS) return true;
  return (s.when === 'near' || d.due) && nearEntry(d, s.before);
}

const laps = (n) => (Math.abs(n) >= 9.95 ? Math.round(Math.abs(n)) : Math.abs(n).toFixed(1));

/** [what to make of the ordered fuel, in detail, colour] */
export function verdict(c) {
  if (!c) return ['-', 'to the finish', '']; // no consumption yet
  if (c.kind === 'open') return [`${laps(c.lasts)} LAPS`, 'on that fuel', ''];
  const spare = `${laps(c.spare)} laps to spare`;
  switch (c.kind) {
    case 'none': return ['NO FUEL NEEDED', spare, 'good'];
    case 'much': return c.need < 0.05 ? ['NO FUEL NEEDED', spare, 'warn'] : ['TOO MUCH', spare, 'warn'];
    case 'ok': return ['ENOUGH', spare, 'good'];
    case 'tight': return ['TIGHT', spare, 'warn'];
    case 'more': return [`${c.stops} MORE STOP${c.stops > 1 ? 'S' : ''}`, `lasts ${laps(c.lasts)} laps`, ''];
    default: return c.stops ? ['TOO LITTLE', `${c.stops} more stops`, 'bad'] : [`${num(c.lack)} L SHORT`, `${laps(c.spare)} laps missing`, 'bad'];
  }
}

export function create(root, { settings: s, edit }) {
  root.classList.add('panel');
  const need = el('small');
  const amount = el('b');
  const auto = el('em', '', 'AUTO');
  const head = el('b');
  const more = el('small');
  const tile = el('div', 'tile', [head, more]);
  const wheels = Array.from({ length: 4 }, () => el('i'));
  const count = el('b');
  const kind = el('small');
  const repair = el('span', '', 'FAST REPAIR');
  const tearoff = el('span', '', 'TEAR-OFF');
  root.append(
    el('div', 'fuel', [el('div', 'amount', [need, el('div', '', [amount, auto])]), tile]),
    el('div', 'work', [el('div', 'car', wheels), el('div', 'tires', [count, kind]), ...(s.showExtras ? [el('div', 'extras', [repair, tearoff])] : [])]),
  );

  return (d) => {
    root.classList.toggle('on', edit || (!!d && visible(d, s)));
    if (!d) return;
    const c = d.check;
    text(need, c && c.need >= 0.05 ? `Fuel, need ${num(c.need)} L` : 'Fuel');
    text(amount, d.fuel > 0.05 ? `+${num(d.fuel)} L` : 'NONE');
    amount.className = d.fuelDone ? 'done' : '';
    auto.style.display = d.auto ? '' : 'none';
    const [what, detail, tone] = d.trouble ? [d.trouble[0].toUpperCase(), d.trouble[1], 'bad']
      : d.status === 'done' && d.inStall ? ['DONE', 'go', 'good'] : verdict(c);
    text(head, what);
    text(more, detail);
    tile.className = `tile ${tone}`;

    wheels.forEach((w, i) => { w.className = d.tires[i]; });
    const wanted = d.tires.map((x) => (x ? 1 : 0));
    const n = wanted.reduce((a, b) => a + b);
    text(count, SIDES[wanted.join('')] || `${n} TIRE${n > 1 ? 'S' : ''}`);
    text(kind, n && d.tire ? d.tire : '');
    kind.className = d.tire || '';
    repair.className = d.repair;
    tearoff.className = d.tearoff;
  };
}

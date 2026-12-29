// The small readouts under the panel, in any order. Those the car does not have stay hidden.
import { el, text, num } from '../dom.js';
import { drawPush } from './push.js';

/** Tells for `hold` ms after a shown value became another one. The first value, or one after a gap, is not a change. */
export function changeWatcher(hold = 1500) {
  let prev = '-';
  let until = -Infinity;
  return (value, now) => {
    if (value !== prev) {
      if (value !== '-' && prev !== '-') until = now + hold;
      prev = value;
    }
    return now < until;
  };
}

function chip(label) {
  const value = el('b');
  return { value, box: el('span', '', [el('i', '', label), value]) };
}

const show = (box, on) => { box.style.display = on ? '' : 'none'; };

/** Something the driver sets: lights up for a moment when it changes. */
const setting = (label, read, digits, active = () => false) => () => {
  const { value, box } = chip(label);
  const changed = changeWatcher();
  return {
    box,
    draw(d) {
      const v = num(read(d), digits);
      text(value, v);
      show(box, v !== '-');
      box.className = changed(v, performance.now()) ? 'changed' : active(d) ? 'hot' : '';
    },
  };
};

/** Something the car reports: red while the sim warns about it. */
const reading = (label, read, print, state = () => '') => () => {
  const { value, box } = chip(label);
  return {
    box,
    draw(d) {
      const v = read(d) ?? null;
      show(box, v !== null);
      box.className = v === null ? '' : state(d);
      text(value, v === null ? '' : print(v));
    },
  };
};

const degrees = (v) => `${Math.round(v)}°`;
const alarm = (name) => (d) => (d.warn[name] ? 'alarm' : '');

const CHIPS = {
  bias: setting('BB', (d) => d.bias),
  tc: setting('TC', (d) => d.tc, 0),
  abs: setting('ABS', (d) => d.abs, 0, (d) => d.absActive),
  drs: () => {
    const box = el('span', '', 'DRS');
    return {
      box,
      draw(d) {
        show(box, d.drs !== null);
        box.className = `drs ${['', 'soon', 'ready', 'open'][d.drs] || ''}`;
      },
    };
  },
  battery: reading('BAT', (d) => d.battery, (v) => `${Math.round(v)}%`, (d) => (d.battery < 15 ? 'low' : '')),
  push: () => {
    const { value, box } = chip('P2P');
    return { box, draw: (d) => drawPush(box, value, d.push) };
  },
  oil: reading('OIL', (d) => d.oil, degrees, alarm('oil')),
  water: reading('WATER', (d) => d.water, degrees, alarm('water')),
  oilPressure: reading('OIL P', (d) => d.oilPressure, (v) => v.toFixed(1), alarm('oilPressure')),
  fuel: reading('FUEL', (d) => d.fuel, (v) => `${v.toFixed(1)} L`),
  track: reading('TRACK', (d) => d.trackTemp, degrees),
  air: reading('AIR', (d) => d.airTemp, degrees),
};

export function chipRow(ids) {
  const chips = ids.filter((id) => CHIPS[id]).map((id) => CHIPS[id]());
  return { node: el('div', 'chips', chips.map((c) => c.box)), draw: (d) => chips.forEach((c) => c.draw(d)) };
}

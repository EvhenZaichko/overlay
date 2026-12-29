import { el, svg, text, gearName } from '../dom.js';
import { chipRow } from './chips.js';

const LIGHTS = 12;
const R = 36;
const FULL = 2 * Math.PI * R;
const color = (i) => (i < 5 ? '#12e02e' : i < 9 ? '#ffb52e' : '#ff2a2a');

/** `readouts`: what the chips under the panel show, in this order. */
export function create(root, { readouts = ['bias', 'tc', 'abs', 'drs', 'battery'] }) {
  const arc = svg('circle', { cx: 42, cy: 42, r: R, fill: 'none', 'stroke-width': 5, transform: 'rotate(120 42 42)' });
  const ring = svg('svg', { class: 'ring', width: 84, height: 84, viewBox: '0 0 84 84' }, [
    svg('circle', { cx: 42, cy: 42, r: R, style: 'fill:var(--solid);stroke:var(--edge)', 'stroke-width': 5 }), arc,
  ]);
  const gear = el('div', 'gear');
  const lights = Array.from({ length: LIGHTS }, () => el('i'));
  const cell = (label, left) => {
    const value = el('span');
    const box = el('div', 'cell', [el('small', '', label), value]);
    box.style.left = `${left}px`;
    return { value, box };
  };
  const kph = cell('KPH', 94);
  const rpm = cell('RPM', 164);
  const pos = el('div', 'pos');
  const chips = chipRow(readouts);
  root.append(el('div', 'pill'), ring, gear, el('div', 'lights', lights), kph.box, rpm.box, pos, chips.node);

  return (d) => {
    if (!d) return;
    const { first, blink, redline } = d.shift;
    const top = blink || redline || 8000;
    const from = first && first < top ? first : top * 0.8;
    const lit = Math.ceil(((d.rpm - from) / (top - from)) * LIGHTS);
    const flash = d.rpm >= top && Math.floor(performance.now() / 70) % 2 === 0;
    lights.forEach((l, i) => { l.style.background = flash ? '#2f9bff' : i < lit ? color(i) : ''; });
    const part = Math.min(1, d.rpm / (redline || top));
    arc.setAttribute('stroke', d.rpm >= top ? '#ff2a2a' : '#12e02e');
    arc.setAttribute('stroke-dasharray', `${part * FULL * 0.84} ${FULL}`);
    text(gear, gearName(d.gear));
    text(kph.value, Math.round(d.kmh));
    text(rpm.value, Math.round(d.rpm / 10) * 10);
    text(pos, d.pos ? `P${d.pos}` : '');
    chips.draw(d);
  };
}

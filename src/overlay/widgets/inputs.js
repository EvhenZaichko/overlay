import { el, text, gearName } from '../dom.js';
import { pedalTrace, steeringWheel } from './trace.js';

export function create(root, { settings: s, scale }) {
  root.classList.add('panel');
  const gear = el('div', 'gear');
  const kmh = el('span');
  root.append(gear, el('div', 'speed', [kmh, el('small', '', 'KPH')]));
  const wheel = s.showWheel ? steeringWheel() : null;
  if (wheel) root.append(wheel.node);
  const pedals = pedalTrace({ settings: s, scale, w: 232, h: 80 });
  root.append(pedals.graph, pedals.bars);

  return (d) => {
    if (!d) return;
    pedals.draw(d);
    text(gear, gearName(d.gear));
    text(kmh, Math.round(d.kmh));
    if (wheel) wheel.turn(d.steer);
  };
}

// The Advanced Panel with the pedals of Input Telemetry in the same pill.
import { el } from '../dom.js';
import { create as createDash } from './dash.js';
import { pedalTrace, steeringWheel } from './trace.js';

export function create(root, { settings: s, scale }) {
  root.classList.add('w-dash');
  root.classList.toggle('with-pos', s.showPos);
  const drawDash = createDash(root, { readouts: s.readouts.filter((r) => r.on).map((r) => r.id) });
  const wheel = s.showWheel ? steeringWheel() : null;
  const pedals = pedalTrace({ settings: s, scale, w: 200, h: 60, unit: '%' });
  root.append(el('div', 'inputs', [...(wheel ? [wheel.node] : []), pedals.graph, pedals.bars]));

  return (d) => {
    if (!d) return;
    drawDash(d);
    pedals.draw(d.input);
    if (wheel) wheel.turn(d.input.steer);
  };
}

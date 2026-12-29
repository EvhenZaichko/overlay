// Pedal graph, pedal bars and steering wheel, shared by the input overlays.
import { el, svg, text, canvas, rgba } from '../dom.js';

export function steeringWheel() {
  const wheel = svg('g', {}, [
    svg('circle', { cx: 32, cy: 32, r: 27.5, fill: 'none', stroke: 'currentColor', 'stroke-width': 5.5 }),
    svg('path', { d: 'M6 29L27 28Q32 27 37 28L58 29V34L42 35Q36 37 35.500 43V58H28.500V43Q28 37 22 35L6 34Z', fill: 'currentColor' }),
    svg('path', { d: 'M30.400 1.700H33.600V7.400H30.400Z', fill: '#ff1a1a' }),
  ]);
  return {
    node: svg('svg', { viewBox: '0 0 64 64', class: 'wheel' }, [wheel]),
    // Positive steering angle is to the left.
    turn: (angle) => wheel.setAttribute('transform', `rotate(${(-angle * 180) / Math.PI} 32 32)`),
  };
}

/** A graph `w` x `h` of the last `s.seconds` and a bar with a number for each pedal. */
export function pedalTrace({ settings: s, scale, w: W, h: H, unit = '' }) {
  const COLORS = { throttle: s.colorThrottle, brake: s.colorBrake, clutch: s.colorClutch };
  const { c, ctx } = canvas(W, H, scale);
  c.className = 'trace';
  const keys = [...(s.showClutch ? ['clutch'] : []), 'brake', 'throttle']; // as on the floor
  const pedals = Object.fromEntries(keys.map((k) => {
    const value = el('span');
    const fill = el('i');
    fill.style.setProperty('--c', COLORS[k]);
    return [k, { value, fill, box: el('div', 'pedal', [value, el('div', '', fill)]) }];
  }));

  let points = [];
  const draw = (d) => {
    const now = performance.now();
    const span = s.seconds * 1000;
    points.push({ t: now, d });
    if (points[0].t < now - span - 200) points = points.filter((p) => p.t >= now - span - 100);

    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, W, H);
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(s.colorText, 0.16);
    const line = (x0, y0, x1, y1) => {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    };
    for (let sec = 1; sec < s.seconds; sec++) {
      const x = Math.round(W - (sec / s.seconds) * W) + 0.5;
      line(x, 0, x, H);
    }
    line(0, H / 2, W, H / 2);
    ctx.setLineDash([6, 4]);
    line(0, H / 4, W, H / 4);
    line(0, H * 0.75, W, H * 0.75);
    ctx.setLineDash([]);

    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    for (const k of keys) {
      ctx.strokeStyle = COLORS[k];
      ctx.beginPath();
      points.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](W - ((now - p.t) / span) * W, H - 1.5 - p.d[k] * (H - 3)));
      ctx.stroke();
      const { box, value, fill } = pedals[k];
      const percent = Math.round(d[k] * 100);
      text(value, `${percent}${unit}`);
      box.className = `pedal ${percent ? 'used' : ''}`;
      fill.style.transform = `scaleY(${d[k]})`;
    }
    pedals.brake.fill.style.setProperty('--c', d.abs ? '#ffb52e' : COLORS.brake);
    // The oldest second fades into the panel.
    ctx.globalCompositeOperation = 'destination-in';
    const fade = ctx.createLinearGradient(0, 0, 50, 0);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(1, '#000');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, W, H);
  };
  return { graph: c, bars: el('div', 'pedals', keys.map((k) => pedals[k].box)), draw };
}

import { el, canvas, rgba } from '../dom.js';
import { CAR, sideKeeper, fill } from './alongside.js';

const W = 200;
const H = 220;
const LONGEST = 5.7; // metres, a Formula 1 car

export function create(root, options) {
  const { style, range } = options.settings;
  const isBars = style === 'bars';
  const show = (isBars ? bars : radar)(root, options);
  const seen = (c) => !c.pit && Math.abs(c.m) <= range;
  return (d) => {
    // Empty bars say that there is room. While the sim does not look out for cars nobody knows, so there are none.
    const on = !!d && !(isBars && d.blind) && !!(d.left || d.right || d.cars.some(seen));
    root.classList.toggle('on', options.edit || on);
    if (d) show(d, seen);
  };
}

/** A bar on each side stands for our car, nose up. The part with somebody beside it, or all but, is filled. */
function bars(root, { settings: s }) {
  const sidesOf = sideKeeper();
  const made = ['left', 'right'].map((side) => {
    const fills = [el('i'), el('i')].map((box) => ({ box, car: null })); // the sim counts two cars on a side at most
    const bar = el('div', `bar ${side}`, fills.map((f) => f.box));
    bar.style.setProperty('--alert', s.colorAlert);
    root.append(bar);
    return { side, bar, fills };
  });
  const place = ({ box }, [top, bottom]) => {
    box.style.top = `calc(4px + (100% - 8px) * ${top})`;
    box.style.bottom = `calc(4px + (100% - 8px) * ${bottom})`;
  };
  return (d) => {
    const found = sidesOf(d);
    for (const { side, bar, fills } of made) {
      // The sim may call a car beside us for longer than it is near: by then there is nothing to fill.
      const cars = found[side].filter((c) => fill(c.m, d.length, c.length));
      bar.classList.toggle('taken', cars.length > 0);
      for (const f of fills) {
        if (!f.car || cars.some((c) => c.idx === f.car.idx)) continue;
        // Past the end of our car there is nothing left to show; one that moved over fades out.
        f.box.classList.toggle('past', d.cars.some((c) => c.idx === f.car.idx && !fill(c.m, d.length, c.length)));
        f.box.classList.remove('in');
        f.car = null;
      }
      for (const c of cars) {
        const f = fills.find((x) => x.car && x.car.idx === c.idx) || fills.find((x) => !x.car);
        f.car = c;
        f.box.classList.add('in');
        place(f, fill(c.m, d.length, c.length));
      }
    }
  };
}

/** Everything lengthways is to scale: a gap on the screen is a gap on the track. */
function radar(root, { settings: s, scale }) {
  const sidesOf = sideKeeper();
  const { c, ctx } = canvas(W, H, scale);
  root.append(c);
  const k = H / (s.range * 2 + LONGEST); // pixels in a metre
  const carW = Math.max(8, 2 * k);
  const cx = W / 2;
  const cy = H / 2;
  const beam = (x0, y0, x1, y1, w) => {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, rgba(s.colorText, 0));
    g.addColorStop(0.5, rgba(s.colorText, 0.95));
    g.addColorStop(1, rgba(s.colorText, 0));
    ctx.strokeStyle = g;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  };

  return (d, seen) => {
    ctx.clearRect(0, 0, W, H);
    const ours = d.length;
    const lengthOf = (car) => car.length || ours;
    const block = (side, car) => {
      const h = lengthOf(car) * k;
      const g = ctx.createLinearGradient(cx, 0, cx + side * 92, 0);
      g.addColorStop(0, rgba(s.colorAlert, 0.95));
      g.addColorStop(1, rgba(s.colorAlert, 0));
      ctx.fillStyle = g;
      ctx.fillRect(side < 0 ? cx - 92 : cx, cy - car.m * k - h / 2, 92, h);
    };
    // Ahead or behind, with a gap to us: warmer as it gets closer.
    const free = (car, x) => {
      const gap = Math.max(0, Math.abs(car.m) - (ours + lengthOf(car)) / 2);
      const close = 1 - Math.min(1, gap / (s.range - CAR));
      const h = lengthOf(car) * k;
      ctx.fillStyle = `rgba(255,${Math.round(190 - close * 150)},30,${0.45 + close * 0.45})`;
      ctx.beginPath();
      ctx.roundRect(x - carW / 2, cy - car.m * k - h / 2, carW, h, 2);
      ctx.fill();
    };

    const found = sidesOf(d);
    for (const car of d.cars) {
      if (seen(car) && !found.left.includes(car) && !found.right.includes(car)) free(car, cx);
    }
    for (const [side, x] of [['left', -1], ['right', 1]]) {
      for (const car of found[side]) {
        if (fill(car.m, ours, car.length)) block(x, car);
        else if (seen(car)) free(car, cx + x * (carW + 4)); // the sim still has it on this side, but it is well past us
      }
    }

    const h = ours * k;
    beam(cx, cy - 78, cx, cy + 78, 2);
    beam(cx - 70, cy, cx + 70, cy, 1.5);
    beam(cx - 42, cy - h / 2, cx + 42, cy - h / 2, 1);
    beam(cx - 42, cy + h / 2, cx + 42, cy + h / 2, 1);
    ctx.fillStyle = s.colorText;
    ctx.beginPath();
    ctx.roundRect(cx - carW / 2, cy - h / 2, carW, h, 3);
    ctx.fill();
  };
}

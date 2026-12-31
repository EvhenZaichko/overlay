// The lines of the Telemetry page: the way both laps went over the ground, for the part of the lap the graphs show.
import { el, svg, text } from '../overlay/dom.js';
import { within, plain, read } from './compare.js';

const PAD = 18; // px around the lines
const BAR = 110; // px the scale is long at most
const SCALES = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
const NUMBERED = 32; // corners up to which their numbers fit
const STORE = 'telemetry-line-closed';
const BIG = 'telemetry-line-big'; // '0' once it was made small
// Its share of the room, against 10.4 of all the graphs together, and the px it needs at least. Made big, the graphs of a small window keep only what they need.
const SHARE = { small: { weight: 5.4, min: 110 }, big: { weight: 12, min: 150 } };
const AHEAD = 3; // places either way the direction of the way is taken over
const GROUND = 1500; // places of the edges of the ground that are drawn, of the part shown and of the rest

/**
 * Ways as they are drawn. Each is stored as if the lap ended where it began: here the first ends `open` metres to
 * the left of that, evenly more along the lap, and the others, laid upon it, go with it.
 */
function opened(ways, open) {
  if (!open || !ways.length) return ways;
  const [{ x, y }] = ways;
  const n = x.length - 1;
  const [ux, uy] = [x[AHEAD] - x[0] + x[n] - x[n - AHEAD], y[AHEAD] - y[0] + y[n] - y[n - AHEAD]]; // the way the line is crossed
  const k = open / (Math.hypot(ux, uy) || 1);
  const moved = (values, by) => Float64Array.from(values, (v, i) => v + (by * i) / (values.length - 1));
  return ways.map((way) => ({ ...way, x: moved(way.x, -uy * k), y: moved(way.y, ux * k) }));
}

export class LineView {
  /**
   * A row of its own at the top of `box`. `onPoint(at)`: the mouse is at that place of the lap; `onZoom(k, at)`: the wheel
   * was turned there, `k` times as much of the lap is wanted; `onWhole()`: a double-click; `onFold()`: it takes up another height now;
   * `onAgain()`: the sides of the track are to be looked for again.
   */
  constructor(box, { onPoint, onZoom, onWhole, onFold, onAgain }) {
    Object.assign(this, { stored: [], ways: [], sides: [], line: null, ground: null, road: null, corners: [], span: [0, 1], at: null, frame: 0, shown: null });
    this.out = el('output', 'b');
    this.fold = Object.assign(el('button', 'fold', ['Line', el('i', '', 'm')]), {
      type: 'button',
      title: 'The way each lap went over the ground. The part of the lap the graphs show fills the picture, turned so that the car goes from left to right; before and after it the lines are fainter.',
    });
    this.node = svg('svg', { role: 'img', 'aria-label': 'The lines of both laps over the ground' });
    this.bar = el('span', 'scale', [el('i'), el('b')]);
    this.made = el('span');
    this.note = el('span');
    this.size = Object.assign(el('button', 'quiet size'), { type: 'button' });
    this.again = Object.assign(el('button', 'again', 'look again'), {
      type: 'button', hidden: true,
      title: 'The sides of this track count as found, so laps no longer keep what the car is on. Click to have the laps to come add to them again, until they tell nothing new once more.',
    });
    this.again.addEventListener('click', () => onAgain());
    this.plot = el('div', 'plot', [this.node, this.bar, el('span', 'true', [this.made, this.again, this.note]), this.size]);
    this.row = el('div', 'chart line', [el('div', 'gutter', [this.fold, el('div', 'values', this.out)]), this.plot]);
    this.row.hidden = true;
    box.prepend(this.row);
    this.closed = localStorage.getItem(STORE) === '1';
    this.big = localStorage.getItem(BIG) !== '0';
    const folded = () => {
      this.row.classList.toggle('closed', this.closed);
      this.fold.setAttribute('aria-expanded', !this.closed);
      text(this.size, this.big ? 'Smaller' : 'Bigger');
      this.size.title = this.big ? 'Give the room back to the graphs' : 'Give the lines most of the room: the graphs below keep as little as they need. Fold some of them up for still more.';
      this.size.setAttribute('aria-pressed', this.big);
    };
    folded();
    this.size.addEventListener('click', () => {
      this.big = !this.big;
      localStorage.setItem(BIG, this.big ? '1' : '0');
      folded();
      onFold();
    });
    this.fold.addEventListener('click', () => {
      this.closed = !this.closed;
      localStorage.setItem(STORE, this.closed ? '1' : '0');
      folded();
      onFold();
      this.draw();
    });

    const place = (e) => {
      if (!this.shown) return null;
      const { left, top } = this.node.getBoundingClientRect();
      const { box: [x, y], px, way, first, n } = this.shown;
      const [mx, my] = [x + (e.clientX - left) * px, y + (e.clientY - top) * px];
      let [best, at] = [Infinity, null];
      way.forEach(([u, v], i) => {
        const d = (u - mx) ** 2 + (v - my) ** 2;
        if (d < best) [best, at] = [d, (first + i) / n];
      });
      return at;
    };
    this.node.addEventListener('pointermove', (e) => {
      const at = place(e);
      if (at !== null) onPoint(at);
    });
    this.node.addEventListener('wheel', (e) => {
      const at = place(e);
      if (at === null) return;
      e.preventDefault();
      onZoom(e.deltaY < 0 ? 0.8 : 1.25, at);
    }, { passive: false });
    this.node.addEventListener('dblclick', () => onWhole());
    new ResizeObserver(() => this.later()).observe(this.node);
  }

  /** Shares the room of the graphs: what Graphs.resize() takes for one of them. Null while there is nothing to give a height to. */
  get part() {
    return this.closed || this.row.hidden ? null : { ...SHARE[this.big ? 'big' : 'small'], c: this.plot };
  }

  /**
   * `a`, `b`: the data of the laps that know their way, null of one that does not; `line`: B laid upon A, when both do.
   * The row is gone when neither does. The ground of the laps before does not lie under these: pave() brings it.
   */
  set({ a, b, line, corners }) {
    const ways = [];
    if (a) ways.push({ side: 'a', x: a.x, y: a.y });
    if (b) ways.push({ side: 'b', ...(a && line ? { x: line.x, y: line.y } : { x: b.x, y: b.y }) });
    Object.assign(this, { stored: ways, line: a && b ? line : null, corners, shown: null });
    this.row.hidden = !ways.length;
    text(this.note, this.line ? `Lines true to about ${plain(Math.max(0.1, this.line.fit), 1)} m` : '');
    this.note.title = this.line ? 'Each lap works out its way from its own speed. B is laid upon A so that both are at the same place of the track at once; this is how far that still does not hold.' : '';
    this.pave(null);
  }

  /**
   * What is grey under the lines, all of it seen from the first of the laps that know their way. `ground`: what
   * groundOf() tells, null for none; `road`: the track as roadOn() has it, null while its sides are not found well
   * enough; `learnt`: { laps, formed } of what is known of the sides of this track, null when no lap has told yet.
   */
  pave(ground, road = null, learnt = null) {
    const fits = (it) => (it && this.stored.length && it.left.length === this.stored[0].x.length ? it : null);
    [this.ground, this.road] = [fits(ground), fits(road)];
    // The sides are in the metres of the first way, and go with it.
    const sides = [this.ground, this.road].filter(Boolean).flatMap(({ edges }) => [edges.left, edges.right]);
    const drawn = opened([...this.stored, ...sides], this.ground ? this.ground.open : 0);
    [this.ways, this.sides] = [drawn.slice(0, this.stored.length), drawn.slice(this.stored.length)];
    const count = (n, one, many) => (n === 1 ? one : `${n} ${many}`);
    const driven = this.ground ? `the ground ${count(this.ground.laps, 'this lap has', 'laps have')} covered` : '';
    const found = learnt ? count(learnt.laps, 'one lap', 'laps') : '';
    text(this.made, this.road ? `Grey: the track as ${found} found it, ${this.road.sure ? 'about' : 'at least'} ${Math.round(this.road.width)} m wide${learnt.formed ? '' : ' · still finding its sides'}`
      : driven ? `Grey: ${driven}${learnt && !learnt.formed ? ` · finding the sides of the track: ${found} so far` : ''}` : '');
    this.made.title = !this.road && !this.ground ? '' : [
      'The sim does not tell where the edges of a track are.',
      this.road ? `But laps keep what the car was on: where a wheel was on a kerb, or the car left the road, the side of the track is known. ${this.road.sure ? 'How wide the track is tell the places where both sides were found within a few metres.' : 'Nowhere were both sides found within a few metres of each other yet, so the track is drawn as wide as cars were seen to be apart on it: it may be wider.'} In between the sides are drawn on from one such place to the next, which is a guess. It is never narrower than what was driven.`
        : 'The grey is where the laps you have of this track went, whatever the car, each taken to be 1.8 m wide: the more laps there are and the more they differ, the more of the track it shows. Laps with incidents or through the pits do not count, so a line that leaves the grey left the track, or went where no other lap did.',
      !learnt ? 'Laps driven from now on also keep what the car is on, a kerb or the grass: from them the sides of the track are found.'
        : learnt.formed ? 'Six laps in a row told nothing new, so the sides count as found and laps no longer keep what the car is on.'
          : 'Once six laps in a row tell nothing new, the sides count as found and laps no longer keep what the car is on.',
    ].join(' ');
    this.again.hidden = !(learnt && learnt.formed);
    this.draw();
  }

  view(span) {
    this.span = span;
    this.later();
  }

  later() {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.draw());
  }

  draw() {
    const { clientWidth: wide, clientHeight: high } = this.node;
    const [base] = this.ways;
    if (!base || this.closed || !wide || !high) {
      this.shown = null;
      return;
    }
    const n = base.x.length - 1;
    const [from, to] = this.span;
    const whole = to - from > 0.999;
    const [first, last] = [within(Math.floor(from * n), 0, n - 2), within(Math.ceil(to * n), 2, n)];
    // On the screen north is up. The part shown is turned to lie along the row, the car going from left to right.
    let [mx, my, xx, xy, yy] = [0, 0, 0, 0, 0];
    for (let i = first; i <= last; i++) [mx, my] = [mx + base.x[i], my - base.y[i]];
    [mx, my] = [mx / (last - first + 1), my / (last - first + 1)];
    for (let i = first; i <= last; i++) {
      const [u, v] = [base.x[i] - mx, -base.y[i] - my];
      [xx, xy, yy] = [xx + u * u, xy + u * v, yy + v * v];
    }
    const along = Math.atan2(2 * xy, xx - yy) / 2;
    let [cos, sin] = [Math.cos(along), Math.sin(along)];
    const turned = (x, y) => [(x - mx) * cos + (-y - my) * sin, (-y - my) * cos - (x - mx) * sin];
    const dx = (i, j) => turned(base.x[j], base.y[j])[0] - turned(base.x[i], base.y[i])[0];
    const reach = Math.sqrt(Math.max(xx, yy) / (last - first + 1));
    // A whole lap ends where it began: there north stays in the upper half. A hairpin goes in the way it is entered.
    const back = whole ? cos < 0 : Math.abs(dx(first, last)) > reach / 2 ? dx(first, last) < 0 : dx(first, Math.min(last, first + 20)) < 0;
    if (back) [cos, sin] = [-cos, -sin];

    let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
    const fits = (p) => { [left, right, top, bottom] = [Math.min(left, p[0]), Math.max(right, p[0]), Math.min(top, p[1]), Math.max(bottom, p[1])]; };
    const parts = this.ways.map(({ side, x, y }) => {
      const way = [];
      for (let i = first; i <= last; i++) {
        const p = turned(x[i], y[i]);
        way.push(p);
        fits(p);
      }
      return { side, way };
    });
    // The grey lies under the whole lap, so that it is plain where the part shown belongs. That part must fit in.
    // It is the ground that was driven on, and the track as far as its sides are found: one over the other.
    const { ground, road } = this;
    const greys = [];
    for (let k = 0; k < this.sides.length; k += 2) {
      const [toLeft, toRight] = [this.sides[k], this.sides[k + 1]];
      const edges = { left: [], right: [], middle: [] };
      const [fine, coarse] = [Math.max(1, Math.round((last - first) / GROUND)), Math.max(1, Math.round(n / GROUND))];
      for (let i = 0; i <= n; i = i < n ? Math.min(n, i + (i >= first && i < last ? fine : coarse)) : n + 1) {
        const [l, r] = [turned(toLeft.x[i], toLeft.y[i]), turned(toRight.x[i], toRight.y[i])];
        edges.left.push(l);
        edges.right.push(r);
        edges.middle.push([(l[0] + r[0]) / 2, (l[1] + r[1]) / 2]);
        if (i >= first && i <= last) [l, r].forEach(fits);
      }
      greys.push(edges);
    }
    const px = Math.max((right - left) / Math.max(40, wide - 2 * PAD), (bottom - top) / Math.max(40, high - 2 * PAD), 0.01); // metres to a pixel
    const box = [(left + right - wide * px) / 2, (top + bottom - high * px) / 2, wide * px, high * px];
    this.node.setAttribute('viewBox', box.map((v) => v.toFixed(2)).join(' '));
    const points = (way) => way.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' ');
    const at = (i) => turned(base.x[within(i, 0, n)], base.y[within(i, 0, n)]);
    /** `off` px to the left of the way at place `i`. */
    const beside = (i, off) => {
      const [p, q, m] = [at(i - 4), at(i + 4), at(i)];
      const k = (off * px) / (Math.hypot(q[0] - p[0], q[1] - p[1]) || 1);
      return [m[0] + (q[1] - p[1]) * k, m[1] - (q[0] - p[0]) * k];
    };

    /** Px from the way at place `i` to where the grey ends, to the left for `side` 1, to the right for -1. */
    const rim = (i, side) => Math.max(0, ...[ground, road].filter(Boolean).map((it) => (side > 0 ? it.left[i] : -it.right[i]))) / px;

    const nodes = [];
    for (const edges of greys) nodes.push(svg('polygon', { class: 'ground', points: points([...edges.left, ...edges.right.reverse()]) }));
    if (greys.length) nodes.push(svg('polyline', { class: 'ground', points: points(greys[0].middle) })); // never thinner than this: of a whole lap the grey would be a hair
    if (!whole) {
      // The lines go on before and after the part the graphs show, fainter: other parts of the track are in the
      // picture too, and a line that ended at the edge of the part shown looked as if it were lost. Only what is in
      // the picture is drawn, a long lap has many places.
      const far = Math.max(20 * px, 2);
      const seen = ([x, y]) => x >= box[0] - far && x <= box[0] + box[2] + far && y >= box[1] - far && y <= box[1] + box[3] + far;
      for (const { side, x, y } of this.ways) {
        const most = x.length - 1; // a lap not laid upon the first may have another number of places
        let run = [];
        const cut = () => {
          if (run.length > 1) nodes.push(svg('polyline', { class: `${side} beyond`, points: points(run) }));
          run = [];
        };
        for (const [from, to] of [[0, Math.round((first / n) * most)], [Math.round((last / n) * most), most]]) {
          for (let i = from; i <= to; i++) {
            const p = turned(x[i], y[i]);
            if (seen(p)) run.push(p);
            else cut();
          }
          cut();
        }
      }
    }
    for (const { side, way } of parts) nodes.push(svg('polyline', { class: side, points: points(way) }));
    if (first === 0 || last === n) {
      const [[x1, y1], [x2, y2]] = [1, -1].map((side) => beside(0, side * Math.max(8, rim(0, side) + 2)));
      nodes.push(svg('line', { x1, y1, x2, y2 }));
    }
    // Which way the car goes.
    const tip = first + Math.max(6, Math.round((last - first) * 0.04));
    const [p0, p1] = [at(tip), at(tip + 2)];
    const size = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
    const [ax, ay] = [((p1[0] - p0[0]) / size) * px, ((p1[1] - p0[1]) / size) * px];
    const mid = beside(tip, Math.max(12, rim(tip, 1) + 9));
    nodes.push(svg('polygon', { class: 'arrow', points: points([[mid[0] + ax * 6, mid[1] + ay * 6], [mid[0] - ax * 4 - ay * 4, mid[1] - ay * 4 + ax * 4], [mid[0] - ax * 4 + ay * 4, mid[1] - ay * 4 - ax * 4]]) }));

    const inView = this.corners.filter((c) => c.at >= from && c.at <= to);
    const taken = []; // where a number may not be: the lines, and the numbers before it
    for (const { way } of parts) for (let k = 0; k < way.length; k += 3) taken.push([way[k][0], way[k][1], first + k]);
    for (const c of inView.length > NUMBERED ? [] : inView) {
      const i = Math.round(c.at * n);
      const [p, m, q] = [at(i - 30), at(i), at(i + 30)];
      const toLeft = (m[0] - p[0]) * (q[1] - m[1]) - (m[1] - p[1]) * (q[0] - m[0]) < 0; // the way it turns; y goes down
      // On the outside, where the lines are not; inside when another part of the track is there, or a number.
      const clear = ([u, v]) => taken.every(([p_, q_, j]) => Math.abs(j - i) < 60 || Math.hypot(u - p_, v - q_) > 11 * px);
      const spot = (toLeft ? [-1, 1] : [1, -1]).map((side) => beside(i, side * Math.max(16, rim(i, side) + 10))).find(clear);
      if (!spot) continue;
      const [x, y] = spot;
      taken.push([x, y, Infinity]);
      const node = svg('text', { x: x.toFixed(2), y: y.toFixed(2), 'font-size': (11 * px).toFixed(3) });
      node.append(String(c.n));
      nodes.push(node);
    }
    this.dots = parts.map(({ side }) => svg('circle', { class: side, r: (4.5 * px).toFixed(3), visibility: 'hidden' }));
    this.node.replaceChildren(...nodes, ...this.dots);

    const metres = SCALES.filter((m) => m / px <= BAR).pop() || SCALES[0];
    this.bar.firstChild.style.width = `${Math.round(metres / px)}px`;
    text(this.bar.lastChild, `${metres} m`);
    this.shown = { box, px, way: parts[0].way, first, n, turned };
    this.point(this.at);
  }

  point(at) {
    this.at = at;
    const [from, to] = this.span;
    const inside = at !== null && at >= from - 1e-9 && at <= to + 1e-9;
    const beside = inside && this.line ? read(this.line.beside, at) : null;
    text(this.out, beside === null ? '' : Math.abs(beside) < 0.05 ? '0.0' : `${plain(Math.abs(beside), 1)} ${beside > 0 ? 'left' : 'right'}`);
    this.out.title = beside === null ? '' : 'How far B is beside A here';
    if (!this.shown) return;
    this.ways.forEach(({ x, y }, k) => {
      const dot = this.dots[k];
      dot.setAttribute('visibility', inside ? 'visible' : 'hidden');
      if (!inside) return;
      const [cx, cy] = this.shown.turned(read(x, at), read(y, at));
      dot.setAttribute('cx', cx.toFixed(2));
      dot.setAttribute('cy', cy.toFixed(2));
    });
  }
}

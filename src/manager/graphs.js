// The graphs of the Telemetry page: both laps over each other by the place on the track, with one cursor for all.
import { el, text } from '../overlay/dom.js';
import { within, plain, signed, read, faster, marksFor, lowest, trace, share } from './compare.js';

const COLORS = { a: '#3987e5', b: '#e0671a' }; // told apart by colour-blind eyes too; the style sheet has them as well
const INK = { grid: '#27272b', zero: '#5c5c64', text: '#9a9aa2', gap: '#ededf0', sector: '#3d3d43', all: '#46464d' };
const FONT = '500 10.5px Montserrat, "Segoe UI", sans-serif';
const BOLD = '600 11px Montserrat, "Segoe UI", sans-serif';
const LEFT = 40; // px of a graph for the numbers of its scale
const RIGHT = 10;
const PAD = 7; // above and below the lines
const CLOSEST = 40; // metres that can be zoomed in on
const LABELLED = 4; // corners in view up to which the slowest speeds are written into the graph
const GAP = 'gap'; // seconds B is behind A
const STORE = 'telemetry-closed'; // graphs folded up

const CHARTS = [
  { key: 'speed', title: 'Speed', unit: 'km/h', weight: 3, min: 78, least: 20 },
  { key: GAP, title: 'Delta', unit: 's', hint: 'How far B is behind A, in seconds. The color is that of the lap ahead.', weight: 1.8, min: 46, least: 0.1, digits: 3, zero: true },
  { key: 'throttle', title: 'Throttle', unit: '%', weight: 1.4, min: 41, range: [0, 100], marks: [0, 50, 100] },
  { key: 'brake', title: 'Brake', unit: '%', weight: 1.4, min: 41, range: [0, 100], marks: [0, 50, 100] },
  { key: 'gear', title: 'Gear', unit: '', weight: 1.2, min: 41, least: 2, step: true },
  { key: 'steer', title: 'Steering', unit: '°', hint: 'Degrees the wheel is turned, to the left is up', weight: 1.6, min: 41, least: 20, zero: true },
];

const metres = (v) => `${Math.round(v).toLocaleString('en-US')} m`;
const button = (cls, children, title) => Object.assign(el('button', cls, children), { type: 'button', title });

export class Graphs {
  /** `onPoint(at)`: the cursor has moved; `onView([from, to])`: another part of the lap is shown. */
  constructor(box, { onPoint, onView }) {
    Object.assign(this, { box, onPoint, onView, laps: null, view: [0, 1], at: null, frame: 0 });
    this.closed = new Set(JSON.parse(localStorage.getItem(STORE) || '[]'));
    this.build();
  }

  build() {
    this.cells = el('div', 'cells');
    this.lane = el('div', 'lane', [el('div', 'gutter', el('b', '', 'Corners')), this.cells]);
    this.charts = CHARTS.map((spec) => {
      const values = spec.key === GAP ? { gap: el('output') } : { a: el('output', 'a'), b: el('output', 'b') };
      if (spec.key === 'speed') values.diff = el('output', 'diff');
      const c = el('canvas');
      const dots = Object.fromEntries((spec.key === GAP ? ['gap'] : ['a', 'b']).map((side) => [side, el('i', `dot ${side}`)]));
      const fold = button('fold', [spec.title, el('i', '', spec.unit)], spec.hint || '');
      const node = el('div', 'chart', [el('div', 'gutter', [fold, el('div', 'values', Object.values(values))]), el('div', 'plot', [c, ...Object.values(dots)])]);
      const chart = { ...spec, values, c, dots, node, fold };
      fold.addEventListener('click', () => {
        if (!this.closed.delete(spec.key)) this.closed.add(spec.key);
        localStorage.setItem(STORE, JSON.stringify([...this.closed]));
        this.resize();
      });
      return chart;
    });
    this.axis = el('canvas', 'axis');
    this.line = el('div', 'cursor', el('span'));
    this.band = el('div', 'band', el('span'));
    this.band.hidden = true;
    this.plots = el('div', 'plots', [...this.charts.map((c) => c.node), this.axis, this.line, this.band]);

    this.whole = button('quiet', 'Whole lap', 'Show the whole lap (Esc, or double-click a graph)');
    this.whole.addEventListener('click', () => this.show(0, 1));
    this.all = el('canvas');
    this.window = el('div', 'window', [el('i'), el('i')]);
    this.nav = el('div', 'nav', [el('div', 'gutter', this.whole), el('div', 'plot', [this.all, this.window])]);
    this.box.append(this.lane, this.plots, this.nav);
    this.listen();
    this.listenNav();
  }

  // ---- hands on --------------------------------------------------------------------

  listen() {
    const { plots, band } = this;
    let from = null; // where a drag began
    const over = (e) => !!this.laps && e.clientX >= this.axis.getBoundingClientRect().left;
    const place = (e) => {
      const { left, width } = this.axis.getBoundingClientRect();
      const x = within((e.clientX - left - LEFT) / (width - LEFT - RIGHT), 0, 1);
      return { x: LEFT + x * (width - LEFT - RIGHT), at: this.view[0] + x * (this.view[1] - this.view[0]) };
    };
    const drop = () => {
      from = null;
      band.hidden = true;
    };
    plots.addEventListener('pointerdown', (e) => {
      if (e.button || !over(e)) return;
      from = place(e);
      plots.setPointerCapture(e.pointerId);
    });
    plots.addEventListener('pointermove', (e) => {
      if (!over(e) && !from) return;
      const to = place(e);
      this.point(to.at);
      if (!from) return;
      band.hidden = Math.abs(to.x - from.x) < 5;
      Object.assign(band.style, { left: `${this.axis.offsetLeft + Math.min(from.x, to.x)}px`, width: `${Math.abs(to.x - from.x)}px` });
      text(band.firstChild, metres(Math.abs(to.at - from.at) * this.length));
    });
    plots.addEventListener('pointerup', (e) => {
      if (!from) return;
      const to = place(e);
      if (Math.abs(to.x - from.x) >= 5) this.show(Math.min(from.at, to.at), Math.max(from.at, to.at));
      drop();
    });
    plots.addEventListener('pointercancel', drop);
    plots.addEventListener('dblclick', (e) => { if (over(e)) this.show(0, 1); });
    plots.addEventListener('wheel', (e) => {
      if (!over(e) || e.ctrlKey) return;
      e.preventDefault();
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) this.slide(((e.deltaX || e.deltaY) / 800) * (this.view[1] - this.view[0]));
      else this.zoom(1.0026 ** e.deltaY, place(e).at);
    }, { passive: false });
    this.box.addEventListener('keydown', (e) => {
      if (!this.laps || e.ctrlKey || e.altKey) return;
      const [from_, to] = this.view;
      const step = (metres_) => this.point(within((this.at ?? from_) + metres_ / this.length, from_, to));
      const far = e.shiftKey ? 50 : 5;
      const does = {
        ArrowLeft: () => step(-far), ArrowRight: () => step(far),
        ArrowUp: () => this.zoom(1 / 1.3), ArrowDown: () => this.zoom(1.3),
        PageUp: () => this.next(-1), PageDown: () => this.next(1),
        Escape: () => this.show(0, 1),
      }[e.key];
      if (!does) return;
      does();
      e.preventDefault();
    });
  }

  /** The whole lap in small, below: the part shown can be moved, or pulled by its ends. */
  listenNav() {
    const plot = this.all.parentNode;
    let held = null;
    const place = (e) => {
      const { left, width } = plot.getBoundingClientRect();
      return within((e.clientX - left - LEFT) / (width - LEFT - RIGHT), 0, 1);
    };
    const kindAt = (e) => {
      const { left, right } = this.window.getBoundingClientRect();
      const [near, far] = [Math.abs(e.clientX - left), Math.abs(e.clientX - right)];
      if (Math.min(near, far) < 8) return near < far ? 'from' : 'to';
      return e.clientX > left && e.clientX < right && !this.isWhole ? 'move' : 'new';
    };
    plot.addEventListener('pointerdown', (e) => {
      if (e.button || !this.laps) return;
      const at = place(e);
      let kind = kindAt(e);
      if (kind === 'new' && !this.isWhole) { // beside it: it comes here
        const half = (this.view[1] - this.view[0]) / 2;
        this.slide(at - half - this.view[0]);
        kind = 'move';
      }
      held = { kind, at, view: this.view };
      plot.setPointerCapture(e.pointerId);
    });
    plot.addEventListener('pointermove', (e) => {
      if (!this.laps) return;
      if (!held) {
        plot.style.cursor = { from: 'ew-resize', to: 'ew-resize', move: 'grab', new: 'crosshair' }[kindAt(e)];
        return;
      }
      const at = place(e);
      const [from, to] = held.view;
      if (held.kind === 'move') this.slide(from + at - held.at - this.view[0]);
      else if (held.kind === 'from') this.show(Math.min(at, to - this.closest), to);
      else if (held.kind === 'to') this.show(from, Math.max(at, from + this.closest));
      else if (Math.abs(at - held.at) * plot.clientWidth > 5) this.show(Math.min(at, held.at), Math.max(at, held.at));
    });
    const drop = () => { held = null; };
    plot.addEventListener('pointerup', drop);
    plot.addEventListener('pointercancel', drop);
    plot.addEventListener('dblclick', () => this.show(0, 1));
    plot.addEventListener('wheel', (e) => {
      if (!this.laps || e.ctrlKey) return;
      e.preventDefault();
      this.zoom(1.0026 ** (e.deltaY || e.deltaX), place(e));
    }, { passive: false });
  }

  // ---- what is shown ------------------------------------------------------------------

  get isWhole() {
    return this.view[0] === 0 && this.view[1] === 1;
  }

  get length() {
    return this.laps.a.track.length;
  }

  get closest() {
    return Math.min(1, CLOSEST / this.length);
  }

  /** `laps`: { a, b, gap, sectors, corners }, b and gap null while there is only one lap. */
  set(laps) {
    this.laps = laps;
    const most = Math.max(0.05, ...laps.corners.map((c) => Math.abs(c.gap ?? 0)));
    this.cells.replaceChildren(...laps.corners.map((c) => {
      const cell = button(`cell ${c.gap === null ? '' : faster(c.gap, 0.005)}`, [el('b', '', String(c.n)), el('span', '', c.gap === null ? '' : signed(c.gap, 2))], this.tell(c));
      cell.style.setProperty('--k', `${Math.round(25 + (Math.abs(c.gap ?? 0) / most) * 75)}%`);
      cell.addEventListener('click', () => {
        const again = this.view[0] === c.from && this.view[1] === c.to;
        this.show(...(again ? [0, 1] : [c.from, c.to]));
        this.point(c.at);
      });
      return cell;
    }));
    this.lane.hidden = !laps.corners.length;
    this.resize();
  }

  tell(c) {
    const { a, b } = this.laps;
    const slowest = [a, b].filter(Boolean).map((lap) => lowest(lap.data.speed, ...c.bend).value.toFixed(0));
    const who = c.gap === null ? '' : Math.abs(c.gap) < 0.005 ? ', no difference' : `, ${c.gap > 0 ? 'A' : 'B'} is ${Math.abs(c.gap).toFixed(3)} s faster`;
    return `Corner ${c.n} at ${metres(c.at * this.length)}${who}. Slowest: ${slowest.join(' and ')} km/h. Click to zoom in. Corners are found by the shape of the track: on some the numbers may differ from the official ones.`;
  }

  /** Shows a part of the lap, 0 to 1. */
  show(from, to) {
    if (!this.laps) return;
    const span = Math.max(this.closest, Math.min(1, to - from));
    const start = within((from + to - span) / 2, 0, 1 - span);
    // Exactly as asked where nothing had to change: a sector is known by its ends.
    this.view = Math.abs(start - from) < 1e-9 && span === to - from ? [from, to] : [start, span === 1 ? 1 : start + span];
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { // a wheel may turn several times before the next picture
      this.frame = 0;
      this.onView(this.view);
      this.draw();
    });
  }

  /** `k` times as much of the lap, with `at` staying where it is on the screen. */
  zoom(k, at = this.at ?? (this.view[0] + this.view[1]) / 2) {
    const [from, to] = this.view;
    const span = within((to - from) * k, this.closest, 1);
    const here = within(at, from, to);
    const start = within(here - ((here - from) * span) / (to - from), 0, 1 - span);
    this.show(start, start + span);
  }

  slide(by) {
    const span = this.view[1] - this.view[0];
    if (span >= 1) return;
    const start = within(this.view[0] + by, 0, 1 - span);
    this.show(start, start + span);
  }

  /** To the next corner, or the one before. */
  next(step) {
    const { corners } = this.laps;
    if (!corners.length) return;
    const middle = (this.view[0] + this.view[1]) / 2;
    const now = corners.findIndex((c) => middle < c.to);
    const c = corners[this.isWhole ? (step > 0 ? 0 : corners.length - 1) : (now + step + corners.length) % corners.length];
    this.show(c.from, c.to);
    this.point(c.at);
  }

  /**
   * The window or the graphs that are open have changed: the open ones share the room there is. So does what `guest()`
   * gives, when there is one: { weight, min, c }, `c` being what gets the height.
   */
  resize() {
    if (!this.laps || !this.box.clientWidth) return;
    const idle = (c) => c.key === GAP && !this.laps.gap; // one lap alone is behind nobody
    for (const c of this.charts) {
      const open = !this.closed.has(c.key);
      c.node.hidden = idle(c);
      c.node.classList.toggle('closed', !open);
      c.fold.setAttribute('aria-expanded', open);
    }
    const open = [...this.charts.filter((c) => !this.closed.has(c.key) && !idle(c)), ...[this.guest && this.guest()].filter(Boolean)];
    const main = document.querySelector('main');
    const { paddingTop, paddingBottom } = getComputedStyle(main);
    const page = this.box.closest('section');
    const other = page.offsetHeight - open.reduce((sum, c) => sum + c.c.offsetHeight, 0);
    const above = page.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop - parseFloat(paddingTop);
    const room = main.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom) - above - other;
    for (const [c, high] of share(open, room)) c.c.style.height = `${high}px`;
    this.draw();
  }

  // ---- pictures -------------------------------------------------------------------------

  /** Sizes a canvas for the screen and gives what to draw with, cleared. */
  static fresh(c) {
    const { width, height } = c.getBoundingClientRect();
    const k = window.devicePixelRatio || 1;
    c.width = Math.round(width * k);
    c.height = Math.round(height * k);
    const ctx = c.getContext('2d');
    ctx.scale(k, k);
    ctx.font = FONT;
    ctx.lineJoin = 'round';
    return { ctx, width, height };
  }

  draw() {
    if (!this.laps || !this.axis.clientWidth) return;
    this.drawLane();
    for (const chart of this.charts) if (!this.closed.has(chart.key) && !chart.node.hidden) this.drawChart(chart);
    this.drawAxis();
    this.drawNav();
    this.point(this.at);
  }

  drawLane() {
    const [from, to] = this.view;
    const wide = this.cells.clientWidth;
    this.laps.corners.forEach((c, i) => {
      const cell = this.cells.children[i];
      const [x0, x1] = [c.from, c.to].map((at) => within((at - from) / (to - from), 0, 1) * wide);
      cell.hidden = x1 - x0 < 1;
      Object.assign(cell.style, { left: `${x0}px`, width: `${x1 - x0 - 1}px` });
      cell.classList.toggle('narrow', x1 - x0 < 42);
      cell.classList.toggle('bare', x1 - x0 < 17);
      cell.setAttribute('aria-pressed', from === c.from && to === c.to);
    });
  }

  seriesOf({ key }) {
    const { a, b, gap } = this.laps;
    if (key === GAP) return gap ? [{ side: 'gap', values: gap, color: INK.gap }] : [];
    // Of another driver's lap the sim tells less: no pedals.
    return [['a', a], ['b', b]].filter(([, lap]) => lap && lap.data[key]).map(([side, lap]) => ({ side, values: lap.data[key], color: COLORS[side] }));
  }

  drawChart(chart) {
    const { ctx, width, height } = Graphs.fresh(chart.c);
    const [from, to] = this.view;
    const series = this.seriesOf(chart).map((s) => {
      const n = s.values.length - 1;
      return { ...s, n, first: Math.max(0, Math.floor(from * n)), last: Math.min(n, Math.ceil(to * n)) };
    });
    let [lo, hi] = chart.range || [Infinity, -Infinity];
    if (!chart.range) {
      for (const { values, first, last } of series) {
        for (let i = first; i <= last; i++) {
          if (values[i] < lo) lo = values[i];
          if (values[i] > hi) hi = values[i];
        }
      }
      if (!series.length) [lo, hi] = [0, 0];
      if (chart.zero && this.isWhole) [lo, hi] = [Math.min(lo, 0), Math.max(hi, 0)];
      const short = Math.max(0, chart.least - (hi - lo)) / 2;
      [lo, hi] = [lo - short, hi + short];
    }
    const inView = chart.key === 'speed' ? this.laps.corners.filter((c) => c.at > from && c.at < to) : [];
    const labels = inView.length <= LABELLED ? inView : [];
    const low = PAD + (labels.length ? 14 : 0); // room for the numbers under the lines
    const X = (at) => LEFT + ((at - from) / (to - from)) * (width - LEFT - RIGHT);
    const Y = (v) => PAD + ((hi - v) / (hi - lo)) * (height - PAD - low);
    chart.Y = Y;

    const { marks, step } = chart.marks ? { marks: chart.marks, step: 1 } : marksFor(lo, hi, height / 26);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const v of chart.step ? marks.filter(Number.isInteger) : marks) {
      ctx.fillStyle = chart.zero && v === 0 ? INK.zero : INK.grid;
      ctx.fillRect(LEFT, Math.round(Y(v)), width - LEFT - RIGHT, 1);
      ctx.fillStyle = INK.text;
      ctx.fillText(plain(v, within(-Math.floor(Math.log10(step) + 1e-6), 0, 3)), LEFT - 7, Y(v) + 0.5);
    }
    ctx.fillStyle = INK.sector;
    for (const [start] of this.laps.sectors) if (start > from && start < to) ctx.fillRect(Math.round(X(start)), 0, 1, height);

    ctx.save();
    ctx.beginPath();
    ctx.rect(LEFT, 0, width - LEFT - RIGHT, height);
    ctx.clip();
    ctx.lineWidth = 1.6;
    for (const { side, values, color, n, first, last } of series) {
      const line = new Path2D();
      trace(values, first, last, (width - LEFT) * 2, (i, v) => {
        if (chart.step && i > first) line.lineTo(X(i / n), Y(values[i - 1]));
        line.lineTo(X(i / n), Y(v));
      });
      if (side === 'gap') this.fillGap(ctx, line, { from: X(first / n), to: X(last / n), zero: Y(0), width, height });
      ctx.strokeStyle = color;
      ctx.stroke(line);
    }
    for (const c of labels) this.labelSlowest(ctx, c, series, X, Y);
    ctx.restore();
  }

  /** The slowest speed of each lap in a corner, under its line, the two side by side. */
  labelSlowest(ctx, corner, series, X, Y) {
    const lows = series.map((s) => ({ ...s, ...lowest(s.values, ...corner.bend) })).sort((x, y) => x.at - y.at);
    const y = Math.max(...lows.map((s) => Y(s.value))) + 6;
    const middle = lows.reduce((sum, s) => sum + X(s.at), 0) / lows.length;
    ctx.font = BOLD;
    ctx.textBaseline = 'top';
    lows.forEach((s, i) => {
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(X(s.at), Y(s.value), 3, 0, 7);
      ctx.fill();
      ctx.textAlign = lows.length < 2 ? 'center' : i ? 'left' : 'right';
      ctx.fillText(s.value.toFixed(0), middle + (lows.length < 2 ? 0 : i ? 4 : -4), y);
    });
  }

  /** Between the line and zero: the colour of the lap that is ahead there. */
  fillGap(ctx, line, { from, to, zero, width, height }) {
    const area = new Path2D(line);
    area.lineTo(to, zero);
    area.lineTo(from, zero);
    for (const [side, top, high] of [['a', 0, zero], ['b', zero, height - zero]]) {
      if (high <= 0) continue;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, top, width, high);
      ctx.clip();
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = COLORS[side];
      ctx.fill(area);
      ctx.restore();
    }
  }

  drawAxis() {
    const { ctx, width } = Graphs.fresh(this.axis);
    const [from, to] = this.view.map((v) => v * this.length);
    ctx.fillStyle = INK.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const m of marksFor(from, to, (width - LEFT - RIGHT) / 90).marks) {
      const x = LEFT + ((m - from) / (to - from)) * (width - LEFT - RIGHT);
      if (x < width - 24) ctx.fillText(metres(m), x, 5);
    }
  }

  drawNav() {
    const { ctx, width, height } = Graphs.fresh(this.all);
    const wide = width - LEFT - RIGHT;
    const { speed } = this.laps.a.data;
    const n = speed.length - 1;
    const top = speed.reduce((x, v) => Math.max(x, v), 1);
    ctx.beginPath();
    ctx.moveTo(LEFT, height);
    trace(speed, 0, n, wide, (i, v) => ctx.lineTo(LEFT + (i / n) * wide, height - (v / top) * (height - 3)));
    ctx.lineTo(LEFT + wide, height);
    ctx.fillStyle = INK.all;
    ctx.fill();
    ctx.fillStyle = '#111113';
    for (const [start] of this.laps.sectors) if (start) ctx.fillRect(Math.round(LEFT + start * wide), 0, 1, height);
    Object.assign(this.window.style, { left: `${LEFT + this.view[0] * wide}px`, width: `${(this.view[1] - this.view[0]) * wide}px` });
    this.window.classList.toggle('whole', this.isWhole);
    this.whole.disabled = this.isWhole;
  }

  // ---- cursor -----------------------------------------------------------------------------

  point(at) {
    this.at = at;
    const [from, to] = this.view;
    const inside = at !== null && !!this.laps && at >= from - 1e-9 && at <= to + 1e-9;
    this.line.hidden = !inside;
    const x = inside ? LEFT + ((at - from) / (to - from)) * (this.axis.clientWidth - LEFT - RIGHT) : 0;
    for (const chart of this.charts) {
      const now = inside ? Object.fromEntries(this.seriesOf(chart).map((s) => [s.side, read(s.values, at, chart.step)])) : {};
      for (const [side, out] of Object.entries(chart.values)) if (side !== 'diff') text(out, now[side] === undefined ? '' : this.reading(chart, now[side]));
      if (chart.key === GAP) chart.values.gap.className = now.gap === undefined ? '' : faster(now.gap);
      if (chart.values.diff) text(chart.values.diff, now.b === undefined ? '' : signed(Math.round(now.b) - Math.round(now.a), 0));
      for (const [side, dot] of Object.entries(chart.dots)) {
        dot.hidden = now[side] === undefined || !chart.Y;
        if (!dot.hidden) dot.style.transform = `translate(${x}px, ${chart.Y(now[side])}px)`;
      }
    }
    if (inside) {
      this.line.style.transform = `translateX(${this.axis.offsetLeft + x}px)`;
      this.line.classList.toggle('late', x > this.axis.clientWidth - 70);
      text(this.line.firstChild, metres(at * this.length));
    }
    this.onPoint(inside ? at : null);
  }

  reading({ key, digits = 0 }, v) {
    if (key === GAP) return signed(v, digits);
    if (key === 'gear') return v === 0 ? 'N' : v < 0 ? 'R' : String(v);
    return plain(Math.abs(v) < 0.5 ? 0 : v, digits);
  }
}

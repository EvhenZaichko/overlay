// The map of the Telemetry page: which lap was faster where, with the corners by number.
import { svg } from '../overlay/dom.js';
import { within, read, faster } from './compare.js';

const PIECE = 50; // metres of one colour
const NUMBERED = 32; // corners up to which their numbers fit

export class TrackMap {
  /** `onPoint(at)`: the mouse is at that place of the lap; `onPick(at)`: it was clicked. */
  constructor(node, { onPoint, onPick }) {
    Object.assign(this, { node, way: null, pieces: [], numbers: [], dot: null });
    const place = (e) => {
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(node.getScreenCTM().inverse());
      let best = Infinity;
      let at = 0;
      this.way.forEach(([x, y], i) => {
        const d = (x - p.x) ** 2 + (y - p.y) ** 2;
        if (d < best) [best, at] = [d, i / (this.way.length - 1)];
      });
      return at;
    };
    node.addEventListener('pointermove', (e) => { if (this.way) onPoint(place(e)); });
    node.addEventListener('click', (e) => { if (this.way) onPick(place(e)); });
  }

  /** `shape`: the data of a lap that knows its way over the ground. */
  set({ shape, gap, corners }) {
    const { x, y } = shape;
    const last = x.length - 1;
    const { clientWidth, clientHeight } = this.node;
    const lay = (way) => {
      const range = (k) => way.reduce(([lo, hi], p) => [Math.min(lo, p[k]), Math.max(hi, p[k])], [Infinity, -Infinity]);
      const [[left, right], [top, bottom]] = [range(0), range(1)];
      const px = Math.max((right - left) / Math.max(60, clientWidth - 44), (bottom - top) / Math.max(60, clientHeight - 40)); // metres to a pixel
      return { way, left, right, top, bottom, px };
    };
    // North is up, or to the right when the track is drawn bigger that way.
    const [upright, turned] = [lay(Array.from(x, (v, i) => [v, -y[i]])), lay(Array.from(x, (v, i) => [y[i], v]))];
    const { way, left, right, top, bottom, px } = turned.px < upright.px * 0.85 ? turned : upright;
    this.way = way;
    this.node.setAttribute('viewBox', [left - 22 * px, top - 20 * px, right - left + 44 * px, bottom - top + 40 * px].join(' '));

    const count = within(Math.round(last / PIECE), 40, 500);
    this.pieces = Array.from({ length: count }, (_, i) => {
      const [from, to] = [i / count, (i + 1) / count];
      const points = this.way.slice(Math.floor(from * last), Math.ceil(to * last) + 1);
      const won = gap ? faster(read(gap, to) - read(gap, from), 0.005) : '';
      return { from, to, node: svg('polyline', { points: points.map((p) => p.map((v) => v.toFixed(1)).join()).join(' '), class: won }) };
    });

    /** `off` px beside the way at place `at`, to its left; `reach`: metres to tell the direction by. */
    const beside = (at, off, reach = 8) => {
      const i = Math.round(at * last);
      const [p, q] = [this.way[Math.max(0, i - reach)], this.way[Math.min(last, i + reach)]];
      const k = (off * px) / (Math.hypot(q[0] - p[0], q[1] - p[1]) || 1);
      return [this.way[i][0] + (q[1] - p[1]) * k, this.way[i][1] - (q[0] - p[0]) * k];
    };
    const taken = this.way.filter((_, i) => i % 5 === 0);
    this.numbers = (corners.length > NUMBERED ? [] : corners).map((c) => {
      const i = Math.round(c.at * last);
      const [p, m, q] = [-30, 0, 30].map((d) => this.way[within(i + d, 0, last)]);
      const left_ = (m[0] - p[0]) * (q[1] - m[1]) - (m[1] - p[1]) * (q[0] - m[0]) < 0; // the way it turns; y goes down
      const out = left_ ? -1 : 1; // outside of the corner, if there is room
      const free = ([u, v]) => Math.min(...taken.map(([p_, q_]) => Math.hypot(u - p_, v - q_))) / px;
      const spots = [12, -12, -17, 17].map((off) => beside(c.at, off * out));
      const alone = ([u, v]) => { // px to the parts of the way it does not belong to
        let near = Infinity;
        for (let j = 0; j <= last; j += 5) if (Math.min(Math.abs(j - i), last - Math.abs(j - i)) > 120) near = Math.min(near, Math.hypot(u - this.way[j][0], v - this.way[j][1]) / px);
        return near;
      };
      const [cx, cy] = [18, 14, 0].map((room) => spots.find((spot) => free(spot) > 10 && alone(spot) > room)).find(Boolean) || spots.sort((u, v) => free(v) - free(u))[0];
      for (const d of [-4, 0, 4]) taken.push([cx + d * px, cy]); // the next one keeps clear of it
      const node = svg('text', { x: cx, y: cy, 'font-size': 10 * px });
      node.append(String(c.n));
      return { ...c, node };
    });
    const [[x1, y1], [x2, y2]] = [beside(0, 6), beside(0, -6)];
    this.dot = svg('circle', { r: 5 * px, visibility: 'hidden' });
    this.node.replaceChildren(...this.pieces.map((p) => p.node), svg('line', { x1, y1, x2, y2 }), ...this.numbers.map((c) => c.node), this.dot);
  }

  view([from, to]) {
    for (const p of this.pieces) p.node.classList.toggle('off', p.to <= from + 1e-6 || p.from >= to - 1e-6);
    for (const c of this.numbers) c.node.classList.toggle('off', c.at < from || c.at > to);
  }

  point(at) {
    if (!this.dot) return;
    this.dot.setAttribute('visibility', at === null ? 'hidden' : 'visible');
    if (at === null) return;
    const [cx, cy] = this.way[Math.round(at * (this.way.length - 1))];
    this.dot.setAttribute('cx', cx);
    this.dot.setAttribute('cy', cy);
  }
}

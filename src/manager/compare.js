// What two laps have to tell each other: plain numbers, no page.

export const within = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const plain = (v, digits) => v.toFixed(digits).replace('-', '−');
export const signed = (v, digits = 3) => `${Number(v.toFixed(digits)) < 0 ? '' : '+'}${plain(Number(v.toFixed(digits)) === 0 ? 0 : v, digits)}`;

/** What a channel reads at `at`, 0 to 1 of the lap. */
export function read(values, at, step) {
  const i = at * (values.length - 1);
  const k = Math.min(values.length - 2, Math.floor(i));
  return step ? values[Math.round(i)] : values[k] + (values[k + 1] - values[k]) * (i - k);
}

/** Whose colour a difference of B to A gets: that of the lap which was faster. */
export const faster = (sec, least = 0.0005) => (Math.abs(sec) < least ? '' : sec > 0 ? 'a' : 'b');

/** Seconds B is behind A, for each place of A: a track may have been measured anew between the two. */
export const gapOf = (a, b) => a.map((v, i) => read(b, i / (a.length - 1)) - v);

/** Round numbers to mark a scale with, some `count` of them. */
export function marksFor(lo, hi, count) {
  const raw = (hi - lo) / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw * 0.999);
  const marks = [];
  for (let k = Math.ceil(lo / step - 1e-6); k * step <= hi + step * 1e-6; k++) marks.push(k * step || 0);
  return { step, marks };
}

const DEGREE = Math.PI / 180;
const REACH = 20; // places the direction of the way is taken over: shorter, and the hands of the driver show
const CLEAR = 12 * DEGREE; // a bend of more is a corner, when it is not known how many there are
const ESSES = 6 * DEGREE; // of the lesser half of a left and right taken as one corner
const STRAIGHT = 0.7; // of the bend that is gone between two others: from here on they are not one
const DOGLEG = 50 * DEGREE; // bends of an oval up to which they have no number

/** How far the way of a lap turns from each place to the next, in radians, to the left positive. The laps are averaged. */
function turning(laps) {
  const n = laps[0].x.length - 1; // the last place is the first again
  const all = laps.map(({ x, y }) => {
    const way = Array.from({ length: n }, (_, i) => Math.atan2(y[(i + REACH) % n] - y[i], x[(i + REACH) % n] - x[i]));
    return way.map((v, i) => {
      const d = v - way[(i - REACH + n) % n];
      return (d - 2 * Math.PI * Math.round(d / (2 * Math.PI))) / REACH;
    });
  });
  return all[0].map((_, i) => all.reduce((sum, turn) => sum + turn[i], 0) / all.length);
}

/**
 * The bends of a way that comes round to where it began. Cut up wherever it bends the least or begins to bend the
 * other way, it falls into far too many: the one that matters least is given up until `count` are left, dropped or
 * joined to its neighbour. Places from 0 to n, `from` and `to` maybe beyond.
 */
function bends(turn, count) {
  const n = turn.length;
  const mod = (i) => ((i % n) + n) % n;
  const at = (i) => turn[mod(i)];
  const hard = (i) => Math.abs(at(i));
  const oneWay = (some) => new Set(some.filter((b) => Math.abs(b.angle) > CLEAR).map((b) => Math.sign(b.angle))).size === 1;
  const halfway = (from, to) => { // of the way that it turns; the sharpest place would move with every lap
    let left = 0;
    for (let i = from; i < to; i++) left += at(i) / 2;
    const side = Math.sign(left);
    let i = from;
    for (; i < to && left * side > 0; i++) left -= at(i);
    return i;
  };
  const cuts = [];
  for (let i = 0; i < n; i++) if (Math.sign(at(i - 1)) !== Math.sign(at(i)) || (hard(i) <= hard(i - 1) && hard(i) < hard(i + 1))) cuts.push(i);
  let list = cuts.map((from, k) => {
    const to = k + 1 < cuts.length ? cuts[k + 1] : cuts[0] + n;
    let angle = 0;
    let peak = from;
    for (let i = from; i < to; i++) {
      angle += at(i);
      if (hard(i) > hard(peak)) peak = i;
    }
    return { from, to, angle, peak };
  });
  /** What giving up a bend costs: its angle, or less when it hardly gets straighter on the way `into` a greater one. */
  const price = (b, before, after) => {
    let best = { cost: Math.abs(b.angle), into: null };
    for (const [o, cut] of [[before, b.from], [after, b.to]]) {
      if (Math.sign(o.angle) !== Math.sign(b.angle) || Math.abs(o.angle) < Math.abs(b.angle) || o === b || mod(o === before ? o.to : o.from) !== mod(cut)) continue;
      const depth = 1 - hard(cut) / Math.min(hard(b.peak), hard(o.peak));
      const cost = Math.abs(b.angle) * depth ** 2;
      if (cost <= best.cost) best = { cost, into: depth < STRAIGHT ? o : null };
    }
    if (best.into) return best;
    // Left and right at once, neither much more than the other, are one corner.
    const other = Math.abs(b.angle) > ESSES && [before, after].find((o) => o !== b && mod(o === before ? o.to : o.from) === mod(o === before ? b.from : b.to)
      && Math.sign(o.angle) !== Math.sign(b.angle) && Math.abs(o.angle) < 2.5 * Math.abs(b.angle));
    return { cost: best.cost, into: other || null };
  };
  const prices = new Map(); // worked out once, until a neighbour changes
  while (list.length > 1) {
    let k = 0;
    list.forEach((b, i) => {
      if (!prices.has(b)) prices.set(b, price(b, list.at(i - 1), list[(i + 1) % list.length]));
      if (prices.get(b).cost < prices.get(list[k]).cost) k = i;
    });
    const b = list[k];
    const { cost, into } = prices.get(b);
    // An oval has fewer bends than corners: there only what is no bend at all is given up beyond the count.
    if (count && (list.length > count || !oneWay(list)) ? list.length <= count : cost >= CLEAR) break;
    for (const i of [k - 2, k - 1, k + 1, k + 2]) prices.delete(list[((i % list.length) + list.length) % list.length]);
    if (into) {
      const ahead = mod(b.to) === mod(into.from);
      const [first, second] = ahead ? [b, into] : [into, b];
      const same = Math.sign(b.angle) === Math.sign(into.angle);
      const joined = {
        from: first.from, to: first.to + second.to - second.from, angle: same ? b.angle + into.angle : into.angle,
        peak: (ahead ? hard(b.peak) > hard(into.peak) : hard(b.peak) >= hard(into.peak)) ? b.peak : into.peak, middle: same ? undefined : first.to,
      };
      list = list.map((x) => (x === first ? joined : x)).filter((x) => x !== second);
    } else list = list.filter((x) => x !== b);
  }
  // An oval: the long bend at each end counts as two corners, a dogleg as none.
  if (count && oneWay(list)) {
    const big = list.filter((b) => Math.abs(b.angle) >= DOGLEG);
    if (big.length < list.length && big.length >= 2) list = big;
    while (list.length && list.length < count) {
      const b = list.reduce((x, y) => (Math.abs(y.angle) > Math.abs(x.angle) ? y : x));
      const half = halfway(b.from, b.to);
      const part = (from, to) => ({ from, to, angle: b.angle / 2, peak: Math.round((from + to) / 2) });
      list = list.flatMap((x) => (x === b ? [part(b.from, half), part(half, b.to)] : [x]));
    }
  }
  return list.map(({ from, to, peak, middle }) => {
    // Without the straight before and after it.
    const enough = hard(peak) * 0.3;
    while (from < (middle ?? peak) && hard(from) < enough) from++;
    while (to > (middle ?? peak) && hard(to) < enough) to--;
    const half = middle ?? halfway(from, to);
    const off = half - mod(half);
    return { from: from - off, to: to - off, at: half - off };
  }).sort((x, y) => x.at - y.at);
}

/**
 * The corners of a track, by the way the `laps` went; `count`: how many the sim says there are, 0 when it is not known.
 * Each goes from where the car is fastest before it to where it is fastest before the next, so that together they are
 * the whole lap, and what is won out of a corner counts for that corner. `bend` is the corner alone. The speed is
 * that of the first lap. Places from 0 to 1 of the lap.
 */
export function corners(laps, count = 0) {
  const { speed, x } = laps[0];
  const last = x.length - 1;
  if (last < 4 * REACH) return [];
  const found = bends(turning(laps.filter((lap) => lap.x.length === x.length)), count);
  const starts = found.map((b, k) => {
    if (!k) return 0;
    let best = Math.min(found[k - 1].to, b.at);
    for (let i = best; i <= Math.max(best, b.from); i++) if (speed[i] > speed[best]) best = i;
    return best;
  });
  return found.map((b, k) => ({
    n: k + 1, from: starts[k] / last, to: k + 1 < found.length ? starts[k + 1] / last : 1, at: b.at / last,
    bend: [Math.max(starts[k], b.from) / last, Math.min(starts[k + 1] ?? last, Math.max(b.to, b.at)) / last],
  }));
}

/** Where a channel is at its lowest between two places: { at, value }. */
export function lowest(values, from, to) {
  const last = values.length - 1;
  let k = Math.ceil(from * last);
  for (let i = k; i <= Math.floor(to * last); i++) if (values[i] < values[k]) k = i;
  return { at: k / last, value: values[k] };
}

const WET = ['', 'dry', 'mostly dry', 'very lightly wet', 'lightly wet', 'moderately wet', 'very wet', 'extremely wet'];
const SKIES = ['clear', 'partly cloudy', 'mostly cloudy', 'overcast'];
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const two = (n) => String(n).padStart(2, '0');
// How much of its rubber the track has, in per cent, for each of the words of the sim: it tells the words only.
// The sim itself gives no table of them; this one is what its drivers have found the words to stand for.
const USAGE = { clean: [0, 4], slight: [5, 15], low: [16, 28], 'moderately low': [29, 42], moderate: [43, 57], 'moderately high': [58, 71], high: [72, 84], extensive: [85, 95], maximum: [96, 100] };

/** 'moderate usage' -> 'track usage 43–57% (moderate)'; 'carry over from …': what the session before began with. */
export function usageOf(rubber) {
  const [, carried, said] = /^(carry over(?: from )?)?(.*)$/.exec(String(rubber || '').trim().toLowerCase());
  const name = said.replace(/ usage$/, '');
  const range = USAGE[name];
  const told = range ? `${range[0]}–${range[1]}% (${name})` : said;
  if (carried) return told ? `track usage carried over from ${told}` : 'track usage carried over';
  return told ? `track usage ${told}` : '';
}

/**
 * What the track and the weather were like on a lap, as a list of short words: only what the lap tells. Older laps
 * and tables tell little or nothing.
 */
export function conditionsOf(lap) {
  const w = lap.weather || {};
  const out = [];
  if (Number.isFinite(lap.temp)) out.push(`track ${Math.round(lap.temp)} °C`);
  if (Number.isFinite(w.air)) out.push(`air ${Math.round(w.air)} °C`);
  if (WET[w.wet]) out.push(WET[w.wet]);
  if (w.rain > 0) out.push(`rain ${Math.max(1, Math.round(w.rain * 100))}%`);
  if (w.wetTires) out.push('wet tires allowed');
  if (usageOf(w.rubber)) out.push(usageOf(w.rubber));
  if (Number.isFinite(w.timeOfDay)) out.push(`${two(Math.floor(w.timeOfDay / 3600) % 24)}:${two(Math.floor(w.timeOfDay / 60) % 60)} at the track`);
  if (SKIES[w.skies]) out.push(SKIES[w.skies]);
  if (Number.isFinite(w.wind)) out.push(`wind ${Math.round(w.wind * 3.6)} km/h${Number.isFinite(w.windFrom) && w.wind >= 0.3 ? ` from ${COMPASS[Math.round(w.windFrom / (Math.PI / 4)) % 8]}` : ''}`);
  if (Number.isFinite(w.humidity)) out.push(`humidity ${Math.round(w.humidity * 100)}%`);
  return out;
}

const BRAKING = 10; // per cent of the pedal from which the car is being braked
const FLAT = 95; // per cent of the throttle that is all of it

/**
 * What the driver did in a corner: where the braking began, the slowest speed and where, and where the throttle was
 * all open again. Places from 0 to 1 of the lap; null for what did not happen, or what the lap does not tell.
 */
export function cornerFacts(data, c) {
  const last = data.speed.length - 1;
  const low = lowest(data.speed, c.bend[0], c.bend[1]);
  const [from, apex, to] = [Math.ceil(c.from * last), Math.round(low.at * last), Math.floor(c.to * last)];
  const first = (values, a, b, test) => {
    if (!values) return null;
    for (let i = a; i <= b; i++) if (test(values[i])) return i / last;
    return null;
  };
  return {
    brake: first(data.brake, from, apex, (v) => v >= BRAKING),
    slowest: low.value, at: low.at,
    power: first(data.throttle, apex, to, (v) => v >= FLAT),
  };
}

/**
 * Why lap B won or lost time on lap A in a corner, in the words of a coach: only what differs enough to matter.
 * `length`: metres of the lap. An empty list when the two did the same.
 */
export function cornerStory(a, b, c, length) {
  const [x, y] = [cornerFacts(a, c), cornerFacts(b, c)];
  const out = [];
  const metres = (d) => Math.round(Math.abs(d) * length);
  if (x.brake !== null && y.brake !== null && metres(y.brake - x.brake) >= 3) out.push(`brakes ${metres(y.brake - x.brake)} m ${y.brake < x.brake ? 'earlier' : 'later'}`);
  else if ((x.brake === null) !== (y.brake === null) && a.brake && b.brake) out.push(y.brake === null ? 'does not brake' : 'brakes, A does not');
  const speed = Math.round(y.slowest) - Math.round(x.slowest);
  if (Math.abs(speed) >= 1) out.push(`is ${Math.abs(speed)} km/h ${speed < 0 ? 'slower' : 'faster'} at the slowest point (${Math.round(y.slowest)} against ${Math.round(x.slowest)})`);
  if (x.power !== null && y.power !== null && metres(y.power - x.power) >= 3) out.push(`is back on full throttle ${metres(y.power - x.power)} m ${y.power < x.power ? 'earlier' : 'later'}`);
  return out;
}

/** The corners where lap B loses the most on lap A, the worst first, and where it wins the most: [lost, won]. */
export function losses(corners, most = 3, least = 0.03) {
  const told = corners.filter((c) => c.gap !== null && c.gap !== undefined);
  const lost = told.filter((c) => c.gap >= least).sort((x, y) => y.gap - x.gap).slice(0, most);
  const won = told.filter((c) => c.gap <= -least).sort((x, y) => x.gap - y.gap).slice(0, most);
  return [lost, won];
}

/** Every point while there are few; else the lowest and the highest of each stretch, so that no peak is lost. */
export function trace(values, first, last, most, put) {
  const size = Math.max(1, Math.floor((last - first) / most) * 2);
  for (let i = first; i <= last; i += size) {
    if (size === 1) {
      put(i, values[i]);
      continue;
    }
    let [lo, hi] = [i, i];
    for (let k = i; k < Math.min(last + 1, i + size); k++) {
      if (values[k] < values[lo]) lo = k;
      if (values[k] > values[hi]) hi = k;
    }
    for (const k of lo < hi ? [lo, hi] : lo > hi ? [hi, lo] : [lo]) put(k, values[k]);
  }
}

/** Shares `room` among parts by their weight, none getting less than its `min`. */
export function share(parts, room) {
  const out = new Map();
  let left = parts;
  let space = room;
  while (left.length) {
    const unit = space / left.reduce((sum, p) => sum + p.weight, 0);
    const small = left.filter((p) => p.weight * unit < p.min);
    for (const p of small.length ? small : left) out.set(p, small.length ? p.min : Math.floor(p.weight * unit));
    if (!small.length) break;
    space -= small.reduce((sum, p) => sum + p.min, 0);
    left = left.filter((p) => !small.includes(p));
  }
  return out;
}

/** The lap to begin with: the best against the latest. What is still there of an earlier choice `kept` stays. */
export function propose(laps, kept = {}) {
  const find = (id) => laps.find((lap) => lap.id === id);
  const fair = laps.filter((lap) => lap.counted && !lap.pit && !lap.driver); // your own: those of others wait to be chosen
  let [a, b] = [find(kept.a), find(kept.b)];
  if (!a) {
    const byTime = (list) => [...list].sort((x, y) => x.time - y.time).find((lap) => lap !== b);
    a = byTime(fair) || byTime(laps);
  }
  if (!a) [a, b] = [b, null]; // one lap is left
  if (!b) {
    const latest = (list) => [...list].sort((x, y) => y.at - x.at).find((lap) => lap !== a);
    b = latest(fair) || latest(laps);
  }
  return { a: a ? a.id : null, b: b ? b.id : null };
}

const ROUNDS = 5; // of the fit below, each trusting less what the one before left far off
const OFF = 0.5; // metres along the track from which a place counts for less in it
const AHEAD = 3; // places either way the direction of the way is taken over

/** Solves a small set of equations, the right-hand side being the last of each row. Null when there is no one answer. */
function solve(rows) {
  const n = rows.length;
  for (let i = 0; i < n; i++) {
    let top = i;
    for (let j = i + 1; j < n; j++) if (Math.abs(rows[j][i]) > Math.abs(rows[top][i])) top = j;
    if (Math.abs(rows[top][i]) < 1e-9) return null;
    [rows[i], rows[top]] = [rows[top], rows[i]];
    for (let j = i + 1; j < n; j++) {
      const m = rows[j][i] / rows[i][i];
      for (let k = i; k <= n; k++) rows[j][k] -= m * rows[i][k];
    }
  }
  const out = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) out[i] = (rows[i][n] - out.reduce((sum, v, k) => (k > i ? sum + v * rows[i][k] : sum), 0)) / rows[i][i];
  return out;
}

/**
 * The way of lap B laid upon that of lap A: { x, y, beside, fit }, for each place of A. `beside`: metres B went to the left
 * of A, to the right negative. Each lap knows its way from its own speed only and begins it at nought, having come round to
 * where it began, so the two do not lie on each other as they are. But at the same place of the lap two cars are beside
 * each other, neither ahead: B is moved, as a whole and evenly more along the lap, until that holds as well as it can.
 * `fit`: the metres it still does not, at 19 places of 20, which is about how true the lines are. Null when one of the
 * laps does not know its way.
 */
export function lineOf(a, b) {
  if (!a || !b || !a.x || !b.x || a.x.length < 4 * AHEAD || b.x.length < 4 * AHEAD) return null;
  const last = a.x.length - 1;
  const [bx, by] = [Float64Array.from(a.x, (_, i) => read(b.x, i / last)), Float64Array.from(a.y, (_, i) => read(b.y, i / last))];
  // Which way the track goes at each place: that of both laps together.
  const [ux, uy] = [new Float64Array(last + 1), new Float64Array(last + 1)];
  for (let i = 0; i <= last; i++) {
    const [p, q] = [Math.max(0, i - AHEAD), Math.min(last, i + AHEAD)];
    const [x, y] = [a.x[q] - a.x[p] + bx[q] - bx[p], a.y[q] - a.y[p] + by[q] - by[p]];
    const size = Math.hypot(x, y) || 1;
    [ux[i], uy[i]] = [x / size, y / size];
  }
  let move = [0, 0, 0, 0]; // east, north, and as much again by the end of the lap
  const ahead = (i) => (bx[i] - a.x[i] - move[0] - (move[2] * i) / last) * ux[i] + (by[i] - a.y[i] - move[1] - (move[3] * i) / last) * uy[i];
  const weight = new Float64Array(last + 1).fill(1);
  for (let round = 0; round < ROUNDS; round++) {
    const rows = Array.from({ length: 4 }, () => new Array(5).fill(0));
    for (let i = 0; i <= last; i++) {
      const s = i / last;
      const row = [ux[i], uy[i], ux[i] * s, uy[i] * s, (bx[i] - a.x[i]) * ux[i] + (by[i] - a.y[i]) * uy[i]];
      for (let j = 0; j < 4; j++) for (let k = 0; k < 5; k++) rows[j][k] += weight[i] * row[j] * row[k];
    }
    const found = solve(rows);
    if (!found) break; // a way that never turns
    move = found;
    for (let i = 0; i <= last; i++) weight[i] = Math.min(1, OFF / Math.abs(ahead(i)));
  }
  const left = Float64Array.from(a.x, (_, i) => Math.abs(ahead(i))).sort();
  const beside = new Float32Array(last + 1);
  for (let i = 0; i <= last; i++) {
    bx[i] -= move[0] + (move[2] * i) / last;
    by[i] -= move[1] + (move[3] * i) / last;
    beside[i] = ux[i] * (by[i] - a.y[i]) - uy[i] * (bx[i] - a.x[i]);
  }
  return { x: bx, y: by, beside, fit: left[Math.floor(last * 0.95)] };
}

const HALF_CAR = 0.9; // metres from the middle of a car to its side: the sim does not tell how wide one is
const WHEEL = 0.8; // and to its wheels
const LOOSE = 1; // metres along the track up to which a lap lies well enough upon another to tell where the ground is
const EVEN = 4; // places either way the edges are evened out over
const OFF_TRACK = 100; // added to what a car is on while the sim counts it as off the track

/** What a lap kept of the ground, at `n` places from line to line; null of a lap that kept none. */
const placed = (values, n) => (values ? Float32Array.from({ length: n }, (_, i) => values[Math.round((i / (n - 1)) * (values.length - 1))]) : null);
/** The mean of what is around each place, `reach` places either way and `by` more; what is not a number is left out, and stays none. */
const even = (values, reach = EVEN, by = 0) => Float64Array.from(values, (_, i) => {
  let [sum, count] = [0, 0];
  for (let k = i - reach; k <= i + reach; k++) {
    const v = values[within(k, 0, values.length - 1)];
    if (!Number.isNaN(v)) [sum, count] = [sum + v, count + 1];
  }
  return Number.isNaN(values[i]) ? NaN : sum / count + by;
});
/** The places `left` and `right` metres to the left of a way, { x, y }, place by place: { left: { x, y }, right }. */
function alongside(way, left, right) {
  const n = way.x.length;
  const sides = { left: { x: new Float64Array(n), y: new Float64Array(n) }, right: { x: new Float64Array(n), y: new Float64Array(n) } };
  for (let i = 0; i < n; i++) {
    const [p, q] = [within(i - AHEAD, 0, n - 1), within(i + AHEAD, 0, n - 1)];
    const [ux, uy] = [way.x[q] - way.x[p], way.y[q] - way.y[p]];
    const size = Math.hypot(ux, uy) || 1;
    for (const [side, off] of [[sides.left, left[i]], [sides.right, right[i]]]) [side.x[i], side.y[i]] = [way.x[i] - (uy / size) * off, way.y[i] + (ux / size) * off];
  }
  return sides;
}

/**
 * The ground that laps have covered, seen from lap `base`: { left, right, edges, laps, open }. For each place of the
 * base, `left` is how many metres to its left the leftmost car reached with its side, `right` the same of the
 * rightmost, negative there; `edges`: { left: { x, y }, right }, where those sides were, in the metres of the base.
 * The sim does not tell where the edges of a track are: this is as much of it as has been driven on, which comes
 * nearer to the whole the more laps there are and the more they differ.
 * `base` and `others`: laps that know their way, { x, y }, and maybe what they were on, { under }, as the recorder
 * keeps it. Others that do not lie upon the base well enough are left out, `laps` telling how many it is made of.
 * `own`: whether the base counts. A lap that left the track must not count, unless it knows where it did: there
 * alone it is left out then. Null when no lap tells.
 * `open`: a lap is stored as if it ended where it began, but a car crosses the line now here, now there, and seen
 * from such a lap the ground would end beside where it begins. This is how many metres to the left of its beginning
 * the base has to end for the ground to go on across the line.
 */
export function groundOf(base, others, own = true) {
  if (!base || !base.x) return null;
  const n = base.x.length;
  const counted = own ? [{ beside: new Float32Array(n), x: base.x, y: base.y, under: base.under || null }] : [];
  for (const lap of others) {
    const line = lap === base ? null : lineOf(base, lap);
    if (line && line.fit <= LOOSE) counted.push({ ...line, under: placed(lap.under, n) });
  }
  if (!counted.length) return null;
  // The outermost car at each place: how far beside the base it is, and where.
  const outermost = (far) => ({ by: new Float32Array(n).fill(far), x: Float64Array.from(base.x), y: Float64Array.from(base.y) });
  const [lo, hi] = [outermost(Infinity), outermost(-Infinity)];
  for (const lap of counted) {
    for (let i = 0; i < n; i++) {
      if (lap.under && lap.under[i] >= OFF_TRACK) continue; // not on the track there
      const v = lap.beside[i];
      if (v < lo.by[i]) [lo.by[i], lo.x[i], lo.y[i]] = [v, lap.x[i], lap.y[i]];
      if (v > hi.by[i]) [hi.by[i], hi.x[i], hi.y[i]] = [v, lap.x[i], lap.y[i]];
    }
  }
  for (let i = 0; i < n; i++) if (!(lo.by[i] <= hi.by[i])) lo.by[i] = hi.by[i] = 0; // nobody was on the track here: the base stands in
  const open = (hi.by[0] + lo.by[0] - hi.by[n - 1] - lo.by[n - 1]) / 2;
  // Where one lap takes over from another as the outermost, the edge has a corner that no track has. Each side is
  // half a car beside the way of the car itself, not beside the base, which may have spun there and point anywhere.
  const half = (out) => new Float32Array(n).fill(out * HALF_CAR);
  const [leftmost, rightmost] = [hi, lo].map((car) => ({ x: even(car.x), y: even(car.y) }));
  return {
    left: Float32Array.from(even(hi.by, EVEN, HALF_CAR)), right: Float32Array.from(even(lo.by, EVEN, -HALF_CAR)),
    edges: { left: alongside(leftmost, half(1), half(1)).left, right: alongside(rightmost, half(-1), half(-1)).right }, laps: counted.length, open,
  };
}

const NEAR = 0.6; // metres along the track up to which a lap lies well enough upon a road to add to it
const PAINTED = 4; // places in a row the middle of a car is on paint for that to be the side of the track, not a line across it
const APART = 0.5; // metres beside the middle of what was driven from which the place tells which side of the track it is, not the wheel
const MOVED = 0.3; // metres a side has to come nearer for a lap to have told something new
const QUIET = 6; // laps one after the other that tell nothing new, and the sides of the track count as found
const fewNew = (n) => Math.max(10, n * 0.003); // places a lap may tell anew and still count as telling nothing
const ACROSS = 8; // places apart at most for a left and a right side to tell how wide the track is
const WIDTHS = 3; // such pairs it takes at least
const SMOOTH = 12; // places either way the middle of the track is evened out over

/** Whether what the middle of a car is on, as a lap keeps it, is beside the road: paint or a rumble strip, in the sim's numbers. */
const isPaint = (under) => under < OFF_TRACK && under >= 9 && under <= 14;

/**
 * What is known of the sides of a track, with what one more lap tells of them: a road, { x, y, lo, hi, left, right,
 * laps, quiet, formed, gain }. The sim does not tell where a track ends, but a lap keeps what the car was on:
 * `under` and `kerb`, as the recorder has them. The track ends about where a wheel was on a rumble strip, where the
 * middle of the car was on the paint beside the road, and where the car left the road or came back to it.
 * `x`, `y`: the way it is all told from, that of the first lap, which must not have left the track. Then for each
 * place of it, in metres to its left: `lo` and `hi`, between which the middle of cars has been on the track; `left`
 * and `right`, where the track ends on either side, no number where no car has found it. Of all cars that found a
 * side the one nearest to the road tells.
 * `gain`: at how many places this lap told a side anew, or more than 0.3 m nearer. `quiet`: how many laps in a row
 * told next to nothing; after six of them the road is `formed`, and laps need not keep what the car is on any more.
 * `road`: what was known before, null for nothing. Null back when the lap tells nothing: it kept none of this, or
 * does not lie upon the road well enough.
 */
export function roadWith(road, lap) {
  if (!lap || !lap.x || (!lap.under && !lap.kerb)) return null;
  const n = road ? road.x.length : lap.x.length;
  const line = road ? lineOf(road, lap) : { beside: new Float32Array(n), fit: 0 };
  if (!line || !(line.fit <= NEAR)) return null;
  const [under, kerb] = [placed(lap.under, n), placed(lap.kerb, n)];
  const off = (i) => !!under && under[i] >= OFF_TRACK;
  if (!road && under && under.some((v) => v >= OFF_TRACK)) return null;
  const all = (v) => new Float32Array(n).fill(v);
  const next = road
    ? { ...road, lo: Float32Array.from(road.lo), hi: Float32Array.from(road.hi), left: Float32Array.from(road.left), right: Float32Array.from(road.right) }
    : { x: Float32Array.from(lap.x), y: Float32Array.from(lap.y), lo: all(0), hi: all(0), left: all(NaN), right: all(NaN), laps: 0, quiet: 0, formed: false };
  for (let i = 0; i < n; i++) {
    if (off(i)) continue;
    next.lo[i] = Math.min(next.lo[i], line.beside[i]);
    next.hi[i] = Math.max(next.hi[i], line.beside[i]);
  }
  const painted = new Uint8Array(n);
  for (let i = 0, from = -1; under && i <= n; i++) {
    const on = i < n && isPaint(under[i]);
    if (on && from < 0) from = i;
    if (!on && from >= 0) {
      if (i - from >= PAINTED) painted.fill(1, from, i);
      from = -1;
    }
  }

  let gain = 0;
  /**
   * The track ends `by` metres to the left of the way at place `i`. Which side of it that is, the place tells: a
   * car in the gravel on the left has its right wheels on the left kerb. Only next to the middle of what was driven
   * it is the wheel, `hint` being 1 for a left one.
   */
  const tell = (i, by, hint) => {
    const from = by - (next.lo[i] + next.hi[i]) / 2;
    const side = Math.abs(from) >= APART ? Math.sign(from) : hint;
    if (!side) return;
    const edge = side > 0 ? next.left : next.right;
    const known = !Number.isNaN(edge[i]);
    if (known && side * (by - edge[i]) >= 0) return; // another car was nearer to the road
    if (!known || Math.abs(by - edge[i]) > MOVED) gain++;
    edge[i] = by;
  };
  for (let i = 0; i < n; i++) {
    const wheels = kerb ? kerb[i] : 0;
    const by = line.beside[i];
    if (off(i)) {
      if (i > 0 && !off(i - 1)) tell(i - 1, line.beside[i - 1], 0); // the last place on the road
      if (i < n - 1 && !off(i + 1)) tell(i + 1, line.beside[i + 1], 0); // and the first one back on it
      if (wheels & 1) tell(i, by + WHEEL, 0);
      if (wheels & 2) tell(i, by - WHEEL, 0);
      continue;
    }
    if (wheels & 1) tell(i, by + WHEEL, 1);
    if (wheels & 2) tell(i, by - WHEEL, -1);
    if (painted[i]) tell(i, by, wheels === 1 ? 1 : wheels === 2 ? -1 : 0);
  }
  const quiet = !road ? 0 : gain <= fewNew(n) ? road.quiet + 1 : 0;
  // Laps that tell nothing new end the search only once there is a track to show for it: on kerbs that no wheel
  // ever touched nothing is found, however many laps say so.
  return { ...next, laps: next.laps + 1, quiet, formed: quiet >= QUIET && widthOf(next) !== null, gain };
}

/**
 * How wide a road takes its track to be: { width, sure }, null while no side of it is found and there is nothing
 * to hang a track on. `sure`: at three places at least both sides were found within a few metres of each other,
 * and the middle one of those tells. Else it is only as wide as cars were seen to be apart on it, which is the
 * least it can be.
 */
export function widthOf(road) {
  const m = road.x.length;
  const has = (values, i) => i >= 0 && i < m && !Number.isNaN(values[i]);
  const widths = [];
  let sides = 0;
  for (let i = 0; i < m; i++) {
    sides += (has(road.left, i) ? 1 : 0) + (has(road.right, i) ? 1 : 0);
    if (!has(road.left, i)) continue;
    for (let d = 0, found = false; d <= ACROSS && !found; d++) {
      for (const j of d ? [i - d, i + d] : [i]) {
        if (found || !has(road.right, j)) continue;
        found = true;
        if (road.left[i] - road.right[j] > 2 * HALF_CAR) widths.push(road.left[i] - road.right[j]);
      }
    }
  }
  if (!sides) return null;
  const driven = Float32Array.from(road.hi, (v, i) => v - road.lo[i] + 2 * HALF_CAR).sort()[Math.floor(m * 0.98)]; // cars were side by side on it
  const sure = widths.length >= WIDTHS;
  return { width: sure ? Math.max(widths.sort((p, q) => p - q)[widths.length >> 1], driven) : driven, sure };
}

/**
 * A road as it lies under lap `base`: { edges, left, right, width, sure, known } — the sides of the track as
 * places, { left: { x, y }, right }, and as metres to the left of the base; how wide the track is, and whether
 * that was found or is only the least it can be, see widthOf(); and of what part of the lap a side was found.
 * Where a car found a side, it is there, and with the width every side found tells where the other one is. In
 * between the track is drawn on from one such place to the next: a guess, but never narrower than what was driven.
 * Null when the road does not lie upon the lap, or no side of the track is found yet.
 */
export function roadOn(base, road) {
  if (!base || !base.x || !road) return null;
  const m = road.x.length;
  const has = (values, i) => i >= 0 && i < m && !Number.isNaN(values[i]);
  const wide = widthOf(road);
  if (!wide) return null;
  const { width, sure } = wide;

  // The middle of the track, in metres to the left of the road's way: known where a side is, straight on in between.
  const middle = new Float64Array(m).fill(NaN);
  let known = 0;
  for (let i = 0; i < m; i++) {
    const [l, r] = [has(road.left, i) ? road.left[i] - width / 2 : NaN, has(road.right, i) ? road.right[i] + width / 2 : NaN];
    middle[i] = Number.isNaN(l) ? r : Number.isNaN(r) ? l : (l + r) / 2;
    if (!Number.isNaN(middle[i])) known++;
  }
  // In between, the track either goes straight from the one place to the next, whatever the cars did there, or keeps
  // as far from the way of the first lap as it was: whichever has more of what was driven on the track.
  const along = (i) => {
    const [p, q] = [within(i - AHEAD, 0, m - 1), within(i + AHEAD, 0, m - 1)];
    const size = Math.hypot(road.x[q] - road.x[p], road.y[q] - road.y[p]) || 1;
    return [(road.x[q] - road.x[p]) / size, (road.y[q] - road.y[p]) / size];
  };
  const marks = [...middle.keys()].filter((i) => !Number.isNaN(middle[i]));
  marks.forEach((from, k) => {
    const to = marks[(k + 1) % marks.length] + (k + 1 < marks.length ? 0 : m); // round the lap: after the last comes the first
    if (to - from < 2) return;
    const ends = [from, to % m].map((i) => {
      const [ux, uy] = along(i);
      return [road.x[i] - uy * middle[i], road.y[i] + ux * middle[i]];
    });
    const [first, last] = [middle[from], middle[to % m]];
    const [direct, beside] = [[], []];
    let [outDirect, outBeside] = [0, 0]; // metres of what was driven that each leaves off the track, all places together
    const out = (i, at) => Math.max(0, road.hi[i] + HALF_CAR - at - width / 2) + Math.max(0, at - width / 2 - road.lo[i] + HALF_CAR);
    for (let i = from + 1; i < to; i++) {
      const [j, f] = [i % m, (i - from) / (to - from)];
      const [ux, uy] = along(j);
      direct.push((ends[0][1] + (ends[1][1] - ends[0][1]) * f - road.y[j]) * ux - (ends[0][0] + (ends[1][0] - ends[0][0]) * f - road.x[j]) * uy);
      beside.push(first + (last - first) * f);
      [outDirect, outBeside] = [outDirect + out(j, direct.at(-1)), outBeside + out(j, beside.at(-1))];
    }
    const taken = marks.length > 1 && outDirect <= outBeside ? direct : beside;
    for (let i = from + 1; i < to; i++) middle[i % m] = taken[i - from - 1];
  });
  // What was driven is on the track, wherever that puts it.
  for (let i = 0; i < m; i++) {
    const [least, most] = [road.hi[i] + HALF_CAR - width / 2, road.lo[i] - HALF_CAR + width / 2];
    middle[i] = least > most ? (road.hi[i] + road.lo[i]) / 2 : within(middle[i], least, most);
  }
  const smooth = even(middle, SMOOTH);
  const [toLeft, toRight] = [Float32Array.from(smooth, (v, i) => Math.max(v + width / 2, road.hi[i] + HALF_CAR)), Float32Array.from(smooth, (v, i) => Math.min(v - width / 2, road.lo[i] - HALF_CAR))];

  const line = lineOf(base, road);
  if (!line || !(line.fit <= LOOSE)) return null;
  const n = base.x.length;
  const [left, right] = [placed(toLeft, n), placed(toRight, n)];
  const edges = alongside(line, left, right);
  for (let i = 0; i < n; i++) [left[i], right[i]] = [left[i] + line.beside[i], right[i] + line.beside[i]];
  return { edges, left, right, width, sure, known: known / m };
}

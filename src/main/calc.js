'use strict';
// Pure calculations with no iRacing or Electron dependency.

const BR = 1600 / Math.LN2;

function strengthOfField(ratings) {
  if (!ratings.length) return 0;
  const sum = ratings.reduce((s, r) => s + Math.exp(-r / BR), 0);
  return Math.round(BR * Math.log(ratings.length / sum));
}

function winChance(a, b) {
  const ea = Math.exp(-a / BR);
  const eb = Math.exp(-b / BR);
  const x = (1 - ea) * eb;
  const y = (1 - eb) * ea;
  return x + y === 0 ? 0.5 : x / (x + y);
}

/**
 * Community-derived estimate of the iRating change, for one class.
 * `ratings` is in finishing order; every car counts as a starter.
 */
function iRatingDeltas(ratings) {
  const n = ratings.length;
  if (n < 2) return ratings.map(() => 0);
  return ratings.map((r, i) => {
    const expected = ratings.reduce((s, o) => s + winChance(r, o), 0) - 0.5;
    const rank = i + 1;
    const fudge = (n / 2 - rank) / 100;
    return Math.round(((n - rank - expected - fudge) * 200) / n);
  });
}

/** Signed track-fraction difference in [-0.5, 0.5): positive = `a` is ahead. */
function pctDiff(a, b) {
  let d = a - b;
  if (d >= 0.5) d -= 1;
  else if (d < -0.5) d += 1;
  return d;
}

/**
 * Laps the player still has to drive, as a fraction from the current position.
 * The race ends when the overall leader first crosses the line after the time
 * is up (or completes the last lap); everybody else then finishes their lap.
 */
function lapsToFinish({ timeRemain, lapsTotal, leaderDone, leaderLap, playerDone, playerLap, playerIsLeader }) {
  if (timeRemain == null && lapsTotal == null) return null;
  const upToLine = (done, laps) => Math.max(0, Math.ceil(done + laps - 1e-6) - done);

  if (playerIsLeader) {
    leaderDone = playerDone;
    leaderLap = playerLap;
  }
  let leaderLaps = Infinity;
  if (timeRemain != null) leaderLaps = upToLine(leaderDone, Math.max(timeRemain / leaderLap, 1e-4));
  if (lapsTotal != null) leaderLaps = Math.min(leaderLaps, Math.max(0, lapsTotal - leaderDone));
  if (playerIsLeader) return leaderLaps;

  let laps = upToLine(playerDone, Math.max((leaderLaps * leaderLap) / playerLap, 1e-4));
  if (lapsTotal != null) laps = Math.min(laps, Math.max(0, lapsTotal - playerDone));
  return laps;
}

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const word = new DataView(new ArrayBuffer(4));

/**
 * Seconds of push-to-pass left. Rivals in the Super Formula come as the bits of
 * a float in tens of seconds inside an int; everything else is plain seconds.
 */
function pushToPassSeconds(raw) {
  if (!(raw > 0)) return 0;
  if (raw < 0x800000) return raw;
  word.setInt32(0, raw);
  return word.getFloat32(0) * 10;
}

const PARTS = 40; // of a lap, at the end of each of which the fuel used so far is noted
const SHAPES = 5; // clean laps whose course is kept

/**
 * Fuel used per clean lap, measured from line to line. `known`: { usage } from an earlier session on this track
 * with this car, to go by until a lap has been measured here.
 */
class FuelTracker {
  constructor(known = null) {
    this.known = known && known.usage > 0 ? known : null;
    this.laps = [];
    this.lap = null;
    this.start = null;
    this.prev = null;
    this.dirty = true;
    this.inPits = false; // on pit road the last time it was looked at
    this.now = null; // fuel used up to each part of the lap being driven
    this.shapes = []; // the same of the last clean laps
    this.usual = null; // and their mean
  }

  update({ lap, fuel, pct, onTrack, onPitRoad, caution }) {
    if (!onTrack) {
      this.lap = null;
      this.start = null;
      this.prev = null;
      this.now = null;
      this.inPits = false;
      return;
    }
    // Out of the pits it is another car: another load of fuel, maybe other tires. The laps before do not tell what
    // it uses now, so they count no more. Their mean stays as what is known, until a lap is measured again.
    if (this.inPits && !onPitRoad && this.laps.length) {
      this.known = { usage: this.stats(5).avg, laps: this.laps.length };
      this.laps = [];
    }
    this.inPits = !!onPitRoad;
    if (this.lap !== null && lap !== this.lap) {
      const used = this.start - fuel;
      if (lap === this.lap + 1 && this.start !== null && !this.dirty && used > 0.05) {
        this.laps.push({ lap: this.lap, used });
        if (this.laps.length > 50) this.laps.shift();
        if (this.now) this.learn(used);
      }
      // Only a lap that begins at the line can be measured.
      this.start = pct < 0.1 ? fuel : null;
      this.dirty = false;
      this.now = this.start === null ? null : { used: new Float64Array(PARTS + 1), upTo: 0 };
    }
    this.lap = lap;
    if (onPitRoad || caution || (this.prev !== null && fuel > this.prev + 0.05)) this.dirty = true;
    this.prev = fuel;
    if (this.now && pct >= 0) {
      const k = Math.min(PARTS - 1, Math.floor(pct * PARTS));
      for (; this.now.upTo < k; this.now.upTo++) this.now.used[this.now.upTo + 1] = this.start - fuel;
    }
  }

  /** A clean lap has ended, `used` litres in all: how it went joins what is usual. */
  learn(used) {
    const shape = this.now.used;
    for (let k = this.now.upTo + 1; k <= PARTS; k++) shape[k] = used;
    this.shapes.push(shape);
    if (this.shapes.length > SHAPES) this.shapes.shift();
    this.usual = Float64Array.from({ length: PARTS + 1 }, (_, k) => this.shapes.reduce((sum, x) => sum + x[k], 0) / this.shapes.length);
  }

  /**
   * The lap being driven: { used, usual, lap } litres so far, what clean laps had used by this place, and what they
   * used in all. Null for a lap that cannot be measured; usual and lap null while no clean lap is known, or when
   * this one is not clean itself.
   */
  live(pct, fuel) {
    if (this.start === null || !(pct >= 0)) return null;
    const used = Math.max(0, this.start - fuel);
    if (!this.usual || this.dirty) return { used, usual: null, lap: null };
    const at = Math.min(PARTS, pct * PARTS);
    const k = Math.min(PARTS - 1, Math.floor(at));
    return { used, usual: this.usual[k] + (this.usual[k + 1] - this.usual[k]) * (at - k), lap: this.usual[PARTS] };
  }

  /** `remembered`: no lap measured yet, or none since the pits: the usage is that of an earlier session, or of the laps before the stop. */
  stats(count) {
    const recent = this.laps.slice(-count);
    if (!recent.length) return { avg: this.known ? this.known.usage : null, max: null, min: null, laps: 0, remembered: !!this.known };
    const used = recent.map((l) => l.used);
    return {
      avg: used.reduce((x, y) => x + y, 0) / used.length,
      max: Math.max(...used),
      min: Math.min(...used),
      laps: used.length,
      remembered: false,
    };
  }
}

/**
 * What to do about the fuel in a race, at `usage` litres a lap: { margin, stops, add, tight, save }. margin: laps
 * to spare at the finish, negative when short; stops still to make; add: litres at the next one, null for a full
 * tank; tight: it lasts, but eats into the reserve; save: { target, by, stops } when using `by` litres less a lap,
 * down to `target`, saves a stop or the reserve, and that is no more than a driver can do. `tank`: 0 when unknown.
 */
function fuelPlan({ level, usage, toGo, reserve, tank }) {
  const need = (toGo + reserve) * usage;
  const short = need - level;
  const tight = short > 0 && level >= toGo * usage;
  const stops = short <= 0 || tight ? 0 : tank > 0 ? Math.ceil(short / tank - 1e-6) : 1;
  const fewer = Math.max(0, stops - 1);
  const target = toGo + reserve > 0 ? (level + fewer * tank) / (toGo + reserve) : usage;
  const save = (stops > 0 || tight) && target < usage && target >= usage * SAVING ? { target, by: usage - target, stops: fewer } : null;
  return { margin: level / usage - toGo, stops, add: stops === 0 ? 0 : stops === 1 ? (tank > 0 ? Math.min(short, tank) : short) : null, tight, save };
}
const SAVING = 0.88; // of the usual: less fuel than that a lap is not to be had by lifting and coasting

/**
 * When to stop, in laps from now: not before the rest of the race fits in one
 * tank, not after the fuel runs out. Null when no stop is needed.
 */
function pitWindow({ toGo, lapsLeft, tankLaps }) {
  if (toGo <= lapsLeft) return null;
  return { from: Math.min(lapsLeft, Math.max(0, toGo - tankLaps)), to: lapsLeft };
}

/**
 * The same as a driver counts it, who can only stop where the lap brings him by the pits: { first, last, now }, the
 * laps to turn into the pits on. `window`: what pitWindow() gives; `toEntry`: laps from here to the next way into
 * the pits, 0 to 1; `lap`: the number of the lap that way in belongs to; `dry`: laps the fuel lasts when each takes
 * as much as the thirstiest did, for the last lap is no place for a mean. `first`: before it one more stop would
 * not be the last; never after `last`. `now`: there is no lap after this one, or the fuel does not even reach the pits.
 */
function pitLaps({ window, toEntry, dry, lap }) {
  const reach = Math.floor(dry - toEntry + 1e-9); // ways into the pits the car still gets to, after the next one
  if (reach <= 0) return { first: lap, last: lap, now: true };
  return { first: lap + Math.min(reach, Math.max(0, Math.ceil(window.from - toEntry - 1e-9))), last: lap + reach, now: false };
}

/**
 * Remembers when each car passed each of N points per lap, so that a gap is the
 * real time between two cars passing the same place.
 */
class GapHistory {
  constructor(points = 100) {
    this.n = points;
    this.size = points * 2;
    this.cars = new Map();
  }

  clear() {
    this.cars.clear();
  }

  update(idx, progress, time) {
    let c = this.cars.get(idx);
    if (!c) {
      c = { progress, time, cps: new Float64Array(this.size).fill(-1), times: new Float64Array(this.size) };
      this.cars.set(idx, c);
      return;
    }
    const from = Math.floor(c.progress * this.n);
    const to = Math.floor(progress * this.n);
    // A bigger step is a tow, a reset or a telemetry hole: leave it unrecorded.
    if (to > from && to - from <= 5) {
      for (let cp = Math.max(0, from + 1); cp <= to; cp++) {
        const k = (cp / this.n - c.progress) / (progress - c.progress);
        c.cps[cp % this.size] = cp;
        c.times[cp % this.size] = c.time + (time - c.time) * k;
      }
    }
    c.progress = progress;
    c.time = time;
  }

  timeAt(c, progress) {
    const x = progress * this.n;
    const cp = Math.floor(x);
    if (cp < 0 || c.cps[cp % this.size] !== cp) return null;
    const t0 = c.times[cp % this.size];
    const next = cp + 1;
    if (c.cps[next % this.size] === next) return t0 + (c.times[next % this.size] - t0) * (x - cp);
    const span = c.progress * this.n - cp;
    return span > 0 ? t0 + (c.time - t0) * Math.min(1, (x - cp) / span) : t0;
  }

  /** Seconds `behind` trails `ahead`, or null when it was not observed. */
  gap(ahead, behind) {
    const a = this.cars.get(ahead);
    const b = this.cars.get(behind);
    if (!a || !b || a.progress < b.progress) return null;
    const t = this.timeAt(a, b.progress);
    return t === null ? null : Math.max(0, b.time - t);
  }
}

/** When each car crossed the line, timed here: the sim's own lap times come late or not at all. */
class LapLog {
  constructor(keep = 30) {
    this.keep = keep;
    this.clear();
  }

  clear() {
    this.cars = new Map();
    this.grid = new Map(); // car -> place, from first to last, when the race began or we joined it
  }

  /** `progress`: laps driven, so whole numbers are the line. */
  update(idx, progress, time) {
    const c = this.cars.get(idx);
    if (!c) {
      this.cars.set(idx, { progress, time, line: new Map(), last: null, from: { progress, time }, guess: null });
      return;
    }
    const n = Math.floor(progress);
    const step = progress - c.progress;
    if (n > Math.floor(c.progress) && !c.line.has(n)) { // a second crossing is a spin
      const at = c.time + ((time - c.time) * (n - c.progress)) / step;
      if (step < 0.05) {
        c.line.set(n, at);
        c.line.delete(n - this.keep);
        c.last = n;
      } else c.guess = { n, time: at }; // a tow or a hole in the data: only about then
    }
    c.progress = progress;
    c.time = time;
  }

  /**
   * The race begins, or we have joined it: `order` is that of the sim, and whoever has yet to cross the line keeps
   * it. Two cars side by side may have their noses the other way round, so the distances of those on the same lap
   * are handed out anew. Crossings on the parade lap do not count.
   */
  start(order) {
    this.grid = new Map(order.map((idx, i) => [idx, i]));
    const sides = new Map();
    for (const c of this.cars.values()) {
      c.line.clear();
      Object.assign(c, { last: null, guess: null });
    }
    for (const c of order.map((idx) => this.cars.get(idx)).filter(Boolean)) {
      const n = Math.floor(c.progress);
      sides.set(n, [...(sides.get(n) || []), c]);
    }
    for (const cars of sides.values()) {
      const far = cars.map((c) => c.progress).sort((a, b) => b - a);
      cars.forEach((c, i) => { c.from = { progress: far[i], time: c.time }; });
    }
  }

  /**
   * The last time a car crossed the line: { n, time }, null for a car never on
   * track. A crossing nobody saw (we joined later, a tow) is worked out once,
   * from where the car was first seen; `seen` is false then. Worked out anew from
   * where it is now, the time would move with every corner, and the place with it.
   */
  mark(idx, lapTime) {
    const c = this.cars.get(idx);
    if (!c) return null;
    const n = Math.max(Math.floor(c.progress), c.last ?? -Infinity);
    if (c.line.has(n)) return { n, time: c.line.get(n), seen: true };
    if (c.guess && c.guess.n === n) return { ...c.guess, seen: false };
    return { n, time: c.from.time - (c.from.progress - n) * lapTime, seen: false };
  }

  /** The mark that orders the cars. The line right after the start ends no lap: until the next one it is the grid. */
  standing(idx, lapTime) {
    const m = this.mark(idx, lapTime);
    return m && m.n <= 1 && this.grid.size ? { n: 1, time: this.grid.get(idx) ?? this.grid.size } : m;
  }

  /** Gap when `behind` last crossed the line: { laps } or { sec }. Null when that cannot be told. */
  lineGap(ahead, behind) {
    const a = this.mark(ahead, 0);
    const b = this.mark(behind, 0);
    if (!a || !b || !b.seen) return null;
    const { line } = this.cars.get(ahead);
    if (!line.has(b.n)) return null;
    let laps = 0;
    while (line.has(b.n + laps + 1) && line.get(b.n + laps + 1) <= b.time) laps++;
    laps = Math.max(laps, a.n - b.n - 1); // stopped or slow: laps lost since then
    if (laps > 0) return { laps };
    const sec = b.time - line.get(b.n);
    return sec < 0 ? null : { sec }; // passed on this lap, and has yet to reach the line
  }

  /**
   * Seconds `me` gained on `other` in each of the last `count` laps both have
   * finished, oldest first. Null for a lap that was not seen whole.
   */
  gains(me, other, count) {
    const a = this.cars.get(me);
    const b = this.cars.get(other);
    const out = new Array(count).fill(null);
    if (!a || !b || a.last === null || b.last === null) return out;
    const end = Math.min(a.last, b.last);
    const lap = (c, n) => c.line.get(n) - c.line.get(n - 1);
    return out.map((_, i) => {
      const n = end - (count - 1 - i);
      const gain = lap(b, n) - lap(a, n);
      return Number.isNaN(gain) ? null : gain;
    });
  }
}

module.exports = {
  LapLog,
  pushToPassSeconds,
  strengthOfField, iRatingDeltas, pctDiff, lapsToFinish, median, pitWindow, pitLaps, fuelPlan, FuelTracker, GapHistory,
};

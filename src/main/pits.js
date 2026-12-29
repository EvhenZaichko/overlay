'use strict';
// Learns the pit lane from the cars that use it: where it starts and ends, and
// what a visit costs. The sim gives neither.
const fs = require('fs');
const path = require('path');
const { pctDiff, median } = require('./calc');
const { SHORT, LONG } = require('./push');

const KEEP = 15;
const push = (map, key, value) => {
  if (!map.has(key)) map.set(key, []);
  const list = map.get(key);
  list.push(value);
  if (list.length > KEEP) list.shift();
};

class PitTracker {
  /** `saved`: { entry, exit } lap fractions from an earlier session. */
  constructor(saved = null) {
    this.entries = saved && saved.entry !== null ? [saved.entry] : [];
    this.exits = saved && saved.exit !== null ? [saved.exit] : [];
    this.drives = new Map(); // class id -> seconds lost per visit, standing still not included
    this.stops = new Map(); // class id -> seconds standing still, races only
    this.restart();
  }

  /** New session: cars have been moved, what was learnt still holds. */
  restart() {
    this.cars = new Map();
    this.time = null;
  }

  get entry() {
    return this.entries.length ? median(this.entries) : null;
  }

  get exit() {
    return this.exits.length ? median(this.exits) : null;
  }

  /** Time a car on track needs from where the visit began to where the car is now. */
  static section(visit, c) {
    if (visit.est > 0 && c.est > 0) {
      const d = c.est - visit.est;
      return d < -c.classLap / 2 ? d + c.classLap : d;
    }
    return pctDiff(c.pct, visit.pct) * c.classLap;
  }

  /**
   * `cars`: { idx, pct, onPit, est, classId, classLap, towed, forced }, the last while a car has a penalty to serve
   * or repairs it must wait for. Returns true when the lane was learnt better.
   */
  update(time, cars, trackLength, isRace) {
    if (this.time !== null && (time < this.time || time - this.time > 2)) this.cars.clear();
    this.time = time;
    let learnt = false;
    for (const c of cars) {
      if (!(c.pct >= 0)) {
        this.cars.delete(c.idx);
        continue;
      }
      const s = this.cars.get(c.idx);
      if (!s || (c.towed && !s.onPit) || Math.abs(pctDiff(c.pct, s.pct)) > 0.03) { // new, or moved by the sim
        this.cars.set(c.idx, { onPit: c.onPit, pct: c.pct, visit: null, at: time, from: c.pct });
        continue;
      }
      if (c.onPit && !s.onPit) {
        s.visit = { time, pct: c.pct, est: c.est, stopped: 0 };
        this.entries.push(c.pct);
        if (this.entries.length > KEEP) this.entries.shift();
        learnt = true;
      }
      if (s.visit && c.forced) s.visit.forced = true;
      if (time - s.at >= 0.25) {
        const speed = (Math.abs(pctDiff(c.pct, s.from)) * trackLength) / (time - s.at);
        s.still = speed < 1;
        if (s.visit && s.still) s.visit.stopped += time - s.at;
        s.at = time;
        s.from = c.pct;
      }
      if (!c.onPit && s.onPit) {
        this.exits.push(c.pct);
        if (this.exits.length > KEEP) this.exits.shift();
        learnt = true;
        if (s.visit) {
          const drive = time - s.visit.time - s.visit.stopped - PitTracker.section(s.visit, c);
          if (drive > 3 && drive < 90) push(this.drives, c.classId, drive);
          // How long a penalty or repairs held a car says nothing about the next stop.
          if (isRace && !s.visit.forced && s.visit.stopped > 2 && s.visit.stopped < 180) push(this.stops, c.classId, s.visit.stopped);
        }
        s.visit = null;
      }
      s.onPit = c.onPit;
      s.pct = c.pct;
    }
    return learnt;
  }

  /**
   * Seconds a whole stop costs a class. `stop` is the planned standing time, or
   * 0 to use what others needed. `sure` is false while part of it is a guess.
   */
  loss(classId, { stop, classLap, trackLength, limit }) {
    const drives = this.drives.get(classId);
    const stops = this.stops.get(classId);
    let drive = 22;
    if (drives) drive = median(drives);
    else if (this.entry !== null && this.exit !== null && limit > 0) {
      const lane = (this.exit - this.entry + 1) % 1;
      drive = Math.max(5, (lane * trackLength) / limit - lane * classLap + 4);
    }
    return { sec: drive + (stop || (stops ? median(stops) : 25)), sure: !!drives && !!(stop || stops) };
  }

  visit(idx) {
    const s = this.cars.get(idx);
    return s ? s.visit : null;
  }

  /** What a car still has to lose: all of `loss` on track, less and less in the pits. */
  toLose(c, loss) {
    const visit = this.visit(c.idx);
    if (!visit) return c.onPit ? 0 : loss;
    return Math.max(0, loss - (this.time - visit.time - PitTracker.section(visit, c)));
  }
}

/** '72.00 kph' or '45 mph' in m/s. */
function speedLimit(text) {
  const [, value, unit] = /([\d.]+)\s*(\w*)/.exec(String(text || '')) || [];
  return value ? (parseFloat(value) * (/^m/i.test(unit) ? 1.609344 : 1)) / 3.6 : null;
}

/** What was learnt about every track, kept on disk: where its pit lane begins and ends, and how long push-to-pass recharges. */
class PitStore {
  constructor(dir) {
    this.dir = dir;
  }

  file(trackId, what = 'pits') {
    return path.join(this.dir, `${String(trackId).replace(/[^\w-]/g, '_')}-${what}.json`);
  }

  load(trackId) {
    try {
      const { entry, exit } = JSON.parse(fs.readFileSync(this.file(trackId), 'utf8'));
      const ok = (v) => typeof v === 'number' && v >= 0 && v <= 1;
      return ok(entry) || ok(exit) ? { entry: ok(entry) ? entry : null, exit: ok(exit) ? exit : null } : null;
    } catch {
      return null;
    }
  }

  save(trackId, pits) {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.file(trackId), JSON.stringify(pits));
  }

  /** What a car used a lap on this track in an earlier session: { usage, laps }, null when never driven there. */
  loadFuel(trackId, car) {
    try {
      const { cars } = JSON.parse(fs.readFileSync(this.file(trackId, 'fuel'), 'utf8'));
      const known = cars && Object.hasOwn(cars, car) ? cars[car] : null;
      return known && typeof known.usage === 'number' && known.usage > 0 && known.usage < 500 ? { usage: known.usage, laps: Number(known.laps) || 0 } : null;
    } catch {
      return null;
    }
  }

  saveFuel(trackId, car, { usage, laps }) {
    let cars = {};
    try {
      cars = JSON.parse(fs.readFileSync(this.file(trackId, 'fuel'), 'utf8')).cars || {};
    } catch { /* the first car on this track */ }
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.file(trackId, 'fuel'), JSON.stringify({ cars: { ...cars, [car]: { usage: +usage.toFixed(4), laps } } }));
  }

  loadPush(trackId) {
    try {
      const { seconds, sure } = JSON.parse(fs.readFileSync(this.file(trackId, 'push'), 'utf8'));
      return seconds === SHORT || seconds === LONG ? { seconds, sure: sure === true } : null;
    } catch {
      return null;
    }
  }

  savePush(trackId, { seconds, sure }) {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.file(trackId, 'push'), JSON.stringify({ seconds, sure }));
  }
}

module.exports = { PitStore, PitTracker, speedLimit };

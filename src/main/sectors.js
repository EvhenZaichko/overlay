'use strict';
// Sector times of every car. The sim tells where the sectors start, not how
// long a car took, so they are timed here.

const { pctDiff } = require('./calc');

const TICKS = 60; // steps of the sim in a second
const HOLD = 3; // seconds the last sector stays after the line, or nobody could read it

/**
 * The time by which the sim measures the player's laps and sectors. It counts
 * the steps the car makes, 60 a second. The session clock can jump a step while
 * the car makes just one, and the sim leaves that out of its times. Nothing in
 * the telemetry tells of a jump, but the car then moves too little for the time
 * that passed (or too much, if the clock waited).
 */
class CarClock {
  constructor() {
    this.time = 0;
    this.prev = null;
    this.ratio = 1; // way along the track to way driven: the racing line is not the centre line
  }

  update({ session, pct, speed, trackLength }) {
    const { prev } = this;
    this.prev = { session, pct, speed };
    if (!prev) return this.time;
    const passed = session - prev.session;
    this.time += passed;
    const v = (speed + prev.speed) / 2;
    const ticks = passed * TICKS;
    const moved = pctDiff(pct, prev.pct) * trackLength;
    // Too slow or too long ago to tell.
    if (!(v > 5 && ticks > -0.1 && ticks < 7.5 && Math.abs(moved) < 200)) return this.time;
    const steps = (moved / v) * TICKS;
    const off = steps / this.ratio - ticks;
    if (Math.abs(off) > 0.6 && Math.abs(off) < 1.4) this.time += Math.sign(off) / TICKS;
    else if (ticks > 0.5) {
      const ratio = steps / ticks;
      this.ratio = ratio > 0.3 && ratio < 1.6 ? ratio : 1;
    }
    return this.time;
  }
}

class SectorLog {
  constructor() {
    this.starts = [];
    this.restart();
  }

  /** `starts`: lap fractions where sectors begin, the first one 0. */
  setStarts(starts) {
    const list = starts.filter((v) => v >= 0 && v < 1).sort((a, b) => a - b);
    const next = list[0] === 0 && list.length > 1 ? list : [];
    if (next.join() === this.starts.join()) return;
    this.starts = next;
    this.restart();
  }

  restart() {
    this.cars = new Map();
    this.records = new Map(); // class -> best time of each sector
  }

  /** Sectors since lap zero: laps and sectors in one number. */
  count(progress) {
    const lap = Math.floor(progress);
    let k = this.starts.length - 1;
    while (k > 0 && progress - lap < this.starts[k]) k--;
    return lap * this.starts.length + k;
  }

  /** `spoiled`: off the track, in the pits or an incident, so no record may come of it. */
  update(idx, classId, progress, time, spoiled) {
    const { starts } = this;
    if (!starts.length) return;
    const at = this.count(progress);
    let c = this.cars.get(idx);
    if (!c) this.cars.set(idx, c = { best: [], last: [], progress: NaN });
    const step = progress - c.progress;
    if (!(Math.abs(step) < 0.05)) { // first sight, a tow or a hole in the data
      Object.assign(c, { at, entered: null, spoiled });
    }
    // Rolling back over a line changes nothing: `at` never goes down.
    for (; c.at < at; c.at++) {
      const next = c.at + 1;
      const line = Math.floor(next / starts.length) + starts[next % starts.length];
      const when = c.time + ((time - c.time) * (line - c.progress)) / step;
      if (c.entered !== null) this.finish(c, classId, when - c.entered);
      c.entered = when;
      c.spoiled = false;
    }
    c.spoiled ||= spoiled;
    c.progress = progress;
    c.time = time;
  }

  finish(c, classId, sec) {
    const k = c.at % this.starts.length;
    if (!this.records.has(classId)) this.records.set(classId, []);
    const records = this.records.get(classId);
    const best = c.best[k] ?? null;
    const record = records[k] ?? null;
    let mark = 'slower';
    if (c.spoiled) mark = 'void';
    else {
      if (best === null || sec < best) {
        c.best[k] = sec;
        mark = 'own';
      }
      if (record === null || sec < record) {
        records[k] = sec;
        mark = 'record';
      }
    }
    // `best` and `record` are what there was to beat.
    c.last[k] = { at: c.at, sec, mark, best, record };
  }

  /**
   * What to show for one car: the sectors of the lap being driven, so all are empty when a lap begins,
   * but for the one just finished at the line, which stays a moment.
   */
  view(idx, classId, time, { reference }) {
    const n = this.starts.length;
    const c = this.cars.get(idx);
    if (!n || !c) return null;
    const now = c.at % n;
    const lapStart = c.at - now;
    const hold = now === 0 && c.entered !== null && time - c.entered < HOLD;
    const records = this.records.get(classId) || [];
    const against = reference === 'class' ? 'record' : 'best';
    const targets = reference === 'class' ? records : c.best;
    const complete = this.starts.every((_, k) => c.best[k] !== undefined);
    return {
      sectors: this.starts.map((_, k) => {
        const at = c.last[k] ? c.last[k].at : -1;
        const r = at < c.at && at >= lapStart - (hold ? 1 : 0) ? c.last[k] : null;
        return {
          n: k + 1,
          current: k === now,
          running: k === now && c.entered !== null ? Math.max(0, time - c.entered) : null,
          target: targets[k] ?? null,
          sec: r ? r.sec : null,
          delta: r && r[against] !== null ? r.sec - r[against] : null,
          mark: r ? r.mark : null,
        };
      }),
      optimal: complete ? c.best.reduce((a, b) => a + b, 0) : null,
    };
  }
}

module.exports = { CarClock, SectorLog };

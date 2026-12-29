'use strict';
// Keeps what the laps driven on a track have told of its sides, a file for each track: the sim does not tell where
// a track ends. While that is still being found, laps keep what the car was on; once it is, they need not.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const VERSION = 1;
const PER = 10; // of a metre, as the numbers are kept
const WAYS = ['x', 'y', 'lo', 'hi', 'left', 'right'];

/** The plain numbers of the page, which the window uses too. */
const mathOf = () => import(pathToFileURL(path.join(__dirname, '..', 'manager', 'compare.js')).href);

class RoadStore {
  /** `math`: resolves to what has roadWith(), for tests. */
  constructor(dir, math = mathOf()) {
    this.dir = dir;
    this.math = Promise.resolve(math).catch((err) => {
      console.error('The sides of tracks cannot be learnt:', err);
      return null;
    });
    this.roads = new Map(); // track id -> its road, null while there is none
    this.work = Promise.resolve(); // one lap after the other
  }

  file(trackId) {
    return path.join(this.dir, `${String(trackId).replace(/[^\w-]/g, '_')}-road.json`);
  }

  /** What is known of a track, null for nothing. Read from the disk once. */
  of(trackId) {
    const id = String(trackId);
    if (!this.roads.has(id)) {
      let road = null;
      try {
        const kept = JSON.parse(fs.readFileSync(this.file(id), 'utf8'));
        const whole = kept.version === VERSION && WAYS.every((key) => Array.isArray(kept[key]) && kept[key].length === kept.x.length) && kept.x.length > 10;
        if (whole) road = { ...Object.fromEntries(WAYS.map((key) => [key, Float32Array.from(kept[key], (v) => (v === null ? NaN : v / PER))])), laps: kept.laps | 0, quiet: kept.quiet | 0, formed: !!kept.formed };
      } catch { /* none yet, or not to be read: it is learnt anew */ }
      this.roads.set(id, road);
    }
    return this.roads.get(id);
  }

  /** Whether laps of this track still have to keep what the car is on. */
  wants(trackId) {
    const road = this.of(trackId);
    return !road || !road.formed;
  }

  keep(trackId, road) {
    this.roads.set(String(trackId), road);
    const kept = { version: VERSION, laps: road.laps, quiet: road.quiet, formed: road.formed, ...Object.fromEntries(WAYS.map((key) => [key, Array.from(road[key], (v) => (Number.isNaN(v) ? null : Math.round(v * PER)))])) };
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(`${this.file(trackId)}.tmp`, JSON.stringify(kept));
    fs.renameSync(`${this.file(trackId)}.tmp`, this.file(trackId));
  }

  /**
   * A lap of your own has been driven, { meta, data } as it is saved. Resolves to true when the track is known
   * better for it. A lap through the pits tells nothing of the track, and the first one must be without incidents:
   * all the others are laid upon it.
   */
  learn({ meta, data }) {
    const run = async () => {
      const math = await this.math;
      const id = meta.track.id;
      if (!math || meta.pit || meta.driver || !data.x || (!data.under && !data.kerb) || !this.wants(id)) return false;
      const before = this.of(id);
      if (!before && meta.incidents > 0) return false;
      const metres = (values) => Float32Array.from(values, (v) => v / PER);
      const road = math.roadWith(before, { x: metres(data.x), y: metres(data.y), under: data.under || null, kerb: data.kerb || null });
      if (!road) return false;
      this.keep(id, road);
      return true;
    };
    this.work = this.work.then(run).catch((err) => {
      console.error('The sides of the track were not learnt from this lap:', err);
      return false;
    });
    return this.work;
  }

  /** The track is taken as not found yet: the laps to come add to what is known of it. */
  again(trackId) {
    const road = this.of(trackId);
    if (!road || !road.formed) return false;
    this.keep(trackId, { ...road, quiet: 0, formed: false });
    return true;
  }
}

module.exports = { RoadStore };

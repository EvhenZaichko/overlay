'use strict';
// Records every whole lap you drive, metre by metre, so that two of them can be laid over each other later.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const { pctDiff } = require('./calc');
const { CarClock } = require('./sectors');
const { stamp } = require('./recorder');

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
const SUFFIX = '.lap';
const VERSION = 1;
const HEAD = 8192; // bytes read at first to get at the first line of a file
const JUMP = 0.05; // of a lap between two frames: moved by the sim, not driven
const HOLE = 1; // seconds without data after which a lap is no longer known whole
const WAIT = 3; // seconds in which the sim gives the time of a lap after its end; it took up to 0.9
const FAR = 0.25; // seconds the sim's time may differ from ours and still be of the same lap

const VAR_NAMES = [
  'SessionTime', 'SessionNum', 'IsOnTrack', 'IsReplayPlaying', 'OnPitRoad', 'PlayerCarTowTime', 'PlayerCarMyIncidentCount', 'Lap', 'LapDistPct', 'LapLastLapTime',
  'Speed', 'Throttle', 'Brake', 'SteeringWheelAngle', 'Gear', 'VelocityX', 'VelocityY', 'YawNorth', 'FuelLevel', 'TrackTempCrew',
  'AirTemp', 'TrackWetness', 'Precipitation', 'WeatherDeclaredWet', 'SessionTimeOfDay', 'WindVel', 'WindDir', 'RelativeHumidity', 'Skies',
  'PlayerTrackSurface', 'PlayerTrackSurfaceMaterial', 'TireLF_RumblePitch', 'TireLR_RumblePitch', 'TireRF_RumblePitch', 'TireRR_RumblePitch',
];
const OFF_TRACK = 0; // PlayerTrackSurface
const OFF = 100; // added to what the car is on while the sim counts it as off the track

/**
 * What the track and the weather were like when a lap began, to know why two laps differ: only what the sim told.
 * air in °C, wet from 1 (dry) to 7, rain and humidity from 0 to 1, timeOfDay in seconds since midnight at the track,
 * wind in m/s and where it comes from in radians from north, skies from 0 (clear) to 3 (overcast), rubber in the
 * sim's own words.
 */
function conditions(t, rubber = '') {
  const round = (v, digits) => (Number.isFinite(v) ? +v.toFixed(digits) : undefined);
  const all = {
    air: round(t.AirTemp, 1), wet: t.TrackWetness > 0 ? t.TrackWetness : undefined, rain: round(t.Precipitation, 3),
    wetTires: t.WeatherDeclaredWet === undefined ? undefined : !!t.WeatherDeclaredWet, timeOfDay: round(t.SessionTimeOfDay, 0),
    wind: round(t.WindVel, 1), windFrom: round(t.WindDir, 2), humidity: round(t.RelativeHumidity, 2), skies: Number.isInteger(t.Skies) ? t.Skies : undefined,
    rubber: rubber || undefined,
  };
  const told = Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined));
  return Object.keys(told).length ? told : null;
}

// What a lap file holds for each metre, as whole numbers: they pack well.
const CHANNELS = {
  time: { per: 10000 }, // seconds
  speed: { per: 10 }, // km/h
  throttle: { per: 10 }, // per cent
  brake: { per: 10 },
  steer: { per: 10 }, // degrees, left is positive
  gear: { per: 1, step: true },
  x: { per: 10 }, // metres east of the line
  y: { per: 10 }, // and north
  // The ground, in laps saved since the program asks the sim for it; see footing().
  under: { per: 1, step: true }, // what the middle of the car is on: the sim's number for it, 100 more while it counts the car as off the track
  kerb: { per: 1, any: true }, // wheels on a rumble strip: 1 for those on the left, 2 for those on the right, 3 for both
};

/**
 * What the car stands on, as a lap keeps it: { under, kerb }, each undefined when the sim does not tell. The sim
 * gives the material under the car (1 to 8 a road, 9 and 10 paint, 11 to 14 a rumble strip, from 15 on grass, dirt,
 * sand and gravel), whether it counts the car as off the track, and for each tire the pitch of the rumble strip it
 * is on, nought on anything else.
 */
function footing(t) {
  const [left, right] = [[t.TireLF_RumblePitch, t.TireLR_RumblePitch], [t.TireRF_RumblePitch, t.TireRR_RumblePitch]];
  return {
    under: Number.isInteger(t.PlayerTrackSurfaceMaterial) ? Math.max(0, t.PlayerTrackSurfaceMaterial) + (t.PlayerTrackSurface === OFF_TRACK ? OFF : 0) : undefined,
    kerb: [...left, ...right].every(Number.isFinite) ? (left.some((hz) => hz > 0) ? 1 : 0) + (right.some((hz) => hz > 0) ? 2 : 0) : undefined,
  };
}

/** The samples of a lap, taken as the frames came, at `n` places evenly spread from line to line. */
function resample(samples, n, keys = Object.keys(CHANNELS)) {
  const out = Object.fromEntries(keys.map((key) => [key, new Array(n)]));
  let k = 0;
  let taken = 0; // the sample the place before ended with
  for (let i = 0; i < n; i++) {
    const at = i / (n - 1);
    while (k < samples.length - 2 && samples[k + 1].at < at) k++;
    const [a, b] = [samples[k], samples[k + 1]];
    const f = Math.min(1, Math.max(0, (at - a.at) / (b.at - a.at)));
    const last = f < 1 ? k : k + 1;
    for (const key of keys) {
      if (CHANNELS[key].any) { // whatever came up since the place before: a wheel is on a kerb for a frame or two
        let seen = samples[last][key];
        for (let j = taken + 1; j < last; j++) seen |= samples[j][key];
        out[key][i] = seen;
      } else out[key][i] = CHANNELS[key].step ? samples[last][key] : a[key] + (b[key] - a[key]) * f;
    }
    taken = last;
  }
  return out;
}

/** The channels all samples of a lap have: the ground is there only when the sim told it. */
const told = (samples) => Object.keys(CHANNELS).filter((key) => samples.every((sample) => sample[key] !== undefined));

/** Turns samples into what is stored, given the time of the lap. `keys`: the channels the samples have, the time among them. */
function build(samples, metres, sec, keys = Object.keys(CHANNELS)) {
  const lap = resample(samples, Math.max(2, Math.round(metres) + 1), keys);
  const last = lap.time.length - 1;
  const [start, end] = [lap.time[0], lap.time[last]];
  for (let i = 0; i <= last; i++) lap.time[i] = ((lap.time[i] - start) * sec) / (end - start);
  if (lap.x && lap.y) {
    const [x, y] = [lap.x[0], lap.y[0]];
    // Worked out from the speed the way does not quite end where it began: spread that over the lap.
    const [offX, offY] = [lap.x[last] - x, lap.y[last] - y];
    for (let i = 0; i <= last; i++) {
      lap.x[i] -= x + (offX * i) / last;
      lap.y[i] -= y + (offY * i) / last;
    }
  }
  return Object.fromEntries(keys.map((key) => [key, lap[key].map((v) => Math.round(v * CHANNELS[key].per))]));
}

/** Seconds from line to line: the first two samples are on either side of the one, the last two of the other. */
function timed(samples) {
  const at = (line) => {
    const [a, b] = line ? samples.slice(-2) : samples;
    return a.time + ((b.time - a.time) * (line - a.at)) / (b.at - a.at);
  };
  return at(1) - at(0);
}

/** What the session info tells of the track, of your car and of the sessions. */
function readInfo(s) {
  const w = s.WeekendInfo || {};
  const d = s.DriverInfo || {};
  const car = (d.Drivers || []).find((x) => x.CarIdx === d.DriverCarIdx) || {};
  return {
    track: {
      id: String(w.TrackID), name: [w.TrackDisplayShortName || w.TrackDisplayName, w.TrackConfigName].filter(Boolean).join(' · '),
      length: (parseFloat(w.TrackLength) || 0) * 1000,
      turns: Number(w.TrackNumTurns) || 0, // corners, as the sim counts them; older laps do not tell
      sectors: ((s.SplitTimeInfo && s.SplitTimeInfo.Sectors) || []).map((x) => Number(x.SectorStartPct)).filter((v) => v >= 0 && v < 1).sort((a, b) => a - b),
    },
    car: { id: String(car.CarPath || car.CarScreenName || ''), name: String(car.CarScreenName || car.CarPath || '') },
    driver: String(car.UserName || ''), // you, when the sim runs here; whoever drove, in a file from elsewhere
    types: new Map(((s.SessionInfo && s.SessionInfo.Sessions) || []).map((x) => [x.SessionNum, String(x.SessionType || '')])),
    rubber: rubberOf((s.SessionInfo && s.SessionInfo.Sessions) || []), // how much the track has been driven on
  };
}

const CARRIED = 'carry over';

/**
 * How much the track had been driven on when each session began, in the words of the sim. A session that takes the
 * track as the one before left it says only that: here it also says what that one began with, 'carry over from …'.
 */
function rubberOf(sessions) {
  const out = new Map();
  let from = '';
  for (const x of [...sessions].sort((p, q) => p.SessionNum - q.SessionNum)) {
    const said = String(x.SessionTrackRubberState || '').trim();
    if (said && said !== CARRIED) from = said;
    out.set(x.SessionNum, said === CARRIED && from ? `${CARRIED} from ${from}` : said);
  }
  return out;
}

const GROUND = ['under', 'kerb'];

class LapRecorder {
  /**
   * `onLap`: called with ({ meta, data }) for every whole lap. `wantsGround(trackId)`: whether a lap of that track
   * has to keep what the car was on; not when the sides of the track have been found already.
   */
  constructor(onLap, wantsGround = () => true) {
    Object.assign(this, { onLap, wantsGround });
    this.restart();
  }

  /** The sim has closed: the next time it may be another track. */
  restart() {
    this.nextSession();
    this.info = null;
  }

  nextSession() {
    this.flush();
    this.session = null; // { num, at, type }
    this.leave();
  }

  /** The car is no longer driven: the lap it was on will not be a whole one. */
  leave() {
    this.lap = null;
    this.prev = null;
    this.clock = new CarClock();
    this.x = 0;
    this.y = 0;
    this.gear = 0;
  }

  readSession(s) {
    this.info = readInfo(s);
  }

  /** The session a frame belongs to: { num, at, type }, `at` being when it was first seen. Other laps of it are filed under the same. */
  sessionOf(t, now) {
    this.session ||= { num: t.SessionNum, at: now, type: this.info.types.get(t.SessionNum) || '' };
    return this.session;
  }

  /** Every frame as LiveSource.poll() gives it, also those with news of the session only. `now`: the clock of the PC. */
  update({ telemetry: t, session, sessionChanged }, now = Date.now()) {
    if (session && (sessionChanged || !this.info)) this.readSession(session);
    if (!t || !this.info || !(this.info.track.length > 0)) return;
    if (this.session && (t.SessionNum !== this.session.num || t.SessionTime < this.time - 1)) this.nextSession();
    this.time = t.SessionTime;
    if (this.done) this.settle(t);
    if (!t.IsOnTrack || t.IsReplayPlaying || t.PlayerCarTowTime > 0 || !(t.LapDistPct >= 0)) {
      if (this.prev) this.leave();
      return;
    }
    this.sessionOf(t, now);

    const { prev } = this;
    const step = prev ? pctDiff(t.LapDistPct, prev.pct) : 0;
    if (prev && (Math.abs(step) > JUMP || t.SessionTime - prev.session > HOLE)) {
      this.leave();
      return;
    }
    const time = this.clock.update({ session: t.SessionTime, pct: t.LapDistPct, speed: t.Speed, trackLength: this.info.track.length });
    const [sin, cos] = [Math.sin(t.YawNorth), Math.cos(t.YawNorth)];
    const going = [t.VelocityX * sin - t.VelocityY * cos, t.VelocityX * cos + t.VelocityY * sin]; // east and north; VelocityY is to the left
    if (prev) {
      // The mean of both ends of the step: with the speed at its end alone a frame that came late put the way
      // off by up to a metre, which is more than two lines of a corner are apart.
      const passed = t.SessionTime - prev.session;
      this.x += ((going[0] + prev.going[0]) / 2) * passed;
      this.y += ((going[1] + prev.going[1]) / 2) * passed;
    }
    // Between two gears it is in neutral for a moment.
    if (t.Gear !== 0 || t.Speed < 5) this.gear = t.Gear;
    const sample = {
      time, speed: t.Speed * 3.6, throttle: t.Throttle * 100, brake: t.Brake * 100, steer: (t.SteeringWheelAngle * 180) / Math.PI, gear: this.gear, x: this.x, y: this.y,
      ...footing(t),
    };

    if (prev && step > 0 && t.LapDistPct < prev.pct) { // over the line
      if (this.lap) {
        this.lap.samples.push({ ...sample, at: 1 + t.LapDistPct });
        this.finish(prev.last, t);
      }
      this.lap = {
        n: t.Lap, at: now, samples: [{ ...prev.sample, at: prev.pct - 1 }], pit: false, incidents: t.PlayerCarMyIncidentCount || 0,
        fuel: t.FuelLevel ?? null, temp: t.TrackTempCrew ?? null, weather: conditions(t, this.info.rubber.get(t.SessionNum)),
      };
    } else if (prev && step < 0 && t.LapDistPct > prev.pct) this.lap = null; // back over it: the sim counts from the first time
    if (this.lap) {
      const { samples } = this.lap;
      if (t.OnPitRoad) this.lap.pit = true;
      // Standing or rolling back adds nothing but time, and the next sample has that.
      if (t.LapDistPct > samples[samples.length - 1].at) samples.push({ ...sample, at: t.LapDistPct });
    }
    this.prev = { pct: t.LapDistPct, session: t.SessionTime, sample, last: t.LapLastLapTime, going };
  }

  /** `before`: the last lap time the sim gave until now. The one of this lap comes some frames later. */
  finish(before, t) {
    this.flush();
    this.done = { ...this.lap, incidents: (t.PlayerCarMyIncidentCount || 0) - this.lap.incidents, session: this.session, info: this.info, before, until: t.SessionTime + WAIT };
    this.settle(t);
  }

  settle(t) {
    const { before, until } = this.done;
    if (t.LapLastLapTime !== before) this.flush(t.LapLastLapTime);
    else if (t.SessionTime > until) this.flush(before); // two laps alike to the last digit
  }

  /** Hands over the finished lap. `official`: the time the sim gave it, -1 when it does not count. */
  flush(official = -1) {
    const { done } = this;
    this.done = null;
    if (!done) return;
    const { samples, info, session } = done;
    const own = timed(samples);
    if (!(own > 0)) return;
    const counted = Math.abs(official - own) < FAR;
    const time = counted ? official : own;
    this.onLap({
      meta: {
        version: VERSION, at: done.at, lap: done.n, time: +time.toFixed(4), counted, pit: done.pit, incidents: Math.max(0, done.incidents),
        fuel: done.fuel, temp: done.temp, session: { at: session.at, type: session.type }, track: info.track, car: info.car,
        ...(info.driver ? { by: info.driver } : {}), // so that a lap sent to somebody else tells whose it is
        ...(done.weather ? { weather: done.weather } : {}),
      },
      data: build(samples, info.track.length, time, told(samples).filter((key) => !GROUND.includes(key) || this.wantsGround(info.track.id))),
    });
  }
}

const safe = (s) => s.replace(/[^\w-]+/g, '_').slice(0, 60);

/** The laps on disk: a file each, the first line telling what lap it is, the rest packed. */
class LapStore {
  constructor(dir) {
    this.dir = dir;
    this.known = new Map(); // id, the path within the folder -> what the first line says
    this.reading = null;
    this.saving = new Map(); // laps on their way to the disk
    this.removed = []; // the laps deleted last, for as long as the program runs
    this.slots = new Map(); // what holds one lap at a time, such as the fastest of the others in a session -> its id
  }

  static pack(meta, body) {
    return Buffer.concat([Buffer.from(`${JSON.stringify(meta)}\n`), body]);
  }

  /** Written away from the main thread, which has overlays to feed. Resolves to the lap as in the list. */
  /** The name a lap has on the disk. One of somebody else is told apart from yours that began in the same second. */
  static idOf(meta) {
    const whose = meta.driver ? ` of ${safe(String(meta.driver.number || meta.driver.name || 'rival'))}` : '';
    return `${safe(meta.track.id)}_${safe(meta.car.id)}/${stamp(new Date(meta.at))} lap ${meta.lap}${whose}${SUFFIX}`;
  }

  /** A lap from a file of somebody else, already packed. Resolves to it as in the list, null when it is here already. */
  async put(meta, body) {
    await this.list();
    const id = LapStore.idOf(meta);
    if (this.known.has(id) || this.saving.has(id)) return null;
    const file = path.join(this.dir, id);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(`${file}.tmp`, LapStore.pack(meta, body));
    await fs.promises.rename(`${file}.tmp`, file);
    this.known.set(id, meta);
    return { id, ...meta };
  }

  /** The full path of a lap in the list, null for anything else. */
  fileOf(id) {
    return this.known.has(id) ? path.join(this.dir, id) : null;
  }

  async save({ meta, data }, slot = null) {
    const id = LapStore.idOf(meta);
    // What this lap takes the place of: the one before it, and what that one had yet to replace when it was overtaken.
    const before = slot === null ? null : this.slots.get(slot) ?? null;
    const olds = before && before !== id ? [before, ...(this.saving.has(before) ? this.saving.get(before).olds : [])] : [];
    if (slot !== null) this.slots.set(slot, id);
    this.saving.set(id, { meta, data, slot, olds });
    try {
      const file = path.join(this.dir, id);
      const packed = LapStore.pack(meta, await gzip(JSON.stringify(data)));
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      // Under another name until it is whole.
      await fs.promises.writeFile(`${file}.tmp`, packed);
      if (this.saving.has(id)) await fs.promises.rename(`${file}.tmp`, file);
    } finally {
      this.saving.delete(id);
    }
    if (slot !== null && this.slots.get(slot) !== id) { // a better one came while this was being written
      await this.drop(id);
      return null;
    }
    this.known.set(id, meta);
    if (!olds.length) return { id, ...meta };
    for (const old of olds) await this.drop(old);
    return { id, ...meta, replaces: olds }; // the list of the window has to let go of them too
  }

  /** Takes a lap away for good: one the program kept by itself and has a better one for. */
  async drop(id) {
    this.known.delete(id);
    await fs.promises.unlink(path.join(this.dir, id)).catch(() => {});
  }

  /** The program is closing: what is still on its way is written at once. */
  finish() {
    for (const [id, { meta, data, slot, olds }] of this.saving) {
      if (slot !== null && this.slots.get(slot) !== id) continue;
      const file = path.join(this.dir, id);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, LapStore.pack(meta, zlib.gzipSync(JSON.stringify(data))));
      for (const old of olds) fs.rmSync(path.join(this.dir, old), { force: true });
    }
    this.saving.clear();
  }

  /** All laps, without their data. The files are looked at once. */
  async list() {
    this.reading ||= this.scan();
    await this.reading;
    return [...this.known].map(([id, meta]) => ({ id, ...meta }));
  }

  async scan() {
    const folders = await fs.promises.readdir(this.dir, { withFileTypes: true }).catch(() => []);
    for (const folder of folders.filter((x) => x.isDirectory())) {
      const names = (await fs.promises.readdir(path.join(this.dir, folder.name))).filter((x) => x.endsWith(SUFFIX));
      await Promise.all(names.map(async (name) => {
        const id = `${folder.name}/${name}`;
        const meta = await this.readMeta(id).catch(() => null); // a file that cannot be read is left alone
        if (meta) this.known.set(id, meta);
      }));
    }
  }

  async readMeta(id) {
    const file = await fs.promises.open(path.join(this.dir, id));
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(HEAD), 0, HEAD, 0);
      const end = buffer.subarray(0, bytesRead).indexOf(10);
      const meta = JSON.parse(buffer.toString('utf8', 0, end));
      return meta.version === VERSION && meta.track && meta.car && meta.session && meta.time > 0 ? meta : null;
    } finally {
      await file.close();
    }
  }

  /**
   * Takes laps off the disk with `trash`, a function of the path. What went can be brought back by restore().
   * Resolves to { gone, error }: ids, and why the rest is still there.
   */
  async remove(ids, trash) {
    await this.list();
    const removed = [];
    let error = null;
    for (const id of new Set(ids)) {
      if (!this.known.has(id)) continue;
      const file = path.join(this.dir, id);
      try {
        const bytes = await fs.promises.readFile(file).catch((err) => {
          if (err.code === 'ENOENT') return null; // deleted by hand meanwhile
          throw err;
        });
        if (bytes) await trash(file);
        removed.push({ id, meta: this.known.get(id), bytes });
        this.known.delete(id);
        await fs.promises.rmdir(path.dirname(file)).catch(() => {}); // only once it is empty
      } catch (err) {
        console.error(`Lap ${id} cannot be deleted:`, err);
        error ||= err.message;
      }
    }
    if (removed.length) this.removed = removed;
    return { gone: removed.map(({ id }) => id), error };
  }

  /** Brings back the laps deleted last. Resolves to them as in the list. */
  async restore() {
    const { removed } = this;
    this.removed = [];
    const back = [];
    for (const lap of removed.filter(({ bytes }) => bytes)) {
      const file = path.join(this.dir, lap.id);
      try {
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        await fs.promises.writeFile(file, lap.bytes, { flag: 'wx' });
        this.known.set(lap.id, lap.meta);
        back.push({ id: lap.id, ...lap.meta });
      } catch (err) {
        console.error(`Lap ${lap.id} cannot be brought back:`, err);
        this.removed.push(lap);
      }
    }
    return back;
  }

  /** A lap with its data in natural units, null for one that is not in the list or cannot be read. */
  async load(id) {
    await this.list();
    if (!this.known.has(id)) return null;
    try {
      const file = await fs.promises.readFile(path.join(this.dir, id));
      const data = JSON.parse(await gunzip(file.subarray(file.indexOf(10) + 1)));
      // A lap of somebody else lacks what the sim tells of your own car only: null there.
      return { id, ...this.known.get(id), data: Object.fromEntries(Object.entries(CHANNELS).map(([key, { per }]) => [key, Array.isArray(data[key]) ? Float32Array.from(data[key], (v) => v / per) : null])) };
    } catch (err) {
      console.error(`Lap ${id} cannot be read:`, err);
      return null;
    }
  }
}

module.exports = { conditions, LapRecorder, LapStore, VAR_NAMES, SUFFIX, VERSION, CHANNELS, JUMP, HOLE, FAR, OFF, resample, timed, readInfo, build, footing };

'use strict';
// Keeps the fastest lap somebody else drove in a race or in qualifying, to lay over your own on the Telemetry page.
// Of another car the sim tells where it is on the track, its gear and its steering wheel: no pedals, no speed and
// no way over the ground. The speed is worked out from the way along the track.
const { pctDiff, pushToPassSeconds } = require('./calc');
const { CHANNELS, JUMP, HOLE, FAR, resample, timed, readInfo, conditions } = require('./telemetry');

const WAIT = 5; // seconds in which the sim gives the time of a lap; of your own it took up to 0.9, of others 1.0
const SAME = 0.05; // seconds: a time that did not change is that of this lap only when it fits this well
const REACH = 8; // metres to each side over which the speed is taken
const FASTEST = 450; // km/h: more than that is a jump in the data
const KEPT = ['time', 'speed', 'steer', 'gear'];

const VAR_NAMES = [
  'SessionTime', 'SessionNum', 'IsReplayPlaying', 'PlayerCarIdx', 'TrackTempCrew', 'CarIdxLap', 'CarIdxLapDistPct', 'CarIdxOnPitRoad', 'CarIdxTrackSurface',
  'CarIdxLastLapTime', 'CarIdxGear', 'CarIdxSteer', 'CarIdxP2P_Count', 'CarIdxP2P_Status',
  'AirTemp', 'TrackWetness', 'Precipitation', 'WeatherDeclaredWet', 'SessionTimeOfDay', 'WindVel', 'WindDir', 'RelativeHumidity', 'Skies', // for conditions()
];

const of = (list, idx, none) => (list ? list[idx] : none);
/** Race and qualifying: there a lap of the others is worth beating. */
const counts = (type) => type === 'Race' || /qualif/i.test(type);

/** Turns samples into what is stored, given the time of the lap. */
function build(samples, metres, sec) {
  const lap = resample(samples, Math.max(2, Math.round(metres) + 1), ['time', 'steer', 'gear']);
  const last = lap.time.length - 1;
  const [start, end] = [lap.time[0], lap.time[last]];
  for (let i = 0; i <= last; i++) lap.time[i] = ((lap.time[i] - start) * sec) / (end - start);
  const step = metres / last;
  lap.speed = lap.time.map((_, i) => {
    const [a, b] = [Math.max(0, i - REACH), Math.min(last, i + REACH)];
    const took = lap.time[b] - lap.time[a];
    return took > 0 ? Math.min(FASTEST, ((b - a) * step * 3.6) / took) : 0;
  });
  return Object.fromEntries(KEPT.map((key) => [key, lap[key].map((v) => Math.round(v * CHANNELS[key].per))]));
}

class RivalRecorder {
  /**
   * `onLap`: called with ({ meta, data }) whenever somebody of your class has driven the fastest lap of the session
   * so far, yours left out. `sessionOf(t, now)`: gives { at, type } of the session, so that these laps are filed
   * with your own of the same session.
   */
  constructor(onLap, sessionOf = null) {
    this.onLap = onLap;
    this.sessionOf = sessionOf || ((t, now) => (this.session ||= { at: now, type: this.info.types.get(t.SessionNum) || '' }));
    this.restart();
  }

  /** The sim has closed: the next time it may be another track. */
  restart() {
    this.nextSession();
    this.info = null;
  }

  nextSession() {
    this.num = null;
    this.time = null;
    this.session = null;
    this.cars = new Map(); // car -> { prev, lap, done, gear }
    this.best = Infinity; // seconds, of the laps handed over
  }

  readSession(s) {
    const d = s.DriverInfo || {};
    this.info = {
      ...readInfo(s),
      drivers: new Map((d.Drivers || []).filter((x) => !x.CarIsPaceCar && !x.IsSpectator).map((x) => [x.CarIdx, {
        idx: x.CarIdx, name: String(x.UserName || x.TeamName || ''), number: String(x.CarNumber == null ? '' : x.CarNumber), classId: x.CarClassID,
        car: { id: String(x.CarPath || x.CarScreenName || ''), name: String(x.CarScreenName || x.CarPath || '') },
      }])),
    };
  }

  /** Every frame as LiveSource.poll() gives it. `now`: the clock of the PC. */
  update({ telemetry: t, session, sessionChanged }, now = Date.now()) {
    if (session && (sessionChanged || !this.info)) this.readSession(session);
    if (!t || !this.info || !(this.info.track.length > 0)) return;
    if (this.num !== null && (t.SessionNum !== this.num || t.SessionTime < this.time - 1)) this.nextSession();
    this.num = t.SessionNum;
    this.time = t.SessionTime;
    if (!counts(this.info.types.get(t.SessionNum) || '') || t.IsReplayPlaying || !t.CarIdxLapDistPct) {
      this.cars.clear();
      return;
    }
    // Other classes lap at another pace: nothing to learn from there. Without a car of your own, everybody counts.
    const mine = this.info.drivers.get(t.PlayerCarIdx);
    for (const d of this.info.drivers.values()) {
      if (d !== mine && (!mine || d.classId === mine.classId)) this.follow(d, t, now);
    }
  }

  follow(d, t, now) {
    const { idx } = d;
    let c = this.cars.get(idx);
    if (!c) this.cars.set(idx, c = { prev: null, lap: null, done: null, gear: 0 });
    if (c.done) this.settle(c, t);
    const pct = t.CarIdxLapDistPct[idx];
    if (!(pct >= 0) || of(t.CarIdxTrackSurface, idx, 3) === -1) { // not in the world
      c.prev = null;
      c.lap = null;
      return;
    }
    const { prev } = c;
    const step = prev ? pctDiff(pct, prev.pct) : 0;
    const gear = of(t.CarIdxGear, idx, 0);
    if (gear) c.gear = gear; // between two gears it is in neutral for a moment
    const sample = { time: t.SessionTime, steer: (of(t.CarIdxSteer, idx, 0) * 180) / Math.PI, gear: c.gear };
    const raw = of(t.CarIdxP2P_Count, idx, -1);
    const push = raw >= 0 ? pushToPassSeconds(raw) : null; // seconds left, null for a car without it

    if (prev && (Math.abs(step) > JUMP || t.SessionTime - prev.session > HOLE)) c.lap = null; // moved by the sim, or a hole
    else if (prev && step > 0 && pct < prev.pct) { // over the line
      if (c.lap) {
        c.lap.samples.push({ ...sample, at: 1 + pct });
        c.done = { ...c.lap, driver: d, before: prev.last, until: t.SessionTime + WAIT, session: this.sessionOf(t, now), info: this.info };
        this.settle(c, t);
      }
      c.lap = { n: of(t.CarIdxLap, idx, 0), at: now, samples: [{ ...prev.sample, at: prev.pct - 1 }], pit: false, pushed: false, push: prev.push, temp: t.TrackTempCrew ?? null, weather: conditions(t, this.info.rubber.get(t.SessionNum)) };
    } else if (prev && step < 0 && pct > prev.pct) c.lap = null; // back over it

    const { lap } = c;
    if (lap) {
      if (of(t.CarIdxOnPitRoad, idx, false)) lap.pit = true;
      // Pushing, as the sim says it, or as the time left tells: of a rival in the Super Formula only that changes.
      if (of(t.CarIdxP2P_Status, idx, false) || (push !== null && lap.push !== null && push !== lap.push)) lap.pushed = true;
      if (lap.push === null) lap.push = push;
      // The counter and the distance do not turn over on the same tick: the number is read well inside the lap.
      if (pct > 0.1 && pct < 0.9) lap.n = of(t.CarIdxLap, idx, lap.n);
      if (pct > lap.samples[lap.samples.length - 1].at) lap.samples.push({ ...sample, at: pct });
    }
    c.prev = { pct, session: t.SessionTime, sample, last: of(t.CarIdxLastLapTime, idx, -1), push };
  }

  /** The time of the lap comes some frames after its end. One that did not change may be that of the lap before. */
  settle(c, t) {
    const official = of(t.CarIdxLastLapTime, c.done.driver.idx, -1);
    if (official !== c.done.before) this.flush(c, official, FAR);
    else if (t.SessionTime > c.done.until) this.flush(c, official, SAME);
  }

  /**
   * Hands the lap over if it is the fastest so far. Only one the sim gave a time counts: not the first of a race,
   * timed from the green light, nor one with a cut corner. Nor one through the pits, or with push-to-pass.
   */
  flush(c, official, far) {
    const { done } = c;
    c.done = null;
    const own = timed(done.samples);
    if (!(own > 0) || !(Math.abs(official - own) < far) || done.pit || done.pushed || !(official < this.best)) return;
    this.best = official;
    const { info, driver, session } = done;
    this.onLap({
      meta: {
        version: 1, at: done.at, lap: done.n, time: +official.toFixed(4), counted: true, pit: false, incidents: 0, fuel: null, temp: done.temp,
        session: { at: session.at, type: session.type }, track: info.track,
        car: info.car.id ? info.car : driver.car, // filed with your laps, to be compared with them
        driver: { name: driver.name, number: driver.number, car: driver.car.name },
        ...(done.weather ? { weather: done.weather } : {}),
      },
      data: build(done.samples, info.track.length, official),
    });
  }
}

module.exports = { RivalRecorder, VAR_NAMES, counts };

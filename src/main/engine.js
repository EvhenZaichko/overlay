'use strict';
// Turns raw telemetry + session info into the small view objects widgets draw.
const {
  strengthOfField, iRatingDeltas, pctDiff, lapsToFinish, median, pitWindow, pitLaps, fuelPlan, pushToPassSeconds, FuelTracker, GapHistory, LapLog,
} = require('./calc');
const { brandOf } = require('./brands');
const { Recharge } = require('./push');
const { PitTracker, speedLimit } = require('./pits');
const { CarClock, SectorLog } = require('./sectors');
const { lengthOf } = require('./lengths');
const { PitOrder, fuelCheck } = require('./service');

const WET_NEWS = 900; // seconds for which a change of the track's wetness tells where it is going
const PARKED = 600; // seconds in the pits after which it is no longer a stop
const STATE = { RACING: 4, CHECKERED: 5 };
const IN_STALL = 1; // CarIdxTrackSurface
const UNLIMITED_LAPS = 32767;
const UNLIMITED_TIME = 604000;
const DAY = 86400; // the time limit of a race over laps that has none
const CAUTION = 0x4000 | 0x8000;
const PIT_LIMITER = 0x10; // in EngineWarnings
const HOT_WATER = 0x1;
const OIL_PRESSURE = 0x4;
const HOT_OIL = 0x40;
const GIVE_BACK = 0x80000; // furled black flag: slow down and give back the time won off the track
const PENALTY = 0x10000; // black flag: a penalty to serve in the pits
const MEATBALL = 0x100000; // black with an orange disc: the car has to be repaired
const SPOTTED = 15; // metres; whoever the sim calls beside us is nearer than this, however little the radar shows
const CLEAR = 0.75; // of a car's length; less than that ahead is side by side, not past
const AWAY = 5; // seconds a car may be missing from the data (a bad connection) and still keep its place
const PUSH_STEP = 1.8; // seconds; a rival's push-to-pass time falls in whole seconds, so a longer rest means released

const VAR_NAMES = [
  'SessionTime', 'SessionNum', 'SessionState', 'SessionFlags', 'SessionTimeRemain', 'SessionTimeTotal',
  'SessionLapsTotal', 'IsOnTrack', 'IsReplayPlaying', 'OnPitRoad', 'PlayerCarIdx',
  'PlayerCarMyIncidentCount', 'PlayerCarTeamIncidentCount', 'Speed', 'RPM', 'Gear',
  'Throttle', 'Brake', 'Clutch', 'SteeringWheelAngle', 'BrakeABSactive',
  'FuelLevel', 'FuelLevelPct', 'Lap', 'LapDistPct', 'LapCurrentLapTime', 'LapLastLapTime', 'LapBestLapTime',
  'LapDeltaToBestLap', 'LapDeltaToBestLap_OK', 'LapDeltaToSessionBestLap', 'LapDeltaToSessionBestLap_OK',
  'LapDeltaToOptimalLap', 'LapDeltaToOptimalLap_OK', 'LapDeltaToBestLap_DD', 'LapDeltaToSessionBestLap_DD', 'LapDeltaToOptimalLap_DD',
  'LapDeltaToSessionOptimalLap', 'LapDeltaToSessionOptimalLap_OK', 'LapDeltaToSessionOptimalLap_DD',
  'LapDeltaToSessionLastlLap', 'LapDeltaToSessionLastlLap_OK', 'LapDeltaToSessionLastlLap_DD', 'TrackTempCrew',
  'Precipitation', 'AirTemp', 'OilTemp', 'WaterTemp', 'OilPress', 'SessionTimeOfDay', 'CarLeftRight', 'dcBrakeBias', 'EngineWarnings', 'dcTractionControl', 'dcABS', 'DRS_Status', 'EnergyERSBatteryPct',
  'TrackWetness', 'WeatherDeclaredWet', 'RelativeHumidity', 'WindVel', 'WindDir', 'YawNorth',
  'DisplayUnits', 'PitSvFlags', 'PitSvFuel', 'PitSvTireCompound', 'PitSvLFP', 'PitSvRFP', 'PitSvLRP', 'PitSvRRP', 'PlayerCarPitSvStatus', 'dpFuelAutoFillActive',
  'CarIdxLap', 'CarIdxLapDistPct', 'CarIdxPosition', 'CarIdxEstTime', 'CarIdxOnPitRoad', 'CarIdxTireCompound',
  'P2P_Count', 'P2P_Status', 'PushToPass', 'CarIdxP2P_Count', 'CarIdxP2P_Status', 'CarIdxSessionFlags', 'PlayerCarTowTime', 'PlayerCarInPitStall', 'PitRepairLeft', 'PitOptRepairLeft', 'CarIdxTrackSurface', 'CarIdxLastLapTime', 'CarIdxBestLapTime',
];

// First match wins. IndyCar calls its harder tire primary and its softer one alternate.
const TIRES = [[/wet|rain/i, 'wet'], [/inter/i, 'inter'], [/soft|alternate/i, 'soft'], [/medium/i, 'medium'], [/hard|primary/i, 'hard']];

/** Compound number -> its kind. A car with a single tire for the dry has just slicks, whatever the sim calls them. */
function tireKinds(list) {
  const kinds = list.map((x) => [x.TireIndex, (TIRES.find(([name]) => name.test(x.TireCompoundType)) || [])[1] || 'slick']);
  const dry = ([, kind]) => kind !== 'wet' && kind !== 'inter';
  return new Map(kinds.filter(dry).length > 1 ? kinds : kinds.map((k) => (dry(k) ? [k[0], 'slick'] : k)));
}

// First match wins.
const FLAGS = [
  [0x20000, 'disqualify'], [0x10000, 'black'], [0x100000, 'repair'], [0x80000, 'furled'],
  [0x10, 'red'], [0x1, 'checkered'], [CAUTION, 'caution'], [0x8 | 0x100, 'yellow'],
  [0x20, 'blue'], [0x40, 'debris'], [0x2, 'white'], [0x200, 'oneToGreen'],
  [0x80000000, 'green'], [0x4, 'green'],
];

const FLAG_TURN = 3; // seconds a new flag has before a less important one may take over
const FLAG_GAP = 3; // a flag back within this time never really went away

const PUSH_TO_PASS = /super ?formula|ir-?18|il-?15/i;

// Every lap the sim's own delta bar can compare with. All are the driver's own; best and optimal are of all time.
const DELTA = {
  best: 'LapDeltaToBestLap', optimal: 'LapDeltaToOptimalLap', session: 'LapDeltaToSessionBestLap',
  sessionOptimal: 'LapDeltaToSessionOptimalLap', last: 'LapDeltaToSessionLastlLap', // the sim spells it so
};

const pos = (v) => (v > 0 ? v : null);
const has = (mask, bits) => (mask & bits) !== 0;

class Engine {
  constructor({ pitStore = null } = {}) {
    this.pitStore = pitStore;
    this.contextKey = null;
    this.reference = null; // a saved lap to race against: { time: seconds at every place of the lap, name }
    this.reset();
  }

  /** The lap the Delta Strip may compare with, as kept for the Telemetry page; null for none. It outlives the sim. */
  setReference(lap) {
    this.reference = lap;
    this.against = null;
  }

  reset() {
    this.t = null;
    this.info = null;
    this.drivers = new Map();
    this.progress = new Map();
    this.gaps = new GapHistory();
    this.laps = new LapLog();
    this.sectors = new SectorLog();
    this.grid = null; // { session, places: car -> class position on the grid }
    this.order = null; // cars from first to last while a race is on, null when the sim's own order holds
    this.finish = new Map(); // car -> { n, time } of the line that ended its race
    this.flagged = null; // { n, at } once the flag is out: the line that ends the race, and when the winner crossed it
    this.missing = new Map(); // cars not in the data -> since when
    this.clock = new CarClock();
    this.place = null; // where your car was a frame ago, by its own clock
    this.lapStart = null; // when it crossed the line, null while the lap it is on did not begin there
    this.against = null; // { delta, rate } to the reference lap
    this.incidents = 0;
    this.tows = new Map(); // car -> { sec }, null when the sim does not tell the time
    this.seen = new Map(); // where each car was a moment ago
    this.pushes = new Map(); // cars that have had push-to-pass in this session
    this.pushSeen = null; // when that was last looked at
    this.pressed = null; // { at, wait } of your press that has not worked yet
    this.buttonDown = false;
    this.lapsRun = null; // { leader, own }: laps the race had, once the flag is out
    this.recharge = new Recharge();
    this.fuel = new FuelTracker();
    this.fuelKept = 0; // laps of it already written down for the next session
    this.pits = new PitTracker();
    this.service = new PitOrder();
    this.wet = null; // { level, was, at }: how wet the track is, and what it was before
    this.lapTimes = [];
    this.lastLapTime = null;
    this.sessionNum = null;
    this.cache = null;
    this.greenAt = null;
    this.flags = new Map(); // flags already announced -> when last seen out
    this.news = null; // { name, at } of the latest new flag
    this.contextKey = null;
  }

  // ---- input ---------------------------------------------------------------

  update({ telemetry, session, sessionChanged }) {
    if (session && (sessionChanged || !this.info)) this.readSession(session);
    if (!telemetry || !this.info) return;
    const prev = this.t;
    this.t = telemetry;
    this.cache = null;

    if (telemetry.SessionNum !== this.sessionNum || (prev && telemetry.SessionTime < prev.SessionTime - 1)) {
      this.sessionNum = telemetry.SessionNum;
      this.progress.clear();
      this.gaps.clear();
      this.laps.clear();
      this.order = null;
      this.finish.clear();
      this.flagged = null;
      this.missing.clear();
      this.sectors.restart();
      this.clock = new CarClock();
      this.place = null;
      this.lapStart = null;
      this.against = null;
      this.pushes.clear();
      this.pressed = null;
      this.lapsRun = null;
      this.tows.clear();
      this.seen.clear();
      this.pits.restart();
      this.service.restart();
      this.wet = null;
      this.lapTimes = [];
      this.lastLapTime = telemetry.LapLastLapTime;
      this.greenAt = null;
      this.flags.clear();
      this.news = null;
    }
    if (sessionChanged || !prev || prev.SessionNum !== telemetry.SessionNum) this.readGrid();
    this.trackTows(prev);
    this.trackProgress();
    this.trackReference();
    if (prev && prev.SessionState === STATE.RACING && telemetry.SessionState === STATE.CHECKERED && this.progress.size) {
      this.flagged = { n: this.lastLine(), at: null };
      this.countLaps();
    }
    this.trackOrder();
    this.trackFlags(prev);
    this.trackPush();
    this.trackWet();
    this.service.update(telemetry);

    if (!telemetry.IsReplayPlaying) {
      this.trackPits();
      this.fuel.update({
        lap: telemetry.Lap, fuel: telemetry.FuelLevel, pct: telemetry.LapDistPct,
        onTrack: telemetry.IsOnTrack, onPitRoad: telemetry.OnPitRoad,
        caution: has(telemetry.SessionFlags, CAUTION),
      });
      if (this.fuel.laps.length !== this.fuelKept) { // a lap was measured: the next session begins knowing it
        this.fuelKept = this.fuel.laps.length;
        if (this.pitStore && this.fuelKept) this.pitStore.saveFuel(this.info.trackId, this.carKey, { usage: this.fuel.stats(5).avg, laps: this.fuelKept });
      }
      if (telemetry.LapLastLapTime > 0 && telemetry.LapLastLapTime !== this.lastLapTime) {
        this.lastLapTime = telemetry.LapLastLapTime;
        this.lapTimes.push(telemetry.LapLastLapTime);
        if (this.lapTimes.length > 5) this.lapTimes.shift();
      }
    }
  }

  readSession(s) {
    const w = s.WeekendInfo || {};
    this.oval = /oval|speedway/i.test(w.TrackType || '');
    const d = s.DriverInfo || {};
    const sessions = (s.SessionInfo && s.SessionInfo.Sessions) || [];
    const limit = w.WeekendOptions && w.WeekendOptions.IncidentLimit;
    // The telemetry forgets a driver who left the car; the results of the session keep the times.
    this.results = new Map(sessions.map((x) => [x.SessionNum, new Map((x.ResultsPositions || []).map((r) => [
      r.CarIdx, { best: pos(r.FastestTime), last: pos(r.LastTime), place: pos(r.Position), classPlace: r.ClassPosition + 1, laps: r.LapsComplete },
    ]))]));
    this.info = {
      trackId: w.TrackID,
      trackName: [w.TrackDisplayShortName || w.TrackDisplayName, w.TrackConfigName].filter(Boolean).join(' · '),
      trackLength: (parseFloat(w.TrackLength) || 5) * 1000,
      incidentLimit: typeof limit === 'number' ? limit : null,
      // The sim lists only the tires of the player's car; those of other cars are taken to be numbered alike.
      tires: tireKinds(d.DriverTires || []),
      pitLimit: speedLimit(w.TrackPitSpeedLimit),
      pitStall: typeof d.DriverPitTrkPct === 'number' ? d.DriverPitTrkPct : null,
      teamRacing: !!w.TeamRacing,
      driverCarIdx: d.DriverCarIdx,
      estLap: pos(d.DriverCarEstLapTime) || 90,
      tank: (d.DriverCarFuelMaxLtr || 0) * (d.DriverCarMaxFuelPct || 1),
      shift: {
        first: d.DriverCarSLFirstRPM, shift: d.DriverCarSLShiftRPM,
        last: d.DriverCarSLLastRPM, blink: d.DriverCarSLBlinkRPM, redline: d.DriverCarRedLine,
      },
      sessionTypes: new Map(sessions.map((x) => [x.SessionNum, x.SessionType])),
      grid: new Map(((s.QualifyResultsInfo && s.QualifyResultsInfo.Results) || []).map((r) => [r.CarIdx, r.Position + 1])), // from 0 here, unlike in the results
      qualified: new Map(((s.QualifyResultsInfo && s.QualifyResultsInfo.Results) || []).map((r) => [r.CarIdx, r.ClassPosition + 1])),
    };

    this.sectors.setStarts(((s.SplitTimeInfo && s.SplitTimeInfo.Sectors) || []).map((x) => Number(x.SectorStartPct)));

    this.drivers = new Map();
    for (const x of d.Drivers || []) {
      if (x.CarIsPaceCar || x.IsSpectator) continue;
      const [, lic, sr] = /^(\S+)\s+([\d.]+)/.exec(x.LicString || '') || [];
      this.drivers.set(x.CarIdx, {
        idx: x.CarIdx,
        name: String(x.UserName || x.TeamName || ''),
        number: String(x.CarNumber == null ? '' : x.CarNumber),
        car: String(x.CarScreenName || x.CarScreenNameShort || ''),
        brand: brandOf(x.CarScreenName, x.CarScreenNameShort, x.CarPath),
        smallBrand: /sf23/i.test(`${x.CarScreenName} ${x.CarPath}`), // Honda or Toyota on every row: less of it
        length: lengthOf(x.CarScreenName, x.CarScreenNameShort, x.CarPath),
        hasPush: PUSH_TO_PASS.test(`${x.CarScreenName} ${x.CarPath}`),
        pushResets: /super ?formula/i.test(`${x.CarScreenName} ${x.CarPath}`), // IndyCar has no wait
        classId: x.CarClassID,
        className: x.CarClassShortName || x.CarScreenNameShort || '',
        classColor: `#${(Number(x.CarClassColor) || 0xffffff).toString(16).padStart(6, '0')}`,
        classLap: pos(x.CarClassEstLapTime) || this.info.estLap,
        iRating: x.IRating || 0,
        lic: lic ? lic[0].toUpperCase() : '',
        sr: sr ? parseFloat(sr) : null,
      });
    }

    const car = (d.Drivers || []).find((x) => x.CarIdx === d.DriverCarIdx);
    const key = `${w.TrackID}/${car ? car.CarPath || car.CarScreenNameShort : ''}`;
    if (key !== this.contextKey) {
      this.contextKey = key;
      this.carKey = String(car ? car.CarPath || car.CarScreenNameShort || '' : '');
      this.fuel = new FuelTracker(this.pitStore ? this.pitStore.loadFuel(this.info.trackId, this.carKey) : null);
      this.fuelKept = 0;
      this.pits = new PitTracker(this.pitStore ? this.pitStore.load(this.info.trackId) : null);
      this.recharge = new Recharge(this.pitStore ? this.pitStore.loadPush(this.info.trackId) : null);
    }
  }

  /**
   * The sim gives the tow time of our car only. A rival is being towed when the
   * car goes from the track to its stall without driving there.
   */
  trackTows(prev) {
    const { t, tows, seen } = this;
    if (prev && t.SessionTime - prev.SessionTime > 2) seen.clear(); // a hole: anything may have happened
    const racing = this.isRace && t.SessionState === STATE.RACING;
    for (const d of this.drivers.values()) {
      const { idx } = d;
      const was = tows.has(idx);
      const surface = t.CarIdxTrackSurface ? t.CarIdxTrackSurface[idx] : -1;
      if (idx === t.PlayerCarIdx && t.PlayerCarTowTime !== undefined) {
        if (t.PlayerCarTowTime > 0) tows.set(idx, { sec: t.PlayerCarTowTime });
        else tows.delete(idx);
      } else {
        const pct = t.CarIdxLapDistPct ? t.CarIdxLapDistPct[idx] : -1;
        if (pct >= 0) {
          const onPit = !!(t.CarIdxOnPitRoad && t.CarIdxOnPitRoad[idx]);
          const last = seen.get(idx);
          if (last && racing && onPit && !last.onPit) {
            const jump = Math.abs(pctDiff(pct, last.pct)) * this.info.trackLength;
            if (surface === IN_STALL || jump > 30 + 150 * (t.SessionTime - last.time)) tows.set(idx, { sec: null });
          }
          seen.set(idx, { onPit, pct, time: t.SessionTime });
          if (was && surface !== IN_STALL && surface >= 0) tows.delete(idx); // driving again
        }
      }
      // The lap goes on from the stall, wherever the car had stopped.
      if (was && !tows.has(idx)) this.progress.delete(idx);
    }
  }

  trackProgress() {
    const { t } = this;
    const laps = t.CarIdxLap || [];
    const pcts = t.CarIdxLapDistPct || [];
    const incident = t.PlayerCarMyIncidentCount > this.incidents;
    this.incidents = t.PlayerCarMyIncidentCount || 0;
    const own = this.clock.update({ session: t.SessionTime, pct: t.LapDistPct, speed: t.Speed, trackLength: this.info.trackLength });
    for (const idx of this.drivers.keys()) {
      if (this.tows.has(idx) && this.progress.has(idx)) {
        // The move to the stall is not distance covered: hold the place where the car stopped.
        this.gaps.update(idx, this.progress.get(idx), t.SessionTime);
        continue;
      }
      const pct = pcts[idx];
      if (!(pct >= 0) || !(laps[idx] >= 0)) continue; // left the world: keep the last value
      let p = laps[idx] + pct;
      const last = this.progress.get(idx);
      if (last !== undefined) {
        // The lap counter and the distance do not wrap on exactly the same tick.
        const step = p - last;
        if (step < -0.5 && step > -1.05 && pct < 0.05) p += 1;
        else if (step > 0.5 && step < 1.05 && pct > 0.95) p -= 1;
      }
      this.progress.set(idx, p);
      this.gaps.update(idx, p, t.SessionTime);
      this.laps.update(idx, p, t.SessionTime);
      const spoiled = !!(t.CarIdxOnPitRoad && t.CarIdxOnPitRoad[idx]) || (t.CarIdxTrackSurface && t.CarIdxTrackSurface[idx] === 0)
        || (idx === t.PlayerCarIdx && incident);
      const { classId } = this.drivers.get(idx);
      if (idx === t.PlayerCarIdx) this.sectors.update(idx, classId, this.ownProgress(p), own, spoiled);
      else this.sectors.update(idx, classId, p, t.SessionTime, spoiled);
    }
  }

  /**
   * How far you are behind the reference lap, or ahead of it: the time your lap has taken up to here, less what
   * that lap took. Only a lap that began at the line can be held against it.
   */
  trackReference() {
    const { t, reference } = this;
    const now = this.clock.time;
    const on = !!t.IsOnTrack && t.LapDistPct >= 0 && !(t.PlayerCarTowTime > 0) && !t.IsReplayPlaying;
    const was = this.place;
    this.place = on ? { pct: t.LapDistPct, time: now, session: t.SessionTime } : null;
    if (!on || !was || t.SessionTime < was.session || t.SessionTime - was.session > 1) {
      this.lapStart = null;
      this.against = null;
      return;
    }
    const step = pctDiff(t.LapDistPct, was.pct);
    if (Math.abs(step) > 0.05 || (step < 0 && t.LapDistPct > was.pct)) this.lapStart = null; // moved by the sim, or back over the line
    else if (step > 0 && t.LapDistPct < was.pct) this.lapStart = was.time + ((now - was.time) * (1 - was.pct)) / (1 - was.pct + t.LapDistPct);
    if (this.lapStart === null || !reference) {
      this.against = null;
      return;
    }
    const at = t.LapDistPct * (reference.time.length - 1);
    const k = Math.min(reference.time.length - 2, Math.floor(at));
    const delta = now - this.lapStart - (reference.time[k] + (reference.time[k + 1] - reference.time[k]) * (at - k));
    const passed = now - was.time;
    // The change of a single frame flickers: it is taken over a few tenths of a second.
    const rate = this.against && passed > 0 ? this.against.rate + ((delta - this.against.delta) / passed - this.against.rate) * Math.min(1, passed / 0.3) : 0;
    this.against = { delta, rate };
  }

  /**
   * The line that ends the race for the leader. The sim shows the flag when the leader comes up to it, 11 seconds
   * early in a recorded race, so it is the next one, unless the leader has crossed one just now.
   */
  lastLine() {
    const lead = this.leadProgress();
    const [leader] = [...this.progress].find(([, p]) => p === lead);
    const mark = this.laps.mark(leader, 0);
    const n = Math.floor(lead);
    return mark && mark.n === n && this.t.SessionTime - mark.time < AWAY ? n : n + 1;
  }

  /** The race is over for the first car at the last line, and for each of the others when they next cross any. */
  trackFinish() {
    const { flagged, finish } = this;
    const marks = [...this.progress.keys()].filter((idx) => this.drivers.has(idx)).map((idx) => [idx, this.laps.mark(idx, this.drivers.get(idx).classLap)]);
    const done = marks.filter(([, m]) => m && m.n >= flagged.n);
    if (!done.length) return;
    const first = flagged.at === null;
    flagged.at = Math.min(...done.map(([, m]) => m.time)); // the winner may have been missing, and be told of later
    for (const [idx, m] of marks) if (m && !finish.has(idx) && m.time >= flagged.at) finish.set(idx, { n: m.n, time: m.time });
    if (first) this.countLaps();
  }

  /** Laps the race has for the leader and for the player, who may be some down. */
  countLaps() {
    const { PlayerCarIdx: me } = this.t;
    const leader = this.flagged.n - 1;
    const own = this.finish.has(me) ? this.finish.get(me).n - 1 : Math.ceil((this.progress.get(me) ?? Infinity) - 1);
    this.lapsRun = { leader, own: Math.min(leader, Math.max(0, own)) };
  }

  /**
   * Keeps the running order of a race. A car takes a place once it is clearly past: cars side by side are now one,
   * now the other a few inches ahead. One that is missing for a moment has not been passed by anybody.
   */
  trackOrder() {
    const { t, finish, missing } = this;
    const state = t.SessionState;
    // After the flag the order can only go on from what was seen before it.
    if (!this.isRace || state < STATE.RACING || state > STATE.CHECKERED || (state === STATE.CHECKERED && !(this.order && this.flagged))) {
      this.order = null;
      return;
    }
    const pcts = t.CarIdxLapDistPct || [];
    for (const idx of this.drivers.keys()) {
      if (pcts[idx] >= 0) missing.delete(idx);
      else if (!missing.has(idx)) missing.set(idx, t.SessionTime);
    }
    if (this.flagged) this.trackFinish();
    if (!this.order) {
      const { cars } = this.field(); // in the order of the sim: the grid, or the last crossing of the line
      if (!cars.every((c) => this.officialPlace(c) < Infinity)) cars.sort((a, b) => (b.progress ?? -1) - (a.progress ?? -1));
      this.order = cars.map((c) => c.idx);
      this.cache = null;
      this.laps.start(this.order);
    }
    const known = new Set(this.order);
    const cars = [...this.order.filter((idx) => this.drivers.has(idx)), ...[...this.drivers.keys()].filter((idx) => !known.has(idx))];
    const held = (idx) => known.has(idx) && !finish.has(idx) && this.isAway(idx);
    const order = [];
    for (const idx of cars) {
      if (held(idx)) continue;
      const past = order.findIndex((other) => this.isPast(idx, other));
      order.splice(past < 0 ? order.length : past, 0, idx);
    }
    cars.forEach((idx, i) => { if (held(idx)) order.splice(i, 0, idx); });
    this.order = order;
  }

  /** Whether a car has been missing from the data for only a moment. */
  isAway(idx) {
    return this.t.SessionTime - (this.missing.get(idx) ?? -Infinity) < AWAY;
  }

  /** Laps driven in the race: those after the finish do not count. */
  raced(idx) {
    const end = this.finish.get(idx);
    return end ? end.n : this.progress.get(idx) ?? null;
  }

  /** Whether car `a`, so far behind `b`, has got past it. */
  isPast(a, b) {
    const [x, y] = [this.finish.get(a), this.finish.get(b)];
    if (x && y) return x.n > y.n || (x.n === y.n && x.time < y.time);
    const ahead = ((this.raced(a) ?? -1) - (this.raced(b) ?? -1)) * this.info.trackLength;
    return ahead > CLEAR * this.drivers.get(a).length;
  }

  /** Laps driven by the player from the exact position; that in the arrays for all cars, `p`, only fills in for it. */
  ownProgress(p) {
    const { IsOnTrack, LapDistPct: pct } = this.t;
    return IsOnTrack && pct >= 0 && Math.abs(pctDiff(pct, p % 1)) < 0.02 ? Math.round(p - pct) + pct : p;
  }

  trackPits() {
    const { t, info, pits } = this;
    const pct = t.CarIdxLapDistPct || [];
    const onPit = t.CarIdxOnPitRoad || [];
    const est = t.CarIdxEstTime || [];
    const flags = t.CarIdxSessionFlags || [];
    // Of repairs the sim tells only our own.
    const forced = (idx) => has(flags[idx] || 0, PENALTY) || (idx === t.PlayerCarIdx && (has(t.SessionFlags, PENALTY) || t.PitRepairLeft > 0));
    const cars = [...this.drivers.values()].map((d) => ({
      idx: d.idx, pct: pct[d.idx], onPit: !!onPit[d.idx], est: est[d.idx] || 0, classId: d.classId, classLap: d.classLap,
      towed: this.tows.has(d.idx), forced: forced(d.idx),
    }));
    if (pits.update(t.SessionTime, cars, info.trackLength, this.isRace) && this.pitStore) {
      this.pitStore.save(info.trackId, { entry: pits.entry, exit: pits.exit });
    }
  }

  trackFlags(prev) {
    const green = 0x4 | 0x80000000;
    if (has(this.t.SessionFlags, green) && (!prev || !has(prev.SessionFlags, green))) {
      this.greenAt = this.t.SessionTime;
    }
    this.announceFlags();
  }

  /** Names of all flags that are out, the most important first. */
  flagsOut() {
    const { SessionFlags: bits, SessionState: state } = this.t;
    const names = new Set(FLAGS.filter(([b]) => has(bits, b)).map(([, name]) => name));
    // The sim keeps "one to green" set all through practice; it means something only behind the pace car.
    if (state !== 3 && !names.has('caution')) names.delete('oneToGreen');
    return [...names];
  }

  /** Several flags can be out at once, so each one is news in its own right, the most important first. */
  announceFlags() {
    const now = this.t.SessionTime;
    const out = this.flagsOut();
    for (const [name, seen] of this.flags) {
      if (out.includes(name)) this.flags.set(name, now);
      else if (now - seen > FLAG_GAP) this.flags.delete(name);
    }
    if (out.includes('caution')) this.flags.set('yellow', now); // the same thing said twice
    if (this.news && !out.includes(this.news.name)) this.news = null;

    const name = out.find((x) => !this.flags.has(x));
    if (!name) return;
    const { news } = this;
    if (news && now - news.at < FLAG_TURN && out.indexOf(news.name) < out.indexOf(name)) return; // its turn comes later
    this.news = { name, at: now };
    this.flags.set(name, now);
  }

  // ---- derived state -------------------------------------------------------

  get ready() {
    return !!(this.t && this.info);
  }

  get playerIdx() {
    const i = this.t.PlayerCarIdx;
    return i >= 0 ? i : this.info.driverCarIdx;
  }

  get sessionType() {
    return this.info.sessionTypes.get(this.t.SessionNum) || '';
  }

  /** Whether the session ends after a number of laps, and whether by the clock. Both can be. */
  get lapped() {
    return this.t.SessionLapsTotal > 0 && this.t.SessionLapsTotal < UNLIMITED_LAPS;
  }

  get timed() {
    return this.t.SessionTimeTotal > 0 && this.t.SessionTimeTotal < (this.lapped ? DAY : UNLIMITED_TIME);
  }

  /** The button is dead in qualifying. */
  get isQualifying() {
    return /qualif/i.test(this.sessionType);
  }

  get isRace() {
    return this.sessionType === 'Race';
  }

  /** All cars in running order, grouped rank included. Cached per telemetry frame. */
  /**
   * Until the leader finishes lap one the results of a race hold its grid. For a race joined
   * later there is only qualifying, which does not know who was sent to the back.
   */
  readGrid() {
    const { t } = this;
    const results = this.results.get(t.SessionNum);
    if (this.isRace && results && results.size && ![...results.values()].some((r) => r.laps > 0)) {
      this.grid = { session: t.SessionNum, places: new Map([...results].map(([idx, r]) => [idx, r.classPlace])) };
    } else if (!this.grid || this.grid.session !== t.SessionNum) this.grid = null;
  }

  /** Seconds a car has been standing on this visit to the pits, null while it has not stopped or nobody saw it come in. */
  pitStop(idx) {
    if (!this.isRace || this.t.SessionState < STATE.RACING) return null; // elsewhere cars just park there
    const visit = this.pits.visit(idx);
    return visit && visit.stopped >= 1 && visit.stopped < PARKED ? Math.floor(visit.stopped) : null;
  }

  /** Places won (+) or lost (-) in the class since the start by the car now `place`-th, null if there is no telling. */
  placesWon(idx, place) {
    if (!this.isRace || this.t.SessionState < STATE.RACING) return null;
    const start = (this.grid ? this.grid.places : this.info.qualified).get(idx);
    return start > 0 ? start - place : null;
  }

  /** The place the sim gives a car, or the one it qualified in. */
  officialPlace(c) {
    return c.official || (this.isRace && this.info.grid.get(c.idx)) || Infinity;
  }

  field() {
    if (this.cache) return this.cache;
    const { t } = this;
    const at = (name, idx) => (t[name] ? t[name][idx] : undefined);
    const results = this.results.get(t.SessionNum) || new Map();
    const shown = (idx, flag) => has(at('CarIdxSessionFlags', idx) || 0, flag) || (idx === this.playerIdx && has(t.SessionFlags, flag));
    const cars = [];
    for (const d of this.drivers.values()) {
      const pct = at('CarIdxLapDistPct', d.idx);
      const result = results.get(d.idx) || {};
      const best = pos(at('CarIdxBestLapTime', d.idx));
      cars.push({
        ...d,
        // For a frame at the line the sim may put a car a hair below zero: it is there all the same.
        pct: pct >= 0 ? pct : at('CarIdxTrackSurface', d.idx) >= 0 && this.progress.has(d.idx) ? this.progress.get(d.idx) % 1 : null,
        progress: this.progress.has(d.idx) ? this.progress.get(d.idx) : null,
        official: pos(at('CarIdxPosition', d.idx)) || (result.best || this.isRace ? result.place : null) || null,
        pit: !!at('CarIdxOnPitRoad', d.idx),
        stopped: this.pitStop(d.idx),
        off: at('CarIdxTrackSurface', d.idx) === 0,
        tire: (pct >= 0 && this.info.tires.get(at('CarIdxTireCompound', d.idx))) || null,
        tow: this.tows.get(d.idx) || null,
        cut: shown(d.idx, GIVE_BACK),
        flag: shown(d.idx, PENALTY) ? 'black' : shown(d.idx, MEATBALL) ? 'meatball' : null,
        est: at('CarIdxEstTime', d.idx) || 0,
        last: pos(at('CarIdxLastLapTime', d.idx)) || result.last || null,
        best: best && result.best ? Math.min(best, result.best) : best || result.best || null,
      });
    }

    const place = new Map((this.order || []).map((idx, i) => [idx, i]));
    const rank = (c) => place.get(c.idx) ?? this.officialPlace(c);
    cars.sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      return b.iRating - a.iRating;
    });

    const classes = new Map();
    cars.forEach((c, i) => {
      c.pos = i + 1;
      if (!classes.has(c.classId)) classes.set(c.classId, { id: c.classId, name: c.className, color: c.classColor, cars: [] });
      const g = classes.get(c.classId);
      g.cars.push(c);
      c.classPos = g.cars.length;
    });
    this.cache = { cars, classes: [...classes.values()], me: cars.find((c) => c.idx === this.playerIdx) || null };
    return this.cache;
  }

  /** Race gap of `behind` to `ahead`: { laps } or { sec }. */
  raceGap(ahead, behind) {
    if (ahead.progress === null || behind.progress === null) return null;
    const [x, y] = [this.finish.get(ahead.idx), this.finish.get(behind.idx)];
    if (x && y && x.n === y.n) return { sec: Math.max(0, y.time - x.time) };
    const d = this.raced(ahead.idx) - this.raced(behind.idx);
    if (d >= 1) return { laps: Math.floor(d) };
    const sec = this.gaps.gap(ahead.idx, behind.idx);
    return { sec: sec === null ? Math.max(0, d) * behind.classLap : sec };
  }

  playerLap() {
    return median(this.lapTimes) || pos(this.t.LapBestLapTime) || this.info.estLap;
  }

  /** Laps still to drive: by the player, or by the overall leader. */
  lapsToFinish(byLeader = false) {
    const { t } = this;
    if (!this.isRace) return null;
    const { cars, me } = this.field();
    const leader = cars[0];
    if (!me || !leader) return null;
    const who = byLeader ? leader : me;
    const leaderLap = leader.last || leader.best || leader.classLap;
    const { timed, lapped } = this;
    const remain = t.SessionState < STATE.RACING ? t.SessionTimeTotal : Math.max(0, t.SessionTimeRemain);
    // Lap N is the lap being driven, so N - 1 are complete.
    const done = (c) => Math.max(0, (c.progress ?? 1) - 1);
    return lapsToFinish({
      timeRemain: timed ? remain : null,
      lapsTotal: lapped ? t.SessionLapsTotal : null,
      leaderDone: done(leader),
      leaderLap,
      playerDone: done(who),
      playerLap: who === me ? this.playerLap() : leaderLap,
      playerIsLeader: leader === who,
    });
  }

  /** Forecast iRating change per car, races only. Follows the live order unless given another one. */
  iRatingDeltas(classes = null) {
    const f = this.field();
    if (!classes && f.deltas) return f.deltas;
    const deltas = new Map();
    if (this.isRace) {
      for (const g of classes || f.classes) {
        const rated = g.cars.filter((c) => c.iRating > 1); // AI drivers have none
        const d = iRatingDeltas(rated.map((c) => c.iRating));
        if (rated.length > 1) rated.forEach((c, i) => deltas.set(c.idx, d[i]));
      }
    }
    if (!classes) f.deltas = deltas;
    return deltas;
  }

  /** The classes as the tables show them: live, or in the order the cars last crossed the line. Alike in every table. */
  shownOrder(updates) {
    const f = this.field();
    // Before the start and after the finish the order is the sim's own: the grid, or the result.
    if (updates !== 'line' || !this.order) return f.classes;
    f.byLine ||= this.lineOrder(f.classes);
    return f.byLine;
  }

  /** The place of a car in its class, as the tables show it. */
  shownPlace(car, updates) {
    return this.shownOrder(updates).find((g) => g.id === car.classId).cars.indexOf(car) + 1;
  }

  /** The classes with their cars in the order they last crossed the line. */
  lineOrder(classes) {
    return classes.map((g) => {
      const marks = new Map(g.cars.map((c) => [c, this.finish.get(c.idx) || this.laps.standing(c.idx, c.classLap)]));
      // A car missing for a moment has crossed the line too if one behind it has.
      g.cars.forEach((c, i) => {
        if (!marks.get(c) || this.finish.has(c.idx) || !this.isAway(c.idx)) return;
        for (const other of g.cars.slice(i + 1)) {
          const [own, m] = [marks.get(c), marks.get(other)];
          if (m && (m.n > own.n || (own.lent && m.n === own.n && m.time <= own.time))) marks.set(c, { n: m.n, time: m.time - 1e-3, lent: true });
        }
      });
      const cars = [...g.cars].sort((x, y) => {
        const [a, b] = [marks.get(x), marks.get(y)];
        if (!a || !b) return (a ? 0 : 1) - (b ? 0 : 1);
        return b.n - a.n || a.time - b.time;
      });
      return { ...g, cars };
    });
  }

  /** The lap being driven and how many there will be: of the overall leader in a race, or the player's own. */
  lapCount(byLeader) {
    const { t } = this;
    const total = this.lapped ? t.SessionLapsTotal : null;
    let lap = Math.max(0, t.Lap || 0);
    let estimate = null;
    const at = byLeader ? this.leadProgress() : this.progress.get(t.PlayerCarIdx) ?? null; // lap 7 and a half is 7.5
    if (this.isRace && at !== null) {
      const toGo = this.lapsToFinish(byLeader);
      lap = Math.max(0, Math.floor(at));
      if (t.SessionState >= STATE.CHECKERED) estimate = this.lapsRun && this.lapsRun[byLeader ? 'leader' : 'own'];
      else if (toGo !== null) estimate = Math.round(Math.max(0, at - 1) + toGo);
    }
    const last = total || estimate;
    return { lap: last ? Math.min(lap, last) : lap, lapsTotal: total, lapsEstimate: estimate };
  }

  leadProgress() {
    return this.progress.size ? Math.max(...this.progress.values()) : null;
  }

  /** What panel headers and footers show. */
  meta(byLeader = true) {
    const { t, info } = this;
    const { me, cars, classes } = this.field();
    const mine = me && classes.find((g) => g.id === me.classId);
    const { timed } = this;
    return {
      type: this.sessionType,
      remain: timed ? Math.max(0, t.SessionTimeRemain) : null,
      total: timed ? t.SessionTimeTotal : null,
      ...this.lapCount(byLeader),
      drivers: cars.length, // of all classes, also those who are not on the track
      sof: mine ? strengthOfField(mine.cars.map((c) => c.iRating).filter((r) => r > 1)) : 0,
      trackTemp: t.TrackTempCrew,
      timeOfDay: t.SessionTimeOfDay ?? null,
      incidents: (info.teamRacing ? t.PlayerCarTeamIncidentCount : t.PlayerCarMyIncidentCount) || 0,
      incidentLimit: info.incidentLimit,
    };
  }

  // ---- views ---------------------------------------------------------------

  view(name, options) {
    if (!this.ready) return null;
    return this[`view_${name}`](options);
  }

  view_standings({ rows, otherRows, updates = 'live' }) {
    const { classes: live, me, cars } = this.field();
    const byLine = updates === 'line' && this.isRace;
    const classes = this.shownOrder(updates);
    const gapOf = (ahead, behind) => (byLine && !this.finish.has(ahead.idx) && this.laps.lineGap(ahead.idx, behind.idx)) || this.raceGap(ahead, behind);
    const mine = me ? classes.find((g) => g.id === me.classId) : classes[0];
    if (!mine) return { meta: this.meta(), groups: [] };

    const others = classes.filter((g) => g !== mine);
    let room = rows;
    const shown = new Map();
    for (const g of others) {
      const n = Math.min(otherRows, g.cars.length);
      if (n > 0 && room - n >= 5) {
        shown.set(g, g.cars.slice(0, n));
        room -= n;
      }
    }
    shown.set(mine, this.around(mine.cars, me, room));

    const deltas = this.iRatingDeltas(classes === live ? null : classes);
    const groups = classes.filter((g) => shown.has(g)).map((g) => {
      const leader = g.cars[0];
      const bests = g.cars.map((c) => c.best).filter(Boolean);
      const classBest = bests.length ? Math.min(...bests) : null;
      return {
        name: g.name,
        color: g.color,
        rows: shown.get(g).map((c) => {
          const place = g.cars.indexOf(c);
          const prev = g.cars[place - 1];
          let gap = null;
          let interval = null;
          if (this.isRace) {
            if (prev) {
              gap = gapOf(leader, c);
              interval = gapOf(prev, c);
            }
          } else if (prev && c.best) {
            // A better lap is told before the new order is: no gap is less than nothing.
            gap = leader.best ? { sec: Math.max(0, c.best - leader.best) } : null;
            interval = prev.best ? { sec: Math.max(0, c.best - prev.best) } : null;
          }
          return {
            idx: c.idx, pos: place + 1, number: c.number, name: c.name, brand: c.brand, smallBrand: c.smallBrand, lic: c.lic, sr: c.sr, iRating: c.iRating,
            delta: deltas.get(c.idx) ?? null,
            won: this.placesWon(c.idx, place + 1),
            tire: c.tire,
            gap, interval, last: c.last, best: c.best,
            // The last lap was their best. The times may come from two places, one of them rounded.
            improved: !!c.last && !!c.best && Math.abs(c.last - c.best) < 0.0005,
            // Another class laps at another pace: nothing to win there.
            gains: this.isRace && me && c !== me && g === mine ? this.laps.gains(me.idx, c.idx, 3) : null,
            fastest: classBest !== null && c.best === classBest,
            me: c === me, pit: c.pit, stopped: c.stopped, flag: c.flag, cut: c.cut, tow: c.tow, out: c.pct === null, push: this.pushToPass(c),
          };
        }),
      };
    });
    return { meta: this.meta(), groups, mixedTires: new Set(cars.map((c) => c.tire).filter(Boolean)).size > 1 };
  }

  /** Top three, then a window centred on the player. */
  around(cars, me, room) {
    if (cars.length <= room) return cars;
    const i = me ? cars.indexOf(me) : 0;
    const top = Math.min(3, room);
    const size = room - top;
    let from = Math.max(top, i - Math.floor(size / 2));
    from = Math.min(from, cars.length - size);
    return [...cars.slice(0, top), ...cars.slice(from, from + size)];
  }

  relativeCars() {
    const { cars, me } = this.field();
    if (!me || me.pct === null) return { me, list: [] };
    const lap = me.classLap;
    const list = [];
    for (const c of cars) {
      if (c === me || c.pct === null) continue;
      const d = pctDiff(c.pct, me.pct);
      // The sim's own estimate, as in its Relative box, and not our real pace: the user wants the two to agree.
      // EstTime is time from the line at that class's pace: rescale to ours, and count across the line if need be.
      let sec = c.est * (lap / c.classLap) - me.est;
      sec -= Math.round((sec - d * lap) / lap) * lap;
      if (!c.est || !me.est || Math.sign(sec) !== Math.sign(d)) sec = d * lap;
      const laps = this.isRace && c.progress !== null && me.progress !== null && !c.tow && !me.tow
        ? Math.round(c.progress - me.progress - d) : 0;
      list.push({ c, d, sec, laps });
    }
    return { me, list };
  }

  view_relative({ ahead, behind, updates = 'live' }) {
    const { me, list } = this.relativeCars();
    if (!me) return { meta: this.meta(false), ahead: [], me: null, behind: [] };
    const classes = this.shownOrder(updates);
    const deltas = this.iRatingDeltas(classes === this.field().classes ? null : classes);
    const row = ({ c, sec, laps }) => ({
      idx: c.idx, pos: this.shownPlace(c, updates), number: c.number, name: c.name, brand: c.brand, smallBrand: c.smallBrand, lic: c.lic, sr: c.sr, iRating: c.iRating,
      delta: deltas.get(c.idx) ?? null, color: c.classColor, sec, laps, pit: c.pit, stopped: c.stopped, flag: c.flag, cut: c.cut, off: c.off, tow: c.tow, push: this.pushToPass(c),
    });
    const front = list.filter((x) => x.d >= 0).sort((a, b) => a.d - b.d).slice(0, ahead).reverse();
    const back = list.filter((x) => x.d < 0).sort((a, b) => b.d - a.d).slice(0, behind);
    return {
      meta: this.meta(false),
      ahead: front.map(row),
      me: row({ c: me, sec: 0, laps: 0 }),
      behind: back.map(row),
    };
  }

  view_radar({ range }) {
    const { me, list } = this.relativeCars();
    const side = this.t.CarLeftRight || 0;
    return {
      time: this.t.SessionTime,
      blind: !side, // the sim is not looking out for cars, so nothing is known about our sides
      length: me ? me.length : 4.7,
      // Cars beside us: one, one on each side, or two on one side.
      left: side === 5 ? 2 : +(side === 2 || side === 4),
      right: side === 6 ? 2 : +(side === 3 || side === 4),
      // A car in the pits counts only when it has to be the one the sim means: beside us at the pit exit.
      cars: list
        .map((x) => ({ idx: x.c.idx, m: x.d * this.info.trackLength, length: x.c.length, pit: x.c.pit }))
        .filter((x) => Math.abs(x.m) <= Math.max(range, SPOTTED)),
    };
  }

  /** Metres to the pit entry, your box and the pit exit; null where unknown. */
  pitDistances() {
    const { t, info, pits } = this;
    const pct = t.LapDistPct;
    const metres = (to) => (to === null || !(pct >= 0) ? null : pctDiff(to, pct) * info.trackLength);
    const ahead = (to) => { // always forward, up to a whole lap
      const m = metres(to);
      return m === null ? null : m < 0 ? m + info.trackLength : m;
    };
    return { toEntry: ahead(pits.entry), toStall: metres(info.pitStall), toExit: ahead(pits.exit) };
  }

  view_pit({ stop }) {
    const { t, info, pits } = this;
    const { me } = this.field();
    const visit = me && pits.visit(me.idx);
    return {
      onPit: !!t.OnPitRoad,
      inStall: !!t.PlayerCarInPitStall,
      limiter: has(t.EngineWarnings || 0, PIT_LIMITER),
      speed: (t.Speed || 0) * 3.6,
      limit: info.pitLimit === null ? null : info.pitLimit * 3.6,
      ...this.pitDistances(),
      stopped: visit ? visit.stopped : null,
      repair: t.PitRepairLeft || 0,
      optRepair: t.PitOptRepairLeft || 0,
      pos: me ? me.classPos : null,
      forecast: this.pitForecast(stop),
    };
  }

  /** Seconds left and whether it is in use, straight from the sim. */
  readPush(d) {
    const { t } = this;
    const own = d.idx === t.PlayerCarIdx && t.P2P_Count !== undefined;
    const raw = own ? t.P2P_Count : t.CarIdxP2P_Count && t.CarIdxP2P_Count[d.idx];
    return {
      own, sec: pushToPassSeconds(raw),
      known: raw >= 0 && !(t.CarIdxTrackSurface && t.CarIdxTrackSurface[d.idx] === -1), // not while the car is out of the world
      status: !!(own ? t.P2P_Status : t.CarIdxP2P_Status && t.CarIdxP2P_Status[d.idx]),
    };
  }

  /**
   * The sim does not say when a car may push again, so time it from the release.
   * In the Super Formula it does not say either that a rival is pushing: only their time falls.
   */
  trackPush() {
    const { t } = this;
    if (this.isQualifying) return;
    const caution = has(t.SessionFlags, CAUTION);
    // Only a race has the wait, and only a car watched all the time tells how long it was.
    const learning = this.isRace && t.SessionState === STATE.RACING && !t.IsReplayPlaying;
    const missed = this.pushSeen === null || Math.abs(t.SessionTime - this.pushSeen) > 1;
    this.pushSeen = t.SessionTime;
    let learnt = false;
    for (const d of this.drivers.values()) {
      if (!d.hasPush) continue;
      const { own, known, sec, status } = this.readPush(d);
      if (!this.pushes.has(d.idx) && sec > 0) this.pushes.set(d.idx, { on: false, released: null, sec, fell: null, reports: own });
      const p = this.pushes.get(d.idx);
      if (p && (missed || !known)) p.watched = false;
      if (!p || !known) continue;
      if (status) p.reports = true;
      if (sec < p.sec && p.sec - sec <= 5) p.fell = t.SessionTime;
      p.sec = sec;
      const on = p.reports ? status : sec > 0 && p.fell !== null && t.SessionTime - p.fell < PUSH_STEP;
      if (!p.on && on && p.released !== null && p.watched && learning && d.pushResets) learnt = this.recharge.again(t.SessionTime - p.released, own) || learnt;
      if (p.on && !on) {
        p.released = p.reports ? t.SessionTime : p.fell;
        p.watched = true;
      }
      if (on || caution) p.released = null; // a caution resets the wait
      p.on = on;
      if (own) learnt = (learning && d.pushResets && this.pressRefused(p)) || learnt;
    }
    if (learnt && this.pitStore) this.pitStore.savePush(this.info.trackId, this.recharge);
  }

  /** Whether your press of the button did nothing because the system was still recharging, and that is news. */
  pressRefused(p) {
    const { t } = this;
    const down = !!t.PushToPass;
    const fresh = down && !this.buttonDown;
    this.buttonDown = down;
    if (p.on || p.released === null || t.OnPitRoad || !t.IsOnTrack || p.sec <= 0) this.pressed = null;
    else if (fresh && !this.pressed) this.pressed = { at: t.SessionTime, wait: t.SessionTime - p.released };
    else if (this.pressed && t.SessionTime - this.pressed.at > 0.5) { // it had time to start
      const { wait } = this.pressed;
      this.pressed = null;
      return this.recharge.refused(wait);
    }
    return false;
  }

  /**
   * { sec, on, ready } in a race, the only session where the time is limited.
   * `ready` goes from 0 to 1 while the system recharges.
   */
  pushToPass(d) {
    // Zero seconds mean used up only for a car that had some.
    const p = !this.isQualifying && this.pushes.get(d.idx);
    if (!p) return null;
    let ready = 1;
    if (d.pushResets && this.isRace) { // in testing and practice there is no wait
      if (has(this.t.SessionFlags, CAUTION)) ready = 0;
      else if (p.released !== null) ready = Math.min(1, (this.t.SessionTime - p.released) / this.recharge.seconds);
    }
    // Of a driver who left the car: what they had when last seen.
    return { sec: p.sec, on: p.on && this.readPush(d).known, ready, unlimited: p.sec >= 999 };
  }

  /** Class order at the moment we would be back at racing speed after a stop. */
  pitForecast(stop) {
    const { t, info, pits } = this;
    const { classes, me } = this.field();
    if (!me || !this.isRace || t.SessionState !== STATE.RACING || me.progress === null) return null;
    const lap = me.classLap;
    const loss = (planned) => pits.loss(me.classId, { stop: planned, classLap: lap, trackLength: info.trackLength, limit: info.pitLimit });
    const mine = loss(stop);
    const theirs = loss(0);
    const now = (c) => ({ idx: c.idx, pct: c.pct, est: c.est, classLap: lap, onPit: c.pit });
    const at = (c) => {
      if (c !== me && !c.pit) return c.progress;
      return c.progress - pits.toLose(now(c), (c === me ? mine : theirs).sec) / lap;
    };
    const order = classes.find((g) => g.id === me.classId).cars
      .filter((c) => c.progress !== null).map((c) => ({ c, p: at(c) })).sort((a, b) => b.p - a.p);
    const i = order.findIndex((x) => x.c === me);
    const next = (x) => {
      if (!x) return null;
      const d = Math.abs(x.p - order[i].p);
      return { name: x.c.name, ...(d >= 1 ? { laps: Math.floor(d) } : { sec: d * lap }) };
    };
    return { pos: i + 1, loss: mine.sec, sure: mine.sure, ahead: next(order[i - 1]), behind: next(order[i + 1]) };
  }

  view_fuel({ average, reserve }) {
    const { t } = this;
    const s = this.fuel.stats(average);
    const level = t.FuelLevel || 0;
    const { tank } = this.info;
    const toGo = this.lapsToFinish();
    const row = (usage) => {
      if (!usage) return { usage: null, laps: null, refuel: null, finish: null };
      const finish = toGo === null ? null : level - toGo * usage;
      return {
        usage,
        laps: level / usage,
        refuel: toGo === null ? null : Math.max(0, (toGo + reserve) * usage - level),
        finish: finish !== null && finish >= 0 ? finish : null,
      };
    };
    // With a stop to make: the laps to turn into the pits on, { first, last, stopNow }; { inPits } once the car is
    // there. The first of them is the one from which a full tank lasts to the finish with the margin asked for,
    // as the fuel to add counts it too.
    let pit = null;
    const w = s.avg && toGo !== null && tank && t.LapDistPct >= 0 ? pitWindow({ toGo: toGo + reserve, lapsLeft: level / s.avg, tankLaps: tank / s.avg }) : null;
    if (w && t.OnPitRoad) pit = { first: null, last: null, stopNow: false, inPits: true };
    else if (w) {
      // The way into the pits is where the lane was learnt to begin; at the line while it is not known.
      const into = this.pits.entry ?? 1;
      const ahead = into >= t.LapDistPct;
      const laps = pitLaps({ window: w, toEntry: into - t.LapDistPct + (ahead ? 0 : 1), dry: level / (s.max || s.avg), lap: t.Lap + (ahead ? 0 : 1) });
      pit = { first: laps.first, last: laps.last, stopNow: laps.now, inPits: false };
    }
    // What to do about it: stops, what to add, and whether saving a little would spare one.
    const lasts = s.avg ? { laps: level / s.avg, minutes: ((level / s.avg) * this.playerLap()) / 60 } : null;
    const plan = s.avg && toGo !== null ? { toGo, ...fuelPlan({ level, usage: s.avg, toGo, reserve, tank }) } : null;
    const live = t.IsReplayPlaying ? null : this.fuel.live(t.LapDistPct, level);
    return {
      level, tank, pct: t.FuelLevelPct || 0, race: this.isRace, laps: s.laps, remembered: !!s.remembered, imperial: t.DisplayUnits === 0, toGo,
      avg: row(s.avg), max: row(s.max), min: row(s.min), pit, lasts, plan,
      // The lap being driven: what it will have used at its end if it goes on as clean laps did from here; how much
      // more than those it has used so far (`delta`), and than a lap that saves what there is to save (`over`).
      lap: live && {
        used: live.used, delta: live.usual === null ? null : live.used - live.usual, projected: live.usual === null ? null : live.lap + live.used - live.usual,
        over: live.usual === null || !plan || !plan.save ? null : live.used - live.usual * (plan.save.target / s.avg),
      },
      log: this.fuel.laps.slice(-5).reverse().map((l) => ({ lap: l.lap, used: l.used, diff: l.used - s.avg })),
    };
  }

  /** `fuelSettings`: those of the Fuel Calculator, so that both say the same. */
  view_service({ fuelSettings = { average: 5, reserve: 0.5 } } = {}) {
    const { t, info } = this;
    if (t.PitSvFlags === undefined) return null;
    const { me } = this.field();
    const order = this.service.view(t);
    const { served } = this.service;
    const { toEntry, toStall } = this.pitDistances();
    const onPit = !!t.OnPitRoad;
    const usage = this.fuel.stats(fuelSettings.average).avg;
    const toGo = this.lapsToFinish();
    const level = served ? served.level : t.FuelLevel || 0; // it rises while the car is being filled
    const check = fuelCheck({
      level, usage, toGo, reserve: fuelSettings.reserve, order: order.fuel, tank: info.tank,
      toPit: onPit || info.pitStall === null || !(t.LapDistPct >= 0) ? 0 : (info.pitStall - t.LapDistPct + 1) % 1,
    });
    const damaged = !!me && me.flag === 'meatball';
    // Time to stop: the rest of the race fits in the tank, or this one runs dry.
    const due = !!check && check.need >= 0.05 && (!info.tank || toGo * usage <= info.tank || level < 2 * usage);
    const { tires } = info;
    return {
      ...order, onPit, inStall: !!t.PlayerCarInPitStall, toEntry, toStall, check, due: due || damaged,
      tire: tires.size > 1 ? tires.get(t.PitSvTireCompound) || null : null,
    };
  }

  trackWet() {
    const { t, wet } = this;
    if (!(t.TrackWetness > 0)) return; // 0 is unknown, and comes at the start of a session
    if (!wet) this.wet = { level: t.TrackWetness, was: null, at: null };
    else if (wet.level !== t.TrackWetness) this.wet = { level: t.TrackWetness, was: wet.level, at: t.SessionTime };
  }

  /** `wind.from`: where it comes from, clockwise from straight ahead of the car, in radians; null without a car. */
  view_weather() {
    const { t, wet } = this;
    const recent = wet && wet.was !== null && t.SessionTime - wet.at < WET_NEWS;
    return {
      wetness: wet ? wet.level : null, // 1 dry to 7
      trend: recent ? Math.sign(wet.level - wet.was) : 0,
      rain: t.Precipitation ?? null,
      wetTires: !!t.WeatherDeclaredWet,
      track: t.TrackTempCrew ?? null, air: t.AirTemp ?? null, humidity: t.RelativeHumidity ?? null,
      wind: t.WindVel === undefined ? null : { speed: t.WindVel, from: t.IsOnTrack && t.YawNorth !== undefined ? t.WindDir - t.YawNorth : null },
    };
  }

  view_inputs() {
    const { t } = this;
    return {
      throttle: t.Throttle || 0, brake: t.Brake || 0,
      clutch: t.Clutch === undefined ? 0 : 1 - t.Clutch, // iRacing: 1 = pedal released
      steer: t.SteeringWheelAngle || 0, abs: !!t.BrakeABSactive,
      gear: t.Gear, kmh: (t.Speed || 0) * 3.6,
    };
  }

  /** Sectors on this track, 0 while unknown. */
  get sectorCount() {
    return this.sectors.starts.length;
  }

  view_sectors(options) {
    const { me } = this.field();
    const view = me && this.sectors.view(me.idx, me.classId, this.clock.time, options);
    const best = pos(this.t.LapBestLapTime);
    const out = { sectors: [], optimal: null, ...view, best };
    // The best lap may be older than our timing: an optimal lap slower than that says nothing.
    if (best && out.optimal > best) out.optimal = null;
    return out;
  }

  /** `rate`: seconds lost per second, negative while gaining. */
  view_strip({ reference, span, simRange }) {
    const { t } = this;
    const scale = Number(span) || simRange[this.oval ? 'oval' : 'road']; // 'sim' is no number
    if (reference === 'lap' && this.reference) {
      const { against } = this;
      return { delta: against ? against.delta : null, rate: against ? against.rate : 0, span: scale, against: this.reference.name };
    }
    const key = DELTA[reference] || DELTA.session; // no saved lap for this track and car yet
    return t[`${key}_OK`] ? { delta: t[key], rate: t[`${key}_DD`] || 0, span: scale } : { delta: null, rate: 0, span: scale };
  }

  view_combo(options) {
    const { me } = this.field();
    return { ...this.view_dash(options), input: this.view_inputs(), push: me ? this.pushToPass(me) : null };
  }

  view_dash({ updates = 'live' } = {}) {
    const { t } = this;
    const { me } = this.field();
    return {
      gear: t.Gear, kmh: (t.Speed || 0) * 3.6, rpm: t.RPM || 0, shift: this.info.shift, pos: me ? this.shownPlace(me, updates) : null,
      bias: t.dcBrakeBias ?? null, tc: t.dcTractionControl ?? null, abs: t.dcABS ?? null,
      absActive: !!t.BrakeABSactive,
      drs: t.DRS_Status ?? null, // 1 = open in the next zone, 2 = now, 3 = is open
      battery: t.EnergyERSBatteryPct === undefined ? null : t.EnergyERSBatteryPct * 100,
      oil: pos(t.OilTemp), water: pos(t.WaterTemp), oilPressure: t.OilPress ?? null, fuel: t.FuelLevel ?? null, // °C, bar, litres
      trackTemp: t.TrackTempCrew ?? null, airTemp: t.AirTemp ?? null,
      warn: { water: has(t.EngineWarnings, HOT_WATER), oil: has(t.EngineWarnings, HOT_OIL), oilPressure: has(t.EngineWarnings, OIL_PRESSURE) },
    };
  }

  view_flags() {
    const { t } = this;
    let flag = this.flagsOut()[0] || null;
    // Green stays set for the whole stint; it is only news when it comes out.
    if (flag === 'green' && !(this.greenAt !== null && t.SessionTime - this.greenAt < 6)) flag = null;
    return { flag, news: this.news && { name: this.news.name, since: t.SessionTime - this.news.at } };
  }
}

module.exports = { Engine, VAR_NAMES };

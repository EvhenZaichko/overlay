'use strict';
// A made-up race that produces the same variables and session info as iRacing,
// so overlays can be arranged and tested without starting the sim.

const { GRIDS } = require('./demo-grids');

const CONTROL = [ // invented circuit, metres (east, north)
  [0, 0], [260, 20], [520, 60], [640, 170], [560, 290], [400, 300], [330, 400], [430, 520],
  [650, 560], [820, 660], [800, 830], [620, 880], [420, 800], [250, 690], [90, 740], [-80, 860],
  [-260, 800], [-300, 620], [-180, 480], [-60, 380], [-120, 240], [-300, 180], [-360, 60], [-200, -20],
];
const TRACK_LENGTH = 4630;
const N = 2000;
const G = 9.81;

function buildTrack() {
  const raw = [];
  const n = CONTROL.length;
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [-1, 0, 1, 2].map((k) => CONTROL[(i + k + n) % n]);
    for (let s = 0; s < 200; s++) {
      const t = s / 200;
      raw.push([0, 1].map((a) => 0.5 * (2 * p1[a] + (p2[a] - p0[a]) * t
        + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t * t
        + (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * t * t * t)));
    }
  }
  const cum = [0];
  for (let i = 1; i <= raw.length; i++) {
    const a = raw[i - 1];
    const b = raw[i % raw.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = cum[raw.length];
  const scale = TRACK_LENGTH / total;
  const pts = [];
  for (let i = 0, j = 0; i < N; i++) {
    const d = (i / N) * total;
    while (cum[j + 1] < d) j++;
    const k = (d - cum[j]) / (cum[j + 1] - cum[j]);
    const a = raw[j];
    const b = raw[(j + 1) % raw.length];
    pts.push([(a[0] + (b[0] - a[0]) * k) * scale, (a[1] + (b[1] - a[1]) * k) * scale]);
  }
  const ds = TRACK_LENGTH / N;
  const heading = pts.map((p, i) => {
    const q = pts[(i + 1) % N];
    return Math.atan2(q[0] - p[0], q[1] - p[1]);
  });
  const curve = pts.map((_, i) => {
    let d = heading[(i + 8) % N] - heading[(i - 8 + N) % N];
    d = Math.atan2(Math.sin(d), Math.cos(d));
    return d / (16 * ds);
  });
  const v = curve.map((k) => Math.min(74, Math.sqrt((1.7 * G) / Math.max(1e-5, Math.abs(k)))));
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < N; i++) {
      const u = v[i];
      const acc = 7.5 * (1 - (u / 80) ** 2) + 0.4;
      v[(i + 1) % N] = Math.min(v[(i + 1) % N], Math.sqrt(u * u + 2 * acc * ds));
    }
    for (let i = N - 1; i >= 0; i--) {
      const u = v[(i + 1) % N];
      v[i] = Math.min(v[i], Math.sqrt(u * u + 2 * 14 * ds));
    }
  }
  const time = [0];
  for (let i = 0; i < N; i++) time.push(time[i] + ds / ((v[i] + v[(i + 1) % N]) / 2));
  return { pts, heading, curve, v, time, lap: time[N], ds };
}

const FIRST = ['Marek', 'Tomas', 'Elena', 'Jonas', 'Pavlo', 'Lucia', 'Henrik', 'Sofia', 'Andriy', 'Matteo', 'Ines', 'Oskar'];
const LAST = ['Novak', 'Lindqvist', 'Moretti', 'Kovalenko', 'Brandt', 'Ferreira', 'Dubois', 'Sørensen', 'Shevchuk', 'Costa', 'Winter', 'Hale'];
const PLAYER = 13;
const RIVAL = 14;
const CRASHED = { idx: 12, lap: 15, pct: 0.42, wait: 5, tow: 70 }; // just ahead of the player, about 45 s after the demo opens
const CALLED_IN = { 11: 0x10000, 15: 0x100000 }; // a penalty and a damaged car, until they have stopped
const RACE_SECONDS = 45 * 60;
const START_AT = 14 * 60;
const PIT = { entry: 0.955, exit: 0.045, limit: 60 / 3.6 };
const PLAYER_PIT_LAP = 15; // soon after the demo opens: the app starts it several laps in
const STINT = 14; // laps between stops
const cutting = (c) => (c.idx === RIVAL || c.idx === 10) && c.pct > 0.3 && c.pct < 0.42; // off the track, then slows down
const inLane = (pct) => pct >= PIT.entry || pct < PIT.exit;

function rng(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

/** Rivals' push-to-pass comes from the sim as float bits in an int. */
const floatBits = (v) => new Int32Array(new Float32Array([v]).buffer)[0];

class DemoSource {
  /** `cars`: a key of GRIDS. */
  constructor({ step = null, cars = 'gt3' } = {}) {
    this.grid = GRIDS[cars];
    this.classes = this.grid.classes;
    this.tires = this.grid.tires || ['Hard', 'Wet'];
    const wets = this.tires.indexOf('Wet');
    this.dry = this.tires.filter((kind) => kind !== 'Wet').length;
    this.step = step; // fixed time step in seconds for tests; null = real time
    this.track = buildTrack();
    const rand = rng(77);
    this.cars = [];
    for (const cls of this.classes) {
      for (let i = 0; i < cls.count; i++) {
        const idx = this.cars.length;
        const iRating = Math.round(4600 - i * 165 + (rand() - 0.5) * 700);
        this.cars.push({
          idx,
          cls,
          car: cls.cars[i % cls.cars.length],
          name: idx === PLAYER ? 'You' : `${FIRST[(idx * 5) % 12]} ${LAST[(idx * 7 + (idx > 11 ? 3 : 0)) % 12]}`,
          number: String(idx === PLAYER ? 27 : 2 + idx * 4),
          iRating,
          lic: ['A', 'A', 'B', 'A', 'C', 'B'][idx % 6],
          sr: 1.5 + rand() * 3.4,
          pace: cls.pace * (1 + i * 0.0011 + rand() * 0.0015),
          phase: rand() * 6.28,
          pitLap: idx === PLAYER ? PLAYER_PIT_LAP : 10 + Math.floor(rand() * 11),
          stall: (0.975 + idx * 0.0016) % 1,
          stop: 19 + rand() * 9,
          hold: 0,
          flag: CALLED_IN[idx] || 0,
          // Where there is a choice of slicks everybody makes their own; elsewhere the track has dried and wets go at the next stop.
          tire: this.dry > 1 ? idx % this.dry : wets > 0 && idx % 4 === 2 && idx !== RIVAL ? wets : 0,
          crash: idx === CRASHED.idx ? 'ahead' : null, // then 'off' at the scene, 'done' once towed
          push: cls.push || 0,
          pushOn: false,
          pushAt: START_AT + 20 + rand() * 90, // next press or release
          pushUse: 9 + (idx % 5) * 5,
          pit: false,
          t: 0,
          best: 0,
          last: 0,
          lapStart: 0,
        });
      }
    }
    this.time = START_AT;
    for (const c of this.cars) {
      c.lapTime = this.track.lap * c.pace;
      c.t = START_AT - c.idx * 0.7;
      const lap = Math.floor(c.t / c.lapTime);
      c.lapStart = START_AT - (c.t - lap * c.lapTime);
      c.best = c.lapTime * 1.004; // soon beaten by a lap that was really driven
      c.last = c.lapTime * 1.002;
      c.lap = lap;
    }
    this.fuel = 38;
    this.swing = START_AT;
    this.fuelPerLap = 2.86;
    this.lastWall = null;
    this.sent = false;
    this.playerLast = this.cars[PLAYER].last;
  }

  close() {}

  /** Lap fraction reached after `x` (0..1) of the lap time. */
  pctAt(x) {
    const t = x * this.track.lap;
    let lo = 0;
    let hi = N;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (this.track.time[m] <= t) lo = m;
      else hi = m;
    }
    return (lo + (t - this.track.time[lo]) / (this.track.time[lo + 1] - this.track.time[lo])) / N;
  }

  advance(dt) {
    this.time += dt;
    for (const c of this.cars) {
      if (c.pushOn) c.push = Math.max(0, c.push - dt);
      if (this.time >= c.pushAt || c.push === 0) {
        c.pushOn = !c.pushOn && c.push > 0;
        c.pushAt = this.time + (c.pushOn ? c.pushUse : 100 + c.phase * 8);
      }
      if (c.hold > 0) {
        c.hold -= dt;
        if (c.hold <= 0 && c.pit) c.flag = 0;
        if (c.hold <= 0 && c.pit) c.tire = this.dry > 1 ? (c.tire + 1) % this.dry : 0;
        if (c.hold <= 0 && c.crash === 'off') { // the sim lifts the car into its stall
          c.crash = 'done';
          c.pit = true;
          c.hold = CRASHED.tow;
          c.t = (c.lap + this.track.time[Math.floor(c.stall * N)] / this.track.lap) * c.lapTime;
        }
        continue;
      }
      // In the pit lane the clock along the lap runs slower: speed limit over racing speed.
      const lane = c.pit ? PIT.limit / this.track.v[Math.min(N - 1, Math.floor(c.pct * N))] : 1;
      const form = c.idx === PLAYER ? 0.009 * Math.sin(this.time / 6.1) : 0; // no two sectors alike
      if (c.idx !== RIVAL) c.t += dt * lane * (1 + form + 0.004 * Math.sin(this.time / 40 + c.phase));
    }
    const me = this.cars[PLAYER];
    const rival = this.cars[RIVAL];
    if (!me.pit) this.swing += dt; // the rival follows the player through the pits
    // Same clock as the player, plus a slow swing from just behind to alongside.
    const swing = Math.max(-1.4, Math.min(1.4, 0.55 + 1.1 * Math.sin(this.swing / 11)));
    rival.t = (me.t / me.lapTime) * rival.lapTime - swing;

    for (const c of this.cars) {
      const lap = Math.floor(c.t / c.lapTime);
      const x = c.t / c.lapTime - lap;
      if (lap > c.lap) {
        const start = this.time - x * c.lapTime; // between two frames
        c.last = start - c.lapStart;
        if (c.last < c.best) c.best = c.last;
        c.lapStart = start;
        c.lap = lap;
      }
      const before = c.pct;
      c.pct = this.pctAt(x);
      if (c.idx === RIVAL) {
        c.pit = me.pit && inLane(c.pct);
        continue;
      }
      if (c.crash === 'ahead' && lap === CRASHED.lap && c.pct > CRASHED.pct && c.pct < 0.9) {
        c.crash = 'off';
        c.hold = CRASHED.wait;
      }
      if (lap === c.pitLap && inLane(c.pct) && c.pct > 0.5) c.pit = true;
      if (c.pit && !inLane(c.pct)) {
        c.pit = false;
        c.pitLap += STINT;
      }
      const past = (p) => (p - c.stall + 1.5) % 1 >= 0.5;
      if (c.pit && before !== undefined && !past(before) && past(c.pct)) c.hold = c.stop;
    }
    if (me.hold > 0) this.fuel = Math.min(45, this.fuel + 2.6 * dt);
    else this.fuel = Math.max(0, this.fuel - (dt / me.lapTime) * this.fuelPerLap * (1 + 0.12 * Math.sin(this.time / 37)));
  }

  poll() {
    let dt = this.step;
    if (dt === null) {
      const now = performance.now();
      dt = this.lastWall === null ? 1 / 60 : Math.min(0.25, (now - this.lastWall) / 1000);
      this.lastWall = now;
    }
    this.advance(dt);
    const sessionChanged = !this.sent;
    this.sent = true;
    if (sessionChanged) this.session = this.buildSession();
    return { fresh: true, telemetry: this.telemetry(), session: this.session, sessionChanged };
  }

  telemetry() {
    const { track } = this;
    const me = this.cars[PLAYER];
    const i = Math.min(N - 1, Math.floor(me.pct * N));
    const v = me.hold > 0 ? 0 : me.pit ? PIT.limit * (0.975 + 0.015 * Math.sin(this.time * 2)) : track.v[i];
    const next = track.v[(i + 4) % N];
    const accel = me.pit ? 0 : (next * next - v * v) / (8 * track.ds);
    const wave = Math.sin(this.time * 7) * 0.02;
    const throttle = accel > -0.6 ? Math.min(1, Math.max(0, 0.35 + accel / 5 + wave)) : 0;
    const brake = accel < -0.6 ? Math.min(1, -accel / 14 + wave) : 0;
    const ratios = [0, 21, 30, 40, 50, 61, 76];
    let gear = 1;
    while (gear < 6 && v > ratios[gear] * 0.965) gear++;
    const rpm = Math.max(1900, 7600 * (v / ratios[gear]));

    const byIdx = (fn, empty) => {
      const a = new Array(64).fill(empty);
      for (const c of this.cars) a[c.idx] = fn(c);
      return a;
    };
    const order = [...this.cars].sort((a, b) => b.lap + b.pct - (a.lap + a.pct));
    const pos = new Map(order.map((c, k) => [c.idx, k + 1]));
    const classPos = new Map();
    for (const cls of this.classes) order.filter((c) => c.cls === cls).forEach((c, k) => classPos.set(c.idx, k + 1));

    let left = false;
    let right = false;
    for (const c of this.cars) {
      if (c === me || c.pit) continue;
      const d = (((c.pct - me.pct + 1.5) % 1) - 0.5) * TRACK_LENGTH;
      if (Math.abs(d) < 6.5) (c.idx % 2 ? (right = true) : (left = true));
    }
    const flagPhase = this.time % 100;
    let flags = 0x4;
    if (flagPhase > 30 && flagPhase < 37) flags = 0x24;
    else if (flagPhase > 65 && flagPhase < 72) flags = 0x8;

    const delta = 0.32 * Math.sin(this.time / 13) + 0.08 * Math.sin(this.time / 3.1);
    const rate = (0.32 / 13) * Math.cos(this.time / 13) + (0.08 / 3.1) * Math.cos(this.time / 3.1);
    return {
      SessionTime: this.time, SessionNum: 0, SessionState: 4, SessionFlags: flags,
      SessionTimeRemain: Math.max(0, RACE_SECONDS - this.time), SessionTimeTotal: RACE_SECONDS,
      SessionLapsTotal: 32767, SessionLapsRemainEx: 32767,
      SessionTimeOfDay: 14 * 3600 + this.time,
      IsOnTrack: true, IsReplayPlaying: false, OnPitRoad: me.pit, EngineWarnings: me.pit ? 0x10 : 0, PlayerCarInPitStall: me.hold > 0, PlayerCarTowTime: 0, PitRepairLeft: 0, PitOptRepairLeft: 0, PlayerCarIdx: PLAYER, PlayerTrackSurface: 3,
      PlayerCarMyIncidentCount: 4, PlayerCarTeamIncidentCount: 4,
      Speed: v, RPM: rpm, Gear: gear, Throttle: throttle, Brake: brake, Clutch: 1,
      SteeringWheelAngle: -track.curve[i] * 45, BrakeABSactive: brake > 0.92 && this.grid.has.includes('abs'),
      VelocityX: v, VelocityY: 0, YawNorth: track.heading[i],
      FuelLevel: this.fuel, FuelLevelPct: this.fuel / 104,
      Lap: me.lap + 1, LapDistPct: me.pct,
      LapCurrentLapTime: this.time - me.lapStart, LapLastLapTime: me.last, LapBestLapTime: me.best,
      LapDeltaToBestLap: delta, LapDeltaToBestLap_OK: true,
      LapDeltaToSessionBestLap: delta + 0.21, LapDeltaToSessionBestLap_OK: true,
      LapDeltaToOptimalLap: delta + 0.12, LapDeltaToOptimalLap_OK: true,
      LapDeltaToSessionOptimalLap: delta + 0.3, LapDeltaToSessionOptimalLap_OK: true, LapDeltaToSessionOptimalLap_DD: rate,
      LapDeltaToSessionLastlLap: delta - 0.35, LapDeltaToSessionLastlLap_OK: true, LapDeltaToSessionLastlLap_DD: rate,
      LapDeltaToBestLap_DD: rate, LapDeltaToSessionBestLap_DD: rate, LapDeltaToOptimalLap_DD: rate,
      AirTemp: 22.4, OilTemp: 96 + 3 * Math.sin(this.time / 21), WaterTemp: 84 + 2 * Math.sin(this.time / 17), OilPress: 2.2 + rpm / 3200, TrackTempCrew: 31.8, ...this.weather(), RelativeHumidity: 0.46,
      WindVel: 2.7 + 0.8 * Math.sin(this.time / 11), WindDir: 0.9, ...this.pitOrder(me),
      CarLeftRight: left && right ? 4 : left ? 2 : right ? 3 : 1,
      dcBrakeBias: 54.2 + [0, 0.4, 0.8, 0.4][Math.floor(this.time / 15) % 4], ...this.equipment(me, brake),
      CarIdxLap: byIdx((c) => c.lap + 1, -1),
      CarIdxLapDistPct: byIdx((c) => c.pct, -1),
      CarIdxPosition: byIdx((c) => pos.get(c.idx), 0),
      CarIdxClassPosition: byIdx((c) => classPos.get(c.idx), 0),
      CarIdxEstTime: byIdx((c) => (c.t / c.lapTime - c.lap) * this.track.lap * c.cls.pace, 0),
      P2P_Count: Math.ceil(me.push), P2P_Status: me.pushOn,
      // As seen in a real race: rivals' time comes in whole seconds, and their status never says they push.
      CarIdxP2P_Count: byIdx((c) => (c === me ? Math.ceil(c.push) : floatBits(Math.ceil(c.push) / 10)), 0),
      CarIdxP2P_Status: byIdx((c) => c === me && c.pushOn, false),
      CarIdxSessionFlags: byIdx((c) => (cutting(c) ? 0x80000 : 0) | c.flag | 0x40000, 0),
      CarIdxTireCompound: byIdx((c) => c.tire, -1),
      CarIdxOnPitRoad: byIdx((c) => c.pit, false),
      CarIdxTrackSurface: byIdx((c) => (c.crash === 'off' || (cutting(c) && c.pct < 0.32) ? 0 : c.hold > 0 ? 1 : c.pit ? 2 : 3), -1),
      CarIdxLastLapTime: byIdx((c) => c.last, -1),
      CarIdxBestLapTime: byIdx((c) => c.best, -1),
    };
  }

  /** Showers: the track gets wet slower than the rain comes, and dries later than it goes. */
  weather() {
    const rain = Math.max(0, Math.sin(this.time / 40)) * 0.3;
    const wetness = 1 + Math.round(1.5 + 1.5 * Math.sin(this.time / 40 - 0.9));
    return { Precipitation: rain, TrackWetness: wetness, WeatherDeclaredWet: wetness > 2 };
  }

  /** The order is carried out tire by tire while the car stands, and stays empty until it has left the pits. */
  pitOrder(me) {
    const long = Math.floor(this.time / 45) % 2 === 0;
    const all = long ? 0x7f : 0x1f;
    if (me.hold > 0) this.served = true;
    else if (!me.pit) this.served = false;
    const steps = [0x40, 0x20, 0x1, 0x2, 0x4, 0x8, 0x10];
    const done = me.hold > 0 ? Math.floor((1 - me.hold / me.stop) * (steps.length + 1)) : this.served ? steps.length : 0;
    const PitSvFlags = steps.slice(done).reduce((a, b) => a | b, 0) & all;
    const kpa = { PitSvLFP: 170, PitSvRFP: 170, PitSvLRP: 170, PitSvRRP: 170 };
    return { PitSvFlags, PitSvFuel: long || me.pit ? 27 : 20, PitSvTireCompound: 0, dpFuelAutoFillActive: 0, PlayerCarPitSvStatus: me.hold > 0 ? (PitSvFlags ? 1 : 2) : 0, ...kpa };
  }

  /** What only some cars have; the others do not report it at all, as in the sim. */
  equipment(me, brake) {
    const all = {
      tc: { dcTractionControl: 4 + (Math.floor(this.time / 25) % 2) },
      abs: { dcABS: 5 },
      battery: { EnergyERSBatteryPct: 0.5 + 0.4 * Math.sin(this.time / 9) },
      // The zone is the straight after the line: announced at the end of the lap, open until the driver brakes.
      drs: { DRS_Status: me.pct > 0.93 ? 1 : me.pct < 0.015 ? 2 : me.pct < 0.12 && !brake ? 3 : 0 },
    };
    return Object.assign({}, ...this.grid.has.map((k) => all[k]));
  }

  /** The order they started in, not the one they run in. */
  qualifying() {
    const inClass = new Map();
    return this.cars.map((c) => ({ c, key: c.idx + 1.4 * (((c.idx * 7) % 5) - 2) })).sort((a, b) => a.key - b.key).map(({ c }, i) => {
      const n = inClass.get(c.cls) || 0;
      inClass.set(c.cls, n + 1);
      return { Position: i, ClassPosition: n, CarIdx: c.idx, FastestLap: 2, FastestTime: +(c.lapTime * 0.995).toFixed(4) };
    });
  }

  buildSession() {
    return {
      WeekendInfo: {
        TrackID: 'demo', TrackDisplayName: 'Demo circuit', TrackDisplayShortName: 'Demo', TrackConfigName: '',
        TrackLength: `${TRACK_LENGTH / 1000} km`, TeamRacing: 0, Official: 1, TrackPitSpeedLimit: '60.00 kph',
        WeekendOptions: { IncidentLimit: 17 },
      },
      SessionInfo: { Sessions: [{ SessionNum: 0, SessionType: 'Race', SessionName: 'RACE', SessionLaps: 'unlimited' }] },
      QualifyResultsInfo: { Results: this.qualifying() },
      SplitTimeInfo: { Sectors: [0, 0.27, 0.52, 0.78].map((v, k) => ({ SectorNum: k, SectorStartPct: v })) },
      DriverInfo: {
        DriverTires: this.tires.map((kind, k) => ({ TireIndex: k, TireCompoundType: kind })),
        DriverCarIdx: PLAYER, DriverPitTrkPct: this.cars[PLAYER].stall, DriverCarFuelMaxLtr: 104, DriverCarMaxFuelPct: 1, DriverCarEstLapTime: this.track.lap,
        DriverCarRedLine: 7700, DriverCarSLFirstRPM: 6300, DriverCarSLShiftRPM: 7250,
        DriverCarSLLastRPM: 7100, DriverCarSLBlinkRPM: 7450,
        Drivers: this.cars.map((c) => ({
          CarIdx: c.idx, UserName: c.name, TeamName: c.name, CarNumber: c.number,
          CarClassID: c.cls.id, CarClassShortName: c.cls.name, CarClassColor: c.cls.color,
          CarClassEstLapTime: this.track.lap * c.cls.pace, CarScreenName: c.car, CarScreenNameShort: c.car,
          IRating: c.iRating, LicString: `${c.lic} ${c.sr.toFixed(2)}`, CarIsPaceCar: 0, IsSpectator: 0,
        })),
      },
    };
  }
}

module.exports = { DemoSource };

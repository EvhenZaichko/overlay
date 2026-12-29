'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DemoSource } = require('../src/main/demo');
const { Engine } = require('../src/main/engine');

const LAP = 100; // seconds
const HZ = 20;
const base = new DemoSource({ step: 1 / 20, cars: 'sf23' }).poll();
const N = base.session.DriverInfo.Drivers.length;
const ME = base.session.DriverInfo.DriverCarIdx;
const METRE = 1 / (parseFloat(base.session.WeekendInfo.TrackLength) * 1000);

/** A race of cars of one class. `where(idx, time)`: laps driven, or null while the car is not in the data. */
class Race {
  constructor(where) {
    this.where = where;
    this.e = new Engine();
    this.time = 0;
    this.state = 4;
    const table = [...Array(N).keys()].map((idx) => ({ Position: idx + 1, ClassPosition: idx, CarIdx: idx, FastestTime: -1, LastTime: -1, LapsComplete: 0 }));
    this.session = { ...base.session, SessionInfo: { Sessions: [{ SessionNum: 0, SessionType: 'Race', ResultsPositions: table }] } };
  }

  /** Runs until `time`, calling `each` after every frame. */
  to(time, each = () => {}) {
    for (; this.time < time; this.time += 1 / HZ) {
      const at = Array.from({ length: 64 }, (_, i) => (i < N ? this.where(i, this.time) : null));
      const by = (fn, none) => at.map((p, i) => (p === null ? none : fn(p, i)));
      const telemetry = {
        ...base.telemetry, SessionNum: 0, SessionTime: this.time, SessionState: this.state, PlayerCarIdx: ME, PlayerCarTowTime: 0,
        CarIdxLap: by(Math.floor, -1), CarIdxLapDistPct: by((p) => p % 1, -1), CarIdxTrackSurface: by(() => 3, -1),
        CarIdxPosition: at.map((_, i) => (i < N ? i + 1 : 0)), CarIdxOnPitRoad: at.map(() => false), // the sim's places never change here
      };
      telemetry.LapDistPct = telemetry.CarIdxLapDistPct[ME];
      this.e.update({ telemetry, session: this.session, sessionChanged: this.time === 0 });
      each(this.time);
    }
  }

  standings(updates = 'live') {
    return this.e.view('standings', { rows: 40, otherRows: 0, updates }).groups[0].rows;
  }

  place(idx, updates) {
    return this.standings(updates).find((r) => r.idx === idx).pos;
  }
}
/** Cars one second apart, the first one first; `change` moves some of them. */
const line = (change = () => 0) => (idx, time) => {
  const by = change(idx, time);
  return by === null ? null : 1.5 + (time - idx) / LAP + by;
};
const places = (race, idx, until, updates) => {
  const seen = [];
  race.to(until, () => { const p = race.place(idx, updates); if (seen.at(-1) !== p) seen.push(p); });
  return seen;
};

test('cars side by side keep their places until one is clearly past', () => {
  // Car 3 comes up to car 2 and stays beside it, now a metre ahead and now a metre behind; then it goes by.
  const beside = (idx, t) => (idx !== 3 || t < 5 ? 0 : 1 / LAP + (t < 20 ? Math.sin(t * 3) : 6) * METRE);
  const race = new Race(line(beside));
  assert.deepEqual(places(race, 3, 19.9), [4]);
  assert.deepEqual(places(race, 3, 25), [4, 3]);
});

test('a car missing for a moment has not been passed', () => {
  const race = new Race(line((idx, t) => (idx === 2 && t > 5 && t < 9 ? null : 0)));
  assert.deepEqual(places(race, 3, 20), [4]);
  const gone = new Race(line((idx, t) => (idx === 2 && t > 5 ? null : 0)));
  assert.deepEqual(places(gone, 3, 12), [4, 3], 'but one that is gone for good has');
});

test('a place won on the last lap stays won when the leader takes the flag', () => {
  // Car 5 passes car 4 just before the leader finishes at 50 s, and again after having finished itself.
  const race = new Race(line((idx, t) => (idx === 5 && t > 45 ? 1.5 / LAP : idx === 4 && t > 60 ? 5 / LAP : 0)));
  race.to(50.1);
  assert.equal(race.place(5), 5);
  race.state = 5;
  assert.deepEqual(places(race, 5, 80), [5], 'neither the flag nor the lap after it changes that');
  assert.deepEqual(race.standings().map((r) => r.idx).slice(3, 6), [3, 5, 4]);
  assert.deepEqual(race.standings('line').map((r) => r.idx).slice(3, 6), [3, 5, 4]);
  const { gap, interval } = race.standings().find((r) => r.idx === 4);
  assert.ok(Math.abs(gap.sec - 4) < 0.1 && Math.abs(interval.sec - 0.5) < 0.1, 'gaps are those of the finish');
});

test('by the line: a crossing nobody saw does not move a car up and down', () => {
  // Real cars do not drive all parts of a lap at the pace of its average.
  const wavy = (t) => 0.03 * Math.sin(t / 4);
  const race = new Race((idx, t) => (idx === 2 && t > 49 && t < 53 ? null : line()(idx, t) + wavy(t - idx)));
  race.to(45);
  assert.deepEqual(places(race, 3, 140, 'line'), [4]);
});

test('Standings, Relative and the dash tell the same places', () => {
  const race = new Race(line((idx, t) => (idx === ME && t > 5 ? 2.5 / LAP : 0)));
  race.to(20);
  const told = (updates) => {
    const v = race.e.view('relative', { ahead: 8, behind: 8, updates });
    for (const r of [...v.ahead, v.me, ...v.behind]) assert.equal(r.pos, race.place(r.idx, updates), `${r.name}, ${updates}`);
    assert.equal(race.e.view('dash', { updates }).pos, v.me.pos);
    return v.me.pos;
  };
  assert.equal(told('live'), told('line') - 2);
});

test('whoever crosses the line while the data stops has finished as well', () => {
  // Laps of 50 s. The leader finishes at 25 s and soon leaves; the others drive one more lap to cool down.
  const race = new Race((idx, t) => (idx === 0 && t > 35 ? null : 1.5 + (t - idx) / 50));
  race.to(25.1);
  race.time = 27.9; // nothing came for a while: the flag is out, and cars 1 and 2 have crossed the line
  race.state = 5;
  assert.deepEqual(places(race, 1, 90), [2]);
  assert.deepEqual(race.standings().slice(0, 4).map((r) => r.idx), [0, 1, 2, 3]);
});

test('a car missing when the flag falls finishes when it crosses the line', () => {
  // Car 0 wins unseen. Car 2 is a lap down, crosses the line unseen just before that and has a lap to go.
  const at = (idx, t) => (idx < 3 && t > 47 && t < 51.5 && idx !== 1 ? null : idx === 0 && t > 60 ? null : idx === 2 ? 3 / LAP - 1 : idx > 2 ? -1 : 0);
  const race = new Race(line(at));
  race.to(50.1);
  race.state = 5;
  race.to(180);
  assert.deepEqual(race.standings().slice(0, 4).map((r) => r.idx), [0, 1, 2, 3]);
  assert.deepEqual([0, 1, 2].map((idx) => race.e.finish.get(idx).n), [2, 2, 2]);
});

test('the flag comes out before the leader is home: nobody has finished until then', () => {
  // Cars 2 and 3, a lap down, cross the line under the flag but ahead of the leader: they race on for one more lap.
  const race = new Race(line((idx, t) => (idx < 2 ? 0 : (idx === 3 && t > 90 ? 8 : 5) / LAP - 1)));
  race.to(40);
  race.state = 5; // the leader is at the line at 50 s, car 2 at 47 s and car 3 at 48 s
  race.to(49);
  assert.equal(race.e.finish.size, 0);
  assert.equal(race.place(3), 4);
  race.to(180);
  assert.deepEqual(race.standings().slice(0, 5).map((r) => r.idx), [0, 1, 3, 2, 4], 'the pass on that last lap counts');
  assert.deepEqual([0, 1, 2, 3, 6, 7].map((idx) => race.e.finish.get(idx).n), [2, 2, 2, 2, 1, 1]);
});

test('by the line: the grid holds until a lap is done, whoever has the nose in front', () => {
  // Cars 2 and 3 start side by side just behind the line, car 3 a foot further up and so over the line first.
  const race = new Race((idx, t) => 0.95 + (t - (idx === 3 ? 2 : idx) + (idx === 3 ? 0.3 * METRE * LAP : 0)) / LAP);
  race.state = 3;
  race.to(1);
  race.state = 4;
  assert.deepEqual(places(race, 3, 104, 'line'), [4]);
  assert.deepEqual(race.standings('line').map((r) => r.won).slice(1, 5), [0, 0, 0, 0]);
  race.to(120); // the first cars have done their first lap at 105 s
  assert.equal(race.place(3, 'line'), 3);
});

test('by the line: joined in the middle of a race the places are those of the sim', () => {
  const race = new Race(line((idx, t) => (idx === 3 ? 1.5 / LAP : 0))); // past car 2 since the line, which the sim goes by
  assert.deepEqual(places(race, 3, 45, 'line'), [4]);
  race.to(60);
  assert.equal(race.place(3, 'line'), 3);
});

test('by the line: the order over the line on the parade lap is not that of the race', () => {
  // Car 3 crosses the line half a second before car 2 behind the pace car, and drops back into its place.
  const race = new Race(line((idx, t) => (idx === 3 && t < 55 ? 1.5 / LAP : 0)));
  race.state = 3;
  race.to(60);
  race.state = 4;
  assert.deepEqual(places(race, 3, 140, 'line'), [4]);
});

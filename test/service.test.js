'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PitOrder, fuelCheck } = require('../src/main/service');
const { DemoSource } = require('../src/main/demo');
const { Engine, VAR_NAMES } = require('../src/main/engine');

const ALL = 0x7f;

test('is the ordered fuel enough', () => {
  // 10 laps to go, 3 L a lap, 6 L in the tank: 24 L to the line, 25.5 with the reserve.
  const with_ = (order, more) => fuelCheck({ level: 6, usage: 3, toGo: 10, reserve: 0.5, order, tank: 60, ...more });
  assert.deepEqual([0, 20, 24.5, 25.5, 31, 40].map((o) => with_(o).kind), ['short', 'short', 'tight', 'ok', 'ok', 'much']);
  const short = with_(20);
  assert.ok(Math.abs(short.need - 25.5) < 1e-9 && Math.abs(short.lack - 5.5) < 1e-9 && Math.abs(short.spare + 4 / 3) < 1e-9);
  // The fuel burnt on the way to the box is burnt either way.
  assert.ok(Math.abs(with_(20, { toPit: 0.8 }).need - 25.5) < 1e-9);
  assert.equal(with_(0, { level: 40 }).kind, 'none');
  assert.equal(with_(20, { level: 40 }).kind, 'much');
  assert.equal(with_(99, { level: 55 }).lasts, 20, 'no more than the tank holds');
  assert.equal(with_(20, { usage: null }), null);
  assert.deepEqual(with_(24, { toGo: null }), { kind: 'open', need: 0, lasts: 10 }, 'practice');
});

test('a race that needs more than one stop', () => {
  const at = (order, toGo) => fuelCheck({ level: 0, usage: 1, toGo, reserve: 0.5, order, tank: 60 });
  assert.deepEqual([at(60, 100).kind, at(60, 100).stops], ['more', 1]);
  assert.deepEqual([at(45, 100).kind, at(45, 100).stops], ['more', 1], 'the next stop can make up for it');
  assert.deepEqual([at(30, 100).kind, at(30, 100).stops], ['short', 2], 'costs a stop');
  assert.equal(at(60, 59.8).kind, 'ok', 'a full tank is all there is, even without the reserve');
});

const frame = (time, more) => ({
  SessionTime: time, SessionState: 4, IsOnTrack: true, OnPitRoad: false, PitSvFlags: ALL, PitSvFuel: 45, PitSvTireCompound: 0,
  PitSvLFP: 170, PitSvRFP: 170, PitSvLRP: 170, PitSvRRP: 170, PlayerCarPitSvStatus: 0, dpFuelAutoFillActive: 0, FuelLevel: 10, PitRepairLeft: 0, ...more,
});
const play = (...frames) => {
  const o = new PitOrder();
  return frames.map((f) => { o.update(f); return o.view(f); });
};

test('only a change made by the driver is news', () => {
  const news = (...frames) => play(...frames).at(-1).changed;
  assert.equal(news(frame(10), frame(20)), null);
  assert.equal(news(frame(10), frame(20, { PitSvFuel: 30 }), frame(22, { PitSvFuel: 30 })), 2);
  assert.equal(news(frame(10), frame(20, { PitSvFlags: 0x1f })), 0);
  assert.equal(news(frame(10), frame(20, { PitSvLFP: 165 })), 0);
  assert.equal(news(frame(10, { PitSvFlags: 0 }), frame(10.5)), null, 'filled in by the sim on getting in');
  const auto = { dpFuelAutoFillActive: 1 };
  assert.equal(news(frame(10, auto), frame(20, { ...auto, PitSvFuel: 30, PitSvFlags: ALL & ~0x10 })), null, 'the sim reckons');
  assert.equal(news(frame(10, auto), frame(20)), 0, 'automatic fuel switched off');
  assert.equal(news(frame(10, auto), frame(20, { SessionState: 5 })), null, 'the sim drops it at the finish');
});

test('the work on the car: what is done stays ticked off, and the order coming back is no news', () => {
  const box = { OnPitRoad: true, PlayerCarPitSvStatus: 1 };
  const v = play(
    frame(10), frame(20, { OnPitRoad: true }), frame(30, { ...box, PitSvFlags: 0x3f }),
    frame(35, { ...box, PitSvFlags: 0x1c, FuelLevel: 30 }),
    frame(40, { ...box, PlayerCarPitSvStatus: 2, PitSvFlags: 0, PitSvFuel: 0, FuelLevel: 55 }),
    frame(48, { OnPitRoad: true, PitSvFlags: 0, PitSvFuel: 0 }), frame(48.1),
  );
  assert.deepEqual(v[2].tires, ['on', 'on', 'on', 'on']);
  assert.equal(v[2].repair, '', 'not ordered');
  assert.deepEqual([v[3].tires, v[3].tearoff, v[3].status, v[3].fuel, v[3].fuelDone], [['done', 'done', 'on', 'on'], 'done', 'working', 45, false]);
  assert.deepEqual([v[4].status, v[4].fuel, v[4].fuelDone, v[4].tires[3]], ['done', 45, true, 'done']);
  assert.equal(v[5].status, 'done');
  assert.deepEqual([v[6].status, v[6].tires[0], v[6].changed], [null, 'on', null]);
});

test('a car standing wrong is told where to go', () => {
  const say = (status) => play(frame(10, { OnPitRoad: true, PlayerCarPitSvStatus: status }))[0].trouble;
  assert.deepEqual([100, 101, 102, 103].map((s) => say(s)[0]), ['Move right', 'Move left', 'Move back', 'Move forward']);
  assert.deepEqual([0, 1, 2].map(say), [null, null, null]);
});

test('Pit Service in the demo race: the verdict does not move while the car is being filled', () => {
  const d = new DemoSource({ step: 1 / 20, cars: 'f1' });
  const e = new Engine();
  const box = [];
  for (let i = 0; i < 20 * 1520; i++) {
    e.update(d.poll());
    if (i < 20 * 600 || i % 10) continue;
    const v = e.view('service', { fuelSettings: { average: 5, reserve: 0.5 } });
    if (v.inStall) box.push(v);
  }
  assert.ok(box.length > 10);
  assert.equal(new Set(box.map((v) => v.check.kind)).size, 1);
  assert.equal(box.at(-1).status, 'done');
  const needs = box.map((v) => v.check.need);
  assert.ok(Math.max(...needs) - Math.min(...needs) < 3.5, 'no more than a lap');
  assert.equal(box[0].tire, 'soft');
});

test('when Pit Service comes up, and what it says', async () => {
  const { visible, verdict } = await import('../src/overlay/widgets/service.js');
  const d = { onPit: false, inStall: false, status: null, changed: null, due: true, toEntry: 1000, toStall: 1200 };
  const s = { when: 'due', before: 1500, showChange: true };
  const on = (more, set) => visible({ ...d, ...more }, { ...s, ...set });
  assert.deepEqual([on(), on({ toEntry: 1600 }), on({ due: false })], [true, false, false]);
  assert.deepEqual([on({ due: false }, { when: 'near' }), on({ due: false, toEntry: 4000 }, { when: 'always' })], [true, true]);
  assert.deepEqual([on({ due: false, changed: 7 }), on({ due: false, changed: 9 }), on({ due: false, changed: 7 }, { showChange: false })], [true, false, false]);
  assert.deepEqual([on({ onPit: true, due: false }), on({ onPit: true, inStall: true, status: 'done' }), on({ onPit: true, status: 'done' })], [true, true, false]);

  const c = { need: 40, lasts: 12.34, spare: 1.8, lack: 0 };
  assert.deepEqual(verdict(null), ['-', 'to the finish', '']);
  assert.deepEqual(verdict({ ...c, kind: 'ok' }), ['ENOUGH', '1.8 laps to spare', 'good']);
  assert.deepEqual(verdict({ ...c, kind: 'short', spare: -3.4, lack: 11.2 }), ['11.2 L SHORT', '3.4 laps missing', 'bad']);
  assert.deepEqual(verdict({ ...c, kind: 'short', stops: 2 }), ['TOO LITTLE', '2 more stops', 'bad']);
  assert.deepEqual(verdict({ ...c, kind: 'more', stops: 1 }), ['1 MORE STOP', 'lasts 12 laps', '']);
  assert.deepEqual(verdict({ kind: 'open', need: 0, lasts: 9.5 }), ['9.5 LAPS', 'on that fuel', '']);
});

test('weather: how wet, which way it goes, and the wind as the car meets it', () => {
  const { telemetry, session } = new DemoSource({ step: 1 / 20 }).poll();
  const e = new Engine();
  const at = (more) => {
    e.update({ telemetry: { ...telemetry, ...more }, session });
    return e.view('weather');
  };
  const t0 = telemetry.SessionTime;
  assert.equal(at({ TrackWetness: 0 }).wetness, null, 'not known yet');
  assert.deepEqual([at({ TrackWetness: 1 }).wetness, at({ TrackWetness: 1 }).trend], [1, 0]);
  assert.equal(at({ TrackWetness: 3, SessionTime: t0 + 10 }).trend, 1);
  assert.equal(at({ TrackWetness: 0, SessionTime: t0 + 11 }).wetness, 3, 'a gap in the data changes nothing');
  assert.equal(at({ TrackWetness: 3, SessionTime: t0 + 1000 }).trend, 0, 'old news');
  assert.equal(at({ TrackWetness: 2, SessionTime: t0 + 1010 }).trend, -1);
  // Heading east with the wind from the east: against the car. From the south: from the right.
  const from = (WindDir) => at({ WindDir, YawNorth: Math.PI / 2, WindVel: 3 }).wind.from;
  assert.ok(Math.abs(from(Math.PI / 2)) < 1e-9 && Math.abs(from(Math.PI) - Math.PI / 2) < 1e-9);
  assert.equal(at({ IsOnTrack: false }).wind.from, null, 'no heading without a car');
  assert.equal(at({ Precipitation: 0.3, WeatherDeclaredWet: true }).rain, 0.3);
  for (const n of ['TrackWetness', 'WeatherDeclaredWet', 'WindVel', 'WindDir', 'YawNorth', 'PitSvFlags', 'PitSvFuel', 'PlayerCarPitSvStatus', 'dpFuelAutoFillActive']) {
    assert.ok(VAR_NAMES.includes(n), n);
  }
});

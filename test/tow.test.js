'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DemoSource } = require('../src/main/demo');
const { Engine } = require('../src/main/engine');

const CAR = 12; // the demo crashes this one
const of = (e, idx) => e.field().cars.find((c) => c.idx === idx);

test('a crashed car is towed until it drives again, and gains no distance', () => {
  const src = new DemoSource({ step: 1 / 20 });
  const e = new Engine();
  const log = [];
  let crashedAt = null;
  const others = new Set();
  for (let i = 0; i < 20 * 800; i++) {
    e.update(src.poll());
    for (const idx of e.tows.keys()) if (idx !== CAR) others.add(idx);
    const c = of(e, CAR);
    const state = c.tow ? 'tow' : c.pit ? 'pit' : c.off ? 'off' : 'track';
    if (state !== log.at(-1)) log.push(state);
    if (state === 'off') crashedAt = c.progress;
    if (state === 'tow') {
      assert.equal(c.tow.sec, null);
      assert.equal(c.progress, crashedAt);
    }
    if (log.length === 5) break;
  }
  assert.deepEqual(log, ['track', 'off', 'tow', 'pit', 'track']);
  assert.equal(others.size, 0, 'ordinary stops are not tows');
  assert.ok(of(e, CAR).progress > crashedAt);
  assert.ok(e.pits.entry > 0.95 && e.pits.entry < 0.96, 'a tow does not count as the pit entry');
});

test('our own tow comes with its time', () => {
  const src = new DemoSource({ step: 1 / 20 });
  const e = new Engine();
  const step = (change) => {
    const { telemetry, session, sessionChanged } = src.poll();
    e.update({ telemetry: { ...telemetry, ...change }, session, sessionChanged });
    return e.view('relative', { ahead: 1, behind: 1 }).me;
  };
  assert.equal(step({}).tow, null);
  assert.deepEqual(step({ PlayerCarTowTime: 83.4 }).tow, { sec: 83.4 });
  assert.equal(step({ PlayerCarTowTime: 0 }).tow, null);
});

test('no tow in practice, after a hole in the data, or on a normal pit entry', () => {
  const start = (type) => {
    const src = new DemoSource({ step: 1 / 60 });
    const e = new Engine();
    const first = src.poll();
    first.session.SessionInfo.Sessions[0].SessionType = type;
    e.update(first);
    const T = first.telemetry;
    return (after, change) => {
      const t = { ...T, SessionTime: T.SessionTime + after };
      for (const [k, v] of Object.entries(change)) t[k] = Object.assign([...T[k]], { 3: v });
      e.update({ telemetry: t });
      return !!of(e, 3).tow;
    };
  };
  const track = { CarIdxLapDistPct: 0.4, CarIdxOnPitRoad: false, CarIdxTrackSurface: 3 };
  const stall = { CarIdxLapDistPct: 0.98, CarIdxOnPitRoad: true, CarIdxTrackSurface: 1 };
  const run = (type, steps) => { const at = start(type); return steps.map(([sec, where]) => at(sec, where)).at(-1); };
  assert.equal(run('Race', [[0.02, track], [0.04, stall]]), true);
  assert.equal(run('Race', [[0.02, track], [0.04, { ...stall, CarIdxTrackSurface: 2 }]]), true, 'surface may lag');
  assert.equal(run('Practice', [[0.02, track], [0.04, stall]]), false);
  assert.equal(run('Race', [[0.02, track], [9, stall]]), false);
  assert.equal(run('Race', [[0.02, { ...track, CarIdxLapDistPct: 0.9549 }], [0.04, { ...stall, CarIdxLapDistPct: 0.9552, CarIdxTrackSurface: 2 }]]), false);
});

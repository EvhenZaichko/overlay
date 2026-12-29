'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { FuelTracker, fuelPlan } = require('../src/main/calc');
const { PitStore } = require('../src/main/pits');
const { Engine } = require('../src/main/engine');
const { DemoSource } = require('../src/main/demo');
const { WIDGETS, sanitize } = require('../src/main/widgets');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} for ${b}`);

/** Drives laps that use `perLap` litres each, evenly unless `shape` bends it; returns the tracker in the middle of the last. */
function driven(tracker, laps, perLap, { from = 50, shape = (p) => p, stopAt = 1 } = {}) {
  let fuel = from;
  for (let lap = 1; lap <= laps; lap++) {
    const last = lap === laps;
    for (let i = 0; i <= 100; i++) {
      const pct = i / 100;
      if (last && pct > stopAt) return fuel - perLap * shape(stopAt);
      tracker.update({ lap, fuel: fuel - perLap * shape(pct), pct, onTrack: true, onPitRoad: false, caution: false });
    }
    fuel -= perLap;
  }
  return fuel;
}

test('what a car used on a track is remembered for the next session, car by car', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-fuel-'));
  try {
    const store = new PitStore(dir);
    assert.equal(store.loadFuel(166, 'mx5'), null);
    store.saveFuel(166, 'mx5', { usage: 0.78912345, laps: 4 });
    store.saveFuel(166, 'gt3', { usage: 3.1, laps: 2 });
    assert.deepEqual(store.loadFuel(166, 'mx5'), { usage: 0.7891, laps: 4 });
    assert.deepEqual(store.loadFuel(166, 'gt3'), { usage: 3.1, laps: 2 });
    assert.equal(store.loadFuel(166, 'other'), null);
    assert.equal(store.loadFuel(167, 'mx5'), null);
    fs.writeFileSync(store.file(166, 'fuel'), '{"cars":{"mx5":{"usage":-1},"__proto__":{"usage":2}}}');
    assert.equal(store.loadFuel(166, 'mx5'), null, 'nonsense in the file is not believed');
    assert.equal(store.loadFuel(166, 'toString'), null);

    const known = new FuelTracker({ usage: 2.5, laps: 6 });
    assert.deepEqual(known.stats(5), { avg: 2.5, max: null, min: null, laps: 0, remembered: true });
    driven(known, 4, 2.4); // the first lap did not begin at the line, the last is not over
    const s = known.stats(5);
    assert.deepEqual([s.laps, s.remembered], [2, false], 'a lap measured here counts from then on');
    near(s.avg, 2.4);
    assert.deepEqual(new FuelTracker().stats(5), { avg: null, max: null, min: null, laps: 0, remembered: false });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the lap being driven is held against clean laps at the same place', () => {
  // Most of the fuel goes in the first half of the lap, as down a long straight.
  const shape = (p) => (p < 0.5 ? p * 1.6 : 0.8 + (p - 0.5) * 0.4);
  const t = new FuelTracker();
  assert.equal(t.live(0.5, 40), null, 'nothing before a lap began at the line');
  const fuel = driven(t, 4, 2, { shape, stopAt: 0.25 });
  const usual = t.live(0.25, fuel);
  near(usual.used, 0.8, 1e-9);
  near(usual.usual, 0.8, 0.03);
  near(usual.lap, 2, 1e-9);
  const saving = t.live(0.25, fuel + 0.1); // a tenth of a litre less than usual by here
  near(saving.used - saving.usual, -0.1, 0.03);
  near(t.live(0.75, fuel - 1).usual, 1.8, 0.03);
  near(t.live(1, fuel).usual, 2, 1e-9);

  t.update({ lap: 4, fuel: fuel - 0.1, pct: 0.3, onTrack: true, onPitRoad: true, caution: false });
  const pitted = t.live(0.3, fuel - 0.1);
  near(pitted.used, 0.9);
  assert.deepEqual([pitted.usual, pitted.lap], [null, null], 'a lap through the pits is only counted');
  t.update({ lap: 4, fuel, pct: 0.3, onTrack: false, onPitRoad: false, caution: false });
  assert.equal(t.live(0.3, fuel), null, 'out of the car');
});

test('stops to make, fuel to add, and what saving a little would spare', () => {
  const plan = (o) => fuelPlan({ usage: 2, reserve: 0.5, tank: 40, ...o });
  // 30 L for 10 laps at 2 L: 5 laps to spare.
  assert.deepEqual(plan({ level: 30, toGo: 10 }), { margin: 5, stops: 0, add: 0, tight: false, save: null });
  // It lasts, but not with half a lap in hand: saving 0.1 L a lap keeps the reserve.
  const tight = plan({ level: 20.5, toGo: 10 });
  assert.deepEqual([tight.stops, tight.tight, tight.add], [0, true, 0]);
  near(tight.margin, 0.25);
  near(tight.save.target, 20.5 / 10.5);
  assert.equal(tight.save.stops, 0);
  // One stop for 12 L; 10% less a lap would do without it.
  const one = plan({ level: 19, toGo: 10 });
  assert.deepEqual([one.stops, one.tight], [1, false]);
  near(one.add, 2);
  near(one.save.target, 19 / 10.5);
  near(one.save.by, 2 - 19 / 10.5);
  // Far too little to save: a stop it is.
  const far = plan({ level: 10, toGo: 10 });
  assert.deepEqual([far.stops, far.save], [1, null]);
  near(far.add, 11);
  near(far.margin, -5);
  // A long race: two stops, the next one a full tank; saving a little makes it one.
  const long = plan({ level: 40, toGo: 41 });
  assert.deepEqual([long.stops, long.add], [2, null]);
  near(long.save.target, 80 / 41.5);
  assert.equal(long.save.stops, 1);
  assert.equal(plan({ level: 40, toGo: 70 }).save, null, 'three stops, and 15% less a lap is not to be had');
  // Without the size of the tank: one stop, for all that is missing.
  const blind = fuelPlan({ level: 10, usage: 2, toGo: 30, reserve: 0, tank: 0 });
  assert.deepEqual([blind.stops, blind.add], [1, 50]);
});

test('the engine tells the plan, writes the usage down and knows it the next time', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-fuel-'));
  try {
    const run = (seconds) => {
      const src = new DemoSource({ step: 1 / 20 });
      const engine = new Engine({ pitStore: new PitStore(dir) });
      const views = [];
      for (let i = 0; i < seconds * 20; i++) {
        engine.update(src.poll());
        if (i % 20 === 0) views.push(engine.view('fuel', WIDGETS.fuel.defaults));
      }
      return { engine, views, lap: src.track.lap };
    };
    const first = run(new DemoSource().track.lap * 3.4);
    assert.deepEqual([first.views[0].remembered, first.views[0].avg.usage, first.views[0].plan, first.views[0].lasts], [false, null, null, null], 'nothing known on the first lap ever');
    const last = first.views.at(-1);
    assert.ok(last.avg.usage > 0.5 && last.laps >= 2 && !last.remembered);
    assert.ok(last.plan && Number.isFinite(last.plan.margin) && last.plan.stops >= 0 && last.lasts.minutes > 0);
    assert.ok(first.views.some((v) => v.lap && v.lap.delta !== null && Math.abs(v.lap.delta) < 0.5 && Math.abs(v.lap.projected - v.avg.usage) < 0.6), 'this lap against the usual');
    const car = first.engine.carKey;
    const kept = new PitStore(dir).loadFuel('demo', car);
    assert.ok(kept && Math.abs(kept.usage - first.engine.fuel.stats(5).avg) < 1e-3 && kept.laps === first.engine.fuel.laps.length);

    const second = run(5); // a new session: no lap measured yet
    const early = second.views.at(-1);
    assert.deepEqual([early.remembered, early.laps], [true, 0]);
    near(early.avg.usage, kept.usage, 1e-3);
    assert.ok(early.plan && early.lasts, 'and the plan is there from the first corner');
    assert.equal(early.imperial, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the overlay says it in a few words, in litres or gallons', async () => {
  const { planText } = await import('../src/overlay/widgets/fuel.js');
  const vol = (v) => `${v.toFixed(1)} L`;
  const lasts = { laps: 12.34, minutes: 22.6 };
  assert.deepEqual(planText({ lasts: null, plan: null }, vol), ['NO LAP MEASURED YET', '', '']);
  assert.deepEqual(planText({ lasts, plan: null }, vol), ['FUEL FOR 12.3 LAPS', '23 MIN', '']);
  assert.deepEqual(planText({ lasts: { laps: 1, minutes: 2 }, plan: null }, vol), ['FUEL FOR 1.0 LAP', '2 MIN', '']);
  const plan = (p) => planText({ lasts, plan: { save: null, ...p } }, vol);
  assert.deepEqual(plan({ stops: 0, tight: false, margin: 2.31, add: 0 }), ['NO STOP NEEDED', '+2.3 LAPS', 'good']);
  assert.deepEqual(plan({ stops: 0, tight: true, margin: 0.2, add: 0 }), ['NO STOP, BUT TIGHT', '+0.2 LAPS', 'warn']);
  assert.deepEqual(plan({ stops: 1, tight: false, margin: -5.04, add: 11 }), ['1 STOP · ADD 11.0 L', '−5.0 LAPS', 'short']);
  assert.deepEqual(plan({ stops: 3, tight: false, margin: -40, add: null }), ['3 STOPS · FILL UP', '−40.0 LAPS', 'short']);

  assert.deepEqual(sanitize('fuel', {}), { ...sanitize('fuel', {}), units: 'auto', showPlan: true, showLive: true });
  assert.deepEqual([WIDGETS.fuel.size(sanitize('fuel', {})), WIDGETS.fuel.size(sanitize('fuel', { showPlan: false, showLive: false, showLog: false }))], [{ w: 446, h: 218 }, { w: 300, h: 174 }]);
  assert.equal(sanitize('fuel', { units: 'pints' }).units, 'auto');
});

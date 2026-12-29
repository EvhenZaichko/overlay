'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PitTracker, speedLimit } = require('../src/main/pits');
const { DemoSource } = require('../src/main/demo');
const { Engine } = require('../src/main/engine');

// A 5 km lap at 50 m/s; the lane runs from 0.95 to 0.05 at 20 m/s with a 10 s stop.
test('learns the lane and the cost of a stop across the finish line', () => {
  const pits = new PitTracker();
  let pct = 0.9;
  let held = 0;
  for (let time = 0; time < 80; time += 0.05) {
    const onPit = pct >= 0.95 || pct < 0.05;
    const stand = pct < 0.05 && pct > 0.01 && held < 10;
    if (stand) held += 0.05;
    else pct = (pct + ((onPit ? 20 : 50) * 0.05) / 5000) % 1;
    pits.update(time, [{ idx: 1, pct, onPit: pct >= 0.95 || pct < 0.05, est: pct * 100, classId: 7, classLap: 100 }], 5000, true);
  }
  assert.ok(Math.abs(pits.entry - 0.95) < 0.002 && Math.abs(pits.exit - 0.05) < 0.002);
  const { sec, sure } = pits.loss(7, { stop: 0, classLap: 100, trackLength: 5000, limit: 20 });
  assert.ok(sure && Math.abs(sec - (500 / 20 - 500 / 50 + 10)) < 1, `loss ${sec}`);
  assert.ok(Math.abs(pits.loss(7, { stop: 30, classLap: 100, trackLength: 5000, limit: 20 }).sec - 45) < 1);
  // Unknown class: worked out from the lane, and marked as a guess.
  assert.equal(pits.loss(8, { stop: 10, classLap: 100, trackLength: 5000, limit: 20 }).sure, false);
});

test('a car put into its stall by the sim teaches nothing', () => {
  const pits = new PitTracker();
  const at = (time, pct, onPit) => pits.update(time, [{ idx: 1, pct, onPit, est: 1, classId: 7, classLap: 100 }], 5000, true);
  at(0, 0.5, false);
  at(0.1, 0.99, true);
  at(0.2, -1, false);
  at(0.3, 0.99, true);
  assert.equal(pits.entry, null);
  assert.equal(pits.visit(1), null);
});

test('pit speed limit', () => {
  assert.ok(Math.abs(speedLimit('72.00 kph') - 20) < 1e-9);
  assert.ok(Math.abs(speedLimit('45 mph') - 20.1168) < 1e-3);
  assert.equal(speedLimit(undefined), null);
});

test('forecast before the stop matches the position after it', () => {
  const src = new DemoSource({ step: 1 / 30 });
  const engine = new Engine();
  let before = null;
  let atStall = null;
  let stopped = null;
  let last = null;
  let left = null;
  for (let i = 0; i < 30 * 900; i++) {
    engine.update(src.poll());
    const v = engine.view('pit', { stop: 0 });
    if (v.onPit && !before) before = last;
    if (v.inStall && atStall === null) {
      atStall = v.toStall;
      stopped = v;
    }
    if (before && !v.onPit) {
      left ||= i;
      if (i - left > 30 * 8) {
        assert.ok(Math.abs(atStall) < 5, `stall found ${atStall} m away`);
        assert.ok(before.toEntry < 5 || before.toEntry > 4000, `entry ${before.toEntry}`);
        assert.ok(before.forecast.sure);
        assert.ok(before.forecast.pos > before.pos, 'a stop costs places');
        assert.ok(v.pos <= before.forecast.pos, 'rivals who pit later can only help');
        assert.ok(Math.abs(v.pos - stopped.forecast.pos) <= 1, `forecast ${stopped.forecast.pos}, real ${v.pos}`);
        return;
      }
    }
    last = v;
  }
  assert.fail('the player never pitted');
});

test('the overlay comes up before the entry and stays through the pits', async () => {
  const { visible } = await import('../src/overlay/widgets/pit.js');
  const s = { when: 'near', before: 500 };
  const at = (toEntry, onPit = false, toStall = null) => visible({ toEntry, onPit, toStall }, s);
  assert.deepEqual([at(501), at(500), at(3), at(4900, true), at(4900)], [false, true, true, true, false]);
  // Entry not known yet: go by the box.
  assert.deepEqual([at(null, false, 900), at(null, false, 700), at(null, false, -50), at(null)], [false, true, false, false]);
  assert.equal(visible({ toEntry: 100, onPit: false }, { ...s, when: 'road' }), false);
  assert.equal(visible({ toEntry: 3000, onPit: false }, { ...s, when: 'always' }), true);
});

test('the pit limiter is told from the other warning lights', () => {
  const f = new (require('../src/main/demo').DemoSource)({ step: 1 / 20 }).poll();
  const e = new (require('../src/main/engine').Engine)();
  const on = (EngineWarnings) => {
    e.update({ telemetry: { ...f.telemetry, EngineWarnings }, session: f.session });
    return e.view('pit', { stop: 0 }).limiter;
  };
  assert.deepEqual([0x10, 0x30, 0x110, 0, 0x20, 0x1ef, undefined].map(on), [true, true, true, false, false, false, false]);
  assert.ok(require('../src/main/engine').VAR_NAMES.includes('EngineWarnings'));
});

test('the timer of a pit stop: from standing still until the car leaves the lane', () => {
  const { DemoSource } = require('../src/main/demo');
  const { Engine } = require('../src/main/engine');
  const d = new DemoSource({ step: 1 / 20, cars: 'sf23' });
  const e = new Engine();
  const idx = 18; // stops on lap 14
  const seen = [];
  let held = 0;
  for (let i = 0; i < 20 * 900; i++) {
    const f = d.poll();
    e.update(f);
    if (f.telemetry.CarIdxTrackSurface[idx] === 1) held += 1 / 20;
    if (i % 5) continue;
    const r = e.view('standings', { rows: 40, otherRows: 0 }).groups[0].rows.find((x) => x.idx === idx);
    if (r.pit) seen.push(r.stopped);
    else assert.equal(r.stopped, null, 'on track');
  }
  assert.equal(seen[0], null, 'still rolling');
  const counted = seen.filter((v) => v !== null);
  assert.ok(counted.every((v, i) => !i || v - counted[i - 1] === 0 || v - counted[i - 1] === 1), 'second by second');
  assert.ok(Math.abs(counted.at(-1) - held) <= 1.5, `${counted.at(-1)} against ${held}`);
  assert.ok(counted.filter((v) => v === counted.at(-1)).length > 8, 'the result stays until the end of the lane');
  // Practice: cars park there. A race joined during a stop: nobody knows when it began.
  const e2 = new Engine();
  const d2 = new DemoSource({ step: 1 / 20, cars: 'sf23' });
  const f = d2.poll();
  f.telemetry.CarIdxOnPitRoad[idx] = true;
  e2.update(f);
  assert.equal(e2.pitStop(idx), null);
  e.info.sessionTypes = new Map([[0, 'Practice']]);
  assert.equal(e.pitStop(idx), null);
});

test('a penalty or repairs do not count as what a stop takes', () => {
  const after = (forced) => {
    const pits = new PitTracker();
    let pct = 0.9;
    let held = 0;
    for (let time = 0; time < 200; time += 0.05) {
      const onPit = pct >= 0.95 || pct < 0.05;
      const stand = pct < 0.05 && pct > 0.01 && held < 100;
      if (stand) held += 0.05;
      else pct = (pct + ((onPit ? 20 : 50) * 0.05) / 5000) % 1;
      pits.update(time, [{ idx: 1, pct, onPit: pct >= 0.95 || pct < 0.05, est: pct * 100, classId: 7, classLap: 100, forced: forced && stand && held > 40 && held < 60 }], 5000, true);
    }
    return pits.loss(7, { stop: 0, classLap: 100, trackLength: 5000, limit: 20 });
  };
  assert.ok(Math.abs(after(false).sec - 115) < 1 && after(false).sure);
  const { sec, sure } = after(true);
  assert.ok(Math.abs(sec - 40) < 1 && !sure, `the lane alone was learnt: ${sec}`);
});

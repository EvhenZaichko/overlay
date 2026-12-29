'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { LapLog } = require('../src/main/calc');
const { DemoSource } = require('../src/main/demo');
const { Engine } = require('../src/main/engine');

/** Drives cars with the given lap times past the log, 60 samples a second. */
function drive(cars, seconds) {
  const log = new LapLog();
  for (let i = 0; i <= seconds * 60; i++) {
    const time = i / 60;
    cars.forEach((laps, idx) => {
      let left = time;
      let n = 0;
      while (n < laps.length && left >= laps[n]) left -= laps[n++];
      if (n < laps.length) log.update(idx, n + left / laps[n], time);
    });
  }
  return log;
}
const near = (list, want) => list.forEach((v, i) => (want[i] === null
  ? assert.equal(v, null) : assert.ok(Math.abs(v - want[i]) < 0.02, `${list} instead of ${want}`)));

test('time gained is given lap by lap, oldest first', () => {
  const log = drive([[90, 90, 90, 90, 90], [90.4, 89.7, 91, 90, 90], [90, 90, 115, 90, 90]], 380);
  near(log.gains(0, 1, 3), [-0.3, 1, 0]);
  near(log.gains(1, 0, 3), [0.3, -1, 0]);
  near(log.gains(0, 2, 3), [null, 0, 25]); // the rival's pit stop; the start of lap one was not seen
});

test('only laps both have finished count, and unseen laps stay empty', () => {
  const log = drive([[90, 90, 90, 90], [91, 91, 91, 91]], 272); // the rival is still on lap three
  near(log.gains(0, 1, 3), [null, null, 1]);
  assert.deepEqual(log.gains(0, 9, 3), [null, null, null]);
  const c = log.cars.get(1);
  log.update(1, c.progress + 0.6, 280); // towed over the line
  near(log.gains(0, 1, 3), [null, null, 1]);
});

test('standings give gains for rivals of our class in a race', () => {
  const src = new DemoSource({ step: 1 / 20 });
  const e = new Engine();
  for (let i = 0; i < 20 * 520; i++) e.update(src.poll());
  const v = e.view('standings', { rows: 14, otherRows: 3 });
  assert.ok(v.groups[0].rows.every((r) => r.gains === null));
  for (const r of v.groups[1].rows) {
    if (r.me) assert.equal(r.gains, null);
    else assert.ok(r.gains.length === 3 && r.gains.every((g) => g !== null && Math.abs(g) < 60), `${r.name}: ${r.gains}`);
  }
  e.info.sessionTypes.set(0, 'Practice');
  e.cache = null;
  assert.ok(e.view('standings', { rows: 14, otherRows: 3 }).groups[1].rows.every((r) => r.gains === null));
});

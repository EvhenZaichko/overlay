'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { LapLog } = require('../src/main/calc');
const { DemoSource } = require('../src/main/demo');
const { Engine } = require('../src/main/engine');

const near = (a, b, by = 0.05) => assert.ok(a !== null && Math.abs(a - b) < by, `${a} instead of ${b}`);

/** Cars given as [start, lap time], 20 samples a second up to `until`. */
function drive(cars, until) {
  const log = new LapLog();
  for (let i = 0; i <= until * 20; i++) {
    cars.forEach(([start, lap], idx) => {
      log.update(idx, Math.max(0.9, (i / 20 - start) / lap + 1), i / 20);
    });
  }
  return log;
}

test('the gap at the line holds until the car behind crosses it again', () => {
  const cars = [[1, 90], [3, 91]];
  near(drive(cars, 100).lineGap(0, 1).sec, 3); // both began lap two: 91 and 94
  near(drive(cars, 183).lineGap(0, 1).sec, 3); // the leader is through again, the other is not
  near(drive(cars, 190).lineGap(0, 1).sec, 4);
  assert.equal(drive(cars, 100).lineGap(1, 0), null);
});

test('lapped and stopped cars are laps behind', () => {
  assert.deepEqual(drive([[1, 60], [2, 100]], 310).lineGap(0, 1), { laps: 2 }); // lines at 301 and 302: six laps to four
  const log = drive([[1, 60], [2, 61]], 130);
  for (let i = 0; i < 20 * 200; i++) log.update(0, log.cars.get(0).progress + 1 / 1200, 130 + i / 20);
  assert.deepEqual(log.lineGap(0, 1), { laps: 2 });
});

test('a crossing that was not seen is worked out from the position on track', () => {
  const log = new LapLog();
  log.update(0, 7.5, 1000);
  assert.deepEqual(log.mark(0, 90), { n: 7, time: 955, seen: false });
  assert.equal(log.mark(5, 90), null);
});

test('standings by the line change only when somebody crosses it', () => {
  const src = new DemoSource({ step: 1 / 20 });
  const e = new Engine();
  const byLine = { rows: 40, otherRows: 10, updates: 'line' };
  const table = (options) => e.view('standings', options).groups.map((g) => g.rows.map((r) => r.idx).join()).join('|');
  const crossings = () => [...e.laps.cars.values()].reduce((n, c) => n + c.last, 0);
  let [was, count, liveWas, changes, liveChanges, stray] = [null, 0, null, 0, 0, 0];
  for (let i = 0; i < 20 * 700; i++) {
    e.update(src.poll());
    if (i < 20 * 200 || i % 5) continue;
    const [now, seen, live] = [table(byLine), crossings(), table({ ...byLine, updates: 'live' })];
    if (was !== null && now !== was) {
      changes++;
      if (seen === count) stray++;
    }
    if (liveWas !== null && live !== liveWas) liveChanges++;
    [was, count, liveWas] = [now, seen, live];
  }
  assert.ok(changes > 3 && liveChanges > 3, `${changes} and ${liveChanges} changes`);
  assert.equal(stray, 0);
  const v = e.view('standings', byLine);
  assert.equal(v.groups.flatMap((g) => g.rows).length, e.view('standings', { ...byLine, updates: 'live' }).groups.flatMap((g) => g.rows).length);
  for (const g of v.groups) {
    assert.deepEqual(g.rows.map((r) => r.pos), g.rows.map((_, i) => i + 1));
    assert.ok(g.rows.slice(1).every((r) => r.gap && (r.gap.laps > 0 || r.gap.sec >= 0)));
    assert.equal(g.rows[0].gap, null);
  }
});

test('time won or lost appears once a lap, the same live and by the line', () => {
  const src = new DemoSource({ step: 1 / 20 });
  const e = new Engine();
  const gains = (updates) => JSON.stringify(e.view('standings', { rows: 40, otherRows: 10, updates }).groups
    .flatMap((g) => g.rows.map((r) => [r.idx, r.gains])).sort((a, b) => a[0] - b[0]));
  const crossings = () => [...e.laps.cars.values()].reduce((n, c) => n + c.last, 0);
  let [was, count, changes] = [null, 0, 0];
  for (let i = 0; i < 20 * 500; i++) {
    e.update(src.poll());
    if (i < 20 * 200 || i % 10) continue;
    const [now, seen] = [gains('live'), crossings()];
    assert.equal(now, gains('line'));
    if (was !== null && now !== was) {
      changes++;
      assert.notEqual(seen, count, 'changed in the middle of a lap');
    }
    [was, count] = [now, seen];
  }
  assert.ok(changes > 10, `${changes} changes`);
});

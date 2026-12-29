'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DemoSource } = require('../src/main/demo');
const { Engine } = require('../src/main/engine');

/** `order`: cars from first to last; `list`: what the results of the race say, `laps` done by its leader. */
function frame({ order, qualifying, list, laps = 0, state = 4, type = 'Race', num = 2 }) {
  const { telemetry, session } = new DemoSource({ step: 1 / 20, cars: 'sf23' }).poll();
  const n = session.DriverInfo.Drivers.length;
  const table = (cars, done) => cars.map((idx, i) => ({ Position: i + 1, ClassPosition: i, CarIdx: idx, FastestTime: -1, LastTime: -1, LapsComplete: i ? 0 : done }));
  const spread = Array.from({ length: 64 }, (_, i) => (i < n ? 0.9 - order.indexOf(i) * 0.01 : -1));
  return {
    sessionChanged: true,
    telemetry: { ...telemetry, SessionNum: num, SessionState: state, CarIdxLapDistPct: spread, CarIdxLap: spread.map((p) => (p < 0 ? -1 : 1)), CarIdxPosition: spread.map((p, i) => (p < 0 ? 0 : order.indexOf(i) + 1)) },
    session: {
      ...session,
      SessionInfo: { Sessions: [{ SessionNum: num, SessionType: type, ResultsPositions: list ? table(list, laps) : null }] },
      QualifyResultsInfo: qualifying ? { Results: qualifying.map((idx, i) => ({ Position: i, ClassPosition: i, CarIdx: idx })) } : null,
    },
  };
}
const all = Array.from({ length: new DemoSource({ cars: 'sf23' }).poll().session.DriverInfo.Drivers.length }, (_, i) => i);
const moved = (from, to) => {
  const list = [...all];
  list.splice(to, 0, ...list.splice(from, 1));
  return list;
};
const won = (e) => new Map(e.view('standings', { rows: 40, otherRows: 0 }).groups[0].rows.map((r) => [r.idx, r.won]));

test('places since the start come from the grid, not from qualifying', () => {
  const e = new Engine();
  const grid = moved(3, all.length - 1); // qualified fourth, started last
  e.update(frame({ order: grid, qualifying: all, list: grid, state: 3 }));
  assert.equal(won(e).get(3), null, 'nothing before the start');
  e.update(frame({ order: all, qualifying: all, list: grid }));
  assert.equal(won(e).get(3), all.length - 4);
  assert.equal(won(e).get(4), -1);
  assert.equal(won(e).get(0), 0);
  // From the first lap on the results hold the race: the grid stays.
  e.update(frame({ order: all, qualifying: all, list: all, laps: 1 }));
  assert.equal(won(e).get(3), all.length - 4);
  assert.equal(won(e).get(4), -1);
});

test('a race joined on its first lap still tells the grid, a later one falls back to qualifying', () => {
  const first = new Engine();
  const grid = moved(3, all.length - 1);
  first.update(frame({ order: all, qualifying: all, list: grid }));
  assert.equal(won(first).get(3), all.length - 4);
  const late = new Engine();
  late.update(frame({ order: moved(5, 0), qualifying: all, list: moved(5, 0), laps: 7 }));
  assert.equal(won(late).get(5), 5);
  assert.equal(won(late).get(0), -1);
  const unknown = new Engine();
  unknown.update(frame({ order: all, list: all, laps: 7 }));
  assert.ok([...won(unknown).values()].every((v) => v === null));
});

test('no places outside a race, and none kept from the race before', () => {
  const e = new Engine();
  e.update(frame({ order: all, qualifying: all, list: moved(3, 0) }));
  assert.equal(won(e).get(0), 1);
  e.update(frame({ order: all, qualifying: all, list: all, type: 'Lone Qualify', num: 3 }));
  assert.ok([...won(e).values()].every((v) => v === null));
  e.update(frame({ order: all, qualifying: all, list: all, laps: 4, num: 4 }));
  assert.equal(won(e).get(0), 0);
});

test('before the start the cars stand as they qualified, the first one too', () => {
  const e = new Engine();
  const grid = moved(3, 0);
  e.update(frame({ order: [], qualifying: grid, list: null, state: 3 })); // the sim has no places yet
  assert.deepEqual(e.view('standings', { rows: 40, otherRows: 0 }).groups[0].rows.map((r) => r.idx), grid);
});

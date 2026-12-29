'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DemoSource } = require('../src/main/demo');
const { Engine } = require('../src/main/engine');

const N = 20;
const time = (idx) => 100 + idx / 10;
/** A lone qualifying: every car set 100.0 s, 100.1 s, … in the order of its number; those in `gone` left the car. */
function frame(gone, { results = true, num = 1 } = {}) {
  const { telemetry, session } = new DemoSource({ step: 1 / 20, cars: 'sf23' }).poll();
  const by = (fn) => Array.from({ length: 64 }, (_, i) => (i < N && !gone.includes(i) ? fn(i) : -1));
  const table = Array.from({ length: N }, (_, i) => ({ Position: i + 1, ClassPosition: i, CarIdx: i, FastestTime: time(i), LastTime: i === 1 ? -1 : time(i) + 0.5 }));
  return {
    telemetry: {
      ...telemetry, SessionNum: num, CarIdxLapDistPct: by(() => 0.5), CarIdxPosition: by((i) => i + 1).map((v) => Math.max(0, v)),
      CarIdxBestLapTime: by(time), CarIdxLastLapTime: by((i) => time(i) + 0.5),
    },
    session: {
      ...session,
      SessionInfo: { Sessions: [
        { SessionNum: 0, SessionType: 'Practice', ResultsPositions: [{ Position: 1, ClassPosition: 0, CarIdx: 5, FastestTime: 90, LastTime: 91 }] },
        { SessionNum: 1, SessionType: 'Lone Qualify', ResultsPositions: results ? table : null },
      ] },
    },
  };
}
const rows = (f) => {
  const e = new Engine();
  e.update(f);
  return e.view('standings', { rows: 20, otherRows: 0 }).groups[0].rows;
};

test('times stay in Standings after drivers leave the car in qualifying', () => {
  const list = rows(frame([0, 1, 3, 13]));
  assert.deepEqual(list.map((r) => r.idx), Array.from({ length: N }, (_, i) => i));
  for (const r of list) assert.equal(r.best, time(r.idx));
  assert.equal(list[0].last, 100.5);
  assert.equal(list[1].last, null); // the last lap did not count
  assert.ok(Math.abs(list[3].gap.sec - 0.3) < 1e-9 && Math.abs(list[3].interval.sec - 0.1) < 1e-9);
  assert.deepEqual(list.filter((r) => r.fastest).map((r) => r.idx), [0]);
  assert.ok(list[0].out && !list[2].out);
});

test('the same when everybody has left', () => {
  assert.deepEqual(rows(frame(Array.from({ length: N }, (_, i) => i))).map((r) => r.best), Array.from({ length: N }, (_, i) => time(i)));
});

test('a new session does not show the times of the one before', () => {
  assert.ok(rows(frame([5], { results: false })).find((r) => r.idx === 5).best === null);
  assert.equal(rows(frame([5], { num: 0 })).find((r) => r.idx === 5).best, 90);
});

test('a last lap that is the best of its driver is marked, until the next lap', () => {
  const f = frame([4]);
  const set = (idx, last, best) => {
    f.telemetry.CarIdxLastLapTime[idx] = last;
    f.telemetry.CarIdxBestLapTime[idx] = best;
  };
  set(2, 99.5, 99.5); // the fastest of all too
  set(3, 100.29999, 100.3); // the same lap, rounded in one place
  set(6, 99.9, 100.6); // quicker, but it did not count
  Object.assign(f.session.SessionInfo.Sessions[1].ResultsPositions[4], { LastTime: time(4) }); // left the car after it
  f.session.SessionInfo.Sessions[1].ResultsPositions.forEach((r) => { if (r.CarIdx === 2) r.FastestTime = 99.5; });
  const improved = () => rows(f).filter((r) => r.improved).map((r) => r.idx).sort((a, b) => a - b);
  assert.deepEqual(improved(), [2, 3, 4]);
  set(2, 100.1, 99.5);
  assert.deepEqual(improved(), [3, 4]);
});

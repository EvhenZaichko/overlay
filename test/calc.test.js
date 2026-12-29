'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { lapsToFinish, pitWindow, FuelTracker, GapHistory, iRatingDeltas, strengthOfField, pctDiff } = require('../src/main/calc');

const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('lap-limited race: laps left count from the current position', () => {
  const base = { timeRemain: null, lapsTotal: 19, leaderLap: 100, playerLap: 100 };
  near(lapsToFinish({ ...base, leaderDone: 0, playerDone: 0, playerIsLeader: true }), 19);
  near(lapsToFinish({ ...base, leaderDone: 9.5, playerDone: 9.4, playerIsLeader: false }), 9.6);
});

test('lapped player stops when the leader finishes', () => {
  // Leader has 1 lap to go; the player, 1.5 laps back, completes the lap in progress then.
  near(lapsToFinish({
    timeRemain: null, lapsTotal: 20, leaderDone: 19, leaderLap: 100, playerDone: 17.5, playerLap: 105, playerIsLeader: false,
  }), 1.5);
});

test('timed race: the lap in progress at zero is finished', () => {
  near(lapsToFinish({
    timeRemain: 250, lapsTotal: null, leaderDone: 10.2, leaderLap: 100, playerDone: 10.2, playerLap: 100, playerIsLeader: true,
  }), 2.8);
  assert.equal(lapsToFinish({ timeRemain: null, lapsTotal: null }), null);
});

test('fuel per lap ignores pit laps and refuelling', () => {
  const f = new FuelTracker();
  let fuel = 50;
  const drive = (lap, { pit = false, refuel = 0 } = {}) => {
    for (let i = 0; i < 100; i++) {
      fuel -= 0.03;
      if (i === 50) fuel += refuel;
      f.update({ lap, fuel, pct: i / 100, onTrack: true, onPitRoad: pit && i === 50, caution: false });
    }
  };
  drive(1); drive(2); drive(3); drive(4, { pit: true, refuel: 20 }); drive(5); drive(6);
  const s = f.stats(5);
  assert.equal(s.laps, 3); // 2, 3, 5 (lap 1 did not start at a line crossing)
  near(s.avg, 3, 0.01);
});

test('pit window opens when one tank reaches the finish and closes when fuel runs out', () => {
  assert.equal(pitWindow({ toGo: 8, lapsLeft: 10, tankLaps: 30 }), null);
  assert.deepEqual(pitWindow({ toGo: 35, lapsLeft: 10, tankLaps: 30 }), { from: 5, to: 10 });
  assert.deepEqual(pitWindow({ toGo: 80, lapsLeft: 10, tankLaps: 30 }), { from: 10, to: 10 });
});

test('gap is the time between two cars at the same place', () => {
  const g = new GapHistory(100);
  for (let t = 0; t < 300; t += 1 / 60) {
    g.update(1, 1 + t / 100, t);
    g.update(2, 1 + (t - 4.2) / 100, t);
  }
  near(g.gap(1, 2), 4.2, 0.02);
  assert.equal(g.gap(2, 1), null);
});

test('iRating estimate rewards beating a stronger field and is near zero-sum', () => {
  const d = iRatingDeltas([1500, 3000, 2500, 2000]);
  assert.ok(d[0] > 50 && d[3] < 0);
  assert.ok(Math.abs(iRatingDeltas(new Array(20).fill(2000)).reduce((a, b) => a + b, 0)) < 15);
  near(strengthOfField([2000, 2000]), 2000, 1);
});

test('track difference wraps at the line', () => {
  near(pctDiff(0.01, 0.99), 0.02);
  near(pctDiff(0.99, 0.01), -0.02);
});

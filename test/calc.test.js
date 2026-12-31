'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { lapsToFinish, pitWindow, pitLaps, FuelTracker, GapHistory, iRatingDeltas, strengthOfField, pctDiff } = require('../src/main/calc');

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
  drive(1); drive(2); drive(3); drive(4);
  assert.equal(f.stats(5).laps, 2); // 2 and 3: lap 1 did not start at a line crossing, lap 4 is not over
  drive(5, { pit: true, refuel: 20 }); drive(6); drive(7); drive(8);
  const s = f.stats(5);
  assert.equal(s.laps, 2); // 6 and 7: lap 5 went through the pits, and what was before them counts no more
  near(s.avg, 3, 0.01);
});

test('pit window opens when one tank reaches the finish and closes when fuel runs out', () => {
  assert.equal(pitWindow({ toGo: 8, lapsLeft: 10, tankLaps: 30 }), null);
  assert.deepEqual(pitWindow({ toGo: 35, lapsLeft: 10, tankLaps: 30 }), { from: 5, to: 10 });
  assert.deepEqual(pitWindow({ toGo: 80, lapsLeft: 10, tankLaps: 30 }), { from: 10, to: 10 });
});

test('the laps to pit on are those that end by the pits while the window is open', () => {
  // The window is open from 5 to 10 laps from here; the way into the pits is 0.4 of a lap ahead, on lap 12.
  const laps = (o) => pitLaps({ window: { from: 5, to: 10 }, toEntry: 0.4, dry: 10, lap: 12, ...o });
  // The fifth time by the pits after this one is the first that is late enough, the ninth the last the fuel reaches.
  assert.deepEqual(laps({}), { first: 17, last: 21, now: false });
  assert.deepEqual(laps({ dry: 9.39 }), { first: 17, last: 20, now: false }, 'the thirstiest lap decides when it is over');
  // The window is open already: any lap will do, this one too.
  assert.deepEqual(pitLaps({ window: { from: 0, to: 3.2 }, toEntry: 0.4, dry: 3.1, lap: 12 }), { first: 12, last: 14, now: false });
  // A window too narrow to have the pits in it: the last lap the fuel lasts for.
  assert.deepEqual(pitLaps({ window: { from: 2.5, to: 2.9 }, toEntry: 0.4, dry: 2.9, lap: 12 }), { first: 14, last: 14, now: false });
  // Fuel for this lap and not for the next, or not even as far as the pits: there is no other lap.
  assert.deepEqual(pitLaps({ window: { from: 1.3, to: 1.3 }, toEntry: 0.4, dry: 1.3, lap: 12 }), { first: 12, last: 12, now: true });
  assert.deepEqual(pitLaps({ window: { from: 0.2, to: 0.2 }, toEntry: 0.4, dry: 0.2, lap: 12 }), { first: 12, last: 12, now: true });
  // Just past the way in: the next one is a whole lap ahead and belongs to the lap after.
  assert.deepEqual(pitLaps({ window: { from: 0, to: 2.5 }, toEntry: 0.98, dry: 2.5, lap: 13 }), { first: 13, last: 14, now: false });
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

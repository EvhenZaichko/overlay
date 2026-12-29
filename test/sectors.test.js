'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { CarClock, SectorLog } = require('../src/main/sectors');
const { DemoSource } = require('../src/main/demo');
const { Engine, VAR_NAMES } = require('../src/main/engine');
const { openIbt } = require('../src/main/ibt');

const STARTS = [0, 0.3, 0.7];
const OPTIONS = { reference: 'best' };

/** Drives one car through `times`, sector by sector from the line. */
function drive(log, idx, times, spoiledAt = -1) {
  let begin = 0;
  times.forEach((sec, i) => {
    const k = i % 3;
    const from = Math.floor(i / 3) + STARTS[k];
    const to = Math.floor((i + 1) / 3) + STARTS[(i + 1) % 3];
    for (let s = 0; s < sec; s += 1 / 60) {
      log.update(idx, 1, from + ((to - from) * s) / sec, begin + s, i === spoiledAt && s > 1 && s < 2);
    }
    begin += sec;
  });
  return begin;
}

test('sector times, colours and the optimal lap', () => {
  const log = new SectorLog();
  log.setStarts(STARTS);
  // The first sector is not timed: the car was already in it when first seen.
  const end = drive(log, 1, [20, 40, 30, 21, 39, 31, 20, 41, 5]);
  const v = log.view(1, 1, end, OPTIONS);
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.03, `${a} instead of ${b}`);
  near(v.sectors[0].sec, 20);
  near(v.sectors[1].sec, 41);
  near(v.sectors[0].delta, -1);
  near(v.sectors[1].delta, 2);
  assert.deepEqual(v.sectors.map((s) => s.mark), ['record', 'slower', null]);
  assert.deepEqual(v.sectors.map((s) => s.current), [false, false, true]);
  near(v.sectors[2].running, 5);
  near(v.optimal, 89);
});

test('a new lap starts with empty sectors, only the last one stays for three seconds', () => {
  const log = new SectorLog();
  log.setStarts(STARTS);
  const end = drive(log, 1, [20, 40, 30, 21, 39, 31, 1]); // a second into lap three
  const held = log.view(1, 1, end + 1.9, OPTIONS).sectors;
  assert.deepEqual(held.map((s) => s.mark), [null, null, 'slower']);
  assert.ok(Math.abs(held[2].sec - 31) < 0.03 && Math.abs(held[2].delta - 1) < 0.03);
  assert.deepEqual(held.map((s) => s.current), [true, false, false]);
  const v = log.view(1, 1, end + 2.1, OPTIONS);
  assert.deepEqual(v.sectors.map((s) => [s.sec, s.delta, s.mark]), [[null, null, null], [null, null, null], [null, null, null]]);
  assert.deepEqual(v.sectors.map((s) => s.current), [true, false, false]);
  [21, 39, 30].forEach((sec, k) => assert.ok(Math.abs(v.sectors[k].target - sec) < 0.03));
  assert.ok(Math.abs(v.optimal - 90) < 0.05);
});

test('a rival takes the record, and an unclean sector counts for nothing', () => {
  const log = new SectorLog();
  log.setStarts(STARTS);
  drive(log, 2, [19, 38, 29, 19, 38, 29, 5]);
  drive(log, 1, [20, 40, 30, 20, 30, 5], 4); // sector two of lap two: 30 s, but off the track
  const own = log.view(1, 1, 200, OPTIONS).sectors;
  assert.deepEqual(own.map((s) => s.mark), ['own', 'void', null]);
  assert.ok(Math.abs(own[1].target - 40) < 0.03, 'the cut did not become the best');
  const rival = log.view(1, 1, 200, { ...OPTIONS, reference: 'class' }).sectors;
  assert.ok(Math.abs(rival[0].delta - 1) < 0.03);
});

test('a tow or a jump leaves the sector untimed; all the sectors of a track are shown', () => {
  const log = new SectorLog();
  log.setStarts(STARTS);
  log.update(1, 1, 1.1, 0, false);
  log.update(1, 1, 1.12, 1, false);
  log.update(1, 1, 1.9, 2, false);
  assert.ok(log.view(1, 1, 3, OPTIONS).sectors.every((s) => s.sec === null && s.running === null));
  log.setStarts([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6]);
  log.update(1, 1, 2.15, 4, false);
  const shown = () => log.view(1, 1, 4, OPTIONS).sectors.map((s) => s.n);
  assert.deepEqual(shown(), [1, 2, 3, 4, 5, 6, 7]);
  log.setStarts([]);
  assert.equal(log.view(1, 1, 4, OPTIONS), null);
});

test('the overlay is as big as the track needs', () => {
  const { WIDGETS, sanitize } = require('../src/main/widgets');
  const s = sanitize('sectors', { columns: 5, x: 1, y: 2 }); // a leftover choice from before
  assert.ok(!('columns' in s) && s.x === 1);
  const size = (sectors) => Object.values(WIDGETS.sectors.size(s, { sectors }));
  assert.deepEqual(size(2), [276, 92]);
  assert.deepEqual(size(3), [276, 92]);
  assert.deepEqual(size(4), [364, 92]);
  assert.deepEqual(size(8), [716, 92]);
  assert.deepEqual(size(9), [452, 152]); // 5 and 4
  assert.deepEqual(size(17), [540, 212]); // 6, 6 and 5
  assert.deepEqual(Object.values(WIDGETS.sectors.size(s)), size(4));
});

test('demo sectors add up to the lap', () => {
  const src = new DemoSource({ step: 1 / 30 });
  const e = new Engine();
  let frame = src.poll();
  while (!(frame.telemetry.Lap === 13 && frame.telemetry.LapDistPct > 0.01)) { e.update(frame); frame = src.poll(); }
  e.update(frame);
  const v = e.view('sectors', OPTIONS);
  assert.deepEqual(v.sectors.slice(0, 3).map((s) => s.sec), [null, null, null], 'the new lap has no results yet');
  const sum = e.sectors.cars.get(frame.telemetry.PlayerCarIdx).last.reduce((a, r) => a + r.sec, 0);
  assert.equal(v.sectors.length, 4);
  assert.ok(Math.abs(sum - frame.telemetry.LapLastLapTime) < 0.003, `${sum} and ${frame.telemetry.LapLastLapTime}`);
  assert.ok(v.optimal && v.optimal <= v.best + 1e-9, `${v.optimal} and ${v.best}`);
  frame = src.poll();
  frame.telemetry.LapBestLapTime = v.optimal - 1; // set before the program was started
  e.update(frame);
  assert.equal(e.view('sectors', OPTIONS).optimal, null);
});

const dir = path.join(os.homedir(), 'Documents', 'iRacing', 'telemetry');
const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.ibt')) : [];
test('own sectors leave out the jumps of the session clock', { skip: !files.length }, () => {
  const f = openIbt(path.join(dir, files[0]));
  const starts = f.session.SplitTimeInfo.Sectors.map((x) => x.SectorStartPct);
  const player = f.session.DriverInfo.DriverCarIdx;
  const all = (v, rest) => Object.assign(new Array(64).fill(rest), { [player]: v });
  const rows = Array.from({ length: f.count }, (_, i) => f.row(i, VAR_NAMES));
  const crossed = []; // when the car reached each sector start; the clock of this recording has no jumps
  rows.forEach((r, i) => {
    const p = rows[i - 1];
    const k = p ? starts.findIndex((v, n) => (n ? p.LapDistPct < v && r.LapDistPct >= v : p.LapDistPct > 0.9 && r.LapDistPct < 0.1)) : -1;
    if (k < 0) return;
    const [a, b] = [p.LapDistPct, k ? r.LapDistPct : r.LapDistPct + 1];
    crossed.push({ k, at: p.SessionTime + ((r.SessionTime - p.SessionTime) * ((k ? starts[k] : 1) - a)) / (b - a) });
  });
  for (const lost of [0, 3]) { // rows we did not get to read: none, or every third
    const e = new Engine();
    let [held, skew] = [null, 0];
    rows.forEach((r, i) => {
      if (i % 4 === 0) held = r; // other cars' positions may change less often
      if (i % 500 === 250) skew += [1, 1, -1, 1, -1][Math.floor(i / 500) % 5] / 60;
      if (lost && i % lost === 1) return;
      e.update({
        telemetry: { ...r, SessionTime: r.SessionTime + skew, CarIdxLap: all(held.Lap, -1), CarIdxLapDistPct: all(held.LapDistPct, -1) },
        session: f.session, sessionChanged: !e.t,
      });
    });
    const { last } = e.sectors.cars.get(player);
    assert.ok(crossed.length > 2);
    crossed.slice(1).forEach(({ at }, i) => {
      const { k, at: from } = crossed[i];
      assert.ok(Math.abs(last[k].sec - (at - from)) < 0.001, `sector ${k + 1}: ${last[k].sec} and ${at - from}`);
    });
  }
});

test('the car clock keeps to the times of the sim through a jump seen live', () => {
  const { trackLength, rows } = require('./fixtures/clock-jump.json');
  const off = (every) => {
    const clock = new CarClock();
    const diffs = rows.filter((_, i) => i % every === 0).map(([session, pct, speed, sim]) => clock.update({ session, pct, speed, trackLength }) - sim);
    return Math.max(...diffs) - Math.min(...diffs);
  };
  const plain = rows.map(([session, , , sim]) => session - sim);
  assert.ok(Math.max(...plain) - Math.min(...plain) > 0.016, 'the session clock jumps here');
  for (const every of [1, 2, 3, 5]) assert.ok(off(every) < 0.0005, `${off(every)} with one row in ${every}`);
});

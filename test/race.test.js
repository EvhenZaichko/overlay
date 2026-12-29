'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DemoSource } = require('../src/main/demo');
const { Engine } = require('../src/main/engine');

const first = (cars = 'gt3') => {
  const src = new DemoSource({ step: 1 / 20, cars });
  return { src, e: new Engine(), f: src.poll() };
};

test('Standings count the laps of the leader, Relative your own', () => {
  const { src, e } = first();
  for (let i = 0; i < 20 * 120; i++) {
    e.update(src.poll());
    if (i % 40) continue;
    const m = e.meta();
    const lead = Math.max(...src.cars.map((c) => c.lap)) + 1;
    assert.equal(m.lap, lead);
    assert.ok(m.lapsEstimate > lead);
    const { meta } = e.view('standings', { rows: 12, otherRows: 3 });
    assert.deepEqual([meta.lap, meta.lapsEstimate], [m.lap, m.lapsEstimate]);
    const own = e.view('relative', { ahead: 3, behind: 3 }).meta;
    assert.equal(own.lap, e.t.Lap);
    assert.equal(own.lapsEstimate, Math.round(e.field().me.progress - 1 + e.lapsToFinish()));
  }
  const lead = src.cars.reduce((a, b) => (b.lap + b.pct > a.lap + a.pct ? b : a));
  assert.ok(e.meta().lap > e.t.Lap, 'the player is a lap behind the LMP2 leader');
  // 45 minutes at the leader's pace
  assert.ok(Math.abs(e.meta().lapsEstimate - (45 * 60) / lead.lapTime) <= 1.5);
  const own = e.view('relative', { ahead: 3, behind: 3 }).meta;
  assert.ok(own.lap < e.meta().lap && own.lapsEstimate < e.meta().lapsEstimate);
});

test('after the flag the count stops at the length of the race', () => {
  const { e, f } = first();
  const at = (state, laps, pct, time, extra = {}) => {
    const t = { ...f.telemetry, SessionTime: time, SessionState: state, SessionTimeRemain: 0, ...extra };
    t.CarIdxLap = f.telemetry.CarIdxLap.map((v, i) => (v < 0 ? v : i ? laps - 1 : laps));
    t.CarIdxLapDistPct = f.telemetry.CarIdxLapDistPct.map((v) => (v < 0 ? v : pct));
    e.update({ telemetry: t, session: f.session });
    const m = e.meta();
    return [m.lap, m.lapsTotal || m.lapsEstimate];
  };
  assert.deepEqual(at(4, 24, 0.9, 3000), [24, 24]);
  assert.deepEqual(at(4, 24, 0.99, 3001), [24, 24]);
  assert.deepEqual(at(5, 25, 0.01, 3002), [24, 24]);
  assert.deepEqual(at(5, 25, 0.6, 3060), [24, 24]);
  assert.deepEqual(at(5, 26, 0.2, 3100, { SessionLapsTotal: 20 }), [20, 20]);
});

test('a lapped driver finishes the lap they are on', () => {
  const { e, f } = first();
  const at = (state, lead, own, time) => {
    const t = { ...f.telemetry, SessionTime: time, SessionState: state, SessionTimeRemain: 0, Lap: Math.floor(own) };
    const pos = (i) => (i === t.PlayerCarIdx ? own : lead - i / 1000);
    t.CarIdxLap = f.telemetry.CarIdxLap.map((v, i) => (v < 0 ? v : Math.floor(pos(i))));
    t.CarIdxLapDistPct = f.telemetry.CarIdxLapDistPct.map((v, i) => (v < 0 ? v : pos(i) % 1));
    e.update({ telemetry: t, session: f.session });
    return [e.view('standings', { rows: 12, otherRows: 3 }).meta, e.view('relative', { ahead: 3, behind: 3 }).meta].map((m) => `${m.lap}/${m.lapsEstimate}`);
  };
  assert.deepEqual(at(4, 24.95, 23.45, 3000), ['24/24', '23/23']);
  assert.deepEqual(at(5, 25.001, 23.5, 3005), ['24/24', '23/23']);
  assert.deepEqual(at(5, 25.5, 24.001, 3060), ['24/24', '23/23']);
});

test('outside a race the laps are your own and never above the limit', () => {
  const { e, f } = first();
  const session = structuredClone(f.session);
  session.SessionInfo.Sessions[0].SessionType = 'Lone Qualify';
  e.update({ telemetry: { ...f.telemetry, Lap: 3, SessionLapsTotal: 2 }, session });
  const m = e.meta();
  assert.deepEqual([m.lap, m.lapsTotal, m.lapsEstimate], [2, 2, null]);
});

test('XD: whoever has to give time back, rivals and you', () => {
  const { e, f } = first();
  const flags = f.telemetry.CarIdxSessionFlags.map((v, i) => (i === 9 ? 0xc0000 : 0x40000));
  e.update({ telemetry: { ...f.telemetry, CarIdxSessionFlags: flags }, session: f.session });
  const marked = () => {
    const s = e.view('standings', { rows: 24, otherRows: 8 }).groups.flatMap((g) => g.rows).filter((r) => r.cut).map((r) => r.idx);
    const v = e.view('relative', { ahead: 23, behind: 23 });
    return [s, [...v.ahead, v.me, ...v.behind].filter((r) => r.cut).map((r) => r.idx)];
  };
  assert.deepEqual(marked(), [[9], [9]]);
  e.update({ telemetry: { ...f.telemetry, CarIdxSessionFlags: undefined, SessionFlags: 0x80004 }, session: null });
  assert.deepEqual(marked(), [[13], [13]]);
});

test('a penalty and a meatball are told for every car, in both tables', () => {
  const { DemoSource: Demo } = require('../src/main/demo');
  const f = new Demo({ step: 1 / 20 }).poll();
  const e = new Engine();
  const read = (flags, own = 4) => {
    e.update({ telemetry: { ...f.telemetry, SessionFlags: own, CarIdxSessionFlags: f.telemetry.CarIdxSessionFlags.map((v, i) => flags[i] || 0x40000) }, session: f.session });
    const s = e.view('standings', { rows: 24, otherRows: 8 }).groups.flatMap((g) => g.rows);
    const v = e.view('relative', { ahead: 8, behind: 8 });
    const pick = (rows) => Object.fromEntries(rows.filter((r) => r.flag).map((r) => [r.idx, r.flag]));
    return [pick(s), pick([...v.ahead, v.me, ...v.behind])];
  };
  assert.deepEqual(read({}), [{}, {}]);
  const seen = { 12: 'black', 14: 'meatball' };
  assert.deepEqual(read({ 12: 0x50000, 14: 0x140000 }), [seen, seen]);
  assert.deepEqual(read({ 12: 0x150000 })[0], { 12: 'black' }, 'the penalty first');
  assert.deepEqual(read({ 12: 0xc0000 })[0], {}, 'giving time back is not a penalty');
  assert.deepEqual(read({}, 0x100004)[1], { 13: 'meatball' }, 'yours from your own flags');
});

test('a race over laps has no clock unless its time can run out', () => {
  const { e, f } = first();
  const at = (SessionLapsTotal, SessionTimeTotal) => {
    e.update({ telemetry: { ...f.telemetry, SessionLapsTotal, SessionTimeTotal, SessionTimeRemain: SessionTimeTotal - 60 }, session: f.session });
    const m = e.meta();
    return [m.remain, m.total, m.lapsTotal];
  };
  assert.deepEqual(at(12, 86400), [null, null, 12]);
  assert.deepEqual(at(12, 1800), [1740, 1800, 12]);
  assert.deepEqual(at(32767, 86400), [86340, 86400, null], 'a race of 24 hours');
  assert.deepEqual(at(32767, 604800), [null, null, null]);
});

test('AI drivers have no rating, so none is forecast', () => {
  const { e, f } = first();
  const forecast = (rating) => {
    const session = structuredClone(f.session);
    for (const d of session.DriverInfo.Drivers) d.IRating = rating(d);
    e.update({ ...f, session, sessionChanged: true });
    return e.view('standings', { rows: 40, otherRows: 0 }).groups[0].rows.map((r) => r.delta);
  };
  const me = f.session.DriverInfo.DriverCarIdx;
  assert.ok(forecast((d) => (d.CarIdx === me ? 1 : 0)).every((d) => d === null));
  assert.ok(forecast((d) => (d.CarIdx === me ? 2500 : 0)).every((d) => d === null), 'nobody to win it from');
  const mixed = forecast((d) => (d.CarIdx % 2 ? 1500 + d.CarIdx : 0));
  assert.ok(mixed.some((d) => d > 0) && mixed.some((d) => d < 0) && mixed.some((d) => d === null));
});

test('gaps in Relative are the estimate of the sim, all the way round the lap', () => {
  const { e, f } = first();
  const me = f.session.DriverInfo.DriverCarIdx;
  const lap = f.session.DriverInfo.Drivers.find((d) => d.CarIdx === me).CarClassEstLapTime;
  // A track with a fast first half: a car halfway round by distance has less than half of the time behind it.
  const est = (p) => lap * (p < 0.5 ? p * 0.8 : 0.4 + (p - 0.5) * 1.2);
  const other = f.session.DriverInfo.Drivers.find((d) => d.CarIdx !== me && d.CarClassID === f.session.DriverInfo.Drivers.find((x) => x.CarIdx === me).CarClassID).CarIdx;
  for (let mine = 0.023; mine < 1; mine += 0.07) { // nobody exactly on the line, where the estimate is 0
    for (let d = -0.49; d < 0.5; d += 0.07) {
      const his = (mine + d + 1) % 1;
      const t = { ...f.telemetry, LapDistPct: mine, CarIdxLapDistPct: f.telemetry.CarIdxLapDistPct.map((_, i) => (i === me ? mine : i === other ? his : -1)) };
      t.CarIdxEstTime = t.CarIdxLapDistPct.map((p) => (p < 0 ? 0 : est(p)));
      e.update({ telemetry: t, session: f.session });
      const v = e.view('relative', { ahead: 3, behind: 3 });
      const [c] = [...v.ahead, ...v.behind];
      const real = est(his) - est(mine) + (mine + d >= 1 ? lap : mine + d < 0 ? -lap : 0);
      assert.ok(Math.abs(c.sec - real) < 1e-6, `${mine.toFixed(2)} and ${his.toFixed(2)}: ${c.sec}, not ${real}`);
    }
  }
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pushToPassSeconds } = require('../src/main/calc');
const { DemoSource } = require('../src/main/demo');
const { Engine } = require('../src/main/engine');
const { Recharge } = require('../src/main/push');
const { PitStore } = require('../src/main/pits');

const rows = (e) => {
  const v = e.view('relative', { ahead: 3, behind: 3 });
  return [...v.ahead, v.me, ...v.behind];
};

test('push-to-pass seconds: plain numbers and float bits', () => {
  assert.equal(pushToPassSeconds(200), 200);
  assert.equal(pushToPassSeconds(0x41a00000), 200); // 20.0f
  assert.ok(Math.abs(pushToPassSeconds(0x3e4ccccd) - 2) < 1e-5); // 0.2f
  for (const none of [0, -1, undefined, null, false]) assert.equal(pushToPassSeconds(none), 0);
});

test('Super Formula race shows what everyone has left', () => {
  const src = new DemoSource({ step: 1 / 20, cars: 'sf23' });
  const e = new Engine();
  const since = src.cars.map((c) => ({ on: c.pushOn, at: 0 }));
  const seen = { own: 0, rival: 0, waiting: 0 };
  for (let i = 0; i < 20 * 300; i++) {
    e.update(src.poll());
    src.cars.forEach((c, k) => { if (c.pushOn !== since[k].on) since[k] = { on: c.pushOn, at: i }; });
    if (i % 20) continue;
    for (const r of rows(e)) {
      const c = src.cars[r.idx];
      const own = c.name === 'You';
      assert.ok(r.push && Math.abs(r.push.sec - c.push) <= 1);
      // The sim keeps silent about rivals: their time has to fall by a second first, and to rest before it counts as released.
      if (own || i - since[r.idx].at > 40) assert.equal(r.push.on, c.pushOn && c.push > 0, `${c.name} at ${i / 20} s`);
      if (r.push.on) seen[own ? 'own' : 'rival']++;
      if (!own && r.push.ready < 1) seen.waiting++;
    }
  }
  assert.ok(seen.own && seen.rival > 20 && seen.waiting > 20, JSON.stringify(seen));
  // Used up is 0; a car that never reported any stays blank.
  const rival = rows(e)[0].idx;
  const frame = src.poll();
  frame.telemetry.CarIdxP2P_Count[rival] = 0;
  e.update(frame);
  const left = e.pushToPass(e.drivers.get(rival));
  assert.equal(left.sec, 0);
  e.pushes.clear();
  assert.equal(e.pushToPass(e.drivers.get(rival)), null);
});

test('no limit and no wait in testing and practice, nothing in qualifying', () => {
  const run = (type) => {
    const src = new DemoSource({ step: 1 / 20, cars: 'sf23' });
    const e = new Engine();
    const push = [];
    [false, true, false].forEach((on, i) => {
      const frame = src.poll();
      if (frame.session) for (const x of frame.session.SessionInfo.Sessions) x.SessionType = type;
      Object.assign(frame.telemetry, { P2P_Count: 999, P2P_Status: on }); // 999: seen live in testing
      e.update(frame);
      push.push(e.view('relative', { ahead: 1, behind: 1 }).me.push);
    });
    return push;
  };
  for (const type of ['Offline Testing', 'Practice']) {
    assert.deepEqual(run(type).map((p) => p && [p.unlimited, p.on, p.ready]), [[true, false, 1], [true, true, 1], [true, false, 1]]);
  }
  assert.deepEqual(run('Lone Qualify'), [null, null, null]);
});

test('Advanced Inputs shows your own push-to-pass, the same as Relative', () => {
  const src = new DemoSource({ step: 1 / 20, cars: 'sf23' });
  const e = new Engine();
  const seen = new Set();
  for (let i = 0; i < 20 * 200; i++) {
    e.update(src.poll());
    if (i % 10) continue;
    const { push } = e.view('combo', {});
    assert.deepEqual(push, e.view('relative', { ahead: 1, behind: 1 }).me.push);
    seen.add(push.on ? 'on' : push.ready < 1 ? 'wait' : 'ready');
  }
  assert.equal(seen.size, 3);
  const gt3 = new Engine();
  gt3.update(new DemoSource({ step: 1 / 20 }).poll());
  assert.equal(gt3.view('combo', {}).push, null);
});

test('cars without push-to-pass show nothing', () => {
  const src = new DemoSource({ step: 1 / 20 });
  const e = new Engine();
  for (let i = 0; i < 100; i++) e.update(src.poll());
  assert.ok(rows(e).every((r) => r.push === null));
});

test('the recharge runs from the release and a caution clears it', () => {
  const src = new DemoSource({ step: 1 / 20, cars: 'sf23' });
  const e = new Engine();
  const first = src.poll();
  e.update(first);
  const T = first.telemetry.SessionTime;
  const at = (sec, on, flags = 0x4) => {
    const { telemetry } = src.poll();
    e.update({ telemetry: { ...telemetry, SessionTime: T + sec, SessionFlags: flags, P2P_Count: 150, P2P_Status: on } });
    return (seconds) => {
      e.recharge.seconds = seconds;
      return e.view('relative', { ahead: 1, behind: 1 }).me.push;
    };
  };
  assert.deepEqual(at(1, false)(100), { sec: 150, on: false, ready: 1, unlimited: false });
  assert.equal(at(2, true)(100).on, true);
  assert.equal(at(10, false)(100).ready, 0);
  const half = at(60, false);
  assert.ok(Math.abs(half(100).ready - 0.5) < 1e-9);
  assert.ok(Math.abs(half(110).ready - 50 / 110) < 1e-9);
  assert.ok(at(109.9, false)(100).ready < 1);
  const end = at(110, false);
  assert.equal(end(100).ready, 1);
  assert.ok(end(110).ready < 1);
  at(111, true);
  at(112, false);
  assert.equal(at(113, false, 0x4000)(100).ready, 0, 'not available under caution');
  assert.equal(at(114, false)(100).ready, 1, 'available right after it');
});

test('a rival who leaves or joins the world is not taken for pushing', () => {
  const src = new DemoSource({ step: 1 / 20, cars: 'sf23' });
  const e = new Engine();
  const f = src.poll();
  const bits = (sec) => new Int32Array(new Float32Array([sec / 10]).buffer)[0];
  const at = (time, raw) => {
    const t = { ...f.telemetry, SessionTime: time, CarIdxP2P_Count: [...f.telemetry.CarIdxP2P_Count] };
    t.CarIdxP2P_Count[3] = raw;
    e.update({ telemetry: t, session: f.session });
    const { on, ready } = e.pushToPass(e.drivers.get(3));
    return [on, +ready.toFixed(2)];
  };
  assert.deepEqual(at(1000, bits(67)), [false, 1]);
  assert.deepEqual(at(1001, -1), [false, 1]);
  assert.deepEqual(at(1002, bits(67)), [false, 1]);
  assert.deepEqual(at(1003, bits(66)), [true, 1]);
  assert.deepEqual(at(1004, bits(65)), [true, 1]);
  assert.deepEqual(at(1005.5, bits(65)), [true, 1]);
  assert.deepEqual(at(1006, bits(65)), [false, 0.02]); // two seconds since the last second fell
  assert.deepEqual(at(1054, bits(65)), [false, 0.5]);
  assert.deepEqual(at(1055, bits(200)), [false, 0.51]); // a refill is no push
});

test('Standings show the same as Relative, and what a driver had when leaving the car', () => {
  const src = new DemoSource({ step: 1 / 20, cars: 'sf23' });
  const e = new Engine();
  const table = () => new Map(e.view('standings', { rows: 40, otherRows: 0 }).groups[0].rows.map((r) => [r.idx, r]));
  const used = new Set();
  let frame;
  for (let i = 0; i < 20 * 240; i++) {
    e.update(frame = src.poll());
    if (i % 40) continue;
    const all = table();
    const near = e.view('relative', { ahead: 3, behind: 3 });
    for (const r of [...near.ahead, near.me, ...near.behind]) assert.deepEqual(all.get(r.idx).push, r.push);
    for (const r of all.values()) if (r.push.on) used.add(r.idx);
  }
  assert.ok(used.size > 3);
  let pushing;
  while (!pushing) {
    e.update(frame = src.poll());
    pushing = [...table().values()].find((r) => r.push.on && !r.me);
  }
  const { idx, push: { sec } } = pushing;
  const left = structuredClone(frame.telemetry);
  Object.assign(left, { SessionTime: left.SessionTime + 0.05 });
  for (const [name, v] of [['CarIdxP2P_Count', -1], ['CarIdxTrackSurface', -1], ['CarIdxLapDistPct', -1]]) left[name][idx] = v;
  e.update({ telemetry: left, session: null });
  const gone = table().get(idx);
  assert.deepEqual([gone.out, gone.push.sec, gone.push.on], [true, sec, false]);

  const gt3 = new Engine();
  gt3.update(new DemoSource({ step: 1 / 20 }).poll());
  assert.ok(gt3.view('standings', { rows: 12, otherRows: 3 }).groups.every((g) => g.rows.every((r) => r.push === null)));
});

test('the recharge time is learnt from who pushes again and when', () => {
  const after = (...waits) => {
    const r = new Recharge();
    for (const [wait, own] of waits) r.again(wait, own);
    return [r.seconds, r.sure];
  };
  assert.deepEqual(after(), [100, false]);
  assert.deepEqual(after([103, true]), [100, true], 'you pushed again too soon for 110');
  assert.deepEqual(after([103, false]), [100, false], 'one rival may be a glitch');
  assert.deepEqual(after([103, false], [101, false]), [100, true]);
  assert.deepEqual(after([110.5], [111], [112], [160]), [100, false], 'long waits say nothing');
  assert.deepEqual(after([110.5], [111], [112], [118]), [110, false]);
  assert.deepEqual(after([103], [110.5], [111], [112], [118]), [100, false], 'somebody was sooner');
  assert.deepEqual(after([3, true], [40, true], [98, true]), [100, false], 'impossible waits are glitches');
  assert.deepEqual(after([110.5], [111], [112], [118], [102, true]), [100, true], 'proof beats a guess');

  const r = new Recharge();
  assert.equal(r.refused(60), false, 'too early on any track');
  assert.equal(r.refused(104), true);
  assert.deepEqual([r.seconds, r.sure, r.refused(104)], [110, false, false]);
  r.again(104, true);
  assert.deepEqual([r.seconds, r.refused(104), r.seconds], [100, false, 100]);
});

test('your own press that does nothing shows the long recharge, and the track remembers it', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-push-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const race = (store, press, works, change = {}) => {
    const src = new DemoSource({ step: 1 / 20, cars: 'sf23' });
    const e = new Engine({ pitStore: store });
    const first = src.poll();
    e.update(first);
    const T = first.telemetry.SessionTime;
    for (let s = 0.25; s <= press + 2; s += 0.25) {
      const on = (s > 1 && s < 5) || (works && s >= press);
      const button = (s > 1 && s < 1.5) || (s >= press && s < press + 0.5);
      // Rivals keep still, so only your own car can teach.
      e.update({ telemetry: { ...first.telemetry, SessionTime: T + s, IsOnTrack: true, OnPitRoad: false, P2P_Count: 150, P2P_Status: on, PushToPass: button, ...change } });
    }
    return [e.recharge.seconds, e.recharge.sure];
  };
  assert.deepEqual(race(null, 109, false), [110, false]); // released at 5 s, pressed 104 s later
  assert.deepEqual(race(null, 109, true), [100, true]);
  assert.deepEqual(race(null, 60, false), [100, false]);
  assert.deepEqual(race(null, 109, false, { OnPitRoad: true }), [100, false], 'no pushing in the pits');
  assert.deepEqual(race(null, 109, false, { SessionFlags: 0x4000 }), [100, false], 'nor under caution');

  const store = new PitStore(dir);
  race(store, 109, false);
  const src = new DemoSource({ step: 1 / 20, cars: 'sf23' });
  const next = new Engine({ pitStore: store });
  next.update(src.poll());
  assert.equal(next.recharge.seconds, 110);
  assert.deepEqual(race(store, 109, true), [100, true]);
  assert.deepEqual(race(store, 109, false), [100, true], 'proven for good');
  const [file] = fs.readdirSync(dir).filter((n) => n.endsWith('-push.json'));
  const track = file.replace('-push.json', '');
  assert.deepEqual(store.loadPush(track), { seconds: 100, sure: true });
  fs.writeFileSync(path.join(dir, file), '{"seconds":7}');
  assert.equal(store.loadPush(track), null);
});

test('a race full of rivals teaches the recharge without your help', () => {
  const run = (extra) => {
    const src = new DemoSource({ step: 1 / 10, cars: 'sf23' });
    const e = new Engine();
    const was = src.cars.map((c) => c.pushOn);
    for (let i = 0; i < 10 * 600; i++) {
      const f = src.poll();
      src.cars.forEach((c, k) => {
        if (was[k] && !c.pushOn) c.pushAt += extra;
        was[k] = c.pushOn;
      });
      Object.assign(f.telemetry, { P2P_Status: false, P2P_Count: 200 });
      e.update(f);
    }
    return e.recharge.seconds;
  };
  assert.equal(run(0), 100);
  assert.equal(run(10), 110);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DemoSource } = require('../src/main/demo');
const { LapRecorder, LapStore } = require('../src/main/telemetry');
const { RivalRecorder, VAR_NAMES, counts } = require('../src/main/rivals');

const PLAYER = 13;
const lapSeconds = new DemoSource().track.lap;

/** Watches the demo race; `change` may alter a frame, or drop it by returning null. Also what every car's laps took. */
function watch(seconds, { cars = 'gt3', change = (f) => f, type = 'Race' } = {}) {
  const src = new DemoSource({ step: 1 / 60, cars });
  const laps = [];
  const rec = new RivalRecorder((lap) => laps.push(lap));
  const times = new Map(); // car -> every lap time the sim gave it
  let first = null;
  for (let i = 0; i < seconds * 60; i++) {
    const frame = src.poll();
    frame.session.SessionInfo.Sessions[0].SessionType = type;
    first ??= frame.telemetry.SessionTime;
    const seen = change(frame, frame.telemetry.SessionTime - first);
    if (!seen) continue;
    rec.update(seen, 1e12 + (i * 1000) / 60);
    seen.telemetry.CarIdxLastLapTime.forEach((v, idx) => {
      const list = times.get(idx) || [];
      if (v > 0 && list[list.length - 1] !== v) times.set(idx, [...list, v]);
    });
  }
  return { laps, rec, src, times, session: src.poll().session };
}
const plain = watch(lapSeconds * 4.2);
const classOf = (session, idx) => session.DriverInfo.Drivers.find((d) => d.CarIdx === idx).CarClassID;

test('the fastest lap of the others in your class is kept, each one faster than the one before', () => {
  const { laps, times, session } = plain;
  assert.ok(laps.length >= 1, `${laps.length} laps`);
  const mine = classOf(session, PLAYER);
  const names = new Map(session.DriverInfo.Drivers.map((d) => [d.UserName, d.CarIdx]));
  for (const { meta } of laps) {
    const idx = names.get(meta.driver.name);
    assert.notEqual(idx, PLAYER, 'never your own');
    assert.equal(classOf(session, idx), mine, 'of your class');
    assert.ok(times.get(idx).some((v) => Math.abs(v - meta.time) < 1e-4), 'with the time the sim gave it');
    assert.ok(meta.counted && !meta.pit && meta.fuel === null);
    assert.equal(meta.car.name, session.DriverInfo.Drivers[PLAYER].CarScreenName, 'filed with your car, to be compared with your laps');
  }
  assert.deepEqual(laps.map((l) => l.meta.time), [...laps.map((l) => l.meta.time)].sort((a, b) => b - a), 'only ever a faster one');
  assert.equal(new Set(laps.map((l) => l.meta.time)).size, laps.length);
  // Whole laps seen from line to line: the first of each car began before we looked.
  const seen = [...times].filter(([idx]) => idx !== PLAYER && classOf(session, idx) === mine).flatMap(([, list]) => list.slice(1));
  assert.ok(Math.abs(laps.at(-1).meta.time - Math.min(...seen)) < 1e-4, 'the last one is the fastest of all');
});

test('such a lap has the time, the speed, the gear and the steering wheel for every metre, and nothing else', () => {
  const { meta, data } = plain.laps.at(-1);
  assert.deepEqual(Object.keys(data).sort(), ['gear', 'speed', 'steer', 'time']);
  assert.equal(data.time.length, 4631);
  assert.equal(data.time[0], 0);
  assert.ok(Math.abs(data.time.at(-1) / 10000 - meta.time) < 1e-3);
  assert.ok(data.time.every((v, i) => !i || v >= data.time[i - 1]), 'time never runs back');
  // The speed is the way along the track by the time it took: over the lap it is the length by the lap time.
  const mean = (data.time.length - 1) / (data.time.at(-1) / 10000) * 3.6;
  const speeds = data.speed.map((v) => v / 10);
  assert.ok(Math.min(...speeds) > 20 && Math.max(...speeds) < 400 && Math.max(...speeds) > mean && Math.min(...speeds) < mean, `${Math.min(...speeds)} to ${Math.max(...speeds)} km/h`);
});

test('the speed worked out for a car is the one it drove at', () => {
  // Your own car, looked at as somebody else's: the recorder of your laps has the real speed.
  const src = new DemoSource({ step: 1 / 60 });
  const [own, seen] = [[], []];
  const mine = new LapRecorder((lap) => own.push(lap));
  const rec = new RivalRecorder((lap) => seen.push(lap));
  const player = src.poll().session.DriverInfo.Drivers[PLAYER].UserName;
  for (let i = 0; i < lapSeconds * 3.2 * 60; i++) {
    const frame = src.poll();
    mine.update(frame, 1e12 + i);
    rec.best = Infinity; // every lap, not only the fastest
    rec.update({ ...frame, telemetry: { ...frame.telemetry, PlayerCarIdx: PLAYER - 1 } }, 1e12 + i);
  }
  const twice = seen.filter((l) => l.meta.driver.name === player);
  assert.ok(twice.length >= 2);
  for (const lap of twice) {
    const real = own.find((l) => Math.abs(l.meta.time - lap.meta.time) < 1e-3);
    assert.ok(real, 'the same lap, with the same time');
    const off = lap.data.speed.map((v, i) => Math.abs(v - real.data.speed[i]) / 10).sort((a, b) => a - b);
    // The demo car's speed is not quite its way by its time; in a recorded race half the places were within 0.4 km/h.
    assert.ok(off[off.length >> 1] < 3 && off.at(-1) < 10, `off by ${off[off.length >> 1]} km/h mostly, ${off.at(-1)} at worst`);
    assert.ok(Math.max(...lap.data.time.map((v, i) => Math.abs(v - real.data.time[i]))) < 500, 'and it is at the same place at the same time, to 0.05 s');
  }
});

test('only a race and qualifying count, and nothing is learnt from a replay', () => {
  assert.deepEqual(['Race', 'Lone Qualify', 'Open Qualify', 'Practice', 'Offline Testing', 'Warmup', ''].map(counts), [true, true, true, false, false, false, false]);
  assert.ok(watch(lapSeconds * 3.2, { type: 'Open Qualify' }).laps.length >= 1);
  assert.equal(watch(lapSeconds * 3.2, { type: 'Practice' }).laps.length, 0);
  assert.equal(watch(lapSeconds * 3.2, { change: (f) => ({ ...f, telemetry: { ...f.telemetry, IsReplayPlaying: true } }) }).laps.length, 0);
});

test('you need not be in the car, and a session of its own starts anew', () => {
  const out = watch(lapSeconds * 3.2, { change: (f) => ({ ...f, telemetry: { ...f.telemetry, IsOnTrack: false, LapDistPct: -1 } }) });
  assert.ok(out.laps.length >= 1);

  const best = Math.min(...plain.laps.map((l) => l.meta.time));
  const two = (f) => ({ ...f, session: { ...f.session, SessionInfo: { Sessions: [...f.session.SessionInfo.Sessions, { SessionNum: 1, SessionType: 'Race' }] } } });
  const next = watch(lapSeconds * 6.4, { change: (f, t) => (t < lapSeconds * 3.2 ? two(f) : { ...two(f), telemetry: { ...f.telemetry, SessionNum: 1 } }) });
  const times = next.laps.map((l) => l.meta.time);
  const turn = times.findIndex((v, i) => i && v > times[i - 1]);
  assert.ok(turn > 0, 'the second session keeps a lap though the first had a faster one');
  assert.ok(times.slice(0, turn).length >= 1 && times.slice(turn).length >= 1 && best > 0);
});

test('a lap not seen whole, through the pits or by a car out of the world is not kept', () => {
  const fastest = plain.laps.at(-1);
  const idx = plain.session.DriverInfo.Drivers.find((d) => d.UserName === fastest.meta.driver.name).CarIdx;
  const set = (name, value) => (f) => ({ ...f, telemetry: { ...f.telemetry, [name]: f.telemetry[name].map((v, i) => (i === idx ? value : v)) } });
  const without = (change) => watch(lapSeconds * 4.2, { change }).laps.every((l) => l.meta.driver.name !== fastest.meta.driver.name || l.meta.time !== fastest.meta.time);
  assert.ok(without(set('CarIdxOnPitRoad', true)), 'through the pits');
  assert.ok(without(set('CarIdxLastLapTime', -1)), 'no time from the sim');
  assert.ok(without(set('CarIdxP2P_Status', true)), 'with push-to-pass');
  let lap = null;
  const gone = (f, t) => { // out of the world for a moment in every lap
    lap ??= f.telemetry.CarIdxLap[idx];
    return f.telemetry.CarIdxLapDistPct[idx] > 0.5 && f.telemetry.CarIdxLapDistPct[idx] < 0.51 ? set('CarIdxLapDistPct', -1)(f, t) : f;
  };
  assert.ok(without(gone), 'not seen whole');
  assert.ok(watch(lapSeconds * 4.2, { change: (f, t) => (Math.floor(t) % 20 < 3 ? null : f) }).laps.length === 0, 'holes in the data of every lap');
});

test('in the Super Formula a lap with push-to-pass is not the one to learn from', () => {
  // A rival there does not say that it pushes: only its time left falls, in whole seconds.
  const src = new DemoSource({ step: 1 / 60, cars: 'sf23' });
  const laps = [];
  const rec = new RivalRecorder((lap) => laps.push(lap));
  const names = new Map(src.poll().session.DriverInfo.Drivers.map((d) => [d.UserName, d.CarIdx]));
  const pushed = new Set(); // 'car lap' of every lap in which the time left fell
  const was = new Map();
  let all = 0;
  for (let i = 0; i < lapSeconds * 6.2 * 60; i++) {
    const frame = src.poll();
    const t = frame.telemetry;
    t.CarIdxP2P_Count.forEach((raw, idx) => {
      const key = `${idx} ${t.CarIdxLap[idx]}`;
      if (was.has(idx) && was.get(idx).raw !== raw) {
        pushed.add(key);
        pushed.add(was.get(idx).key); // at the line the two counters may be a frame apart
      }
      was.set(idx, { raw, key });
    });
    rec.best = Infinity; // every lap that counts, to see which ones do
    rec.update(frame, 1e12 + i);
    all = Math.max(all, ...t.CarIdxLap);
  }
  assert.ok(pushed.size > 10, 'they do push in this race');
  assert.ok(laps.length >= 5, `${laps.length} laps without`);
  for (const { meta } of laps) assert.ok(!pushed.has(`${names.get(meta.driver.name)} ${meta.lap}`), `lap ${meta.lap} of car ${names.get(meta.driver.name)}`);
  assert.ok(all > 3);
});

test('the sim is asked for every variable such a lap needs', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/main/rivals.js'), 'utf8');
  const used = [...code.matchAll(/\bt\.([A-Z]\w+)/g)].map(([, name]) => name);
  assert.ok(used.length > 8);
  for (const name of used) assert.ok(VAR_NAMES.includes(name), name);
  const main = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8');
  assert.match(main, /RIVAL_VARS\]/, 'and the reader of the sim is given them');
});

test('on the disk the fastest of the others takes the place of the one before, and comes back without what it lacks', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-rivals-'));
  try {
    const store = new LapStore(dir);
    const [slow, fast] = [plain.laps[0], plain.laps.at(-1)];
    assert.notEqual(slow, fast);
    const first = await store.save(slow, 'rival 1');
    assert.equal(first.replaces, undefined);
    assert.match(first.id, / lap \d+ of \w+\.lap$/, 'named apart from a lap of yours that began in the same second');
    const second = await store.save(fast, 'rival 1');
    assert.deepEqual(second.replaces, [first.id]);
    assert.deepEqual((await store.list()).map((l) => l.id), [second.id]);
    assert.deepEqual(fs.readdirSync(path.join(dir, path.dirname(second.id))), [path.basename(second.id)], 'the file of the slower one is gone');
    assert.equal((await store.list())[0].driver.name, fast.meta.driver.name);

    const other = await store.save(slow, 'rival 2'); // another session: both stay
    assert.equal(other.replaces, undefined);
    assert.equal((await store.list()).length, 2);

    const lap = await new LapStore(dir).load(second.id);
    assert.equal(lap.data.speed.length, 4631);
    assert.ok(Math.abs(lap.data.speed[2000] - fast.data.speed[2000] / 10) < 1e-3);
    assert.deepEqual([lap.data.throttle, lap.data.brake, lap.data.x, lap.data.y], [null, null, null, null]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('two of them written at once leave the faster one, also when the program closes meanwhile', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-rivals-'));
  try {
    const store = new LapStore(dir);
    const [slow, fast] = [plain.laps[0], plain.laps.at(-1)];
    const both = await Promise.all([store.save(slow, 'rival 1'), store.save(fast, 'rival 1')]);
    assert.equal(both[0], null, 'the first was overtaken before it was written');
    assert.deepEqual((await store.list()).map((l) => l.time), [fast.meta.time]);
    assert.deepEqual(fs.readdirSync(path.join(dir, path.dirname(both[1].id))), [path.basename(both[1].id)]);

    // One on the disk, the next overtaken while it is written: the third replaces both.
    const [mid, quick] = [plain.laps.at(-2), { meta: { ...fast.meta, lap: 99, time: 1 }, data: fast.data }];
    const [second, third] = await Promise.all([store.save(mid, 'rival 1'), store.save(quick, 'rival 1')]);
    assert.equal(second, null);
    assert.deepEqual(third.replaces.length, 2);
    assert.ok(third.replaces.includes(both[1].id));
    assert.deepEqual(fs.readdirSync(path.join(dir, path.dirname(both[1].id))), [path.basename(third.id)]);
    await store.save(fast, 'rival 1'); // back to where it was, for what follows

    const closing = new LapStore(dir);
    await closing.list();
    closing.save(slow, 'rival 1').catch(() => {});
    closing.save(fast, 'rival 1').catch(() => {});
    closing.finish();
    await new Promise((r) => setTimeout(r, 300)); // the interrupted writes end
    const left = fs.readdirSync(path.join(dir, path.dirname(both[1].id))).filter((x) => x.endsWith('.lap'));
    assert.deepEqual(left, [path.basename(both[1].id)]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('your own laps are proposed for comparing, one of somebody else waits to be chosen', async () => {
  const { propose } = await import('../src/manager/compare.js');
  const lap = (id, time, o = {}) => ({ id, at: Number(id), time, counted: true, pit: false, ...o });
  const rival = lap('9', 80, { driver: { name: 'Fast One' } });
  assert.deepEqual(propose([rival, lap('3', 90), lap('2', 92)]), { a: '3', b: '2' });
  assert.deepEqual(propose([rival, lap('3', 90)]), { a: '3', b: '9' }, 'against your only lap');
  assert.deepEqual(propose([rival, lap('3', 90), lap('2', 92)], { a: '9', b: '3' }), { a: '9', b: '3' }, 'a choice of it stays');
});

test('a gap just under a minute does not read 60.0', async () => {
  const { gap } = await import('../src/overlay/dom.js');
  assert.deepEqual([59.94, 59.95, 59.999, 60, 61.5, 125].map((sec) => gap({ sec })), ['59.9', '01:00', '01:00', '01:00', '01:01', '02:05']);
  assert.deepEqual([gap(null), gap({ laps: 2 }), gap({ sec: 0.04 })], ['-', '2L', '0.0']);
});

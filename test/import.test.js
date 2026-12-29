'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const { DemoSource } = require('../src/main/demo');
const { LapRecorder, LapStore, VAR_NAMES } = require('../src/main/telemetry');
const { importFiles, ibtLaps } = require('../src/main/import');

const PLAYER = 13;
const lapSeconds = new DemoSource().track.lap;
const BOOLS = ['IsOnTrack', 'IsReplayPlaying', 'OnPitRoad'];
const INTS = ['SessionNum', 'Lap', 'Gear', 'PlayerCarMyIncidentCount', 'PlayerTrackSurface', 'PlayerTrackSurfaceMaterial'];
const GROUND = ['PlayerTrackSurfaceMaterial', 'TireLF_RumblePitch', 'TireLR_RumblePitch', 'TireRF_RumblePitch', 'TireRR_RumblePitch']; // not in the files of an older sim, nor in the demo
const SIZE = { 1: 1, 2: 4, 4: 4, 5: 8 };

/** The demo car driven for a while: its frames, and the laps the program itself keeps of them. */
function drive(seconds) {
  const src = new DemoSource({ step: 1 / 60 });
  const frames = [];
  const laps = [];
  const rec = new LapRecorder((lap) => laps.push(lap));
  for (let i = 0; i < seconds * 60; i++) {
    const frame = src.poll();
    frames.push(frame);
    rec.update(frame, 1.7e12 + frame.telemetry.SessionTime * 1000);
  }
  return { frames, laps, me: frames[0].session.DriverInfo.Drivers[PLAYER].UserName };
}
const driven = drive(lapSeconds * 3.3);

/** A telemetry file as iRacing writes it, with the variables a lap needs. */
function writeIbt(file, frames, began = 1.7e9) {
  const there = VAR_NAMES.filter((name) => !GROUND.includes(name) || frames[0].telemetry[name] !== undefined);
  const vars = there.map((name) => ({ name, type: name === 'SessionTime' ? 5 : BOOLS.includes(name) ? 1 : INTS.includes(name) ? 2 : 4 }));
  let bufLen = 0;
  for (const v of vars) {
    v.offset = bufLen;
    bufLen += SIZE[v.type];
  }
  const session = Buffer.from(`${yaml.dump(frames[0].session).replace(/: ''$/gm, ':')}\0`); // the sim leaves what is empty bare
  const varHeaderOffset = 144;
  const sessionInfoOffset = varHeaderOffset + vars.length * 144;
  const start = sessionInfoOffset + session.length;
  const head = Buffer.alloc(start);
  [2, 1, 60, 0, session.length, sessionInfoOffset, vars.length, varHeaderOffset, 1, bufLen].forEach((v, i) => head.writeInt32LE(v, i * 4));
  head.writeInt32LE(start, 52);
  head.writeBigInt64LE(BigInt(began), 112);
  head.writeDoubleLE(0, 120);
  vars.forEach((v, i) => {
    const o = varHeaderOffset + i * 144;
    head.writeInt32LE(v.type, o);
    head.writeInt32LE(v.offset, o + 4);
    head.writeInt32LE(1, o + 8);
    head.write(v.name, o + 16, 'latin1');
  });
  session.copy(head, sessionInfoOffset);
  const rows = Buffer.alloc(bufLen * frames.length);
  frames.forEach(({ telemetry: t }, i) => {
    for (const v of vars) {
      const at = i * bufLen + v.offset;
      const value = Number(t[v.name] ?? 0);
      if (v.type === 5) rows.writeDoubleLE(value, at);
      else if (v.type === 4) rows.writeFloatLE(value, at);
      else if (v.type === 2) rows.writeInt32LE(value, at);
      else rows.writeUInt8(value ? 1 : 0, at);
    }
  });
  fs.writeFileSync(file, Buffer.concat([head, rows]));
}

const temp = async (run) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-import-'));
  try {
    await run(dir, new LapStore(path.join(dir, 'laps')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test('a telemetry file of iRacing gives the same laps as driving them here', () => temp(async (dir) => {
  const file = path.join(dir, 'friend.ibt');
  writeIbt(file, driven.frames);
  const { laps, driver } = await ibtLaps(file);
  assert.equal(driver, driven.me);
  assert.ok(driven.laps.length >= 2);
  assert.deepEqual(laps.map((l) => l.meta.lap), driven.laps.map((l) => l.meta.lap));
  laps.forEach(({ meta, data }, i) => {
    const real = driven.laps[i];
    assert.ok(Math.abs(meta.time - real.meta.time) < 2e-3 && meta.counted, `${meta.time} for ${real.meta.time}`);
    assert.equal(meta.track.name, 'Demo');
    assert.ok(Math.abs(meta.at - real.meta.at) < 1000, 'when it was driven, by the clock of the file');
    assert.deepEqual(Object.keys(data), Object.keys(real.data), 'pedals, map and all');
    assert.ok(data.throttle.every((v, k) => Math.abs(v - real.data.throttle[k]) <= 10) && Math.max(...data.brake) > 500);
    assert.ok(data.x.every((v, k) => Math.abs(v - real.data.x[k]) < 50), 'the same way over the ground, to 5 m');
    assert.ok(!('under' in data) && !('kerb' in data), 'the file does not tell what the car was on');
  });
}));

test('a telemetry file that tells what the car was on gives laps that know it', () => temp(async (dir) => {
  const file = path.join(dir, 'ground.ibt');
  // For the second half of every lap the left wheels are on a rumble strip; for some metres the car is in the gravel.
  const on = (pct) => ({
    PlayerTrackSurface: pct > 0.2 && pct < 0.21 ? 0 : 3, PlayerTrackSurfaceMaterial: pct > 0.2 && pct < 0.21 ? 24 : 1,
    TireLF_RumblePitch: pct > 0.5 ? 40 : 0, TireLR_RumblePitch: 0, TireRF_RumblePitch: 0, TireRR_RumblePitch: 0,
  });
  writeIbt(file, driven.frames.map((f) => ({ ...f, telemetry: { ...f.telemetry, ...on(f.telemetry.LapDistPct) } })));
  const { laps } = await ibtLaps(file);
  assert.ok(laps.length >= 2);
  for (const { data } of laps) {
    const n = data.time.length - 1;
    assert.deepEqual([0.1, 0.205, 0.3, 0.7].map((at) => data.under[Math.round(at * n)]), [1, 124, 1, 1]);
    assert.deepEqual([0.1, 0.4, 0.6, 0.9].map((at) => data.kerb[Math.round(at * n)]), [0, 0, 1, 1]);
  }
}));

test('laps of somebody else come in under their name, your own as yours, and none twice', () => temp(async (dir, store) => {
  const file = path.join(dir, 'friend.ibt');
  writeIbt(file, driven.frames);
  const first = await importFiles([file], store, { me: 'Somebody Else' });
  assert.deepEqual([first.added.length, first.skipped, first.errors], [driven.laps.length, 0, []]);
  for (const lap of first.added) {
    assert.deepEqual([lap.driver.name, lap.imported, lap.by], [driven.me, true, driven.me]);
    assert.match(lap.id, /^demo_.+\/.+ lap \d+ of \w+\.lap$/);
  }
  const again = await importFiles([file], store, { me: 'Somebody Else' });
  assert.deepEqual([again.added.length, again.skipped], [0, driven.laps.length], 'already here');

  const own = await importFiles([file], store, { me: driven.me }); // your own file, from before the program kept laps
  assert.equal(own.added.length, driven.laps.length);
  assert.ok(own.added.every((lap) => !lap.driver && lap.imported));

  const back = await new LapStore(path.join(dir, 'laps')).list();
  assert.equal(back.length, driven.laps.length * 2);
  const { data } = await store.load(first.added[0].id);
  assert.ok(data.throttle && data.brake && data.x, 'with everything to compare');
}));

test('a lap file of another Apex Overlay tells whose it is', () => temp(async (dir, store) => {
  const theirs = new LapStore(path.join(dir, 'theirs'));
  const saved = await theirs.save(driven.laps[0]); // as their program kept it: `by` is their name
  assert.equal(saved.by, driven.me);
  const file = path.join(dir, 'theirs', saved.id);
  const got = await importFiles([file], store, { me: 'Me Myself' });
  assert.deepEqual(got.errors, []);
  assert.deepEqual([got.added[0].driver.name, got.added[0].time, got.added[0].imported], [driven.me, saved.time, true]);
  assert.equal((await importFiles([file], store, { me: 'Me Myself' })).skipped, 1);
  const { data } = await store.load(got.added[0].id);
  assert.deepEqual(Array.from(data.gear), driven.laps[0].data.gear);

  // The fastest lap of a rival, sent on: the name in it stays.
  const rival = await theirs.save({ meta: { ...driven.laps[1].meta, driver: { name: 'Quick Rival', number: '7' } }, data: driven.laps[1].data });
  const sent = await importFiles([path.join(dir, 'theirs', rival.id)], store, { me: driven.me });
  assert.equal(sent.added[0].driver.name, 'Quick Rival');
}));

test('a table of a lap, as Garage 61 exports it, becomes a lap of the track and car looked at', () => temp(async (dir, store) => {
  const real = driven.laps[0];
  const rows = driven.frames.map((f) => f.telemetry).filter((t) => t.Lap === real.meta.lap);
  const table = ['Speed,LapDistPct,Brake,Throttle,RPM,SteeringWheelAngle,Gear,Clutch', ...rows.map((t) => [t.Speed, t.LapDistPct, t.Brake, t.Throttle, t.RPM, t.SteeringWheelAngle, t.Gear, 0].join(','))].join('\r\n');
  const file = path.join(dir, 'Garage 61 - Fast Friend - Demo.csv');
  fs.writeFileSync(file, table);
  const into = await store.save(real);

  const nowhere = await importFiles([file], store, {});
  assert.match(nowhere.errors[0], /open a lap of that track and car first/);
  const got = await importFiles([file], store, { into });
  assert.deepEqual(got.errors, []);
  const [lap] = got.added;
  assert.ok(Math.abs(lap.time - real.meta.time) < 0.03, `${lap.time} for ${real.meta.time}: no clock in the table, 60 rows a second`);
  assert.deepEqual([lap.driver.name, lap.track.name, lap.car.id, lap.session.type], ['Garage 61 - Fast Friend - Demo', 'Demo', real.meta.car.id, 'Imported']);
  const { data } = await store.load(lap.id);
  assert.equal(data.speed.length, real.data.speed.length);
  const off = (key, per) => Math.max(...Array.from(data[key], (v, i) => Math.abs(v - real.data[key][i] / per)));
  assert.ok(off('speed', 10) < 2 && off('throttle', 10) <= 100 && off('steer', 10) < 5, 'in the units of the program');
  assert.ok(Math.max(...data.brake) > 50 && Math.max(...data.throttle) > 99);
  assert.deepEqual([data.x, data.y], [null, null], 'no map without Lat and Lon');

  // With the place on the ground, a clock, quoted names and other units: per cent, km/h, degrees.
  const lat = (i) => 50 + Math.sin(i / 900) / 100;
  const lon = (i) => 5 + Math.cos(i / 900) / 100;
  const other = ['"Time";"LapDistPct";"Speed";"Throttle";"Brake";"Steering";"Gear";"Lat";"Lon"', ...rows.map((t, i) => [100 + i / 60, t.LapDistPct, t.Speed * 3.6, t.Throttle * 100, t.Brake * 100, (t.SteeringWheelAngle * 180) / Math.PI, t.Gear, lat(i), lon(i)].join(';'))].join('\n');
  const second = path.join(dir, 'other units.csv');
  fs.writeFileSync(second, other);
  const more = await importFiles([second], store, { into });
  assert.deepEqual(more.errors, []);
  const two = (await store.load(more.added[0].id)).data;
  assert.ok(Math.max(...Array.from(two.speed, (v, i) => Math.abs(v - data.speed[i]))) < 0.5 && Math.max(...two.throttle) <= 100.01);
  assert.ok(two.x && Math.max(...two.x) - Math.min(...two.x) > 500, 'a map from Lat and Lon, in metres');
  assert.ok(Math.abs(more.added[0].time - lap.time) < 0.02);
}));

test('a file with no lap in it says why, and the others still come in', () => temp(async (dir, store) => {
  const good = path.join(dir, 'good.ibt');
  writeIbt(good, driven.frames);
  const short = path.join(dir, 'short.ibt');
  writeIbt(short, driven.frames.slice(0, 600));
  const junk = path.join(dir, 'junk.lap');
  fs.writeFileSync(junk, 'not a lap\n at all');
  const text = path.join(dir, 'notes.txt');
  fs.writeFileSync(text, 'hello');
  const half = path.join(dir, 'half.csv');
  fs.writeFileSync(half, ['Speed,LapDistPct', ...Array.from({ length: 300 }, (_, i) => `50,${i / 1000}`)].join('\n'));
  const noCols = path.join(dir, 'cols.csv');
  fs.writeFileSync(noCols, 'a,b\n1,2');
  const into = await store.save(driven.laps[0]);
  const { added, errors } = await importFiles([short, junk, text, half, noCols, path.join(dir, 'gone.ibt'), good], store, { into, me: 'Else' });
  assert.equal(added.length, driven.laps.length);
  assert.equal(errors.length, 6);
  assert.match(errors[0], /^short\.ibt: no whole lap in it$/);
  assert.match(errors[1], /^junk\.lap: not a lap of Apex Overlay/);
  assert.match(errors[2], /^notes\.txt: not a kind of file/);
  assert.match(errors[3], /^half\.csv: this table is not one whole lap$/);
  assert.match(errors[4], /^cols\.csv: this table has no LapDistPct and Speed columns$/);
  assert.match(errors[5], /^gone\.ibt: /);
}));

test('what B did differently in a corner is told in metres and km/h, and where it loses the most', async () => {
  const { cornerFacts, cornerStory, losses } = await import('../src/manager/compare.js');
  // 1000 m: flat out, braking from `brake` m down to `low` km/h at 500 m, on the throttle again from `power` m.
  const lap = (brake, low, power) => ({
    speed: Float32Array.from({ length: 1001 }, (_, i) => (i < brake ? 200 : i <= 500 ? 200 - ((200 - low) * (i - brake)) / (500 - brake) : Math.min(200, low + (i - 500) * 0.4))),
    brake: Float32Array.from({ length: 1001 }, (_, i) => (i >= brake && i < 500 ? 80 : 0)),
    throttle: Float32Array.from({ length: 1001 }, (_, i) => (i < brake || i >= power ? 100 : 0)),
  });
  const corner = { from: 0.2, to: 0.9, bend: [0.4, 0.6] };
  const a = lap(400, 80, 520);
  assert.deepEqual(cornerFacts(a, corner), { brake: 0.4, slowest: 80, at: 0.5, power: 0.52 });
  assert.deepEqual(cornerStory(a, lap(385, 76, 540), corner, 1000), ['brakes 15 m earlier', 'is 4 km/h slower at the slowest point (76 against 80)', 'is back on full throttle 20 m later']);
  assert.deepEqual(cornerStory(a, lap(410, 83, 520), corner, 1000), ['brakes 10 m later', 'is 3 km/h faster at the slowest point (83 against 80)']);
  assert.deepEqual(cornerStory(a, lap(401, 80, 521), corner, 1000), [], 'a metre or two is nothing');
  // A lap of somebody else on the track has no pedals: the speed still tells.
  const bare = { speed: lap(385, 76, 540).speed, brake: null, throttle: null };
  assert.deepEqual(cornerStory(a, bare, corner, 1000), ['is 4 km/h slower at the slowest point (76 against 80)']);
  assert.deepEqual(cornerFacts(bare, corner), { brake: null, slowest: 76, at: 0.5, power: null });

  const corners = [0.31, -0.19, 0.02, 0.18, null, -0.02, 0.1, 0.05].map((gap, i) => ({ n: i + 1, gap }));
  const [lost, won] = losses(corners);
  assert.deepEqual([lost.map((c) => c.n), won.map((c) => c.n)], [[1, 4, 7], [2]]);
  assert.deepEqual(losses([{ n: 1, gap: null }]), [[], []]);
});

test('settings from a file edited by hand land on a step of their slider', () => {
  const { sanitize } = require('../src/main/widgets');
  assert.deepEqual([12.5, 6.2, 99, -3, 12].map((rows) => sanitize('standings', { rows }).rows), [13, 6, 40, 6, 12]);
  assert.deepEqual([1.03, 0.52, 2.5, 1.25].map((scale) => sanitize('standings', { scale }).scale), [1.05, 0.5, 2.5, 1.25]);
  assert.deepEqual([0.44, 0.5, 3].map((reserve) => sanitize('fuel', { reserve }).reserve), [0.4, 0.5, 3]);
});

test('a sector of just under a minute is written as a minute', async () => {
  const { seconds } = await import('../src/overlay/widgets/sectors.js');
  assert.deepEqual([59.9994, 59.9996, 60, 119.9996, 61.25, 5.5, null].map((v) => seconds(v)), ['59.999', '1:00.000', '1:00.000', '2:00.000', '1:01.250', '5.500', '-']);
  assert.deepEqual([59.96, 12.34].map((v) => seconds(v, 1)), ['1:00.0', '12.3']);
});

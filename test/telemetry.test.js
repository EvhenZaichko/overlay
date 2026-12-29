'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DemoSource } = require('../src/main/demo');
const { LapRecorder, LapStore, VAR_NAMES, footing, resample } = require('../src/main/telemetry');

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'apex-laps-'));

/** Drives the demo car; `change` may alter a frame, or drop it by returning null. */
function drive(seconds, change = (f) => f) {
  const src = new DemoSource({ step: 1 / 60 });
  const laps = [];
  const rec = new LapRecorder((lap) => laps.push(lap));
  let first = null;
  for (let i = 0; i < seconds * 60; i++) {
    const frame = src.poll();
    first ??= frame.telemetry.SessionTime;
    const seen = change(frame, frame.telemetry.SessionTime - first);
    if (seen) rec.update(seen, 1e12 + i * 1000 / 60);
  }
  return { laps, rec, src };
}
const lapSeconds = new DemoSource().track.lap;
const plain = drive(lapSeconds * 3.2);

test('whole laps are kept with the time the sim gave them', () => {
  const { laps } = plain;
  assert.ok(laps.length >= 2, `${laps.length} laps`);
  for (const { meta, data } of laps) {
    assert.ok(meta.counted && !meta.pit && meta.incidents === 0);
    assert.equal(meta.track.name, 'Demo');
    assert.equal(meta.session.type, 'Race');
    assert.equal(data.time.length, 4631, 'one for every metre, and the line at both ends');
    assert.equal(data.time[0], 0);
    assert.ok(Math.abs(data.time.at(-1) / 10000 - meta.time) < 1e-3);
    assert.ok(data.time.every((v, i) => !i || v >= data.time[i - 1]), 'time never runs back');
    assert.ok(Math.max(...data.throttle) <= 1000 && Math.max(...data.brake) > 500);
    assert.deepEqual([data.x[0], data.y[0], data.x.at(-1), data.y.at(-1)].map(Math.abs), [0, 0, 0, 0], 'the map closes');
    assert.ok(Math.max(...data.x) - Math.min(...data.x) > 5000, 'and is as wide as the circuit');
  }
  assert.deepEqual(laps.map((l) => l.meta.lap), laps.map((_, i) => laps[0].meta.lap + i));
  assert.equal(new Set(laps.map((l) => l.meta.session.at)).size, 1, 'one session');
});

test('the time of the sim may come later, or not at all', () => {
  const late = [];
  const delayed = drive(lapSeconds * 2.2, (f) => {
    late.push(f.telemetry.LapLastLapTime);
    return { ...f, telemetry: { ...f.telemetry, LapLastLapTime: late[Math.max(0, late.length - 50)] } };
  });
  assert.deepEqual(delayed.laps.map((l) => [l.meta.time, l.meta.counted]), plain.laps.slice(0, delayed.laps.length).map((l) => [l.meta.time, true]));

  const none = drive(lapSeconds * 2.2, (f) => ({ ...f, telemetry: { ...f.telemetry, LapLastLapTime: -1 } }));
  assert.ok(none.laps.length >= 1);
  none.laps.forEach(({ meta }, i) => {
    assert.equal(meta.counted, false);
    assert.ok(Math.abs(meta.time - plain.laps[i].meta.time) < 0.02, 'timed here instead');
  });
});

test('a lap not driven whole is not kept', () => {
  const full = plain.laps.length;
  const at = lapSeconds * 1.5; // somewhere in a lap that would have been kept
  const cases = {
    'got out of the car': (f, t) => (t > at && t < at + 1 ? { ...f, telemetry: { ...f.telemetry, IsOnTrack: false } } : f),
    'a hole in the data': (f, t) => (t > at && t < at + 3 ? null : f),
    towed: (f, t) => (t > at && t < at + 1 ? { ...f, telemetry: { ...f.telemetry, PlayerCarTowTime: 5 } } : f),
    'a replay': (f, t) => (t > at && t < at + 1 ? { ...f, telemetry: { ...f.telemetry, IsReplayPlaying: true } } : f),
  };
  for (const [name, change] of Object.entries(cases)) assert.equal(drive(lapSeconds * 3.2, change).laps.length, full - 1, name);
  assert.equal(drive(lapSeconds * 3.2, (f) => ({ ...f, telemetry: { ...f.telemetry, IsOnTrack: false } })).laps.length, 0);
});

test('pits and incidents are noted', () => {
  const { laps } = drive(lapSeconds * 2.2, (f, t) => ({ ...f, telemetry: { ...f.telemetry, OnPitRoad: t > lapSeconds * 1.5 && t < lapSeconds * 1.5 + 2, PlayerCarMyIncidentCount: t > lapSeconds * 1.5 ? 6 : 4 } }));
  assert.ok(laps.some((l) => l.meta.pit && l.meta.incidents === 2));
});

test('news of the session counts even without a new frame, and a closed sim is forgotten', () => {
  const src = new DemoSource({ step: 1 / 60 });
  const rec = new LapRecorder(() => {});
  const first = src.poll();
  rec.update({ ...first, telemetry: null });
  assert.equal(rec.info.track.name, 'Demo');
  rec.restart();
  assert.equal(rec.info, null);
});

test('a lap tells how many corners the sim counts on its track', () => {
  const told = drive(lapSeconds * 2.2, (f) => ({ ...f, session: { ...f.session, WeekendInfo: { ...f.session.WeekendInfo, TrackNumTurns: 11 } } }));
  assert.deepEqual(told.laps.map((l) => l.meta.track.turns), told.laps.map(() => 11));
  assert.ok(told.laps.length && plain.laps.every((l) => l.meta.track.turns === 0), '0 when it does not');
});

test('a lap keeps what the car was on, when the sim tells it', () => {
  // As the sim told it at Spa: the road, the right wheels on a rumble strip, the paint beside it, the gravel.
  const sim = (material, where, pitches) => ({ PlayerTrackSurfaceMaterial: material, PlayerTrackSurface: where, TireLF_RumblePitch: pitches[0], TireRF_RumblePitch: pitches[1], TireLR_RumblePitch: pitches[2], TireRR_RumblePitch: pitches[3] });
  assert.deepEqual(footing(sim(1, 3, [0, 0, 0, 0])), { under: 1, kerb: 0 });
  assert.deepEqual(footing(sim(1, 3, [0, 40.2, 0, 0])), { under: 1, kerb: 2 });
  assert.deepEqual(footing(sim(11, 3, [0, 0, 24.1, 0])), { under: 11, kerb: 1 });
  assert.deepEqual(footing(sim(9, 3, [22, 0, 0, 21])), { under: 9, kerb: 3 });
  assert.deepEqual(footing(sim(24, 0, [0, 0, 0, 23])), { under: 124, kerb: 2 }, 'off the track');
  assert.deepEqual(footing(sim(-1, -1, [0, 0, 0, 0])), { under: 0, kerb: 0 }, 'not in the world');
  assert.deepEqual(footing({ PlayerTrackSurface: 3 }), { under: undefined, kerb: undefined }, 'a sim that does not tell');

  // The demo does not tell, and its laps have none of it; told, every lap has it for every metre.
  assert.ok(plain.laps.every(({ data }) => !('under' in data) && !('kerb' in data)));
  const kerbAt = (pct) => pct > 0.3 && pct < 0.31;
  const told = drive(lapSeconds * 2.2, (f) => ({ ...f, telemetry: { ...f.telemetry, ...sim(kerbAt(f.telemetry.LapDistPct) ? 11 : 1, 3, [0, kerbAt(f.telemetry.LapDistPct) ? 50 : 0, 0, 0]) } }));
  assert.ok(told.laps.length >= 1);
  for (const { data } of told.laps) {
    const n = data.time.length - 1;
    assert.equal(data.under.length, n + 1);
    assert.deepEqual([0.2, 0.305, 0.4].map((at) => [data.under[Math.round(at * n)], data.kerb[Math.round(at * n)]]), [[1, 0], [11, 2], [1, 0]]);
    const metres = data.kerb.filter((v) => v === 2).length;
    assert.ok(Math.abs(metres - 0.01 * n) < 4, `${metres} m of kerb`);
  }

  // Once the sides of a track are found, its laps are kept as before, without any of this.
  const tracks = [];
  const found = new LapRecorder(() => {}, (trackId) => !tracks.push(trackId));
  const kept = [];
  found.onLap = (lap) => kept.push(lap);
  const src = new DemoSource({ step: 1 / 60 });
  for (let i = 0; i < lapSeconds * 2.2 * 60; i++) {
    const frame = src.poll();
    found.update({ ...frame, telemetry: { ...frame.telemetry, ...sim(1, 3, [0, 30, 0, 0]) } }, 1e12 + i * 1000 / 60);
  }
  assert.ok(kept.length >= 1 && kept.every(({ data }) => !('under' in data) && !('kerb' in data) && data.speed.length === data.x.length));
  assert.deepEqual([...new Set(tracks)], [kept[0].meta.track.id], 'asked for the track of the lap');

  // A wheel that is on a kerb for one frame between two places of the lap is not lost.
  const samples = Array.from({ length: 41 }, (_, i) => ({ at: i / 40, kerb: i === 13 ? 1 : i === 30 ? 2 : 0, under: i === 13 ? 11 : 1 }));
  const { kerb, under } = resample(samples, 11, ['kerb', 'under']);
  assert.deepEqual(kerb, [0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0]);
  assert.deepEqual(under, [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], 'what is under the car is read at the place itself');
});

test('the sim is asked for every variable a lap needs', () => {
  const code = fs.readFileSync(path.join(__dirname, '../src/main/telemetry.js'), 'utf8');
  for (const [, name] of code.matchAll(/\bt\.([A-Z]\w+)/g)) assert.ok(VAR_NAMES.includes(name), name);
});

test('laps come back from the disk as they were', async () => {
  const dir = temp();
  try {
    const store = new LapStore(dir);
    assert.deepEqual(await store.list(), []);
    const [one, two] = plain.laps;
    const saved = await store.save(one);
    assert.deepEqual(await store.list(), [saved], 'a new lap joins the list');

    store.save(two); // the program is closed before it is written
    store.finish();
    fs.writeFileSync(path.join(dir, path.dirname(saved.id), 'broken.lap'), 'no lap');

    const again = new LapStore(dir);
    const list = (await again.list()).sort((x, y) => x.at - y.at);
    assert.deepEqual(list.map((l) => l.time), [one.meta.time, two.meta.time]);
    for (const [i, lap] of [one, two].entries()) {
      const { data } = await again.load(list[i].id);
      assert.ok(Math.abs(data.speed[1000] - lap.data.speed[1000] / 10) < 1e-3);
      assert.deepEqual(Array.from(data.gear), lap.data.gear);
    }
    assert.equal(await again.load('../settings.json'), null, 'nothing but laps can be asked for');
    await new Promise((r) => setTimeout(r, 200)); // the interrupted write ends before its folder goes
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('graphs of a long lap lose no peak', async () => {
  const { trace } = await import('../src/manager/compare.js');
  const values = Float32Array.from({ length: 20001 }, (_, i) => Math.sin(i / 900));
  values[7777] = 5;
  values[13001] = -5;
  const put = [];
  trace(values, 0, 20000, 1500, (i, v) => put.push([i, v]));
  assert.ok(put.length < 4000 && put.every(([i], k) => !k || i > put[k - 1][0]));
  assert.ok(put.some(([i]) => i === 7777) && put.some(([i]) => i === 13001));
});

/** A store with `n` laps of the demo car in it, and a bin its laps can be thrown into. */
async function stored(n, use) {
  const dir = temp();
  const bin = temp();
  const store = new LapStore(dir);
  const laps = [];
  for (let i = 0; i < n; i++) laps.push(await store.save({ ...plain.laps[0], meta: { ...plain.laps[0].meta, at: plain.laps[0].meta.at + i * 60000, lap: i + 1 } }));
  const trash = async (file) => fs.renameSync(file, path.join(bin, path.basename(file)));
  try {
    await use({ dir, bin, store, laps, ids: laps.map((lap) => lap.id), trash });
  } finally {
    for (const x of [dir, bin]) fs.rmSync(x, { recursive: true, force: true });
  }
}

test('a deleted lap goes to the bin and can be brought back as it was', () => stored(3, async ({ dir, bin, store, laps, ids, trash }) => {
  const file = path.join(dir, ids[1]);
  const before = fs.readFileSync(file);
  assert.deepEqual(await store.remove([ids[1]], trash), { gone: [ids[1]], error: null });
  assert.ok(!fs.existsSync(file) && fs.readdirSync(bin).length === 1);
  assert.deepEqual((await store.list()).map((l) => l.id), [ids[0], ids[2]], 'only that one');
  assert.equal(await store.load(ids[1]), null);
  assert.deepEqual((await new LapStore(dir).list()).map((l) => l.id).sort(), [ids[0], ids[2]].sort(), 'nor is it there after a restart');

  assert.deepEqual(await store.restore(), [laps[1]]);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal((await store.list()).length, 3);
  assert.ok((await store.load(ids[1])).data.speed.length > 4000);
  assert.deepEqual(await store.restore(), [], 'once');
}));

test('a whole session can go, with its folder, and come back', () => stored(3, async ({ dir, store, laps, ids, trash }) => {
  const folder = path.dirname(path.join(dir, ids[0]));
  assert.deepEqual((await store.remove([...ids, ids[0]], trash)).gone, ids, 'a lap named twice goes once');
  assert.ok(!fs.existsSync(folder));
  assert.deepEqual(await store.restore(), laps);
  assert.equal(fs.readdirSync(folder).length, 3);
}));

test('a folder with something else in it stays', () => stored(1, async ({ dir, store, ids, trash }) => {
  const other = path.join(path.dirname(path.join(dir, ids[0])), 'notes.txt');
  fs.writeFileSync(other, 'mine');
  await store.remove(ids, trash);
  assert.equal(fs.readFileSync(other, 'utf8'), 'mine');
}));

test('a lap that cannot be deleted stays, the others go', (t) => stored(3, async ({ dir, store, ids, trash }) => {
  t.mock.method(console, 'error', () => {});
  const { gone, error } = await store.remove(ids, async (file) => {
    if (file.endsWith('lap 2.lap')) throw new Error('in use');
    await trash(file);
  });
  assert.deepEqual([gone, error], [[ids[0], ids[2]], 'in use']);
  assert.ok(fs.existsSync(path.join(dir, ids[1])));
  assert.deepEqual((await store.list()).map((l) => l.id), [ids[1]]);
  assert.equal((await store.restore()).length, 2);
}));

test('nothing but laps can be deleted, and one deleted by hand is just gone', () => stored(2, async ({ dir, store, ids }) => {
  const outside = path.join(dir, '..', `${path.basename(dir)}.txt`);
  fs.writeFileSync(outside, 'mine');
  const asked = [];
  const trash = async (file) => { asked.push(file); };
  try {
    assert.deepEqual(await store.remove([`../${path.basename(outside)}`, 'x/y.lap', null, 5, ''], trash), { gone: [], error: null });
    assert.deepEqual(asked, []);
  } finally {
    fs.unlinkSync(outside);
  }
  fs.unlinkSync(path.join(dir, ids[0]));
  assert.deepEqual(await store.remove([ids[0]], trash), { gone: [ids[0]], error: null });
  assert.deepEqual(asked, []);
  assert.deepEqual(await store.restore(), [], 'there is nothing left to bring back');
}));

test('only the laps deleted last come back, and never over another file', (t) => stored(3, async ({ dir, store, laps, ids, trash }) => {
  t.mock.method(console, 'error', () => {});
  await store.remove([ids[0]], trash);
  await store.remove(['no such lap'], trash); // changes nothing
  await store.remove([ids[1]], trash);
  assert.deepEqual(await store.restore(), [laps[1]]);
  await store.remove([ids[2]], trash);
  fs.writeFileSync(path.join(dir, ids[2]), 'other');
  assert.deepEqual(await store.restore(), []);
  assert.equal(fs.readFileSync(path.join(dir, ids[2]), 'utf8'), 'other');
}));

test('a lap tells what the track and the weather were like when it began', async () => {
  const { conditions } = require('../src/main/telemetry');
  const t = { AirTemp: 27.8087, TrackWetness: 1, Precipitation: 0, WeatherDeclaredWet: false, SessionTimeOfDay: 57424.4, WindVel: 1.7675, WindDir: 3.9052, RelativeHumidity: 0.6049, Skies: 1 };
  assert.deepEqual(conditions(t, 'carry over'), { air: 27.8, wet: 1, rain: 0, wetTires: false, timeOfDay: 57424, wind: 1.8, windFrom: 3.91, humidity: 0.6, skies: 1, rubber: 'carry over' });
  assert.deepEqual(conditions({ AirTemp: 20, TrackWetness: 0 }), { air: 20 }, 'only what the sim told: wetness 0 is unknown');
  assert.equal(conditions({}), null);

  // The demo race has showers: its laps tell of them, and of the rubber the session began with.
  const wet = drive(lapSeconds * 2.2, (f) => ({ ...f, session: { ...f.session, SessionInfo: { Sessions: [{ ...f.session.SessionInfo.Sessions[0], SessionTrackRubberState: 'moderate usage' }] } } }));
  assert.ok(wet.laps.length >= 1);
  for (const { meta } of wet.laps) {
    assert.ok(meta.weather.wet >= 1 && meta.weather.wet <= 7 && meta.weather.rain >= 0 && typeof meta.weather.wetTires === 'boolean');
    assert.equal(meta.weather.rubber, 'moderate usage');
  }

  const { conditionsOf } = await import('../src/manager/compare.js');
  assert.deepEqual(conditionsOf({ temp: 35.56, weather: conditions(t, 'carry over') }),
    ['track 36 °C', 'air 28 °C', 'dry', 'track usage carried over', '15:57 at the track', 'partly cloudy', 'wind 6 km/h from SW', 'humidity 60%']);
  assert.deepEqual(conditionsOf({ temp: 18, weather: { wet: 5, rain: 0.004, wetTires: true, wind: 0.1, windFrom: 1 } }), ['track 18 °C', 'moderately wet', 'rain 1%', 'wet tires allowed', 'wind 0 km/h']);
  assert.deepEqual(conditionsOf({ temp: null }), [], 'a lap from a table tells nothing');
});

test('a session that takes the track as it was left tells what the one before began with', () => {
  const { readInfo } = require('../src/main/telemetry');
  const info = (states) => readInfo({ WeekendInfo: {}, DriverInfo: { Drivers: [] }, SessionInfo: { Sessions: states.map((s, i) => ({ SessionNum: i, SessionType: 'Race', SessionTrackRubberState: s })) } }).rubber;
  assert.deepEqual([...info(['moderate usage', 'carry over', 'carry over'])], [[0, 'moderate usage'], [1, 'carry over from moderate usage'], [2, 'carry over from moderate usage']]);
  assert.deepEqual([...info(['carry over', 'high usage', undefined])], [[0, 'carry over'], [1, 'high usage'], [2, '']]);
});

test('a frame that comes late does not put the way of the lap off', () => {
  // Round a circle of 100 m at 50 m/s, the car slipping a little: every step a sixtieth, but now and then a tenth of a second.
  const { LapRecorder: Recorder } = require('../src/main/telemetry');
  const around = (late) => {
    const laps = [];
    const rec = new Recorder((lap) => laps.push(lap));
    const session = { WeekendInfo: { TrackID: 1, TrackDisplayName: 'Ring', TrackLength: `${(2 * Math.PI * 100) / 1000} km` }, DriverInfo: { DriverCarIdx: 0, Drivers: [{ CarIdx: 0, CarPath: 'car', CarScreenName: 'Car', UserName: 'Me' }] }, SessionInfo: { Sessions: [{ SessionNum: 0, SessionType: 'Practice' }] } };
    let [time, n] = [100, 0];
    while (time < 100 + 3.4 * 2 * Math.PI * 2) {
      const angle = (time - 100) * 0.5; // radians gone round, to the left
      const yaw = -angle - 0.05; // from north, clockwise; the nose 0.05 rad inside the way it goes
      const frame = {
        telemetry: {
          SessionTime: time, SessionNum: 0, IsOnTrack: true, IsReplayPlaying: false, PlayerCarTowTime: 0, OnPitRoad: false,
          LapDistPct: (angle / (2 * Math.PI)) % 1, Lap: Math.floor(angle / (2 * Math.PI)), Speed: 50,
          VelocityX: 50 * Math.cos(0.05), VelocityY: -50 * Math.sin(0.05), YawNorth: yaw, Throttle: 1, Brake: 0, SteeringWheelAngle: 0.2, Gear: 4,
          LapLastLapTime: angle > 2 * Math.PI ? 2 * Math.PI * 2 : -1, FuelLevel: 20, PlayerCarMyIncidentCount: 0,
        },
        session: n ? null : session, sessionChanged: !n,
      };
      rec.update(frame, 1e12 + (time - 100) * 1000);
      time += late && ++n % 23 === 0 ? 0.1 : 1 / 60;
      if (!late) n++;
    }
    return laps;
  };
  for (const late of [false, true]) {
    const laps = around(late);
    assert.ok(laps.length >= 2, `${laps.length} laps`);
    const { x, y } = laps[1].data;
    // Stored in tenths of a metre, beginning at nought, heading north: the middle of the circle is 100 m to the west.
    let worst = 0;
    for (let i = 0; i < x.length; i++) worst = Math.max(worst, Math.abs(Math.hypot(x[i] / 10 + 100, y[i] / 10) - 100));
    assert.ok(worst < 0.25, `${late ? 'with late frames' : 'frame by frame'} the way is ${worst} m off the circle`);
  }
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DemoSource } = require('../src/main/demo');
const { Engine } = require('../src/main/engine');
const { LapRecorder } = require('../src/main/telemetry');
const { RaceLog, RaceStore } = require('../src/main/report');
const { Settings } = require('../src/main/settings');
const { sanitize } = require('../src/main/widgets');

const lapSeconds = new DemoSource().track.lap;
const STRIP = { span: 'sim', simRange: { road: 2, oval: 0.5 } };

/** The demo race driven for a while, with everything that listens to it; `change` may alter a frame. */
function race(seconds, change = (f) => f) {
  const src = new DemoSource({ step: 1 / 60 });
  const engine = new Engine();
  const reports = [];
  const log = new RaceLog((r) => reports.push(r));
  const laps = [];
  const rec = new LapRecorder((lap) => laps.push(lap));
  const frames = [];
  let first = null;
  for (let i = 0; i < seconds * 60; i++) {
    const raw = src.poll();
    first ??= raw.telemetry.SessionTime;
    const frame = change(raw, raw.telemetry.SessionTime - first);
    frames.push(frame);
    engine.update(frame);
    log.update(engine, 1.7e12 + i * 1000 / 60);
    rec.update(frame, 1.7e12 + i * 1000 / 60);
  }
  return { engine, log, reports, laps, frames };
}
const plain = race(lapSeconds * 3.4);

test('a race left before its end is told as far as it went: every lap, the places and the class', () => {
  const { log, reports, frames, engine } = plain;
  assert.equal(reports.length, 0, 'nothing while it is still on');
  log.restart();
  assert.equal(reports.length, 1);
  const [r] = reports;
  const times = [...new Set(frames.map((f) => f.telemetry.LapLastLapTime).filter((v) => v > 0))];
  assert.ok(r.laps.length >= 2, `${r.laps.length} laps`);
  assert.deepEqual(r.laps.map((l) => l.n), r.laps.map((_, i) => r.laps[0].n + i), 'one after the other');
  for (const lap of r.laps) {
    assert.ok(times.some((v) => Math.abs(v - lap.time) < 1e-3), `lap ${lap.n} has the time of the sim`);
    assert.ok(lap.pos >= 1 && lap.pos <= r.cars);
    assert.ok(lap.pit || (lap.fuel > 0.5 && lap.fuel < 10), `${lap.fuel} L`);
  }
  const { me, classes } = engine.field();
  assert.deepEqual([r.track.name, r.finished, r.cars], ['Demo', false, classes.find((g) => g.id === me.classId).cars.length]);
  assert.ok(Math.abs(r.place - me.classPos) <= 1, 'the place as it was a moment ago: by then the sim may be gone');
  assert.equal(r.field.find((c) => c.me).pos, r.place);
  assert.equal(r.best, Math.min(...r.laps.map((l) => l.time)));
  assert.equal(r.field.length, r.cars);
  assert.deepEqual(r.field.map((c) => c.pos), r.field.map((_, i) => i + 1));
  assert.equal(r.field.filter((c) => c.me).length, 1);
  assert.ok(r.start >= 1 && r.iRating > 1 && r.sof > 1000 && Number.isInteger(r.forecast));
  log.restart();
  assert.equal(reports.length, 1, 'told once');
});

test('the next session, or anything but a race, ends the report or begins none', () => {
  const two = (f) => ({ ...f, session: { ...f.session, SessionInfo: { Sessions: [...f.session.SessionInfo.Sessions, { SessionNum: 1, SessionType: 'Practice' }] } } });
  const next = race(lapSeconds * 3.4, (f, t) => (t < lapSeconds * 2.4 ? two(f) : { ...two(f), telemetry: { ...f.telemetry, SessionNum: 1 } }));
  assert.equal(next.reports.length, 1, 'told when the race was left for the next session');
  assert.ok(next.reports[0].laps.length >= 1 && next.reports[0].laps.length < plain.reports[0].laps.length);
  next.log.restart();
  assert.equal(next.reports.length, 1, 'and practice gives none');

  const replay = race(lapSeconds * 2.4, (f) => ({ ...f, telemetry: { ...f.telemetry, IsReplayPlaying: true } }));
  replay.log.restart();
  assert.equal(replay.reports.length, 0);
});

test('a lap through the pits is one stop, also when the next one begins there, and its fuel is not counted', () => {
  const at = lapSeconds * 1.5;
  const pits = race(lapSeconds * 3.4, (f, t) => ({ ...f, telemetry: { ...f.telemetry, OnPitRoad: t > at && t < at + lapSeconds * 0.6 } }));
  pits.log.restart();
  const [r] = pits.reports;
  assert.equal(r.stops, 1);
  assert.ok(r.laps.filter((l) => l.pit).length >= 1 && r.laps.filter((l) => l.pit).every((l) => l.fuel === null));
});

test('reports come back from the disk, the newest first, and one told again takes the place of the first', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-races-'));
  try {
    const store = new RaceStore(dir);
    assert.deepEqual(await store.list(), []);
    const [r] = plain.reports;
    const saved = await store.save(r);
    const more = await store.save({ ...r, place: 1, laps: [...r.laps, { n: 99, time: 80, pos: 1, fuel: 1, incidents: 0, pit: false }] });
    assert.equal(more.id, saved.id);
    const later = await store.save({ ...r, at: r.at + 3600e3 });
    store.saveNow({ ...r, at: r.at + 7200e3 }); // as the program closes
    fs.writeFileSync(path.join(dir, 'broken.race.json'), 'no race');
    const list = await new RaceStore(dir).list();
    assert.deepEqual(list.map((x) => x.at), [r.at + 7200e3, r.at + 3600e3, r.at]);
    assert.deepEqual([list[2].place, list[2].laps.length], [1, r.laps.length + 1]);

    const bin = [];
    assert.equal(await store.remove(later.id, (file) => bin.push(file)), true);
    assert.equal(await store.remove('../settings.json', (file) => bin.push(file)), false, 'nothing but reports');
    assert.deepEqual(bin.map((f) => path.basename(f)), [later.id]);
    assert.ok(!(await store.list()).some((x) => x.id === later.id));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the Delta Strip races against a saved lap: nothing on the same lap driven again, the gap on another', () => {
  const { laps, frames } = plain;
  const [first, second] = laps;
  const ref = (lap) => ({ time: Float32Array.from(lap.data.time, (v) => v / 10000), name: 'You' });
  const engine = new Engine();
  engine.setReference(ref(first));
  const seen = { same: [], other: [], before: 0, rate: [] };
  for (const frame of frames) {
    engine.update(frame);
    const t = frame.telemetry;
    const v = engine.view('strip', { ...STRIP, reference: 'lap' });
    assert.equal(v.against, 'You');
    if (t.Lap < first.meta.lap) seen.before += v.delta === null ? 0 : 1;
    if (t.Lap === first.meta.lap && t.LapDistPct > 0.01 && t.LapDistPct < 0.99) {
      seen.same.push(Math.abs(v.delta));
      seen.rate.push(Math.abs(v.rate));
    }
    if (t.Lap === second.meta.lap && t.LapDistPct > 0.99) seen.other.push(v.delta);
  }
  assert.equal(seen.before, 0, 'no gap on a lap that did not begin at the line');
  assert.ok(seen.same.length > 1000 && Math.max(...seen.same) < 0.02, `off by ${Math.max(...seen.same)} s at worst`);
  assert.ok(Math.max(...seen.rate) < 0.05, 'and neither winning nor losing');
  const gap = second.meta.time - first.meta.time;
  assert.ok(seen.other.length && Math.abs(seen.other.at(-1) - gap) < 0.05, `${seen.other.at(-1)} for ${gap} at the end of the next lap`);
});

test('without a saved lap, or out of the car, the strip falls back or shows nothing', () => {
  const { laps, frames } = plain;
  const none = new Engine();
  for (const frame of frames.slice(0, 600)) none.update(frame);
  const t = frames[599].telemetry;
  assert.deepEqual(none.view('strip', { ...STRIP, reference: 'lap' }), { delta: t.LapDeltaToSessionBestLap, rate: t.LapDeltaToSessionBestLap_DD, span: 2 }, 'the session best of the sim');

  const out = new Engine();
  out.setReference({ time: Float32Array.from(laps[0].data.time, (v) => v / 10000), name: 'Somebody' });
  let gaps = 0;
  for (const frame of frames) {
    out.update({ ...frame, telemetry: { ...frame.telemetry, IsOnTrack: false } });
    if (out.view('strip', { ...STRIP, reference: 'lap' }).delta !== null) gaps++;
  }
  assert.equal(gaps, 0);
  // A hole in the data: the lap is no longer known from the line.
  const holed = new Engine();
  holed.setReference({ time: Float32Array.from(laps[0].data.time, (v) => v / 10000), name: 'Somebody' });
  const start = frames.findIndex((f) => f.telemetry.Lap === laps[0].meta.lap);
  frames.slice(0, start + 300).forEach((f) => holed.update(f));
  assert.notEqual(holed.view('strip', { ...STRIP, reference: 'lap' }).delta, null);
  holed.update(frames[start + 500]);
  assert.equal(holed.view('strip', { ...STRIP, reference: 'lap' }).delta, null);
});

test('the lap marked for each track and car is kept in the settings, and the strip may be set to it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-settings-'));
  try {
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, JSON.stringify({ version: 5, references: { '166|mx5': 'a/b.lap', bad: 7, long: 'x'.repeat(400) } }));
    assert.deepEqual(new Settings(file).data.references, { '166|mx5': 'a/b.lap' });
    fs.writeFileSync(file, JSON.stringify({ version: 5, references: 'nonsense' }));
    assert.deepEqual(new Settings(file).data.references, {});
    assert.equal(sanitize('strip', { reference: 'lap' }).reference, 'lap');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the Races page: places won, and how long the bar of a lap is', async () => {
  const { placesWon, barOf } = await import('../src/manager/races.js');
  assert.deepEqual([placesWon({ start: 5, place: 3 }), placesWon({ start: 2, place: 6 }), placesWon({ start: null, place: 6 })], [2, -4, null]);
  assert.deepEqual([barOf(100, 100), barOf(103, 100), barOf(130, 100), barOf(null, 100), barOf(100, null)], [0, 0.5, 1, null, null]);
});

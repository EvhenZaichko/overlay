'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DemoSource } = require('../src/main/demo');
const { Engine } = require('../src/main/engine');
const { openIbt } = require('../src/main/ibt');

const { parseRange, rangeReader } = require('../src/main/sim-delta');
const load = () => import('../src/overlay/widgets/strip.js');

test('faster goes right, slower left, and the bar stops at its ends', async () => {
  const { reach } = await load();
  assert.deepEqual([-0.5, 0.5, -9, 9, 0].map((v) => reach(v, 1)), [0.5, -0.5, 1, -1, 0]);
  assert.equal(reach(-0.5, 2), 0.25);
});

test('the colour tells what the gap is doing, not how big it is', async () => {
  const { tint } = await load();
  const c = { plain: '#ffffff', go: '#00ff00', stop: '#ff0000' };
  assert.equal(tint(0, c), '#ffffff');
  assert.equal(tint(-0.5, c), '#00ff00');
  assert.equal(tint(0.5, c), '#ff0000');
  assert.notEqual(tint(-0.02, c), '#ffffff', 'a small gain can be seen');
});

test('the view gives the chosen delta and nothing without a reference lap', () => {
  const src = new DemoSource({ step: 1 / 20 });
  const e = new Engine();
  const a = src.poll();
  e.update(a);
  const v = e.view('strip', { reference: 'best', span: '1' });
  const next = src.poll();
  const rate = (next.telemetry.LapDeltaToBestLap - v.delta) * 20;
  assert.ok(Math.abs(rate - v.rate) < 1e-3);
  next.telemetry.LapDeltaToBestLap_OK = false;
  e.update(next);
  assert.deepEqual(e.view('strip', { reference: 'best', span: '1' }), { delta: null, rate: 0, span: 1 });
  for (const reference of ['session', 'optimal', 'sessionOptimal', 'last']) assert.ok(e.view('strip', { reference, span: '1' }).delta !== null);
});

test('the scale follows iRacing, by kind of track, unless one is chosen', () => {
  const simRange = parseRange('[SplitsDeltas]\r\ndeltaBarRangeOval=0.750000   ; oval\r\ndeltaBarRangeRoad=2.500000   ; road\r\n');
  assert.deepEqual(simRange, { road: 2.5, oval: 0.75 });
  assert.deepEqual(parseRange('deltaBarRangeRoad=0'), { road: 2, oval: 0.5 });
  const frame = new DemoSource({ step: 1 / 20 }).poll();
  const e = new Engine();
  const scale = (TrackType, span) => {
    e.update({ ...frame, session: { ...frame.session, WeekendInfo: { ...frame.session.WeekendInfo, TrackType } } });
    e.oval = /oval|speedway/i.test(TrackType);
    return e.view('strip', { reference: 'best', span, simRange }).span;
  };
  assert.deepEqual(['road course', 'short oval', 'super speedway'].map((k) => scale(k, 'sim')), [2.5, 0.75, 0.75]);
  assert.equal(scale('road course', '1.5'), 1.5);
});

test('a changed app.ini is picked up, a missing one gives the usual scale', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'apex-')), 'app.ini');
  const read = rangeReader(file);
  assert.equal(read(0).road, 2);
  fs.writeFileSync(file, 'deltaBarRangeRoad=1.000000');
  assert.equal(read(1000).road, 2);
  assert.equal(read(2500).road, 1);
  fs.rmSync(path.dirname(file), { recursive: true });
  assert.equal(read(5000).road, 1);
});

const dir = path.join(os.homedir(), 'Documents', 'iRacing', 'telemetry');
const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.ibt')) : [];
test('in a real recording the rate is positive while the gap grows', { skip: !files.length }, () => {
  const f = openIbt(path.join(dir, files[0]));
  const names = ['SessionTime', 'LapDeltaToBestLap', 'LapDeltaToBestLap_DD', 'LapDeltaToBestLap_OK'];
  let agree = 0;
  let all = 0;
  for (let i = 60; i < f.count; i += 30) {
    const a = f.row(i - 30, names);
    const b = f.row(i, names);
    const own = b.LapDeltaToBestLap - a.LapDeltaToBestLap;
    if (!a.LapDeltaToBestLap_OK || !b.LapDeltaToBestLap_OK || Math.abs(own) < 0.02 || Math.abs(own) > 0.5) continue;
    all++;
    if (own > 0 === f.row(i - 15, names).LapDeltaToBestLap_DD > 0) agree++;
  }
  assert.ok(all > 20 && agree / all > 0.95, `${agree} of ${all}`);
});

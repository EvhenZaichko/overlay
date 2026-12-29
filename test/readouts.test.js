'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { WIDGETS, sanitize } = require('../src/main/widgets');
const { Settings } = require('../src/main/settings');
const { DemoSource } = require('../src/main/demo');
const { Engine } = require('../src/main/engine');

const ids = (s) => s.readouts.map((r) => r.id).join();
const on = (s) => s.readouts.filter((r) => r.on).map((r) => r.id).join();
const all = WIDGETS.combo.defaults;

test('readouts keep the chosen order, whatever the file holds', () => {
  const s = sanitize('combo', { readouts: [{ id: 'oil', on: true }, { id: 'bias', on: false }, { id: 'oil', on: false }, { id: 'nonsense', on: true }, null, 7] });
  assert.ok(ids(s).startsWith('oil,bias,tc,abs'), ids(s));
  assert.equal(s.readouts.length, all.readouts.length, 'each once');
  assert.ok(s.readouts[0].on && !s.readouts[1].on);
  assert.deepEqual(sanitize('combo', s), s);
  for (const bad of ['oil', null, 5, {}]) assert.deepEqual(sanitize('combo', { readouts: bad }).readouts, all.readouts);
});

test('push-to-pass switched off before stays off', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-readouts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const open = (combo, version) => {
    const file = path.join(dir, 's.json');
    fs.writeFileSync(file, JSON.stringify({ version, widgets: { combo } }));
    return new Settings(file).widget('combo');
  };
  assert.equal(on(open({ showPush: false }, 3)), on(all).replace(',push', ''));
  assert.equal(on(open({ showPush: true }, 3)), on(all));
  assert.equal(on(open({ showPush: false }, 4)), on(all));
});

test('the overlay is as high as its readouts need', () => {
  const h = (list) => WIDGETS.combo.size(sanitize('combo', { readouts: all.readouts.map((r) => ({ ...r, on: list.includes(r.id) })) })).h;
  assert.equal(h(['bias', 'tc', 'push']), 124);
  assert.equal(h([]), 124);
  assert.equal(h(['bias', 'tc', 'abs', 'push', 'oil', 'water']), 162);
  assert.equal(h(all.readouts.map((r) => r.id)), 200);
});

test('temperatures come from the sim, and its warnings with them', () => {
  const src = new DemoSource({ step: 1 / 20 });
  const e = new Engine();
  const f = src.poll();
  const view = (change) => {
    e.update({ telemetry: { ...f.telemetry, ...change }, session: f.session });
    return e.view('combo', {});
  };
  const d = view({ OilTemp: 101.6, WaterTemp: 88.2, OilPress: 4.08, FuelLevel: 20.4, TrackTempCrew: 36.1, AirTemp: 27.8, EngineWarnings: 0x10 });
  assert.deepEqual([d.oil, d.water, d.oilPressure, d.fuel, d.trackTemp, d.airTemp], [101.6, 88.2, 4.08, 20.4, 36.1, 27.8]);
  assert.deepEqual(d.warn, { water: false, oil: false, oilPressure: false });
  assert.deepEqual(view({ EngineWarnings: 0x1 }).warn, { water: true, oil: false, oilPressure: false });
  assert.deepEqual(view({ EngineWarnings: 0x44 }).warn, { water: false, oil: true, oilPressure: true });
  const none = view({ OilTemp: undefined, WaterTemp: undefined, OilPress: undefined });
  assert.deepEqual([none.oil, none.water, none.oilPressure], [null, null, null], 'a car without them');
});

test('your name can have a color of its own, or none', () => {
  assert.equal(sanitize('relative', {}).colorName, '');
  assert.equal(sanitize('relative', { colorName: '#FF8800' }).colorName, '#ff8800');
  assert.equal(sanitize('relative', { colorName: 'red' }).colorName, '');
  assert.equal(sanitize('relative', { colorMe: '' }).colorMe, WIDGETS.relative.defaults.colorMe, 'the others need one');
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DemoSource } = require('../src/main/demo');
const { Engine } = require('../src/main/engine');

const list = (...kinds) => kinds.map((kind, i) => ({ TireIndex: i, TireCompoundType: kind }));
const GT = list('Hard', 'Wet');
const F1 = list('Soft', 'Medium', 'Hard', 'Wet');
/** Standings with every car on compound 0 except those in `fitted`: car -> compound. */
function standings(fitted, { tires = GT, gone = [], cars = 'gt3' } = {}) {
  const f = new DemoSource({ step: 1 / 20, cars }).poll();
  f.session.DriverInfo.DriverTires = tires;
  f.telemetry.CarIdxTireCompound = f.telemetry.CarIdxTireCompound.map((v, i) => (v < 0 ? v : fitted[i] ?? 0));
  for (const i of gone) f.telemetry.CarIdxLapDistPct[i] = -1;
  const e = new Engine();
  e.update(f);
  return e.view('standings', { rows: 40, otherRows: 10 });
}
const tireOf = (view, idx) => view.groups.flatMap((g) => g.rows).find((r) => r.idx === idx).tire;

test('tires are worth a column only while cars are on different ones', () => {
  assert.equal(standings({}).mixedTires, false);
  const all = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [i, 1]));
  assert.equal(standings(all).mixedTires, false, 'everybody on wets');
  const mixed = standings({ 9: 1 });
  assert.equal(mixed.mixedTires, true);
  assert.deepEqual([9, 10].map((i) => tireOf(mixed, i)), ['wet', 'slick']);
});

test('a choice of slicks is told apart', () => {
  const mixed = standings({ 9: 1, 10: 2, 11: 3 }, { tires: F1 });
  assert.equal(mixed.mixedTires, true);
  assert.deepEqual([8, 9, 10, 11].map((i) => tireOf(mixed, i)), ['soft', 'medium', 'hard', 'wet']);
  assert.equal(standings({ 9: 2 }, { tires: F1 }).mixedTires, true, 'no wets needed');
  assert.equal(standings({}, { tires: F1 }).mixedTires, false, 'everybody on soft');
  const indy = standings({ 9: 1, 10: 2 }, { tires: list('Primary', 'Alternate', 'Wet') });
  assert.deepEqual([8, 9, 10].map((i) => tireOf(indy, i)), ['hard', 'soft', 'wet']);
  assert.equal(standings({ 9: 1 }, { tires: list('C4', 'C3') }).mixedTires, false, 'names nobody has heard of');
});

test('a car of another class counts, one that left the track does not', () => {
  assert.equal(standings({ 2: 1 }).mixedTires, true);
  const view = standings({ 2: 1 }, { gone: [2] });
  assert.equal(view.mixedTires, false);
  assert.equal(tireOf(view, 2), null);
});

test('no tires without the list of compounds, or for one it does not name', () => {
  assert.equal(standings({ 9: 1 }, { tires: null }).mixedTires, false);
  assert.equal(tireOf(standings({ 9: 7 }), 9), null);
});

test('the demo starts with a mix, except on ovals', () => {
  for (const [cars, mixed] of [['gt3', true], ['sf23', true], ['indycar', true], ['f1', true], ['nascar', false], ['dirt', false]]) {
    const e = new Engine();
    e.update(new DemoSource({ step: 1 / 20, cars }).poll());
    assert.equal(e.view('standings', { rows: 20, otherRows: 3 }).mixedTires, mixed, cars);
  }
});

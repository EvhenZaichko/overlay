'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DemoSource } = require('../src/main/demo');
const { Engine } = require('../src/main/engine');
const { WIDGETS, sanitize } = require('../src/main/widgets');

const load = () => import('../src/overlay/widgets/alongside.js');
const ids = (found) => [found.left.map((c) => c.idx), found.right.map((c) => c.idx)];

test('cars beside us go to the side the sim names and stay there', async () => {
  const { sideKeeper } = await load();
  const sides = sideKeeper();
  const [a, b, c] = [{ idx: 1, m: -4 }, { idx: 2, m: 1 }, { idx: 3, m: 12 }];
  assert.deepEqual(ids(sides({ left: 0, right: 0, cars: [a, c] })), [[], []]);
  assert.deepEqual(ids(sides({ left: 0, right: 1, cars: [a, c] })), [[], [1]]);
  // The second car is nearer and comes on the left: the first is still the one on the right.
  assert.deepEqual(ids(sides({ left: 1, right: 1, cars: [a, b, c] })), [[2], [1]]);
  assert.deepEqual(ids(sides({ time: 1.5, left: 1, right: 0, cars: [a, b, c] })), [[2], []]);
  assert.deepEqual(ids(sides({ time: 1.5, left: 2, right: 0, cars: [a, b, c] })), [[2, 1], []]);
  assert.deepEqual(ids(sides({ time: 3, left: 1, right: 0, cars: [{ idx: 4, m: 7 }] })), [[4], []], 'the sim still holds on to it');
});

test('a car beside us is never lost, whatever the sim says for a moment', async () => {
  const { sideKeeper } = await load();
  const at = (idx, m, more) => ({ idx, m, length: 4.7, ...more });
  const run = (...frames) => {
    const sides = sideKeeper();
    return frames.map(([time, left, right, ...cars]) => ids(sides({ time, left, right, cars, length: 4.7 }))).at(-1);
  };
  // A train of cars goes by: one is past our nose, the sim still counts one, and that is by now the next.
  assert.deepEqual(run([0, 1, 0, at(1, 4), at(2, -6)], [0.1, 1, 0, at(1, 5.3), at(2, -4.5)]), [[2], []]);
  assert.deepEqual(run([0, 1, 0, at(1, 4), at(2, -6)], [0.1, 1, 0, at(1, 5), at(2, -4.5)]), [[2, 1], []], 'the first is not half a metre away yet');
  // The sim lets go for a moment of a car that is still next to us, then for good.
  assert.deepEqual(run([0, 1, 0, at(1, 2)], [0.5, 0, 0, at(1, 2)]), [[1], []]);
  assert.deepEqual(run([0, 1, 0, at(1, 2)], [0.5, 0, 0, at(1, 2)], [1.1, 0, 0, at(1, 2)]), [[], []]);
  assert.deepEqual(run([0, 1, 0, at(1, 2)], [0.1, 0, 0, at(1, 5.3)]), [[], []], 'well past our nose it is gone at once');
  // Another comes on the right in that moment: it is not the first one that changed sides.
  assert.deepEqual(run([0, 1, 0, at(1, 2), at(2, -5)], [0.1, 0, 1, at(1, 2), at(2, -3)]), [[1], [2]]);
  // Both sides fill at once: nobody knows who is where, so neither side looks free.
  assert.deepEqual(run([0, 1, 1, at(1, 3), at(2, -3)]), [[2, 1], [2, 1]].map((x) => x.sort()));
  assert.deepEqual(run([0, 1, 1, at(1, 3), at(2, -3)], [0.1, 0, 1, at(1, 5), at(2, -2)]), [[], [2]], 'until one of them has gone');
});

test('a side is not free when the sim sees somebody the data does not have', async () => {
  const { sideKeeper } = await load();
  assert.deepEqual(ids(sideKeeper()({ left: 1, right: 0, cars: [] })), [['unseen'], []]);
  assert.deepEqual(ids(sideKeeper()({ left: 1, right: 0, cars: [{ idx: 1, m: 14 }] })), [['unseen'], []], 'it cannot be the one so far ahead');
  assert.deepEqual(ids(sideKeeper()({ left: 0, right: 1, cars: [{ idx: 1, m: -1, pit: true }] })), [[], [1]], 'coming out of the pits');
  assert.deepEqual(ids(sideKeeper()({ left: 0, right: 1, cars: [{ idx: 1, m: -1, pit: true }, { idx: 2, m: 3 }] })), [[], [2]]);
  const sides = sideKeeper();
  sides({ time: 0, left: 1, right: 0, cars: [{ idx: 1, m: 6 }] });
  assert.deepEqual(ids(sides({ time: 0.1, left: 1, right: 0, cars: [{ idx: 1, m: 11 }] })), [[], []], 'that one has just driven off');
  assert.deepEqual(ids(sides({ time: 0.2, left: 1, right: 1, cars: [{ idx: 1, m: 12 }] })), [[], ['unseen']]);
});

test('the overlap of two cars', async () => {
  const { insets } = await load();
  assert.deepEqual(insets(0, 5), [0, 0]);
  assert.deepEqual(insets(2.5, 5), [0, 0.5]); // half ahead: beside our front half
  assert.deepEqual(insets(-2.5, 5), [0.5, 0]);
  assert.ok(insets(4.95, 5)[1] > 0.98, 'runs out to nothing');
  assert.equal(insets(5, 5), null);
  assert.equal(insets(-6, 5), null);
  // A short car fills its own length only, a long one is beside us for longer.
  assert.deepEqual(insets(0, 5, 4), [0.1, 0.1]);
  assert.deepEqual(insets(0, 4, 5), [0, 0]);
  assert.equal(insets(4.5, 5, 4), null);
  assert.ok(insets(4.45, 5, 4));
  assert.ok(insets(4.45, 4, 5));
});

test('a car counts as gone only half a metre past our nose or tail', async () => {
  const { fill, sideKeeper } = await load();
  assert.deepEqual(fill(0, 5), [0, 0]);
  assert.deepEqual(fill(3, 5), [0, 0.5], 'half a metre more than the 2 m of overlap');
  assert.deepEqual(fill(-3, 5), [0.5, 0]);
  assert.ok(fill(5.4, 5) && fill(-5.4, 5), 'bumper to bumper there is no room yet');
  assert.equal(fill(5.5, 5), null);
  assert.equal(fill(-5.5, 5), null);
  assert.ok(fill(4.9, 5, 4));
  assert.equal(fill(5, 5, 4), null);
  // The sim lets go of it before that: it stays all the same.
  const sides = sideKeeper();
  const at = (m) => [{ idx: 1, m }];
  sides({ time: 0, left: 1, right: 0, cars: at(4.5), length: 4.7 });
  assert.deepEqual(ids(sides({ time: 0.1, left: 0, right: 0, cars: at(5.1), length: 4.7 })), [[1], []]);
  assert.deepEqual(ids(sides({ time: 0.2, left: 0, right: 0, cars: at(5.3), length: 4.7 })), [[], []]);
});

test('a bar is empty exactly when no car is beside us or within half a metre of it', async () => {
  const { sideKeeper, fill } = await load();
  const src = new DemoSource({ step: 1 / 60 });
  const e = new Engine();
  const sides = sideKeeper();
  let filled = 0;
  for (let i = 0; i < 60 * 300; i++) {
    e.update(src.poll());
    const d = e.view('radar', { range: 15 });
    const found = sides(d);
    const shown = [...found.left, ...found.right].filter((c) => fill(c.m, d.length, c.length)).map((c) => c.idx);
    const me = src.cars[13];
    const real = src.cars.filter((c) => c !== me && !c.pit && !me.pit)
      .filter((c) => Math.abs((((c.pct - me.pct + 1.5) % 1) - 0.5) * 4630) < (e.drivers.get(c.idx).length + d.length) / 2 + 0.5);
    if (me.pit) continue;
    assert.deepEqual(shown.sort(), real.map((c) => c.idx).sort(), `at ${src.time}`);
    filled += real.length > 0;
  }
  assert.ok(filled > 1000, `${filled} frames with somebody beside us`);
});

test('the length is that of our car', () => {
  const lengthOf = (cars) => {
    const e = new Engine();
    e.update(new DemoSource({ step: 1 / 20, cars }).poll());
    return e.view('radar', { range: 15 }).length;
  };
  assert.deepEqual(['gt3', 'sf23', 'indycar', 'f1', 'nascar'].map(lengthOf), [4.66, 5.23, 5, 5.7, 4.9]);
});

test('cars have the length iRacing gives them', () => {
  const { lengthOf } = require('../src/main/lengths');
  const cars = {
    'BMW M4 GT3 EVO': 5.01, 'BMW M4 G82 GT4 Evo': 4.86, 'BMW M4 F82 GT4 - 2018': 4.75, 'Porsche 911 GT3 R (992)': 4.62, 'Porsche 911 GT3 Cup (992)': 4.6,
    'Super Formula SF23 - Honda': 5.23, 'Super Formula Lights': 4.93, 'Global Mazda MX-5 Cup': 3.91, 'Dallara P217 LMP2': 4.75,
    "Legends Ford '34 Coupe": 3.16, 'NASCAR Legends Ford Thunderbird - 1987': 4.9, 'NASCAR Truck Series Ford F-150': 4.88, 'Something new': 4.7,
  };
  for (const [name, metres] of Object.entries(cars)) assert.equal(lengthOf(name), metres, name);
  assert.equal(lengthOf('', undefined, 'superformulasf23 honda'), 5.23, 'the folder tells when the name does not');
});

test('the sim tells one car from two on a side', () => {
  const src = new DemoSource({ step: 1 / 20 });
  const e = new Engine();
  const counts = [0, 1, 2, 3, 4, 5, 6].map((side) => {
    const frame = src.poll();
    e.update({ ...frame, telemetry: { ...frame.telemetry, CarLeftRight: side }, sessionChanged: !e.t });
    const { left, right } = e.view('radar', { range: 15 });
    return [left, right];
  });
  assert.deepEqual(counts, [[0, 0], [0, 0], [1, 0], [0, 1], [1, 1], [2, 0], [0, 2]]);
});

test('the radar stays as it was unless side bars are chosen', () => {
  const old = sanitize('radar', { range: 20, x: 1, y: 2 });
  assert.equal(old.style, 'radar');
  assert.deepEqual(WIDGETS.radar.size(old), { w: 200, h: 220 });
  assert.deepEqual(WIDGETS.radar.size({ ...old, style: 'bars' }), { w: 200, h: 220 }, 'changing the style moves nothing');
  assert.deepEqual(WIDGETS.radar.size({ ...old, style: 'bars', gap: 400 }), { w: 460, h: 220 });
});

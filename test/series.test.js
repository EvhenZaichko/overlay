'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DemoSource } = require('../src/main/demo');
const { GRIDS } = require('../src/main/demo-grids');
const { Engine } = require('../src/main/engine');

const run = (cars, seconds, look) => {
  const src = new DemoSource({ step: 1 / 10, cars });
  const e = new Engine();
  for (let i = 0; i < seconds * 10; i++) {
    e.update(src.poll());
    look(e);
  }
};

for (const [cars, grid] of Object.entries(GRIDS)) {
  test(`demo of ${grid.title}: every car has an icon and the player only what the car has`, () => {
    run(cars, 2, (e) => {
      const rows = e.view('relative', { ahead: 40, behind: 40 });
      for (const r of [...rows.ahead, rows.me, ...rows.behind]) assert.ok(r.brand, r.name);
      const d = e.view('combo', {});
      const own = grid.classes.find((c) => c.name === e.field().me.className);
      assert.deepEqual(
        { tc: d.tc !== null, abs: d.abs !== null, drs: d.drs !== null, battery: d.battery !== null, push: d.push !== null },
        { tc: grid.has.includes('tc'), abs: grid.has.includes('abs'), drs: grid.has.includes('drs'), battery: grid.has.includes('battery'), push: !!own.push },
      );
    });
  });
}

test('DRS goes from announced to ready, open and shut; the battery is in percent', () => {
  const seen = [];
  run('f1', 110, (e) => {
    const { drs, battery } = e.view('dash');
    if (drs !== seen.at(-1)) seen.push(drs);
    assert.ok(battery >= 0 && battery <= 100);
  });
  assert.ok(seen.join('').includes('0123'), seen.join(''));
});

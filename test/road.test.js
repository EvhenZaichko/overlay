'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { RoadStore } = require('../src/main/road');

/**
 * A lap round a ring of 100 m, anticlockwise, `left(at)` metres to the left of it, as the recorder hands it over:
 * tenths of a metre, with what the car was on. Kerbs lie from 4 m either side of the ring, and grass from 6 m.
 */
function ringLap(left, meta = {}) {
  const n = 629;
  const data = { x: [], y: [], under: [], kerb: [] };
  for (let i = 0; i < n; i++) {
    const [turn, by] = [(i / (n - 1)) * 2 * Math.PI, left(i / (n - 1))];
    data.x.push(Math.round((100 - by) * Math.sin(turn) * 10));
    data.y.push(Math.round((100 - (100 - by) * Math.cos(turn)) * 10));
    const on = (wheel) => Math.abs(wheel) >= 4 && Math.abs(wheel) < 6;
    data.kerb.push((on(by + 0.8) ? 1 : 0) + (on(by - 0.8) ? 2 : 0));
    data.under.push(Math.abs(by) < 4 ? 1 : Math.abs(by) < 6 ? 11 : 115);
  }
  return { meta: { track: { id: '77' }, pit: false, incidents: 0, ...meta }, data };
}
const weave = (deep) => (at) => deep * Math.sin(at * 2 * Math.PI * 6); // six times to either side of the ring
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'apex-road-'));

test('what laps tell of the sides of a track is kept for that track, until they tell nothing new', async () => {
  const dir = temp();
  const store = new RoadStore(dir);
  assert.equal(store.of('77'), null);
  assert.ok(store.wants('77'), 'laps have to keep what the car is on');

  // Laps that tell nothing are not learnt from: through the pits, of somebody else, without the ground, and as the first one a lap with incidents.
  const good = ringLap(weave(4.2));
  assert.equal(await store.learn(ringLap(weave(4.2), { pit: true })), false);
  assert.equal(await store.learn(ringLap(weave(4.2), { driver: { name: 'Else' } })), false);
  assert.equal(await store.learn(ringLap(weave(4.2), { incidents: 2 })), false);
  assert.equal(await store.learn({ meta: good.meta, data: { x: good.data.x, y: good.data.y } }), false);
  assert.equal(store.of('77'), null);
  assert.ok(!fs.existsSync(store.file('77')));

  assert.equal(await store.learn(good), true);
  const first = store.of('77');
  assert.deepEqual([first.laps, first.quiet, first.formed, first.x.length], [1, 0, false, 629]);
  const found = (road) => [...road.left, ...road.right].filter((v) => !Number.isNaN(v)).length;
  assert.ok(found(first) > 30, `${found(first)} places where a side was found`);

  // A deeper lap finds more of the sides; then come laps that tell nothing new, and after six of them it is done.
  assert.equal(await store.learn(ringLap(weave(4.8), { incidents: 1 })), true);
  assert.ok(found(store.of('77')) > found(first) && store.of('77').quiet === 0);
  for (let k = 1; k <= 6; k++) {
    assert.ok(store.wants('77'));
    assert.equal(await store.learn(good), true);
    assert.equal(store.of('77').quiet, k);
  }
  assert.ok(store.of('77').formed && !store.wants('77'));
  assert.equal(await store.learn(ringLap(weave(5.5))), false, 'a track that is found is left as it is');
  assert.equal(store.of('77').laps, 8);
  assert.ok(store.wants('78'), 'each track by itself');

  // It is all on the disk: another run of the program knows the same.
  const again = new RoadStore(dir);
  const [kept, known] = [again.of('77'), store.of('77')];
  assert.deepEqual([kept.laps, kept.quiet, kept.formed], [8, 6, true]);
  for (const key of ['x', 'y', 'lo', 'hi', 'left', 'right']) assert.ok(kept[key].every((v, i) => (Number.isNaN(v) ? Number.isNaN(known[key][i]) : Math.abs(v - known[key][i]) < 0.051)), key);
  assert.ok(!again.wants('77'));

  // Looked for again, what is known stays and the laps to come add to it.
  assert.equal(again.again('77'), true);
  assert.equal(again.again('77'), false, 'only a track that was found');
  assert.equal(again.again('78'), false);
  assert.ok(again.wants('77') && found(again.of('77')) === found(known));
  assert.equal(await again.learn(ringLap(weave(5.5))), true);
  assert.ok(found(again.of('77')) > found(known));
  assert.deepEqual([new RoadStore(dir).of('77').formed, new RoadStore(dir).of('77').laps], [false, 9]);

  // A file that cannot be read is no road, and the first lap begins anew.
  fs.writeFileSync(store.file('79'), '{"version":1,"x":[1,2');
  assert.equal(new RoadStore(dir).of('79'), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('without its numbers the program still keeps laps', async () => {
  const dir = temp();
  const store = new RoadStore(dir, Promise.reject(new Error('no such file')));
  assert.equal(await store.learn(ringLap(weave(4.2))), false);
  assert.ok(store.wants('77'));
  fs.rmSync(dir, { recursive: true, force: true });
});

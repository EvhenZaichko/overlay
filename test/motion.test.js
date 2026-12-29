'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('a car keeps its row when the order changes', async () => {
  const { rowKeeper } = await import('../src/overlay/widgets/motion.js');
  const keep = rowKeeper(['a', 'b', 'c', 'd']);
  const [r1, r2, r3] = keep([1, 2, 3]);
  assert.deepEqual(keep([2, 1, 3]), [r2, r1, r3]);
  const next = keep([null, 2, 9, 1]); // 3 left, 9 came, one place is empty
  assert.equal(next[1], r2);
  assert.equal(next[3], r1);
  assert.equal(new Set(next).size, 4);
  assert.ok(next.every(Boolean));
});

test('a place counts once it has been kept, not while cars swap back and forth', async () => {
  const { placeWatcher } = await import('../src/overlay/widgets/motion.js');
  const place = placeWatcher(600);
  place('kept', 5, 0);
  assert.equal(place('kept', 4, 100), null);
  assert.equal(place.kept('kept'), 5, 'not yet');
  assert.equal(place('kept', 4, 800), 'up');
  assert.equal(place.kept('kept'), 4);
  assert.equal(place(1, 5, 0), null);
  for (let t = 250; t < 3000; t += 250) assert.equal(place(1, t % 500 ? 4 : 5, t), null);
  assert.equal(place(1, 4, 3250), null); // there since 2750
  assert.equal(place(1, 4, 3500), 'up');
  assert.equal(place(1, 4, 4200), null);
  place(1, 7, 4300);
  assert.equal(place(1, 7, 5000), 'down');
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('a changed setting lights up for a moment, not when it first appears', async () => {
  const { changeWatcher } = await import('../src/overlay/widgets/chips.js');
  const lit = changeWatcher(1500);
  assert.equal(lit('54.2', 0), false, 'the first value');
  assert.equal(lit('54.2', 100), false);
  assert.equal(lit('54.4', 200), true);
  assert.equal(lit('54.4', 1699), true);
  assert.equal(lit('54.4', 1700), false);
  lit('54.6', 2000);
  assert.equal(lit('54.8', 3000), true, 'every click starts the time again');
  assert.equal(lit('54.8', 4400), true);
  assert.equal(lit('54.8', 4500), false);
  assert.equal(lit('-', 5000), false, 'out of the car');
  assert.equal(lit('54.8', 6000), false, 'back in it');
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { covered, hides } = require('../src/main/covered');

test('only a window that hides all of ours covers it', () => {
  const ours = [-8, -8, 2568, 1408]; // maximized on a 2560x1440 monitor with a taskbar
  assert.ok(hides([-8, -8, 2568, 1408], ours), 'the sim in a maximized window');
  assert.ok(hides([0, 0, 2560, 1440], ours), 'the sim without a frame');
  assert.ok(hides([-2560, 0, 5120, 1440], ours), 'the sim across three monitors');
  assert.ok(!hides([0, 0, 1280, 1440], ours), 'half of the screen');
  assert.ok(!hides([2560, 0, 5120, 1440], ours), 'the sim on another monitor');
  assert.ok(!hides([0, 0, 2560, 1440], [1800, 100, 3080, 900]), 'ours reaches onto the next monitor');
  assert.ok(!hides([0, 0, 2560, 1440], [0, 0, 2560, 1500]), 'a strip of ours is seen below');
});

test('a window that is gone counts as not covered', () => {
  assert.equal(covered(Buffer.alloc(8)), false);
  const gone = Buffer.alloc(8);
  gone.writeBigUInt64LE(0x7ffffff0n);
  assert.equal(covered(gone), false);
});

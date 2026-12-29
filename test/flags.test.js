'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DemoSource } = require('../src/main/demo');
const { Engine } = require('../src/main/engine');

const GREEN = 0x4, YELLOW = 0x8, BLUE = 0x20, WHITE = 0x2, ONE_TO_GREEN = 0x200, FURLED = 0x80000, CAUTION = 0x4000;

/** Feeds flags to an engine at 10 Hz and lists the news as 'name@second'. */
function run(steps) {
  const { telemetry, session } = new DemoSource({ step: 1 / 20 }).poll();
  const e = new Engine();
  const log = [];
  let last = null;
  let first = true;
  for (let i = 0; i < steps.at(-1)[0] * 10; i++) {
    const flags = steps.findLast(([from]) => i >= from * 10)[1];
    e.update({ telemetry: { ...telemetry, SessionTime: 1000 + i / 10, SessionFlags: flags }, session, sessionChanged: first });
    first = false;
    const { news } = e.view('flags', {});
    if (news && news.since < 0.05) log.push(`${news.name}@${i / 10}`);
    last = news;
  }
  return { log, last };
}

test('a flag is news only when it comes out', () => {
  const { log, last } = run([[0, GREEN], [10, GREEN | BLUE], [20, GREEN], [30, GREEN | YELLOW], [40, GREEN], [50]]);
  assert.deepEqual(log, ['green@0', 'blue@10', 'yellow@30']);
  assert.equal(last, null, 'gone with the flag');
});

test('a flag that flickers is announced once, one that comes back later again', () => {
  assert.deepEqual(run([[0, 0], [5, BLUE], [6, 0], [7, BLUE], [9, 0], [20, BLUE], [25]]).log, ['blue@5', 'blue@20']);
});

test('a flag that stays out does not hide the next one', () => {
  assert.deepEqual(run([[0, FURLED], [10, FURLED | YELLOW], [20]]).log, ['furled@0', 'yellow@10']);
});

test('two at once take turns, the important one first and at once', () => {
  assert.deepEqual(run([[0, WHITE | BLUE], [10]]).log, ['blue@0', 'white@3']);
  assert.deepEqual(run([[0, BLUE], [1, BLUE | YELLOW], [10]]).log, ['blue@0', 'yellow@1']);
  assert.deepEqual(run([[0, CAUTION | YELLOW], [10]]).log, ['caution@0']);
});

test('one to green counts only behind the pace car', () => {
  assert.deepEqual(run([[0, 0x10040200], [10]]).log, [], 'as seen live in practice');
  assert.deepEqual(run([[0, CAUTION], [10, CAUTION | ONE_TO_GREEN], [20]]).log, ['caution@0', 'oneToGreen@10']);
});

test('the panel flashes the chosen number of times and vanishes', async () => {
  const { flashing } = await import('../src/overlay/widgets/flags.js');
  const seen = Array.from({ length: 100 }, (_, i) => flashing(i / 20 + 0.01, 3));
  const starts = seen.filter((v, i) => v === true && seen[i - 1] !== true).length;
  assert.equal(starts, 3);
  assert.equal(seen[seen.indexOf(null) - 1], true, 'no dark panel left hanging at the end');
  assert.ok(seen.slice(seen.indexOf(null)).every((v) => v === null));
});

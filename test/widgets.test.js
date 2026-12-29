'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { WIDGETS, sanitize } = require('../src/main/widgets');

test('every overlay has colours, and only valid ones are kept', () => {
  for (const [id, w] of Object.entries(WIDGETS)) {
    const colors = w.options.filter((o) => o.type === 'color');
    assert.ok(colors.length > 0, id);
    for (const { key, value } of colors) {
      assert.equal(sanitize(id, {})[key], value, 'settings saved before colours existed get the default');
      assert.equal(sanitize(id, { [key]: '#AB12ef' })[key], '#ab12ef');
      for (const bad of ['red', '#fff', '#12345g', '#123456;x', 5, null, {}]) assert.equal(sanitize(id, { [key]: bad })[key], value);
    }
  }
  assert.equal(sanitize('radar', { colorBg: '#123456' }).colorBg, undefined);
});

test('old default row colours in a settings file give way to the new one once, a chosen one stays', () => {
  const { Settings } = require('../src/main/settings');
  const file = require('path').join(require('os').tmpdir(), `apex-test-${process.pid}.json`);
  require('fs').writeFileSync(file, JSON.stringify({ widgets: { standings: { colorMe: '#8d7b42', x: 5, y: 6 }, relative: { colorMe: '#a3262f' } } }));
  try {
    const s = new Settings(file);
    assert.equal(s.widget('standings').colorMe, '#81d8d0');
    assert.equal(s.widget('standings').x, 5);
    assert.equal(s.widget('relative').colorMe, '#a3262f');
    s.patch('standings', { colorMe: '#f5b800' }); // gold again, by choice this time
    s.flush();
    assert.equal(new Settings(file).widget('standings').colorMe, '#f5b800');
  } finally {
    require('fs').unlinkSync(file);
  }
});

test('an accent stands out on any background and is left alone when it already does', async () => {
  const { standOut } = await import('../src/overlay/dom.js');
  assert.equal(standOut('#81d8d0', '#08080a'), '#81d8d0');
  const sum = (hex) => [1, 3, 5].reduce((a, i) => a + parseInt(hex.slice(i, i + 2), 16), 0);
  assert.ok(sum(standOut('#101c50', '#08080a')) > sum('#101c50') + 100);
  assert.ok(sum(standOut('#81d8d0', '#e9ebee')) < sum('#81d8d0') - 100);
  assert.match(standOut('#000000', '#000000'), /^#[0-9a-f]{6}$/);
});

test('text on your row stays readable', async () => {
  const { readable } = await import('../src/overlay/dom.js');
  assert.equal(readable('#ffffff', '#f5b800'), '#121212');
  assert.equal(readable('#ffffff', '#81d8d0'), '#121212');
  assert.equal(readable('#ffffff', '#0abab5'), '#121212');
  assert.equal(readable('#ffffff', '#a3262f'), '#ffffff');
  assert.equal(readable('#15161a', '#f0b429'), '#15161a');
  assert.equal(readable('#15161a', '#7a1010'), '#ffffff');
});

test('Delta Strip moves to the session best once, a later choice stays', () => {
  const file = require('path').join(require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'apex-')), 'settings.json');
  const load = (version, reference) => {
    require('fs').writeFileSync(file, JSON.stringify({ version, widgets: { strip: { reference, span: 1, x: 7, y: 8 } } }));
    const { reference: r, span, x, y } = new (require('../src/main/settings').Settings)(file).widget('strip');
    return [r, span, x, y];
  };
  assert.deepEqual(load(2, 'best'), ['session', 'sim', 7, 8]);
  assert.deepEqual(load(2, 'optimal'), ['optimal', 'sim', 7, 8]);
  assert.deepEqual(load(3, 'best'), ['best', 'sim', 7, 8]);
});

test('ratings are rounded down', async () => {
  const { kilo } = await import('../src/overlay/dom.js');
  assert.deepEqual([3751, 3799, 3800, 3700, 2999.6, 10049, 950, 60, 1, 0, null].map(kilo), ['3.7k', '3.7k', '3.8k', '3.7k', '2.9k', '10.0k', '0.9k', '0.0k', '-', '-', '-']);
  for (let n = 100; n < 12000; n += 100) assert.equal(kilo(n), `${Math.floor(n / 1000)}.${(n % 1000) / 100}k`);
});

test('the safety rating is rounded down too', async () => {
  const { safety } = await import('../src/overlay/dom.js');
  assert.deepEqual([4.99, 4.95, 4.9, 3.0, 2.3, 2.29, 0.07, 0, null].map(safety), ['4.9', '4.9', '4.9', '3.0', '2.3', '2.2', '0.0', '0.0', '-']);
  // Whatever two digits the sim gives: the first one stays, the tenths are never one too few.
  for (let n = 0; n < 500; n++) assert.equal(safety(parseFloat((n / 100).toFixed(2))), `${Math.floor(n / 100)}.${Math.floor(n / 10) % 10}`);
});

test('session names are short', async () => {
  const { sessionName } = await import('../src/overlay/dom.js');
  assert.deepEqual(['Open Qualify', 'Lone Qualify', 'Offline Testing', 'Practice', 'Race', 'Warmup', undefined].map(sessionName),
    ['QUALI', 'QUALI', 'TESTING', 'PRACTICE', 'RACE', 'WARMUP', '']);
});

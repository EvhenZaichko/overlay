'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { WIDGETS, sanitize } = require('../src/main/widgets');

const catalogue = Object.entries(WIDGETS).map(([id, { options }]) => ({ id, options }));

test('every look option has a default that the overlay accepts', () => {
  for (const [id, w] of Object.entries(WIDGETS)) {
    const keys = w.options.map((o) => o.key);
    assert.equal(new Set(keys).size, keys.length, id);
    for (const o of w.options) assert.notEqual(w.defaults[o.key], undefined, `${id}.${o.key}`);
    for (const o of w.options.filter((x) => x.look)) assert.equal(sanitize(id, { [o.key]: o.value })[o.key], o.value, `${id}.${o.key}`);
  }
  assert.equal(sanitize('standings', { font: 'x; } body {' }).font, 'Montserrat');
  assert.equal(sanitize('standings', { radius: 99, opacity: 0, rowHeight: 5 }).radius, 16);
  assert.equal(sanitize('standings', { opacity: 0 }).opacity, 0.2, 'an overlay cannot get lost');
});

test('rows and columns make the table bigger', () => {
  const size = (id, change) => WIDGETS[id].size(sanitize(id, change));
  const base = size('standings', {});
  assert.deepEqual(size('standings', { rowHeight: 30, showNumber: true }), { w: base.w + 38, h: base.h + 12 * 4 });
  assert.equal(size('relative', { rowHeight: 22 }).h, size('relative', {}).h - 7 * 4);
});

test('driver names', async () => {
  const { driverName } = await import('../src/overlay/dom.js');
  const all = (name) => ['full', 'initial', 'last', 'code'].map((f) => driverName(name, f));
  assert.deepEqual(all('Marek Novak'), ['Marek Novak', 'M. Novak', 'Novak', 'NOV']);
  assert.deepEqual(all('Jan van der Berg2'), ['Jan van der Berg2', 'J. van der Berg2', 'van der Berg2', 'BER']);
  assert.deepEqual(all('Dale Earnhardt Jr.'), ['Dale Earnhardt Jr.', 'D. Earnhardt Jr.', 'Earnhardt', 'EAR']);
  assert.deepEqual(all('Lucia S\u00f8rensen')[3], 'S\u00d8R');
  assert.deepEqual(all('You'), ['You', 'You', 'You', 'YOU']);
  assert.equal(driverName('Marek Novak', 'auto', false), 'Marek Novak');
  assert.equal(driverName('Marek Novak', 'auto', true), 'M. Novak');
  assert.equal(driverName('123', 'code'), '123');
});

test('themes fit every overlay, are told apart and leave your own choices alone', async () => {
  const { THEMES, themeFor, activeTheme } = await import('../src/manager/themes.js');
  for (const [name, theme] of THEMES) {
    const widgets = Object.fromEntries(catalogue.map((w) => {
      const set = themeFor(w, theme);
      const saved = sanitize(w.id, { colorMe: '#840b5e', scale: 0.7, colorThrottle: '#123456', ...set });
      for (const [k, v] of Object.entries(set)) assert.equal(saved[k], v, `${name}: ${w.id}.${k}`);
      if ('colorMe' in saved) assert.equal(saved.colorMe, '#840b5e');
      return [w.id, saved];
    }));
    assert.equal(activeTheme(catalogue, widgets), name);
    widgets.combo.colorText = '#00ffe1';
    assert.equal(activeTheme(catalogue, widgets), null);
  }
});

test('only a chosen colour for time won or lost replaces the built-in ones', async () => {
  const { paceColor } = await import('../src/overlay/dom.js');
  for (const id of ['standings', 'strip']) for (const key of ['colorGood', 'colorBad']) assert.equal(paceColor(sanitize(id, {})[key], '#08080a'), '');
  assert.equal(paceColor('#00c8ff', '#08080a'), '#00c8ff');
  assert.notEqual(paceColor('#fff27a', '#ffffff'), '#fff27a');
});

test('time of day at the track in both formats', async () => {
  const { timeOfDay } = await import('../src/overlay/dom.js');
  const at = (h, m) => (h * 60 + m) * 60 + 59;
  const both = (sec) => [timeOfDay(sec, '24'), timeOfDay(sec, '12')];
  assert.deepEqual(both(at(20, 20)), ['20:20', '8:20 PM']);
  assert.deepEqual(both(at(9, 5)), ['09:05', '9:05 AM']);
  assert.deepEqual(both(at(0, 7)), ['00:07', '12:07 AM']);
  assert.deepEqual(both(at(12, 0)), ['12:00', '12:00 PM']);
  assert.deepEqual(both(at(24, 3)), ['00:03', '12:03 AM'], 'past midnight');
  const { WIDGETS, sanitize } = require('../src/main/widgets');
  assert.equal(sanitize('standings', {}).timeOfDay, '24');
  assert.equal(sanitize('standings', { timeOfDay: '12' }).timeOfDay, '12');
  assert.deepEqual(WIDGETS.standings.size(sanitize('standings', { timeOfDay: '12' })), WIDGETS.standings.size(sanitize('standings', { timeOfDay: 'off' })));
});

test('good lap times can be read on your row, whatever its colour', async () => {
  const { standOut } = await import('../src/overlay/dom.js');
  const light = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0.05);
  const contrast = (a, b) => Math.max(light(a), light(b)) / Math.min(light(a), light(b));
  for (const row of ['#840b5e', '#81d8d0', '#ffd84d', '#7f7f7f', '#1130c0', '#ffffff', '#000000']) {
    for (const color of ['#d65cf0', '#7bf06a', '#21ef01']) assert.ok(contrast(standOut(color, row, 4), row) >= 3.9, `${color} on ${row}`);
  }
});

test('gaps in Relative are rounded like in the box of the sim', async () => {
  const { relativeGap } = await import('../src/overlay/dom.js');
  // Behind: read off a screenshot of both, where ours used to say 2.0, 2.6 and 2.8.
  assert.deepEqual([-2.04, -2.62, -2.78].map(relativeGap), ['2.1', '2.7', '2.8']);
  assert.deepEqual([0, 2.04, 2.09, 12.5].map(relativeGap), ['0.0', '2.0', '2.0', '12.5']);
});

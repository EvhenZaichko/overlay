'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { brandOf, KEYS } = require('../src/main/brands');

test('car make comes from the car name', () => {
  const cases = {
    'Porsche 911 GT3 R (992)': 'porsche', 'Mercedes-AMG GT3 2020': 'mercedes', 'Mercedes-AMG W13 E Performance': 'mercedes',
    'Chevrolet Corvette Z06 GT3.R': 'chevrolet', 'Ford Mustang GT3': 'ford', 'Acura NSX GT3 EVO 22': 'acura',
    'Aston Martin Vantage GT3 EVO': 'astonmartin', 'Super Formula SF23 - Toyota': 'toyota', 'Williams-Toyota FW31': 'williams',
    'BMW M Hybrid V8': 'bmw', 'Dallara P217': 'dallara', 'VW Beetle': 'volkswagen', 'Skip Barber Formula 2000': 'formula', 'Super Formula Lights': 'dallara', 'HPD ARX 01c': 'honda',
    'NASCAR Truck RAM': 'ram', 'Sprint Car': 'midget', 'World of Outlaws 410 Sprint Car': 'sprint', 'USAC 410 Sprint Car': 'midget',
    'Dirt Micro Sprint - Non Winged': 'midget', 'Dirt Micro Sprint': 'sprint', 'DIRTcar Pro Late Model': 'latemodel', 'Late Model Stock': 'stock',
    'SK Modified Car': 'modified', 'Street Stock - Eagle': 'stock', 'FIA Cross Car': 'buggy', 'Lucas Oil Off-Road Pro 2 Lite Truck': 'truck',
  };
  for (const [name, brand] of Object.entries(cases)) assert.equal(brandOf(name), brand, name);
  assert.equal(brandOf(undefined, 'Audi R8'), 'audi');
  assert.equal(brandOf(null, null), '');
});

test('every car iRacing sells gets an icon', () => {
  const cars = require('./iracing-cars.json'); // names from iracing.com/cars, December 2026
  assert.ok(cars.length > 180);
  assert.deepEqual(cars.filter((name) => !brandOf(name)), []);
});

test('the car folder tells the make when the name does not', () => {
  assert.equal(brandOf('NASCAR Gen 4 Cup', 'Gen 4', 'stockcars chevymontecarlo03'), 'chevrolet');
  assert.equal(brandOf('NASCAR Gen 4 Cup', 'Gen 4', 'stockcars fordtaurus03'), 'ford');
  assert.equal(brandOf('NASCAR Gen 4 Cup', 'Gen 4', ''), 'stock');
  assert.equal(brandOf('New car', '', 'dirtmidget'), 'midget');
});

test('every icon key has an icon', async () => {
  const { BRANDS } = await import('../src/overlay/brands.js');
  assert.deepEqual([...KEYS].sort(), Object.keys(BRANDS).sort());
});

test('the icons of the makes come in several looks, each one readable on what is behind it', async () => {
  const { BRANDS, BRAND_COLORS, BRAND_NAMES, BRAND_STYLES, brandLook } = await import('../src/overlay/brands.js');
  const { WIDGETS, sanitize } = require('../src/main/widgets');
  const light = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0.05);
  const contrast = (a, b) => Math.max(light(a), light(b)) / Math.min(light(a), light(b));
  assert.deepEqual(BRAND_STYLES, ['mono', 'color', 'badge', 'light', 'text']);
  for (const id of ['standings', 'relative']) {
    assert.equal(sanitize(id, {}).brandStyle, 'mono', 'as it was, until another look is chosen');
    for (const style of BRAND_STYLES) assert.equal(sanitize(id, { brandStyle: style }).brandStyle, style);
    assert.equal(sanitize(id, { brandStyle: 'rainbow' }).brandStyle, 'mono');
    // The same for the look of the license and the iRating: the overlay knows every look that can be chosen.
    const { RATING_STYLES } = await import('../src/overlay/widgets/rows.js');
    assert.deepEqual(WIDGETS[id].options.find((o) => o.key === 'ratingStyle').choices.map(([value]) => value), RATING_STYLES);
    assert.equal(sanitize(id, {}).ratingStyle, 'plate', 'as it was, until another look is chosen');
    for (const style of RATING_STYLES) assert.equal(sanitize(id, { ratingStyle: style }).ratingStyle, style);
    assert.equal(sanitize(id, { ratingStyle: 'neon' }).ratingStyle, 'plate');
    assert.deepEqual(WIDGETS[id].size(sanitize(id, { ratingStyle: 'text' })), WIDGETS[id].size(sanitize(id, {})), 'no look takes another room');
  }
  for (const key of Object.keys(BRANDS)) {
    assert.ok(typeof BRANDS[key] === 'string' || BRAND_NAMES[key], `${key} has a name for the plates`);
    if (BRAND_COLORS[key]) assert.match(BRAND_COLORS[key], /^#[0-9a-f]{6}$/);
    assert.deepEqual(brandLook(key, 'mono'), { shape: typeof BRANDS[key] === 'string' ? 'plate' : 'logo', label: typeof BRANDS[key] === 'string' ? BRANDS[key] : null, fill: null, ink: null, tile: null }, 'left to the style sheet, as before');
    assert.equal(brandLook(key, 'text').shape, 'plate');
    assert.ok(brandLook(key, 'text').label.length <= 8);
    for (const ground of ['#08080a', '#eceef1', '#81d8d0', '#0a1533']) { // dark and light panels, your row, a blue theme
      const c = brandLook(key, 'color', ground);
      if (c.fill) assert.ok(contrast(c.fill, ground) >= 2.9, `${key} in colour on ${ground}: ${c.fill}`);
      if (c.shape === 'plate') assert.ok(contrast(c.ink, c.fill) >= 4, `${key}: the letters on its plate`);
    }
    const badge = brandLook(key, 'badge');
    if (badge.shape === 'logo') assert.ok(badge.tile && contrast(badge.fill, badge.tile) >= 4, `${key}: the logo on its badge`);
    else assert.ok(contrast(badge.ink, badge.fill) >= 4, `${key}: the letters on its badge`);
    const white = brandLook(key, 'light');
    assert.ok(contrast(white.shape === 'logo' ? white.fill : white.ink, '#ffffff') >= 3.9, `${key} on a white badge`);
  }
  assert.equal(brandLook('nothing', 'color'), null);
  assert.equal(brandLook('ferrari', 'rainbow').fill, null, 'an unknown look is the plain one');
  assert.equal(brandLook('ferrari', 'badge').tile, BRAND_COLORS.ferrari);
  assert.equal(brandLook('formula', 'color').fill, null, 'the shape of a kind of car has no colour of its own');
  assert.ok(brandLook('formula', 'badge').tile, 'but gets a badge like the others');
});

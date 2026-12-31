'use strict';
// Widget catalogue: size, refresh rate, defaults and the options the manager
// shows. The drawing code lives in src/overlay/widgets/<id>.js.

const HEADER = 34;
const FUEL_ROW = 22; // each of the two rows the Fuel Calculator may have more
const FUEL = 174 + 2 * FUEL_ROW; // its height as it comes, which the overlays above it keep clear of
const toggle = (key, label) => ({ key, label, type: 'toggle' });
const range = (key, label, min, max, step, unit = '') => ({ key, label, type: 'range', min, max, step, unit });
const color = (key, label, auto = false) => ({ key, label, type: 'color', auto }); // auto: '' leaves the choice to the overlay
const select = (key, label, choices) => ({ key, label, type: 'select', choices });
// Things to switch on and off and to put in any order: [{ id, on }], all of them always listed.
const list = (key, label, choices) => ({ key, label, type: 'list', choices });

const center = (dy) => (d, w) => ({ x: Math.round((d.width - w.w) / 2), y: dy(d, w) });
const driverWidth = (s) => (s.showNumber ? 38 : 0) + (s.showBrand ? 42 : 0) + (s.showLic ? 64 : 0) + (s.showIR ? (s.showDelta ? 96 : 56) : 0);

// The chips under Advanced Inputs: id, name, whether shown at first, and the widest it gets.
const READOUTS = [
  ['bias', 'Brake bias', true, 104], ['tc', 'Traction control', true, 80], ['abs', 'ABS', true, 80], ['drs', 'DRS', true, 62], ['battery', 'Battery', true, 110],
  ['push', 'Push-to-pass', true, 112], ['oil', 'Oil temperature', true, 104], ['water', 'Water temperature', true, 130], ['oilPressure', 'Oil pressure', false, 108],
  ['fuel', 'Fuel left', false, 140], ['track', 'Track temperature', false, 126], ['air', 'Air temperature', false, 96],
];
const CHIP_GAP = 6;

/** Rows the chips take in `width`, should the car have all that are on. */
function chipRows(readouts, width) {
  let rows = 1;
  let x = 0;
  for (const { id } of readouts.filter((r) => r.on)) {
    const w = READOUTS.find((r) => r[0] === id)[3];
    if (x && x + w > width) {
      rows++;
      x = 0;
    }
    x += w + CHIP_GAP;
  }
  return rows;
}

// Widths of the time columns; widgets.css uses the same numbers.
const SIDE = { showGap: 62, showInterval: 58, showLast: 88, showBest: 88, showGains: 126 };

/** Sectors in rows of at most eight, the rows as even as they get. */
function sectorRows(count) {
  const rows = Math.ceil(count / 8);
  return { rows, columns: Math.ceil(count / rows) };
}

// How the license and the iRating of a driver are drawn; rows.js has the same names.
const RATING_LOOK = select('ratingStyle', 'License and iRating look', [
  ['plate', 'White plate'], ['dark', 'Dark plate'], ['outline', 'Outline'], ['plain', 'Digits only'], ['license', 'One plate in the license color'], ['text', 'Text only'],
]);

// `size` gets the settings and what the overlay has to fit: { sectors }, the number of them on this track.
const TABLE = [
  range('rowHeight', 'Row height', 22, 36, 1, 'px'),
  select('names', 'Driver names', [['auto', 'Automatic'], ['full', 'Marek Novak'], ['initial', 'M. Novak'], ['last', 'Novak'], ['code', 'NOV']]),
  toggle('showNumber', 'Car number'),
  toggle('showPitTime', 'Pit stop timer'),
  toggle('stripes', 'Striped rows'),
];
const TABLE_DEFAULTS = { rowHeight: 26, names: 'auto', showNumber: false, showPitTime: true, stripes: false };

const WIDGETS = {
  standings: {
    group: 'Standings',
    title: 'Standings',
    about: 'Race standings with positions, gaps and lap times',
    hz: 4,
    options: [
      range('rows', 'Total rows', 6, 40, 1),
      range('otherRows', 'Rows per other class', 0, 10, 1),
      select('updates', 'Update positions and gaps', [['live', 'Live'], ['line', 'At the finish line']]),
      select('timeOfDay', 'Time of day at the track', [['24', '20:20'], ['12', '8:20 PM'], ['off', 'Off']]),
      toggle('showDrivers', 'Number of drivers'),
      toggle('showPlaces', 'Places won or lost since the start'),
      toggle('showTires', 'Tires, while cars are on different ones'),
      toggle('showPush', 'Push-to-pass time left'),
      toggle('showBrand', 'Car brand'),
      select('brandStyle', 'Brand icons', [['mono', 'One color, as the text'], ['color', 'In the colors of the makes'], ['badge', 'Colored badges'], ['light', 'White badges'], ['text', 'Names']]),
      toggle('showLic', 'License and SR'),
      toggle('showIR', 'iRating'),
      toggle('showDelta', 'iRating change forecast'),
      RATING_LOOK,
      toggle('showGap', 'Gap to class leader'),
      toggle('showInterval', 'Interval to car ahead'),
      toggle('showGains', 'Time won or lost in each of the last 3 laps'),
      toggle('showLast', 'Last lap'),
      toggle('showBest', 'Fastest lap'),
      toggle('animate', 'Animate position changes'),
      ...TABLE,
    ],
    defaults: {
      enabled: true, rows: 12, otherRows: 3, updates: 'live', timeOfDay: '24', showDrivers: true, showPlaces: true, showTires: true, showPush: true, showBrand: true, brandStyle: 'mono', showLic: false, showIR: true, showDelta: true, ratingStyle: 'plate',
      showGap: true, showInterval: false, showGains: true, showLast: false, showBest: true, animate: true, ...TABLE_DEFAULTS,
    },
    // 16 spare pixels: the space between up to five classes.
    size: (s) => ({
      w: 266 + (s.showPlaces ? 30 : 0) + (s.showTires ? 24 : 0) + driverWidth(s) + Object.keys(SIDE).reduce((w, k) => w + (s[k] ? SIDE[k] : 0), 0),
      h: HEADER + s.rows * s.rowHeight + 6 + 16,
    }),
    place: () => ({ x: 24, y: 24 }),
  },
  relative: {
    group: 'Standings',
    title: 'Relative',
    about: 'Drivers around you with live gaps',
    hz: 8,
    options: [
      range('ahead', 'Cars ahead', 1, 8, 1),
      range('behind', 'Cars behind', 1, 8, 1),
      toggle('showPush', 'Push-to-pass time left'),
      toggle('showBrand', 'Car brand'),
      select('brandStyle', 'Brand icons', [['mono', 'One color, as the text'], ['color', 'In the colors of the makes'], ['badge', 'Colored badges'], ['light', 'White badges'], ['text', 'Names']]),
      toggle('showLic', 'License and SR'),
      toggle('showIR', 'iRating'),
      toggle('showDelta', 'iRating change forecast'),
      RATING_LOOK,
      toggle('showHeader', 'Header'),
      toggle('showFooter', 'Footer'),
      toggle('animate', 'Animate position changes'),
      ...TABLE,
    ],
    defaults: {
      enabled: true, ahead: 3, behind: 3, showPush: true, showBrand: true, brandStyle: 'mono', showLic: true, showIR: true, showDelta: true, ratingStyle: 'plate', showHeader: true, showFooter: true, animate: true, ...TABLE_DEFAULTS,
    },
    size: (s) => ({
      w: 310 + driverWidth(s),
      h: (s.ahead + s.behind + 1) * s.rowHeight + 3 + (s.showHeader ? HEADER : 5) + (s.showFooter ? HEADER : 5), // 3: the frames
    }),
    place: (d, w) => ({ x: d.width - w.w - 24, y: d.height - w.h - 24 }),
  },
  inputs: {
    group: 'Car & Inputs',
    title: 'Input Telemetry',
    about: 'Throttle, brake and clutch trace with steering and gear',
    hz: 60,
    options: [
      range('seconds', 'Trace length', 2, 12, 1, 's'),
      toggle('showClutch', 'Clutch'),
      toggle('showWheel', 'Steering wheel'),
    ],
    defaults: { enabled: false, seconds: 5, showClutch: true, showWheel: true }, // Advanced Inputs shows the same
    size: (s) => ({ w: 424 + (s.showWheel ? 76 : 0) + (s.showClutch ? 22 : 0), h: 88 }),
    place: center((d, w) => d.height - w.h - 24),
  },
  dash: {
    group: 'Car & Inputs',
    title: 'Advanced Panel',
    about: 'Gear, speed, shift lights, brake bias',
    hz: 30,
    options: [],
    defaults: { enabled: false },
    size: () => ({ w: 340, h: 124 }),
    place: center((d, w) => d.height - w.h - 140), // clear of Advanced Inputs
  },
  combo: {
    group: 'Car & Inputs',
    title: 'Advanced Inputs',
    about: 'Advanced Panel with a pedal trace, temperatures and more, in your order',
    hz: 60,
    options: [
      list('readouts', 'Readouts', READOUTS.map(([id, name]) => [id, name])),
      toggle('showPos', 'Position in class'),
      range('seconds', 'Trace length', 2, 12, 1, 's'),
      toggle('showClutch', 'Clutch'),
      toggle('showWheel', 'Steering wheel'),
    ],
    defaults: { enabled: true, readouts: READOUTS.map(([id, , on]) => ({ id, on })), showPos: false, seconds: 5, showClutch: false, showWheel: false },
    size: (s) => {
      const w = 558 + (s.showPos ? 40 : 0) + (s.showWheel ? 66 : 0) + (s.showClutch ? 34 : 0);
      return { w, h: 86 + 38 * chipRows(s.readouts, w - 60) };
    },
    place: center((d, w) => d.height - w.h - 8),
  },
  strip: {
    group: 'Timing',
    title: 'Delta Strip',
    about: 'The delta bar of the sim, redrawn. Color shows if you are gaining now',
    hz: 30,
    options: [
      select('reference', 'Compare with', [
        ['session', 'My best lap this session'], ['sessionOptimal', 'My optimal lap this session'], ['last', 'My last lap'],
        ['best', 'My all-time best lap'], ['optimal', 'My all-time optimal lap'],
        ['lap', 'The lap marked ★ in Telemetry'], // one of yours or of somebody else, kept on the disk
      ]),
      select('span', 'Full scale', [
        ['sim', 'Same as in iRacing'], ['0.5', '0.5 s'], ['1', '1 s'], ['1.5', '1.5 s'], ['2', '2 s'], ['3', '3 s'],
      ]),
      toggle('follow', 'Number moves with the bar'),
    ],
    defaults: { enabled: true, reference: 'session', span: 'sim', follow: true },
    size: () => ({ w: 460, h: 58 }),
    place: center(() => 130),
  },
  sectors: {
    group: 'Timing',
    title: 'Sectors',
    about: 'Your sector times against your best and the best in class',
    hz: 10,
    options: [
      select('reference', 'Compare with', [['best', 'My best sector'], ['class', 'Best in class']]),
      toggle('showOptimal', 'Optimal and best lap'),
    ],
    defaults: { enabled: true, reference: 'best', showOptimal: true },
    size: (s, { sectors = 4 } = {}) => {
      const { rows, columns } = sectorRows(sectors);
      return { w: 12 + Math.max(3, columns) * 88, h: 8 + rows * 60 + (s.showOptimal ? 24 : 0) };
    },
    grows: true, // with the track, so it is kept on the screen
    place: center(() => 258),
  },
  fuel: {
    group: 'Race',
    title: 'Fuel Calculator',
    about: 'Usage, stops to make and fuel to add, when to pit, what to save, and how long the fuel lasts',
    hz: 10, // the lap being driven counts up
    options: [
      range('average', 'Laps in average', 1, 15, 1),
      range('reserve', 'Safety margin', 0, 3, 0.1, 'laps'),
      select('units', 'Fuel in', [['auto', 'As set in iRacing'], ['l', 'Litres'], ['gal', 'Gallons']]),
      toggle('showPlan', 'Stops to make and fuel to add'),
      toggle('showLive', 'This lap, and what to save'),
      toggle('showLog', 'Lap log'),
    ],
    defaults: { enabled: true, average: 5, reserve: 0.5, units: 'auto', showPlan: true, showLive: true, showLog: true },
    size: (s) => ({ w: 300 + (s.showLog ? 146 : 0), h: 174 + (s.showPlan ? FUEL_ROW : 0) + (s.showLive ? FUEL_ROW : 0) }),
    grows: true, // with its rows, so it is kept on the screen
    place: (d, w) => ({ x: 24, y: d.height - w.h - 24 }),
  },
  pit: {
    group: 'Race',
    title: 'Pit Helper',
    about: 'Distance to your box, pit speed and your position after a stop',
    hz: 20,
    options: [
      // Older files hold `show: always` or `when: pit`, defaults nobody chose: neither is read any more.
      select('when', 'Show', [['near', 'Near the pit entry'], ['road', 'On pit road only'], ['always', 'Always']]),
      range('before', 'Show before the entry', 200, 1500, 100, 'm'),
      range('stop', 'Planned stop, 0 = automatic', 0, 90, 1, 's'),
      toggle('showForecast', 'Position after stop'),
      toggle('showBar', 'Distance bar'),
    ],
    defaults: { enabled: true, when: 'near', before: 500, stop: 0, showForecast: true, showBar: true },
    size: (s) => ({ w: 300, h: 62 + (s.showBar ? 12 : 0) + (s.showForecast ? 82 : 0) }),
    place: (d, w) => ({ x: 24, y: d.height - FUEL - 48 - w.h }),
  },
  service: {
    group: 'Race',
    title: 'Pit Service',
    about: 'What is ordered for the pit stop, and whether the fuel lasts to the finish',
    hz: 8,
    options: [
      select('when', 'Show', [['due', 'When a stop is due'], ['near', 'Every lap before the pits'], ['always', 'Always']]),
      range('before', 'Show before the entry', 300, 3000, 100, 'm'),
      toggle('showChange', 'Show when you change the order'),
      toggle('showExtras', 'Fast repair and tear-off'),
    ],
    defaults: { enabled: true, when: 'due', before: 1500, showChange: true, showExtras: true },
    size: () => ({ w: 300, h: 126 }),
    place: (d, w) => ({ x: 24, y: d.height - FUEL - 48 - 156 - 24 - w.h }), // over Pit Helper
  },
  weather: {
    group: 'Race',
    title: 'Weather',
    about: 'How wet the track is, rain, and the wind as it meets your car',
    hz: 20,
    options: [
      toggle('showWet', 'Rain and wetness of the track'),
      toggle('showWind', 'Wind'),
      select('windUnit', 'Wind speed in', [['kph', 'KPH'], ['mph', 'MPH'], ['ms', 'm/s']]),
      toggle('showTemps', 'Track and air temperature'),
      toggle('showHumidity', 'Humidity'),
    ],
    defaults: { enabled: true, showWet: true, showWind: true, windUnit: 'kph', showTemps: true, showHumidity: false },
    size: (s) => {
      const lower = (s.showWind ? 112 : 0) + (s.showTemps ? 136 : 0) + (s.showHumidity ? 78 : 0);
      return { w: Math.max(s.showWet || !lower ? 260 : 0, lower + 12), h: 2 + (s.showWet || !lower ? 70 : 0) + (lower ? 58 : 0) };
    },
    place: (d, w) => ({ x: d.width - w.w - 24, y: Math.round(d.height * 0.25) }),
  },
  radar: {
    group: 'Race',
    title: 'Radar',
    about: 'Cars right next to you. Appears only when someone is close',
    hz: 60, // every step of the sim: at half of that a car closing in fast is already half a metre further
    options: [
      select('style', 'Style', [['radar', 'Radar'], ['bars', 'Side bars']]),
      range('range', 'Appears within', 10, 40, 5, 'm'),
      range('gap', 'Side bars: space between', 60, 900, 20, 'px'),
    ],
    defaults: { enabled: true, style: 'radar', range: 15, gap: 140 },
    size: (s) => ({ w: s.style === 'bars' ? s.gap + 60 : 200, h: 220 }), // a bar is 20 wide and has 10 outside for its glow
    fromCentre: true, // gets wider to both sides
    place: center((d) => Math.round(d.height * 0.42)),
  },
  flags: {
    group: 'Race',
    title: 'Digiflag',
    about: 'Marshal panel. Flashes when a new flag comes out',
    hz: 20,
    options: [
      select('when', 'Show', [['change', 'When the flag changes'], ['always', 'While the flag is out']]),
      range('flashes', 'Number of flashes', 2, 8, 1),
    ],
    defaults: { enabled: true, when: 'change', flashes: 5 },
    size: () => ({ w: 112, h: 112 }),
    place: (d) => ({ x: Math.round(d.width / 2) + 250, y: 130 }),
  },
};

const SCALE = range('scale', 'Scale', 0.5, 2.5, 0.05, '×');

// How overlays look. The same keys everywhere, so one overlay's look can be copied to the others;
// `value` is the default. mount.js turns them into style sheet variables.
const look = (option, value) => ({ ...option, value, look: true });
const FONTS = [
  ['Montserrat', 'Montserrat'], ['Bahnschrift', 'Bahnschrift'], ['Segoe UI', 'Segoe UI'], ['Arial', 'Arial'], ['Arial Narrow', 'Arial Narrow'], ['Consolas', 'Consolas'],
];
const LOOK = {
  background: () => look(range('background', 'Background opacity', 0, 1, 0.05), 0.9),
  opacity: () => look(range('opacity', 'Overall opacity', 0.2, 1, 0.05), 1),
  font: () => look(select('font', 'Font', FONTS), 'Montserrat'),
  shadow: () => look(toggle('shadow', 'Text shadow'), true),
  border: () => look(toggle('border', 'Border'), true),
  radius: (value, max) => look(range('radius', 'Rounded corners', 0, max, 1, 'px'), value),
};
const CORNERS = { // [default, most]: some overlays are pills
  standings: [6, 16], relative: [6, 16], inputs: [6, 16], sectors: [6, 16], pit: [6, 16], service: [6, 16], weather: [6, 16], fuel: [0, 16],
  dash: [42, 42], combo: [42, 42], strip: [12, 12],
};
const WORDLESS = ['radar', 'flags'];

// `colorMe` is also what "Your color" in Settings changes, in every overlay that has it.
const COLORS = {
  background: (label = 'Background color') => look(color('colorBg', label), '#08080a'),
  text: (label = 'Text color') => look(color('colorText', label), '#ffffff'),
  me: (label = 'Your row color') => look(color('colorMe', label), '#81d8d0'),
  pace: (good = '#12e02e', bad = '#ff2a2a') => [look(color('colorGood', 'Time won color'), good), look(color('colorBad', 'Time lost color'), bad)],
  pedals: () => [
    look(color('colorThrottle', 'Throttle color'), '#12e02e'), look(color('colorBrake', 'Brake color'), '#ff1a1a'), look(color('colorClutch', 'Clutch color'), '#2f9bff'),
  ],
};
const PALETTE = {
  standings: [COLORS.background(), COLORS.text(), COLORS.me(), ...COLORS.pace('#7bf06a', '#ff6b63')],
  relative: [COLORS.background(), COLORS.text(), look(toggle('highlight', 'Highlight your row'), true), COLORS.me(), look(color('colorName', 'Your name color', true), '')],
  inputs: [COLORS.background(), COLORS.text(), COLORS.me('Gear color'), ...COLORS.pedals()],
  combo: [COLORS.background(), COLORS.text(), ...COLORS.pedals()],
  strip: [COLORS.background(), COLORS.text(), ...COLORS.pace()],
  pit: [COLORS.background(), COLORS.text(), COLORS.me('Distance bar color')],
  radar: [COLORS.text('Your car and outline color'), look(color('colorAlert', 'Car alongside color'), '#ec1c1c')],
  flags: [COLORS.background()],
};

for (const [id, w] of Object.entries(WIDGETS)) {
  const looks = [
    LOOK.background(), LOOK.opacity(),
    ...(WORDLESS.includes(id) ? [] : [LOOK.font(), LOOK.shadow()]),
    ...(CORNERS[id] ? [LOOK.border(), LOOK.radius(...CORNERS[id])] : []),
    ...(PALETTE[id] || [COLORS.background(), COLORS.text()]),
  ];
  w.defaults = { scale: 1, ...Object.fromEntries(looks.map((o) => [o.key, o.value])), ...w.defaults };
  w.options = [...w.options, SCALE, ...looks];
}

/** The saved order without strangers and repeats; what it does not know yet comes last, as it is by default. */
function ordered(saved, all) {
  const known = new Map(all.map((x) => [x.id, x]));
  const out = [];
  for (const x of saved) {
    if (!x || !known.delete(x.id)) continue;
    out.push({ id: x.id, on: x.on === true });
  }
  return [...out, ...known.values()];
}

/** Keep only known options, coerced into range, so a hand-edited file cannot break us. */
function sanitize(id, raw) {
  const def = WIDGETS[id];
  const out = { ...def.defaults };
  const src = raw && typeof raw === 'object' ? raw : {};
  if (typeof src.enabled === 'boolean') out.enabled = src.enabled;
  for (const o of def.options) {
    const v = src[o.key];
    if (o.type === 'toggle' && typeof v === 'boolean') out[o.key] = v;
    // In range and on a step of the slider: half a row from a file edited by hand would be drawn as one too few.
    if (o.type === 'range' && Number.isFinite(v)) out[o.key] = Math.min(o.max, +(o.min + Math.round((Math.min(o.max, Math.max(o.min, v)) - o.min) / o.step) * o.step).toFixed(6));
    if (o.type === 'color' && (/^#[0-9a-f]{6}$/i.test(v) || (o.auto && v === ''))) out[o.key] = v.toLowerCase();
    if (o.type === 'select' && o.choices.some(([c]) => c === v)) out[o.key] = v;
    if (o.type === 'list' && Array.isArray(v)) out[o.key] = ordered(v, def.defaults[o.key]);
  }
  if (Number.isFinite(src.x) && Number.isFinite(src.y)) {
    out.x = Math.round(src.x);
    out.y = Math.round(src.y);
  }
  return out;
}

module.exports = { WIDGETS, sanitize };

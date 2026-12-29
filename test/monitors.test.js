'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { WIDGETS } = require('../src/main/widgets');
const { Settings } = require('../src/main/settings');
const { monitors, monitorOf, carry } = require('../src/main/monitors');

const box = (x, y, width, height) => ({ x, y, width, height });
const xs = (list) => list.map((m) => m.x + (m.main ? '*' : ''));

test('three monitors joined into one picture are told apart', () => {
  const of = (w, h) => monitors([box(0, 0, w, h)], box(0, 0, w, h));
  assert.deepEqual(xs(of(7680, 1440)), ['0', '2560*', '5120']);
  assert.deepEqual(xs(of(5760, 1080)), ['0', '1920*', '3840']);
  assert.deepEqual(xs(of(7840, 1440)), ['0', '2640*', '5280'], 'with the bezels between them');
  assert.ok(of(7840, 1440).every((m) => m.width === 2560));
  assert.deepEqual(xs(of(10320, 1440)), ['0', '3440*', '6880'], 'ultrawide ones');
  for (const [w, h] of [[5120, 1440], [3840, 1080], [3440, 1440], [2560, 1440], [1080, 1920]]) assert.deepEqual(xs(of(w, h)), ['0*'], `${w} is one`);
});

test('three separate monitors: the main one is that of Windows unless another is chosen', () => {
  const all = [box(0, 0, 2560, 1440), box(2560, 0, 2560, 1440), box(-2560, 0, 2560, 1440)];
  assert.deepEqual(xs(monitors(all, all[0])), ['-2560', '0*', '2560']);
  assert.deepEqual(xs(monitors(all, all[0], 2)), ['-2560', '0', '2560*']);
  assert.deepEqual(xs(monitors(all.slice(0, 1), all[0], 2)), ['0*'], 'the chosen one is not plugged in');
});

test('an overlay keeps its place on a monitor of another size', () => {
  const [a, b] = [box(0, 0, 2560, 1440), box(-1920, 100, 1920, 1080)];
  assert.deepEqual(carry(box(0, 0, 500, 200), a, b), box(-1920, 100, 500, 200));
  assert.deepEqual(carry(box(2060, 1240, 500, 200), a, b), box(-500, 980, 500, 200), 'right and bottom edges');
  assert.equal(carry(box(1030, 0, 500, 200), a, b).x, -1920 + 710, 'the middle');
  assert.equal(carry(box(0, 0, 2000, 200), a, b).x, -1920, 'wider than the monitor');
  assert.equal(monitorOf(monitors([a, b], a), box(-300, 300, 500, 200)).x, -1920);
  assert.equal(monitorOf(monitors([a, b], a), box(9000, 0, 500, 200)).x, 0);
});

// ---- the overlays themselves, on monitors this computer does not have
let displays;
let primary;
const windows = [];
class FakeWindow {
  constructor(o) {
    this.b = box(o.x, o.y, o.width, o.height);
    this.webContents = { on: (name, fn) => { if (name === 'did-finish-load') this.load = fn; }, setWindowOpenHandler() {}, send() {} };
    windows.push(this);
  }

  setBounds(b) { this.b = { ...b }; }
  getBounds() { return this.b; }
}
for (const m of ['on', 'setAlwaysOnTop', 'setIgnoreMouseEvents', 'loadFile', 'destroy', 'isVisible', 'setFocusable', 'setSkipTaskbar']) FakeWindow.prototype[m] = () => {};
const screen = {
  getAllDisplays: () => displays.map((bounds) => ({ bounds })),
  getPrimaryDisplay: () => ({ bounds: primary }),
  getCursorScreenPoint: () => screen.cursor,
};
const load = Module._load;
Module._load = (id, ...rest) => (id === 'electron' ? { BrowserWindow: FakeWindow, screen } : load(id, ...rest));
const { Overlays } = require('../src/main/overlays');
Module._load = load;

const plug = (list, main) => {
  displays = list;
  primary = main;
};
const separate = () => {
  const all = [box(-2560, 0, 2560, 1440), box(0, 0, 2560, 1440), box(2560, 0, 2560, 1440)];
  plug(all, all[1]);
};
const joined = () => plug([box(0, 0, 7680, 1440)], box(0, 0, 7680, 1440));
function open(t, raw) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-monitors-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 's.json');
  if (raw) fs.writeFileSync(file, JSON.stringify(raw));
  const s = new Settings(file);
  t.after(() => clearTimeout(s.timer));
  return new Overlays(s);
}
const screenOf = (o, id) => {
  const all = o.monitors();
  return all.indexOf(monitorOf(all, o.bounds(id))) + 1;
};

test('at first everything is on the middle monitor, joined or not', (t) => {
  for (const set of [separate, joined]) {
    set();
    const o = open(t);
    for (const id of Object.keys(WIDGETS)) {
      const [m, r] = [o.monitors()[1], o.bounds(id)];
      assert.ok(m.main && r.x >= m.x && r.x + r.width <= m.x + m.width, id);
    }
  }
});

test('places hold when the monitors are joined for the sim and taken apart after it', (t) => {
  separate();
  const o = open(t);
  o.moveTo('standings', 0);
  o.moveTo('relative', 2);
  const at = () => ['standings', 'relative', 'radar'].map((id) => o.bounds(id).x - o.monitors()[0].x);
  const before = at();
  assert.deepEqual(['standings', 'relative', 'radar'].map((id) => screenOf(o, id)), [1, 3, 2]);
  joined();
  assert.deepEqual(at(), before);
  separate();
  assert.deepEqual(at(), before);
  plug([displays[1]], displays[1]); // only the middle one is left
  assert.deepEqual(['standings', 'relative', 'radar'].map((id) => screenOf(o, id)), [1, 1, 1], 'nothing gets lost');
  separate();
  assert.deepEqual(at(), before, 'and all is back with the monitors');
});

test('another main monitor takes the overlays along, but not those of other monitors', (t) => {
  separate();
  const o = open(t);
  for (const id of Object.keys(WIDGETS)) o.keep(id, o.bounds(id));
  o.moveTo('fuel', 0);
  const fuel = o.bounds('fuel');
  const radar = o.bounds('radar');
  o.setMain(2);
  assert.deepEqual(o.bounds('fuel'), fuel);
  assert.deepEqual(o.bounds('radar'), { ...radar, x: radar.x + 2560 });
  o.setMain('auto');
  assert.deepEqual([o.bounds('fuel'), o.bounds('radar')], [fuel, radar]);
});

test('dragging: over to the next monitor, and to the edges between joined ones', (t) => {
  joined();
  const o = open(t, { version: 5, widgets: { radar: { enabled: true, x: 300, y: 300 } } });
  o.sync();
  for (const w of windows) w.load();
  o.setEdit(true);
  const { width } = o.bounds('radar');
  const contents = [...o.windows].find(([id]) => id === 'radar')[1].win.webContents;
  const drag = (from, to) => {
    screen.cursor = from;
    o.startDrag(contents, 'move');
    clearInterval(o.drag.timer);
    screen.cursor = to;
    o.moveDrag(o.drag);
    o.endDrag();
    return o.bounds('radar').x;
  };
  assert.equal(o.bounds('radar').x, 2860);
  assert.equal(drag({ x: 2900, y: 400 }, { x: 2900 + 2560 - 300 + 7, y: 400 }), 5120, 'the left edge of the right monitor');
  assert.equal(drag({ x: 5200, y: 400 }, { x: 5200 - width + 6, y: 400 }), 5120 - width, 'the right edge of the middle one');
  assert.equal(o.windows.get('radar').win.getBounds().x, 5120 - width, 'the window is there too');
});

test('places saved by an older version stay where they were', (t) => {
  joined();
  const old = { version: 4, widgets: { radar: { enabled: true, x: 5300, y: 300 } } };
  assert.equal(open(t, old).bounds('radar').x, 5300);
  separate();
  assert.equal(open(t, { ...old, widgets: { radar: { enabled: true, x: -2000, y: 300 } } }).bounds('radar').x, -2000);
});

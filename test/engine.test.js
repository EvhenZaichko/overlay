'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DemoSource } = require('../src/main/demo');
const { Engine, VAR_NAMES } = require('../src/main/engine');
const { openIbt } = require('../src/main/ibt');

function runDemo(seconds) {
  const src = new DemoSource({ step: 1 / 60 });
  const engine = new Engine();
  for (let i = 0; i < seconds * 60; i++) engine.update(src.poll());
  return { src, engine };
}

test('demo race fills every widget', () => {
  const { src, engine } = runDemo(400);
  const st = engine.view('standings', { rows: 14, otherRows: 3 });
  assert.deepEqual(st.groups.map((g) => g.name), ['LMP2', 'GT3']);
  const rows = st.groups.flatMap((g) => g.rows);
  assert.equal(rows.length, 14);
  assert.ok(st.meta.sof > 1000 && st.meta.lapsEstimate > st.meta.lap);
  assert.equal(rows.filter((r) => r.me).length, 1);
  assert.ok(rows.every((r) => r.brand), 'every demo car has a make');
  for (const g of st.groups) {
    const secs = g.rows.filter((r) => r.gap && r.gap.sec !== undefined).map((r) => r.gap.sec);
    assert.deepEqual(secs, [...secs].sort((a, b) => a - b));
  }

  const rel = engine.view('relative', { ahead: 3, behind: 3 });
  assert.equal(rel.ahead.length, 3);
  assert.equal(rel.behind.length, 3);
  assert.ok(rel.ahead.every((r) => r.sec >= 0) && rel.behind.every((r) => r.sec <= 0));

  const fuel = engine.view('fuel', { average: 5, reserve: 0.5 });
  assert.ok(Math.abs(fuel.avg.usage - 2.86) < 0.1, `avg ${fuel.avg.usage}`);
  assert.ok(fuel.avg.refuel > 0 && fuel.avg.finish === null, 'one tank is not enough in the demo');
  assert.ok(fuel.pit.first >= engine.t.Lap && fuel.pit.last >= fuel.pit.first && fuel.plan.margin < 0 && fuel.toGo > 0, 'the laps to pit on are still to come');
  assert.ok(fuel.log.length > 0);

  for (const [name, opt] of [['radar', { range: 30 }], ['inputs'], ['strip', { reference: 'best', span: '1' }], ['dash'], ['combo', {}], ['flags']]) {
    assert.ok(engine.view(name, opt), name);
  }
});

test('views are null until data arrives', () => {
  assert.equal(new Engine().view('fuel', {}), null);
});

const dir = path.join(os.homedir(), 'Documents', 'iRacing', 'telemetry');
const ibt = fs.existsSync(dir) ? fs.readdirSync(dir).find((f) => f.endsWith('.ibt')) : null;

test('real .ibt recording', { skip: ibt ? false : 'no .ibt file on this PC' }, () => {
  const file = openIbt(path.join(dir, ibt));
  const engine = new Engine();
  for (let i = 0; i < file.count; i++) {
    engine.update({ telemetry: file.row(i, VAR_NAMES), session: file.session, sessionChanged: i === 0 });
  }
  assert.ok(engine.drivers.size > 0);
  assert.ok(engine.info.trackName.length > 0 && engine.meta().type);
  assert.ok(engine.view('fuel', { average: 5, reserve: 1 }).level > 0);
  assert.ok(engine.view('dash').rpm >= 0);
});

test('standings count the drivers of all classes, but neither the pace car nor spectators', () => {
  const src = new DemoSource({ step: 1 / 60 });
  const count = (change) => {
    const engine = new Engine();
    const frame = src.poll();
    const { Drivers } = frame.session.DriverInfo;
    const session = { ...frame.session, DriverInfo: { ...frame.session.DriverInfo, Drivers: change(Drivers) } };
    engine.update({ ...frame, session, sessionChanged: true });
    return [engine.view('standings', { rows: 6, otherRows: 0 }).meta.drivers, Drivers.length];
  };
  const [all, listed] = count((l) => l);
  assert.equal(all, listed);
  const extra = (l, more) => ({ ...l[0], CarIdx: l.length, UserName: 'Extra', ...more });
  assert.equal(count((l) => [...l, extra(l, { CarIsPaceCar: 1 })])[0], all);
  assert.equal(count((l) => [...l, extra(l, { IsSpectator: 1 })])[0], all);
  assert.equal(count((l) => [...l, extra(l, {})])[0], all + 1);
});

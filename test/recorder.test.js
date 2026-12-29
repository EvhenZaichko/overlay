'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const f = require('../src/main/irsdk-format');
const { Recorder, frames, SUFFIX } = require('../src/main/recorder');

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'apex-rec-'));
const text = (name) => Buffer.from(`DriverInfo:\n Drivers:\n - CarIdx: 0\n   UserName: ${name}\n\0 left over from a longer text`);

/** What the recorder reads of a LiveSource. The noise stands for all that changes with every frame. */
function fakeSim(bytes = 4000) {
  const vars = new Map([
    ['SessionTime', { type: 5, offset: 0, count: 1, desc: '', unit: 's' }],
    ['CarLeftRight', { type: 2, offset: 8, count: 1, desc: '', unit: '' }],
    ['CarIdxLapDistPct', { type: 4, offset: 12, count: 64, desc: '', unit: '%' }],
  ]);
  const sim = { vars, row: Buffer.alloc(bytes), lastTick: 0, rawSession: text('@Олекса: [TST]') };
  let seed = 1;
  sim.step = () => {
    sim.lastTick++;
    sim.row.writeDoubleLE(sim.lastTick / 60, 0);
    sim.row.writeInt32LE(sim.lastTick % 7, 8);
    for (let i = 0; i < 64; i++) sim.row.writeFloatLE(i < 20 ? (sim.lastTick / 5000 + i / 20) % 1 : -1, 12 + i * 4);
    for (let i = 300; i < 900; i++) sim.row[i] = (seed = (seed * 16807) % 2147483647) & 255;
    return f.readRow(sim.row, sim.vars);
  };
  return sim;
}

const read = async (file, names) => {
  const out = [];
  for await (const x of frames(file, names)) out.push(x);
  return out;
};
const settled = async (r) => { while (r.queue.length) await new Promise((q) => setTimeout(q, 5)); };

test('a recording gives back every frame just as it came', async () => {
  const dir = temp();
  try {
    const sim = fakeSim();
    const r = new Recorder(path.join(dir, 'recordings'));
    r.add(sim);
    assert.deepEqual(fs.readdirSync(dir), [], 'nothing is written before it is asked for');
    r.start();
    const sent = [];
    for (let i = 0; i < 900; i++) {
      if (i === 400) sim.rawSession = text('Somebody else');
      if (i === 700) { // the sim has other variables in the next session
        sim.vars = new Map([...sim.vars, ['Speed', { type: 4, offset: 4000, count: 1, desc: '', unit: 'm/s' }]]);
        sim.row = Buffer.alloc(4100);
      }
      sent.push(sim.step());
      r.add(sim, 1000 + i);
      if (i % 300 === 0) await settled(r); // some of it is packed on the way, the rest at the end
    }
    const file = r.stop();
    assert.ok(file.endsWith(SUFFIX));
    const got = await read(file);
    assert.deepEqual(got.map((x) => x.telemetry), sent);
    assert.deepEqual(got.map((x) => x.tick), sent.map((_, i) => i + 1));
    assert.equal(got[5].now, 1005);
    assert.deepEqual(got.flatMap((x, i) => (x.sessionChanged ? [[i, x.session.DriverInfo.Drivers[0].UserName]] : [])), [[0, '@Олекса: [TST]'], [400, 'Somebody else']]);
    assert.deepEqual(Object.keys((await read(file, ['CarLeftRight']))[0].telemetry), ['CarLeftRight']);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('a recording cut short can be read up to there', async () => {
  const dir = temp();
  try {
    const sim = fakeSim();
    const r = new Recorder(dir);
    r.start();
    const sent = [];
    for (let i = 0; i < 1200; i++) {
      sent.push(sim.step());
      r.add(sim);
    }
    await settled(r); // and now the program dies: nobody calls stop()
    const cut = path.join(dir, 'cut');
    const whole = fs.readFileSync(r.file);
    fs.writeFileSync(cut, whole.subarray(0, whole.length - 1000));
    for (const file of [r.file, cut]) {
      const got = await read(file);
      assert.ok(got.length > 200 && got.length < 1200, `${got.length} frames`);
      assert.deepEqual(got.map((x) => x.telemetry), sent.slice(0, got.length));
    }
    r.stop();
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('a slow disk does not hold up the overlays, nor spoil a file finished meanwhile', async () => {
  const dir = temp();
  const { write, writeSync } = fs;
  let sync = 0;
  let late = 0;
  try {
    // Loaded afresh, so that it takes the slow disk below.
    fs.write = Object.assign((...a) => { late++; setTimeout(() => write(...a), 60); }, { [require('util').promisify.custom]: (fd, ...a) => { late++; return new Promise((ok, no) => { setTimeout(() => write(fd, ...a, (err, bytesWritten) => (err ? no(err) : ok({ bytesWritten }))), 60); }); } });
    fs.writeSync = (...a) => { sync++; return writeSync(...a); };
    const at = require.resolve('../src/main/recorder');
    const loaded = require.cache[at];
    delete require.cache[at];
    const { Recorder: Slow } = require('../src/main/recorder');
    require.cache[at] = loaded;

    const sim = fakeSim();
    const errors = [];
    const r = new Slow(dir, (err) => errors.push(err));
    r.start();
    for (const wait of [0, 20, 45, 90]) { // finished before, during and after a write
      const sent = [];
      sync = 0;
      for (let i = 0; i < 700; i++) {
        sent.push(sim.step());
        r.add(sim, 1e6 * (wait + 1) + i);
      }
      await new Promise((q) => setTimeout(q, wait));
      assert.equal(sync, 0, 'nothing is written on the main thread while recording');
      const file = r.finish();
      assert.deepEqual((await read(file)).map((x) => x.telemetry), sent);
      await new Promise((q) => setTimeout(q, 150));
      assert.deepEqual((await read(file)).map((x) => x.telemetry), sent, 'also after the late write');
    }
    assert.ok(late > 0);
    assert.deepEqual(errors, []);
  } finally {
    Object.assign(fs, { write, writeSync });
    fs.rmSync(dir, { recursive: true });
  }
});

test('each time the sim runs is a file of its own, and a failure stops the recording', () => {
  const dir = temp();
  try {
    const sim = fakeSim();
    const errors = [];
    const r = new Recorder(dir, (err) => errors.push(err.message));
    r.start();
    assert.equal(r.finish(), null, 'the sim closed before it gave anything');
    for (const when of [0, 60000]) {
      sim.step();
      r.add(sim, when);
      assert.ok(fs.statSync(r.finish()).size > 0);
    }
    assert.equal(fs.readdirSync(dir).length, 2);
    assert.equal(r.on, true, 'still waiting for the next one');

    r.limit = 0;
    for (let i = 0; i < 2; i++) {
      sim.step();
      r.add(sim, 120000);
      r.written++;
    }
    assert.deepEqual([r.on, errors.length], [false, 1]);
    const blocked = path.join(dir, 'file');
    fs.writeFileSync(blocked, '');
    const bad = new Recorder(blocked, (err) => errors.push(err.message));
    bad.start();
    bad.add(sim);
    assert.deepEqual([bad.on, errors.length], [false, 2]);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

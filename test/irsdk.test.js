'use strict';
// Writes an iRacing-shaped shared memory block and reads it back with the live reader.
const test = require('node:test');
const assert = require('node:assert/strict');
const koffi = require('koffi');
const { LiveSource } = require('../src/main/irsdk');

const k = koffi.load('kernel32.dll');
const Create = k.func('uintptr_t __stdcall CreateFileMappingW(intptr_t file, void *sec, uint32_t protect, uint32_t hi, uint32_t lo, str16 name)');
const MapView = k.func('uintptr_t __stdcall MapViewOfFile(uintptr_t map, uint32_t access, uint32_t hi, uint32_t lo, uintptr_t n)');
const Unmap = k.func('bool __stdcall UnmapViewOfFile(uintptr_t p)');
const Close = k.func('bool __stdcall CloseHandle(uintptr_t h)');
const Move = k.func('void __stdcall RtlMoveMemory(uintptr_t dst, void *src, uintptr_t n)');

test('live reader follows the shared memory', () => {
  const name = `Local\\ApexOverlayTest${process.pid}`;
  const size = 8192;
  const yamlText = 'WeekendInfo:\n TrackID: 1\nDriverInfo:\n Drivers:\n - CarIdx: 0\n   UserName: @Олекса: [TST] O\'Neil\n   CarNumber: 007\n   TeamName: \n';
  const mem = Buffer.alloc(size);
  const vars = [['Speed', 4, 1, 0], ['Gear', 2, 1, 4], ['CarIdxLapDistPct', 4, 3, 8], ['SessionTime', 5, 1, 24]];
  [2, 1, 60, 1, 1000, 1000, vars.length, 200, 2, 64].forEach((v, i) => mem.writeInt32LE(v, i * 4));
  vars.forEach(([n, type, count, off], i) => {
    const o = 200 + i * 144;
    mem.writeInt32LE(type, o); mem.writeInt32LE(off, o + 4); mem.writeInt32LE(count, o + 8); mem.write(n, o + 16);
  });
  Buffer.from(yamlText, 'utf8').copy(mem, 1000);
  const frame = (buf, tick, speed) => {
    const off = 4000 + buf * 100;
    mem.writeInt32LE(tick, 48 + buf * 16); mem.writeInt32LE(off, 52 + buf * 16);
    mem.writeFloatLE(speed, off); mem.writeInt32LE(-1, off + 4);
    [0.25, 0.5, -1].forEach((v, i) => mem.writeFloatLE(v, off + 8 + i * 4));
    mem.writeDoubleLE(12.5, off + 24);
  };

  const live = new LiveSource({ mapName: name });
  assert.equal(live.poll(0), null, 'sim not running');

  const h = Create(-1, null, 4, 0, size, name);
  const base = MapView(h, 2, 0, 0, 0);
  try {
    frame(0, 10, 50); frame(1, 9, 1);
    Move(base, mem, size);
    let r = live.poll(5000);
    assert.equal(r.telemetry.Speed, 50);
    assert.equal(r.telemetry.Gear, -1);
    assert.equal(r.telemetry.SessionTime, 12.5);
    assert.deepEqual(r.telemetry.CarIdxLapDistPct, [0.25, 0.5, -1]);
    assert.equal(r.sessionChanged, true);
    assert.equal(r.session.DriverInfo.Drivers[0].UserName, "@Олекса: [TST] O'Neil");
    assert.equal(r.session.DriverInfo.Drivers[0].CarNumber, '007');

    assert.equal(live.poll(5016).fresh, false, 'same tick is not a new frame');

    frame(1, 11, 60);
    Move(base, mem, size);
    r = live.poll(5033);
    assert.equal(r.telemetry.Speed, 60);
    assert.equal(r.sessionChanged, false);

    mem.writeInt32LE(0, 4);
    Move(base, mem, size);
    assert.equal(live.poll(5050), null, 'sim closed');
  } finally {
    live.close();
    Unmap(base);
    Close(h);
  }
});

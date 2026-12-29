'use strict';
// Laps from files: the telemetry iRacing itself writes (.ibt), a lap of another Apex Overlay (.lap), or a table
// of a lap as telemetry sites give it (.csv). A file of somebody else has everything the sim tells of the driver's
// own car, pedals and all, which the sim never tells of the others on the track.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const f = require('./irsdk-format');
const { LapRecorder, LapStore, VAR_NAMES, VERSION, CHANNELS, build } = require('./telemetry');

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
const ROWS = 1024; // of an .ibt read at a time, so that the overlays are fed in between
const DISK_HEAD = 144; // the header, and after it when the file was begun
const MOST = 400e6; // bytes: no lap file or table is that long
const TICK = 1 / 60; // seconds between two rows of a table without a clock

const nameOf = (file) => path.basename(file).replace(/\.[^.]+$/, '').replace(/\s+/g, ' ').trim().slice(0, 60);

/** Whose lap it is: null for one of your own, which counts as yours. */
const driverOf = (name, me, more = {}) => (name && me && name === me ? null : { name: name || 'Imported', ...more });

/** Every whole lap of an .ibt file, as the recorder of your own laps would have kept them. */
async function ibtLaps(file) {
  const fh = await fs.promises.open(file);
  try {
    const head = Buffer.alloc(DISK_HEAD);
    await fh.read(head, 0, DISK_HEAD, 0);
    const h = f.parseHeader(head);
    const { size, mtimeMs } = await fh.stat();
    if (!(h.numVars > 0 && h.numVars < 5000 && h.bufLen > 0 && h.bufLen < 1e6 && h.numBuf >= 1 && h.sessionInfoLen > 0 && h.sessionInfoLen < 50e6)) throw new Error('not an iRacing telemetry file');
    const began = Number(head.readBigInt64LE(112)) * 1000; // of the session, by the clock of that PC
    const from = head.readDoubleLE(120); // the session time then
    const varBytes = Buffer.alloc(h.numVars * f.VAR_HEADER_SIZE);
    await fh.read(varBytes, 0, varBytes.length, h.varHeaderOffset);
    const vars = f.parseVarHeaders(varBytes, h.numVars);
    const text = Buffer.alloc(h.sessionInfoLen);
    await fh.read(text, 0, text.length, h.sessionInfoOffset);
    const session = f.parseSessionInfo(text);
    const info = (session && session.DriverInfo) || {};
    const car = (info.Drivers || []).find((x) => x.CarIdx === info.DriverCarIdx) || {};

    const laps = [];
    const rec = new LapRecorder((lap) => laps.push(lap));
    const start = h.bufs[0].offset;
    const count = Math.floor((size - start) / h.bufLen);
    const block = Buffer.alloc(h.bufLen * ROWS);
    const clock = began > 0 && Number.isFinite(from) ? (t) => began + (t - from) * 1000 : (t) => mtimeMs + t * 1000;
    for (let i = 0; i < count; i += ROWS) {
      const n = Math.min(ROWS, count - i);
      await fh.read(block, 0, n * h.bufLen, start + i * h.bufLen);
      for (let k = 0; k < n; k++) {
        const t = f.readRow(block.subarray(k * h.bufLen, (k + 1) * h.bufLen), vars, VAR_NAMES);
        if (t.IsOnTrack === undefined) t.IsOnTrack = true; // a file is written while the car is driven
        rec.update({ telemetry: t, session, sessionChanged: i + k === 0 }, clock(t.SessionTime));
      }
    }
    rec.restart(); // the last lap may still be waiting for its time
    return { laps, driver: String(car.UserName || ''), number: car.CarNumber == null ? '' : String(car.CarNumber) };
  } finally {
    await fh.close();
  }
}

/** A lap file of Apex Overlay: what its first line says, and the packed rest. Throws on anything else. */
async function lapFile(file) {
  const bytes = await fs.promises.readFile(file);
  const end = bytes.indexOf(10);
  if (end < 0) throw new Error('not a lap of Apex Overlay');
  let meta;
  try {
    meta = JSON.parse(bytes.toString('utf8', 0, end));
  } catch {
    throw new Error('not a lap of Apex Overlay');
  }
  const ok = meta && meta.version === VERSION && meta.track && meta.car && meta.session && meta.time > 0 && Number.isFinite(meta.at)
    && typeof meta.track.id === 'string' && typeof meta.car.id === 'string' && meta.track.length > 0;
  if (!ok) throw new Error('not a lap of Apex Overlay, or one of a newer version');
  const body = bytes.subarray(end + 1);
  const data = JSON.parse(await gunzip(body));
  if (!Array.isArray(data.time) || data.time.length < 2 || !Array.isArray(data.speed)) throw new Error('the lap in this file is damaged');
  return { meta, body };
}

/** One line of a table, with quoted cells. */
function cells(line) {
  const out = [];
  const pattern = /"((?:[^"]|"")*)"|([^,;\t]*)/y;
  let at = 0;
  while (at <= line.length) {
    pattern.lastIndex = at;
    const m = pattern.exec(line);
    out.push(m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2].trim());
    at = pattern.lastIndex + 1;
  }
  return out;
}

const COLUMNS = { // what a channel may be called in a table; the first one found is taken
  at: ['lapdistpct', 'lapdist', 'distance'], time: ['time', 'sessiontime', 'lapcurrentlaptime', 'laptime'], speed: ['speed'], throttle: ['throttle'], brake: ['brake'],
  steer: ['steeringwheelangle', 'steering', 'steer'], gear: ['gear'], lat: ['lat', 'latitude'], lon: ['lon', 'long', 'longitude'],
};

/**
 * A lap from a table with a row per moment and the names of the sim in its first line, as Garage 61 exports it.
 * Such a table does not say where it was driven or in what: `into` is a lap of that track and car. Units are
 * told by the numbers themselves: a pedal up to 1 is a fraction, a speed under 130 metres a second.
 */
function csvLap(text, into, name, at) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const head = cells(lines[0] || '').map((x) => x.toLowerCase().replace(/[^a-z]/g, ''));
  const col = Object.fromEntries(Object.entries(COLUMNS).map(([key, names]) => [key, names.map((n) => head.indexOf(n)).find((i) => i >= 0) ?? -1]));
  if (col.at < 0 || col.speed < 0) throw new Error('this table has no LapDistPct and Speed columns');
  const rows = lines.slice(1).map((l) => cells(l).map(Number));
  const read = (key, row, none = 0) => (col[key] >= 0 && Number.isFinite(row[col[key]]) ? row[col[key]] : none);
  const most = (key) => rows.reduce((m, row) => Math.max(m, Math.abs(read(key, row))), 0);
  const { length } = into.track;
  const along = most('at') > 1.5 ? length : 1; // metres, or a part of the lap
  const scale = { speed: most('speed') < 130 ? 3.6 : 1, throttle: most('throttle') <= 1.5 ? 100 : 1, brake: most('brake') <= 1.5 ? 100 : 1, steer: most('steer') <= 30 ? 180 / Math.PI : 1 };
  const here = col.lat >= 0 && col.lon >= 0;
  const [lat0, lon0] = here && rows.length ? [read('lat', rows[0]), read('lon', rows[0])] : [0, 0];
  const samples = [];
  rows.forEach((row, i) => {
    const pct = read('at', row, NaN) / along;
    if (!(pct >= 0 && pct <= 1.001) || (samples.length && pct <= samples[samples.length - 1].at)) return; // not on the lap, or standing
    samples.push({
      at: pct, time: col.time >= 0 ? read('time', row) : i * TICK, speed: read('speed', row) * scale.speed, throttle: read('throttle', row) * scale.throttle,
      brake: read('brake', row) * scale.brake, steer: read('steer', row) * scale.steer, gear: Math.round(read('gear', row)),
      x: (read('lon', row) - lon0) * 111320 * Math.cos((lat0 * Math.PI) / 180), y: (read('lat', row) - lat0) * 110540,
    });
  });
  if (samples.length < 100 || samples[0].at > 0.02 || samples[samples.length - 1].at < 0.98) throw new Error('this table is not one whole lap');
  // The line itself is between two rows, or a little before the first and after the last.
  const edge = (a, b, line) => ({ ...a, at: line, time: a.time + ((b.time - a.time) * (line - a.at)) / (b.at - a.at) });
  const whole = [edge(samples[0], samples[1], 0), ...samples.filter((x) => x.at > 0 && x.at < 1), edge(samples[samples.length - 2], samples[samples.length - 1], 1)];
  const sec = whole[whole.length - 1].time - whole[0].time;
  if (!(sec > 5 && sec < 3600)) throw new Error('this table is not one whole lap');
  const keys = Object.keys(CHANNELS).filter((key) => (key === 'x' || key === 'y' ? here : key === 'time' || key === 'speed' || col[key] >= 0));
  return {
    meta: {
      version: VERSION, at, lap: 1, time: +sec.toFixed(4), counted: true, pit: false, incidents: 0, fuel: null, temp: null,
      session: { at, type: 'Imported' }, track: into.track, car: into.car, driver: { name }, imported: true,
    },
    data: build(whole, length, sec, keys),
  };
}

/**
 * Puts the laps of `files` into `store`. `me`: your name in the sim, to know your own files; `into`: a lap of the
 * track and car now looked at, for tables. Resolves to { added, skipped, errors }: laps as in the list, how many
 * were here already, and why a file gave nothing.
 */
async function importFiles(files, store, { me = '', into = null } = {}) {
  const added = [];
  const errors = [];
  let skipped = 0;
  const keep = (lap) => (lap ? added.push(lap) : skipped++);
  for (const file of files) {
    try {
      const { size } = await fs.promises.stat(file);
      const kind = path.extname(file).toLowerCase();
      if (kind === '.ibt') {
        const { laps, driver, number } = await ibtLaps(file);
        if (!laps.length) throw new Error('no whole lap in it');
        const whose = driverOf(driver, me, { number });
        for (const { meta, data } of laps) {
          const full = { ...meta, by: driver || undefined, imported: true, ...(whose ? { driver: { ...whose, car: meta.car.name } } : {}) };
          keep(await store.put(full, await gzip(JSON.stringify(data))));
        }
      } else if (kind === '.lap') {
        if (size > MOST) throw new Error('too long for a lap');
        const { meta, body } = await lapFile(file);
        const whose = meta.driver || driverOf(meta.by || nameOf(file), me);
        const { driver: _, ...rest } = meta;
        keep(await store.put({ ...rest, imported: true, ...(whose ? { driver: whose } : {}) }, body));
      } else if (kind === '.csv') {
        if (size > MOST) throw new Error('too long for a lap');
        if (!into) throw new Error('a table does not say where it was driven: open a lap of that track and car first');
        const { mtimeMs } = await fs.promises.stat(file);
        const { meta, data } = csvLap(await fs.promises.readFile(file, 'utf8'), into, nameOf(file), Math.round(mtimeMs));
        keep(await store.put(meta, await gzip(JSON.stringify(data))));
      } else throw new Error('not a kind of file with laps in it');
    } catch (err) {
      errors.push(`${path.basename(file)}: ${err.message}`);
    }
  }
  return { added, skipped, errors };
}

module.exports = { importFiles, ibtLaps, lapFile, csvLap, LapStore };

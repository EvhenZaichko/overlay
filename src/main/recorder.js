'use strict';
// Saves what the sim tells, every variable of every frame, and reads it back in the shape LiveSource gives.
//
// A file is a chain of gzip members, so whatever was written before a crash can be read. Unpacked it is a chain
// of records: a type byte, the length of the body (uint32), the body.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const f = require('./irsdk-format');

const gzip = promisify(zlib.gzip);
const writeAt = promisify(fs.write);
const VARS = 1; // JSON { bufLen, vars }: how to read the rows that follow
const SESSION = 2; // the session info text, as it came
const ROW = 3; // tick (int32), clock of this PC in ms (double), the row XOR the one before: mostly zeros, so it packs well
const ROW_HEAD = 12;
const CHUNK = 1 << 20; // bytes packed at a time, a couple of seconds
const LIMIT = 3e9; // bytes in one file, in case a recording is forgotten
const SUFFIX = '.apexrec';

const two = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`;

class Recorder {
  /** `onFail`: called with the error after a recording had to stop by itself. */
  constructor(dir, onFail = () => {}) {
    this.dir = dir;
    this.onFail = onFail;
    this.on = false;
    this.limit = LIMIT;
    this.clear();
  }

  clear() {
    this.file = null;
    this.fd = null;
    this.vars = null;
    this.session = null;
    this.last = null;
    this.parts = [];
    this.size = 0; // of the parts
    this.queue = []; // chunks yet to be packed and written, in order
    this.packing = false;
    this.busy = null; // a write under way
    this.written = 0; // bytes, and so where the next chunk goes
  }

  start() {
    this.on = true; // the file is made with the first frame
  }

  /** `source`: a LiveSource that has just read a new frame. */
  add(source, now = Date.now()) {
    if (!this.on || !source.row || !source.vars) return;
    try {
      if (this.fd === null) this.open(now);
      if (source.vars !== this.vars) {
        this.vars = source.vars;
        this.last = Buffer.alloc(source.row.length);
        this.put(VARS, Buffer.from(JSON.stringify({ bufLen: source.row.length, vars: [...source.vars] })));
      }
      if (source.rawSession && source.rawSession !== this.session) {
        this.session = source.rawSession;
        const end = this.session.indexOf(0);
        this.put(SESSION, Buffer.from(end < 0 ? this.session : this.session.subarray(0, end)));
      }
      const body = Buffer.allocUnsafe(ROW_HEAD + source.row.length);
      body.writeInt32LE(source.lastTick, 0);
      body.writeDoubleLE(now, 4);
      for (let i = 0; i < source.row.length; i++) body[ROW_HEAD + i] = source.row[i] ^ this.last[i];
      source.row.copy(this.last);
      this.put(ROW, body);
      if (this.size >= CHUNK) this.flush();
      if (this.written > this.limit) throw new Error('the recording has grown too long');
    } catch (err) {
      this.fail(err);
    }
  }

  open(now) {
    fs.mkdirSync(this.dir, { recursive: true });
    this.file = path.join(this.dir, stamp(new Date(now)) + SUFFIX);
    this.fd = fs.openSync(this.file, 'wx');
  }

  put(type, body) {
    const head = Buffer.allocUnsafe(5);
    head.writeUInt8(type, 0);
    head.writeUInt32LE(body.length, 1);
    this.parts.push(head, body);
    this.size += head.length + body.length;
  }

  flush() {
    if (!this.size) return;
    this.queue.push(Buffer.concat(this.parts));
    this.parts = [];
    this.size = 0;
    if (!this.packing) this.pack();
  }

  /**
   * Packs and writes away from the main thread, which has overlays to feed: while the sim runs, the disk can
   * take most of a second for a single write.
   */
  async pack() {
    const { queue, fd } = this;
    this.packing = true;
    try {
      while (queue.length) {
        const data = await gzip(queue[0], { level: 1 });
        if (this.queue !== queue) return; // finished meanwhile
        this.busy = writeAll(fd, data, this.written);
        await this.busy;
        if (this.queue !== queue) return;
        this.busy = null;
        this.written += data.length;
        queue.shift();
      }
      this.packing = false;
    } catch (err) {
      if (this.queue === queue) this.fail(err);
    }
  }

  /** The sim has closed: this file is complete, and the next frame starts another. Returns its path. */
  finish() {
    const { file } = this;
    if (this.fd !== null) {
      try {
        if (this.size) this.queue.push(Buffer.concat(this.parts));
        // A chunk being written goes once more to the same place: there may be no time left to wait for it.
        for (const chunk of this.queue) {
          const data = zlib.gzipSync(chunk, { level: 1 });
          for (let done = 0; done < data.length;) done += fs.writeSync(this.fd, data, done, data.length - done, this.written + done);
          this.written += data.length;
        }
      } finally {
        const { fd, busy } = this;
        this.clear();
        // Not before that write is over: the number of a closed file may go to another one.
        if (busy) busy.catch(() => {}).then(() => fs.closeSync(fd));
        else fs.closeSync(fd);
      }
    }
    return file;
  }

  stop() {
    this.on = false;
    try {
      return this.finish();
    } catch (err) {
      this.onFail(err);
      return null;
    }
  }

  fail(err) {
    this.on = false;
    try { this.finish(); } catch { /* what was written stays */ }
    this.onFail(err);
  }
}

async function writeAll(fd, data, at) {
  for (let done = 0; done < data.length;) done += (await writeAt(fd, data, done, data.length - done, at + done)).bytesWritten;
}

/** Every frame of a recording as LiveSource.poll() gave it, with `tick` and `now`, the clock of the PC, added. */
async function* frames(file, names = null) {
  const unpacked = fs.createReadStream(file).pipe(zlib.createGunzip());
  let rest = Buffer.alloc(0);
  let vars = null;
  let row = null;
  let session = null;
  let sessionChanged = false;
  try {
    for await (const part of unpacked) {
      rest = rest.length ? Buffer.concat([rest, part]) : part;
      let at = 0;
      while (rest.length - at >= 5 && rest.length - at - 5 >= rest.readUInt32LE(at + 1)) {
        const type = rest.readUInt8(at);
        const body = rest.subarray(at + 5, at + 5 + rest.readUInt32LE(at + 1));
        at += 5 + body.length;
        if (type === VARS) {
          const head = JSON.parse(body);
          vars = new Map(head.vars);
          row = Buffer.alloc(head.bufLen);
        } else if (type === SESSION) {
          try {
            session = f.parseSessionInfo(body);
            sessionChanged = true;
          } catch { /* copied while the sim was writing it, and the next one is whole */ }
        } else if (type === ROW) {
          for (let i = 0; i < row.length; i++) row[i] ^= body[ROW_HEAD + i];
          yield { fresh: true, telemetry: f.readRow(row, vars, names), session, sessionChanged, tick: body.readInt32LE(0), now: body.readDoubleLE(4) };
          sessionChanged = false;
        }
      }
      rest = rest.subarray(at);
    }
  } catch (err) {
    if (err.code !== 'Z_BUF_ERROR') throw err; // cut short: everything up to there has been given
  }
}

module.exports = { Recorder, frames, stamp, SUFFIX };

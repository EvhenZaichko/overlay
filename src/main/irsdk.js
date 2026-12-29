'use strict';
// Live reader for the iRacing shared memory (the official, read-only SDK).
const koffi = require('koffi');
const f = require('./irsdk-format');

const kernel32 = koffi.load('kernel32.dll');
const OpenFileMappingW = kernel32.func('uintptr_t __stdcall OpenFileMappingW(uint32_t access, bool inherit, str16 name)');
const MapViewOfFile = kernel32.func('uintptr_t __stdcall MapViewOfFile(uintptr_t map, uint32_t access, uint32_t offHigh, uint32_t offLow, uintptr_t bytes)');
const UnmapViewOfFile = kernel32.func('bool __stdcall UnmapViewOfFile(uintptr_t addr)');
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(uintptr_t h)');
const RtlMoveMemory = kernel32.func('void __stdcall RtlMoveMemory(void *dst, uintptr_t src, uintptr_t len)');

const FILE_MAP_READ = 4;
const RETRY_MS = 1000;

class LiveSource {
  constructor({ mapName = 'Local\\IRSDKMemMapFileName', names = null } = {}) {
    this.mapName = mapName;
    this.names = names;
    this.map = 0;
    this.base = 0;
    this.nextTry = 0;
    this.head = Buffer.alloc(f.HEADER_SIZE);
    this.reset();
  }

  reset() {
    this.vars = null;
    this.varsKey = '';
    this.row = null;
    this.lastTick = -1;
    this.sessionUpdate = -1;
    this.sessionRetryAt = 0;
    this.session = null;
    this.rawSession = null; // the text `session` was read from
  }

  open() {
    this.map = Number(OpenFileMappingW(FILE_MAP_READ, false, this.mapName));
    if (!this.map) return false;
    this.base = Number(MapViewOfFile(this.map, FILE_MAP_READ, 0, 0, 0));
    if (!this.base) {
      this.close();
      return false;
    }
    return true;
  }

  close() {
    if (this.base) UnmapViewOfFile(this.base);
    if (this.map) CloseHandle(this.map);
    this.base = 0;
    this.map = 0;
    this.reset();
  }

  copy(dst, offset) {
    RtlMoveMemory(dst, this.base + offset, dst.length);
  }

  header() {
    this.copy(this.head, 0);
    return f.parseHeader(this.head);
  }

  /**
   * Returns null while the sim is not running, otherwise
   * { fresh, telemetry, session, sessionChanged }.
   */
  poll(now = Date.now()) {
    if (!this.base) {
      if (now < this.nextTry) return null;
      this.nextTry = now + RETRY_MS;
      if (!this.open()) return null;
    }
    const h = this.header();
    if (!(h.status & f.STATUS_CONNECTED) || h.numBuf < 1 || h.bufLen < 1) {
      // Our own handle would keep a dead mapping alive: let go and look again.
      this.close();
      this.nextTry = now + RETRY_MS;
      return null;
    }

    const varsKey = `${h.numVars}:${h.bufLen}:${h.varHeaderOffset}`;
    if (varsKey !== this.varsKey) {
      const b = Buffer.alloc(h.numVars * f.VAR_HEADER_SIZE);
      this.copy(b, h.varHeaderOffset);
      this.vars = f.parseVarHeaders(b, h.numVars);
      this.varsKey = varsKey;
      this.row = Buffer.alloc(h.bufLen);
      this.lastTick = -1;
    }

    let sessionChanged = false;
    if (h.sessionInfoUpdate !== this.sessionUpdate && now >= this.sessionRetryAt) {
      const b = Buffer.alloc(h.sessionInfoLen);
      this.copy(b, h.sessionInfoOffset);
      try {
        this.session = f.parseSessionInfo(b);
        this.rawSession = b;
        this.sessionUpdate = h.sessionInfoUpdate;
        sessionChanged = true;
      } catch (err) {
        // Possibly copied while the sim was writing it.
        this.sessionRetryAt = now + RETRY_MS;
        console.warn('Session info parse failed:', err.message);
      }
    }

    const telemetry = this.readLatest(h);
    return { fresh: telemetry !== null, telemetry, session: this.session, sessionChanged };
  }

  readLatest(h) {
    for (let attempt = 0; attempt < 3; attempt++) {
      let best = 0;
      for (let i = 1; i < h.bufs.length; i++) if (h.bufs[i].tick > h.bufs[best].tick) best = i;
      const { tick, offset } = h.bufs[best];
      if (tick === this.lastTick) return null;
      this.copy(this.row, offset);
      h = this.header();
      // The sim may have started to overwrite this buffer while we copied it.
      if (h.bufs[best].tick === tick) {
        this.lastTick = tick;
        return f.readRow(this.row, this.vars, this.names);
      }
    }
    return null;
  }
}

module.exports = { LiveSource };

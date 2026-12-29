'use strict';
// Binary layout of the iRacing SDK (irsdk_defines.h), shared by the live
// shared-memory reader and the .ibt file reader.
const yaml = require('js-yaml');

const HEADER_SIZE = 112;
const VAR_HEADER_SIZE = 144;
const STATUS_CONNECTED = 1;

// irsdk_VarType: char, bool, int, bitField, float, double
const TYPES = [
  { size: 1, read: (b, o) => b.readUInt8(o) },
  { size: 1, read: (b, o) => b.readUInt8(o) !== 0 },
  { size: 4, read: (b, o) => b.readInt32LE(o) },
  { size: 4, read: (b, o) => b.readUInt32LE(o) },
  { size: 4, read: (b, o) => b.readFloatLE(o) },
  { size: 8, read: (b, o) => b.readDoubleLE(o) },
];

function parseHeader(b) {
  const h = {
    ver: b.readInt32LE(0),
    status: b.readInt32LE(4),
    tickRate: b.readInt32LE(8),
    sessionInfoUpdate: b.readInt32LE(12),
    sessionInfoLen: b.readInt32LE(16),
    sessionInfoOffset: b.readInt32LE(20),
    numVars: b.readInt32LE(24),
    varHeaderOffset: b.readInt32LE(28),
    numBuf: b.readInt32LE(32),
    bufLen: b.readInt32LE(36),
    bufs: [],
  };
  for (let i = 0; i < Math.min(h.numBuf, 4); i++) {
    h.bufs.push({ tick: b.readInt32LE(48 + i * 16), offset: b.readInt32LE(52 + i * 16) });
  }
  return h;
}

function cString(b, start, len) {
  let end = start;
  while (end < start + len && b[end] !== 0) end++;
  return b.toString('latin1', start, end);
}

function parseVarHeaders(b, numVars) {
  const vars = new Map();
  for (let i = 0; i < numVars; i++) {
    const o = i * VAR_HEADER_SIZE;
    vars.set(cString(b, o + 16, 32), {
      type: b.readInt32LE(o),
      offset: b.readInt32LE(o + 4),
      count: b.readInt32LE(o + 8),
      desc: cString(b, o + 48, 64),
      unit: cString(b, o + 112, 32),
    });
  }
  return vars;
}

/** Decode one telemetry row. `names` limits the work to variables we use. */
function readRow(row, vars, names) {
  const out = {};
  for (const name of names || vars.keys()) {
    const v = vars.get(name);
    if (!v) continue;
    const t = TYPES[v.type];
    if (v.count === 1) {
      out[name] = t.read(row, v.offset);
    } else {
      const arr = new Array(v.count);
      for (let i = 0; i < v.count; i++) arr[i] = t.read(row, v.offset + i * t.size);
      out[name] = arr;
    }
  }
  return out;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
const cp1252 = new TextDecoder('windows-1252');

// iRacing writes either encoding, depending on irsdkUTF8SessionString in app.ini.
function decodeSessionBytes(buf) {
  let end = buf.indexOf(0);
  if (end < 0) end = buf.length;
  const bytes = buf.subarray(0, end);
  try {
    return utf8.decode(bytes);
  } catch {
    return cp1252.decode(bytes);
  }
}

// Free-text values are written unquoted, so names such as `@foo`, `[TAG] Bar`
// or `a: b` are invalid YAML. Quote them before parsing.
const FREE_TEXT = /^([ -]*(?:UserName|TeamName|AbbrevName|Initials|DriverSetupName|CarDesignStr|HelmetDesignStr|SuitDesignStr|CarNumberDesignStr|CarNumber|ClubName|DivisionName|CarScreenName|CarScreenNameShort|CarClassShortName|TrackDisplayName|TrackDisplayShortName|TrackConfigName|TrackCity)):[ \t]*(.*?)[ \t]*\r?$/gm;

function parseSessionInfo(buf) {
  const text = decodeSessionBytes(buf).replace(FREE_TEXT, (_, key, value) => {
    const quoted = value.length > 1 && value.startsWith('"') && value.endsWith('"');
    const inner = quoted ? value.slice(1, -1) : value;
    return `${key}: '${inner.replace(/'/g, "''")}'`;
  });
  return yaml.load(text, { json: true });
}

module.exports = {
  HEADER_SIZE, VAR_HEADER_SIZE, STATUS_CONNECTED, TYPES,
  parseHeader, parseVarHeaders, readRow, parseSessionInfo,
};

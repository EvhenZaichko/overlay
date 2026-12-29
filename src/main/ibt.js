'use strict';
// Reader for iRacing .ibt telemetry files. Used by tests to check the parser
// and the lap/fuel/track logic against a real recording.
const fs = require('fs');
const f = require('./irsdk-format');

function openIbt(path) {
  const file = fs.readFileSync(path);
  const header = f.parseHeader(file);
  const vars = f.parseVarHeaders(
    file.subarray(header.varHeaderOffset, header.varHeaderOffset + header.numVars * f.VAR_HEADER_SIZE),
    header.numVars,
  );
  const session = f.parseSessionInfo(
    file.subarray(header.sessionInfoOffset, header.sessionInfoOffset + header.sessionInfoLen),
  );
  const start = header.bufs[0].offset;
  const count = Math.floor((file.length - start) / header.bufLen);
  return {
    header, vars, session, count,
    row(i, names) {
      const o = start + i * header.bufLen;
      return f.readRow(file.subarray(o, o + header.bufLen), vars, names);
    },
  };
}

module.exports = { openIbt };

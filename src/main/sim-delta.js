'use strict';
// The scale of iRacing's own delta bar: seconds from the middle to the end, set in its app.ini.
const fs = require('fs');

const USUAL = { road: 2, oval: 0.5 }; // what the sim starts with

function parseRange(ini) {
  const read = (key, usual) => {
    const m = new RegExp(`^\\s*${key}\\s*=\\s*([\\d.]+)`, 'mi').exec(ini);
    const v = m ? Number(m[1]) : NaN;
    return v >= 0.1 && v <= 20 ? v : usual;
  };
  return { road: read('deltaBarRangeRoad', USUAL.road), oval: read('deltaBarRangeOval', USUAL.oval) };
}

/** Gives the current scale; looks at the file at most every 2 s and reads it only when it changed. */
function rangeReader(file) {
  let range = USUAL;
  let next = 0;
  let seen = null;
  return (now) => {
    if (now < next) return range;
    next = now + 2000;
    try {
      const { mtimeMs } = fs.statSync(file);
      if (mtimeMs !== seen) {
        range = parseRange(fs.readFileSync(file, 'latin1'));
        seen = mtimeMs;
      }
    } catch { /* iRacing not installed here, or it is writing the file: keep the last scale */ }
    return range;
  };
}

module.exports = { parseRange, rangeReader };

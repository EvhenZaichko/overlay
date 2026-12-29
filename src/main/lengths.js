'use strict';
// Metres from the nose of a car to its tail. The telemetry does not tell, so they are listed here; first match wins.

const LENGTHS = [
  // From the "Tech Specs" page of iRacing's own manuals: iracing.com/resources/user-manuals
  [/formula ?lights/, 4.93], [/super ?formula|sf23/, 5.23], [/\bir-?01\b/, 4.55], [/\bir-?18\b/, 5.0],
  [/\bw1[23]\b/, 5.7], [/\bf4\b/, 4.47], [/formula vee/, 3.43],
  [/499p|valkyrie|m hybrid|\b963\b|arx-?06|v-series/, 5.1], [/p217|lmp2/, 4.75], [/p320|lmp3/, 4.61],
  [/m4.*gt3/, 5.01], [/mustang gt3/, 4.97], [/nsx/, 4.8], [/amg gt3/, 4.71], [/720s/, 4.66], [/ford gt-?r/, 4.64],
  [/488 gt3/, 4.63], [/z06/, 4.63], [/911 gt3 r\b/, 4.62], [/r8 lms/, 4.6], [/296 challenge/, 4.6], [/296/, 4.57],
  [/hurac/, 4.55], [/vantage gt3/, 4.55], [/mp4-12c/, 4.52],
  [/g82|m4 gt4 evo/, 4.86], [/m4.*gt4/, 4.75], [/amg gt4/, 4.62], [/570s/, 4.61], [/vantage gt4/, 4.52], [/cayman/, 4.46],
  [/m8 ?gte/, 4.98], [/911.*cup/, 4.6], [/mission r/, 4.33],
  [/elantra/, 4.71], [/veloster/, 4.6], [/rs ?3 lms/, 4.59], [/civic/, 4.55],
  [/m2 cs/, 4.46], [/gr86/, 4.26], [/mx-?5/, 3.91], [/supercars.*gen ?3/, 4.88],
  [/'34 coupe/, 3.16], [/cross ?car/, 2.55], [/micro sprint/, 2.87], [/mini stock/, 4.52], [/\bsrx\b/, 4.83],
  [/street ?stock/, 5.21], [/late model stock/, 5.05], [/gen ?4\b/, 5.16], [/nascar truck/, 4.88],
  [/o'?reilly|xfinity/, 4.95], [/\barca\b/, 4.93], [/nascar/, 4.9], [/big block|358/, 4.72],
  // There is no manual for these, so only about as long.
  [/dallara f3\b/, 4.35], [/sprint car/, 3.05], [/mp4-30/, 5.2], [/dw-?12|indycar/, 5.0], [/fw31/, 4.8],
  [/caterham/, 3.3], [/lotus 49/, 4.0], [/radical/, 4.1], [/clio/, 4.05], [/solstice/, 4.0], [/fiesta/, 3.96],
];
const USUAL = 4.7; // the rest are about as long as a GT3

/** `names`: what the sim calls the car, the best name first. */
function lengthOf(...names) {
  for (const name of names) {
    const s = String(name || '').toLowerCase();
    const found = LENGTHS.find(([car]) => car.test(s));
    if (found) return found[1];
  }
  return USUAL;
}

module.exports = { lengthOf };

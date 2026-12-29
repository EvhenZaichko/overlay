'use strict';
// The monitors as they stand on the desk. Three joined into one picture (NVIDIA Surround, AMD Eyefinity)
// are a single display to Windows, so that one is taken apart again.

const SHAPES = [16 / 9, 16 / 10, 64 / 27, 43 / 18, 12 / 5, 32 / 9, 4 / 3, 5 / 4];
const WIDEST = 3.7; // width to height; a single 32:9 monitor has 3.56, three small 5:4 ones 3.75

function takeApart(b) {
  if (b.width / b.height < WIDEST) return [b];
  // What is left over from three of a known shape is hidden behind the bezels between them.
  let one = Math.round(b.width / 3);
  let least = b.width * 0.08;
  for (const shape of SHAPES) {
    const w = Math.round(b.height * shape);
    const rest = b.width - 3 * w;
    if (rest >= -3 && rest < least) [one, least] = [w, rest];
  }
  const step = (b.width - one) / 2;
  return [0, 1, 2].map((i) => ({ x: b.x + Math.round(i * step), y: b.y, width: one, height: b.height }));
}

const across = (a, b) => a.x - b.x || a.y - b.y;

/**
 * Left to right, one of them `main`: where overlays go at first, and where their saved places are counted from.
 * `choice` is a number in that order, or 'auto': the main display of Windows, or the middle one of three joined.
 */
function monitors(displays, primary, choice = 'auto') {
  const home = takeApart(primary);
  const middle = home[Math.floor(home.length / 2)];
  const all = displays.flatMap(takeApart).sort(across);
  const same = (m) => m.x === middle.x && m.y === middle.y;
  const main = all[choice] || all.find(same) || all[0];
  return all.map((m) => ({ x: m.x, y: m.y, width: m.width, height: m.height, main: m === main }));
}

const shared = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/** The monitor most of `r` is on; the main one if it is on none. */
function monitorOf(all, r) {
  let best = all.find((m) => m.main);
  for (const m of all) if (shared(m, r) > shared(best, r)) best = m;
  return best;
}

/** The same place on another monitor: what was at an edge or in the middle still is. */
function carry(r, from, to) {
  const along = (at, size, a, full, b, next) => {
    const room = full - size;
    return Math.round(b + (room > 0 ? ((at - a) / room) * (next - size) : 0));
  };
  return { ...r, x: along(r.x, r.width, from.x, from.width, to.x, to.width), y: along(r.y, r.height, from.y, from.height, to.y, to.height) };
}

module.exports = { monitors, monitorOf, carry };

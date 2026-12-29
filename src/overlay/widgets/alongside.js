// Which car is on which side, and how much of a bar it fills.
export const CAR = 4.7; // metres
const NEAR = 10; // between the middles of two cars; the sim may still call one this far ahead or behind beside us
const SPARE = 0.5; // metres of air a car needs from our nose or tail to count as gone; asked for by the user
const KEEP = 1; // seconds a car keeps its side without the sim saying so
const ROOM = 2; // cars on a side

/**
 * The sim says how many cars are on the left and on the right (two at most), but not which ones. A car that
 * overlaps with ours lengthways cannot be in front of us or behind, so such cars are taken first, then the
 * nearest. A car stays on the side it was on: that tells two cars apart when both sides fill.
 *
 * An empty side has to mean that there is room, so whatever is in doubt counts as somebody being there.
 */
export function sideKeeper() {
  let known = new Map(); // car -> { side, at }: when the sim last had it there
  return ({ left, right, cars, length = CAR, time = 0 }) => {
    const free = { left, right };
    const found = { left: [], right: [] };
    const sideOf = (c) => (known.get(c.idx) || {}).side;
    const overlaps = (c) => insets(c.m, length, c.length) !== null;
    for (const [idx, { at }] of known) if (Math.abs(time - at) >= KEEP) known.delete(idx);

    const rank = (c) => (c.pit ? 6 : 0) + (overlaps(c) ? 0 : 3) + (!sideOf(c) ? 1 : free[sideOf(c)] > 0 ? 0 : 2);
    const called = cars.filter((c) => Math.abs(c.m) < NEAR)
      .sort((a, b) => rank(a) - rank(b) || Math.abs(a.m) - Math.abs(b.m))
      .slice(0, left + right);
    const put = (c, side) => {
      found[side].push(c);
      free[side]--;
      known.set(c.idx, { side, at: time });
    };
    const rest = called.filter((c) => {
      if (!(free[sideOf(c)] > 0)) return true;
      put(c, sideOf(c));
      return false;
    });
    if (free.left > 0 && free.right > 0) {
      // Both sides filled at once: no telling who is where, so each side shows them all.
      found.left.push(...rest);
      found.right.push(...rest);
    } else for (const c of rest) put(c, free.left > 0 ? 'left' : 'right');

    // The sim wavers when a car is about as far to the side as it looks. Still next to us, it has not gone.
    for (const c of cars) {
      const side = sideOf(c);
      if (side && !c.pit && fill(c.m, length, c.length) && !called.includes(c) && found[side].length < ROOM) found[side].push(c);
    }
    // Somebody is there, but not in the data. Not so if the sim just has yet to let go of a car that drove off.
    for (const [side, count] of [['left', left], ['right', right]]) {
      const leaving = cars.some((c) => sideOf(c) === side && !found[side].includes(c));
      if (found[side].length < count && !leaving) found[side].push({ idx: 'unseen', m: 0 });
    }
    return found;
  };
}

/** The fill of a bar: as `insets`, but for a car that is longer at both ends by what there is to spare. */
export function fill(m, length, other = length) {
  return insets(m, length, other + 2 * SPARE);
}

/**
 * What stays empty of a bar above and below the fill, 0 to 1, for a car whose middle is `m` metres ahead of
 * ours. The rest is the part of our car, `length` metres long, that has the other beside it. null: none of it.
 */
export function insets(m, length, other = length) {
  const above = (length - other) / 2 - m;
  const below = (length - other) / 2 + m;
  if (above >= length || below >= length) return null;
  return [Math.max(0, above) / length, Math.max(0, below) / length];
}

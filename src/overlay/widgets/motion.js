// Movement for driver tables: a row belongs to a car, so it can travel with it.
const MOVE = { duration: 350, easing: 'cubic-bezier(.3, 0, .2, 1)' };
const HOLD = 600; // cars side by side swap places back and forth: wait before showing it

/** Returns a function giving each car id the row it had before, or a spare one. */
export function rowKeeper(rows) {
  let held = new Map();
  return (ids) => {
    const next = new Map();
    for (const id of ids) if (id !== null && held.has(id)) next.set(id, held.get(id));
    const taken = new Set(next.values());
    const spare = rows.filter((r) => !taken.has(r));
    const out = ids.map((id) => {
      if (id === null) return spare.pop();
      if (!next.has(id)) next.set(id, spare.shift());
      return next.get(id);
    });
    held = next;
    return out;
  };
}

const shift = (e) => (e.getAnimations().length ? new DOMMatrix(getComputedStyle(e).transform).m42 : 0);

/** Put `children` into `box`; those already there glide from where they are seen now. */
export function arrange(box, children, animate) {
  if (children.length === box.children.length && children.every((c, i) => c === box.children[i])) return;
  const seen = new Map(animate ? [...box.children].map((c) => [c, c.offsetTop + shift(c)]) : []);
  box.replaceChildren(...children);
  if (!seen.size) return;
  const tops = children.map((c) => c.offsetTop);
  children.forEach((c, i) => {
    const by = seen.has(c) ? seen.get(c) - tops[i] : 0;
    if (!seen.has(c)) c.animate([{ opacity: 0 }, { opacity: 1 }], MOVE);
    else if (Math.abs(by) > 0.5) {
      for (const a of c.getAnimations()) if (a.id === 'move') a.cancel();
      c.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { ...MOVE, id: 'move' });
    }
  });
}

/** A new record: the digits blink between the colour of the row and their own. */
export function flash(e) {
  e.animate([{ color: 'inherit' }, {}], { duration: 500, iterations: 3, id: 'flash' });
}

const ROLL = { up: { color: '#0f9d2c', from: 1 }, down: { color: '#d8232a', from: -1 } };

/**
 * Places won or lost: the block lights up green or red and the number rolls over, upwards for a place won.
 * `was` is a copy of what the block held, its first child what it holds now.
 */
export function roll(block, was, way) {
  const { color, from } = ROLL[way];
  const now = block.firstChild;
  for (const old of [...block.children].slice(1)) old.remove();
  for (const a of block.getAnimations({ subtree: true })) a.cancel();
  was.classList.add('was');
  block.append(was);
  const turn = { duration: 420, easing: 'cubic-bezier(.3, 0, .2, 1)', id: 'roll' };
  now.animate([{ transform: `translateY(${from * 110}%)` }, { transform: 'none' }], turn);
  was.animate([{ transform: 'none' }, { transform: `translateY(${from * -110}%)` }], { ...turn, fill: 'forwards' }).onfinish = () => was.remove();
  // No last frame: from the colour it goes back to whatever the block looks like.
  const lit = { backgroundColor: color, color: '#fff' };
  block.animate([{ ...lit, offset: 0 }, { ...lit, offset: 0.65 }], { duration: 2000, id: 'roll' });
  block.animate([{ transform: 'none' }, { transform: 'scale(1.2)', offset: 0.35 }, { transform: 'none' }], { duration: 600, easing: 'ease-out', id: 'roll' });
}

/** Tells 'up' or 'down' once a car has kept its new place for a moment. */
export function placeWatcher(hold = HOLD) {
  const cars = new Map();
  const watch = (id, pos, now) => {
    const c = cars.get(id);
    if (!c) cars.set(id, { pos, next: pos, since: now });
    else if (pos !== c.next) {
      c.next = pos;
      c.since = now;
    } else if (pos !== c.pos && now - c.since >= hold) {
      const way = pos < c.pos ? 'up' : 'down';
      c.pos = pos;
      return way;
    }
    return null;
  };
  watch.clear = () => cars.clear();
  watch.kept = (id) => cars.get(id).pos; // the place last told
  return watch;
}

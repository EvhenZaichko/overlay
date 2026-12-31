'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const load = import('../src/manager/compare.js');
const within = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** A lap of `tops` and `lows` km/h in turn, straight lines between them, 100 m each. */
const speedOf = (points) => Float32Array.from({ length: (points.length - 1) * 100 + 1 }, (_, i) => {
  const k = Math.min(points.length - 2, Math.floor(i / 100));
  return points[k] + ((points[k + 1] - points[k]) * (i - k * 100)) / 100;
});

/** A lap over `parts` of [metres, degrees to the left], driven slower where it bends; closed, whatever they are. */
function wayOf(parts, seed = 1) {
  const [x, y, speed] = [[0], [0], [200]];
  let heading = 0;
  const shake = () => { // the hands of a driver, up to 1.5 degrees either way
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647 - 0.5) * 0.05;
  };
  for (const [metres, degrees] of parts) {
    for (let i = 0; i < metres; i++) {
      heading += (degrees * Math.PI) / 180 / metres;
      const at = heading + shake();
      x.push(x.at(-1) + Math.cos(at));
      y.push(y.at(-1) + Math.sin(at));
      speed.push(degrees ? 200 - 100 * Math.sin((Math.PI * i) / metres) : 200 + (40 * i) / metres);
    }
  }
  const n = x.length - 1;
  return { x: x.map((v, i) => v - (x[n] * i) / n), y: y.map((v, i) => v - (y[n] * i) / n), speed };
}
const places = (found, lap) => found.map((c) => Math.round(c.at * (lap.x.length - 1)));
const near = (got, want, by) => got.length === want.length && got.every((v, i) => Math.abs(v - want[i]) <= by);
const ROAD = [[300, 0], [100, -90], [200, 0], [60, 20], [60, -18], [300, 0], [80, -150], [500, 0], [120, 100], [40, 0], [120, -170], [700, 0], [100, -60]];

test('there are as many corners as the sim says, where the track bends', async () => {
  const { corners } = await load;
  const laps = [1, 2, 3, 4].map((seed) => wayOf(ROAD, seed));
  for (const a of laps) {
    for (const b of laps) {
      const six = corners([a, b], 6);
      assert.ok(near(places(six, a), [350, 620, 1060, 1680, 1840, 2630], 45), `a quick left and right are one: ${places(six, a)}`);
      assert.ok(near(places(corners([a, b], 7), a), [350, 590, 650, 1060, 1680, 1840, 2630], 45), 'or two, if the sim says so');
      assert.equal(corners([a, b], 5).length, 5);
    }
  }
  assert.equal(corners([laps[0], laps[1]]).length, 7, 'every clear bend while the number is not known');
});

test('together the corners are the whole lap, each from where the car is fastest before it', async () => {
  const { corners } = await load;
  const lap = wayOf(ROAD);
  const found = corners([lap], 6);
  assert.deepEqual(found.map((c) => c.n), [1, 2, 3, 4, 5, 6]);
  assert.equal(found[0].from, 0);
  assert.equal(found.at(-1).to, 1);
  found.slice(1).forEach((c, i) => assert.equal(c.from, found[i].to, 'no gap between them'));
  for (const c of found) assert.ok(c.from <= c.bend[0] && c.bend[0] <= c.at && c.at <= c.bend[1] && c.bend[1] <= c.to, JSON.stringify(c));
  assert.ok(Math.abs(found[2].from * 2680 - 1020) < 15, 'the end of the straight before it');
});

test('an oval has four corners though it bends but twice, and its dogleg is none', async () => {
  const { corners } = await load;
  const oval = wayOf([[400, 0], [600, 180], [800, 0], [600, 180], [400, 0]]);
  assert.ok(near(places(corners([oval], 4), oval), [550, 850, 1950, 2250], 60), String(places(corners([oval], 4), oval)));
  const dogleg = wayOf([[60, 15], [400, 0], [600, 165], [800, 0], [600, 165], [340, 0], [60, 15]]);
  assert.ok(near(places(corners([dogleg], 4), dogleg), [610, 910, 2010, 2310], 60), String(places(corners([dogleg], 4), dogleg)));
});

test('no corners where there is nothing to find them in, and a long lap is quick to look through', async () => {
  const { corners } = await load;
  assert.deepEqual(corners([{ x: [0, 1, 0], y: [0, 0, 0], speed: [1, 1, 1] }], 4), []);
  const still = new Float32Array(3000);
  assert.deepEqual(corners([{ x: still, y: still, speed: still }], 0).length <= 1, true);
  const long = wayOf(Array.from({ length: 160 }, (_, i) => [156, i % 2 ? 0 : i % 4 ? 62 : -53]));
  // The time this takes of the processor, not of the clock: other tests run at the same moment.
  const start = process.cpuUsage();
  assert.equal(corners([long, long], 80).length, 80);
  const took = process.cpuUsage(start).user / 1000;
  // About 0.6 s alone and 1.1 s among the other tests on this PC; a busy one may take more. Many times that is a fault.
  assert.ok(took < 5000, `${took} ms`);
  assert.equal(corners([long, wayOf(ROAD)], 80).length, 80, 'a lap measured with another length is left out');
});

test('time won in the corners adds up to the difference of the laps', async () => {
  const { corners, gapOf, read } = await load;
  const speed = speedOf([150, 200, 80, 180, 120, 210, 160]);
  const timeOf = (k) => {
    let t = 0;
    return speed.map((v, i) => (i ? (t += 3.6 / (v * (i > 300 ? k : 1))) : 0));
  };
  const gap = gapOf(timeOf(1), timeOf(1.02));
  const { x, y } = wayOf([[150, 0], [100, 180], [100, 0], [100, 180], [150, 0]]);
  const parts = corners([{ x, y, speed }]).map((c) => read(gap, c.to) - read(gap, c.from));
  assert.equal(parts.length, 2);
  assert.ok(Math.abs(parts.reduce((p, q) => p + q) - gap.at(-1)) < 1e-4);
  assert.ok(gap.at(-1) < 0, 'B is faster');
  assert.ok(Math.abs(parts[0]) < 1e-4 && parts[1] < 0);
});

test('the gap of laps measured with another length is taken by the place on the track', async () => {
  const { gapOf } = await load;
  const a = Float32Array.from({ length: 1001 }, (_, i) => i / 10);
  const b = Float32Array.from({ length: 501 }, (_, i) => i / 5 + 0);
  assert.ok(gapOf(a, b).every((v) => Math.abs(v) < 1e-4));
});

test('differences: whose colour, and how they are written', async () => {
  const { faster, signed, plain } = await load;
  assert.deepEqual([faster(0.2), faster(-0.2), faster(0.0001), faster(0.004, 0.005)], ['a', 'b', '', '']);
  assert.deepEqual([signed(0.2374), signed(-0.386), signed(-0.0001), signed(0), signed(-2.4, 0)], ['+0.237', '−0.386', '+0.000', '+0.000', '−2']);
  assert.equal(plain(-12.34, 1), '−12.3');
});

test('scales are marked with round numbers', async () => {
  const { marksFor } = await load;
  assert.deepEqual(marksFor(63, 178, 5).marks, [100, 150]);
  assert.deepEqual(marksFor(-0.38, 0.25, 4).marks.map((v) => +v.toFixed(3)), [-0.2, 0, 0.2]);
  for (const [lo, hi, n] of [[0, 3655, 9], [1000, 1040, 10], [0, 25378, 6], [-133, 101, 3], [2, 4, 1.6]]) {
    const { marks, step } = marksFor(lo, hi, n);
    assert.ok(marks.length <= n + 1 && marks.every((v) => v >= lo - step * 1e-6 && v <= hi + step * 1e-6), `${lo} to ${hi}`);
    assert.ok(marks.every((v) => !Object.is(v, -0)), 'zero has no minus');
  }
});

test('graphs share the room, none too low to be read', async () => {
  const { share } = await load;
  const parts = [{ weight: 3, min: 78 }, { weight: 1.8, min: 46 }, { weight: 1, min: 41 }, { weight: 1, min: 41 }];
  const sum = (room) => [...share(parts, room).values()].reduce((x, y) => x + y, 0);
  for (const room of [206, 230, 300, 500, 1200]) {
    const got = share(parts, room);
    for (const p of parts) assert.ok(got.get(p) >= p.min, `${room}: ${got.get(p)}`);
    assert.ok(sum(room) <= room && sum(room) > room - parts.length, `${sum(room)} of ${room}`);
  }
  assert.equal(sum(50), 206, 'then the page scrolls');
  assert.equal(share([], 500).size, 0);
  const [first, second] = share(parts, 1200).values();
  assert.ok(first > second);
});

test('the best lap is proposed against the latest, a choice is kept while its lap is there', async () => {
  const { propose } = await load;
  const lap = (id, time, o = {}) => ({ id, at: Number(id), time, counted: true, pit: false, ...o });
  const laps = [lap('5', 95, { pit: true }), lap('4', 91), lap('3', 90), lap('2', 92), lap('1', 89, { counted: false })];
  assert.deepEqual(propose(laps), { a: '3', b: '4' });
  assert.deepEqual(propose(laps.filter((l) => l.id !== '4')), { a: '3', b: '2' }, 'the best is the latest: the one before');
  assert.deepEqual(propose(laps, { a: '2', b: 'gone' }), { a: '2', b: '4' });
  assert.deepEqual(propose(laps, { a: 'gone', b: '3' }), { a: '4', b: '3' }, 'never a lap against itself');
  assert.deepEqual(propose([laps[0]]), { a: '5', b: null });
  assert.deepEqual(propose([laps[0]], { a: 'gone', b: '5' }), { a: '5', b: null }, 'the last one is A');
  assert.deepEqual(propose([laps[0], laps[4]]), { a: '1', b: '5' }, 'odd laps where there are no others');
  assert.deepEqual(propose([]), { a: null, b: null });
});

test('the slowest place is looked for only in the part asked for', async () => {
  const { lowest } = await load;
  const speed = speedOf([200, 80, 180, 120, 210]);
  assert.deepEqual(lowest(speed, 0, 1), { at: 0.25, value: 80 });
  assert.deepEqual(lowest(speed, 0.5, 1), { at: 0.75, value: 120 });
});

test('the page has every element its scripts ask for', () => {
  const dir = path.join(__dirname, '../src/manager');
  const html = fs.readFileSync(path.join(dir, 'manager.html'), 'utf8');
  for (const name of ['telemetry.js', 'graphs.js', 'track-map.js', 'manager.js']) {
    const code = fs.readFileSync(path.join(dir, name), 'utf8');
    for (const [, id] of code.matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(html.includes(`id="${id}"`), `${name}: #${id}`);
  }
});

// A track of 2400 m: two straights and two half circles of 100 m, driven anticlockwise along its middle.
const middle = (m) => {
  const [straight, bend] = [886, Math.PI * 100];
  if (m < straight) return { x: m, y: 0, u: [1, 0] };
  if (m < straight + bend) { const t = (m - straight) / 100; return { x: straight + 100 * Math.sin(t), y: 100 - 100 * Math.cos(t), u: [Math.cos(t), Math.sin(t)] }; }
  if (m < 2 * straight + bend) return { x: straight - (m - straight - bend), y: 200, u: [-1, 0] };
  const t = (m - 2 * straight - bend) / 100;
  return { x: -100 * Math.sin(t), y: 100 + 100 * Math.cos(t), u: [-Math.cos(t), -Math.sin(t)] };
};
const length = 2 * 886 + 2 * Math.PI * 100;
/** A lap of it that goes `left(place)` metres to the left of the middle, as the program stores one. */
const lap = (left, n = Math.round(length) + 1) => {
  const [x, y] = [new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) {
    const p = middle((i / (n - 1)) * length * 0.999999);
    const off = left(i / (n - 1));
    [x[i], y[i]] = [p.x - p.u[1] * off, p.y + p.u[0] * off];
  }
  // It begins at nought and is made to end there, as a way worked out from the speed is.
  const [x0, y0, dx, dy] = [x[0], y[0], x[n - 1] - x[0], y[n - 1] - y[0]];
  for (let i = 0; i < n; i++) [x[i], y[i]] = [x[i] - x0 - (dx * i) / (n - 1), y[i] - y0 - (dy * i) / (n - 1)];
  return { x, y };
};

test('the lines of two laps are laid upon each other, whatever each lap took for its beginning', async () => {
  const { lineOf } = await load;
  const a = lap((at) => 2 * Math.sin(at * 9)); // it begins the lap 0 m from the middle and ends it 0.8 m to the left
  const wide = (at) => -3 + 2.5 * Math.cos(at * 23) + (at > 0.3 && at < 0.36 ? 4 : 0);
  const b = lap(wide);
  const line = lineOf(a, b);
  assert.ok(line.fit < 0.15, `left over ${line.fit}`);
  let worst = 0;
  for (let i = 5; i < a.x.length - 5; i++) worst = Math.max(worst, Math.abs(line.beside[i] - (wide(i / (a.x.length - 1)) - 2 * Math.sin((i / (a.x.length - 1)) * 9))));
  assert.ok(worst < 0.25, `the metres beside each other are off by up to ${worst}`);
  assert.ok(line.beside[Math.round(0.33 * (a.x.length - 1))] > 0 && line.beside[Math.round(0.6 * (a.x.length - 1))] < 0, 'to the left is positive');

  // The same lap twice lies on itself; a track measured anew gives laps of another length.
  const same = lineOf(a, a);
  assert.ok(same.fit < 1e-6 && same.beside.every((v) => Math.abs(v) < 1e-6));
  const longer = lineOf(a, lap(wide, a.x.length + 7));
  assert.equal(longer.beside.length, a.x.length);
  assert.ok(Math.abs(longer.beside[1200] - line.beside[1200]) < 0.2);
  // A lap of somebody else does not know its way; a way that never turns cannot be laid upon another.
  assert.equal(lineOf(a, { x: null, y: null }), null);
  assert.equal(lineOf(null, b), null);
  const straight = { x: Float32Array.from({ length: 500 }, (_, i) => i), y: new Float32Array(500) };
  assert.ok(lineOf(straight, straight).beside.every((v) => v === 0));
});

test('the ground under the lines is what the laps of a track have covered, a car wide', async () => {
  const { groundOf } = await load;
  const lines = [(at) => 2 * Math.sin(at * 9), (at) => -3 + 2.5 * Math.cos(at * 23), (at) => 4 * Math.sin(at * 14) ** 2, () => 1];
  const [base, ...others] = lines.map((left) => lap(left));
  const n = base.x.length;
  const ground = groundOf(base, others);
  assert.equal(ground.laps, 4);
  assert.equal(ground.left.length, n);
  // The leftmost and the rightmost of the four at each place, seen from the first, and 0.9 m more for half a car.
  let worst = 0;
  for (let i = 20; i < n - 20; i++) {
    const all = lines.map((left) => left(i / (n - 1)) - lines[0](i / (n - 1)));
    worst = Math.max(worst, Math.abs(ground.left[i] - 0.9 - Math.max(...all)), Math.abs(ground.right[i] + 0.9 - Math.min(...all)));
  }
  assert.ok(worst < 0.35, `the edges are off by up to ${worst} m`);
  // The same as places on the ground: as far from the lap as told, the left edge to its left.
  for (const i of [300, 1200, 1900]) {
    const [u, toLeft, toRight] = [[base.x[i + 3] - base.x[i - 3], base.y[i + 3] - base.y[i - 3]], ...['left', 'right'].map((k) => [ground.edges[k].x[i] - base.x[i], ground.edges[k].y[i] - base.y[i]])];
    assert.ok(Math.abs(Math.hypot(...toLeft) - ground.left[i]) < 0.3 && Math.abs(Math.hypot(...toRight) + ground.right[i]) < 0.3, `place ${i}`);
    assert.ok(u[0] * toLeft[1] - u[1] * toLeft[0] > 0 && u[0] * toRight[1] - u[1] * toRight[0] < 0, `sides at ${i}`);
  }
  assert.ok(ground.left.every((v) => v >= 0.9 - 1e-6) && ground.right.every((v) => v <= -0.9 + 1e-6), 'the lap itself is on it');
  // No lap ends where it began. Seen from the first, the middle of the ground is 0.25 m to its left at the line and
  // 1.02 m to its right a lap later: drawn to end 1.27 m to the left of its beginning, it has the ground go on there.
  const middleAt = (at) => (Math.max(...lines.map((left) => left(at))) + Math.min(...lines.map((left) => left(at)))) / 2 - lines[0](at);
  assert.ok(Math.abs(ground.open - (middleAt(0) - middleAt(1))) < 0.3 && Math.abs(ground.open - 1.27) < 0.3, `open by ${ground.open} m`);

  // One lap alone has a car's width of ground. A lap that left the track does not count: its line may leave the grey.
  const alone = groundOf(base, []);
  assert.equal(alone.laps, 1);
  assert.equal(alone.open, 0);
  assert.ok(alone.left.every((v) => Math.abs(v - 0.9) < 1e-6) && alone.right.every((v) => Math.abs(v + 0.9) < 1e-6));
  const off = groundOf(base, [others[1]], false);
  assert.equal(off.laps, 1);
  const far = Math.round(0.12 * (n - 1)); // the other lap is 4 m to the left of the middle here, this one 1.8 m
  assert.ok(off.right[far] > 0, `the ground ends ${off.right[far]} m to the left of a lap that is not on it`);
  assert.equal(groundOf(base, [], false), null, 'no lap tells where the ground is');

  // A lap that does not lie upon the others, such as one of another track, is left out, and so is one that does not know its way.
  const elsewhere = lap((at) => 60 * Math.sin(at * 40));
  assert.equal(groundOf(base, [...others, elsewhere, { x: null, y: null }]).laps, 4);
  assert.equal(groundOf({ x: null, y: null }, others), null);
});

test('the sides of a track are found from what the laps were on', async () => {
  const { roadWith, roadOn, widthOf } = await load;
  // The oval is 12 m wide: its sides are 6 m from the middle. Rumble strips lie along both sides of the first bend,
  // and along the inside of the second; beyond a side without one there is grass.
  const bend = (at, from, to) => within((Math.min(at - from, to - at) + 0.02) / 0.02, 0, 1); // 1 in it, 0 well out of it
  const [first, second] = [(at) => bend(at, 0.37, 0.5), (at) => bend(at, 0.87, 1.02) + bend(at, -0.02, 0)];
  const kerbs = { left: (at) => first(at) > 0 || second(at) > 0, right: (at) => first(at) > 0 };
  /** A lap that goes `left(at)` metres to the left of the middle, with what its car was on as the recorder keeps it. */
  const driven = (left) => {
    const { x, y } = lap(left);
    const n = x.length;
    const [under, kerb] = [new Array(n), new Array(n)];
    for (let i = 0; i < n; i++) {
      const [at, by] = [i / (n - 1), left(i / (n - 1))];
      const onKerb = (wheel) => (wheel >= 6 && wheel <= 7.5 && kerbs.left(at)) || (wheel <= -6 && wheel >= -7.5 && kerbs.right(at));
      kerb[i] = (onKerb(by + 0.8) ? 1 : 0) + (onKerb(by - 0.8) ? 2 : 0);
      under[i] = Math.abs(by) <= 6 ? 1 : onKerb(by) ? 11 : 115;
    }
    return { x, y, under, kerb };
  };
  const inside = (at) => 5.5 * (first(at) + second(at)); // its left wheels on the kerbs of both bends
  const wide = (at) => -5.5 * first(at) + 3 * second(at); // its right wheels on the outer kerb of the first
  const astray = (at) => 2 - 10 * bend(at, 0.6, 0.62); // in the grass on the right for 50 m of the back straight
  const [a, b, c] = [inside, wide, astray].map(driven);

  // The first lap gives the way all is told from, and where its own wheels were on a kerb: 0.8 m to its left.
  const one = roadWith(null, a);
  assert.deepEqual([one.laps, one.quiet, one.formed], [1, 0, false]);
  const n = one.x.length;
  const place = (at) => Math.round(at * (n - 1));
  assert.ok(Math.abs(one.left[place(0.43)] - 0.8) < 1e-6 && Number.isNaN(one.left[place(0.2)]) && one.right.every(Number.isNaN));
  // How wide the track is cannot be told from one side: it is drawn as wide as cars were seen on it, here one car.
  assert.deepEqual(widthOf(one), { width: widthOf(one).width, sure: false });
  assert.ok(Math.abs(roadOn(c, one).width - 1.8) < 1e-6 && roadOn(c, one).sure === false);
  assert.equal(roadWith(null, c), null, 'a lap that left the track cannot be the first');
  assert.equal(roadWith(one, { x: a.x, y: a.y }), null, 'a lap that kept nothing of the ground tells nothing');

  // The second finds the other side of the first bend, the third the side of the straight where it left the road.
  const two = roadWith(one, b);
  assert.ok(two.gain > 200 && two.quiet === 0);
  assert.ok(Math.abs(two.right[place(0.43)] - (-6.3 - 5.5)) < 0.3, `the right side is ${two.right[place(0.43)]} m from the first lap`);
  const three = roadWith(two, c);
  const left3 = [...three.right.keys()].filter((i) => i > place(0.55) && i < place(0.67) && !Number.isNaN(three.right[i]));
  assert.ok(left3.length >= 2 && left3.every((i) => Math.abs(three.right[i] + 6) < 0.8), 'where it left the road and where it came back');
  assert.ok([one, two].every((road) => road.right.slice(place(0.55), place(0.67)).every(Number.isNaN)), 'what was known before is not written over');

  // Under any lap the track is then 12 m wide or a little more, as deep as the wheels were on the kerbs, its sides
  // 6 m from the middle: in the bends where they were found, and straight on in between, though the first lap came
  // off the kerb there and went down the middle of the road.
  const road = roadOn(c, three);
  assert.ok(road.sure && road.width > 11.5 && road.width < 13.2, `${road.width} m wide`);
  assert.ok(road.known > 0.25 && road.known < 0.5, `${road.known} of the lap`);
  let worst = 0;
  for (let i = 20; i < n - 20; i++) {
    const at = i / (n - 1);
    if (at > 0.57 && at < 0.65) continue; // out of the track: there is no telling how far
    worst = Math.max(worst, Math.abs(road.left[i] - (6 - astray(at))), Math.abs(road.right[i] - (-6 - astray(at))));
  }
  assert.ok(worst < 1.3, `the sides are off by up to ${worst} m`);
  const i = place(0.25);
  const across = Math.hypot(road.edges.left.x[i] - road.edges.right.x[i], road.edges.left.y[i] - road.edges.right.y[i]);
  assert.ok(Math.abs(across - road.width) < 0.3, 'the same as places on the ground');
  assert.ok(road.edges.left.y[i] > road.edges.right.y[i], 'going east, the left side is to the north');

  // Laps that tell nothing new: after six in a row the sides count as found. The third was the first of them, having
  // told the side of the road at two places only.
  assert.ok(three.gain > 0 && three.gain <= 4 && three.quiet === 1 && !three.formed);
  let known = three;
  for (let k = 2; k <= 6; k++) {
    known = roadWith(known, k % 2 ? a : b);
    assert.deepEqual([known.gain, known.quiet, known.formed], [0, k, k === 6]);
  }
  assert.equal(roadWith(known, c).quiet, 7, 'nor does a lap that was off where one was before');
  const more = roadWith(known, driven((at) => -5.5 * bend(at, 0.15, 0.2))); // off to the right on the first straight
  assert.ok(more.gain === 0 && more.quiet === 7, 'the grass alone is no kerb, and tells only where the road was left');

  // Laps down the middle of the road touch no kerb: however many of them tell nothing new, no track is found,
  // and they go on keeping what the car is on.
  let blank = null;
  for (let k = 0; k < 9; k++) blank = roadWith(blank, driven(() => 0));
  assert.deepEqual([blank.laps, blank.quiet, blank.formed, widthOf(blank), roadOn(c, blank)], [9, 8, false, null, null]);
  // The first kerb after that is something to hang a track on, though only one side of it.
  const begun = roadWith(blank, a);
  assert.ok(begun.gain > 100 && begun.quiet === 0 && widthOf(begun).sure === false && roadOn(c, begun));
  // Kerbs on either side, but never both near one place: six quiet laps do end it then, the track being drawn as
  // wide as it was seen to be at the least.
  const apart = (at) => 5.5 * first(at) - 7.5 * bend(at, 0.6, 0.62); // the inside of the first bend, the grass on the back straight
  let sided = null;
  for (let k = 0; k < 8; k++) sided = roadWith(sided, driven(k ? apart : inside));
  assert.ok(sided.formed && sided.left.some((v) => !Number.isNaN(v)) && sided.right.some((v) => !Number.isNaN(v)));
  assert.ok(widthOf(sided).sure === false && widthOf(sided).width > 7 && roadOn(c, sided).sure === false, JSON.stringify(widthOf(sided)));
});

test('the words of the sim for the rubber on the track are given in per cent', async () => {
  const { usageOf, conditionsOf } = await load;
  assert.equal(usageOf('moderate usage'), 'track usage 43–57% (moderate)');
  assert.equal(usageOf('clean'), 'track usage 0–4% (clean)');
  assert.equal(usageOf('Moderately High Usage'), 'track usage 58–71% (moderately high)');
  assert.equal(usageOf('maximum usage'), 'track usage 96–100% (maximum)');
  assert.equal(usageOf('carry over from extensive usage'), 'track usage carried over from 85–95% (extensive)');
  assert.equal(usageOf('carry over'), 'track usage carried over', 'laps saved before the program looked up the session before');
  assert.equal(usageOf('something new'), 'track usage something new', 'words the table does not know are given as they are');
  assert.equal(usageOf(''), '');
  assert.equal(usageOf(undefined), '');
  assert.deepEqual(conditionsOf({ temp: 24, weather: { rubber: 'low usage' } }), ['track 24 °C', 'track usage 16–28% (low)']);
});

import { canvas, mix, rgba, isLight } from '../dom.js';

// An LED marshal panel: every flag is a rule that colours a 20 x 20 grid.
const N = 20;
const SIZE = 112;
const Y = '#ffe500';
const W = '#ffffff';
const R = '#ff1c1c';
const G = '#17e83a';
const B = '#2a6bff';
const O = '#ff7a12';

const border = (x, y, n = 2) => x < n || y < n || x >= N - n || y >= N - n;
const letters = (x, y) => {
  const top = y === 4 || y === 5;
  const mid = y === 9 || y === 10;
  const low = y === 14 || y === 15;
  if (y < 4 || y > 15) return false;
  if (x >= 4 && x <= 8) return top || mid || low || (y < 9 ? x < 6 : x > 6); // S
  if (x >= 11 && x <= 15) return top || low || x < 13; // C
  return false;
};
const disc = (x, y, r) => Math.hypot(x - 9.5, y - 9.5) < r;
const cross = (x, y) => Math.abs(x - y) < 2 || Math.abs(x + y - (N - 1)) < 2;

const FLAGS = { // [rule, blinks]
  green: [() => G],
  yellow: [() => Y, true],
  caution: [(x, y) => (border(x, y) ? Y : letters(x, y) ? W : null)],
  oneToGreen: [(x, y) => (border(x, y) ? G : (x === 9 || x === 10) && y > 3 && y < 16 ? W : null)],
  blue: [() => B, true],
  white: [() => W],
  checkered: [(x, y) => ((Math.floor(x / 4) + Math.floor(y / 4)) % 2 ? null : W)],
  red: [() => R, true],
  debris: [(x) => (Math.floor(x / 4) % 2 ? R : Y)],
  black: [(x, y) => (border(x, y, 1) ? W : null)],
  furled: [(x, y) => (x + y < N ? W : null)],
  repair: [(x, y) => (disc(x, y, 6) ? O : border(x, y, 1) ? W : null)],
  disqualify: [(x, y) => (cross(x, y) || border(x, y, 1) ? W : null)],
};

const LIT = 0.4;
const DARK = 0.2;

/** Is the panel lit `since` seconds after a flag came out? null once it has flashed `count` times. */
export function flashing(since, count) {
  if (since < 0 || since >= count * (LIT + DARK) - DARK) return null;
  return since % (LIT + DARK) < LIT;
}

export function create(root, { settings: s, edit, scale }) {
  const { c, ctx } = canvas(SIZE, SIZE, scale);
  root.append(c);
  const step = (SIZE - 10) / N;
  const off = isLight(s.colorBg) ? mix(s.colorBg, '#000000', 0.75) : mix(s.colorBg, '#ffffff', 0.08);
  let drawn = null;

  const draw = (rule, lit) => {
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.fillStyle = rgba(s.colorBg, Math.max(0.6, s.background));
    ctx.beginPath();
    ctx.roundRect(0, 0, SIZE, SIZE, 5);
    ctx.fill();
    for (const glow of [true, false]) {
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          const color = lit ? rule(x, y) : null;
          if (glow && !color) continue;
          ctx.globalAlpha = glow ? 0.22 : 1;
          ctx.fillStyle = color || off;
          ctx.beginPath();
          ctx.arc(5 + (x + 0.5) * step, 5 + (y + 0.5) * step, step * (glow ? 0.85 : 0.36), 0, 7);
          ctx.fill();
        }
      }
    }
    ctx.globalAlpha = 1;
  };

  return (d) => {
    const flash = d && d.news && s.when === 'change' ? flashing(d.news.since, s.flashes) : null;
    let name = d && s.when === 'always' ? d.flag : null;
    if (flash !== null) name = d.news.name;
    if (!name && edit) name = (d && d.flag) || 'caution'; // something to see while arranging
    root.classList.toggle('on', !!name);
    if (!name) {
      drawn = null;
      return;
    }
    const [rule, blinks] = FLAGS[name];
    const lit = flash ?? (s.when === 'change' || !blinks || Math.floor(performance.now() / 350) % 2 === 0);
    const key = name + lit;
    if (key === drawn) return;
    drawn = key;
    draw(rule, lit);
  };
}

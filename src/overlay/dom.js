// Driver and team names come from other people: only ever set them as text.
export function el(tag, cls = '', children = []) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const c of [].concat(children)) e.append(c);
  return e;
}

export function svg(tag, attrs = {}, children = []) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const c of children) e.append(c);
  return e;
}

/** Touch the DOM only when the text really changed. */
export function text(e, value) {
  const s = value === null || value === undefined ? '' : String(value);
  if (e.textContent !== s) e.textContent = s;
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** 02:01.351 */
export function lapTime(sec) {
  if (!sec) return '-';
  const ms = Math.round(sec * 1000);
  return `${pad(Math.floor(ms / 60000))}:${pad(((ms % 60000) / 1000).toFixed(3), 6)}`;
}

/** 00:35:00 */
export function clock(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/** 01:30h */
export const hours = (sec) => `${clock(sec).slice(0, 5)}h`;

/** Seconds since midnight as 20:20 or, `style` being '12', 8:20 PM. */
export function timeOfDay(sec, style) {
  const min = Math.floor(sec / 60) % 1440;
  const h = Math.floor(min / 60);
  const rest = pad(min % 60);
  return style === '12' ? `${h % 12 || 12}:${rest} ${h < 12 ? 'AM' : 'PM'}` : `${pad(h)}:${rest}`;
}

export function gap(g) {
  if (!g) return '-';
  if (g.laps !== undefined) return `${g.laps}L`;
  if (g.sec >= 59.95) { // from where the tenths would round up to 60.0
    const sec = Math.max(60, g.sec);
    return `${pad(Math.floor(sec / 60))}:${pad(Math.floor(sec % 60))}`;
  }
  return g.sec.toFixed(1);
}

/** A gap in Relative, rounded the way the sim's own box does it: down with the sign, so 2.04 behind reads 2.1. */
export const relativeGap = (sec) => Math.abs(Math.floor(sec * 10) / 10).toFixed(1);

/** Time left, or laps when the race has no clock. */
export function progressText(m) {
  if (m.remain !== null) return `${clock(m.remain)} / ${hours(m.total)}`;
  return m.lapsTotal ? `Lap ${m.lap} / ${m.lapsTotal}` : `Lap ${m.lap}`;
}

/** The sim's session names, short enough for a corner: Open Qualify and Lone Qualify are both QUALI. */
export function sessionName(type) {
  if (/qualif/i.test(type)) return 'QUALI';
  return /testing/i.test(type) ? 'TESTING' : (type || '').toUpperCase();
}

/** 7/20, or 7/~20 when the length is only forecast. */
export const lapText = (m) => (m.lapsTotal ? `${m.lap}/${m.lapsTotal}` : m.lapsEstimate ? `${m.lap}/~${m.lapsEstimate}` : `${m.lap}`);

/** A rating, rounded down: 3751 is 3.7k. Who has none is at 0 or 1. */
export const kilo = (n) => (n > 1 ? `${(Math.floor(n / 100) / 10).toFixed(1)}k` : '-');
/** A safety rating, rounded down like the other one: 4.99, the most there is, is 4.9 and never a 5.0 nobody has. */
export const safety = (sr) => (sr === null || sr === undefined ? '-' : (Math.floor(Math.round(sr * 100) / 10) / 10).toFixed(1));
export const gearName = (g) => (g === -1 ? 'R' : g === 0 ? 'N' : String(g ?? '-'));
export const num = (v, digits = 1) => (v === null || v === undefined || !Number.isFinite(v) ? '-' : v.toFixed(digits));

/** Crisp canvas at any widget scale. */
export function canvas(w, h, scale) {
  const c = el('canvas');
  const k = (window.devicePixelRatio || 1) * scale;
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  c.style.width = `${w}px`;
  c.style.height = `${h}px`;
  const ctx = c.getContext('2d');
  ctx.scale(k, k);
  return { c, ctx };
}

/** A driver's name in the chosen form; `tight` when something takes room from it. */
export function driverName(name, form = 'auto', tight = false) {
  if (form === 'full' || (form === 'auto' && !tight)) return name;
  if (form === 'auto' || form === 'initial') return name.replace(/^(\S)\S+ (?=\S)/u, '$1. ');
  const last = name.replace(/,?\s+(jr|sr|ii|iii|iv)\.?$/i, '');
  if (form === 'last') return last.replace(/^\S+\s+(?=\S)/u, '');
  return last.split(/\s+/).pop().replace(/[^\p{L}]/gu, '').slice(0, 3).toUpperCase() || name;
}

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export const rgba = (hex, a) => `rgba(${channels(hex).join(',')},${a})`;

/** `k` of colour b over colour a, both #rrggbb. */
export function mix(a, b, k) {
  const to = channels(b);
  return `#${channels(a).map((v, i) => Math.round(v + (to[i] - v) * k).toString(16).padStart(2, '0')).join('')}`;
}

const brightness = (hex) => {
  const [r, g, b] = channels(hex);
  return r * 0.299 + g * 0.587 + b * 0.114;
};
export const isLight = (hex) => brightness(hex) > 110;

/** WCAG contrast ratio of two colours, 1 to 21. */
function contrast(a, b) {
  const [x, y] = [a, b].map((hex) => {
    const [r, g, b_] = channels(hex).map((v) => (v <= 10 ? v / 3295 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return r * 0.2126 + g * 0.7152 + b_ * 0.0722 + 0.05;
  });
  return Math.max(x, y) / Math.min(x, y);
}

/** `color`, made lighter or darker only as far as it takes to stand out on `ground`. */
export function standOut(color, ground, least = 3) {
  const to = contrast('#ffffff', ground) > contrast('#000000', ground) ? '#ffffff' : '#000000';
  let k = 0;
  while (k < 1 && contrast(mix(color, to, k), ground) < least) k += 0.05;
  return mix(color, to, Math.min(1, k));
}

// Left at their defaults, the style sheet and the overlay choose: they have darker ones for light backgrounds.
const PACE = ['#12e02e', '#ff2a2a', '#7bf06a', '#ff6b63'];
/** A chosen colour for time won or lost, made visible on the background; '' for a default. */
export const paceColor = (chosen, ground) => (chosen && !PACE.includes(chosen) ? standOut(chosen, ground) : '');

/** `ink` if it can be read on `ground`, otherwise black or white, whichever is clearer. */
export function readable(ink, ground) {
  if (contrast(ink, ground) >= 4) return ink;
  return contrast('#121212', ground) > contrast('#ffffff', ground) ? '#121212' : '#ffffff';
}

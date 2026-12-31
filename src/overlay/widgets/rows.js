import { el, svg, text, kilo, safety, driverName, standOut } from '../dom.js';
import { BRANDS, brandLook } from '../brands.js';
import { drawPush } from './push.js';

const LICENSE = { // [bright, dark]
  R: ['#dc2626', '#7f1d1d'], D: ['#ea7317', '#8a4310'], C: ['#d9a90c', '#7d620b'],
  B: ['#5ea210', '#35591a'], A: ['#2563eb', '#1e3f97'], P: ['#4a4a4f', '#1d1d20'], W: ['#4a4a4f', '#1d1d20'],
};

/**
 * How the license and the iRating are drawn: a white plate for the iRating, as it always was; a dark one; a frame;
 * bare digits; one plate for both in the colour of the license; no plate at all, the colour on the letter alone.
 */
export const RATING_STYLES = ['plate', 'dark', 'outline', 'plain', 'license', 'text'];

/** 0:23 */
const timer = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
const towText = (sec) => (sec === null ? 'TOW' : `TOW ${timer(Math.ceil(sec))}`);

/** A make's logo, the shape of a kind of car, or a plate with the name, in the look chosen; `ground`: the colour behind it. */
export function brandIcon(key, style = 'mono', ground = '#08080a') {
  const look = brandLook(key, style, ground);
  if (!look) return '';
  const paint = (color) => (color ? { style: `fill:${color}` } : {});
  if (look.shape === 'plate') {
    const size = { x: 17, y: 9.7, textLength: Math.min(30, look.label.length * 6), lengthAdjust: 'spacingAndGlyphs' };
    return svg('svg', { viewBox: '0 0 34 13', class: 'plate' }, [svg('rect', { width: 34, height: 13, rx: 2.5, ...paint(look.fill) }), svg('text', { ...size, ...paint(look.ink) }, [look.label])]);
  }
  const logo = svg('svg', { viewBox: BRANDS[key][0], ...paint(look.fill) }, [svg('path', { d: BRANDS[key][1] })]);
  if (!look.tile) return logo;
  const tile = el('span', 'tile', logo);
  tile.style.background = look.tile;
  return tile;
}

/** One driver line: position, class mark, name and badges. `set(null)` blanks it. */
export function driverRow(s, withGap = false) {
  const pos = el('div', 'c-pos');
  const mark = el('div', 'c-class');
  const name = el('div', 'c-name');
  const tag = el('div', 'tag');
  const number = el('div', 'c-num');
  const places = el('span');
  const won = el('div', 'c-won', [places]);
  const row = el('div', 'row empty', [pos, ...(s.showPlaces ? [won] : []), mark, ...(s.showNumber ? [number] : []), name, tag]);
  const push = el('div');
  if (s.showPush) row.append(push);
  const brand = el('div', 'c-brand');
  let shownBrand = '';
  if (s.showBrand) row.append(brand);
  const tire = el('div', 'c-tire');
  if (s.showTires) row.append(tire);
  const sr = el('span');
  const letter = el('b');
  const look = `r-${RATING_STYLES.includes(s.ratingStyle) ? s.ratingStyle : 'plate'}`;
  const lic = el('div', `lic ${look}`, [sr, letter]);
  let shownLic = '';
  if (s.showLic) row.append(lic);
  const rating = el('span');
  const change = el('span');
  const arrow = el('i', '', [el('span', 'chev'), change]);
  const ir = el('div', `ir ${look} ${s.showDelta ? 'with-delta' : ''}`, s.showDelta ? [rating, arrow] : [rating]);
  if (s.showIR) row.append(ir);
  const gap = el('div', 'c-gap');
  if (withGap) row.append(gap);

  return {
    row,
    gap,
    won,
    set(car, cls = '') {
      row.className = car ? `row ${cls}` : 'row empty';
      if (!car) {
        text(name, '');
        tag.style.display = 'none';
        return;
      }
      row.style.setProperty('--class', car.color);
      text(pos, car.pos);
      if (s.showPlaces) {
        places.className = car.won > 0 ? 'up' : car.won < 0 ? 'down' : '';
        won.className = `c-won ${places.className}`;
        text(places, car.won === null ? '' : car.won ? Math.abs(car.won) : '-');
      }
      tag.style.display = car.tow || car.pit || car.flag || car.cut || car.off ? '' : 'none';
      const stop = s.showPitTime && car.pit && !car.tow && car.stopped ? car.stopped : null;
      tag.className = `tag ${car.tow ? 'tow' : stop ? 'stop' : car.pit ? '' : car.flag || (car.cut ? 'cut' : '')}`;
      text(tag, car.tow ? towText(car.tow.sec) : stop ? `PIT ${timer(stop)}` : car.pit ? 'PIT' : car.flag ? 'F' : car.cut ? 'XD' : 'OFF'); // F: called into the pits, XD: has to give time back
      const p = s.showPush && car.push;
      // The time takes room from the name: keep the surname whole.
      text(name, driverName(car.name, s.names, !!p));
      text(number, `#${car.number}`);
      drawPush(push, push, p);
      // A colour has to stand out on what is behind it: your row may have a colour of its own.
      const ground = /\bme\b/.test(cls) ? s.colorMe : s.colorBg;
      if (s.showBrand && `${car.brand} ${ground}` !== shownBrand) {
        shownBrand = `${car.brand} ${ground}`;
        brand.replaceChildren(brandIcon(car.brand, s.brandStyle, ground));
      }
      brand.classList.toggle('small', !!car.smallBrand);
      if (s.showTires) {
        tire.className = `c-tire ${car.tire || ''}`;
        text(tire, car.tire ? car.tire[0].toUpperCase() : '');
      }
      const [bright, dark] = LICENSE[car.lic] || LICENSE.P;
      for (const node of [lic, ir]) { // one look has the iRating in the colour of the license too
        node.style.setProperty('--lic', bright);
        node.style.setProperty('--lic-dark', dark);
      }
      // Without a plate the letter itself carries the colour, and has to be readable on a row of any colour,
      // your own too: a yellow C on a light row is not.
      if (look === 'r-text' && `${car.lic} ${ground}` !== shownLic) {
        shownLic = `${car.lic} ${ground}`;
        lic.style.setProperty('--lic-ink', standOut(bright, ground || (/\bme\b/.test(cls) ? '#81d8d0' : '#08080a'), 4.5));
      }
      text(sr, safety(car.sr));
      text(letter, car.lic);
      text(rating, kilo(car.iRating));
      arrow.className = car.delta > 0 ? 'up' : car.delta < 0 ? 'down' : '';
      arrow.style.display = car.delta ? '' : 'none';
      text(change, Math.abs(car.delta || 0));
      // A tag takes room from the name for a while: better the whole surname than half of it.
      const cut = () => tag.style.display !== 'none' && name.scrollWidth > name.clientWidth;
      if (cut()) text(name, driverName(car.name, 'last'));
      if (stop && cut()) push.style.display = 'none'; // nobody pushes to pass while standing
    },
  };
}

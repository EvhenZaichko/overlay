// The Races page: what each race you drove was like, kept by the program after it.
import { el, svg, text, lapTime, kilo } from '../overlay/dom.js';
import { icon } from './icons.js';
import { signed } from './compare.js';

const $ = (id) => document.getElementById(id);
const format = (options) => (at) => new Intl.DateTimeFormat('en-GB', options).format(at);
const moment = format({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const full = format({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const SLOW = 0.06; // of the best lap: a lap this much slower fills its bar

/** Places won (+) or lost since the start, null when the start is not known. */
export const placesWon = (race) => (race.start ? race.start - race.place : null);
const change = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');
const tone = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : '');

/** How much of its bar a lap fills, 0 for the best one to 1 for a slow one; null for a lap without a time. */
export const barOf = (time, best) => (time > 0 && best > 0 ? Math.min(1, Math.max(0, (time - best) / (best * SLOW))) : null);

export class Races {
  constructor(apex) {
    Object.assign(this, { apex, list: null, id: null, shown: false });
    apex.onRace((race) => this.add(race));
  }

  async show() {
    this.shown = true;
    this.list ||= await this.apex.listRaces();
    if (this.shown) this.render();
  }

  hide() {
    this.shown = false;
  }

  /** A race has ended, or has more to tell than when you crossed the line. */
  add(race) {
    if (!this.list) return; // read from the disk when the page is first opened
    this.list = [race, ...this.list.filter((x) => x.id !== race.id)].sort((x, y) => y.at - x.at);
    if (this.shown) this.render();
  }

  render() {
    const none = !this.list.length;
    $('races-none').hidden = !none;
    $('race').hidden = none;
    text($('races-count'), none ? '' : `${this.list.length} ${this.list.length === 1 ? 'race' : 'races'}`);
    if (!this.list.some((x) => x.id === this.id)) this.id = none ? null : this.list[0].id;
    $('races').replaceChildren(...this.list.map((race) => this.row(race)));
    this.rating();
    if (!none) this.detail(this.list.find((x) => x.id === this.id));
  }

  row(race) {
    const won = placesWon(race);
    const node = Object.assign(el('button', `race ${race.id === this.id ? 'on' : ''}`, [
      el('b', '', race.track.name), el('span', 'when', moment(race.at)),
      el('span', 'places', [race.start ? `P${race.start} → ` : '', el('b', '', `P${race.place}`), ` of ${race.cars}`, ...(won === null ? [] : [el('i', tone(won), change(won))])]),
      el('span', 'more', [race.best ? lapTime(race.best) : '-', race.forecast ? el('i', tone(race.forecast), `iR ${change(race.forecast)}`) : '']),
    ]), { type: 'button' });
    node.addEventListener('click', () => {
      this.id = race.id;
      this.render();
    });
    return node;
  }

  /** Your rating at the start of each race, the oldest on the left: where it has been going. */
  rating() {
    const points = [...this.list].reverse().filter((x) => x.iRating > 1).map((x) => x.iRating);
    $('rating').hidden = points.length < 2;
    if (points.length < 2) return;
    const [lo, hi] = [Math.min(...points), Math.max(...points)];
    const [w, h] = [260, 44];
    const at = (v, i) => `${(4 + (i / (points.length - 1)) * (w - 8)).toFixed(1)},${(h - 5 - ((v - lo) / (hi - lo || 1)) * (h - 10)).toFixed(1)}`;
    $('rating-line').setAttribute('viewBox', `0 0 ${w} ${h}`);
    $('rating-line').replaceChildren(svg('polyline', { points: points.map(at).join(' ') }), svg('circle', { cx: at(points.at(-1), points.length - 1).split(',')[0], cy: at(points.at(-1), points.length - 1).split(',')[1], r: 3 }));
    text($('rating-note'), `iRating at the start of your last ${points.length} races: ${points[0]} → ${points.at(-1)} (${change(points.at(-1) - points[0])})`);
  }

  detail(race) {
    const won = placesWon(race);
    const tile = (label, value, note = '', cls = '') => el('div', `tile ${cls}`, [el('small', '', label), el('b', '', value), el('span', '', note)]);
    const rated = race.iRating > 1;
    const tiles = [
      tile(race.finished ? 'Finish' : 'Place when you left', `P${race.place}`, `of ${race.cars}${race.start ? `, started P${race.start}` : ''}`),
      ...(won === null ? [] : [tile('Places', change(won), won > 0 ? 'won' : won < 0 ? 'lost' : 'kept', tone(won))]),
      tile('Best lap', race.best ? lapTime(race.best) : '-'),
      tile('Average lap', race.average ? lapTime(race.average) : '-', 'without the first and the pits'),
      tile('Laps', String(race.laps.length), `${race.stops} pit ${race.stops === 1 ? 'stop' : 'stops'}`),
      tile('Incidents', `${race.incidents}x`, race.incidentLimit ? `limit ${race.incidentLimit}` : ''),
      tile('Fuel per lap', race.fuelPerLap ? `${race.fuelPerLap.toFixed(2)} L` : '-'),
      ...(rated ? [tile('iRating', String(race.iRating), race.forecast === null ? '' : `forecast ${change(race.forecast)}`, race.forecast === null ? '' : tone(race.forecast))] : []),
      ...(race.sof > 0 ? [tile('Strength of field', kilo(race.sof))] : []),
    ];

    const bestLap = race.laps.find((l) => l.time === race.best);
    const laps = race.laps.map((l, i) => {
      const bar = barOf(l.time, race.best);
      const fill = el('i');
      fill.style.width = `${Math.round((bar ?? 0) * 100)}%`;
      const moved = i ? race.laps[i - 1].pos - l.pos : race.start ? race.start - l.pos : 0;
      return el('tr', `${l === bestLap ? 'best' : ''} ${l.pit ? 'pit' : ''}`, [
        el('td', 'n', String(l.n)), el('td', 'time', l.time ? lapTime(l.time) : 'no time'),
        el('td', 'gap', l.time && l !== bestLap ? signed(l.time - race.best, 2) : ''), el('td', 'bar', bar === null ? '' : el('div', '', fill)),
        el('td', 'pos', [`P${l.pos}`, moved ? el('i', tone(moved), change(moved)) : '']),
        el('td', '', l.fuel ? `${l.fuel.toFixed(2)} L` : ''), el('td', 'notes', [l.pit && 'pit', l.incidents > 0 && `${l.incidents}x`].filter(Boolean).join(' ')),
      ]);
    });

    const result = race.field.map((c) => el('tr', `${c.me ? 'me' : ''} ${c.out ? 'out' : ''}`, [
      el('td', 'n', String(c.pos)), el('td', 'num', c.number ? `#${c.number}` : ''), el('td', 'name', c.name), el('td', '', c.best ? lapTime(c.best) : '-'),
      el('td', '', String(c.laps)), el('td', '', kilo(c.iRating)), el('td', tone(c.forecast || 0), c.forecast ? change(c.forecast) : ''),
    ]));

    const trash = Object.assign(el('button', 'quiet', [icon('trash'), 'Delete this report']), { type: 'button', title: 'To the Recycle Bin' });
    trash.addEventListener('click', async () => {
      trash.disabled = true;
      if (await this.apex.deleteRace(race.id)) this.list = this.list.filter((x) => x.id !== race.id);
      this.render();
    });

    const head = (names) => el('thead', '', el('tr', '', names.map((n) => el('th', '', n))));
    $('race').replaceChildren(
      el('div', 'title', [el('div', '', [el('h1', '', race.track.name), el('p', '', [race.car, race.className, full(race.at)].filter(Boolean).join(' · '))]), trash]),
      el('div', 'tiles', tiles),
      el('div', 'columns', [
        el('div', 'box', [el('h2', '', 'Your laps'), el('table', 'laps', [head(['Lap', 'Time', 'To best', '', 'Place', 'Fuel', '']), el('tbody', '', laps)])]),
        el('div', 'box', [el('h2', '', `Result${race.className ? ` · ${race.className}` : ''}`), el('table', 'result', [head(['', '', 'Driver', 'Best lap', 'Laps', 'iR', '']), el('tbody', '', result)])]),
      ]),
    );
  }
}

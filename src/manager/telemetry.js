// The Telemetry page: the list of your laps, and two of them compared.
import { el, text, lapTime, driverName } from '../overlay/dom.js';
import { icon } from './icons.js';
import { conditionsOf, corners, cornerStory, faster, gapOf, groundOf, losses, propose, read, roadOn, signed, lineOf } from './compare.js';
import { Graphs } from './graphs.js';
import { TrackMap } from './track-map.js';
import { LineView } from './line-view.js';

const $ = (id) => document.getElementById(id);
const SORT = 'telemetry-sort'; // 'new' or 'fast'
const PAVED = 80; // laps the ground under the lines is made of at most, the newest: each has to be read from the disk
const comboOf = (lap) => `${lap.track.id}|${lap.car.id}`;
const fair = (lap) => lap.counted && !lap.pit; // a whole lap at racing speed, whoever drove it
const clean = (lap) => lap.counted && !lap.pit && !lap.driver; // a lap of yours that tells your pace
const shaped = (lap) => !!lap && !!lap.data.x; // the way over the ground is known of your own laps only
const format = (options) => (at) => new Intl.DateTimeFormat('en-GB', options).format(at);
const day = format({ day: 'numeric', month: 'short' });
const moment = format({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const exact = format({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
/** There is room for one word: of a person's name the last one, of anything else, such as the name of a file, the beginning. */
const surname = (name) => (/^[\p{L}'.-]+( [\p{L}'.-]+){1,3}$/u.test(name) ? driverName(name, 'last') : name);
const count = (n) => `${n} ${n === 1 ? 'lap' : 'laps'}`;
const option = (value, name) => Object.assign(el('option', '', name), { value });

function button(cls, children, title, act) {
  const b = Object.assign(el('button', cls, children), { type: 'button', title });
  b.setAttribute('aria-label', title);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    act();
  });
  return b;
}

export class Telemetry {
  constructor(apex) {
    this.apex = apex;
    this.list = null; // every lap there is, the newest first; null until asked for
    this.early = []; // laps driven before that
    this.combo = null; // track and car
    this.picks = new Map(); // of each of them: { a, b, auto, alone }, auto while nobody has chosen, alone when A is wanted by itself
    this.laps = { a: null, b: null }; // with their data
    this.spare = null; // a lap of yours, for the map when neither of the two has one
    this.references = {}; // 'track|car' -> the lap marked to race against on the track
    this.ways = { track: null, of: new Map() }; // the ways of the laps of one track, as they were read: id -> { x, y }, null of a lap without
    this.paved = { key: '', ground: null }; // the ground worked out last
    this.roads = new Map(); // track id -> what is known of its sides, as it was read last
    this.paving = 0; // counts the times pave() began: only the latest may draw
    this.sort = localStorage.getItem(SORT) === 'fast' ? 'fast' : 'new';
    this.work = Promise.resolve(); // deleting and bringing back, one after the other
    this.shown = false;

    this.graphs = new Graphs($('charts'), {
      onPoint: (at) => {
        this.map.point(at);
        this.lines.point(at);
      },
      onView: (view) => {
        this.map.view(view);
        this.lines.view(view);
        this.table();
      },
    });
    const within = (at) => at >= this.graphs.view[0] && at <= this.graphs.view[1];
    this.lines = new LineView($('charts'), {
      onPoint: (at) => { if (within(at)) this.graphs.point(at); },
      onZoom: (k, at) => this.graphs.zoom(k, at),
      onWhole: () => this.graphs.show(0, 1),
      onFold: () => this.graphs.resize(),
      onAgain: async () => {
        const lap = this.laps.a || this.laps.b;
        if (lap) await this.apex.learnRoadAgain(lap.track.id).catch(() => false);
        this.pave();
      },
    });
    this.graphs.guest = () => this.lines.part;
    this.map = new TrackMap($('track'), {
      onPoint: (at) => { if (at >= this.graphs.view[0] && at <= this.graphs.view[1]) this.graphs.point(at); },
      onPick: (at) => {
        const c = this.corners.find((x) => at >= x.from && at <= x.to);
        if (c) this.graphs.show(c.from, c.to);
        this.graphs.point(at);
      },
    });
    $('track-select').addEventListener('change', (e) => this.choose(comboOf(this.list.find((lap) => lap.track.id === e.target.value))));
    $('car-select').addEventListener('change', (e) => this.choose(`${$('track-select').value}|${e.target.value}`));
    for (const [id, sort] of [['sort-new', 'new'], ['sort-fast', 'fast']]) {
      $(id).addEventListener('click', () => {
        this.sort = sort;
        localStorage.setItem(SORT, sort);
        this.render();
        $('laps').scrollTop = 0;
      });
    }
    $('import').addEventListener('click', () => this.import());
    apex.onLap((lap) => this.add(lap));
  }

  async show() {
    this.shown = true;
    if (!this.list) {
      const list = await this.apex.listLaps();
      const known = new Set(list.map((lap) => lap.id));
      this.list = [...list, ...this.early.filter((lap) => !known.has(lap.id))].sort((x, y) => y.at - x.at);
    }
    if (!this.shown) return;
    this.refresh();
    this.graphs.resize();
  }

  hide() {
    this.shown = false;
    this.gone(null);
  }

  resize() {
    if (this.laps.a && this.shape) this.map.set({ shape: this.shape, gap: this.gap, corners: this.corners });
    this.map.view(this.graphs.view);
    this.graphs.resize();
  }

  /**
   * A lap has just been driven. Until you choose yourself, yours is compared with your best at once. The fastest
   * of the others takes the place of those it beat, `replaces`.
   */
  add(lap) {
    const gone = lap.replaces || [];
    if (!this.list) {
      this.early = [...this.early.filter((x) => !gone.includes(x.id)), lap];
      return;
    }
    if (this.list.some((x) => x.id === lap.id)) return;
    this.list = [lap, ...this.list.filter((x) => !gone.includes(x.id))].sort((x, y) => y.at - x.at);
    const picks = this.picks.get(comboOf(lap));
    if (picks && !lap.driver && (picks.auto || (!picks.b && !picks.alone))) this.picks.delete(comboOf(lap));
    if (this.shown) this.refresh();
  }

  get own() {
    return this.list.filter((lap) => comboOf(lap) === this.combo);
  }

  choose(combo) {
    this.combo = combo;
    this.refresh();
  }

  /** The list has changed, or what is wanted of it: chooses what has to be chosen, and shows it. */
  refresh() {
    if (!this.own.length) this.combo = this.list.length ? comboOf(this.list[0]) : null;
    if (!this.combo) {
      this.laps = { a: null, b: null };
      this.render();
      return;
    }
    const { own } = this;
    const picks = this.picks.get(this.combo);
    const there = (id) => !id || own.some((lap) => lap.id === id);
    if (picks && picks.alone) this.pick(picks.a && there(picks.a) ? picks : { a: propose(own).a, b: null, auto: false, alone: true }); // the lap looked at may have been deleted
    else if (!picks || !there(picks.a) || !there(picks.b) || (!picks.b && own.length > 1)) this.pick({ ...propose(own, picks), auto: !picks || picks.auto });
    else this.pick(picks);
  }

  async pick(picks) {
    this.picks.set(this.combo, picks);
    this.render();
    const load = (id) => Object.values(this.laps).find((lap) => lap && lap.id === id) || (id ? this.apex.loadLap(id) : null);
    const [a, b] = await Promise.all([load(picks.a), load(picks.b)]);
    if (this.picks.get(this.combo) !== picks) return; // another choice was made meanwhile
    if (a && !shaped(a) && !shaped(b)) {
      const mine = this.own.find((lap) => !lap.driver);
      if (!mine) this.spare = null;
      else if (!this.spare || this.spare.id !== mine.id) this.spare = await this.apex.loadLap(mine.id);
      if (this.picks.get(this.combo) !== picks) return;
    }
    const elsewhere = !this.laps.a || !a || this.laps.a.track.id !== a.track.id;
    this.laps = { a, b };
    this.compare(elsewhere);
  }

  /** The laps marked to race against have changed. */
  mark(references) {
    if (JSON.stringify(references) === JSON.stringify(this.references)) return;
    this.references = references || {};
    if (this.shown && this.list) {
      this.render();
      if (this.laps.a) this.table();
    }
  }

  /** The lap the Delta Strip races against here: the one marked, else the fastest whole one, whoever drove it. */
  get reference() {
    const { own } = this;
    return own.find((lap) => lap.id === this.references[this.combo]) || [...own].filter(fair).sort((x, y) => x.time - y.time)[0] || null;
  }

  /** Laps from files you choose: of somebody else, with all that the sim tells of a driver's own car. */
  async import() {
    $('import').disabled = true;
    const mine = this.list && this.own[0];
    const { added, skipped, errors, canceled } = await this.apex.importLaps(mine ? mine.id : null).catch((err) => ({ added: [], skipped: 0, errors: [err.message] }));
    $('import').disabled = false;
    if (canceled) return;
    if (added.length) {
      this.combo = comboOf(added[0]);
      this.join(added);
    }
    const parts = [added.length && `${count(added.length)} imported`, skipped && `${count(skipped)} already here`, ...errors].filter(Boolean);
    this.gone(`${parts.join('. ') || 'Nothing imported'}.`);
  }

  /** A lap is not compared with itself: chosen for the other side too, the two change places. */
  put(side, id) {
    const now = this.picks.get(this.combo);
    if (now[side] === id) return;
    const other = side === 'a' ? 'b' : 'a';
    this.pick({ [side]: id, [other]: now[other] === id ? now[side] : now[other], auto: false, alone: side === 'a' && !!now.alone });
  }

  /** Lap A by itself, with nothing to compare it with; or back to comparing, with the lap proposed for it. */
  alone(on) {
    const now = this.picks.get(this.combo);
    this.pick(on ? { a: now.a, b: null, auto: false, alone: true } : { ...propose(this.own, { a: now.a }), auto: false });
  }

  // ---- list of laps --------------------------------------------------------------

  render() {
    const none = !this.list.length;
    $('laps-none').hidden = !none;
    $('compare').hidden = none;
    $('combo-row').hidden = none;
    $('laps').hidden = none;
    $('map-box').hidden = none;
    const { own } = this;
    text($('laps-count'), none ? '' : count(own.length));
    if (none) {
      $('laps').replaceChildren();
      return;
    }

    const [track, car] = [own[0].track, own[0].car];
    const names = (laps, key) => new Map(laps.map((lap) => [lap[key].id, lap[key].name]));
    const cars = names(this.list.filter((lap) => lap.track.id === track.id), 'car');
    $('track-select').replaceChildren(...[...names(this.list, 'track')].map((x) => option(...x)));
    $('track-select').value = track.id;
    $('car-select').replaceChildren(...[...cars].map((x) => option(...x)));
    $('car-select').value = car.id;
    $('car-select').disabled = cars.size < 2;
    $('sort-new').setAttribute('aria-pressed', this.sort === 'new');
    $('sort-fast').setAttribute('aria-pressed', this.sort === 'fast');

    const best = Math.min(...own.filter(clean).map((lap) => lap.time));
    const held = document.activeElement && document.activeElement.closest('#laps') ? [document.activeElement.name, document.activeElement.value] : null;
    const out = [];
    if (this.sort === 'fast') out.push(...[...own].sort((x, y) => fair(y) - fair(x) || x.time - y.time).map((lap) => this.row(lap, best)));
    else {
      const sessions = new Map();
      for (const lap of own) sessions.set(lap.session.at, [...(sessions.get(lap.session.at) || []), lap]);
      for (const [at, laps] of sessions) {
        const name = [moment(at), laps[0].session.type].filter(Boolean).join(' · ');
        out.push(el('h3', '', [el('span', '', name), button('trash', icon('trash'), `Delete this session, ${count(laps.length)}`, () => this.remove(laps, `${count(laps.length)} of ${day(at)}`))]));
        out.push(...laps.map((lap) => this.row(lap, best)));
      }
    }
    $('laps').replaceChildren(...out);
    if (held && held[0]) {
      const again = [...$('laps').querySelectorAll('input')].find((x) => x.name === held[0] && x.value === held[1]);
      if (again) again.focus();
    }
  }

  row(lap, best) {
    const picks = this.picks.get(this.combo);
    const radio = (side) => {
      const input = Object.assign(el('input', side), { type: 'radio', name: `lap-${side}`, value: lap.id, checked: picks[side] === lap.id });
      input.setAttribute('aria-label', `Lap ${lap.lap}, ${lapTime(lap.time)}, as ${side.toUpperCase()}`);
      input.addEventListener('change', () => this.put(side, lap.id));
      if (side === 'b' && picks.b === lap.id) input.addEventListener('click', () => this.alone(true)); // chosen once more: taken away
      const label = el('label', '', input);
      label.addEventListener('click', (e) => e.stopPropagation());
      return label;
    };
    const fastest = clean(lap) && lap.time === best;
    const time = el('span', `time ${fastest ? 'best' : ''} ${lap.counted ? '' : 'own'}`, lapTime(lap.time));
    if (!lap.counted) time.title = 'Timed from line to line by Apex Overlay: the sim gave this lap no time, or counted it from the start of the race';
    const notes = [lap.pit && 'pit', lap.incidents > 0 && `${lap.incidents}x`].filter(Boolean).join(' ');
    const behind = lap.time - best; // endless while no lap of yours tells your pace
    const live = !!this.reference && this.reference.id === lap.id; // the one the Delta Strip races against
    const who = el('span', `notes ${lap.driver ? 'rival' : ''}`, lap.driver ? surname(lap.driver.name) : notes || (this.sort === 'fast' ? day(lap.at) : ''));
    if (live) who.prepend(Object.assign(el('i', 'live', '★'), { title: 'The Delta Strip races against this lap, when it is set to the lap marked ★ in Telemetry' }));
    const whose = lap.driver && [lap.driver.name, lap.driver.number && `#${lap.driver.number}`, lap.driver.car].filter(Boolean).join(', ');
    if (lap.driver) who.title = lap.imported ? `Imported from a file: ${whose}` : `The fastest lap of the others in this session: ${whose}. No pedals and no map: the sim tells them of your own car only.`;
    const number = el('span', 'n', String(lap.lap));
    const node = el('div', `lap ${picks.a === lap.id ? 'is-a' : picks.b === lap.id ? 'is-b' : ''}`, [
      number, time, el('span', 'behind', fastest || !(Math.abs(behind) < 60) ? '' : signed(behind, 2)),
      who,
      button('trash', icon('trash'), `Delete lap ${lap.lap}, ${lapTime(lap.time)}`, () => this.remove([lap], `Lap ${lap.lap}`)),
      radio('a'), radio('b'),
    ]);
    if (picks.b === lap.id) {
      node.title = `Lap ${lap.lap}, ${moment(lap.at)}. Click to take it away and look at lap A alone.`;
      node.addEventListener('click', () => this.alone(true));
    } else if (picks.a !== lap.id) {
      node.title = `Lap ${lap.lap}, ${moment(lap.at)}. Click to ${picks.alone ? 'look at it alone' : 'compare it as B'}.`;
      node.addEventListener('click', () => this.put(picks.alone ? 'a' : 'b', lap.id));
    }
    return node;
  }

  // ---- deleting --------------------------------------------------------------------

  /** Takes laps off the list at once; the files go to the Recycle Bin meanwhile. */
  remove(laps, name) {
    const ids = laps.map((lap) => lap.id);
    this.list = this.list.filter((lap) => !ids.includes(lap.id));
    this.refresh();
    this.gone(`${name} deleted.`, () => this.bringBack(laps));
    $('undo').focus();
    this.work = this.work.then(async () => {
      const { gone, error } = await this.apex.deleteLaps(ids).catch((err) => ({ gone: [], error: err.message }));
      if (!error) return;
      this.join(laps.filter((lap) => !gone.includes(lap.id)));
      this.gone(`Not deleted: ${error}`);
    });
  }

  bringBack(laps) {
    this.gone(null);
    this.work = this.work.then(async () => {
      const back = await this.apex.restoreLaps().catch(() => []);
      this.join(back);
      if (back.length < laps.length) this.gone('Not all could be brought back. Look in the Recycle Bin.');
    });
    return this.work;
  }

  join(laps) {
    const known = new Set(this.list.map((lap) => lap.id));
    this.list = [...this.list, ...laps.filter((lap) => !known.has(lap.id))].sort((x, y) => y.at - x.at);
    if (this.shown) this.refresh();
  }

  /** What has just been deleted, with the way back; null for nothing. */
  gone(message, undo = null) {
    $('gone').hidden = !message;
    text($('gone-text'), message);
    $('undo').hidden = !undo;
    $('undo').onclick = undo;
  }

  // ---- the comparison --------------------------------------------------------------

  /** `elsewhere`: on another track than before, so the part of the lap shown means nothing any more. */
  compare(elsewhere) {
    const { a, b } = this.laps;
    const picks = this.picks.get(this.combo);
    const missing = (picks.a && !a) || (picks.b && !b) ? 'This lap cannot be read from the disk. Pick another one.' : !b && !picks.alone ? 'Drive one more whole lap here to have something to compare with.' : '';
    text($('compare-note'), missing);
    $('compare-note').hidden = !missing;
    $('compare-body').hidden = !a;
    // The faster one first, so that they stay the same when the laps change places.
    const drawn = [a, b].filter(shaped).sort((x, y) => x.time - y.time);
    const shapes = (drawn.length ? drawn : [this.spare].filter((lap) => shaped(lap) && a && lap.track.id === a.track.id)).map((lap) => lap.data);
    this.shape = shapes[0] || null;
    $('map-box').hidden = !a || !this.shape;
    if (!a) return;
    this.gap = b ? gapOf(a.data.time, b.data.time) : null;
    const starts = a.track.sectors[0] === 0 && a.track.sectors.length > 1 ? a.track.sectors : [];
    this.sectors = starts.map((from, i) => [from, starts[i + 1] ?? 1]);
    const counted = this.list.find((lap) => lap.track.id === a.track.id && lap.track.turns); // older laps do not tell
    this.corners = (shapes.length ? corners(shapes, counted ? counted.track.turns : 0) : [])
      .map((c) => ({ ...c, gap: this.gap && read(this.gap, c.to) - read(this.gap, c.from) }));
    const { gap, sectors } = this;
    if (elsewhere) {
      this.graphs.view = [0, 1];
      this.graphs.at = null;
    }
    text($('map-note'), gap ? 'Color: the faster lap. Click to zoom in.' : 'Click to zoom in.');
    if (this.shape) this.map.set({ shape: this.shape, gap, corners: this.corners });
    this.map.view(this.graphs.view);
    const [wayA, wayB] = [a, b].map((lap) => (shaped(lap) ? lap.data : null));
    this.lines.span = this.graphs.view;
    this.lines.set({ a: wayA, b: wayB, line: lineOf(wayA, wayB), corners: this.corners });
    this.pave();
    this.table();
    this.graphs.set({ a, b, gap, sectors, corners: this.corners });
  }

  /**
   * What is grey under the lines. The ground: what every lap there is of this track has covered, whatever the car;
   * they are read one after the other, and the lines do not wait for it. And the track itself, as far as the laps
   * driven on it have told where its sides are: the program keeps that for each track.
   */
  async pave() {
    const { a, b } = this.laps;
    const base = [a, b].find(shaped); // the lap the lines are drawn upon
    if (!base) return;
    const track = base.track.id;
    // Whether this is still what is wanted: no other laps are looked at by now, and the list has not changed
    // meanwhile either. An earlier pave() that woke up late would draw the ground of a list that is no more.
    const turn = ++this.paving;
    const still = () => turn === this.paving && this.laps.a === a && this.laps.b === b;
    // A lap through the pits was not on the track all the way, and the fastest of the others in a session does not know its way.
    const others = this.list.filter((lap) => lap.track.id === track && lap.id !== base.id && !lap.pit && (!lap.driver || lap.imported)).slice(0, PAVED);
    const key = [base.id, ...others.map((lap) => lap.id)].join('\n');
    const show = () => {
      const road = this.roads.get(track) || null;
      this.lines.pave(this.paved.key === key ? this.paved.ground : null, roadOn(base.data, road), road && { laps: road.laps, formed: road.formed });
    };
    if (key === this.paved.key) show();
    else {
      if (this.ways.track !== track) this.ways = { track, of: new Map() };
      const { of } = this.ways;
      for (const lap of others) {
        if (of.has(lap.id)) continue;
        const whole = [a, b].find((x) => x && x.id === lap.id) || await this.apex.loadLap(lap.id).catch(() => null);
        of.set(lap.id, shaped(whole) ? { x: whole.data.x, y: whole.data.y, under: whole.data.under } : null);
        if (!still()) return;
      }
      // A lap with incidents left the track somewhere: it counts only when it knows where.
      const counts = (lap, way) => !!way && (!lap.incidents || !!way.under);
      const ways = others.filter((lap) => counts(lap, of.get(lap.id))).map((lap) => of.get(lap.id));
      this.paved = { key, ground: groundOf(base.data, ways, !base.pit && counts(base, base.data)) };
      show();
    }
    const road = await this.apex.loadRoad(track).catch(() => null);
    const stamp = (it) => (it ? `${it.laps} ${it.quiet} ${it.formed}` : '');
    if (!still() || stamp(road) === stamp(this.roads.get(track) || null)) return;
    this.roads.set(track, road);
    show();
  }

  /**
   * One line on what the graphs show: in which corners B loses the most on A, each a click away, and for the corner
   * zoomed in on, what B did differently there.
   */
  story() {
    const { a, b } = this.laps;
    const { view } = this.graphs;
    const node = $('story');
    if (!a || !b || !this.corners.length) {
      node.replaceChildren();
      return;
    }
    const zoom = (c) => button(faster(c.gap, 0.005), `${c.n}  ${signed(c.gap, 2)}`, `Corner ${c.n}: show it`, () => {
      this.graphs.show(c.from, c.to);
      this.graphs.point(c.at);
    });
    const corner = this.corners.find((c) => c.from === view[0] && c.to === view[1]);
    if (corner) {
      const why = cornerStory(a.data, b.data, corner, a.track.length);
      const sum = Math.abs(corner.gap) < 0.005 ? 'no difference' : `B ${corner.gap > 0 ? 'loses' : 'wins'} ${Math.abs(corner.gap).toFixed(3)} s`;
      node.replaceChildren(el('b', '', `Corner ${corner.n}: ${sum}.`), why.length ? `B ${why.join(', ')}.` : 'Both drive it alike.');
      return;
    }
    const [lost, won] = losses(this.corners);
    node.replaceChildren(
      ...(lost.length ? [el('b', '', 'B loses most in corners'), ...lost.map(zoom)] : [el('b', '', 'B loses nowhere')]),
      ...(won.length ? [el('b', '', lost.length ? '· wins in' : '· wins in corners'), ...won.map(zoom)] : []),
      el('span', '', '· click one to see why'),
    );
  }

  /** The times: of the lap, of its sectors, and of the part zoomed in on, when it is none of these. */
  table() {
    this.story();
    const { a, b } = this.laps;
    const { view } = this.graphs;
    const same = (from, to) => from === view[0] && to === view[1];
    const parts = this.sectors.map(([from, to], i) => [`S${i + 1}`, from, to]);
    const corner = this.corners.find((c) => same(c.from, c.to));
    // Always there, so that the others do not move when it is needed.
    const zoomed = !same(0, 1) && !parts.some(([, from, to]) => same(from, to));
    parts.unshift([corner ? `Corner ${corner.n}` : 'Zoom', ...(zoomed ? view : [null, null])]);

    const head = ([label, from, to]) => {
      const node = el('th', from === null ? 'empty' : '');
      if (from === null) return node;
      const go = button('part', label, from === 0 && to === 1 ? 'Show the whole lap' : `Show only ${label}`, () => this.graphs.show(from, to));
      go.setAttribute('aria-pressed', same(from, to));
      node.append(go);
      return node;
    };
    const times = (lap) => parts.map(([, from, to]) => (from === null ? null : read(lap.data.time, to) - read(lap.data.time, from)));
    // The lap the Delta Strip races against on the track: said in words, a bare star is easy to miss.
    const star = (lap) => {
      const marked = this.references[this.combo] === lap.id;
      const live = !!this.reference && this.reference.id === lap.id; // the lap of the table has its data, that of the list has not
      const b = button(`star ${live ? 'live' : ''}`, live ? '★ Live delta' : '☆ Use for live delta',
        marked ? 'The Delta Strip races against this lap on the track, when set to "The lap marked ★ in Telemetry". Click to go back to the fastest lap there is.'
          : live ? 'The fastest lap there is here, so the Delta Strip races against it, when set to "The lap marked ★ in Telemetry". Click to keep it even when a faster one comes.'
            : 'Race against this lap on the track: the Delta Strip, set to "The lap marked ★ in Telemetry", shows how far ahead of it you are', () => this.apex.setReference(lap.id, !marked));
      b.setAttribute('aria-pressed', marked);
      return b;
    };
    const row = (side, lap) => el('tr', side, [
      el('th', '', [el('i', 'key'), side.toUpperCase()]),
      el('td', 'which', [star(lap), button('', `${lap.driver ? `${lap.driver.name} · ` : ''}Lap ${lap.lap} · ${moment(lap.at)}`, 'Show the file of this lap, to send it to somebody: with Apex Overlay they can import it', () => this.apex.revealLap(lap.id))]),
      el('td', 'total', lapTime(lap.time)), ...times(lap).map((v) => el('td', '', v === null ? '' : v.toFixed(3))),
      el('td', 'extra', lap.fuel === null ? '-' : `${lap.fuel.toFixed(1)} L`), el('td', 'extra', lap.temp === null ? '-' : `${lap.temp.toFixed(0)} °C`),
    ]);
    const swap = button('swap', [icon('swap'), 'Swap'], 'Swap A and B', () => {
      const now = this.picks.get(this.combo);
      this.pick({ a: now.b, b: now.a, auto: false });
    });
    swap.disabled = !b;
    const picks = this.picks.get(this.combo);
    const single = button('swap one', 'Only A', picks.alone ? 'Lap A is shown by itself. Click to compare it with another lap again.' : 'Look at lap A by itself, without another lap to compare it with', () => this.alone(!picks.alone));
    single.setAttribute('aria-pressed', !!picks.alone);
    single.disabled = !picks.alone && !b; // nothing to take away, nothing to bring back
    const rows = [row('a', a)];
    if (b) {
      rows.push(row('b', b));
      const [x, y] = [times(a), times(b)];
      const cell = (v) => el('td', v === null ? '' : faster(v), v === null ? '' : signed(v));
      rows.push(el('tr', 'diff', [el('td'), el('td', 'which', 'B to A'), cell(b.time - a.time), ...y.map((v, i) => cell(v === null ? null : v - x[i])), el('td', 'extra'), el('td', 'extra')]));
    }
    // When each lap was driven and what the track was like: laps differ for that too.
    const told = (side, lap) => {
      const facts = conditionsOf(lap);
      const line = el('p', side, [el('b', '', [el('i', 'key'), side.toUpperCase()]), el('span', '', [
        el('em', '', [lap.session.type, exact(lap.at)].filter(Boolean).join(', ')), facts.length ? ` · ${facts.join(' · ')}` : ' · nothing is known of the track that day',
      ])]);
      line.title = line.textContent.slice(1);
      return line;
    };
    $('conditions').replaceChildren(told('a', a), ...(b ? [told('b', b)] : []));
    const first = el('td', '', [swap, single]);
    first.colSpan = 2;
    $('times').replaceChildren(
      el('thead', '', el('tr', '', [first, ...[['Lap', 0, 1], ...parts].map(head), el('th', 'extra', 'Fuel'), el('th', 'extra', 'Track')])),
      el('tbody', '', rows),
    );
  }
}

import { mount } from '../overlay/mount.js';
import { THEMES, themeFor, themeNow, activeTheme } from './themes.js';
import { el, text, readable } from '../overlay/dom.js';
import { icon } from './icons.js';
import { Telemetry } from './telemetry.js';
import { Races } from './races.js';

const $ = (id) => document.getElementById(id);
const { apex } = window;
const { catalogue, state: first } = await apex.load();
let state = first;
let page = 'grid'; // grid: your screen and the overlays not on it | detail | laps | settings
let selected = null;

// ---- previews ----------------------------------------------------------------

/** A live copy of an overlay, scaled to fit its box. */
class Preview {
  constructor(box, margin, max) {
    Object.assign(this, { box, margin, max, key: '', widget: null });
    this.root = el('div');
    box.append(this.root);
  }

  async update(id) {
    const settings = state.widgets[id];
    const size = state.sizes[id];
    const { width, height } = this.box.getBoundingClientRect();
    if (!width) return;
    const scale = Math.min(this.max, (width - this.margin) / size.w, (height - this.margin) / size.h);
    // Position, on/off and the on-screen scale do not change the picture.
    const { x, y, enabled, scale: _, ...look } = settings;
    const key = JSON.stringify([id, look, size, scale.toFixed(3)]);
    if (key === this.key) return;
    this.key = key;
    const widget = await mount(this.root, id, { settings, size, edit: true, scale });
    if (key === this.key) this.widget = { id, ...widget };
  }

  draw(id, data) {
    if (this.widget && this.widget.id === id) this.widget.draw(data);
  }
}

/**
 * The overlay on its own page, as big as it is on your screen, so that Scale can be seen at work.
 * One too big for the box is looked at from further away, together with the track behind it.
 */
class Stage {
  constructor(box, note) {
    Object.assign(this, { box, note, key: '', widget: null, last: null, timer: null });
    this.root = el('div');
    box.append(el('div', 'fit', this.root));
  }

  /** The height stays while the page is open: the options below must not move under the mouse. */
  open(id) {
    const high = state.sizes[id].h * state.widgets[id].scale * 1.4 + 40;
    this.box.style.height = `${Math.min(Math.max(200, high), document.querySelector('main').clientHeight * 0.46)}px`;
  }

  async update(id) {
    const { x, y, enabled, scale, ...look } = state.widgets[id];
    const size = state.sizes[id];
    const { width, height } = this.box.getBoundingClientRect();
    if (!width) return;
    const from = (s) => Math.min(1, (width - 40) / (size.w * s), (height - 40) / (size.h * s));
    const biggest = items.get(id).w.options.find((o) => o.key === 'scale').max;
    const zoom = scale * from(scale);
    this.box.style.backgroundSize = `${(width * from(scale)) / from(biggest)}px auto`;
    text(this.note, `${Math.round(size.w * scale)} × ${Math.round(size.h * scale)} px on your screen${from(scale) < 0.995 ? `, shown at ${Math.round(from(scale) * 100)}%` : ''}`);

    const key = JSON.stringify([id, look, size]);
    if (key === this.key) { // only the scale is new
      if (this.zoom === zoom) return;
      this.zoom = zoom;
      this.root.style.zoom = zoom;
      clearTimeout(this.timer); // graphs are drawn for one scale: draw them anew once it rests
      if (this.root.querySelector('canvas')) this.timer = setTimeout(() => this.mount(id, key, size), 400);
      return;
    }
    this.key = key;
    this.zoom = zoom;
    this.last = null; // made for the old options: it may have more rows than there are now
    await this.mount(id, key, size);
  }

  async mount(id, key, size) {
    clearTimeout(this.timer);
    const widget = await mount(this.root, id, { settings: state.widgets[id], size, edit: true, scale: this.zoom });
    if (key !== this.key) return;
    this.root.style.zoom = this.zoom; // it may have moved on meanwhile
    this.widget = { id, ...widget };
    if (this.last && this.last.id === id) widget.draw(this.last.data);
  }

  draw(id, data) {
    this.last = { id, data };
    if (this.widget && this.widget.id === id) this.widget.draw(data);
  }
}

const monitorName = (m, i) => `${i + 1}${m.main ? ' (main)' : ''}`;
const holds = (s, r) => r.x + r.width / 2 >= s.x && r.x + r.width / 2 < s.x + s.width && r.y + r.height / 2 >= s.y && r.y + r.height / 2 < s.y + s.height;

/** Your screens in miniature, with the overlays that are on, live and where they sit. */
class Desk {
  constructor(box, node) {
    Object.assign(this, { box, node, pins: new Map(), monitors: '', shown: false });
  }

  update() {
    if (!this.box.clientWidth) return;
    const { places, screens, widgets, sizes } = state;
    const on = catalogue.filter((w) => widgets[w.id].enabled);
    const main = screens.find((s) => s.main);
    const beside = screens.filter((s) => s.y < main.y + main.height / 2 && s.y + s.height > main.y + main.height / 2);
    // Three in a row are for the sim, so all of them are shown; else only those in use.
    const used = screens.filter((s) => (beside.length > 2 && beside.includes(s)) || on.some((w) => holds(s, places[w.id])));
    const seen = used.length ? used : [main];
    const left = Math.min(...seen.map((s) => s.x));
    const top = Math.min(...seen.map((s) => s.y));
    const wide = Math.max(...seen.map((s) => s.x + s.width)) - left;
    const high = Math.max(...seen.map((s) => s.y + s.height)) - top;
    $('grid-page').classList.toggle('wide', wide / high > 3); // three monitors need the whole width
    const width = this.box.clientWidth;
    // Room is left below for the look of the overlays: the two are used together.
    const k = Math.min(width / wide, Math.max(220, document.querySelector('main').clientHeight - 345) / high);
    const put = (node, r) => Object.assign(node.style, { left: `${(r.x - left) * k}px`, top: `${(r.y - top) * k}px`, width: `${r.width * k}px`, height: `${r.height * k}px` });
    Object.assign(this.node.style, { width: `${wide * k}px`, height: `${high * k}px` });

    const monitors = JSON.stringify([seen, k]);
    if (monitors !== this.monitors) {
      this.monitors = monitors;
      for (const old of this.node.querySelectorAll('.monitor')) old.remove();
      this.node.prepend(...seen.map((s) => {
        const m = el('div', 'monitor scene', seen.length > 1 ? el('span', '', monitorName(s, screens.indexOf(s))) : []);
        put(m, s);
        // Monitors in a row look at one and the same track.
        if (seen.length > 1 && seen.every((x) => beside.includes(x))) Object.assign(m.style, { backgroundSize: `${wide * k}px auto`, backgroundPosition: `${(left - s.x) * k}px 52%` });
        return m;
      }));
    }
    for (const [id, pin] of this.pins) {
      if (widgets[id].enabled) continue;
      pin.node.remove();
      this.pins.delete(id);
    }
    for (const w of on) {
      let pin = this.pins.get(w.id);
      if (!pin) {
        const root = el('div');
        const node = el('button', 'pin', [root, el('span', 'name', w.title)]);
        node.type = 'button';
        node.setAttribute('aria-label', `${w.title} settings`);
        node.addEventListener('click', () => go('detail', w.id));
        node.addEventListener('animationend', () => node.classList.remove('new'));
        this.pins.set(w.id, pin = { node, root, key: '', widget: null });
        this.node.append(node);
        if (this.shown) node.classList.add('new'); // just switched on: show where it went
      }
      put(pin.node, places[w.id]);
      pin.node.classList.toggle('low', (places[w.id].y - top) * k < 22); // no room above for the name
      this.fill(pin, w.id, widgets[w.id], sizes[w.id], k);
    }
    this.shown = true;
    $('empty').hidden = on.length > 0;
    this.node.classList.toggle('dimmed', state.hidden);
  }

  async fill(pin, id, settings, size, k) {
    const { x, y, enabled, ...look } = settings;
    const key = JSON.stringify([look, size, k.toFixed(4)]);
    if (key === pin.key) return;
    pin.key = key;
    const widget = await mount(pin.root, id, { settings, size, edit: true, scale: settings.scale * k });
    if (key === pin.key) pin.widget = widget;
  }

  draw(id, data) {
    const pin = this.pins.get(id);
    if (pin && pin.widget) pin.widget.draw(data);
  }
}

const switchFor = (w) => {
  const input = el('input');
  input.type = 'checkbox';
  input.setAttribute('aria-label', `Show ${w.title}`);
  input.addEventListener('change', () => apex.setWidget(w.id, { enabled: input.checked }));
  return { input, node: el('label', 'switch', [input, el('i')]) };
};

// ---- list, and cards of what is switched off ------------------------------------------------------------

$('list-title').append(icon('overlays'), 'OVERLAYS');
const groups = new Map();
const items = new Map(catalogue.map((w) => {
  if (!groups.has(w.group)) {
    const node = el('div', '', el('h3', '', w.group));
    groups.set(w.group, { node, ids: [] });
    $('list').append(node);
  }
  const group = groups.get(w.group);
  group.ids.push(w.id);
  const link = el('button', '', [icon(w.id), w.title]);
  link.type = 'button';
  link.addEventListener('click', () => go('detail', w.id));
  const inList = switchFor(w);
  const row = el('div', 'item', [link, inList.node]);
  group.node.append(row);

  const open = el('button', 'open');
  open.type = 'button';
  open.setAttribute('aria-label', `${w.title} settings`);
  open.addEventListener('click', () => go('detail', w.id));
  const fit = el('div', 'fit');
  const inCard = switchFor(w);
  const caption = el('div', 'caption', [icon(w.id), el('b', '', w.title), el('span', '', w.about)]);
  const card = el('div', 'card', [el('div', 'shot scene', fit), caption, open, inCard.node]);
  $('grid').append(card);
  return [w.id, { w, row, link, card, inputs: [inList.input, inCard.input], preview: new Preview(fit, 14, 1) }];
}));

const search = $('filter').querySelector('input');
$('filter').prepend(icon('search'));
function applyFilter() {
  const q = search.value.trim().toLowerCase();
  for (const { w, row } of items.values()) row.hidden = !`${w.title} ${w.group} ${w.about}`.toLowerCase().includes(q);
  for (const { node, ids } of groups.values()) node.hidden = ids.every((id) => items.get(id).row.hidden);
  $('nothing').hidden = [...groups.values()].some(({ node }) => !node.hidden);
}
search.addEventListener('input', applyFilter);

// ---- pages ---------------------------------------------------------------------

const big = new Stage($('stage'), $('stage-size'));
const desk = new Desk($('map'), $('desk'));
const telemetry = new Telemetry(apex);
telemetry.mark(state.references);
$('laps-title').append(icon('telemetry'), 'LAPS');
const races = new Races(apex);
$('races-title').append(icon('flags'), 'RACES');

const tabs = Object.fromEntries([['back', ''], ['overlays', 'Overlays'], ['laps', 'Telemetry'], ['races', 'Races'], ['settings', 'Settings']].map(([name, label]) => {
  const b = el('button', '', [icon(name === 'laps' ? 'telemetry' : name === 'races' ? 'flags' : name), label]);
  b.type = 'button';
  b.addEventListener('click', () => go(['settings', 'laps', 'races'].includes(name) ? name : 'grid'));
  $('tabs').append(b);
  return [name, b];
}));
tabs.back.setAttribute('aria-label', 'Back to all overlays');

function requestPreviews() {
  apex.preview(page === 'grid' ? [...items.keys()] : page === 'detail' ? [selected] : []);
}

function go(next, id = null) {
  page = next;
  document.body.dataset.page = page;
  selected = id;
  $('grid-page').hidden = page !== 'grid';
  $('detail-page').hidden = page !== 'detail';
  $('settings-page').hidden = page !== 'settings';
  $('laps-page').hidden = page !== 'laps';
  $('laps-side').hidden = page !== 'laps';
  $('races-page').hidden = page !== 'races';
  $('races-side').hidden = page !== 'races';
  $('overlays-side').hidden = page === 'laps' || page === 'races';
  tabs.back.disabled = page === 'grid';
  const tab = page === 'detail' ? 'grid' : page;
  for (const [name, of] of [['overlays', 'grid'], ['laps', 'laps'], ['races', 'races'], ['settings', 'settings']]) tabs[name].setAttribute('aria-current', tab === of ? 'page' : 'false');
  document.querySelector('main').scrollTop = 0;
  if (page === 'detail') {
    buildOptions();
    big.open(id);
  }
  if (page === 'laps') telemetry.show();
  else telemetry.hide();
  if (page === 'races') races.show();
  else races.hide();
  requestPreviews();
  render();
}

const lookOf = (w) => w.options.filter((o) => o.look);

/** Rows to switch on and off and to drag into another order; the arrow keys move the one in focus. */
function orderedList(o, set) {
  const node = el('div', 'order');
  const inputs = new Map();
  const rows = new Map(o.choices.map(([id, name]) => {
    const input = el('input');
    input.type = 'checkbox';
    input.setAttribute('aria-label', `Show ${name}`);
    input.addEventListener('change', () => save());
    const grip = el('button', 'grip', icon('grip'));
    grip.type = 'button';
    grip.setAttribute('aria-label', `Move ${name}`);
    const row = el('div', 'opt', [grip, el('span', '', name), el('label', 'switch', [input, el('i')])]);
    row.dataset.id = id;
    grip.addEventListener('keydown', (e) => {
      const up = row.previousElementSibling;
      const down = row.nextElementSibling;
      if (e.key === 'ArrowUp' && up) move(row, up);
      else if (e.key === 'ArrowDown' && down) move(row, down.nextElementSibling);
      else return;
      e.preventDefault();
      grip.focus(); // moving it in the page took the focus away
    });
    inputs.set(id, input);
    return [id, row];
  }));
  const order = () => [...node.children].map((row) => row.dataset.id);
  let sent = ''; // what the program has yet to confirm
  const save = () => {
    const list = order().map((id) => ({ id, on: inputs.get(id).checked }));
    sent = JSON.stringify(list);
    set(list);
  };
  const move = (row, before) => {
    node.insertBefore(row, before);
    save();
  };

  let held = null;
  node.addEventListener('pointerdown', (e) => {
    const row = e.target.closest('.opt');
    if (!row || e.button || e.target.closest('.switch')) return;
    held = row;
    held.classList.add('held');
    node.setPointerCapture(e.pointerId);
  });
  node.addEventListener('pointermove', (e) => {
    if (!held) return;
    const middle = (row) => {
      const { top, height } = row.getBoundingClientRect();
      return top + height / 2;
    };
    const next = [...node.children].find((row) => row !== held && e.clientY < middle(row)) || null;
    if (next !== held.nextElementSibling) move(held, next);
  });
  node.addEventListener('lostpointercapture', () => {
    if (held) held.classList.remove('held');
    held = null;
  });
  return {
    key: o.key,
    node,
    show: (v) => {
      if (sent && JSON.stringify(v) !== sent) return; // an older order echoed back must not fight the hand
      sent = '';
      for (const { id, on } of v) inputs.get(id).checked = on;
      if (order().join() !== v.map((r) => r.id).join()) node.replaceChildren(...v.map((r) => rows.get(r.id)));
    },
  };
}

const monitorOptions = () => state.screens.map((m, i) => {
  const o = el('option', '', `${monitorName(m, i)} · ${m.width} × ${m.height}`);
  o.value = i;
  return o;
});

/** Moves the overlay to the same place on another monitor. */
function monitorChoice() {
  const id = selected;
  const input = el('select');
  input.addEventListener('change', () => apex.setWidget(id, { monitor: Number(input.value) }));
  let made = '';
  return {
    node: el('label', 'opt', [el('span', '', 'Monitor'), input]),
    show: () => {
      const now = JSON.stringify(state.screens);
      if (now !== made) input.replaceChildren(...monitorOptions());
      made = now;
      input.value = state.screens.findIndex((s) => holds(s, state.places[id])); // blank between two
    },
  };
}

let controls = [];
let shownScreens = '';
function buildOptions() {
  const { w } = items.get(selected);
  text($('title'), w.title);
  text($('about'), w.about);
  const make = (o) => {
    const id = selected;
    const set = (value) => apex.setWidget(id, { [o.key]: value });
    const label = el('span', '', o.label);
    if (o.type === 'toggle') {
      const input = el('input');
      input.type = 'checkbox';
      input.addEventListener('change', () => set(input.checked));
      return { key: o.key, node: el('label', 'opt', [label, el('span', 'switch', [input, el('i')])]), show: (v) => { input.checked = v; } };
    }
    if (o.type === 'select') {
      const input = el('select', '', o.choices.map(([value, name]) => {
        const c = el('option', '', name);
        c.value = value;
        return c;
      }));
      input.addEventListener('change', () => set(input.value));
      return { key: o.key, node: el('label', 'opt', [label, input]), show: (v) => { input.value = v; } };
    }
    if (o.type === 'list') return orderedList(o, set);
    if (o.type === 'color') {
      const input = el('input');
      input.type = 'color';
      input.setAttribute('aria-label', o.label);
      const out = el('output');
      const auto = el('button', 'quiet', 'Auto');
      auto.type = 'button';
      auto.addEventListener('click', () => set(''));
      input.addEventListener('input', () => {
        text(out, input.value);
        set(input.value);
      });
      return {
        key: o.key,
        node: o.auto ? el('div', 'opt', [label, auto, input, out]) : el('label', 'opt', [label, input, out]),
        show: (v) => {
          auto.hidden = !v;
          // An older value echoed back must not fight the open colour picker.
          if (document.activeElement === input) return;
          input.value = v || '#ffffff';
          text(out, v || 'Auto');
        },
      };
    }
    const input = el('input');
    Object.assign(input, { type: 'range', min: o.min, max: o.max, step: o.step });
    const out = el('output');
    const digits = (String(o.step).split('.')[1] || '').length;
    const show = (v) => {
      input.style.setProperty('--at', `${((v - o.min) / (o.max - o.min)) * 100}%`);
      text(out, `${Number(v).toFixed(digits)}${/^[°×]?$/.test(o.unit) ? '' : ' '}${o.unit}`);
    };
    input.addEventListener('input', () => {
      show(input.value);
      set(Number(input.value));
    });
    return {
      key: o.key,
      node: el('label', 'opt', [label, input, out]),
      show: (v) => {
        if (Number(input.value) !== v) input.value = v;
        show(v);
      },
    };
  };
  controls = [];
  const partOf = (o) => (o.look ? 'look' : o.type === 'list' ? 'readouts' : /^show/.test(o.key) ? 'show' : 'layout');
  for (const form of ['readouts', 'show', 'layout', 'look']) {
    const made = w.options.filter((o) => partOf(o) === form).map(make);
    $(form).parentNode.hidden = !made.length;
    if (form === 'readouts') $('parts').classList.toggle('many', made.length > 0);
    if (form === 'layout' && state.screens.length > 1) made.push(monitorChoice());
    controls.push(...made);
    $(form).replaceChildren(...made.map((c) => c.node));
  }
}

// ---- state ---------------------------------------------------------------------

const keys = (s) => s.replace('Control', 'Ctrl').replaceAll('+', ' + ');
const dock = (id, name, label, pressed, hint = label) => {
  const b = $(id);
  const key = name + label;
  if (b.dataset.key !== key) {
    b.dataset.key = key;
    b.replaceChildren(icon(name), label);
    b.title = hint;
    b.setAttribute('aria-label', hint);
  }
  b.setAttribute('aria-pressed', pressed);
};

function showMine(colors) {
  $('themes').style.setProperty('--me', colors[0]);
  $('themes').style.setProperty('--me-ink', readable('#ffffff', colors[0]));
  const same = colors.every((c) => c === colors[0]);
  for (const b of $('swatches').children) b.setAttribute('aria-pressed', same && b.value === colors[0]);
  if (document.activeElement === $('mine')) return;
  $('mine').value = colors[0];
  text($('mine-hex'), same ? colors[0] : 'Mixed');
}

function render() {
  const s = state;
  text($('status'), `${s.connected ? `iRacing connected${s.track ? ` · ${s.track}` : ''}` : 'Waiting for iRacing'}${s.recording ? ' · Recording' : ''}`);
  $('status').title = $('status').textContent;
  $('status').className = `${s.connected ? 'on' : ''} ${s.recording ? 'recording' : ''}`;

  const notes = [];
  const here = page !== 'laps'; // what is up with the overlays does not matter among the laps
  if (here && s.edit) notes.push(`Drag an overlay to move it, or its red corner to resize it. When done, press Lock or ${keys(s.hotkeys.edit)}.`);
  if (here && s.fullscreen) notes.push('iRacing is set to full screen, so overlays may not be visible. Turn off Full Screen in the sim’s graphics options.');
  if (here && s.badHotkeys.length) notes.push(`${s.badHotkeys.map(keys).join(', ')} is already used by another program.`);
  if (s.recordError) notes.push(`Recording has stopped: ${s.recordError}.`);
  if (s.lapError) notes.push(`Your laps cannot be saved for Telemetry: ${s.lapError}.`);
  if (here && s.hidden) notes.push(`Overlays are hidden. Show them again with ${keys(s.hotkeys.hide)}.`);
  text($('notice'), notes.join(' '));
  $('notice').hidden = !notes.length;

  let on = 0;
  for (const [id, { w, row, link, card, inputs }] of items) {
    const { enabled } = s.widgets[id];
    if (enabled) on++;
    for (const input of inputs) input.checked = enabled;
    row.className = `item ${enabled ? 'enabled' : ''} ${id === selected ? 'selected' : ''}`;
    link.setAttribute('aria-current', id === selected);
    card.hidden = enabled; // it is on your screen
  }
  $('all-side').hidden = on === items.size;
  text($('count'), `${on} on`);
  $('count').title = `${on} overlays enabled`;
  dock('edit', s.edit ? 'unlocked' : 'locked', s.edit ? 'Lock' : 'Move', s.edit, s.edit ? 'Lock overlays' : 'Move overlays');
  dock('record', 'record', s.recording ? 'Stop recording' : 'Record race', s.recording);
  dock('demo', 'play', 'Demo race', s.demo);
  dock('hidden', 'eye', s.hidden ? 'Show' : 'Hide', s.hidden, s.hidden ? 'Show overlays' : 'Hide overlays');
  $('outOfCar').checked = s.showOutOfCar;
  $('monitor-row').hidden = s.screens.length < 2;
  if (shownScreens !== JSON.stringify(s.screens)) {
    shownScreens = JSON.stringify(s.screens);
    const auto = el('option', '', 'Automatic');
    auto.value = 'auto';
    $('monitor').replaceChildren(auto, ...monitorOptions());
  }
  $('monitor').value = s.screens[s.monitor] ? s.monitor : 'auto';
  if (!$('demoCars').length) {
    $('demoCars').append(...s.demoGrids.map(([id, title]) => {
      const o = el('option', '', title);
      o.value = id;
      return o;
    }));
  }
  $('demoCars').value = s.demoCars;
  showMine(mine.map((id) => s.widgets[id].colorMe));
  const theme = activeTheme(catalogue, s.widgets);
  for (const b of $('themes').children) b.setAttribute('aria-pressed', b.value === theme);
  $('theme-undo').hidden = !before;
  const fonts = new Set(withFont.map((w) => s.widgets[w.id].font));
  $('font').value = fonts.size === 1 ? [...fonts][0] : ''; // blank when they differ
  text($('key-edit'), keys(s.hotkeys.edit));
  text($('key-hide'), keys(s.hotkeys.hide));

  if (page === 'detail') {
    $('enabled').checked = s.widgets[selected].enabled;
    text($('enabled-text'), s.widgets[selected].enabled ? 'On' : 'Off');
    for (const c of controls) c.show(s.widgets[selected][c.key]);
  }
  drawPreviews();
}

function drawPreviews() {
  if (page === 'detail') big.update(selected);
  if (page !== 'grid') return;
  desk.update();
  for (const [id, { preview, card }] of items) if (!card.hidden) preview.update(id);
}

apex.onState((s) => {
  state = s;
  telemetry.mark(s.references);
  render();
});
apex.onPreview(({ id, data }) => {
  if (page === 'detail') big.draw(id, data);
  if (page !== 'grid') return;
  desk.draw(id, data);
  items.get(id).preview.draw(id, data);
});
$('edit').addEventListener('click', () => apex.setApp({ edit: !state.edit }));
// The demo is there to lay things out, so its overlays can be dragged at once.
$('demo').addEventListener('click', () => apex.setApp({ demo: !state.demo, edit: !state.demo }));
$('record').addEventListener('click', () => apex.setApp({ recording: !state.recording }));
$('hidden').addEventListener('click', () => apex.setApp({ hidden: !state.hidden }));
$('monitor').addEventListener('change', (e) => apex.setApp({ monitor: e.target.value === 'auto' ? 'auto' : Number(e.target.value) }));
$('outOfCar').addEventListener('change', (e) => apex.setApp({ showOutOfCar: e.target.checked }));
$('demoCars').addEventListener('change', (e) => apex.setApp({ demoCars: e.target.value }));
$('enabled').addEventListener('change', (e) => apex.setWidget(selected, { enabled: e.target.checked }));
$('reset').addEventListener('click', () => apex.resetWidget(selected));
$('look-default').addEventListener('click', () => {
  apex.setWidget(selected, Object.fromEntries(lookOf(items.get(selected).w).map((o) => [o.key, o.value])));
});
$('look-all').addEventListener('click', () => {
  const from = state.widgets[selected];
  for (const w of catalogue) {
    const same = lookOf(w).filter((o) => from[o.key] !== undefined).map((o) => [o.key, from[o.key]]);
    if (w.id !== selected && same.length) apex.setWidget(w.id, Object.fromEntries(same));
  }
});

// Themes: one press for every overlay. The look from before the first press can be brought back.
let before = null;
for (const [name, theme] of THEMES) {
  const line = (place, driver, gap, cls = '') => el('i', cls, [el('s', '', place), driver, el('s', '', gap)]);
  const b = el('button', 'theme', [el('b', '', [line('1', 'Novak', '-'), line('2', 'You', '0.8', 'me'), line('3', 'Costa', '2.1')]), el('span', '', name)]);
  Object.assign(b, { type: 'button', value: name });
  const { colorBg, colorText, font, radius, border } = { ...themeFor(catalogue.find((w) => w.id === 'relative'), theme) };
  for (const [key, value] of [['--bg', colorBg], ['--ink', colorText], ['--font', `'${font}'`], ['--r', `${radius}px`], ['--rim', border ? '' : 'transparent']]) b.style.setProperty(key, value);
  b.addEventListener('click', () => {
    if (!before || !activeTheme(catalogue, state.widgets)) before = catalogue.map((w) => [w.id, themeNow(w, state.widgets[w.id])]);
    for (const w of catalogue) apex.setWidget(w.id, themeFor(w, theme));
  });
  $('themes').append(b);
}
$('theme-undo').addEventListener('click', () => {
  for (const [id, look] of before) apex.setWidget(id, look);
  before = null;
});

const withFont = catalogue.filter((w) => w.options.some((o) => o.key === 'font'));
$('font').append(...withFont[0].options.find((o) => o.key === 'font').choices.map(([value, name]) => {
  const o = el('option', '', name);
  o.value = value;
  return o;
}));
$('font').addEventListener('change', (e) => withFont.forEach((w) => apex.setWidget(w.id, { font: e.target.value })));

// "Your color": your row in the tables and the accents of the other overlays, all at once.
const mine = catalogue.filter((w) => w.options.some((o) => o.key === 'colorMe')).map((w) => w.id);
const setMine = (value) => mine.forEach((id) => apex.setWidget(id, { colorMe: value }));
$('mine').addEventListener('input', (e) => {
  text($('mine-hex'), e.target.value);
  setMine(e.target.value);
});
for (const [name, value] of [
  ['Tiffany', '#81d8d0'], ['Gold', '#f5b800'], ['Orange', '#ff7a1a'], ['Pink', '#ff5fa8'], ['Blue', '#3d8bff'], ['White', '#f2f2f2'],
]) {
  const b = el('button');
  Object.assign(b, { type: 'button', title: name, value });
  b.setAttribute('aria-label', name);
  b.style.setProperty('--c', value);
  b.addEventListener('click', () => {
    b.focus(); // so the picker shows the new colour
    setMine(value);
  });
  $('swatches').append(b);
}
window.addEventListener('resize', () => {
  if (page === 'detail') big.open(selected);
  if (page === 'laps') telemetry.resize();
  drawPreviews();
});

go('grid');

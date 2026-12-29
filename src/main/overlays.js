'use strict';
// One transparent, click-through, always-on-top window per enabled widget.
const path = require('path');
const { BrowserWindow, screen } = require('electron');
const { WIDGETS } = require('./widgets');
const { monitors, monitorOf, carry } = require('./monitors');

const SNAP = 10;

class Overlays {
  constructor(settings) {
    this.settings = settings;
    this.windows = new Map(); // id -> { win, ready, nextAt }
    this.edit = false;
    this.visible = false;
    this.track = { sectors: 4 }; // what overlays have to fit
    this.drag = null;
    this.quitting = false;
    this.onSettings = () => {};
    if (settings.fromDesktop) {
      for (const id of Object.keys(WIDGETS)) {
        const { x, y } = settings.widget(id);
        if (x !== undefined) this.keep(id, { x, y });
      }
    }
  }

  monitors() {
    return monitors(screen.getAllDisplays().map((d) => d.bounds), screen.getPrimaryDisplay().bounds, this.settings.data.monitor);
  }

  /**
   * Places are counted from the main monitor. So they hold when the monitors are joined into one picture
   * for the sim and taken apart after it, though the desktop then starts at another corner.
   */
  keep(id, { x, y }, change = {}) {
    const main = this.monitors().find((m) => m.main);
    this.settings.patch(id, { ...change, x: x - main.x, y: y - main.y });
  }

  moveTo(id, number) {
    const all = this.monitors();
    const r = this.bounds(id);
    if (all[number]) this.keep(id, carry(r, monitorOf(all, r), all[number]));
  }

  /** Takes along what is on the main monitor; the rest stays where it is. */
  setMain(choice) {
    const before = this.monitors();
    const old = before.find((m) => m.main);
    const placed = Object.keys(WIDGETS).filter((id) => this.settings.widget(id).x !== undefined).map((id) => [id, this.bounds(id)]);
    this.settings.data.monitor = choice;
    const next = this.monitors().find((m) => m.main);
    for (const [id, r] of placed) this.keep(id, monitorOf(before, r) === old ? carry(r, old, next) : r);
    this.settings.save();
    this.configureAll();
  }

  /** Before scaling. */
  sizeOf(id) {
    return WIDGETS[id].size(this.settings.widget(id), this.track);
  }

  bounds(id) {
    const s = this.settings.widget(id);
    const def = WIDGETS[id];
    const base = this.sizeOf(id);
    const size = { w: Math.round(base.w * s.scale), h: Math.round(base.h * s.scale) };
    const all = this.monitors();
    const main = all.find((m) => m.main);
    let x = main.x + s.x;
    let y = main.y + s.y;
    const saved = s.x !== undefined && this.onSomeDisplay({ x, y, width: size.w, height: size.h });
    if (!saved) {
      const p = def.place(main, size);
      x = main.x + p.x;
      y = main.y + p.y;
    }
    if (def.grows) { // it was placed on a track where it was smaller
      const b = monitorOf(all, { x, y, width: size.w, height: size.h });
      x = Math.max(Math.min(x, b.x + b.width - size.w), Math.min(x, b.x));
      y = Math.max(Math.min(y, b.y + b.height - size.h), Math.min(y, b.y));
    }
    return { x, y, width: size.w, height: size.h };
  }

  onSomeDisplay(r) {
    return screen.getAllDisplays().some(({ bounds: b }) => r.x < b.x + b.width - 20 && r.x + r.width > b.x + 20
      && r.y < b.y + b.height - 20 && r.y + r.height > b.y + 20);
  }

  sync() {
    for (const id of Object.keys(WIDGETS)) {
      const on = this.settings.widget(id).enabled;
      const entry = this.windows.get(id);
      if (on && !entry) this.create(id);
      else if (!on && entry) {
        this.windows.delete(id);
        entry.win.destroy();
      }
    }
  }

  create(id) {
    const win = new BrowserWindow({
      ...this.bounds(id),
      title: `Apex Overlay: ${WIDGETS[id].title}`,
      frame: false, transparent: true, hasShadow: false, resizable: false, maximizable: false, minimizable: false,
      fullscreenable: false, skipTaskbar: true, focusable: false, show: false, alwaysOnTop: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        backgroundThrottling: false,
      },
    });
    const entry = { win, ready: false, nextAt: 0 };
    this.windows.set(id, entry);
    // Alt+F4 on an overlay being arranged must not remove it.
    win.on('close', (e) => { if (!this.quitting) e.preventDefault(); });
    win.on('closed', () => {
      if (this.windows.get(id) === entry) this.windows.delete(id);
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    if (this.edit) this.setMovable(win, true);
    else win.setIgnoreMouseEvents(true);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.on('did-finish-load', () => {
      entry.ready = true;
      this.configure(id);
      this.applyVisibility(entry);
    });
    win.loadFile(path.join(__dirname, '..', 'overlay', 'overlay.html'), { query: { id } });
  }

  configure(id) {
    const entry = this.windows.get(id);
    if (!entry || !entry.ready) return;
    this.fit(id);
    entry.win.webContents.send('config', {
      settings: this.settings.widget(id), size: this.sizeOf(id),
      title: WIDGETS[id].title, edit: this.edit,
    });
    entry.nextAt = 0;
  }

  fit(id) {
    const { win } = this.windows.get(id);
    const want = this.bounds(id);
    win.setBounds(want);
    // Between monitors with different scaling in Windows the first call may use the scaling of the old one.
    const got = win.getBounds();
    if (Object.keys(want).some((k) => got[k] !== want[k])) win.setBounds(want);
  }

  configureAll() {
    for (const id of this.windows.keys()) this.configure(id);
  }

  /** Returns whether anything changed. */
  setSectors(count) {
    if (!count || count === this.track.sectors) return false;
    this.track.sectors = count;
    this.configure('sectors');
    return true;
  }

  setEdit(edit) {
    if (this.edit === edit) return;
    this.edit = edit;
    this.endDrag();
    for (const { win } of this.windows.values()) this.setMovable(win, edit);
    this.configureAll();
  }

  /**
   * Locked overlays let the mouse through and never take focus from the sim.
   * While arranging they must be focusable: once a window has been hidden and
   * shown again, Windows discards clicks on it if it cannot be activated.
   */
  setMovable(win, movable) {
    win.setFocusable(movable);
    win.setSkipTaskbar(true); // setFocusable(true) adds a taskbar button
    win.setIgnoreMouseEvents(!movable);
  }

  setVisible(visible) {
    if (this.visible === visible) return;
    this.visible = visible;
    for (const entry of this.windows.values()) this.applyVisibility(entry);
  }

  applyVisibility({ win, ready }) {
    if (!ready) return;
    if (this.visible && !win.isVisible()) win.showInactive();
    else if (!this.visible && win.isVisible()) win.hide();
  }

  /** The sim can put itself above us when it regains focus. */
  keepOnTop() {
    if (!this.visible) return;
    for (const { win } of this.windows.values()) win.setAlwaysOnTop(true, 'screen-saver');
  }

  send(now, view) {
    if (!this.visible) return;
    for (const [id, entry] of this.windows) {
      if (!entry.ready || now < entry.nextAt) continue;
      entry.nextAt = now + 1000 / WIDGETS[id].hz - 4; // frames arrive on a ~16 ms grid
      entry.win.webContents.send('data', view(id, this.settings.widget(id)));
    }
  }

  idOf(webContents) {
    for (const [id, { win }] of this.windows) if (win.webContents === webContents) return id;
    return null;
  }

  // ---- arranging -----------------------------------------------------------

  startDrag(webContents, mode) {
    const id = this.idOf(webContents);
    if (!id || !this.edit) return;
    this.endDrag();
    const drag = { id, mode, from: screen.getCursorScreenPoint(), box: this.bounds(id), scale: this.settings.widget(id).scale };
    drag.timer = setInterval(() => this.moveDrag(drag), 16);
    this.drag = drag;
  }

  moveDrag({ id, mode, from, box, scale }) {
    if (!this.windows.has(id)) return this.endDrag();
    const p = screen.getCursorScreenPoint();
    const dx = p.x - from.x;
    const dy = p.y - from.y;
    if (mode === 'scale') {
      const k = Math.max((box.width + dx) / box.width, (box.height + dy) / box.height);
      const next = Math.min(2.5, Math.max(0.5, Math.round(scale * k * 20) / 20));
      if (next === this.settings.widget(id).scale) return undefined;
      this.keep(id, box, { scale: next });
      this.configure(id);
    } else {
      const next = this.snap({ ...box, x: box.x + dx, y: box.y + dy });
      this.keep(id, next);
      this.fit(id);
    }
    this.onSettings(id);
    return undefined;
  }

  snap(r) {
    const b = monitorOf(this.monitors(), r);
    const near = (v, target) => (Math.abs(v - target) <= SNAP ? target : v);
    r.x = near(near(near(r.x, b.x), b.x + b.width - r.width), b.x + Math.round((b.width - r.width) / 2));
    r.y = near(near(r.y, b.y), b.y + b.height - r.height);
    return r;
  }

  endDrag() {
    if (this.drag) clearInterval(this.drag.timer);
    this.drag = null;
  }
}

module.exports = { Overlays };

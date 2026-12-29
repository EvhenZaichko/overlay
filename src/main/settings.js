'use strict';
const fs = require('fs');
const path = require('path');
const { WIDGETS, sanitize } = require('./widgets');
const { GRIDS } = require('./demo-grids');

const VERSION = 5;
// Your row used to be gold by default: files from before version 2 hold that without anyone choosing it.
const OLD_ROW = ['#8d7b42', '#f5b800'];

class Settings {
  constructor(file) {
    this.file = file;
    let raw = {};
    try {
      raw = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
    } catch (err) {
      if (err.code !== 'ENOENT') {
        // Keep the unreadable file so a layout is never silently lost.
        try { fs.renameSync(file, `${file}.broken`); } catch { /* nothing to keep */ }
      }
    }
    this.fromDesktop = !(raw.version >= 5); // places counted from the corner of the desktop, not of the main monitor
    this.data = { version: VERSION, showOutOfCar: raw.showOutOfCar === true, monitor: Number.isInteger(raw.monitor) && raw.monitor >= 0 ? raw.monitor : 'auto', demoCars: Object.hasOwn(GRIDS, raw.demoCars) ? raw.demoCars : 'gt3', widgets: {} };
    // The lap to race against on each track with each car: 'track|car' -> the lap as the Telemetry page knows it.
    const marked = raw.references && typeof raw.references === 'object' ? Object.entries(raw.references) : [];
    this.data.references = Object.fromEntries(marked.filter(([k, v]) => typeof v === 'string' && v.length < 300 && k.length < 300).slice(0, 2000));
    for (const id of Object.keys(WIDGETS)) {
      const saved = { ...(raw.widgets && raw.widgets[id]) };
      if (!(raw.version >= 2) && OLD_ROW.includes(saved.colorMe)) delete saved.colorMe;
      // Delta Strip used to start with the all-time best lap; the sim's bar it mirrors is set to the session best.
      if (!(raw.version >= 3) && id === 'strip' && saved.reference === 'best') delete saved.reference;
      // Push-to-pass had a switch of its own before it became one of the readouts.
      if (!(raw.version >= 4) && id === 'combo' && saved.showPush === false) saved.readouts = WIDGETS.combo.defaults.readouts.map((r) => (r.id === 'push' ? { ...r, on: false } : r));
      this.data.widgets[id] = sanitize(id, saved);
    }
    this.timer = null;
  }

  widget(id) {
    return this.data.widgets[id];
  }

  patch(id, change) {
    this.data.widgets[id] = sanitize(id, { ...this.data.widgets[id], ...change });
    this.save();
    return this.data.widgets[id];
  }

  resetWidget(id) {
    this.data.widgets[id] = sanitize(id, { enabled: this.data.widgets[id].enabled });
    this.save();
    return this.data.widgets[id];
  }

  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 400);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { Settings };

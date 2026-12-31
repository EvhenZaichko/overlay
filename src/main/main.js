'use strict';
const fs = require('fs');
const path = require('path');
const {
  app, BrowserWindow, Tray, Menu, nativeImage, globalShortcut, ipcMain, screen, shell, dialog,
} = require('electron');
const { WIDGETS } = require('./widgets');
const { rangeReader } = require('./sim-delta');
const { Settings } = require('./settings');
const { Overlays } = require('./overlays');
const { Engine, VAR_NAMES } = require('./engine');
const { PitStore } = require('./pits');
const { DemoSource } = require('./demo');
const { GRIDS } = require('./demo-grids');
const { LiveSource } = require('./irsdk');
const { Recorder } = require('./recorder');
const { LapRecorder, LapStore, VAR_NAMES: LAP_VARS } = require('./telemetry');
const { RivalRecorder, VAR_NAMES: RIVAL_VARS } = require('./rivals');
const { importFiles } = require('./import');
const { RaceLog, RaceStore } = require('./report');
const { RoadStore } = require('./road');
const { covered } = require('./covered');

// The sim gives a frame every 16.7 ms. Windows rounds a wait up to its own steps of 15.6 ms, so asking for 16 gets
// 31 at times, and with it hardly more than every other frame.
const POLL_MS = 8;
const HOTKEYS = { edit: 'Control+Alt+E', hide: 'Control+Alt+H' };

// Run from source: keep settings next to the project, not in the user profile.
if (!app.isPackaged) app.setPath('userData', path.join(__dirname, '..', '..', 'data'));
// The sim keeps the graphics card so busy that frames of ours waited up to a third of a second for their turn on it.
// Drawn by the processor they are there within 15 ms, for less of its time than handing them over took.
app.disableHardwareAcceleration();
// Overlays under a fullscreen-sized window must keep drawing.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

let settings;
let overlays;
const simRange = rangeReader(path.join(app.getPath('documents'), 'iRacing', 'app.ini'));
let manager = null;
let tray = null;
let quitting = false;
let trayKey = '';
const timers = [];

const state = {
  connected: false, demo: process.argv.includes('--demo'), edit: false, hidden: false, badHotkeys: [], fullscreen: false,
  recording: false, recordError: '', lapError: '',
};
const previews = new Map(); // widget id -> next send time, for what the manager shows
const COVER_MS = 250;
const cover = { on: false, nextAt: 0 };

let live;
let recorder;
let laps; // yours, kept on disk
let lapRecorder;
let rivalRecorder; // the fastest lap of the others in a race or in qualifying
let races; // reports of your races, kept on disk
let raceLog;
let roads; // what the laps of each track have told of its sides
const reference = { info: null, id: '' }; // the saved lap the live engine races against, and for what track and car
let liveEngine;
let demo = null;
let demoEngine = null;
let shownEngine = null;

// ---- data loop --------------------------------------------------------------

/** Pictures drawn behind the sim would take the graphics card from the overlays above it. */
function managerCovered(now) {
  if (now >= cover.nextAt) {
    cover.nextAt = now + COVER_MS;
    cover.on = covered(manager.getNativeWindowHandle());
  }
  return cover.on;
}

function startDemo() {
  if (demo) return;
  demo = new DemoSource({ cars: settings.data.demoCars });
  demoEngine = new Engine();
  // Give fuel and gaps some history straight away.
  demo.step = 1 / 20;
  for (let i = 0; i < 20 * 520; i++) demoEngine.update(demo.poll());
  demo.step = null;
}

function stopDemo() {
  demo = null;
  demoEngine = null;
}

function tick() {
  const now = Date.now();
  const frame = live.poll(now);
  const connected = frame !== null;
  if (connected !== state.connected) {
    state.connected = connected;
    if (!connected) {
      liveEngine.reset();
      lapRecorder.restart();
      rivalRecorder.restart();
      raceLog.restart();
      if (state.recording) { // the next time the sim runs gets a file of its own
        try {
          recorder.finish();
        } catch (err) { // a full disk must not stop the overlays
          recorder.fail(err);
        }
      }
    }
    pushState();
  }
  if (frame && frame.fresh) recorder.add(live, now);
  if (frame) {
    liveEngine.update(frame);
    lapRecorder.update(frame, now);
    rivalRecorder.update(frame, now); // after it: both file their laps under the same session
    try {
      raceLog.update(liveEngine, now);
    } catch (err) { // a report is not worth an overlay standing still
      console.error('Race report failed:', err);
    }
    if (lapRecorder.info !== reference.info) { // another track or car, maybe
      reference.info = lapRecorder.info;
      updateReference().catch((err) => console.error('No lap to race against:', err));
    }
  }

  const managerOpen = !!manager && manager.isVisible() && !manager.isMinimized();
  const useDemo = state.demo || (!connected && (state.edit || managerOpen));
  if (useDemo) {
    startDemo();
    demoEngine.update(demo.poll());
  } else if (demo) {
    stopDemo();
  }

  const engine = useDemo ? demoEngine : liveEngine;
  if (engine !== shownEngine) {
    shownEngine = engine;
    pushState();
  }
  if (overlays.setSectors(engine.sectorCount)) pushState();

  const inCar = connected && liveEngine.ready && (liveEngine.t.IsOnTrack || settings.data.showOutOfCar);
  overlays.setVisible(!state.hidden && (state.edit || state.demo || inCar));

  const view = (id, options) => {
    try {
      // Every table tells the same places, the way Standings are set to.
      return engine.view(id, { simRange: simRange(now), updates: settings.widget('standings').updates, fuelSettings: settings.widget('fuel'), ...options });
    } catch (err) {
      console.error(`View ${id} failed:`, err);
      return null;
    }
  };
  if (useDemo || (frame && frame.fresh)) {
    overlays.send(now, view);
    for (const [id, at] of managerOpen && !managerCovered(now) ? previews : []) {
      if (now < at) continue;
      previews.set(id, now + 1000 / Math.min(30, WIDGETS[id].hz) - 4);
      manager.webContents.send('preview', { id, data: view(id, settings.widget(id)) });
    }
  }
}

// ---- state shared with the manager ------------------------------------------

function publicState() {
  const info = !state.demo && state.connected && liveEngine.info;
  return {
    ...state,
    track: info ? info.trackName : null,
    showOutOfCar: settings.data.showOutOfCar,
    demoCars: settings.data.demoCars,
    demoGrids: Object.entries(GRIDS).map(([id, g]) => [id, g.title]),
    widgets: settings.data.widgets,
    sizes: Object.fromEntries(Object.keys(WIDGETS).map((id) => [id, overlays.sizeOf(id)])),
    places: Object.fromEntries(Object.keys(WIDGETS).map((id) => [id, overlays.bounds(id)])), // on the desktop, as are the screens
    screens: overlays.monitors(), // left to right
    monitor: settings.data.monitor,
    references: settings.data.references, // 'track|car' -> the lap marked to race against
    hotkeys: HOTKEYS,
  };
}

function pushState() {
  if (manager) manager.webContents.send('state', publicState());
  updateTray();
}

// The window was minimized so that the sim can be seen while arranging.
let tucked = false;

function setEdit(on) {
  state.edit = on;
  if (!on && tucked) {
    tucked = false;
    if (manager && manager.isMinimized()) manager.restore();
  }
  if (on) state.hidden = false;
  overlays.setEdit(on);
  pushState();
}

/** Overlays cannot be drawn over exclusive fullscreen; read iRacing's own setting to warn. */
function checkFullscreen() {
  let on = false;
  try {
    const ini = fs.readFileSync(path.join(app.getPath('documents'), 'iRacing', 'rendererDX11Monitor.ini'), 'latin1');
    on = /^\s*fullScreen\s*=\s*1/m.test(ini);
  } catch { /* iRacing not installed here */ }
  if (on !== state.fullscreen) {
    state.fullscreen = on;
    pushState();
  }
}

// ---- windows ----------------------------------------------------------------

function openManager() {
  if (manager) {
    if (manager.isMinimized()) manager.restore();
    manager.show();
    manager.focus();
    return;
  }
  manager = new BrowserWindow({
    width: 1280, height: 800, minWidth: 960, minHeight: 600,
    title: 'Apex Overlay', backgroundColor: '#0a0a0b', autoHideMenuBar: true, icon: icon(),
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#111113', symbolColor: '#a1a1a8', height: 40 },
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  manager.removeMenu();
  manager.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  manager.webContents.on('will-navigate', (e) => e.preventDefault());
  manager.on('focus', checkFullscreen);
  manager.on('restore', () => { tucked = false; }); // brought back by hand: leave it there
  manager.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    tucked = false;
    manager.hide(); // arranging goes on: the hotkey or the tray menu ends it
  });
  manager.on('closed', () => { manager = null; });
  manager.loadFile(path.join(__dirname, '..', 'manager', 'manager.html'));
}

/** Three slanted bars, drawn here so the project needs no binary assets. */
function icon() {
  const n = 32;
  const px = Buffer.alloc(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = x + (y - 16) * 0.35;
      const bar = [[4, 12], [13, 6], [22, 2]].findIndex(([x0, top]) => u >= x0 && u < x0 + 6 && y >= top && y < 29);
      if (bar < 0) continue;
      px.set(bar === 2 ? [0xb8, 0xd3, 0x20, 255] : [0xf5, 0xf5, 0xf5, 255], (y * n + x) * 4); // BGRA: the window's accent
    }
  }
  return nativeImage.createFromBitmap(px, { width: n, height: n });
}

function updateTray() {
  const key = [state.connected, state.edit, state.hidden, state.recording].join();
  if (!tray || key === trayKey) return;
  trayKey = key;
  tray.setToolTip(`Apex Overlay: ${state.connected ? 'iRacing connected' : 'waiting for iRacing'}${state.recording ? ', recording' : ''}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open settings', click: openManager },
    { label: 'Move overlays', type: 'checkbox', checked: state.edit, click: () => setEdit(!state.edit) },
    { label: 'Hide overlays', type: 'checkbox', checked: state.hidden, click: toggleHidden },
    { type: 'separator' },
    { label: 'Record race', type: 'checkbox', checked: state.recording, click: toggleRecording },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

function toggleHidden() {
  state.hidden = !state.hidden;
  if (state.hidden && state.edit) setEdit(false);
  pushState();
}

const comboOf = (lap) => `${lap.track.id}|${lap.car.id}`;

/**
 * The lap to race against on the track and in the car of the sim: the one marked in Telemetry, else the fastest
 * whole lap there is of them, whoever drove it. Looked up anew whenever either may have changed.
 */
async function updateReference() {
  const { info } = lapRecorder;
  let lap = null;
  if (info) {
    const all = (await laps.list()).filter((l) => comboOf(l) === comboOf(info));
    lap = all.find((l) => l.id === settings.data.references[comboOf(info)]) || all.filter((l) => l.counted && !l.pit).sort((x, y) => x.time - y.time)[0] || null;
  }
  const id = lap ? lap.id : '';
  if (id === reference.id) return;
  reference.id = id;
  const full = lap && await laps.load(id);
  if (reference.id !== id) return; // another one was asked for meanwhile
  liveEngine.setReference(full ? { time: full.data.time, name: lap.driver ? lap.driver.name : 'You' } : null);
}

/**
 * Every whole lap of yours is kept for the Telemetry page. `slot`: what holds a single lap, the one before giving
 * way to this one: the fastest of the others in a session.
 */
async function saveLap(lap, slot = null) {
  let lapError = '';
  try {
    const saved = await laps.save(lap, slot);
    if (saved && slot === null && !quitting) await roads.learn(lap); // before the window hears of the lap: it shows the track as known by then
    if (saved && manager && !quitting) manager.webContents.send('lap', saved);
    if (saved && !quitting) await updateReference(); // it may be the fastest there is now
  } catch (err) {
    console.error('Lap not saved:', err);
    lapError = err.message;
  }
  if (lapError === state.lapError) return;
  state.lapError = lapError;
  if (!quitting) pushState();
}

/** Saves what the sim tells to a file, to look into later. It is off again after a restart. */
function toggleRecording() {
  state.recording = !state.recording;
  state.recordError = '';
  if (state.recording) recorder.start();
  else recorder.stop();
  pushState();
}

// ---- wiring -----------------------------------------------------------------

function wireIpc() {
  const fromManager = (fn) => (e, ...args) => {
    if (manager && e.sender === manager.webContents) fn(...args);
  };
  const known = (id) => Object.prototype.hasOwnProperty.call(WIDGETS, id);
  const apply = (id) => {
    overlays.sync();
    overlays.configure(id);
    pushState();
    if (previews.has(id)) previews.set(id, 0); // shown at once, however rarely the overlay is refreshed
  };

  ipcMain.handle('manager-load', () => ({
    catalogue: Object.entries(WIDGETS).map(([id, { group, title, about, options }]) => ({ id, group, title, about, options })),
    state: publicState(),
  }));
  ipcMain.handle('laps-list', () => laps.list());
  ipcMain.handle('laps-load', (e, id) => laps.load(id));
  ipcMain.handle('road-load', (e, trackId) => (typeof trackId === 'string' ? roads.of(trackId) : null));
  ipcMain.handle('road-again', (e, trackId) => isManager(e) && typeof trackId === 'string' && roads.again(trackId));
  const isManager = (e) => !!manager && e.sender === manager.webContents;
  const then = async (work) => { // what is in the list has changed, and with it maybe the lap to race against
    const done = await work;
    await updateReference();
    return done;
  };
  ipcMain.handle('laps-delete', (e, ids) => (isManager(e) && Array.isArray(ids) ? then(laps.remove(ids, (file) => shell.trashItem(file))) : { gone: [], error: null }));
  ipcMain.handle('laps-restore', (e) => (isManager(e) ? then(laps.restore()) : []));
  // Laps from files of somebody else, or of your own from before: `intoId` is a lap of the track and car now shown.
  ipcMain.handle('laps-import', async (e, intoId) => {
    if (!isManager(e)) return { added: [], skipped: 0, errors: [] };
    const { canceled, filePaths } = await dialog.showOpenDialog(manager, {
      title: 'Import laps', properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Laps: iRacing telemetry, Apex Overlay, Garage 61 table', extensions: ['ibt', 'lap', 'csv'] }],
    });
    if (canceled || !filePaths.length) return { added: [], skipped: 0, errors: [], canceled: true };
    const list = await laps.list();
    const own = list.filter((lap) => lap.by && !lap.driver).sort((x, y) => y.at - x.at)[0];
    const me = (lapRecorder.info && lapRecorder.info.driver) || (own ? own.by : '');
    return then(importFiles(filePaths, laps, { me, into: list.find((lap) => lap.id === intoId) || null }));
  });
  // `on`: this lap is the one to race against on its track with its car; off: the fastest one is again.
  ipcMain.on('reference-set', fromManager(async (id, on) => {
    const lap = (await laps.list()).find((l) => l.id === id);
    if (!lap) return;
    if (on) settings.data.references[comboOf(lap)] = id;
    else delete settings.data.references[comboOf(lap)];
    settings.save();
    pushState();
    await updateReference();
  }));
  ipcMain.handle('races-list', () => races.list());
  ipcMain.handle('races-delete', (e, id) => (isManager(e) ? races.remove(id, (file) => shell.trashItem(file)).catch(() => false) : false));
  ipcMain.on('laps-reveal', fromManager((id) => {
    const file = laps.fileOf(id);
    if (file) shell.showItemInFolder(file);
  }));
  ipcMain.on('widget-set', fromManager((id, change) => {
    if (!known(id)) return;
    if (Number.isInteger(change.monitor)) overlays.moveTo(id, change.monitor);
    const half = () => Math.round((overlays.sizeOf(id).w * settings.widget(id).scale) / 2);
    const { x, y, scale } = settings.widget(id);
    const before = half();
    settings.patch(id, change);
    if (WIDGETS[id].fromCentre && x !== undefined && scale === settings.widget(id).scale) settings.patch(id, { x: x + before - half(), y });
    apply(id);
  }));
  ipcMain.on('widget-reset', fromManager((id) => {
    if (!known(id)) return;
    settings.resetWidget(id);
    apply(id);
  }));
  ipcMain.on('preview-set', fromManager((ids) => {
    previews.clear();
    for (const id of [].concat(ids)) if (known(id)) previews.set(id, 0);
  }));
  ipcMain.on('app-set', fromManager((change) => {
    if (typeof change.edit === 'boolean') setEdit(change.edit);
    if (change.edit === true && change.demo === undefined) { // Move, not the demo race: its settings are here
      tucked = true;
      manager.minimize();
    }
    if (typeof change.demo === 'boolean') state.demo = change.demo;
    if (typeof change.hidden === 'boolean' && change.hidden !== state.hidden) toggleHidden();
    if (typeof change.recording === 'boolean' && change.recording !== state.recording) toggleRecording();
    if ((change.monitor === 'auto' || overlays.monitors()[change.monitor]) && change.monitor !== settings.data.monitor) overlays.setMain(change.monitor);
    if (typeof change.showOutOfCar === 'boolean') {
      settings.data.showOutOfCar = change.showOutOfCar;
      settings.save();
    }
    if (Object.hasOwn(GRIDS, change.demoCars) && change.demoCars !== settings.data.demoCars) {
      settings.data.demoCars = change.demoCars;
      settings.save();
      stopDemo(); // the next tick starts it with the other cars
    }
    pushState();
  }));
  ipcMain.on('drag-start', (e, mode) => overlays.startDrag(e.sender, mode === 'scale' ? 'scale' : 'move'));
  ipcMain.on('drag-end', () => overlays.endDrag());
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', openManager);
  app.on('before-quit', () => {
    quitting = true;
    if (overlays) overlays.quitting = true;
    // Windows are destroyed next; nothing may draw into them any more.
    timers.forEach(clearInterval);
    if (overlays) overlays.endDrag();
  });
  app.on('window-all-closed', () => { /* lives in the tray */ });
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    if (settings) settings.flush();
    if (recorder) recorder.stop();
    if (lapRecorder) {
      lapRecorder.restart(); // the last lap may still be waiting for its time
      rivalRecorder.restart();
      raceLog.restart(); // a race left before its end is told as far as it went
      laps.finish();
    }
    if (live) live.close();
  });

  app.whenReady().then(() => {
    const dir = app.getPath('userData');
    settings = new Settings(path.join(dir, 'settings.json'));
    overlays = new Overlays(settings);
    overlays.onSettings = pushState;
    live = new LiveSource({ names: [...new Set([...VAR_NAMES, ...LAP_VARS, ...RIVAL_VARS])] });
    recorder = new Recorder(path.join(dir, 'recordings'), (err) => {
      console.error('Recording stopped:', err);
      Object.assign(state, { recording: false, recordError: err.message });
      if (!quitting) pushState();
    });
    laps = new LapStore(path.join(dir, 'laps'));
    races = new RaceStore(path.join(dir, 'races'));
    raceLog = new RaceLog((report) => {
      if (quitting) return races.saveNow(report);
      return races.save(report).then((saved) => { if (manager && !quitting) manager.webContents.send('race', saved); }).catch((err) => console.error('Race report not saved:', err));
    });
    roads = new RoadStore(path.join(dir, 'tracks'));
    lapRecorder = new LapRecorder((lap) => saveLap(lap), (trackId) => roads.wants(trackId));
    rivalRecorder = new RivalRecorder((lap) => saveLap(lap, `rival ${lap.meta.session.at}`), (t, now) => lapRecorder.sessionOf(t, now));
    liveEngine = new Engine({ pitStore: new PitStore(path.join(dir, 'tracks')) });

    wireIpc();
    if (!globalShortcut.register(HOTKEYS.edit, () => setEdit(!state.edit))) state.badHotkeys.push(HOTKEYS.edit);
    if (!globalShortcut.register(HOTKEYS.hide, toggleHidden)) state.badHotkeys.push(HOTKEYS.hide);

    tray = new Tray(icon().resize({ width: 16, height: 16 }));
    tray.on('click', openManager);
    openManager();
    checkFullscreen();
    updateTray();
    overlays.sync();

    const relayout = () => {
      overlays.configureAll();
      pushState();
    };
    screen.on('display-added', relayout);
    screen.on('display-removed', relayout);
    screen.on('display-metrics-changed', relayout);

    timers.push(setInterval(tick, POLL_MS), setInterval(() => overlays.keepOnTop(), 3000));
  });
}

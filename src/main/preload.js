'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const listen = (channel) => (fn) => ipcRenderer.on(channel, (_e, payload) => fn(payload));

contextBridge.exposeInMainWorld('apex', {
  // overlay windows
  onConfig: listen('config'),
  onData: listen('data'),
  startDrag: (mode) => ipcRenderer.send('drag-start', mode),
  endDrag: () => ipcRenderer.send('drag-end'),
  // manager window
  load: () => ipcRenderer.invoke('manager-load'),
  onState: listen('state'),
  onPreview: listen('preview'),
  setWidget: (id, change) => ipcRenderer.send('widget-set', id, change),
  resetWidget: (id) => ipcRenderer.send('widget-reset', id),
  preview: (ids) => ipcRenderer.send('preview-set', ids),
  listLaps: () => ipcRenderer.invoke('laps-list'),
  loadLap: (id) => ipcRenderer.invoke('laps-load', id),
  loadRoad: (trackId) => ipcRenderer.invoke('road-load', trackId),
  learnRoadAgain: (trackId) => ipcRenderer.invoke('road-again', trackId),
  deleteLaps: (ids) => ipcRenderer.invoke('laps-delete', ids),
  restoreLaps: () => ipcRenderer.invoke('laps-restore'),
  importLaps: (intoId) => ipcRenderer.invoke('laps-import', intoId),
  revealLap: (id) => ipcRenderer.send('laps-reveal', id),
  setReference: (id, on) => ipcRenderer.send('reference-set', id, on),
  onLap: listen('lap'),
  listRaces: () => ipcRenderer.invoke('races-list'),
  deleteRace: (id) => ipcRenderer.invoke('races-delete', id),
  onRace: listen('race'),
  setApp: (change) => ipcRenderer.send('app-set', change),
});

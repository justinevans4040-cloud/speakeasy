'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => {
  const fn = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
};

contextBridge.exposeInMainWorld('speakeasy', Object.freeze({
  info: () => ipcRenderer.invoke('app:info'),
  license: Object.freeze({
    get: () => ipcRenderer.invoke('license:get'),
    refresh: () => ipcRenderer.invoke('license:refresh'),
    purchase: (plan) => ipcRenderer.invoke('license:purchase', plan),
    onChange: on('license:changed'),
    onPaywall: on('license:paywall'),
  }),
  models: Object.freeze({
    list: () => ipcRenderer.invoke('models:list'),
    download: (id) => ipcRenderer.invoke('models:download', id),
    cancel: (id) => ipcRenderer.invoke('models:cancel', id),
    remove: (id) => ipcRenderer.invoke('models:remove', id),
    onProgress: on('models:progress'),
  }),
  files: Object.freeze({
    save: (opts) => ipcRenderer.invoke('files:save', opts),
    reveal: (p) => ipcRenderer.invoke('files:reveal', p),
  }),
  openExternal: (key) => ipcRenderer.invoke('open:external', key),
  setPrefs: (p) => ipcRenderer.invoke('prefs:set', p),
  dictation: Object.freeze({ onToggle: on('dictation:toggle') }),
  anywhere: Object.freeze({
    onStart: on('anywhere:start'),
    onStop: on('anywhere:stop'),
    state: (s) => ipcRenderer.invoke('anywhere:state', s),
    deliver: (text) => ipcRenderer.invoke('anywhere:deliver', text),
    cancel: () => ipcRenderer.invoke('anywhere:cancel'),
  }),
  overlay: Object.freeze({ onState: on('overlay:state') }),
  selftest: Object.freeze({ onRun: on('selftest:run'), result: (r) => ipcRenderer.invoke('selftest:result', r) }),
}));

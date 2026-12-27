// мост для своих кнопок окна (без системной рамки): свернуть, развернуть, закрыть и состояние «развёрнуто»
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('stellarWin', {
  minimize: () => ipcRenderer.send('win', 'min'),
  toggleMaximize: () => ipcRenderer.send('win', 'max'),
  close: () => ipcRenderer.send('win', 'close'),
  isMaximized: () => ipcRenderer.sendSync('win-ismax'),
  hz: () => ipcRenderer.sendSync('win-hz'),
  startResize: edge => ipcRenderer.send('win-resize', edge),
  endResize: () => ipcRenderer.send('win-resize-end'),
  onState: cb => ipcRenderer.on('win-state', (e, max) => cb(max)),
});
// файлы и окно для разделов страницы (библиотека, плеер, запись, система)
contextBridge.exposeInMainWorld('stellarApp', {
  open: o => ipcRenderer.invoke('app-open', o || {}),
  read: p => ipcRenderer.invoke('app-read', p),
  scan: (dir, exts) => ipcRenderer.invoke('app-scan', dir, exts),
  save: o => ipcRenderer.invoke('app-save', o),
  shot: toFile => ipcRenderer.invoke('app-shot', !!toFile),
  show: p => ipcRenderer.invoke('app-show', p),
  win: (cmd, v) => ipcRenderer.send('app-win', cmd, v),
  isFull: () => ipcRenderer.sendSync('app-isfull'),
  onFull: cb => ipcRenderer.on('win-full', (e, on, info) => cb(on, info)),
  onMorph: cb => ipcRenderer.on('win-morph', (e, on) => cb(on)),
});

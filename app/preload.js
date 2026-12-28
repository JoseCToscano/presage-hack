// Narrow bridge between the sandboxed page and the main process.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pause', {
  startCamera: () => ipcRenderer.invoke('camera:start'),
  stopCamera: () => ipcRenderer.invoke('camera:stop'),
  mode: () => ipcRenderer.invoke('app:mode'),
  onSignal: (cb) => ipcRenderer.on('signal', (_e, msg) => cb(msg)),
});

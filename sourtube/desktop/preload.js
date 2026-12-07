// The few things a page can ask the app to do. main.js checks which page is asking: only the app's own
// connect page may choose a server, and only this computer's own SourTube may change how it is shared.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sourtube', {
  connect: (address) => ipcRenderer.invoke('connect', address),
  changeServer: () => ipcRenderer.send('change-server'),
  // Run SourTube on this computer itself, without a separate server.
  useThisComputer: () => ipcRenderer.invoke('use-this-computer'),
  info: () => ipcRenderer.invoke('info'),
  setShare: (on) => ipcRenderer.invoke('set-share', !!on),
});

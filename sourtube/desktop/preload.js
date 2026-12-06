// The only thing a page can ask the app to do: connect to a server. main.js accepts it from the connect page only.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sourtube', {
  connect: (address) => ipcRenderer.invoke('connect', address),
});

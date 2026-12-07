// The only things a page can ask the app to do: connect to a server (main.js accepts that from the
// connect page only) and show the connect page again.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sourtube', {
  connect: (address) => ipcRenderer.invoke('connect', address),
  changeServer: () => ipcRenderer.send('change-server'),
});

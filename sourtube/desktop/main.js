// SourTube for computers. The app is a window onto your SourTube server (which runs on your Umbrel and
// streams the videos); this file only remembers where that server is and keeps the window pointed at it.
'use strict';
const { app, BrowserWindow, Menu, ipcMain, net, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { normalizeServer, sameMachine, isWeb } = require('./lib/address');

// Shorts start playing with sound as you swipe, like a video app should.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Nothing that is watched is kept: video goes from the server to the screen, never to the disk.
app.commandLine.appendSwitch('disable-http-cache');

const configFile = () => path.join(app.getPath('userData'), 'config.json');
function readServer() {
  try { return normalizeServer(JSON.parse(fs.readFileSync(configFile(), 'utf8')).server); } catch { return ''; }
}
function saveServer(server) {
  fs.mkdirSync(path.dirname(configFile()), { recursive: true });
  fs.writeFileSync(configFile(), JSON.stringify({ server }, null, 2));
}

let win = null;
let server = '';

function showConnect(error) {
  win.loadFile(path.join(__dirname, 'connect.html'), { query: { error: error || '', current: server || '' } });
}

function showServer() {
  win.loadURL(server);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 380,
    minHeight: 500,
    title: 'SourTube',
    backgroundColor: '#0f1115',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const wc = win.webContents;
  // The window stays on the server (and Umbrel's login page); every other link opens in the normal browser.
  wc.on('will-navigate', (event, target) => {
    if (target.startsWith('file:') || (server && sameMachine(target, server))) return;
    event.preventDefault();
    if (isWeb(target)) shell.openExternal(target);
  });
  wc.setWindowOpenHandler(({ url }) => {
    if (isWeb(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || url.startsWith('file:')) return; // -3: a navigation that was replaced by another
    showConnect(`Could not reach ${server} (${description || 'no answer'}). Is the SourTube server running, and is this computer on the same network?`);
  });
  wc.on('page-title-updated', (event) => {
    if (!wc.getURL().startsWith('file:')) return;
    event.preventDefault();
    win.setTitle('SourTube');
  });
  win.on('closed', () => { win = null; });

  if (server) showServer(); else showConnect();
}

ipcMain.handle('connect', async (event, address) => {
  // Only the app's own connect page may change the server, never a page loaded from the network.
  if (!event.senderFrame || !event.senderFrame.url.startsWith('file:')) return { ok: false, error: 'Not allowed from this page.' };
  let next;
  try { next = normalizeServer(address); } catch (e) { return { ok: false, error: e.message }; }
  try {
    // Any answer will do: behind Umbrel's login the server answers with a redirect to the login page.
    await net.fetch(next + '/api/state', { redirect: 'manual', signal: AbortSignal.timeout(8000) });
  } catch {
    return { ok: false, error: `Nothing answered at ${next}. Check the address, and that this computer is on the same network as your Umbrel.` };
  }
  server = next;
  saveServer(server);
  showServer();
  return { ok: true };
});

ipcMain.on('change-server', () => { if (win) showConnect(); });

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'SourTube',
      submenu: [
        { label: 'Home', accelerator: 'CmdOrCtrl+H', visible: !isMac, click: () => server && win && showServer() },
        { label: 'Change server…', click: () => win && showConnect() },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' },
        ...(isMac ? [] : [{ type: 'separator' }, { role: 'quit' }]),
      ],
    },
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(() => {
    server = readServer();
    // A video page needs full screen and nothing else (no camera, microphone, location, notifications).
    session.defaultSession.setPermissionRequestHandler((_wc, permission, allow) => allow(permission === 'fullscreen'));
    buildMenu();
    createWindow();
    app.on('activate', () => { if (!win) createWindow(); });
  });

  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}

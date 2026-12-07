// SourTube for computers. The app is a window onto a SourTube server, which finds the videos and passes
// the streams along. That server is either somewhere else (your Umbrel), or this computer itself: the
// same server program is packed into the app and started here when "Use this computer" is chosen.
'use strict';
const { app, BrowserWindow, Menu, ipcMain, net, session, shell } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { normalizeServer, sameMachine, isWeb } = require('./lib/address');
const { readConfig, lanAddresses } = require('./lib/config');

// Shorts start playing with sound as you swipe, like a video app should.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Nothing that is watched is kept: video goes from the server to the screen, never to the disk.
app.commandLine.appendSwitch('disable-http-cache');

const configFile = () => path.join(app.getPath('userData'), 'config.json');
function loadConfig() {
  try { return readConfig(JSON.parse(fs.readFileSync(configFile(), 'utf8'))); } catch { return readConfig(null); }
}
function saveConfig() {
  fs.mkdirSync(path.dirname(configFile()), { recursive: true });
  fs.writeFileSync(configFile(), JSON.stringify(config, null, 2));
}

let win = null;
let config = readConfig(null);
let server = ''; // the address the window shows: config.server, or this computer's own server
let builtin = null; // { mod, port, origin } once the server inside the app is running

// ---- the server inside the app ----

const PORT = 3418; // the same number the Umbrel app uses, so one address habit fits both
const listenHost = () => (config.share ? '0.0.0.0' : '127.0.0.1');

async function listen(mod) {
  try {
    return await mod.start({ port: builtin?.port || PORT, host: listenHost() });
  } catch (e) {
    if (e.code !== 'EADDRINUSE' || builtin) throw e;
    return mod.start({ port: 0, host: listenHost() }); // 3418 is taken by something else: any free port
  }
}

async function startBuiltin() {
  if (builtin) return builtin;
  // In the installed app the server's files sit inside the app; while developing, next to it.
  const dir = app.isPackaged ? path.join(__dirname, 'server') : path.join(__dirname, '..', 'server');
  Object.assign(process.env, {
    ST_DATA: path.join(app.getPath('userData'), 'server'), // settings, sign-in and yt-dlp; never video
    ST_NO_LISTEN: '1',
    ST_ENGINE: 'binary',
    ST_STRICT_HOST: '1',
  });
  const mod = await import(pathToFileURL(path.join(dir, 'src', 'index.js')).href);
  const port = await listen(mod);
  builtin = { mod, port, origin: `http://127.0.0.1:${port}` };
  return builtin;
}

// Sharing on or off means listening on the network or only on this computer: reopen the port.
async function relisten() {
  if (!builtin) return;
  const { mod } = builtin;
  await new Promise((done) => { mod.server.close(done); mod.server.closeAllConnections(); });
  await listen(mod);
}

function info() {
  const on = config.mode === 'builtin' && !!builtin;
  return {
    builtin: on,
    share: on && config.share,
    port: on ? builtin.port : 0,
    addresses: on && config.share ? lanAddresses(os.networkInterfaces(), builtin.port) : [],
  };
}

const fromConnectPage = (event) => !!event.senderFrame && event.senderFrame.url.startsWith('file:');
const fromBuiltin = (event) => !!builtin && !!event.senderFrame && event.senderFrame.url.startsWith(builtin.origin + '/');

function showConnect(error) {
  win.loadFile(path.join(__dirname, 'connect.html'), { query: { error: error || '', current: config.server || '', local: '1' } });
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

  if (config.mode === 'builtin') {
    startBuiltin().then((b) => { server = b.origin; if (win) showServer(); })
      .catch((e) => { console.error(e); if (win) showConnect('SourTube could not start on this computer: ' + (e.message || e)); });
  } else if (server) showServer();
  else showConnect();
}

ipcMain.handle('connect', async (event, address) => {
  // Only the app's own connect page may change the server, never a page loaded from the network.
  if (!fromConnectPage(event)) return { ok: false, error: 'Not allowed from this page.' };
  let next;
  try { next = normalizeServer(address); } catch (e) { return { ok: false, error: e.message }; }
  try {
    // Any answer will do: behind Umbrel's login the server answers with a redirect to the login page.
    await net.fetch(next + '/api/state', { redirect: 'manual', signal: AbortSignal.timeout(8000) });
  } catch {
    return { ok: false, error: `Nothing answered at ${next}. Check the address, and that this computer is on the same network as your Umbrel.` };
  }
  config = { ...config, mode: 'server', server: next };
  server = next;
  saveConfig();
  showServer();
  return { ok: true };
});

ipcMain.handle('use-this-computer', async (event) => {
  if (!fromConnectPage(event)) return { ok: false, error: 'Not allowed from this page.' };
  try {
    const b = await startBuiltin();
    config = { ...config, mode: 'builtin' };
    server = b.origin;
    saveConfig();
    showServer();
    return { ok: true };
  } catch (e) {
    console.error(e);
    return { ok: false, error: 'SourTube could not start on this computer: ' + (e.message || e) };
  }
});

ipcMain.handle('info', (event) => (fromBuiltin(event) ? info() : { builtin: false, share: false, port: 0, addresses: [] }));

ipcMain.handle('set-share', async (event, on) => {
  if (!fromBuiltin(event) || config.mode !== 'builtin') return info();
  const before = config.share;
  config = { ...config, share: on === true };
  try {
    await relisten();
    saveConfig();
  } catch (e) {
    console.error(e);
    config = { ...config, share: before };
    await relisten().catch(() => {});
  }
  return info();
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

// Used by the build (scripts/selftest.js): start the server inside the freshly packed app, without a
// window, and report whether it answers and whether yt-dlp's program for this kind of computer runs.
async function selfTest() {
  const report = { ok: false };
  try {
    const b = await startBuiltin();
    report.page = (await net.fetch(b.origin + '/')).status;
    report.player = (await net.fetch(b.origin + '/hls.min.js')).status;
    let state;
    for (let i = 0; i < 150; i++) {
      state = await (await net.fetch(b.origin + '/api/state')).json();
      if (state.ytdlp.version || state.ytdlp.lastError) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    Object.assign(report, { version: state.version, engine: state.ytdlp });
    report.ok = report.page === 200 && report.player === 200 && state.ytdlp.engine === 'binary' && !!state.ytdlp.version;
  } catch (e) {
    report.error = String((e && e.stack) || e);
  }
  if (process.env.SOURTUBE_SELFTEST_OUT) fs.writeFileSync(process.env.SOURTUBE_SELFTEST_OUT, JSON.stringify(report, null, 2));
  console.log('SELFTEST', JSON.stringify(report));
  app.exit(report.ok ? 0 : 1);
}

if (process.env.SOURTUBE_SELFTEST === '1') {
  app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'sourtube-selftest-')));
  app.whenReady().then(selfTest);
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(() => {
    config = loadConfig();
    server = config.mode === 'server' ? config.server : '';
    // A video page needs full screen and nothing else (no camera, microphone, location, notifications).
    session.defaultSession.setPermissionRequestHandler((_wc, permission, allow) => allow(permission === 'fullscreen'));
    buildMenu();
    createWindow();
    app.on('activate', () => { if (!win) createWindow(); });
  });

  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}

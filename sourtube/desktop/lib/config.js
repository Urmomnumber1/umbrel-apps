// What the app remembers between starts, and the addresses other devices can reach this computer at.
'use strict';
const { normalizeServer } = require('./address');

// mode 'server': the window shows a SourTube server somewhere else (an Umbrel, another computer).
// mode 'builtin': this computer is the server; `share` lets other devices on the network use it too.
function readConfig(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  let server = '';
  try { server = c.server ? normalizeServer(c.server) : ''; } catch { server = ''; }
  const mode = c.mode === 'builtin' ? 'builtin' : server ? 'server' : '';
  return { mode, server, share: c.share === true };
}

// IPv4 addresses of this computer on its networks, home-network ones first, as "address:port".
function lanAddresses(interfaces, port) {
  const found = [];
  for (const list of Object.values(interfaces || {})) {
    for (const a of list || []) {
      if (a.internal || (a.family !== 'IPv4' && a.family !== 4) || a.address.startsWith('169.254.')) continue;
      found.push(a.address);
    }
  }
  const home = (ip) => (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) ? 0 : 1);
  return [...new Set(found)].sort((a, b) => home(a) - home(b)).map((ip) => `${ip}:${port}`);
}

module.exports = { readConfig, lanAddresses };

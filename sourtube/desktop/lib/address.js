// Turns what someone types as "my Umbrel's address" into the address the app opens.
'use strict';

function normalizeServer(input) {
  let text = String(input || '').trim();
  if (!text) throw new Error('Type the address of your SourTube server.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = 'http://' + text;
  let url;
  try { url = new URL(text); } catch { throw new Error('That does not look like an address. Example: umbrel.local:3418'); }
  if (!/^https?:$/.test(url.protocol)) throw new Error('The address has to start with http:// or https://');
  if (!url.hostname) throw new Error('That does not look like an address. Example: umbrel.local:3418');
  return url.origin;
}

// Pages the app window may show: the server itself, and anything on the same machine
// (Umbrel's login page lives on another port of the same host).
function sameMachine(target, server) {
  try { return new URL(target).hostname === new URL(server).hostname; } catch { return false; }
}

const isWeb = (target) => /^https?:\/\//i.test(String(target || ''));

module.exports = { normalizeServer, sameMachine, isWeb };

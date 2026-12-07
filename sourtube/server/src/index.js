// SourTube: HTTP server. Serves the page, the JSON API it uses, and the stream proxy.
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as yt from './yt.js';
import { ApiError } from './yt.js';
import { parseCookieInput } from './cookies.js';
import { getAccount, saveAccount, clearAccount, getSettings, setSettings } from './store.js';
import { PREFIX, proxy } from './hlsproxy.js';
import { resolveStream, forgetStreams, StreamError, ytdlpState, updateYtdlp, startUpdater } from './streams.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, '..', 'public');
const VERSION = fs.readFileSync(path.join(HERE, '..', 'VERSION'), 'utf8').trim();
const HLS_JS = createRequire(import.meta.url).resolve('hls.js/dist/hls.min.js');
const PORT = Number(process.env.PORT || 8000);

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/icon-180.png': ['icon-180.png', 'image/png'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
};

const CSP = [
  "default-src 'self'",
  "img-src 'self' https: data:",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'self'",
].join('; ');

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 400_000) throw new ApiError(413, 'That is too much data.');
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new ApiError(400, 'The request was not valid JSON.'); }
}

// Changes must come from the app's own page: a JSON body, and no foreign Origin.
function sameOrigin(req) {
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === (req.headers['x-forwarded-host'] || req.headers.host); } catch { return false; }
}

function state() {
  const a = getAccount();
  return {
    version: VERSION,
    signedIn: !!a,
    account: a ? { name: a.name, avatar: a.avatar, savedAt: a.savedAt } : null,
    settings: getSettings(),
    ytdlp: ytdlpState(),
  };
}

// ---- SponsorBlock (sponsor reads inside videos) ----
const sponsorCache = new Map();
async function sponsorSegments(id) {
  if (!getSettings().sponsorBlock) return [];
  const hit = sponsorCache.get(id);
  if (hit && Date.now() - hit.at < 3600_000) return hit.segs;
  let segs = [];
  try {
    // Only the first 4 characters of the id's hash are sent, so the service cannot tell which video it is.
    const prefix = crypto.createHash('sha256').update(id).digest('hex').slice(0, 4);
    const base = process.env.ST_SPONSORBLOCK || 'https://sponsor.ajay.app';
    const r = await fetch(`${base}/api/skipSegments/${prefix}?categories=${encodeURIComponent('["sponsor","selfpromo"]')}`, { signal: AbortSignal.timeout(6000) });
    if (r.ok) {
      const mine = (await r.json()).find((v) => v.videoID === id);
      segs = (mine?.segments || [])
        .filter((s) => (s.actionType || 'skip') === 'skip' && Array.isArray(s.segment) && s.segment[1] > s.segment[0])
        .map((s) => ({ start: s.segment[0], end: s.segment[1], category: s.category }));
    }
  } catch { segs = []; }
  sponsorCache.set(id, { at: Date.now(), segs });
  if (sponsorCache.size > 500) sponsorCache.delete(sponsorCache.keys().next().value);
  return segs;
}

const ID = '([\\w-]{11})';
const routes = [];
const route = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern + '$'), fn });

route('GET', '/api/state', () => state());
route('POST', '/api/account', async (_m, _q, body) => {
  let parsed;
  try { parsed = parseCookieInput(body.cookies); } catch (e) { throw new ApiError(400, e.message, 'cookies'); }
  const { session, name, avatar } = await yt.checkCookies(parsed.header);
  saveAccount({ ...parsed, name, avatar });
  yt.adoptSession(session);
  return state();
});
route('DELETE', '/api/account', () => { clearAccount(); yt.resetSession(); return state(); });
route('POST', '/api/settings', (_m, _q, body) => {
  const before = getSettings();
  setSettings(body || {});
  if (getSettings().region !== before.region) yt.resetSession();
  if (getSettings().originalAudio !== before.originalAudio) forgetStreams();
  return state();
});
route('POST', '/api/ytdlp/update', async () => { await updateYtdlp(); return state(); });

route('GET', '/api/home', () => yt.home());
route('GET', '/api/subscriptions', () => yt.subscriptions());
route('GET', '/api/history', () => yt.history());
route('GET', '/api/playlists', () => yt.myPlaylists());
route('GET', '/api/channels', () => yt.myChannels());
route('GET', '/api/more', (_m, q) => yt.more(q.get('t') || ''));
route('GET', '/api/search', (_m, q) => {
  const term = (q.get('q') || '').trim().slice(0, 200);
  if (!term) throw new ApiError(400, 'Type something to search for.');
  return yt.search(term);
});
route('GET', '/api/suggest', (_m, q) => yt.suggest((q.get('q') || '').slice(0, 100)));
route('GET', '/api/playlist/([\\w-]{2,64})', (m) => yt.playlist(m[1]));
route('GET', '/api/queue', (_m, q) => {
  const v = q.get('v') || '';
  return yt.queue(q.get('list') || '', /^[\w-]{11}$/.test(v) ? v : '');
});
route('GET', `/api/video/${ID}`, (m) => yt.video(m[1]));
route('GET', `/api/video/${ID}/comments`, (m) => yt.comments(m[1]));
route('POST', `/api/video/${ID}/watched`, (m) => yt.markWatched(m[1]));
route('POST', `/api/video/${ID}/rate`, (m, _q, body) => yt.rate(m[1], body.action));
route('GET', '/api/channel/(UC[\\w-]{22}|@[^/?#]{1,60})', (m, q) => yt.channel(decodeURIComponent(m[1]), q.get('tab') || 'videos'));
route('POST', '/api/channel/(UC[\\w-]{22})/subscribe', (m, _q, body) => yt.subscribe(m[1], !!body.on));
route('GET', '/api/shorts', (_m, q) => {
  const start = q.get('start') || '';
  return yt.shorts(/^[\w-]{11}$/.test(start) ? start : '');
});
route('GET', `/api/short/${ID}`, (m) => yt.shortInfo(m[1]));
route('GET', `/api/stream/${ID}`, (m, q) => resolveStream(m[1], { fresh: q.get('fresh') === '1' }));
route('GET', `/api/sponsor/${ID}`, (m) => sponsorSegments(m[1]));

// The computer app's built-in server is only ever opened by number (127.0.0.1, or the computer's address
// on the home network). Refusing every other name stops a web page from reaching it through a domain
// name that was pointed at this computer.
const STRICT_HOST = process.env.ST_STRICT_HOST === '1';
export function hostIsNumber(header) {
  const h = String(header || '').trim().replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1').toLowerCase();
  return h === 'localhost' || net.isIP(h) !== 0;
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (STRICT_HOST && !hostIsNumber(req.headers.host)) return void res.writeHead(421, { 'content-type': 'text/plain' }).end('Open SourTube by its number address.');

  if (p.startsWith(PREFIX)) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end();
    return proxy(req, res, p);
  }

  if (p.startsWith('/api/')) {
    const r = routes.find((x) => x.method === req.method && x.re.test(p));
    if (!r) return json(res, 404, { error: 'Not found.' });
    try {
      let body = {};
      if (req.method !== 'GET') {
        if (!sameOrigin(req)) throw new ApiError(403, 'This request did not come from the app.');
        body = await readBody(req);
      }
      return json(res, 200, await r.fn(r.re.exec(p), url.searchParams, body));
    } catch (e) {
      if (e instanceof ApiError) return json(res, e.status, { error: e.message, code: e.code });
      if (e instanceof StreamError) return json(res, 502, { error: e.message, code: e.code });
      console.error(e);
      return json(res, 500, { error: 'Something went wrong on the server.' });
    }
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end();
  const file = p === '/hls.min.js' ? [HLS_JS, 'text/javascript; charset=utf-8'] : STATIC[p] && [path.join(PUBLIC, STATIC[p][0]), STATIC[p][1]];
  if (!file) return void res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
  fs.readFile(file[0], (err, data) => {
    if (err) return void res.writeHead(500).end();
    res.writeHead(200, {
      'content-type': file[1],
      'cache-control': 'no-cache',
      'content-security-policy': CSP,
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

export const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    console.error(e);
    if (!res.headersSent) json(res, 500, { error: 'Something went wrong on the server.' });
    else res.destroy();
  });
});

// Starts listening and keeps yt-dlp up to date. Resolves with the port that was opened.
export function start({ port = PORT, host } = {}) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      startUpdater();
      resolve(server.address().port);
    });
  });
}

// The computer app loads this file and starts the server itself (ST_NO_LISTEN=1); so do the tests.
if (process.env.ST_NO_LISTEN !== '1') {
  start().then((port) => console.log(`SourTube ${VERSION} listening on ${port}`));
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { server.close(); process.exit(0); });
}

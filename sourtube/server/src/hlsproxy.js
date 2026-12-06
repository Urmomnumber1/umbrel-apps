// Plays YouTube's own HLS streams through this server: playlists are rewritten so every
// link in them points back here, and segments are piped straight through to the viewer.
// Video data only ever passes through memory; it is never written to a file.
// Links are signed, so this can only fetch addresses that this server itself handed out.
import crypto from 'node:crypto';
import { Readable } from 'node:stream';

const SECRET = crypto.randomBytes(32);
// Streams only ever come from Google's video servers. ST_EXTRA_STREAM_HOSTS (exact host names, comma-separated)
// exists for development and tests, where a local test stream stands in for YouTube.
const EXTRA = (process.env.ST_EXTRA_STREAM_HOSTS || '').split(',').map((h) => h.trim()).filter(Boolean);
const ALLOWED = [/(^|\.)googlevideo\.com$/, /(^|\.)youtube\.com$/, { test: (h) => EXTRA.includes(h) }];
export const PREFIX = '/api/px/';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const hostAllowed = (allow, h) => allow.some((re) => re.test(h));

const sig = (u) => crypto.createHmac('sha256', SECRET).update(u).digest('base64url').slice(0, 22);

export function signUrl(u) {
  return PREFIX + sig(u) + '/' + Buffer.from(u).toString('base64url');
}

export function openUrl(path, allow = ALLOWED) {
  const m = /^\/api\/px\/([\w-]{22})\/([\w-]+)$/.exec(path);
  if (!m) return null;
  let u;
  try { u = Buffer.from(m[2], 'base64url').toString(); } catch { return null; }
  const want = Buffer.from(sig(u));
  const got = Buffer.from(m[1]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  try {
    const p = new URL(u);
    if (!/^https?:$/.test(p.protocol) || !hostAllowed(allow, p.hostname)) return null;
  } catch { return null; }
  return u;
}

// Rewrites every address in an HLS playlist (lines and URI="…" attributes) to a signed link to this server.
export function rewritePlaylist(text, baseUrl, sign = signUrl) {
  const abs = (u) => {
    try { return sign(new URL(u, baseUrl).href); } catch { return u; }
  };
  return text
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${abs(u)}"`);
      return abs(t);
    })
    .join('\n');
}

const isPlaylist = (type, u) => /mpegurl/i.test(type || '') || /\/(hls_playlist|hls_variant)\//.test(u) || /\.m3u8(\?|$)/.test(u);

async function fetchAllowed(u, headers, signal, allow) {
  let cur = u;
  for (let hop = 0; hop < 5; hop++) {
    const r = await fetch(cur, { headers, signal, redirect: 'manual' });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      const next = new URL(r.headers.get('location'), cur);
      if (!/^https?:$/.test(next.protocol) || !hostAllowed(allow, next.hostname)) throw new Error('redirect to a host that is not allowed');
      await r.body?.cancel();
      cur = next.href;
      continue;
    }
    return { r, url: cur };
  }
  throw new Error('too many redirects');
}

export async function proxy(req, res, path, allow = ALLOWED) {
  const u = openUrl(path, allow);
  if (!u) {
    res.writeHead(403, { 'content-type': 'text/plain' }).end('bad link');
    return;
  }
  const ac = new AbortController();
  res.on('close', () => ac.abort());
  const headers = { 'user-agent': UA };
  if (req.headers.range) headers.range = req.headers.range;
  let up;
  try {
    up = await fetchAllowed(u, headers, ac.signal, allow);
  } catch (e) {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' }).end('upstream error: ' + e.message);
    return;
  }
  const { r } = up;
  const type = r.headers.get('content-type') || '';
  if (r.ok && isPlaylist(type, up.url)) {
    const body = rewritePlaylist(await r.text(), up.url);
    res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl', 'cache-control': 'no-store' }).end(body);
    return;
  }
  // "no-store": the browser plays the data and forgets it; nothing is written to disk on either side.
  const out = { 'cache-control': 'no-store' };
  for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
    const v = r.headers.get(h);
    if (v) out[h] = v;
  }
  res.writeHead(r.status, out);
  if (!r.body || req.method === 'HEAD') return void res.end();
  Readable.fromWeb(r.body).on('error', () => res.destroy()).pipe(res);
}

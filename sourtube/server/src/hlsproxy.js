// Plays YouTube's own HLS streams through this server: playlists are rewritten so every
// link in them points back here, and segments are piped straight through to the viewer.
// Video data only ever passes through memory; it is never written to a file.
// Links are signed, so this can only fetch addresses that this server itself handed out.
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { getSettings } from './store.js';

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

// ---- which voice plays ----
// YouTube adds machine-translated ("auto-dubbed") voice tracks to many videos and marks one of them as the
// track to play. A stream's audio choices are listed in its master playlist, one EXT-X-MEDIA line each, and
// the address of each says what it is ("acont=original", "acont=dubbed-auto", ...).

const attr = (line, name) => {
  const m = new RegExp('(?:^|[:,])' + name + '=("([^"]*)"|[^,]*)').exec(line);
  return m ? (m[2] ?? m[1]) : '';
};
const setAttr = (line, name, value) => {
  const re = new RegExp('((?:^|[:,])' + name + '=)("[^"]*"|[^,]*)');
  return re.test(line) ? line.replace(re, '$1' + value) : line + ',' + name + '=' + value;
};

function unescapeAll(u) {
  let out = u;
  for (let i = 0; i < 2; i++) {
    try { out = decodeURIComponent(out); } catch { break; }
  }
  return out;
}

// 'original' | 'dubbed' | 'described' | '' (says nothing about itself)
export function audioKind(uri, name = '') {
  const u = unescapeAll(uri || '');
  if (/acont=original/i.test(u) || /\boriginal\b/i.test(name)) return 'original';
  if (/acont=dubbed/i.test(u) || /\bdubbed\b|auto-dub/i.test(name)) return 'dubbed';
  if (/acont=descriptive/i.test(u) || /\bdescripti(ve|on)\b/i.test(name)) return 'described';
  return '';
}

const sameLang = (a, b) => !!a && !!b && a.toLowerCase().split('-')[0] === b.toLowerCase().split('-')[0];

// Returns the lines of a master playlist with only the original voice left in every group of audio
// choices. `lang` is the video's own language when it is known (from yt-dlp); it is only used when the
// playlist itself does not say which track is the original. A playlist that gives no clue is left as it is.
export function keepOriginalAudio(lines, lang = '') {
  const drop = new Set();
  const edits = new Map();
  const groups = new Map();
  lines.forEach((line, i) => {
    const t = line.trim();
    if (!t.startsWith('#EXT-X-MEDIA:') || attr(t, 'TYPE') !== 'AUDIO') return;
    const g = attr(t, 'GROUP-ID');
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push({ i, kind: audioKind(attr(t, 'URI'), attr(t, 'NAME')), lang: attr(t, 'LANGUAGE') });
  });
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    let keep = list.filter((e) => e.kind === 'original');
    if (!keep.length && lang) {
      const plain = list.filter((e) => !e.kind && e.lang);
      keep = plain.filter((e) => e.lang.toLowerCase() === lang.toLowerCase());
      if (!keep.length) keep = plain.filter((e) => sameLang(e.lang, lang));
    }
    if (!keep.length && list.some((e) => e.kind === 'dubbed')) keep = list.filter((e) => !e.kind);
    if (!keep.length) continue;
    for (const e of list) {
      if (!keep.includes(e)) drop.add(e.i);
      else edits.set(e.i, setAttr(setAttr(lines[e.i], 'DEFAULT', e === keep[0] ? 'YES' : 'NO'), 'AUTOSELECT', 'YES'));
    }
  }
  // Some streams carry the voice inside each video quality instead; there, drop the dubbed qualities.
  const variants = [];
  lines.forEach((line, i) => {
    if (!line.trim().startsWith('#EXT-X-STREAM-INF:')) return;
    let j = i + 1;
    while (j < lines.length && (!lines[j].trim() || lines[j].trim().startsWith('#'))) j++;
    if (j < lines.length) variants.push({ i, j, kind: audioKind(lines[j]) });
  });
  if (variants.some((v) => v.kind === 'original')) {
    for (const v of variants) if (v.kind === 'dubbed' || v.kind === 'described') { drop.add(v.i); drop.add(v.j); }
  }
  if (!drop.size && !edits.size) return lines;
  return lines.map((line, i) => edits.get(i) ?? line).filter((_, i) => !drop.has(i));
}

// What streams.js learned about a stream when it looked it up (the video's own language), by master address.
const hints = new Map();
export function noteStream(url, hint) {
  hints.set(url, hint);
  if (hints.size > 600) hints.delete(hints.keys().next().value);
}

// Rewrites every address in an HLS playlist (lines and URI="…" attributes) to a signed link to this server.
// With `originalAudio`, translated voice tracks are taken out first.
export function rewritePlaylist(text, baseUrl, sign = signUrl, { originalAudio = false, lang = '' } = {}) {
  const abs = (u) => {
    try { return sign(new URL(u, baseUrl).href); } catch { return u; }
  };
  let lines = text.split(/\r?\n/);
  if (originalAudio) lines = keepOriginalAudio(lines, lang);
  return lines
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
    const body = rewritePlaylist(await r.text(), up.url, signUrl, { originalAudio: getSettings().originalAudio !== false, lang: hints.get(u)?.lang });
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

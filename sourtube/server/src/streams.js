// Finds the playable stream of a video with yt-dlp, and keeps yt-dlp itself up to date.
// YouTube changes often; yt-dlp follows within days, so the app updates it by itself (into the data folder)
// instead of waiting for a new app version.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, COOKIES_TXT, getSettings, getAccount } from './store.js';
import { signUrl, noteStream } from './hlsproxy.js';

const PKG_DIR = path.join(DATA_DIR, 'yt-dlp'); // a newer yt-dlp than the one in the image, if one was downloaded
const CACHE_DIR = path.join(DATA_DIR, 'cache');
const PYTHON = process.env.ST_PYTHON || 'python3';
const MAX_PARALLEL = 3;

function ytdlp(args, { timeout = 60_000 } = {}) {
  // ST_YTDLP replaces the whole command (used by the tests).
  const custom = process.env.ST_YTDLP;
  const cmd = custom || PYTHON;
  const full = custom ? args : ['-m', 'yt_dlp', ...args];
  const env = { ...process.env };
  if (!custom && fs.existsSync(path.join(PKG_DIR, 'yt_dlp', '__main__.py'))) env.PYTHONPATH = PKG_DIR;
  return run(cmd, full, { env, timeout });
}

function run(cmd, args, { env = process.env, timeout = 60_000 } = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err = (err + d).slice(-8000)));
    const t = setTimeout(() => p.kill('SIGKILL'), timeout);
    p.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out, err: String(e.message) }); });
    p.on('close', (code) => { clearTimeout(t); resolve({ code: code ?? -1, out, err }); });
  });
}

// ---- resolving a video ----

const cache = new Map(); // id -> { at, exp, value }
const inflight = new Map();
let running = 0;
const waiting = [];

async function slot() {
  if (running >= MAX_PARALLEL) await new Promise((r) => waiting.push(r));
  running++;
}
function release() {
  running--;
  waiting.shift()?.();
}

export class StreamError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// Turns yt-dlp's error text into a short reason the page can explain.
export function explain(stderr) {
  const line = (stderr.split('\n').filter((l) => l.startsWith('ERROR:')).pop() || stderr.trim().split('\n').pop() || 'yt-dlp failed').replace(/^ERROR:\s*(\[[^\]]+\]\s*)?([\w-]{11}:\s*)?/, '');
  if (/not a bot/i.test(line)) return new StreamError('bot', 'YouTube is asking this network to sign in before it plays videos. Sign in under Settings, or try again later.');
  if (/confirm your age|age-restricted/i.test(line)) return new StreamError('login', 'This video is age-restricted, so it only plays when you are signed in.');
  if (/members-only|join this channel/i.test(line)) return new StreamError('login', 'This video is for channel members only.');
  if (/private video/i.test(line)) return new StreamError('login', 'This video is private.');
  if (/video unavailable|has been removed|not available/i.test(line)) return new StreamError('gone', line);
  if (/premieres in|live event will begin|is offline/i.test(line)) return new StreamError('soon', line);
  if (/drm/i.test(line)) return new StreamError('drm', 'This video is DRM-protected and cannot be played here.');
  return new StreamError('failed', line.slice(0, 300));
}

// Picks what to play out of yt-dlp's format list. YouTube's own HLS stream is preferred:
// it has every quality, switches quality by itself, and iPhones play it without extra code.
export function choose(info, { originalAudio = true } = {}) {
  const formats = Array.isArray(info.formats) ? info.formats : [];
  const hls = formats.find((f) => f.manifest_url && /^m3u8/.test(f.protocol || '') && !f.has_drm);
  // yt-dlp marks the voice track a video was made with (as opposed to a translated one) with 10.
  const lang = formats.find((f) => f.language && f.language_preference === 10)?.language || '';
  const base = {
    id: info.id,
    title: info.title || '',
    duration: info.duration || 0,
    live: !!info.is_live,
    lang,
    chapters: (info.chapters || []).map((c) => ({ start: c.start_time, title: c.title })).filter((c) => c.title),
  };
  if (hls) return { ...base, type: 'hls', src: hls.manifest_url };
  const voice = (f) => (originalAudio ? f.language_preference ?? 0 : 0);
  const muxed = formats
    .filter((f) => f.url && /^https?$/.test(f.protocol || '') && f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none' && !f.has_drm)
    .sort((a, b) => voice(b) - voice(a) || (b.height || 0) - (a.height || 0));
  const best = muxed.filter((f) => voice(f) === voice(muxed[0]));
  const file = best.find((f) => (f.height || 0) <= 720) || best[best.length - 1];
  if (file) return { ...base, type: 'file', src: file.url, mime: file.ext === 'webm' ? 'video/webm' : 'video/mp4' };
  return null;
}

function expiry(src) {
  const m = /[/?&]expire[/=](\d{9,11})/.exec(src);
  const hard = m ? Number(m[1]) * 1000 - 10 * 60_000 : Infinity;
  return Math.min(Date.now() + 3 * 3600_000, hard);
}

let cookieTurn = Promise.resolve();

async function extract(id, withCookies) {
  const args = ['-J', '--no-playlist', '--no-warnings', '--no-progress', '--js-runtimes', 'node', '--cache-dir', CACHE_DIR, '--socket-timeout', '15'];
  if (withCookies) args.push('--cookies', COOKIES_TXT);
  if (process.env.ST_YTDLP_ARGS) args.push(...process.env.ST_YTDLP_ARGS.split(' ').filter(Boolean));
  args.push('--', `https://www.youtube.com/watch?v=${id}`);
  // yt-dlp writes refreshed cookies back to the file when it finishes, so signed-in lookups run one at a time.
  const turn = withCookies ? cookieTurn : Promise.resolve();
  let done;
  if (withCookies) cookieTurn = new Promise((r) => (done = r));
  await turn;
  await slot();
  let r;
  try { r = await ytdlp(args, { timeout: 90_000 }); } finally { release(); done?.(); }
  if (r.code !== 0) throw explain(r.err);
  let info;
  try { info = JSON.parse(r.out); } catch { throw new StreamError('failed', 'yt-dlp returned something unreadable.'); }
  const pick = choose(info, { originalAudio: getSettings().originalAudio !== false });
  if (!pick) throw new StreamError('failed', 'No playable stream was found for this video.');
  return pick;
}

// A changed setting can change which stream is right for a video.
export const forgetStreams = () => cache.clear();

export async function resolveStream(id, { fresh = false } = {}) {
  if (!/^[\w-]{11}$/.test(id)) throw new StreamError('gone', 'That is not a video id.');
  const hit = cache.get(id);
  if (hit && !fresh && hit.exp > Date.now()) return hit.value;
  if (inflight.has(id)) return inflight.get(id);

  const mode = getSettings().cookiesForStreams;
  const haveCookies = !!getAccount() && fs.existsSync(COOKIES_TXT);
  const job = (async () => {
    let pick;
    if (mode === 'always' && haveCookies) {
      pick = await extract(id, true);
    } else {
      try {
        pick = await extract(id, false);
      } catch (e) {
        // Retry signed in only when signing in can actually help.
        if (!(haveCookies && mode !== 'never' && e instanceof StreamError && ['bot', 'login'].includes(e.code))) {
          if (e instanceof StreamError && e.code === 'failed') considerUpdate('a video failed to load');
          throw e;
        }
        pick = await extract(id, true);
      }
    }
    if (pick.type === 'hls') noteStream(pick.src, { lang: pick.lang });
    const value = {
      id,
      type: pick.type,
      url: signUrl(pick.src),
      mime: pick.mime,
      title: pick.title,
      duration: pick.duration,
      live: pick.live,
      chapters: pick.chapters,
    };
    cache.set(id, { exp: pick.live ? Date.now() + 5 * 60_000 : expiry(pick.src), value });
    if (cache.size > 300) cache.delete(cache.keys().next().value);
    return value;
  })();
  inflight.set(id, job);
  try { return await job; } finally { inflight.delete(id); }
}

// ---- keeping yt-dlp current ----

const state = { version: '', latest: '', checkedAt: 0, updating: false, lastError: '' };
export const ytdlpState = () => ({ ...state });

const verNum = (v) => String(v || '').trim().split('.').map((n) => parseInt(n, 10) || 0);
export function newer(a, b) {
  const x = verNum(a);
  const y = verNum(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

export async function currentVersion() {
  const r = await ytdlp(['--version'], { timeout: 30_000 });
  state.version = r.code === 0 ? r.out.trim() : '';
  if (r.code !== 0) state.lastError = 'yt-dlp does not start: ' + r.err.trim().split('\n').pop();
  return state.version;
}

export async function updateYtdlp({ force = false } = {}) {
  if (state.updating || process.env.ST_YTDLP || process.env.ST_NO_UPDATE === '1') return ytdlpState();
  state.updating = true;
  state.lastError = '';
  try {
    await currentVersion();
    const r = await fetch('https://pypi.org/pypi/yt-dlp/json', { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error('PyPI answered ' + r.status);
    state.latest = (await r.json()).info?.version || '';
    state.checkedAt = Date.now();
    if (state.latest && (force || !state.version || newer(state.latest, state.version))) {
      const fresh = PKG_DIR + '.new';
      fs.rmSync(fresh, { recursive: true, force: true });
      const pip = await run(PYTHON, ['-m', 'pip', 'install', '--quiet', '--no-cache-dir', '--disable-pip-version-check', '--upgrade', '--target', fresh, 'yt-dlp[default]'], { timeout: 300_000 });
      if (pip.code !== 0) throw new Error('pip: ' + pip.err.trim().split('\n').pop());
      // Only switch over once the new copy has proven that it starts.
      const check = await run(PYTHON, ['-m', 'yt_dlp', '--version'], { env: { ...process.env, PYTHONPATH: fresh }, timeout: 30_000 });
      if (check.code !== 0) throw new Error('the downloaded yt-dlp does not start');
      const old = PKG_DIR + '.old';
      fs.rmSync(old, { recursive: true, force: true });
      if (fs.existsSync(PKG_DIR)) fs.renameSync(PKG_DIR, old);
      fs.renameSync(fresh, PKG_DIR);
      fs.rmSync(old, { recursive: true, force: true });
      cache.clear();
      await currentVersion();
      console.log('yt-dlp updated to', state.version);
    }
  } catch (e) {
    state.lastError = String(e.message || e);
    console.warn('yt-dlp update check failed:', state.lastError);
  } finally {
    state.updating = false;
  }
  return ytdlpState();
}

let lastAuto = 0;
function considerUpdate(why) {
  if (Date.now() - lastAuto < 3600_000) return;
  lastAuto = Date.now();
  console.log('Checking for a newer yt-dlp because', why);
  updateYtdlp().catch(() => {});
}

export function startUpdater() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  currentVersion().then((v) => console.log('yt-dlp', v || 'not found'));
  setTimeout(() => updateYtdlp().catch(() => {}), 30_000).unref();
  setInterval(() => updateYtdlp().catch(() => {}), 12 * 3600_000).unref();
}

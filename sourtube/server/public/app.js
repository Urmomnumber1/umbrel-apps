/* SourTube: the page. Plain JavaScript, no build step. Everything shown from YouTube is put on the page
   as text (never as HTML), so nothing in a title or comment can run as code. */
'use strict';

const view = document.getElementById('view');
let S = { signedIn: false, account: null, settings: {}, ytdlp: {}, version: '' };

// ---------- small helpers ----------

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false || kid === '') continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function icon(d, cls) {
  const s = document.createElementNS(SVG_NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  if (cls) s.setAttribute('class', cls);
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', d);
  s.append(p);
  return s;
}
const ICONS = {
  like: 'M7 10v10H3V10zm0 0 4-7c1.500 0 2.500 1 2.500 2.500V9H19a2 2 0 0 1 2 2.300l-1.200 7A2 2 0 0 1 17.800 20H7',
  dislike: 'M17 14V4h4v10zm0 0-4 7c-1.500 0-2.500-1-2.500-2.500V15H5a2 2 0 0 1-2-2.300l1.200-7A2 2 0 0 1 6.200 4H17',
  mute: 'M4 9h4l5-4v14l-5-4H4zm12 0 5 6m0-6-5 6',
  sound: 'M4 9h4l5-4v14l-5-4H4zm12-1a5 5 0 0 1 0 8m2.500-10.500a9 9 0 0 1 0 13',
  play: 'M8 5v14l11-7z',
  next: 'M6 5v14l9-7zM17 5v14',
  prev: 'M18 5v14l-9-7zM7 5v14',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-8 9c0-4 3.500-7 8-7s8 3 8 7',
};

async function api(path, method, body) {
  const opt = method ? { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) } : undefined;
  let r;
  try {
    r = await fetch(path, opt);
  } catch {
    throw Object.assign(new Error('The SourTube server is not answering.'), { code: 'offline' });
  }
  const data = await r.json().catch(() => ({ error: 'The server sent something unreadable.' }));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Request failed'), { code: data.code, status: r.status });
  return data;
}

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

const store = {
  get(k, fallback) {
    try { const v = localStorage.getItem('st:' + k); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(k, v) {
    try { localStorage.setItem('st:' + k, JSON.stringify(v)); } catch { /* storage full or blocked */ }
  },
};

// The SourTube apps (computer, iPhone, Android / TV) each offer the page a way to show their
// "which server?" screen again. In a plain browser there is none.
const shell = {
  desktop: window.sourtube?.changeServer ? window.sourtube : null,
  ios: window.webkit?.messageHandlers?.sourtube || null,
  android: window.SourTubeAndroid || null,
};
const changeServer = shell.desktop ? () => shell.desktop.changeServer()
  : shell.ios ? () => shell.ios.postMessage({ changeServer: true })
  : shell.android ? () => shell.android.changeServer()
  : null;

// TV remote mode: everything is reached with the arrow buttons and OK, and videos fill the screen.
// On by itself in the TV app and in TV browsers; Settings can turn it on or off for this device.
const TV = store.get('tv', null) ?? (!!shell.android?.isTv?.() || /\b(TV|Tizen|Web0S|WebOS|BRAVIA|HbbTV|CrKey|AFT[A-Z0-9]+)\b/.test(navigator.userAgent));
document.documentElement.classList.toggle('tv', TV);

// Play, pause, fast-forward and rewind buttons (a TV remote, a keyboard's media keys). The page that
// is playing something says what they do.
let mediaKeys = null;
window.sourtubeMediaKey = (name) => { mediaKeys?.(name); };

const clock = (secs) => {
  if (!Number.isFinite(secs)) return '';
  const s = Math.max(0, Math.floor(secs));
  const m = Math.floor(s / 60) % 60;
  const hrs = Math.floor(s / 3600);
  return (hrs ? hrs + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s % 60).padStart(2, '0');
};

const fmtViews = (v) => (v && /^[\d.,]+\s?[KMB]?$/i.test(v) ? v + ' views' : v || '');

function img(src, cls, alt = '') {
  return h('img', { class: cls, src, alt, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
}

function message(title, detail, action) {
  return h('div', { class: 'message' }, h('h2', { text: title }), detail && h('p', { text: detail }), action);
}

function errorBox(e, retry) {
  const signIn = e.code === 'signin' || e.code === 'expired';
  return message(
    signIn ? 'Sign in to see this' : 'That did not load',
    e.message,
    signIn ? h('a', { class: 'btn primary', href: '#/settings' }, 'Open Settings') : retry && h('button', { class: 'btn', onclick: retry }, 'Try again'),
  );
}

const spinner = () => h('div', { class: 'spinner', role: 'status', 'aria-label': 'Loading' });

// ---------- cards and lists ----------

function channelLink(c, cls = 'meta') {
  if (!c || !c.name) return null;
  return c.id ? h('a', { class: cls + ' chan', href: '#/channel/' + c.id, text: c.name }) : h('span', { class: cls, text: c.name });
}

function videoCard(it, compact, list) {
  const href = '#/watch/' + it.id + (list ? '?list=' + list : '');
  return h('article', { class: compact ? 'card compact' : 'card' },
    h('a', { class: 'thumb', href, 'aria-label': it.title },
      it.thumb && img(it.thumb),
      it.live ? h('span', { class: 'badge live', text: 'LIVE' }) : it.duration && h('span', { class: 'badge', text: it.duration })),
    h('div', { class: 'card-body' },
      !compact && it.channel?.avatar && (it.channel.id
        ? h('a', { href: '#/channel/' + it.channel.id, tabindex: '-1', 'aria-hidden': 'true' }, img(it.channel.avatar, 'avatar'))
        : img(it.channel.avatar, 'avatar')),
      h('div', { class: 'card-text' },
        h('a', { class: 'title', href, text: it.title, title: it.title }),
        channelLink(it.channel),
        h('div', { class: 'meta', text: [fmtViews(it.views), it.published].filter(Boolean).join(' · ') }))));
}

function shortCard(it) {
  return h('a', { class: 'short-card', href: '#/shorts/' + it.id },
    h('div', { class: 'thumb tall' }, it.thumb && img(it.thumb)),
    h('div', { class: 'title', text: it.title }),
    it.views && h('div', { class: 'meta', text: fmtViews(it.views) }));
}

function playlistCard(it) {
  const href = '#/playlist/' + it.id;
  return h('article', { class: 'card' },
    h('a', { class: 'thumb stack', href, 'aria-label': it.title }, it.thumb && img(it.thumb), it.count && h('span', { class: 'badge', text: it.count })),
    h('div', { class: 'card-body' }, h('div', { class: 'card-text' },
      h('a', { class: 'title', href, text: it.title }),
      channelLink(it.channel),
      h('div', { class: 'meta', text: 'Playlist' }))));
}

function channelCard(it) {
  return h('a', { class: 'channel-card', href: '#/channel/' + it.id },
    it.thumb && img(it.thumb, 'avatar big'),
    h('div', {},
      h('div', { class: 'title', text: it.title }),
      h('div', { class: 'meta', text: [it.handle, it.subs].filter(Boolean).join(' · ') }),
      it.description && h('div', { class: 'meta clamp2', text: it.description })));
}

// Renders a page of cards and keeps loading more as the bottom comes into view.
// Runs of Shorts inside a mixed list become a sideways-scrolling shelf, like on YouTube.
function feedList(parent, first, ctx, opts = {}) {
  const box = h('div', { class: 'feed' });
  parent.append(box);
  let next = first.next;
  let loading = false;
  let grid = null;
  let count = 0;
  const allShorts = first.items.length > 0 && first.items.every((i) => i.kind === 'short');

  const add = (items) => {
    let i = 0;
    while (i < items.length) {
      const it = items[i];
      if (it.kind === 'short' && !allShorts) {
        const run = [];
        while (i < items.length && items[i].kind === 'short') run.push(items[i++]);
        box.append(h('section', { class: 'shelf' }, h('h3', { text: 'Shorts' }), h('div', { class: 'shelf-row' }, run.map(shortCard))));
        grid = null;
        continue;
      }
      if (it.kind === 'channel') {
        box.append(channelCard(it));
        grid = null;
      } else {
        if (!grid) {
          grid = h('div', { class: allShorts ? 'grid shorts-grid' : opts.compact ? 'grid list' : 'grid' });
          box.append(grid);
        }
        grid.append(it.kind === 'short' ? shortCard(it) : it.kind === 'playlist' ? playlistCard(it) : videoCard(it, opts.compact, opts.list));
      }
      i++;
    }
    count += items.length;
  };

  add(first.items);
  if (!count) box.append(message(opts.emptyTitle || 'Nothing here yet', opts.emptyText));

  const sentinel = h('div', { class: 'sentinel' });
  parent.append(sentinel);
  let emptyPages = 0;
  const load = async () => {
    if (!next || loading || !ctx.alive()) return;
    loading = true;
    sentinel.replaceChildren(spinner());
    try {
      const page = await api('/api/more?t=' + encodeURIComponent(next));
      if (!ctx.alive()) return;
      next = page.next;
      add(page.items);
      emptyPages = page.items.length ? 0 : emptyPages + 1;
      if (emptyPages >= 3) next = null; // do not loop on a feed that keeps returning nothing
      sentinel.replaceChildren();
    } catch (e) {
      next = null;
      sentinel.replaceChildren(h('p', { class: 'meta center', text: e.message }));
    } finally {
      loading = false;
    }
    // The new page may not have filled the screen yet.
    if (next && sentinel.getBoundingClientRect().top < innerHeight + 600) load();
  };
  const io = new IntersectionObserver((en) => { if (en.some((x) => x.isIntersecting)) load(); }, { rootMargin: '600px' });
  io.observe(sentinel);
  ctx.onLeave(() => io.disconnect());
}

async function feedView(ctx, title, path, opts) {
  const head = title && h('h1', { class: 'page-title', text: title });
  view.replaceChildren(...[head, spinner()].filter(Boolean));
  try {
    const first = await api(path);
    if (!ctx.alive()) return;
    view.replaceChildren(...[head].filter(Boolean));
    feedList(view, first, ctx, opts);
  } catch (e) {
    if (ctx.alive()) view.replaceChildren(...[head, errorBox(e, () => route())].filter(Boolean));
  }
}

// ---------- the player ----------

// Connects a <video> to a stream from /api/stream. Returns { destroy, levels, setHeight }.
// iPhone, iPad and Safari play HLS by themselves, which is also what lets them send the video to an
// Apple TV with AirPlay and show it picture-in-picture. Every other browser gets hls.js.
const APPLE_HLS = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Android|Edg\//.test(navigator.userAgent)
  && !!document.createElement('video').canPlayType('application/vnd.apple.mpegurl');

function attachStream(video, stream, { onLevels, onFatal, onAudio, signal } = {}) {
  let hls = null;
  if (stream.type === 'hls' && !APPLE_HLS && window.Hls && Hls.isSupported()) {
    hls = new Hls({ maxBufferLength: 30, capLevelToPlayerSize: false });
    let recovered = 0;
    hls.on(Hls.Events.MANIFEST_PARSED, () => onLevels?.(heights()));
    // More than one voice track (for example translations) only shows up when "original audio" is off.
    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => onAudio?.(hls.audioTracks.map((t, i) => ({ i, name: t.name || t.lang || 'Track ' + (i + 1) })), hls.audioTrack));
    hls.on(Hls.Events.ERROR, (_e, d) => {
      if (!d.fatal) return;
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && recovered++ < 2) hls.recoverMediaError();
      else onFatal?.(d.type === Hls.ErrorTypes.NETWORK_ERROR ? 'network' : 'media');
    });
    hls.loadSource(stream.url);
    hls.attachMedia(video);
  } else {
    // Apple devices play HLS by themselves; a plain file plays everywhere.
    video.src = stream.url;
    video.addEventListener('error', () => onFatal?.('network'), { once: true, signal });
  }
  function heights() {
    return hls ? [...new Set(hls.levels.map((l) => l.height).filter(Boolean))].sort((a, b) => b - a) : [];
  }
  return {
    heights,
    // 0 means automatic. Otherwise the best level that is not taller than `want`.
    setHeight(want) {
      if (!hls) return;
      if (!want) { hls.currentLevel = -1; return; }
      let best = -1;
      hls.levels.forEach((l, i) => {
        if (l.height > want) return;
        const b = hls.levels[best];
        if (!b || l.height > b.height || (l.height === b.height && l.bitrate > b.bitrate)) best = i;
      });
      if (best < 0) best = hls.levels.reduce((m, l, i) => (l.height < hls.levels[m].height ? i : m), 0);
      hls.currentLevel = best;
    },
    setAudio(i) { if (hls) hls.audioTrack = i; },
    destroy() {
      if (hls) hls.destroy();
      else { video.removeAttribute('src'); video.load(); }
    },
  };
}

function linkify(text, onSeek) {
  const out = [];
  const re = /(https?:\/\/[^\s<>"]+)|(?<![\d:])(\d{1,2}:\d{2}(?::\d{2})?)(?![\d:])/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) {
      const url = m[1].replace(/[.,)]+$/, '');
      re.lastIndex = m.index + url.length;
      const yt = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/.exec(url);
      out.push(yt ? h('a', { href: '#/watch/' + yt[1], text: url }) : h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: url }));
      last = re.lastIndex;
    } else {
      const secs = m[2].split(':').reduce((a, n) => a * 60 + Number(n), 0);
      out.push(h('button', { class: 'stamp', type: 'button', text: m[2], onclick: () => onSeek(secs) }));
      last = m.index + m[2].length;
    }
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// The player of the page being left. Going from one video to the next keeps the same player on the
// page: a full-screen video stays full screen, and phones keep letting it play with sound.
let carry = null;
// The playlist that is being played through. It is kept while moving from video to video, because YouTube
// builds a Mix afresh every time it is asked: asking again for each video would shuffle what comes next.
let lastQueue = null;

async function viewWatch(ctx, id, query) {
  const kept = carry?.root.isConnected ? carry : null;
  carry = null;
  const video = kept?.video || h('video', { class: 'player', controls: true, playsinline: true, preload: 'auto' });
  const stage = kept?.stage || h('div', { class: 'stage' }, video, h('div', { class: 'stage-msg' }, spinner()));
  const info = h('div', { class: 'watch-info' }, spinner());
  const aside = h('aside', { class: 'watch-side' });
  let root = kept?.root;
  if (root) {
    root.querySelector('.watch-info').replaceWith(info);
    root.querySelector('.watch-side').replaceWith(aside);
    stage.querySelector('.stage-msg').replaceChildren(spinner());
  } else {
    root = h('div', { class: 'watch' }, h('div', { class: 'watch-main' }, stage, info), aside);
    view.replaceChildren(root);
  }
  // Everything this page listens for on the player stops when the page is left.
  const gone = new AbortController();
  const on = (name, fn, opts) => video.addEventListener(name, fn, { ...opts, signal: gone.signal });
  const listId = /^[\w-]{2,64}$/.test(query.get('list') || '') ? query.get('list') : '';
  const watchLink = (vid) => '#/watch/' + vid + (listId ? '?list=' + listId : '');
  if (TV) {
    // On a TV the video fills the screen and holds the remote: left and right jump, OK pauses,
    // down goes to the title, the buttons and the next videos.
    document.body.classList.add('tv-watch');
    video.tabIndex = 0;
    video.focus({ preventScroll: true });
  }

  const stageMsg = (node) => stage.querySelector('.stage-msg').replaceChildren(...(node ? [node] : []));
  let player = null;
  let segments = [];
  const skipped = new Set();
  let watchedSent = false;
  let retried = false;
  const qualitySel = h('select', { class: 'pill', 'aria-label': 'Quality', title: 'Quality' }, h('option', { value: '0', text: 'Auto quality' }));
  const speedSel = h('select', { class: 'pill', 'aria-label': 'Speed', title: 'Playback speed' },
    [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((s) => h('option', { value: String(s), text: s === 1 ? 'Normal speed' : s + '×', selected: s === 1 })));
  speedSel.addEventListener('change', () => { video.playbackRate = Number(speedSel.value); });
  const audioSel = h('select', { class: 'pill', 'aria-label': 'Audio track', title: 'Audio track', hidden: true });
  audioSel.addEventListener('change', () => player?.setAudio(Number(audioSel.value)));
  qualitySel.addEventListener('change', () => {
    const want = Number(qualitySel.value);
    store.set('quality', want);
    player?.setHeight(want);
  });

  const start = async (fresh, at) => {
    try {
      // The computer app fetches its video engine the first time it is used; say so while that happens.
      if (S.ytdlp?.engine === 'binary' && !S.ytdlp.version) {
        stageMsg(h('div', { class: 'message' }, spinner(), h('p', { text: 'Getting the video engine (yt-dlp) ready. This happens once and can take a minute.' })));
      }
      const stream = await api(`/api/stream/${id}${fresh ? '?fresh=1' : ''}`);
      if (S.ytdlp && !S.ytdlp.version) api('/api/state').then((s) => { S = s; }).catch(() => {});
      if (!ctx.alive()) return;
      player?.destroy();
      player = attachStream(video, stream, {
        onLevels(hs) {
          qualitySel.replaceChildren(h('option', { value: '0', text: 'Auto quality' }), ...hs.map((x) => h('option', { value: String(x), text: x + 'p' })));
          const want = store.get('quality', 0);
          if (want) {
            const pick = hs.find((x) => x <= want) || hs[hs.length - 1];
            qualitySel.value = String(pick);
            player.setHeight(pick);
          }
        },
        onAudio(tracks, current) {
          audioSel.hidden = tracks.length < 2;
          audioSel.replaceChildren(...tracks.map((t) => h('option', { value: String(t.i), text: t.name, selected: t.i === current })));
        },
        signal: gone.signal,
        onFatal() {
          // Stream links expire; ask once for fresh ones and carry on where playback stopped.
          if (!retried) { retried = true; start(true, video.currentTime); } else stageMsg(message('Playback stopped', 'The stream could not be loaded. Reload the page to try again.'));
        },
      });
      const resume = at ?? (Number(query.get('t')) || (stream.live ? 0 : store.get('pos:' + id, 0)));
      if (resume > 0) on('loadedmetadata', () => { video.currentTime = resume; }, { once: true });
      video.volume = store.get('volume', 1);
      stageMsg(null);
      video.play().catch(() => { /* the browser wants a tap first; the controls are there */ });
    } catch (e) {
      if (ctx.alive()) stageMsg(message('This video cannot be played', e.message, ['bot', 'login', 'engine'].includes(e.code) ? h('a', { class: 'btn primary', href: '#/settings' }, 'Open Settings') : null));
    }
  };
  start(false);
  api('/api/sponsor/' + id).then((s) => { segments = s; }).catch(() => {});

  // ---- playing from a playlist: the list beside the video, and on to the next one when this one ends ----
  let queue = null;
  let warmed = false;
  const neighbour = (step) => {
    if (!queue) return null;
    const at = queue.items.findIndex((x) => x.id === id);
    return queue.items[at < 0 ? (step > 0 ? 0 : -1) : at + step] || null;
  };
  const go = (step) => {
    const to = neighbour(step);
    if (to) location.hash = watchLink(to.id);
    return !!to;
  };
  const showQueue = (q) => {
    queue = lastQueue = q;
    aside.querySelector('.queue')?.remove();
    aside.prepend(queuePanel(q, id, watchLink, go));
    const list = aside.querySelector('.queue-list');
    const cur = list.querySelector('[aria-current]');
    if (cur) list.scrollTop = cur.offsetTop - list.offsetTop - 60;
  };
  if (listId) {
    const known = lastQueue?.id === listId ? lastQueue : null;
    const at = known ? known.items.findIndex((x) => x.id === id) : -1;
    if (at >= 0) showQueue(known);
    // Ask YouTube when the list is new, and again at its last known video: a long playlist is handed
    // out a stretch at a time, and a Mix has more to give.
    if (at < 0 || at === known.items.length - 1) {
      api(`/api/queue?list=${listId}&v=${id}`).then((q) => {
        if (!ctx.alive()) return;
        if (at >= 0 && q.endless) {
          const have = new Set(known.items.map((x) => x.id));
          q = { ...q, items: [...known.items, ...q.items.filter((x) => !have.has(x.id))] };
        }
        showQueue(q);
      }).catch(() => { /* the video still plays without its list */ });
    }
  }
  on('ended', () => {
    store.set('pos:' + id, 0);
    go(1);
  });

  let lastSave = 0;
  on('timeupdate', () => {
    const t = video.currentTime;
    for (const s of segments) {
      if (t >= s.start && t < s.end - 0.5 && !skipped.has(s.start)) {
        skipped.add(s.start);
        video.currentTime = s.end;
        toast(s.category === 'selfpromo' ? 'Skipped self-promotion' : 'Skipped sponsor');
        return;
      }
    }
    if (!watchedSent && t > 5 && S.signedIn && S.settings.history) {
      watchedSent = true;
      api(`/api/video/${id}/watched`, 'POST').catch(() => {});
    }
    // Look up the next video's stream shortly before this one ends, so it starts without a wait.
    if (!warmed && video.duration - t < 25 && neighbour(1)) {
      warmed = true;
      api('/api/stream/' + neighbour(1).id).catch(() => {});
    }
    if (Date.now() - lastSave > 5000 && video.duration > 120) {
      lastSave = Date.now();
      store.set('pos:' + id, t > 10 && t < video.duration - 15 ? Math.floor(t) : 0);
    }
  });
  on('volumechange', () => store.set('volume', video.muted ? 0 : video.volume));

  const toggle = () => { video.paused ? video.play().catch(() => {}) : video.pause(); };
  const jump = (by) => {
    video.currentTime = Math.max(0, Math.min(video.currentTime + by, (video.duration || Infinity) - 1));
    if (TV) toast(clock(video.currentTime) + (Number.isFinite(video.duration) ? ' / ' + clock(video.duration) : ''));
  };
  mediaKeys = (name) => {
    if (name === 'playpause') toggle();
    else if (name === 'play') video.play().catch(() => {});
    else if (name === 'pause') video.pause();
    else if (name === 'forward') jump(10);
    else if (name === 'rewind') jump(-10);
    else if (name === 'next') go(1);
    else if (name === 'previous') go(-1);
  };
  const keys = (e) => {
    if (e.target.closest('input, textarea, select, [contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (e.shiftKey && (k === 'n' || k === 'p')) { if (go(k === 'n' ? 1 : -1)) e.preventDefault(); return; }
    const remoteOnVideo = TV && (document.activeElement === video || document.activeElement === document.body);
    if (remoteOnVideo && (k === 'arrowleft' || k === 'arrowright')) { e.preventDefault(); jump(k === 'arrowleft' ? -10 : 10); }
    else if (remoteOnVideo && k === 'enter') { e.preventDefault(); toggle(); }
    else if (k === 'k' || (k === ' ' && e.target !== video)) { e.preventDefault(); toggle(); }
    else if (k === 'j') jump(-10);
    else if (k === 'l') jump(10);
    else if (k === 'm') video.muted = !video.muted;
    else if (k === 'f') (document.fullscreenElement ? document.exitFullscreen() : stage.requestFullscreen?.());
  };
  document.addEventListener('keydown', keys);
  ctx.onLeave(() => {
    document.removeEventListener('keydown', keys);
    document.body.classList.remove('tv-watch');
    mediaKeys = null;
    gone.abort();
    player?.destroy();
    document.title = 'SourTube';
    carry = { root, stage, video };
  });

  try {
    const v = await api('/api/video/' + id);
    if (!ctx.alive()) return;
    document.title = v.title + ' · SourTube';
    renderWatchInfo(info, v, { video, qualitySel, speedSel, audioSel, ctx });
    aside.querySelectorAll(':scope > :not(.queue)').forEach((x) => x.remove());
    feedList(aside, { items: v.related.filter((r) => r.kind !== 'short'), next: null }, ctx, { compact: true, emptyTitle: ' ' });
  } catch (e) {
    if (ctx.alive()) info.replaceChildren(errorBox(e));
  }
}

// The playlist beside a video: where you are in it, the videos around this one, and previous / next.
function queuePanel(q, currentId, link, go) {
  const at = q.items.findIndex((x) => x.id === currentId);
  const where = q.endless ? 'Mix · keeps going' : at >= 0 && q.total ? `${at + 1} of ${q.total}` : q.total ? q.total + ' videos' : '';
  const btn = (label, d, step) => h('button', { class: 'round', type: 'button', 'aria-label': label, title: label, disabled: !q.items[at < 0 ? (step > 0 ? 0 : -1) : at + step], onclick: () => go(step) }, icon(d));
  return h('section', { class: 'queue', 'aria-label': 'Playlist' },
    h('div', { class: 'queue-head' },
      h('div', { class: 'grow' },
        h('a', { class: 'title', href: '#/playlist/' + q.id, text: q.title || 'Playlist' }),
        h('div', { class: 'meta', text: [q.channel, where].filter(Boolean).join(' · ') })),
      btn('Previous video', ICONS.prev, -1), btn('Next video', ICONS.next, 1)),
    h('div', { class: 'queue-list' }, q.items.map((it, i) => h('a', { class: 'queue-item', href: link(it.id), 'aria-current': it.id === currentId ? 'true' : null },
      h('span', { class: 'queue-n', text: it.id === currentId ? '▶' : String(i + 1) }),
      h('span', { class: 'thumb' }, it.thumb && img(it.thumb), it.duration && h('span', { class: 'badge', text: it.duration })),
      h('span', { class: 'queue-text' }, h('span', { class: 'title', text: it.title }), h('span', { class: 'meta', text: it.channel?.name || '' }))))));
}

function renderWatchInfo(info, v, { video, qualitySel, speedSel, audioSel, ctx }) {
  const needSignIn = () => { if (!S.signedIn) { toast('Sign in under Settings to do that.'); return true; } return false; };

  const likeBtn = h('button', { class: 'pill', type: 'button', 'aria-pressed': String(v.liked) }, icon(ICONS.like), h('span', { text: v.likes || 'Like' }));
  const dislikeBtn = h('button', { class: 'pill', type: 'button', 'aria-pressed': String(v.disliked), 'aria-label': 'Dislike' }, icon(ICONS.dislike));
  const rate = async (btn, other, action) => {
    if (needSignIn()) return;
    const on = btn.getAttribute('aria-pressed') !== 'true';
    btn.setAttribute('aria-pressed', String(on));
    if (on) other.setAttribute('aria-pressed', 'false');
    try { await api(`/api/video/${v.id}/rate`, 'POST', { action: on ? action : 'none' }); } catch (e) { btn.setAttribute('aria-pressed', String(!on)); toast(e.message); }
  };
  likeBtn.addEventListener('click', () => rate(likeBtn, dislikeBtn, 'like'));
  dislikeBtn.addEventListener('click', () => rate(dislikeBtn, likeBtn, 'dislike'));

  const subBtn = v.channel.id && h('button', { class: 'btn', type: 'button' });
  if (subBtn) wireSubscribe(subBtn, v.channel.id, v.channel.subscribed);

  const desc = h('div', { class: 'desc clamp' }, linkify(v.description, (s) => { video.currentTime = s; video.play().catch(() => {}); scrollTo({ top: 0, behavior: 'smooth' }); }));
  const moreBtn = h('button', { class: 'link', type: 'button', text: 'Show more' });
  moreBtn.addEventListener('click', () => { const open = desc.classList.toggle('clamp'); moreBtn.textContent = open ? 'Show more' : 'Show less'; });

  const commentsBox = h('section', { class: 'comments' });
  const loadBtn = h('button', { class: 'btn', type: 'button', text: 'Show comments' });
  commentsBox.append(loadBtn);
  loadBtn.addEventListener('click', async () => {
    commentsBox.replaceChildren(h('h3', { text: 'Comments' }), spinner());
    try {
      let page = await api(`/api/video/${v.id}/comments`);
      if (!ctx.alive()) return;
      const list = h('div', { class: 'comment-list' });
      const moreC = h('button', { class: 'btn', type: 'button', text: 'More comments' });
      const add = (p) => {
        list.append(...p.items.map((c) => h('div', { class: 'comment' },
          c.avatar && img(c.avatar, 'avatar'),
          h('div', {},
            h('div', { class: 'meta' }, h('strong', { text: c.author }), ' · ', c.published, c.pinned && ' · pinned'),
            h('div', { class: 'comment-text', text: c.text }),
            h('div', { class: 'meta', text: [c.likes && c.likes + ' likes', c.replies && c.replies + ' replies'].filter(Boolean).join(' · ') })))));
        moreC.hidden = !p.next;
        page = p;
      };
      commentsBox.replaceChildren(h('h3', { text: 'Comments' }), list, moreC);
      add(page);
      if (!page.items.length) list.append(h('p', { class: 'meta', text: 'No comments, or comments are turned off.' }));
      moreC.addEventListener('click', async () => {
        moreC.disabled = true;
        try { add(await api('/api/more?t=' + encodeURIComponent(page.next))); } catch (e) { toast(e.message); moreC.hidden = true; }
        moreC.disabled = false;
      });
    } catch (e) {
      commentsBox.replaceChildren(h('p', { class: 'meta', text: e.message }));
    }
  });

  info.replaceChildren(
    h('h1', { class: 'watch-title', text: v.title }),
    h('div', { class: 'watch-row' },
      h('div', { class: 'owner' },
        v.channel.avatar && h('a', { href: '#/channel/' + v.channel.id }, img(v.channel.avatar, 'avatar')),
        h('div', {}, channelLink(v.channel, 'owner-name'), h('div', { class: 'meta', text: v.channel.subs })),
        subBtn),
      h('div', { class: 'actions' }, likeBtn, dislikeBtn, audioSel, qualitySel, speedSel)),
    h('div', { class: 'desc-box' },
      h('div', { class: 'meta strong', text: [v.views, v.published].filter(Boolean).join(' · ') }),
      desc,
      v.description.length > 180 && moreBtn),
    commentsBox);
}

function wireSubscribe(btn, channelId, subscribed) {
  const paint = (on) => { btn.textContent = on ? 'Subscribed' : 'Subscribe'; btn.classList.toggle('primary', !on); btn.setAttribute('aria-pressed', String(on)); };
  paint(subscribed);
  btn.addEventListener('click', async () => {
    if (!S.signedIn) return toast('Sign in under Settings to do that.');
    const on = btn.getAttribute('aria-pressed') !== 'true';
    paint(on);
    try { await api(`/api/channel/${channelId}/subscribe`, 'POST', { on }); } catch (e) { paint(!on); toast(e.message); }
  });
}

// ---------- Shorts ----------

async function viewShorts(ctx, startId) {
  document.body.classList.add('in-shorts');
  const scroller = h('div', { class: 'shorts', tabindex: '0', 'aria-label': 'Shorts' }, spinner());
  view.replaceChildren(scroller);

  // One <video> is shared by all Shorts and moved into whichever is on screen:
  // phones only allow sound on a video the user has already started once.
  const video = h('video', { class: 'short-video', playsinline: true, loop: true, preload: 'auto' });
  video.muted = store.get('shortsMuted', false);
  let player = null;
  let items = [];
  let next = null;
  let active = -1;
  let loadingMore = false;
  let playToken = 0;

  ctx.onLeave(() => {
    document.body.classList.remove('in-shorts');
    mediaKeys = null;
    player?.destroy();
    io.disconnect();
    document.removeEventListener('keydown', keys);
  });

  const io = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting && en.intersectionRatio >= 0.6) activate(Number(en.target.dataset.i));
  }, { root: scroller, threshold: 0.6 });

  const muteBtn = () => {
    const b = h('button', { class: 'round', type: 'button', 'aria-label': 'Sound on or off' }, icon(video.muted ? ICONS.mute : ICONS.sound));
    b.addEventListener('click', (e) => { e.stopPropagation(); sound(); });
    b.classList.add('sound');
    return b;
  };

  function slide(it, i) {
    const el = h('section', { class: 'short', 'data-i': String(i) },
      h('div', { class: 'short-stage' },
        it.thumb && img(it.thumb, 'short-poster'),
        h('div', { class: 'short-slot' }),
        h('div', { class: 'short-state' }),
        h('div', { class: 'short-side' }, muteBtn(), h('div', { class: 'short-likes' })),
        h('div', { class: 'short-meta' }, h('div', { class: 'short-chan' }), h('div', { class: 'short-title' }))));
    el.querySelector('.short-stage').addEventListener('click', (e) => {
      if (e.target.closest('a, button')) return;
      if (active !== i) return;
      if (video.paused) { video.play().catch(() => {}); setState(el, null); } else { video.pause(); setState(el, icon(ICONS.play, 'big-play')); }
    });
    paintMeta(el, it);
    io.observe(el);
    return el;
  }

  function setState(el, node) {
    el.querySelector('.short-state').replaceChildren(...(node ? [node] : []));
  }

  function paintMeta(el, it) {
    const chan = el.querySelector('.short-chan');
    chan.replaceChildren(...[it.channel?.name && (it.channel.id ? h('a', { href: '#/channel/' + it.channel.id, text: it.channel.name }) : h('span', { text: it.channel.name }))].filter(Boolean));
    el.querySelector('.short-title').textContent = it.title || '';
    el.querySelector('.short-likes').replaceChildren(...(it.likes ? [icon(ICONS.like), h('span', { text: it.likes })] : []));
  }

  async function fillDetails(i) {
    const it = items[i];
    if (!it || it.detailed) return;
    it.detailed = true;
    try {
      const d = await api('/api/short/' + it.id);
      Object.assign(it, { title: d.title || it.title, channel: d.channel || it.channel, likes: d.likes });
      const el = scroller.querySelector(`.short[data-i="${i}"]`);
      if (el && ctx.alive()) paintMeta(el, it);
    } catch { /* the Short still plays without its caption */ }
  }

  async function activate(i) {
    if (i === active || !items[i]) return;
    active = i;
    const token = ++playToken;
    const it = items[i];
    const el = scroller.querySelector(`.short[data-i="${i}"]`);
    history.replaceState(null, '', '#/shorts/' + it.id);
    player?.destroy();
    player = null;
    video.classList.remove('ready');
    el.querySelector('.short-slot').append(video);
    setState(el, spinner());
    fillDetails(i);
    // Get the next one's stream ready while this one plays.
    if (items[i + 1]) { api('/api/stream/' + items[i + 1].id).catch(() => {}); fillDetails(i + 1); }
    if (i >= items.length - 3) loadMore();
    let retried = false;
    const go = async (fresh) => {
      try {
        const stream = await api(`/api/stream/${it.id}${fresh ? '?fresh=1' : ''}`);
        if (token !== playToken || !ctx.alive()) return;
        player?.destroy();
        player = attachStream(video, stream, {
          onLevels() { player?.setHeight(Math.max(480, Math.min(1080, Math.round(el.clientHeight * (devicePixelRatio || 1))))); },
          onFatal() { if (!retried) { retried = true; go(true); } else if (token === playToken) setState(el, h('p', { class: 'short-error', text: 'This Short could not be loaded.' })); },
        });
        video.addEventListener('playing', () => { if (token === playToken) { video.classList.add('ready'); setState(el, null); } }, { once: true });
        video.play().catch(() => {
          // Sound needs a tap first on some phones: start silently instead of not at all.
          video.muted = true;
          video.play().catch(() => { if (token === playToken) setState(el, icon(ICONS.play, 'big-play')); });
        });
      } catch (e) {
        if (token === playToken && ctx.alive()) setState(el, h('p', { class: 'short-error', text: e.message }));
      }
    };
    go(false);
  }

  function append(list) {
    const known = new Set(items.map((x) => x.id));
    for (const it of list) {
      if (known.has(it.id)) continue;
      known.add(it.id);
      items.push(it);
      scroller.append(slide(it, items.length - 1));
    }
  }

  async function loadMore() {
    if (!next || loadingMore) return;
    loadingMore = true;
    try {
      const page = await api('/api/more?t=' + encodeURIComponent(next));
      if (!ctx.alive()) return;
      next = page.next;
      append(page.items);
    } catch { next = null; } finally { loadingMore = false; }
  }

  const step = (d) => scroller.querySelector(`.short[data-i="${active + d}"]`)?.scrollIntoView({ behavior: 'smooth' });
  const toggle = () => { video.paused ? video.play().catch(() => {}) : video.pause(); };
  const sound = () => {
    video.muted = !video.muted;
    store.set('shortsMuted', video.muted);
    scroller.querySelectorAll('.round.sound').forEach((x) => x.replaceChildren(icon(video.muted ? ICONS.mute : ICONS.sound)));
  };
  mediaKeys = (name) => {
    if (name === 'playpause') toggle();
    else if (name === 'play') video.play().catch(() => {});
    else if (name === 'pause') video.pause();
    else if (name === 'forward' || name === 'next') step(1);
    else if (name === 'rewind' || name === 'previous') step(-1);
  };
  const keys = (e) => {
    if (e.target.closest('input, textarea, select')) return;
    // With a TV remote the Shorts only react while they hold the remote (not while it is on the side menu).
    const remote = TV && (scroller.contains(document.activeElement) || document.activeElement === document.body);
    if (TV && !remote) return;
    if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); step(-1); }
    else if (e.key === ' ' || (remote && e.key === 'Enter')) { e.preventDefault(); toggle(); }
    else if (e.key === 'm') sound();
    else if (remote && e.key === 'ArrowRight') { e.preventDefault(); sound(); toast(video.muted ? 'Sound off' : 'Sound on'); }
  };
  document.addEventListener('keydown', keys);
  if (TV) scroller.focus({ preventScroll: true });

  try {
    const first = await api('/api/shorts' + (startId ? '?start=' + startId : ''));
    if (!ctx.alive()) return;
    scroller.replaceChildren();
    next = first.next;
    append(first.items);
    if (!items.length) scroller.append(message('No Shorts right now', 'YouTube returned an empty feed. Try again in a moment.'));
  } catch (e) {
    if (ctx.alive()) scroller.replaceChildren(errorBox(e, () => route()));
  }
}

// ---------- other pages ----------

async function viewHome(ctx) {
  await feedView(ctx, null, '/api/home', S.signedIn
    ? { emptyTitle: 'Your feed is empty', emptyText: 'YouTube returned no recommendations. If watch history is paused on your account, YouTube shows nothing here.' }
    : { emptyTitle: 'Search for something to watch', emptyText: 'Sign in under Settings to get your own recommendations and subscriptions here. Search and Shorts work without signing in.' });
}

async function viewChannel(ctx, id, tab) {
  view.replaceChildren(spinner());
  try {
    const c = await api(`/api/channel/${encodeURIComponent(id)}?tab=${tab || 'videos'}`);
    if (!ctx.alive()) return;
    const subBtn = h('button', { class: 'btn', type: 'button' });
    wireSubscribe(subBtn, c.id, c.subscribed);
    view.replaceChildren(
      c.banner && img(c.banner, 'banner'),
      h('div', { class: 'channel-head' },
        c.avatar && img(c.avatar, 'avatar big'),
        h('div', { class: 'grow' },
          h('h1', { text: c.title }),
          h('div', { class: 'meta', text: [c.handle, c.subs].filter(Boolean).join(' · ') }),
          c.description && h('div', { class: 'meta clamp2', text: c.description })),
        subBtn),
      h('div', { class: 'tabs', role: 'tablist' }, c.tabs.map((t) => h('a', {
        href: `#/channel/${c.id}/${t}`, role: 'tab', 'aria-selected': String(t === c.tab), text: t[0].toUpperCase() + t.slice(1),
      }))));
    feedList(view, c, ctx, { emptyTitle: 'Nothing in this tab' });
  } catch (e) {
    if (ctx.alive()) view.replaceChildren(errorBox(e, () => route()));
  }
}

async function viewPlaylist(ctx, id) {
  view.replaceChildren(spinner());
  try {
    const p = await api('/api/playlist/' + id);
    if (!ctx.alive()) return;
    const first = p.items.find((x) => x.kind === 'video');
    view.replaceChildren(
      h('h1', { class: 'page-title', text: p.title || 'Playlist' }),
      h('p', { class: 'meta', text: [p.channel, p.count].filter(Boolean).join(' · ') }),
      first && h('p', {}, h('a', { class: 'btn primary', href: `#/watch/${first.id}?list=${id}` }, icon(ICONS.play), 'Play all')));
    feedList(view, p, ctx, { compact: true, list: id, emptyTitle: 'This playlist is empty' });
  } catch (e) {
    if (ctx.alive()) view.replaceChildren(errorBox(e, () => route()));
  }
}

async function viewYou(ctx) {
  if (!S.signedIn) {
    view.replaceChildren(message('Sign in to see your library', 'Your history, playlists, liked videos and Watch later appear here.', h('a', { class: 'btn primary', href: '#/settings' }, 'Open Settings')));
    return;
  }
  const head = h('div', {},
    h('h1', { class: 'page-title', text: 'You' }),
    h('div', { class: 'chips' },
      h('a', { class: 'pill', href: '#/history', text: 'History' }),
      h('a', { class: 'pill', href: '#/playlist/WL', text: 'Watch later' }),
      h('a', { class: 'pill', href: '#/playlist/LL', text: 'Liked videos' }),
      h('a', { class: 'pill', href: '#/channels', text: 'Channels' })),
    h('h2', { class: 'section-title', text: 'Playlists' }));
  view.replaceChildren(head, spinner());
  try {
    const first = await api('/api/playlists');
    if (!ctx.alive()) return;
    view.replaceChildren(head);
    feedList(view, first, ctx, { emptyTitle: 'No playlists yet' });
  } catch (e) {
    if (ctx.alive()) view.replaceChildren(head, errorBox(e, () => route()));
  }
}

function viewSettings(ctx) {
  const paint = () => {
    if (!ctx.alive()) return;
    const a = S.account;
    const cookies = h('textarea', { rows: '6', spellcheck: 'false', autocomplete: 'off', placeholder: 'Paste the contents of cookies.txt, or a Cookie header, here', 'aria-label': 'YouTube cookies' });
    const file = h('input', { type: 'file', accept: '.txt,.json,text/plain,application/json', 'aria-label': 'Choose a cookies file' });
    file.addEventListener('change', async () => { if (file.files[0]) cookies.value = await file.files[0].text(); });
    const status = h('p', { class: 'meta', role: 'status' });
    const save = h('button', { class: 'btn primary', type: 'button', text: 'Sign in' });
    save.addEventListener('click', async () => {
      if (!cookies.value.trim()) { status.textContent = 'Paste your cookies first.'; return; }
      save.disabled = true;
      status.textContent = 'Checking with YouTube…';
      try {
        S = await api('/api/account', 'POST', { cookies: cookies.value });
        paintAccount();
        toast('Signed in' + (S.account?.name ? ' as ' + S.account.name : ''));
        paint();
      } catch (e) {
        status.textContent = e.message;
        save.disabled = false;
      }
    });
    const signOut = h('button', { class: 'btn', type: 'button', text: 'Sign out and delete cookies' });
    signOut.addEventListener('click', async () => { S = await api('/api/account', 'DELETE'); paintAccount(); paint(); });

    const toggle = (key, label, hint) => {
      const box = h('input', { type: 'checkbox', checked: !!S.settings[key] });
      box.addEventListener('change', async () => { try { S = await api('/api/settings', 'POST', { [key]: box.checked }); } catch (e) { toast(e.message); box.checked = !box.checked; } });
      return h('label', { class: 'setting' }, box, h('span', {}, h('strong', { text: label }), h('span', { class: 'meta', text: hint })));
    };
    const cookieMode = h('select', { 'aria-label': 'Use my account for playback' },
      [['auto', 'Only when a video needs it (recommended)'], ['always', 'Always'], ['never', 'Never']].map(([v, t]) => h('option', { value: v, text: t, selected: S.settings.cookiesForStreams === v })));
    cookieMode.addEventListener('change', async () => { S = await api('/api/settings', 'POST', { cookiesForStreams: cookieMode.value }); });
    const region = h('input', { type: 'text', maxlength: '2', size: '4', value: S.settings.region || '', placeholder: 'US', 'aria-label': 'Country code' });
    region.addEventListener('change', async () => { try { S = await api('/api/settings', 'POST', { region: region.value }); toast('Saved'); } catch (e) { toast(e.message); } });

    // The computer app, when it is its own server ("Use this computer"), can share itself with the
    // other devices in the house.
    const device = h('div', { class: 'device' },
      changeServer && h('p', { class: 'meta', text: 'This app is connected to the SourTube server at ' + location.host + '.' }),
      changeServer && h('button', { class: 'btn', type: 'button', text: 'Connect to a different server', onclick: changeServer }));
    const paintDevice = (i) => {
      if (!i?.builtin || !ctx.alive()) return;
      const share = h('input', { type: 'checkbox', checked: i.share });
      share.addEventListener('change', async () => {
        share.disabled = true;
        try { paintDevice(await shell.desktop.setShare(share.checked)); } catch (e) { toast(e.message); share.disabled = false; }
      });
      device.replaceChildren(
        h('p', { class: 'meta', text: 'SourTube is running on this computer. Videos go from YouTube straight to the screen; nothing is saved.' }),
        h('label', { class: 'setting' }, share, h('span', {}, h('strong', { text: 'Let my other devices use this computer' }), h('span', { class: 'meta', text: 'Phones, tablets and TVs on your home network can then use this computer as their SourTube server, while it is on with SourTube open. Your computer may ask you to allow network access.' }))),
        i.share && (i.addresses.length
          ? h('p', {}, 'In the SourTube app on the other device (or in its browser), type this address: ', i.addresses.flatMap((a, n) => [n ? ' or ' : '', h('strong', { text: a })]))
          : h('p', { class: 'meta warn', text: 'This computer does not seem to be on a network right now.' })),
        h('button', { class: 'btn', type: 'button', text: 'Use a SourTube server instead', onclick: changeServer }));
    };
    shell.desktop?.info?.().then(paintDevice).catch(() => {});

    const tvBox = h('input', { type: 'checkbox', checked: TV });
    tvBox.addEventListener('change', () => { store.set('tv', tvBox.checked); location.reload(); });

    const y = S.ytdlp || {};
    const upd = h('button', { class: 'btn', type: 'button', text: 'Check for update now' });
    upd.addEventListener('click', async () => {
      upd.disabled = true;
      upd.textContent = 'Checking…';
      try { S = await api('/api/ytdlp/update', 'POST'); } catch (e) { toast(e.message); }
      paint();
    });

    view.replaceChildren(h('div', { class: 'settings' },
      h('h1', { class: 'page-title', text: 'Settings' }),
      h('section', { class: 'panel' },
        h('h2', { text: 'YouTube account' }),
        a
          ? h('div', {},
            h('div', { class: 'owner' }, a.avatar ? img(a.avatar, 'avatar') : icon(ICONS.user, 'avatar'), h('div', {}, h('strong', { text: a.name || 'Signed in' }), h('div', { class: 'meta', text: 'Cookies saved ' + new Date(a.savedAt).toLocaleDateString() }))),
            h('p', { class: 'meta', text: 'If your feed stops loading, YouTube has expired these cookies. Sign out and sign in again with fresh ones.' }),
            signOut)
          : h('div', {},
            h('p', { text: 'Google does not let other apps use its sign-in page, so signing in means handing this app the cookies of a browser session:' }),
            h('ol', {},
              h('li', { text: 'On a computer, open a private (incognito) window and sign in at youtube.com.' }),
              h('li', {}, 'Export the cookies of that tab with a cookies.txt extension (for example “Get cookies.txt LOCALLY”), or copy the ', h('code', { text: 'Cookie' }), ' request header from the browser’s developer tools.'),
              h('li', { text: 'Close the private window without signing out, so the browser does not replace the session.' }),
              h('li', { text: 'Paste the cookies below, or choose the file.' })),
            cookies, h('div', { class: 'row' }, file, save), status,
            h('p', { class: 'meta', text: 'These cookies give full access to your Google account. They are stored only in SourTube’s data folder on your own server (your Umbrel, or this computer when it runs SourTube by itself) and are sent only to YouTube. Using an unofficial app is against YouTube’s terms and could get an account restricted, so a second account is the cautious choice.' }))),
      h('section', { class: 'panel' },
        h('h2', { text: 'Playback' }),
        toggle('originalAudio', 'Always play the original audio', 'Many videos now carry AI-translated voice tracks, and YouTube likes to pick one for you. With this on, you always hear the voice the video was made with. Turn it off to choose a track yourself under the video.'),
        toggle('sponsorBlock', 'Skip sponsor reads', 'Jumps over paid promotions inside videos, using the community SponsorBlock list.'),
        toggle('history', 'Keep my YouTube history', 'Tells YouTube what you watched (when signed in), so its history and recommendations keep working.'),
        h('label', { class: 'setting col' }, h('span', {}, h('strong', { text: 'Use my account to load videos' }), h('span', { class: 'meta', text: 'Most videos play without your account. Age-restricted and members-only videos need it.' })), cookieMode),
        h('label', { class: 'setting col' }, h('span', {}, h('strong', { text: 'Country' }), h('span', { class: 'meta', text: 'Two-letter code used for signed-out search results. Leave empty for YouTube’s default.' })), region)),
      h('section', { class: 'panel' },
        h('h2', { text: 'Video engine' }),
        h('p', { class: 'meta', text: `yt-dlp ${y.version || 'not found'}${y.latest ? ' · newest is ' + y.latest : ''}${y.checkedAt ? ' · checked ' + new Date(y.checkedAt).toLocaleString() : ''}` }),
        y.lastError && h('p', { class: 'meta warn', text: y.lastError }),
        h('p', { class: 'meta', text: 'yt-dlp is the program that finds the video streams. YouTube changes often, so SourTube updates it by itself twice a day; use this if videos suddenly stop playing.' }),
        upd),
      h('section', { class: 'panel' },
        h('h2', { text: 'This device' }),
        h('label', { class: 'setting' }, tvBox, h('span', {}, h('strong', { text: 'TV remote mode' }), h('span', { class: 'meta', text: 'Move around with the arrow buttons and OK of a remote, and play videos across the whole screen. It turns on by itself in the TV app.' }))),
        device),
      h('p', { class: 'meta center', text: 'SourTube ' + S.version + ' · not affiliated with YouTube or Google' })));
  };
  paint();
  // The engine's state changes by itself (an update, the first download): show what is true now.
  api('/api/state').then((s) => { if (ctx.alive() && JSON.stringify(s.ytdlp) !== JSON.stringify(S.ytdlp)) { S = s; paint(); } else S = s; }).catch(() => {});
}

// ---------- routing ----------

const ROUTES = [
  [/^\/$/, 'home', (c) => viewHome(c)],
  [/^\/shorts(?:\/([\w-]{11}))?$/, 'shorts', (c, m) => viewShorts(c, m[1])],
  [/^\/subs$/, 'subs', (c) => feedView(c, 'Subscriptions', '/api/subscriptions', { emptyTitle: 'No new videos from your subscriptions' })],
  [/^\/you$/, 'you', (c) => viewYou(c)],
  [/^\/history$/, 'you', (c) => feedView(c, 'History', '/api/history', { emptyTitle: 'No history' })],
  [/^\/channels$/, 'you', (c) => feedView(c, 'Channels', '/api/channels', { emptyTitle: 'No subscriptions yet' })],
  [/^\/playlist\/([\w-]{2,64})$/, 'you', (c, m) => viewPlaylist(c, m[1])],
  [/^\/search\/(.+)$/, '', (c, m) => {
    const q = decodeURIComponent(m[1]);
    document.getElementById('q').value = q;
    return feedView(c, null, '/api/search?q=' + encodeURIComponent(q), { emptyTitle: 'No results' });
  }],
  [/^\/watch\/([\w-]{11})$/, '', (c, m, query) => viewWatch(c, m[1], query)],
  [/^\/channel\/(UC[\w-]{22}|@[^/]+)(?:\/(\w+))?$/, '', (c, m) => viewChannel(c, decodeURIComponent(m[1]), m[2])],
  [/^\/settings$/, 'settings', (c) => viewSettings(c)],
];

let leave = [];
let navToken = 0;

function route() {
  const raw = location.hash.slice(1) || '/';
  const [path, qs] = raw.split('?');
  for (const fn of leave) { try { fn(); } catch { /* ignore */ } }
  leave = [];
  const token = ++navToken;
  const ctx = { alive: () => token === navToken, onLeave: (fn) => leave.push(fn) };
  scrollTo(0, 0);
  const hit = ROUTES.find(([re]) => re.test(path));
  document.querySelectorAll('.rail a').forEach((a) => a.toggleAttribute('aria-current', !!hit && a.dataset.nav === hit[1]));
  if (!hit) { view.replaceChildren(message('Page not found', null, h('a', { class: 'btn', href: '#/' }, 'Go home'))); return; }
  hit[2](ctx, hit[0].exec(path), new URLSearchParams(qs || ''));
}

function paintAccount() {
  const a = document.getElementById('account');
  a.replaceChildren(S.account?.avatar ? img(S.account.avatar, 'avatar') : icon(ICONS.user));
  a.title = S.signedIn ? 'Signed in' + (S.account?.name ? ' as ' + S.account.name : '') : 'Not signed in';
}

document.getElementById('search').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = document.getElementById('q').value.trim();
  if (!q) return;
  // A pasted YouTube link opens that video directly.
  const link = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/.exec(q);
  location.hash = link ? '#/watch/' + link[1] : '#/search/' + encodeURIComponent(q);
  document.getElementById('q').blur();
});

let suggestTimer;
document.getElementById('q').addEventListener('input', (e) => {
  clearTimeout(suggestTimer);
  const q = e.target.value.trim();
  if (q.length < 2 || /^https?:/.test(q)) return;
  suggestTimer = setTimeout(async () => {
    try {
      const list = await api('/api/suggest?q=' + encodeURIComponent(q));
      document.getElementById('suggestions').replaceChildren(...list.map((s) => h('option', { value: s })));
    } catch { /* suggestions are optional */ }
  }, 200);
});

// ---------- TV remotes: moving around with the arrow buttons ----------

function reachable(el) {
  if (el.disabled || el.getAttribute('tabindex') === '-1' || el.closest('[hidden], [aria-hidden="true"]')) return false;
  // A card's picture, title and channel name all lead to the same places; one stop per card is enough.
  if (el.matches('.card a.title, .card a.chan')) return false;
  // Inside Shorts the remote swipes; it does not walk through the buttons of every Short.
  if (el.closest('.shorts') && !el.matches('.shorts')) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function focusOn(el) {
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function moveFocus(dir) {
  const all = [...document.querySelectorAll('a[href], button, input, select, textarea, video.player, [tabindex="0"]')].filter(reachable);
  const cur = document.activeElement;
  if (!cur || cur === document.body || !all.includes(cur)) {
    const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
    focusOn(all.find((el) => view.contains(el) && onScreen(el)) || all[0]);
    return;
  }
  const a = cur.getBoundingClientRect();
  let best = null;
  let bestScore = Infinity;
  for (const el of all) {
    if (el === cur || cur.contains(el)) continue;
    const b = el.getBoundingClientRect();
    let gap; let ahead; let aside;
    if (dir === 'right') { gap = b.left - a.right; ahead = b.left > a.left && b.right > a.right + 1; }
    else if (dir === 'left') { gap = a.left - b.right; ahead = b.right < a.right && b.left < a.left - 1; }
    else if (dir === 'down') { gap = b.top - a.bottom; ahead = b.top > a.top && b.bottom > a.bottom + 1; }
    else { gap = a.top - b.bottom; ahead = b.bottom < a.bottom && b.top < a.top - 1; }
    if (!ahead) continue;
    // How far it is off to the side: nothing when the two overlap in that direction.
    if (dir === 'left' || dir === 'right') aside = Math.max(0, b.top - a.bottom, a.top - b.bottom);
    else aside = Math.max(0, b.left - a.right, a.left - b.right);
    if (aside > 0 && gap < 0) continue; // off to the side and not clearly beyond: not "in that direction"
    const centres = dir === 'left' || dir === 'right'
      ? Math.abs((a.top + a.bottom) - (b.top + b.bottom)) : Math.abs((a.left + a.right) - (b.left + b.right));
    const score = Math.max(0, gap) + aside * 4 + centres * 0.01;
    if (score < bestScore) { best = el; bestScore = score; }
  }
  if (best) focusOn(best);
  else if (dir === 'down') scrollBy(0, innerHeight * 0.5); // nothing below yet: scrolling loads more
  else if (dir === 'up') scrollBy(0, -innerHeight * 0.5);
}

const MEDIA_KEYS = { MediaPlayPause: 'playpause', MediaPlay: 'play', MediaPause: 'pause', MediaStop: 'pause', MediaFastForward: 'forward', MediaRewind: 'rewind', MediaTrackNext: 'next', MediaTrackPrevious: 'previous' };
const ARROWS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

// On `window`, so a page that has its own use for a button (the player, Shorts) gets it first.
window.addEventListener('keydown', (e) => {
  if (MEDIA_KEYS[e.key]) {
    if (mediaKeys) { e.preventDefault(); mediaKeys(MEDIA_KEYS[e.key]); }
    return;
  }
  if (!TV || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target instanceof Element ? e.target : document.body;
  const typing = t.matches('textarea, input:not([type="checkbox"]):not([type="file"])');
  const dir = ARROWS[e.key];
  if (dir) {
    if (typing && (dir === 'left' || dir === 'right')) return; // moves the cursor in the text
    e.preventDefault();
    moveFocus(dir);
  } else if (e.key === 'Enter' && t.matches('input[type="checkbox"]')) {
    e.preventDefault();
    t.click();
  } else if (!shell.android && (e.key === 'GoBack' || e.key === 'BrowserBack' || (e.key === 'Escape' && !document.fullscreenElement) || (e.key === 'Backspace' && !typing))) {
    // The back button of a TV browser's remote. (The Android app handles its own back button.)
    e.preventDefault();
    if (typing) t.blur(); else history.back();
  }
});

addEventListener('hashchange', route);
(async () => {
  try { S = await api('/api/state'); } catch (e) { toast(e.message); }
  paintAccount();
  route();
})();

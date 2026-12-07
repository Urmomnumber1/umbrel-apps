// Turns the many shapes YouTube uses for "a thing in a list" into one simple card shape:
//   { kind: 'video' | 'short' | 'playlist' | 'channel', id, title, thumb, duration, views, published,
//     live, count, subs, channel: { id, name, avatar } }
// Everything here is pure (no network), so it can be tested with plain objects.

export function txt(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  if (typeof v.text === 'string') return v.text;
  if (typeof v.content === 'string') return v.content;
  if (Array.isArray(v.runs)) return v.runs.map((r) => r.text || '').join('');
  if (typeof v.simpleText === 'string') return v.simpleText;
  return '';
}

function url(u) {
  if (!u) return '';
  return u.startsWith('//') ? 'https:' + u : u;
}

// Smallest image that is still at least `want` pixels wide, else the widest there is.
export function pickThumb(list, want = 320) {
  const a = (Array.isArray(list) ? list : []).filter((t) => t && t.url);
  if (!a.length) return '';
  const sorted = [...a].sort((x, y) => (x.width || 0) - (y.width || 0));
  return url((sorted.find((t) => (t.width || 0) >= want) || sorted[sorted.length - 1]).url);
}

const TIME_RE = /^\d{1,3}(:\d{2}){1,2}$/;
const STATS_RE = /\bago\b|\bviews?\b|\bwatching\b|^[\d.,]+\s?[KMB]?$/i;

function channelOf(author) {
  if (!author) return null;
  const id = author.id && author.id !== 'N/A' ? author.id : '';
  const name = txt(author.name);
  if (!id && (!name || name === 'N/A')) return null;
  return { id, name: name === 'N/A' ? '' : name, avatar: pickThumb(author.thumbnails, 48) };
}

function overlayInfo(overlays) {
  let duration = '';
  let live = false;
  for (const o of overlays || []) {
    const t = txt(o.text);
    if (o.type === 'ThumbnailOverlayTimeStatus') {
      if (TIME_RE.test(t)) duration = t;
      if (o.style === 'LIVE' || /^live$/i.test(t)) live = true;
    }
  }
  return { duration, live };
}

function classicVideo(n) {
  const id = n.video_id || n.id;
  if (!id || typeof id !== 'string') return null;
  const ov = overlayInfo(n.thumbnail_overlays);
  const dur = txt(n.duration);
  const badgeLive = (n.badges || []).some((b) => /LIVE/.test(b.style || '') && /live/i.test(b.label || ''));
  return {
    kind: 'video',
    id,
    title: txt(n.title),
    thumb: pickThumb(n.thumbnails),
    duration: TIME_RE.test(dur) ? dur : ov.duration,
    views: txt(n.short_view_count) || txt(n.view_count) || txt(n.views),
    published: txt(n.published),
    live: !!(n.is_live || ov.live || badgeLive),
    channel: channelOf(n.author),
  };
}

function lockup(n) {
  const id = n.content_id;
  if (!id) return null;
  const meta = n.metadata || {};
  const rawRows = meta.metadata?.metadata_rows || [];
  const rows = rawRows.map((r) => (r.metadata_parts || []).map((p) => txt(p.text)).filter(Boolean));
  const img = n.content_image || {};
  const thumbs = img.image || img.primary_thumbnail?.image;
  const badges = [];
  for (const o of [...(img.overlays || []), ...(img.primary_thumbnail?.overlays || [])]) {
    for (const b of o.badges || []) badges.push(txt(b.text));
  }
  const tap = meta.image?.renderer_context?.command_context?.on_tap;
  const rowChannel = rawRows[0]?.metadata_parts?.[0]?.text?.endpoint?.payload?.browseId;
  const channelId = tap?.payload?.browseId || (typeof rowChannel === 'string' && rowChannel.startsWith('UC') ? rowChannel : '');
  const avatar = pickThumb(meta.image?.avatar?.image, 48);
  const type = n.content_type || 'VIDEO';
  const title = txt(meta.title);

  if (type === 'VIDEO' || type === 'SHORTS') {
    // Rows are "channel" then "views, age"; on a channel's own page the channel row is left out.
    const statsAt = rows.findIndex((r) => r.some((p) => STATS_RE.test(p)));
    const second = statsAt >= 0 ? rows[statsAt] : [];
    const name = rows.find((r, i) => i !== statsAt && r.length)?.[0] || '';
    return {
      kind: type === 'SHORTS' ? 'short' : 'video',
      id,
      title,
      thumb: pickThumb(thumbs),
      duration: badges.find((b) => TIME_RE.test(b)) || '',
      live: badges.some((b) => /^live$/i.test(b)),
      views: second[0] || '',
      published: second[1] || '',
      channel: name || channelId ? { id: channelId, name, avatar } : null,
    };
  }
  if (type === 'PLAYLIST' || type === 'PODCAST' || type === 'ALBUM') {
    return {
      kind: 'playlist',
      id,
      title,
      thumb: pickThumb(thumbs),
      count: badges.find((b) => /\d/.test(b)) || '',
      channel: rows[0]?.[0] ? { id: channelId, name: rows[0][0], avatar } : null,
    };
  }
  return null;
}

function shortCard(n) {
  const id = n.on_tap_endpoint?.payload?.videoId || n.inline_player_data?.payload?.videoId || (typeof n.id === 'string' ? n.id : '');
  if (!id) return null;
  return {
    kind: 'short',
    id,
    title: txt(n.overlay_metadata?.primary_text) || txt(n.title),
    thumb: pickThumb(n.thumbnail_view_model?.image || n.thumbnails, 240),
    views: txt(n.overlay_metadata?.secondary_text) || txt(n.views),
    channel: null,
  };
}

function channelCard(n) {
  const id = n.id || n.author?.id;
  if (!id) return null;
  // YouTube puts the handle and the subscriber count in either of these two fields.
  const a = txt(n.subscriber_count);
  const b = txt(n.video_count);
  return {
    kind: 'channel',
    id,
    title: txt(n.author?.name) || txt(n.title),
    thumb: pickThumb(n.author?.thumbnails || n.thumbnails, 120),
    subs: [a, b].find((s) => /subscriber/i.test(s)) || '',
    handle: [a, b].find((s) => s.startsWith('@')) || '',
    description: txt(n.description_snippet),
  };
}

function playlistCard(n) {
  if (!n.id) return null;
  return {
    kind: 'playlist',
    id: n.id,
    title: txt(n.title),
    thumb: pickThumb(n.thumbnails),
    count: txt(n.video_count_short) || txt(n.video_count),
    channel: channelOf(n.author),
  };
}

const LEAVES = {
  Video: classicVideo,
  CompactVideo: classicVideo,
  GridVideo: classicVideo,
  PlaylistVideo: classicVideo,
  PlaylistPanelVideo: classicVideo,
  WatchCardCompactVideo: classicVideo,
  LockupView: lockup,
  ShortsLockupView: shortCard,
  ReelItem: shortCard,
  Channel: channelCard,
  GridChannel: channelCard,
  Playlist: playlistCard,
  GridPlaylist: playlistCard,
  CompactPlaylist: playlistCard,
};

// Parts of a page that never hold list items; skipping them keeps the walk fast.
const SKIP = new Set(['endpoint', 'on_tap', 'menu', 'menu_button', 'header', 'subscribe_button', 'command', 'buttons', 'thumbnail_overlays']);

// Walks any parsed page (or part of one) depth-first and returns the cards in page order, without repeats.
export function collect(...roots) {
  const out = [];
  const seenNodes = new WeakSet();
  const seenIds = new Set();
  const visit = (o, depth) => {
    if (!o || typeof o !== 'object' || depth > 40 || seenNodes.has(o)) return;
    seenNodes.add(o);
    // youtubei.js wraps some lists in a holder with array()/item()
    if (typeof o.array === 'function' && o.is_array) return visit(o.array(), depth + 1);
    if (typeof o.item === 'function' && o.is_node) return visit(o.item(), depth + 1);
    if (Array.isArray(o)) {
      for (const v of o) visit(v, depth + 1);
      return;
    }
    const make = typeof o.type === 'string' ? LEAVES[o.type] : null;
    if (make) {
      let card = null;
      try { card = make(o); } catch { card = null; }
      if (card && card.id && !seenIds.has(card.kind + ':' + card.id)) {
        seenIds.add(card.kind + ':' + card.id);
        out.push(card);
      }
      return;
    }
    for (const k of Object.keys(o)) {
      if (!SKIP.has(k)) visit(o[k], depth + 1);
    }
  };
  for (const r of roots) visit(r, 0);
  return out;
}

// The list YouTube shows beside a video that is playing from a playlist or a Mix
// (raw "playlist" object of a /next response). Mixes have no end, so they have no total.
export function playlistPanel(p) {
  if (!p || !Array.isArray(p.contents)) return null;
  const items = [];
  let index = -1;
  for (const c of p.contents) {
    const v = c?.playlistPanelVideoRenderer;
    if (!v?.videoId || items.some((x) => x.id === v.videoId)) continue;
    if (v.selected) index = items.length;
    const by = v.longBylineText?.runs?.[0] || v.shortBylineText?.runs?.[0];
    const channelId = by?.navigationEndpoint?.browseEndpoint?.browseId || '';
    items.push({
      kind: 'video',
      id: v.videoId,
      title: txt(v.title),
      thumb: pickThumb(v.thumbnail?.thumbnails),
      duration: TIME_RE.test(txt(v.lengthText)) ? txt(v.lengthText) : '',
      channel: by?.text ? { id: channelId.startsWith('UC') ? channelId : '', name: by.text, avatar: '' } : null,
    });
  }
  return {
    id: p.playlistId || '',
    title: txt(p.title) || txt(p.titleText),
    channel: txt(p.ownerName) || txt(p.longBylineText),
    total: Number(p.totalVideos) || 0,
    endless: !!p.isInfinite,
    index,
    items,
  };
}

// Depth-first search for the first value stored under `key` anywhere in a raw API response.
export function findKey(o, key, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 30) return undefined;
  if (!Array.isArray(o) && key in o) return o[key];
  for (const v of Array.isArray(o) ? o : Object.values(o)) {
    const r = findKey(v, key, depth + 1);
    if (r !== undefined) return r;
  }
  return undefined;
}

// One entry of the Shorts feed (raw "reelWatchEndpoint" from /reel/reel_watch_sequence).
export function shortFromEndpoint(ep) {
  if (!ep?.videoId) return null;
  const vd = ep.unserializedPrefetchData?.playerResponse?.videoDetails;
  return {
    kind: 'short',
    id: ep.videoId,
    title: vd?.title || '',
    thumb: pickThumb(ep.thumbnail?.thumbnails, 400) || `https://i.ytimg.com/vi/${ep.videoId}/oar2.jpg`,
    channel: vd ? { id: vd.channelId || '', name: vd.author || '', avatar: '' } : null,
  };
}

// Title, channel and like count of one Short (raw response of /reel/reel_item_watch).
export function shortDetails(data) {
  const bar = findKey(data, 'reelChannelBarViewModel');
  const title = findKey(data, 'shortsVideoTitleViewModel');
  const like = findKey(data, 'likeButtonViewModel');
  const header = findKey(data, 'reelPlayerHeaderRenderer');
  const channelId = findKey(bar?.channelName, 'browseId') || findKey(header?.channelNavigationEndpoint, 'browseId') || '';
  const name = txt(bar?.channelName) || txt(header?.channelTitleText);
  return {
    title: txt(title?.text) || txt(header?.reelTitleText),
    channel: name || channelId ? { id: channelId, name, avatar: findKey(bar?.decoratedAvatarViewModel, 'sources')?.[0]?.url || '' } : null,
    likes: findKey(like?.toggleButtonViewModel, 'defaultButtonViewModel')?.buttonViewModel?.title || '',
    liked: like?.likeStatusEntity?.likeStatus === 'LIKE',
    published: txt(header?.timestampText),
  };
}

export function comment(thread) {
  const c = thread?.comment || thread;
  if (!c || !c.content) return null;
  return {
    id: c.comment_id || '',
    text: txt(c.content),
    author: txt(c.author?.name).replace(/^N\/A$/, ''),
    authorId: c.author?.id || '',
    avatar: pickThumb(c.author?.thumbnails, 40),
    published: txt(c.published_time),
    likes: txt(c.like_count),
    replies: txt(c.reply_count),
    pinned: !!c.is_pinned,
  };
}

// A channel header lists "@handle", then subscribers and video count. YouTube now often sends the two
// numbers glued together without words ("1.26M1.5K"), so they are pulled apart here.
export function channelStats(parts) {
  const rest = (parts || []).filter((t) => t && !t.startsWith('@'));
  const worded = rest.find((t) => /subscriber/i.test(t));
  if (worded) return worded;
  for (const t of rest) {
    const m = /^([\d.,]+[KMB])([\d.,]+[KMB]?)$/i.exec(t);
    if (m) return `${m[1]} subscribers · ${m[2]} videos`;
  }
  return '';
}

// Everything that talks to YouTube's browsing API (through youtubei.js): feeds, search, video pages,
// channels, Shorts, and the signed-in actions. Returns plain objects ready for the page.
import crypto from 'node:crypto';
import { Innertube, Log } from 'youtubei.js';
import { channelStats, collect, comment, findKey, pickThumb, playlistPanel, shortDetails, shortFromEndpoint, txt } from './normalize.js';
import { getAccount, getSettings } from './store.js';

Log.setLevel(Log.Level.NONE);

export class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// ---- session ----

let session = null;
let sessionAt = 0;
let creating = null;

export function resetSession() {
  session = null;
  creating = null;
  pages.clear();
  infos.clear();
}

export async function createSession(cookieHeader) {
  const region = getSettings().region;
  return Innertube.create({
    cookie: cookieHeader || undefined,
    retrieve_player: false, // streams come from yt-dlp, so the player script is not needed
    enable_session_cache: false,
    ...(region ? { location: region } : {}),
  });
}

async function yt() {
  if (session && Date.now() - sessionAt < 6 * 3600_000) return session;
  if (!creating) {
    creating = createSession(getAccount()?.header)
      .then((s) => { session = s; sessionAt = Date.now(); return s; })
      .finally(() => { creating = null; });
  }
  return creating;
}

const signedIn = () => !!getAccount();
function needAccount() {
  if (!signedIn()) throw new ApiError(401, 'Sign in under Settings to use this.', 'signin');
}

// Checks that a set of cookies really is a signed-in session, and returns the account's name and picture.
export async function checkCookies(cookieHeader) {
  let s;
  try {
    s = await createSession(cookieHeader);
  } catch (e) {
    throw new ApiError(502, 'YouTube could not be reached to check these cookies. Try again in a moment.', 'youtube');
  }
  let name = '';
  let avatar = '';
  let ok = false;
  try {
    const list = await s.account.getInfo(true);
    const me = list.find((a) => a.is_selected) || list[0];
    if (me) {
      ok = true;
      name = txt(me.account_name);
      avatar = pickThumb(me.account_photo, 88);
    }
  } catch { /* fall through to the second check */ }
  if (!ok) {
    try {
      const r = await s.actions.execute('/browse', { browseId: 'FEsubscriptions' });
      const flag = (r.data?.responseContext?.serviceTrackingParams || []).flatMap((p) => p.params || []).find((p) => p.key === 'logged_in');
      ok = flag?.value === '1';
    } catch { ok = false; }
  }
  if (!ok) throw new ApiError(400, 'YouTube did not accept these cookies as a signed-in session. They may have expired; export fresh ones and try again.', 'cookies');
  return { session: s, name, avatar };
}

export function adoptSession(s) {
  resetSession();
  session = s;
  sessionAt = Date.now();
}

// ---- paging: "load more" tokens point at the page object they continue ----

const pages = new Map();
function remember(obj, more) {
  if (!more) return null;
  const token = crypto.randomBytes(12).toString('base64url');
  pages.set(token, { obj, at: Date.now() });
  if (pages.size > 400) pages.delete(pages.keys().next().value);
  return token;
}
function recall(token) {
  const p = pages.get(token);
  if (!p || Date.now() - p.at > 2 * 3600_000) throw new ApiError(410, 'This list is too old to continue. Reload the page.', 'stale');
  return p.obj;
}

const roots = (f) => {
  const p = f.page || {};
  return [p.contents, p.continuation_contents, p.on_response_received_actions, p.on_response_received_commands, p.on_response_received_endpoints];
};

function feedPage(feed) {
  let more = false;
  try { more = !!feed.has_continuation; } catch { more = false; }
  return { items: collect(...roots(feed)), next: remember(feed, more) };
}

async function wrap(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ApiError) throw e;
    const msg = String(e?.message || e);
    if (/\b401\b|sign.?in|logged in|unauthorized/i.test(msg) && signedIn()) {
      throw new ApiError(401, 'YouTube no longer accepts the saved sign-in. Sign in again under Settings.', 'expired');
    }
    throw new ApiError(502, msg.slice(0, 300), 'youtube');
  }
}

export async function more(token) {
  const obj = recall(token);
  return wrap(async () => {
    if (obj.kind === 'shorts') return shortsPage(obj.token);
    if (obj.kind === 'seeded') return seededPage(await obj.info.getWatchNextContinuation());
    if (obj.kind === 'comments') return commentsPage(await obj.page.getContinuation());
    if (obj.kind === 'playlist') {
      const p = await obj.page.getContinuation();
      return { items: collect(p.items), next: remember({ kind: 'playlist', page: p }, p.has_continuation) };
    }
    if (obj.kind === 'search') return searchPage(await obj.page.getContinuation());
    return feedPage(await obj.getContinuation());
  });
}

// ---- feeds ----

export const home = () => wrap(async () => feedPage(await (await yt()).getHomeFeed()));
export const subscriptions = () => wrap(async () => { needAccount(); return feedPage(await (await yt()).getSubscriptionsFeed()); });
export const history = () => wrap(async () => { needAccount(); return feedPage(await (await yt()).getHistory()); });
export const myPlaylists = () => wrap(async () => { needAccount(); return feedPage(await (await yt()).getPlaylists()); });
export const myChannels = () => wrap(async () => { needAccount(); return feedPage(await (await yt()).getChannelsFeed()); });

function searchPage(s) {
  return { items: collect(s.results), next: remember({ kind: 'search', page: s }, s.has_continuation) };
}
export const search = (q) => wrap(async () => searchPage(await (await yt()).search(q)));
export const suggest = (q) => wrap(async () => (await (await yt()).getSearchSuggestions(q)).slice(0, 10)).catch(() => []);

const LIST_ID = /^[\w-]{2,64}$/;

// A playlist as the watch page lists it: the videos around the one that is playing, and where that one is.
// This is also the only way to see inside a Mix, which YouTube builds per viewer and has no page of its own.
export const queue = (listId, videoId) => wrap(async () => {
  if (!LIST_ID.test(listId)) throw new ApiError(400, 'That is not a playlist.', 'gone');
  if (['WL', 'LL'].includes(listId)) needAccount();
  const y = await yt();
  const ask = (withVideo) => y.actions.execute('/next', { playlistId: listId, ...(withVideo ? { videoId } : {}) });
  let r = await ask(!!videoId);
  let p = playlistPanel(r.data?.contents?.twoColumnWatchNextResults?.playlist?.playlist);
  // A video that is not in the list gets no list back; the list from its start is still useful.
  if (!p?.items.length && videoId) {
    r = await ask(false);
    p = playlistPanel(r.data?.contents?.twoColumnWatchNextResults?.playlist?.playlist);
  }
  if (!p?.items.length) throw new ApiError(404, 'YouTube returned nothing for this playlist. It may be private or deleted.', 'gone');
  return { ...p, id: listId };
});

const isMix = (id) => /^RD/.test(id);

export const playlist = (id) => wrap(async () => {
  if (['WL', 'LL'].includes(id)) needAccount();
  const fromQueue = async () => {
    const q = await queue(id, /^RD[\w-]{11}$/.test(id) ? id.slice(2) : '');
    return { id, title: q.title, count: q.endless ? 'Mix' : q.total ? q.total + ' videos' : '', channel: q.channel, items: q.items, next: null };
  };
  if (isMix(id)) return fromQueue();
  let p;
  try {
    p = await (await yt()).getPlaylist(id);
  } catch (e) {
    // Some playlists have no page of their own (or one this app cannot read) but still play.
    try { return await fromQueue(); } catch { throw e; }
  }
  return {
    id,
    title: txt(p.info?.title),
    count: txt(p.info?.total_items),
    channel: txt(p.info?.author?.name),
    items: collect(p.items),
    next: remember({ kind: 'playlist', page: p }, p.has_continuation),
  };
});

// ---- one video ----

const infos = new Map(); // id -> VideoInfo, kept briefly for "mark as watched"
function keepInfo(id, info) {
  infos.set(id, info);
  if (infos.size > 30) infos.delete(infos.keys().next().value);
}

export const video = (id) => wrap(async () => {
  const info = await (await yt()).getInfo(id);
  keepInfo(id, info);
  const b = info.basic_info || {};
  const p = info.primary_info;
  const s = info.secondary_info;
  const seg = findKey(p?.menu?.top_level_buttons, 'like_status_entity') || {};
  const likeBtn = (p?.menu?.top_level_buttons || []).find((x) => x?.like_button || x?.short_like_count || x?.like_count != null);
  return {
    id,
    title: txt(p?.title) || b.title || '',
    // The plain description keeps full links; the formatted one shortens them to "https://exam...".
    description: b.short_description || txt(s?.description) || '',
    views: txt(p?.view_count?.view_count) || txt(p?.view_count) || (b.view_count ? b.view_count.toLocaleString('en-US') + ' views' : ''),
    published: txt(p?.published) || txt(p?.relative_date),
    likes: likeBtn?.short_like_count || (b.like_count ? String(b.like_count) : ''),
    liked: seg.like_status === 'LIKE' || b.is_liked === true,
    disliked: seg.like_status === 'DISLIKE' || b.is_disliked === true,
    live: !!b.is_live,
    upcoming: !!b.is_upcoming,
    duration: b.duration || 0,
    channel: {
      id: s?.owner?.author?.id || b.channel_id || b.channel?.id || '',
      name: txt(s?.owner?.author?.name) || b.author || b.channel?.name || '',
      avatar: pickThumb(s?.owner?.author?.thumbnails, 88),
      subs: txt(s?.owner?.subscriber_count),
      subscribed: !!s?.subscribe_button?.subscribed,
    },
    related: collect(info.watch_next_feed),
    signedIn: signedIn(),
  };
});

function commentsPage(c) {
  return {
    items: (c.contents || []).map(comment).filter(Boolean),
    next: remember({ kind: 'comments', page: c }, c.has_continuation),
  };
}
export const comments = (id) => wrap(async () => commentsPage(await (await yt()).getComments(id)));

export const markWatched = (id) => wrap(async () => {
  if (!signedIn() || !getSettings().history) return { ok: false };
  let info = infos.get(id);
  if (!info) {
    info = await (await yt()).getInfo(id);
    keepInfo(id, info);
  }
  try {
    await info.addToWatchHistory();
    return { ok: true };
  } catch {
    return { ok: false }; // YouTube does not always hand out what is needed to record a view
  }
});

export const rate = (id, action) => wrap(async () => {
  needAccount();
  const i = (await yt()).interact;
  if (action === 'like') await i.like(id);
  else if (action === 'dislike') await i.dislike(id);
  else await i.removeRating(id);
  return { ok: true };
});

export const subscribe = (channelId, on) => wrap(async () => {
  needAccount();
  const i = (await yt()).interact;
  if (on) await i.subscribe(channelId);
  else await i.unsubscribe(channelId);
  return { ok: true };
});

// ---- channels ----

const TABS = { videos: 'getVideos', shorts: 'getShorts', live: 'getLiveStreams', playlists: 'getPlaylists' };

export const channel = (idOrHandle, tab = 'videos') => wrap(async () => {
  const y = await yt();
  let id = idOrHandle;
  if (!/^UC[\w-]{22}$/.test(id)) {
    const ep = await y.resolveURL('https://www.youtube.com/' + (id.startsWith('@') ? id : '@' + id));
    id = ep?.payload?.browseId;
    if (!id) throw new ApiError(404, 'That channel was not found.', 'gone');
  }
  const c = await y.getChannel(id);
  const m = c.metadata || {};
  const hv = c.header?.content || c.header || {};
  const headerRows = (hv.metadata?.metadata_rows || []).flatMap((r) => (r.metadata_parts || []).map((p) => txt(p.text)));
  const has = { videos: c.has_videos, shorts: c.has_shorts, live: c.has_live_streams, playlists: c.has_playlists };
  const tabs = Object.keys(TABS).filter((t) => has[t]);
  const use = tabs.includes(tab) ? tab : tabs[0];
  const page = use ? await c[TABS[use]]() : c;
  return {
    id,
    title: m.title || txt(hv.title?.text) || '',
    avatar: pickThumb(m.avatar || m.thumbnail, 160),
    banner: pickThumb(hv.banner?.image, 1000),
    handle: headerRows.find((t) => t.startsWith('@')) || '',
    subs: txt(c.header?.subscribers) || channelStats(headerRows),
    description: m.description || '',
    subscribed: !!findKey(c.header, 'subscribed'),
    tabs,
    tab: use || '',
    signedIn: signedIn(),
    ...feedPage(page),
  };
});

// ---- Shorts ----

async function shortsPage(token) {
  const y = await yt();
  const r = await y.actions.execute('/reel/reel_watch_sequence', { sequenceParams: token });
  const items = (r.data?.entries || []).map((e) => shortFromEndpoint(e?.command?.reelWatchEndpoint)).filter(Boolean);
  const nextToken = r.data?.continuationEndpoint?.continuationCommand?.token;
  return { items, next: remember({ kind: 'shorts', token: nextToken }, !!nextToken && items.length > 0) };
}

function seededPage(info) {
  const items = (info.watch_next_feed || []).map((e) => shortFromEndpoint(e?.payload)).filter(Boolean);
  return { items, next: remember({ kind: 'seeded', info }, !!info.wn_has_continuation && items.length > 0) };
}

// The Shorts feed. Without `start` YouTube picks the first one (personalised when signed in);
// with `start` the feed begins at that Short and continues with similar ones.
export const shorts = (start) => wrap(async () => {
  const y = await yt();
  if (start) {
    const [info, d] = await Promise.all([y.getShortsVideoInfo(start), shortInfo(start).catch(() => ({}))]);
    const first = { kind: 'short', id: start, title: d.title || info.basic_info?.title || '', thumb: `https://i.ytimg.com/vi/${start}/oar2.jpg`, channel: d.channel || null, likes: d.likes || '', liked: !!d.liked };
    const rest = seededPage(info);
    return { items: [first, ...rest.items.filter((i) => i.id !== start)], next: rest.next };
  }
  const r = await y.actions.execute('/reel/reel_item_watch', { params: 'CA8%3D', inputType: 'REEL_WATCH_INPUT_TYPE_SEEDLESS', disablePlayerResponse: true });
  const firstId = r.data?.replacementEndpoint?.reelWatchEndpoint?.videoId;
  if (!firstId) throw new ApiError(502, 'YouTube returned no Shorts.', 'youtube');
  const d = shortDetails(r.data);
  const first = { kind: 'short', id: firstId, title: d.title, thumb: `https://i.ytimg.com/vi/${firstId}/oar2.jpg`, channel: d.channel, likes: d.likes, liked: d.liked };
  const seq = r.data?.sequenceContinuation;
  if (!seq) return { items: [first], next: null };
  const rest = await shortsPage(seq);
  return { items: [first, ...rest.items.filter((i) => i.id !== firstId)], next: rest.next };
});

export const shortInfo = (id) => wrap(async () => {
  const y = await yt();
  const r = await y.actions.execute('/reel/reel_item_watch', { playerRequest: { videoId: id }, params: 'CAUwAg%3D%3D', disablePlayerResponse: true });
  return shortDetails(r.data);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { collect, comment, channelStats, pickThumb, shortDetails, shortFromEndpoint, txt, playlistPanel } from '../server/src/normalize.js';

const thumbs = (id) => [{ url: `https://i.ytimg.com/vi/${id}/s.jpg`, width: 168 }, { url: `https://i.ytimg.com/vi/${id}/m.jpg`, width: 336 }, { url: `https://i.ytimg.com/vi/${id}/l.jpg`, width: 720 }];
const T = (text) => ({ text });

const classic = {
  type: 'Video', video_id: 'aaaaaaaaaaa', title: T('Classic'), thumbnails: thumbs('a'),
  thumbnail_overlays: [{ type: 'ThumbnailOverlayTimeStatus', text: '7:45', style: 'DEFAULT' }],
  author: { id: 'UC1', name: 'Chan', thumbnails: [{ url: '//yt3/a.jpg', width: 68 }] },
  short_view_count: T('11M'), published: T('7y ago'),
  endpoint: { type: 'NavigationEndpoint', payload: { videoId: 'aaaaaaaaaaa' } },
};
const lockup = (id, rows, extra = {}) => ({
  type: 'LockupView', content_id: id, content_type: 'VIDEO',
  content_image: { type: 'ThumbnailView', image: thumbs(id), overlays: [{ badges: [{ text: '44:52' }] }] },
  metadata: {
    title: T('Lockup ' + id),
    metadata: { metadata_rows: rows.map((r) => ({ metadata_parts: r.map((p) => ({ text: T(p) })) })) },
    image: { avatar: { image: [{ url: 'https://yt3/av.jpg', width: 68 }] }, renderer_context: { command_context: { on_tap: { payload: { browseId: 'UC2' } } } } },
  },
  ...extra,
});
const short = { type: 'ShortsLockupView', on_tap_endpoint: { payload: { videoId: 'sssssssssss' } }, overlay_metadata: { primary_text: T('A short'), secondary_text: T('14K views') }, thumbnail_view_model: { image: thumbs('s') } };

test('helpers', () => {
  assert.equal(txt({ runs: [{ text: 'a' }, { text: 'b' }] }), 'ab');
  assert.equal(txt(null), '');
  assert.equal(pickThumb(thumbs('x')), 'https://i.ytimg.com/vi/x/m.jpg', 'smallest that is wide enough');
  assert.equal(pickThumb([{ url: '//a/b.jpg', width: 10 }]), 'https://a/b.jpg');
  assert.equal(channelStats(['@Blender', '1.26M1.5K']), '1.26M subscribers · 1.5K videos');
  assert.equal(channelStats(['@x', '12K subscribers']), '12K subscribers');
});

test('classic video cards', () => {
  const [c] = collect([classic]);
  assert.deepEqual(c, { kind: 'video', id: 'aaaaaaaaaaa', title: 'Classic', thumb: 'https://i.ytimg.com/vi/a/m.jpg', duration: '7:45', views: '11M', published: '7y ago', live: false, channel: { id: 'UC1', name: 'Chan', avatar: 'https://yt3/a.jpg' } });
});

test('newer "lockup" cards, with and without a channel row', () => {
  const [a, b] = collect([lockup('bbbbbbbbbbb', [['Peter Rabbit'], ['8.9M', '5y ago']]), lockup('ccccccccccc', [['347K', '3w ago']])]);
  assert.equal(a.channel.name, 'Peter Rabbit');
  assert.equal(a.channel.id, 'UC2');
  assert.equal(a.views, '8.9M');
  assert.equal(a.published, '5y ago');
  assert.equal(a.duration, '44:52');
  assert.equal(b.views, '347K');
  assert.equal(b.published, '3w ago');
  assert.equal(b.channel.name, '', 'a stats row is not mistaken for the channel name');
});

test('playlists and channels', () => {
  const pl = { type: 'LockupView', content_id: 'PL1', content_type: 'PLAYLIST', content_image: { primary_thumbnail: { image: thumbs('p'), overlays: [{ badges: [{ text: '17 videos' }] }] } }, metadata: { title: T('My list'), metadata: { metadata_rows: [{ metadata_parts: [{ text: T('Blender') }, { text: T('Playlist') }] }] } } };
  const ch = { type: 'Channel', id: 'UC9', author: { id: 'UC9', name: 'Studio', thumbnails: [{ url: '//yt3/c.jpg', width: 176 }] }, subscriber_count: T('@studio'), video_count: T('578K subscribers') };
  const [p, c] = collect([pl, ch]);
  assert.deepEqual([p.kind, p.id, p.title, p.count, p.channel.name], ['playlist', 'PL1', 'My list', '17 videos', 'Blender']);
  assert.deepEqual([c.kind, c.id, c.title, c.subs, c.handle], ['channel', 'UC9', 'Studio', '578K subscribers', '@studio']);
});

test('collect keeps page order, looks inside shelves, and drops repeats', () => {
  const page = {
    contents: [
      { type: 'RichItem', content: classic },
      { type: 'RichSection', content: { type: 'RichShelf', title: T('Shorts'), contents: [{ type: 'RichItem', content: short }] } },
      { type: 'ItemSection', contents: [lockup('bbbbbbbbbbb', [['X'], ['1', '2']]), classic] },
      { type: 'ContinuationItem', endpoint: { payload: { nested: classic } } },
    ],
  };
  assert.deepEqual(collect(page).map((c) => c.kind + ':' + c.id), ['video:aaaaaaaaaaa', 'short:sssssssssss', 'video:bbbbbbbbbbb']);
});

test('collect unwraps youtubei.js list holders and survives odd input', () => {
  const holder = { is_array: true, array: () => [classic] };
  assert.equal(collect(holder).length, 1);
  const loop = { type: 'X' }; loop.self = loop;
  assert.deepEqual(collect(loop, null, undefined, 'text', 5, { type: 'Video' }), []);
});

test('Shorts feed entries and details', () => {
  assert.deepEqual(shortFromEndpoint({ videoId: 'sssssssssss', thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/s/frame0.jpg', width: 1080 }] }, unserializedPrefetchData: { playerResponse: { videoDetails: { title: 'Sand', author: 'Lilo', channelId: 'UC5' } } } }),
    { kind: 'short', id: 'sssssssssss', title: 'Sand', thumb: 'https://i.ytimg.com/vi/s/frame0.jpg', channel: { id: 'UC5', name: 'Lilo', avatar: '' } });
  assert.equal(shortFromEndpoint({}), null);
  const d = shortDetails({ overlay: { reelPlayerOverlayRenderer: { playerOverlay: { reelPlayerOverlayViewModel: {
    metapanel: { reelMetapanelViewModel: { metadataItems: [
      { reelChannelBarViewModel: { channelName: { content: '@fam', commandRuns: [{ onTap: { innertubeCommand: { browseEndpoint: { browseId: 'UC7' } } } }] } } },
      { shortsVideoTitleViewModel: { text: { content: 'Title here' } } }] } },
    actionBar: { reelActionBarViewModel: { buttonViewModels: [{ likeButtonViewModel: { likeStatusEntity: { likeStatus: 'LIKE' }, toggleButtonViewModel: { toggleButtonViewModel: { defaultButtonViewModel: { buttonViewModel: { title: '4.9K' } } } } } }] } } } } } } });
  assert.deepEqual([d.title, d.channel.name, d.channel.id, d.likes, d.liked], ['Title here', '@fam', 'UC7', '4.9K', true]);
  assert.deepEqual(shortDetails({}), { title: '', channel: null, likes: '', liked: false, published: '' });
});

test('comments', () => {
  const c = comment({ type: 'CommentThread', comment: { comment_id: 'c1', content: T('Hello'), author: { id: 'UC3', name: 'N/A', thumbnails: [] }, published_time: '2 years ago', like_count: '2K', reply_count: '15', is_pinned: false } });
  assert.deepEqual(c, { id: 'c1', text: 'Hello', author: '', authorId: 'UC3', avatar: '', published: '2 years ago', likes: '2K', replies: '15', pinned: false });
  assert.equal(comment({}), null);
});

test('the playlist beside a playing video', () => {
  const v = (id, title, extra = {}) => ({ playlistPanelVideoRenderer: { videoId: id, title: { simpleText: title }, lengthText: { simpleText: '3:34' }, thumbnail: { thumbnails: [{ url: '//i.ytimg.com/vi/' + id + '/hq.jpg', width: 336 }] },
    longBylineText: { runs: [{ text: 'Rick', navigationEndpoint: { browseEndpoint: { browseId: 'UCuAXFkgsw1L7xaCfnd5JJOw' } } }] }, ...extra } });
  const p = playlistPanel({ playlistId: 'PL1', title: 'Hits', ownerName: { simpleText: 'Music' }, totalVideos: 182, isInfinite: false,
    contents: [v('aaaaaaaaaaa', 'One'), { messageRenderer: { text: 'hidden' } }, v('bbbbbbbbbbb', 'Two', { selected: true }), v('aaaaaaaaaaa', 'One again')] });
  assert.deepEqual([p.id, p.title, p.channel, p.total, p.endless, p.index], ['PL1', 'Hits', 'Music', 182, false, 1]);
  assert.deepEqual(p.items.map((x) => x.id), ['aaaaaaaaaaa', 'bbbbbbbbbbb']);
  assert.deepEqual(p.items[0], { kind: 'video', id: 'aaaaaaaaaaa', title: 'One', thumb: 'https://i.ytimg.com/vi/aaaaaaaaaaa/hq.jpg', duration: '3:34', channel: { id: 'UCuAXFkgsw1L7xaCfnd5JJOw', name: 'Rick', avatar: '' } });
  const mix = playlistPanel({ title: 'Mix', isInfinite: true, contents: [v('ccccccccccc', 'Three')] });
  assert.deepEqual([mix.total, mix.endless, mix.index], [0, true, -1]);
  assert.equal(playlistPanel(undefined), null);
  assert.equal(playlistPanel({}), null);
});

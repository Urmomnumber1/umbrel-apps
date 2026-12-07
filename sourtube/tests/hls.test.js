import test from 'node:test';
import assert from 'node:assert/strict';
import { rewritePlaylist, signUrl, openUrl, keepOriginalAudio, audioKind } from '../server/src/hlsproxy.js';

const MASTER = `#EXTM3U
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-MEDIA:URI="https://manifest.googlevideo.com/api/manifest/hls_playlist/itag/234/a.m3u8",TYPE=AUDIO,GROUP-ID="234",NAME="Default",DEFAULT=YES
#EXT-X-STREAM-INF:BANDWIDTH=1000,CODECS="avc1.4D401F,mp4a.40.2",RESOLUTION=1280x720,AUDIO="234"
https://manifest.googlevideo.com/api/manifest/hls_playlist/itag/232/v.m3u8
`;

test('every address in a master playlist is replaced by a signed local link', () => {
  const out = rewritePlaylist(MASTER, 'https://manifest.googlevideo.com/api/manifest/hls_variant/x.m3u8');
  assert.doesNotMatch(out, /googlevideo/);
  const links = out.match(/\/api\/px\/[\w-]+\/[\w-]+/g);
  assert.equal(links.length, 2);
  assert.equal(openUrl(links[0]), 'https://manifest.googlevideo.com/api/manifest/hls_playlist/itag/234/a.m3u8');
  assert.equal(openUrl(links[1]), 'https://manifest.googlevideo.com/api/manifest/hls_playlist/itag/232/v.m3u8');
  assert.match(out, /TYPE=AUDIO,GROUP-ID="234"/, 'other attributes are left alone');
});

test('relative addresses are resolved against the playlist they came from', () => {
  const out = rewritePlaylist('#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:2,\nseg/1.m4s\n', 'https://rr1.googlevideo.com/videoplayback/id/1/pl.m3u8');
  const links = out.match(/\/api\/px\/[\w-]+\/[\w-]+/g);
  assert.deepEqual(links.map((l) => openUrl(l)), ['https://rr1.googlevideo.com/videoplayback/id/1/init.mp4', 'https://rr1.googlevideo.com/videoplayback/id/1/seg/1.m4s']);
});

test('links cannot be forged or pointed elsewhere', () => {
  const good = signUrl('https://rr1---sn-x.googlevideo.com/videoplayback?a=1');
  assert.equal(openUrl(good), 'https://rr1---sn-x.googlevideo.com/videoplayback?a=1');
  const [, , , sig] = good.split('/');
  const other = Buffer.from('https://rr1---sn-x.googlevideo.com/videoplayback?a=2').toString('base64url');
  assert.equal(openUrl(`/api/px/${sig}/${other}`), null, 'a signature only fits its own address');
  assert.equal(openUrl(signUrl('https://evil.example/x')), null, 'only video hosts are allowed');
  assert.equal(openUrl(signUrl('https://googlevideo.com.evil.example/x')), null);
  assert.equal(openUrl(signUrl('file:///etc/passwd')), null);
  assert.equal(openUrl('/api/px/short/abc'), null);
});

// ---- translated voice tracks ----

const HOST = 'https://manifest.googlevideo.com/api/manifest/hls_playlist';
const track = (itag, tags, lang, name, def) => `#EXT-X-MEDIA:URI="${HOST}/itag/${itag}/xtags/${encodeURIComponent(tags)}/a.m3u8",TYPE=AUDIO,GROUP-ID="${itag}",LANGUAGE="${lang}",NAME="${name}",DEFAULT=${def ? 'YES' : 'NO'},AUTOSELECT=YES`;
const DUBBED = [
  '#EXTM3U',
  track(233, 'acont=dubbed-auto:lang=es', 'es', 'Spanish', true),
  track(233, 'acont=original:lang=en', 'en', 'English', false),
  track(233, 'acont=dubbed-auto:lang=fr', 'fr', 'French', false),
  track(234, 'acont=dubbed-auto:lang=es', 'es', 'Spanish', true),
  track(234, 'acont=original:lang=en', 'en', 'English', false),
  '#EXT-X-STREAM-INF:BANDWIDTH=1000,RESOLUTION=1280x720,AUDIO="234"',
  `${HOST}/itag/232/v.m3u8`,
];
const audio = (lines) => lines.filter((l) => l.includes('TYPE=AUDIO'));

test('what an audio track says about itself', () => {
  assert.equal(audioKind(`${HOST}/xtags/acont%3Doriginal%3Alang%3Den/a.m3u8`), 'original');
  assert.equal(audioKind('https://x/a.m3u8?xtags=acont%3Ddubbed-auto%3Alang%3Dde'), 'dubbed');
  assert.equal(audioKind('https://x/a.m3u8?xtags=acont%253Ddubbed%253Alang%253Dde'), 'dubbed', 'escaped twice');
  assert.equal(audioKind('https://x/a.m3u8', 'English (United States) original'), 'original');
  assert.equal(audioKind('https://x/a.m3u8', 'English descriptive'), 'described');
  assert.equal(audioKind('https://x/%E0%A4%A/a.m3u8', 'Default'), '', 'a badly escaped address is not an error');
});

test('only the original voice is left, and it becomes the one that plays', () => {
  const out = keepOriginalAudio(DUBBED);
  assert.equal(audio(out).length, 2, 'one per quality group');
  for (const l of audio(out)) {
    assert.match(l, /LANGUAGE="en"/);
    assert.match(l, /DEFAULT=YES,AUTOSELECT=YES$/);
  }
  assert.equal(out.length, DUBBED.length - 3);
  assert.deepEqual(out.slice(-2), DUBBED.slice(-2), 'the video lines are untouched');
});

test('the filter runs before links are rewritten, and only when asked for', () => {
  const text = DUBBED.join('\n');
  const base = `${HOST}/master.m3u8`;
  assert.equal(rewritePlaylist(text, base).match(/TYPE=AUDIO/g).length, 5);
  const out = rewritePlaylist(text, base, signUrl, { originalAudio: true });
  assert.equal(out.match(/TYPE=AUDIO/g).length, 2);
  assert.doesNotMatch(out, /googlevideo/);
  for (const link of out.match(/\/api\/px\/[\w-]+\/[\w-]+/g).slice(0, 2)) assert.match(openUrl(link), /acont%3Doriginal/);
});

test('without labels, the video\'s own language decides', () => {
  const plain = (lang, def) => `#EXT-X-MEDIA:URI="${HOST}/${lang}/a.m3u8",TYPE=AUDIO,GROUP-ID="a",LANGUAGE="${lang}",NAME="${lang}",DEFAULT=${def ? 'YES' : 'NO'}`;
  const lines = ['#EXTM3U', plain('es', true), plain('en-US', false), plain('de', false)];
  const out = keepOriginalAudio(lines, 'en');
  assert.equal(audio(out).length, 1);
  assert.match(out[1], /LANGUAGE="en-US",NAME="en-US",DEFAULT=YES,AUTOSELECT=YES/);
  assert.equal(keepOriginalAudio(lines), lines, 'no clue at all: nothing is changed');
  assert.equal(keepOriginalAudio(lines, 'ja'), lines, 'a language that is not offered: nothing is changed');
});

test('dubbed tracks are dropped even when nothing is marked as the original', () => {
  const lines = ['#EXTM3U',
    '#EXT-X-MEDIA:URI="https://x/a.m3u8?xtags=acont%3Ddubbed-auto%3Alang%3Des",TYPE=AUDIO,GROUP-ID="a",LANGUAGE="es",NAME="Spanish",DEFAULT=YES',
    '#EXT-X-MEDIA:URI="https://x/b.m3u8",TYPE=AUDIO,GROUP-ID="a",LANGUAGE="en",NAME="English",DEFAULT=NO'];
  const out = keepOriginalAudio(lines);
  assert.equal(out.length, 2);
  assert.match(out[1], /NAME="English",DEFAULT=YES,AUTOSELECT=YES/);
});

test('a single voice, subtitles and ordinary playlists are left alone', () => {
  const one = MASTER.split('\n');
  assert.equal(keepOriginalAudio(one), one);
  const subs = ['#EXTM3U', '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="original",LANGUAGE="en",URI="https://x/s.m3u8"', '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="dubbed",LANGUAGE="es",URI="https://x/t.m3u8"'];
  assert.equal(keepOriginalAudio(subs), subs);
  const media = ['#EXTM3U', '#EXTINF:2,', 'seg1.ts', '#EXTINF:2,', 'seg2.ts'];
  assert.equal(keepOriginalAudio(media), media);
});

test('when the voice is part of each video quality, the dubbed qualities go', () => {
  const v = (tags, h) => [`#EXT-X-STREAM-INF:BANDWIDTH=${h * 1000},RESOLUTION=${Math.round(h * 16 / 9)}x${h}`, `${HOST}/itag/9${h}/xtags/${encodeURIComponent(tags)}/v.m3u8`];
  const lines = ['#EXTM3U', ...v('acont=dubbed-auto:lang=es', 360), ...v('acont=original:lang=en', 360), ...v('acont=dubbed-auto:lang=es', 720), ...v('acont=original:lang=en', 720)];
  const out = keepOriginalAudio(lines);
  assert.equal(out.length, 5);
  assert.ok(out.filter((l) => !l.startsWith('#')).every((l) => /original/.test(decodeURIComponent(l))));
});

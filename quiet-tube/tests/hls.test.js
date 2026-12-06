import test from 'node:test';
import assert from 'node:assert/strict';
import { rewritePlaylist, signUrl, openUrl } from '../app/server/hlsproxy.js';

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

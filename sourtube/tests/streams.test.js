import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.ST_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'st-streams-'));
const { choose, explain, newer } = await import('../server/src/streams.js');

test('YouTube\'s own HLS stream is preferred', () => {
  const pick = choose({
    id: 'x', title: 'T', duration: 10, chapters: [{ start_time: 0, title: 'Intro' }],
    formats: [
      { format_id: '18', protocol: 'https', url: 'https://a/18', vcodec: 'avc1', acodec: 'mp4a', height: 360, ext: 'mp4' },
      { format_id: '232', protocol: 'm3u8_native', url: 'https://a/pl', manifest_url: 'https://a/master.m3u8', vcodec: 'avc1' },
    ],
  });
  assert.equal(pick.type, 'hls');
  assert.equal(pick.src, 'https://a/master.m3u8');
  assert.deepEqual(pick.chapters, [{ start: 0, title: 'Intro' }]);
});

test('without HLS, the best single file up to 720p is used', () => {
  const f = (id, height, extra = {}) => ({ format_id: id, protocol: 'https', url: 'https://a/' + id, vcodec: 'avc1', acodec: 'mp4a', height, ext: 'mp4', ...extra });
  const pick = choose({ formats: [f('18', 360), f('22', 720), f('37', 1080), f('137', 1080, { acodec: 'none' }), f('drm', 720, { has_drm: true, url: 'https://a/drm' })] });
  assert.equal(pick.type, 'file');
  assert.equal(pick.src, 'https://a/22');
});

test('the video\'s own language is passed on, and a single file is picked in the original voice', () => {
  const hls = choose({ formats: [
    { format_id: '233-0', protocol: 'm3u8_native', url: 'https://a/es', manifest_url: 'https://a/master.m3u8', vcodec: 'none', language: 'es', language_preference: -1 },
    { format_id: '233-1', protocol: 'm3u8_native', url: 'https://a/en', manifest_url: 'https://a/master.m3u8', vcodec: 'none', language: 'en-US', language_preference: 10 },
  ] });
  assert.equal(hls.lang, 'en-US');
  const f = (id, height, language, language_preference) => ({ format_id: id, protocol: 'https', url: 'https://a/' + id, vcodec: 'avc1', acodec: 'mp4a', height, ext: 'mp4', language, language_preference });
  const formats = [f('18-es', 720, 'es', -1), f('18-en', 360, 'en', 10), f('18-fr', 720, 'fr', -1)];
  assert.equal(choose({ formats }).src, 'https://a/18-en', 'the original voice wins over a sharper picture');
  assert.equal(choose({ formats }, { originalAudio: false }).src, 'https://a/18-es');
});

test('nothing playable gives null', () => {
  assert.equal(choose({ formats: [{ protocol: 'https', url: 'u', vcodec: 'avc1', acodec: 'none' }] }), null);
  assert.equal(choose({}), null);
});

test('yt-dlp errors become reasons a person can act on', () => {
  assert.equal(explain("WARNING: x\nERROR: [youtube] abcdefghijk: Sign in to confirm you’re not a bot. Use --cookies").code, 'bot');
  assert.equal(explain('ERROR: [youtube] abcdefghijk: Sign in to confirm your age. This video may be inappropriate').code, 'login');
  assert.equal(explain('ERROR: [youtube] abcdefghijk: Private video. Sign in if you\'ve been granted access').code, 'login');
  assert.equal(explain('ERROR: [youtube] abcdefghijk: Video unavailable. This video has been removed').code, 'gone');
  const other = explain('ERROR: [youtube] abcdefghijk: Something new broke');
  assert.equal(other.code, 'failed');
  assert.equal(other.message, 'Something new broke');
});

test('version comparison handles yt-dlp and PyPI spellings', () => {
  assert.equal(newer('2026.12.6', '2026.12.06'), false);
  assert.equal(newer('2026.12.7', '2026.12.06'), true);
  assert.equal(newer('2027.1.1', '2026.12.31'), true);
  assert.equal(newer('2026.12.6.1', '2026.12.06'), true);
  assert.equal(newer('2026.11.30', '2026.12.06'), false);
});

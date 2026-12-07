// Runs the real server against a pretend YouTube: a local web server plays the part of the video host,
// and a small script plays the part of yt-dlp. Nothing here touches the internet.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-server-'));
const SEGMENT = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz');
let upstreamHits = [];

const upstream = http.createServer((req, res) => {
  upstreamHits.push(req.url + (req.headers.range ? ' ' + req.headers.range : ''));
  if (req.url === '/master.m3u8') {
    res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
    return res.end('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="en",DEFAULT=YES,URI="audio/pl.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1000,RESOLUTION=640x360,AUDIO="a"\nvideo/pl.m3u8\n');
  }
  if (req.url === '/dubbed.m3u8') {
    res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
    return res.end(['#EXTM3U',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="es",NAME="Spanish",DEFAULT=YES,AUTOSELECT=YES,URI="audio/pl.m3u8?xtags=acont%3Ddubbed-auto%3Alang%3Des"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="en",NAME="English",DEFAULT=NO,AUTOSELECT=YES,URI="audio/pl.m3u8?xtags=acont%3Doriginal%3Alang%3Den"',
      '#EXT-X-STREAM-INF:BANDWIDTH=1000,RESOLUTION=640x360,AUDIO="a"', 'video/pl.m3u8', ''].join('\n'));
  }
  if (req.url === '/video/pl.m3u8') {
    res.writeHead(200, { 'content-type': 'application/x-mpegURL' });
    return res.end('#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:2,\nseg1.m4s\n#EXT-X-ENDLIST\n');
  }
  if (req.url === '/video/seg1.m4s') {
    const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range || '');
    if (m) {
      const part = SEGMENT.subarray(Number(m[1]), Number(m[2]) + 1);
      res.writeHead(206, { 'content-type': 'video/mp4', 'content-range': `bytes ${m[1]}-${m[2]}/${SEGMENT.length}`, 'content-length': part.length, 'accept-ranges': 'bytes' });
      return res.end(part);
    }
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': SEGMENT.length });
    return res.end(SEGMENT);
  }
  if (req.url === '/away') {
    res.writeHead(302, { location: 'http://not-allowed.example/secret' });
    return res.end();
  }
  res.writeHead(404).end();
});

let base;
let server;

before(async () => {
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upstreamUrl = `http://127.0.0.1:${upstream.address().port}`;

  const fake = path.join(tmp, 'fake-ytdlp.mjs');
  fs.writeFileSync(fake, `#!/usr/bin/env node
import fs from 'node:fs';
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('2026.01.01'); process.exit(0); }
fs.appendFileSync(${JSON.stringify(path.join(tmp, 'calls.log'))}, args.join(' ') + '\\n');
const id = args.at(-1).split('v=')[1];
if (id === 'botbotbotbo') { console.error('ERROR: [youtube] ' + id + ': Sign in to confirm you’re not a bot. Use --cookies'); process.exit(1); }
if (id === 'agerestrict' && !args.includes('--cookies')) { console.error('ERROR: [youtube] ' + id + ': Sign in to confirm your age.'); process.exit(1); }
console.log(JSON.stringify({ id, title: 'Test', duration: 12, formats: [{ format_id: '232', protocol: 'm3u8_native', manifest_url: ${JSON.stringify(upstreamUrl)} + (id === 'awayawayawa' ? '/away' : id === 'dubdubdubdu' ? '/dubbed.m3u8' : '/master.m3u8'), url: 'x', vcodec: 'avc1' }] }));
`);
  fs.chmodSync(fake, 0o755);

  Object.assign(process.env, { ST_DATA: path.join(tmp, 'data'), ST_YTDLP: fake, ST_EXTRA_STREAM_HOSTS: '127.0.0.1', ST_NO_LISTEN: '1', ST_NO_UPDATE: '1' });
  ({ server } = await import('../server/src/index.js'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server?.close();
  upstream.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const get = (p, headers) => fetch(base + p, { headers });
const post = (p, body, headers = { 'content-type': 'application/json' }) => fetch(base + p, { method: 'POST', headers, body: JSON.stringify(body) });
const calls = () => (fs.existsSync(path.join(tmp, 'calls.log')) ? fs.readFileSync(path.join(tmp, 'calls.log'), 'utf8').trim().split('\n') : []);

test('serves the page with a strict content policy', async () => {
  const r = await get('/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(await r.text(), /<title>SourTube<\/title>/);
  for (const p of ['/app.js', '/style.css', '/icon.svg', '/hls.min.js', '/manifest.webmanifest']) assert.equal((await get(p)).status, 200, p);
  assert.equal((await get('/server/index.js')).status, 404);
  assert.equal((await get('/api/nope')).status, 404);
});

test('starts signed out with default settings', async () => {
  const s = await (await get('/api/state')).json();
  assert.equal(s.signedIn, false);
  assert.deepEqual(s.settings, { sponsorBlock: true, originalAudio: true, history: true, cookiesForStreams: 'auto', region: '' });
});

test('changes are only accepted from the app itself', async () => {
  assert.equal((await post('/api/settings', { sponsorBlock: false }, { 'content-type': 'text/plain' })).status, 403, 'a plain form post is refused');
  assert.equal((await post('/api/settings', { sponsorBlock: false }, { 'content-type': 'application/json', origin: 'https://evil.example' })).status, 403, 'another site is refused');
  const ok = await post('/api/settings', { sponsorBlock: false, region: 'de', cookiesForStreams: 'bogus', extra: 1 });
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).settings, { sponsorBlock: false, originalAudio: true, history: true, cookiesForStreams: 'auto', region: 'DE' });
  assert.deepEqual(await (await get('/api/sponsor/aaaaaaaaaaa')).json(), [], 'no lookups once sponsor skipping is off');
  await post('/api/settings', { region: '' });
});

test('unusable cookies are refused with a reason, and nothing is saved', async () => {
  const r = await post('/api/account', { cookies: 'foo=bar' });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /not from a signed-in/);
  assert.equal((await (await get('/api/state')).json()).signedIn, false);
  assert.equal(fs.existsSync(path.join(tmp, 'data', 'cookies.txt')), false);
});

test('account pages ask for sign-in', async () => {
  for (const p of ['/api/subscriptions', '/api/history', '/api/playlists', '/api/playlist/WL']) {
    const r = await get(p);
    assert.equal(r.status, 401, p);
    assert.equal((await r.json()).code, 'signin');
  }
  assert.equal((await post('/api/video/aaaaaaaaaaa/rate', { action: 'like' })).status, 401);
  assert.equal((await post('/api/channel/UCaaaaaaaaaaaaaaaaaaaaaa/subscribe', { on: true })).status, 401);
});

test('a dubbed video plays in its original voice unless the setting is turned off', async () => {
  const voices = async () => {
    const s = await (await get('/api/stream/dubdubdubdu')).json();
    return (await (await get(s.url)).text()).split('\n').filter((l) => l.includes('TYPE=AUDIO')).map((l) => /NAME="(\w+)",DEFAULT=(\w+)/.exec(l).slice(1).join(' '));
  };
  assert.deepEqual(await voices(), ['English YES']);
  await post('/api/settings', { originalAudio: false });
  assert.deepEqual(await voices(), ['Spanish YES', 'English NO'], 'off: the stream is passed on as YouTube made it');
  await post('/api/settings', { originalAudio: true });
  assert.deepEqual(await voices(), ['English YES']);
});

test('the playlist queue refuses what is not a playlist, and asks for sign-in for account lists', async () => {
  assert.equal((await get('/api/queue')).status, 400);
  assert.equal((await get('/api/queue?list=a%20b')).status, 400);
  const r = await get('/api/queue?list=WL');
  assert.equal(r.status, 401);
  assert.equal((await r.json()).code, 'signin');
});

test('a video plays through the proxy: playlists rewritten, segments passed through', async () => {
  const s = await (await get('/api/stream/aaaaaaaaaaa')).json();
  assert.equal(s.type, 'hls');
  assert.match(s.url, /^\/api\/px\//);

  const master = await get(s.url);
  assert.equal(master.headers.get('content-type'), 'application/vnd.apple.mpegurl');
  const masterText = await master.text();
  assert.doesNotMatch(masterText, /127\.0\.0\.1|pl\.m3u8/);
  const [audioLink, videoLink] = masterText.match(/\/api\/px\/[\w-]+\/[\w-]+/g);
  assert.ok(audioLink && videoLink);

  const media = await (await get(videoLink)).text();
  const [initLink, segLink] = media.match(/\/api\/px\/[\w-]+\/[\w-]+/g);
  assert.ok(initLink);

  const whole = await get(segLink);
  assert.equal(whole.status, 200);
  assert.equal(await whole.text(), SEGMENT.toString());

  const part = await get(segLink, { range: 'bytes=10-15' });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 10-15/${SEGMENT.length}`);
  assert.equal(await part.text(), 'abcdef');
  assert.ok(upstreamHits.includes('/video/seg1.m4s bytes=10-15'));
});

test('nothing that is streamed is kept: not by the browser, not on the server', async () => {
  const s = await (await get('/api/stream/aaaaaaaaaaa')).json();
  const master = await get(s.url);
  assert.equal(master.headers.get('cache-control'), 'no-store');
  const videoLink = (await master.text()).match(/\/api\/px\/[\w-]+\/[\w-]+/g)[1];
  const segLink = (await (await get(videoLink)).text()).match(/\/api\/px\/[\w-]+\/[\w-]+/g)[1];
  const seg = await get(segLink);
  assert.equal(seg.headers.get('cache-control'), 'no-store');
  await seg.arrayBuffer();

  const files = [];
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      if (f.isDirectory()) walk(path.join(dir, f.name)); else files.push(path.relative(path.join(tmp, 'data'), path.join(dir, f.name)));
    }
  };
  walk(path.join(tmp, 'data'));
  assert.deepEqual(files.sort(), ['settings.json'], 'the data folder holds settings only, never video');
  assert.ok(calls().every((c) => c.includes('-J')), 'yt-dlp is only ever asked to describe a video, not to download it');
});

test('a resolved stream is reused until a fresh one is asked for', async () => {
  const before = calls().length;
  await get('/api/stream/aaaaaaaaaaa');
  assert.equal(calls().length, before, 'second request comes from the cache');
  await get('/api/stream/aaaaaaaaaaa?fresh=1');
  assert.equal(calls().length, before + 1);
  const [a, b] = await Promise.all([get('/api/stream/bbbbbbbbbbb'), get('/api/stream/bbbbbbbbbbb')]);
  assert.equal(a.status + b.status, 400);
  assert.equal(calls().length, before + 2, 'two requests at once share one lookup');
});

test('the proxy refuses made-up links and redirects to other hosts', async () => {
  const s = await (await get('/api/stream/aaaaaaaaaaa')).json();
  const [, , , sig] = s.url.split('/');
  const forged = `/api/px/${sig}/${Buffer.from('http://127.0.0.1:1/other').toString('base64url')}`;
  assert.equal((await get(forged)).status, 403);
  assert.equal((await fetch(base + s.url, { method: 'POST' })).status, 405);
  const away = await (await get('/api/stream/awayawayawa')).json();
  assert.equal((await get(away.url)).status, 502, 'a redirect to a host that is not a video host is not followed');
});

test('yt-dlp failures come back as a reason, and signed-out playback never sends cookies', async () => {
  const r = await get('/api/stream/botbotbotbo');
  assert.equal(r.status, 502);
  const body = await r.json();
  assert.equal(body.code, 'bot');
  assert.match(body.error, /sign in/i);
  const age = await get('/api/stream/agerestrict');
  assert.equal((await age.json()).code, 'login');
  assert.ok(calls().every((c) => !c.includes('--cookies')));
  assert.equal((await get('/api/stream/not-an-id')).status, 404);
});

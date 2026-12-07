// The computer app's way of getting yt-dlp: the ready-made program from yt-dlp's release page, checked
// against the published checksums. Here a local web server plays the release page and a small script
// plays the program. Nothing touches the internet.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-engine-'));
const skip = process.platform === 'win32' ? 'the stand-in program is a shell script' : false;
const program = (version) => Buffer.from(`#!/bin/sh
for a in "$@"; do [ "$a" = "--version" ] && { echo "${version}"; exit 0; }; done
echo '{"id":"x","title":"T","duration":5,"formats":[{"format_id":"232","protocol":"m3u8_native","manifest_url":"http://127.0.0.1:1/master.m3u8","url":"x","vcodec":"avc1"}]}'
`);
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

let asset;
let published = { file: program('2026.01.01'), sum: null }; // sum: null means "the true checksum"
let downloads = 0;
const release = http.createServer((req, res) => {
  if (req.url === '/SHA2-256SUMS') return void res.end(`${'0'.repeat(64)}  yt-dlp.tar.gz\n${published.sum || sha(published.file)}  ${asset}\n`);
  if (req.url === '/' + asset) { downloads++; return void res.end(published.file); }
  res.writeHead(404).end();
});

let base;
let server;
let engineAsset;
let hostIsNumber;

before(async () => {
  await new Promise((r) => release.listen(0, '127.0.0.1', r));
  Object.assign(process.env, { ST_DATA: path.join(tmp, 'data'), ST_ENGINE: 'binary', ST_ENGINE_URL: `http://127.0.0.1:${release.address().port}/`, ST_EXTRA_STREAM_HOSTS: '127.0.0.1', ST_NO_LISTEN: '1', ST_STRICT_HOST: '1' });
  delete process.env.ST_YTDLP;
  delete process.env.ST_NO_UPDATE;
  ({ engineAsset } = await import('../server/src/streams.js'));
  ({ server, hostIsNumber } = await import('../server/src/index.js'));
  asset = engineAsset();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server?.close();
  release.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const state = async () => (await (await fetch(base + '/api/state')).json()).ytdlp;
const update = async () => (await (await fetch(base + '/api/ytdlp/update', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json()).ytdlp;
const bin = () => path.join(tmp, 'data', 'engine', 'yt-dlp');

test('every kind of computer the app is built for has a yt-dlp program', () => {
  assert.equal(engineAsset('win32', 'x64'), 'yt-dlp.exe');
  assert.equal(engineAsset('win32', 'arm64'), 'yt-dlp_arm64.exe');
  assert.equal(engineAsset('darwin', 'arm64'), 'yt-dlp_macos');
  assert.equal(engineAsset('darwin', 'x64'), 'yt-dlp_macos');
  assert.equal(engineAsset('linux', 'x64'), 'yt-dlp_linux');
  assert.equal(engineAsset('linux', 'arm64'), 'yt-dlp_linux_aarch64');
  assert.equal(engineAsset('freebsd', 'x64'), '');
});

test('the first video fetches the engine, checks it, and plays', { skip }, async () => {
  assert.equal((await state()).engine, 'binary');
  assert.equal(fs.existsSync(bin()), false);
  const [a, b] = await Promise.all([fetch(base + '/api/stream/aaaaaaaaaaa'), fetch(base + '/api/stream/bbbbbbbbbbb')]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal((await a.json()).type, 'hls');
  assert.equal(downloads, 1, 'two videos asked for at once share one download');
  assert.equal((await state()).version, '2026.01.01');
  assert.equal(fs.statSync(bin()).mode & 0o111, 0o111, 'the program may be run');
});

test('nothing is downloaded again while the published program is the same', { skip }, async () => {
  const s = await update();
  assert.equal(s.lastError, '');
  assert.equal(downloads, 1);
});

test('a download that does not match its checksum is thrown away', { skip }, async () => {
  published = { file: program('6666.06.06'), sum: 'f'.repeat(64) };
  const s = await update();
  assert.match(s.lastError, /checksum/);
  assert.equal(s.version, '2026.01.01', 'the engine that worked stays');
  assert.equal(fs.existsSync(bin() + '.new'), false);
});

test('a program that does not start is not put in place', { skip }, async () => {
  published = { file: Buffer.from('#!/bin/sh\nexit 3\n'), sum: null };
  const s = await update();
  assert.match(s.lastError, /does not start/);
  assert.equal(s.version, '2026.01.01');
});

test('a newer program replaces the old one', { skip }, async () => {
  published = { file: program('2026.02.02'), sum: null };
  const s = await update();
  assert.equal(s.lastError, '');
  assert.equal(s.version, '2026.02.02');
  assert.equal((await fetch(base + '/api/stream/ccccccccccc')).status, 200);
});

test('the built-in server only answers to a number address', async () => {
  for (const ok of ['127.0.0.1:3418', '192.168.1.20:3418', 'localhost:3418', '[::1]:3418', '10.0.0.5']) assert.equal(hostIsNumber(ok), true, ok);
  for (const bad of ['evil.example:3418', 'umbrel.local', '127.0.0.1.evil.example:3418', '', undefined]) assert.equal(hostIsNumber(bad), false, String(bad));
  const status = (host) => new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port: server.address().port, path: '/api/state', headers: { host } }, (r) => { r.resume(); resolve(r.statusCode); });
  });
  assert.equal(await status('evil.example:3418'), 421, 'a domain name pointed at this computer is refused');
  assert.equal(await status(`127.0.0.1:${server.address().port}`), 200);
});

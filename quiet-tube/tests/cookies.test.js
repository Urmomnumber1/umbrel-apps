import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCookieInput } from '../app/server/cookies.js';

const NETSCAPE = [
  '# Netscape HTTP Cookie File',
  '.youtube.com\tTRUE\t/\tTRUE\t1900000000\tSAPISID\tsap-value',
  '.youtube.com\tTRUE\t/\tTRUE\t1900000000\t__Secure-1PSID\tpsid-value',
  '#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1900000000\tLOGIN_INFO\tlogin-value',
  '.google.com\tTRUE\t/\tTRUE\t1900000000\tNID\tnid-value',
  '.example.com\tTRUE\t/\tTRUE\t1900000000\tOTHER\tnope',
].join('\n');

test('reads a cookies.txt file, keeping only YouTube and Google cookies', () => {
  const r = parseCookieInput(NETSCAPE);
  assert.equal(r.header, 'SAPISID=sap-value; __Secure-1PSID=psid-value; LOGIN_INFO=login-value');
  assert.match(r.netscape, /^# Netscape HTTP Cookie File/);
  assert.match(r.netscape, /\.google\.com\tTRUE\t\/\tTRUE\t1900000000\tNID\tnid-value/);
  assert.doesNotMatch(r.netscape, /example\.com/);
  assert.equal(r.count, 3);
});

test('reads a pasted Cookie header', () => {
  const r = parseCookieInput('Cookie: SID=abc; SAPISID=def; PREF=f6=40000000&tz=UTC');
  assert.equal(r.header, 'SID=abc; SAPISID=def; PREF=f6=40000000&tz=UTC');
  assert.match(r.netscape, /\.youtube\.com\tTRUE\t\/\tTRUE\t\d+\tPREF\tf6=40000000&tz=UTC/);
});

test('reads a JSON export', () => {
  const r = parseCookieInput(JSON.stringify([
    { domain: '.youtube.com', name: 'SID', value: 'a', path: '/', secure: true, expirationDate: 1900000000.5 },
    { domain: '.youtube.com', name: 'SAPISID', value: 'b' },
  ]));
  assert.equal(r.header, 'SID=a; SAPISID=b');
});

test('fills in SAPISID from its __Secure- twin', () => {
  const r = parseCookieInput('__Secure-3PAPISID=twin; __Secure-3PSID=x');
  assert.match(r.header, /SAPISID=twin/);
});

test('explains what is wrong with unusable input', () => {
  assert.throws(() => parseCookieInput(''), /Nothing was pasted/);
  assert.throws(() => parseCookieInput('foo=bar'), /not from a signed-in/);
  assert.throws(() => parseCookieInput('.example.com\tTRUE\t/\tTRUE\t0\tSID\tx'), /No youtube\.com cookies/);
});

test('drops values that could break out of the header or the file', () => {
  const r = parseCookieInput('.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tok\n.youtube.com\tTRUE\t/\tTRUE\t0\tSAPISID\tok2\n.youtube.com\tTRUE\t/\tTRUE\t0\tEVIL\ta;b');
  assert.equal(r.header, 'SID=ok; SAPISID=ok2');
});

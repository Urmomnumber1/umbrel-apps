// Reads YouTube cookies in any of the forms people can easily export from a browser:
//  - a cookies.txt file (Netscape format, what "Get cookies.txt LOCALLY" and yt-dlp use)
//  - a JSON export (Cookie-Editor, EditThisCookie)
//  - the raw text of a "Cookie:" request header copied from the browser's developer tools
// and returns both forms the app needs: a Cookie header (for browsing) and a cookies.txt (for yt-dlp).

const DOMAIN_OK = (d) => /(^|\.)youtube\.com$/i.test(d.replace(/^\./, '')) || /(^|\.)google\.com$/i.test(d.replace(/^\./, ''));
const IS_YT = (d) => /(^|\.)youtube\.com$/i.test(d.replace(/^\./, ''));

function fromNetscape(text) {
  const out = [];
  for (let line of text.split(/\r?\n/)) {
    if (line.startsWith('#HttpOnly_')) line = line.slice('#HttpOnly_'.length);
    else if (line.startsWith('#') || !line.trim()) continue;
    const f = line.split('\t');
    if (f.length < 7) continue;
    out.push({ domain: f[0], path: f[2] || '/', secure: /true/i.test(f[3]), expires: Number(f[4]) || 0, name: f[5], value: f.slice(6).join('\t') });
  }
  return out;
}

function fromJson(text) {
  let arr;
  try { arr = JSON.parse(text); } catch { return []; }
  if (arr && !Array.isArray(arr) && Array.isArray(arr.cookies)) arr = arr.cookies;
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((c) => c && typeof c.name === 'string' && typeof c.value === 'string')
    .map((c) => ({
      domain: c.domain || '.youtube.com',
      path: c.path || '/',
      secure: c.secure !== false,
      expires: Math.floor(Number(c.expirationDate || c.expires || 0)) || 0,
      name: c.name,
      value: c.value,
    }));
}

function fromHeader(text) {
  const s = text.replace(/^\s*cookie\s*:\s*/i, '').replace(/[\r\n]+/g, ' ').trim();
  const out = [];
  for (const part of s.split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const name = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (!/^[\w!#$%&'*+.^`|~-]+$/.test(name)) continue;
    out.push({ domain: '.youtube.com', path: '/', secure: true, expires: 0, name, value });
  }
  return out;
}

export function parseCookieInput(input) {
  const text = String(input || '').replace(/^﻿/, '').trim();
  if (!text) throw new Error('Nothing was pasted.');
  if (text.length > 200_000) throw new Error('That is too much text to be a cookie export.');

  let cookies;
  if (/^[\[{]/.test(text)) cookies = fromJson(text);
  else if (/\t/.test(text) || /^# (Netscape|HTTP Cookie)/i.test(text)) cookies = fromNetscape(text);
  else cookies = fromHeader(text);

  cookies = cookies.filter((c) => c.name && DOMAIN_OK(c.domain) && !/[\r\n\0;]/.test(c.value) && !/[\r\n\0\t]/.test(c.name));
  // Later entries win when a name repeats on the same domain.
  const byKey = new Map();
  for (const c of cookies) byKey.set(c.domain.replace(/^\./, '') + '|' + c.name, c);
  cookies = [...byKey.values()];

  const yt = cookies.filter((c) => IS_YT(c.domain));
  if (!yt.length) throw new Error('No youtube.com cookies were found in what you pasted.');
  const names = new Set(yt.map((c) => c.name));
  const get = (n) => yt.find((c) => c.name === n)?.value;
  // The browsing API signs requests with SAPISID. Newer browsers may only hold the "__Secure-" twins, which carry the same value.
  if (!names.has('SAPISID')) {
    const twin = get('__Secure-3PAPISID') || get('__Secure-1PAPISID');
    if (twin) {
      const c = { domain: '.youtube.com', path: '/', secure: true, expires: 0, name: 'SAPISID', value: twin };
      yt.push(c);
      cookies.push(c);
      names.add('SAPISID');
    }
  }
  if (!names.has('SAPISID') || !(names.has('SID') || names.has('__Secure-1PSID') || names.has('__Secure-3PSID'))) {
    throw new Error('These cookies are not from a signed-in YouTube session (SAPISID or SID is missing). Sign in on youtube.com first, then export again.');
  }

  const header = yt.map((c) => `${c.name}=${c.value}`).join('; ');
  const far = Math.floor(Date.now() / 1000) + 400 * 86400;
  const lines = ['# Netscape HTTP Cookie File', '# Written by Quiet Tube. Keep this file private.', ''];
  for (const c of cookies) {
    const domain = c.domain;
    lines.push([domain, domain.startsWith('.') ? 'TRUE' : 'FALSE', c.path || '/', c.secure ? 'TRUE' : 'FALSE', c.expires || far, c.name, c.value].join('\t'));
  }
  return { header, netscape: lines.join('\n') + '\n', count: yt.length };
}

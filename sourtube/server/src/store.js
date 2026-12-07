// Small JSON files in the data folder: settings, and the signed-in account's cookies.
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = path.resolve(process.env.ST_DATA || './data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const ACCOUNT_FILE = path.join(DATA_DIR, 'account.json');
export const COOKIES_TXT = path.join(DATA_DIR, 'cookies.txt');

export const DEFAULTS = {
  sponsorBlock: true, // skip sponsor reads inside videos (asks sponsor.ajay.app, see README)
  originalAudio: true, // play the voice a video was made with, never a machine-translated one
  history: true, // tell YouTube what was watched, so its history and recommendations keep working
  cookiesForStreams: 'auto', // 'auto': only when a video needs sign-in · 'always' · 'never'
  region: '', // two-letter country for signed-out results, e.g. "US"
};

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writePrivate(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

let settings = { ...DEFAULTS, ...readJson(SETTINGS_FILE, {}) };
let account = readJson(ACCOUNT_FILE, null);

export const getSettings = () => settings;

export function setSettings(patch) {
  const next = { ...settings };
  for (const k of ['sponsorBlock', 'history', 'originalAudio']) if (typeof patch[k] === 'boolean') next[k] = patch[k];
  if (['auto', 'always', 'never'].includes(patch.cookiesForStreams)) next.cookiesForStreams = patch.cookiesForStreams;
  if (typeof patch.region === 'string' && /^([A-Za-z]{2})?$/.test(patch.region.trim())) next.region = patch.region.trim().toUpperCase();
  settings = next;
  writePrivate(SETTINGS_FILE, JSON.stringify(settings, null, 2));
  return settings;
}

export const getAccount = () => account;

export function saveAccount({ header, netscape, name, avatar }) {
  account = { header, name: name || '', avatar: avatar || '', savedAt: Date.now() };
  writePrivate(ACCOUNT_FILE, JSON.stringify(account));
  writePrivate(COOKIES_TXT, netscape);
}

export function clearAccount() {
  account = null;
  for (const f of [ACCOUNT_FILE, COOKIES_TXT]) fs.rmSync(f, { force: true });
}

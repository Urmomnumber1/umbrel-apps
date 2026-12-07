// Runs the freshly packed app in its self-test mode (see main.js) and fails the build when the server
// inside it does not start. Run after electron-builder: node scripts/selftest.js
'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dist = path.join(__dirname, '..', 'dist');
function findApp() {
  const dirs = fs.readdirSync(dist).filter((d) => fs.statSync(path.join(dist, d)).isDirectory());
  // The build for this machine's own processor, when there is one (the others cannot run here).
  const mine = (d) => (process.arch === 'arm64' ? /arm64/.test(d) : !/arm64/.test(d));
  const pick = (re) => dirs.filter((d) => re.test(d)).sort((a, b) => mine(b) - mine(a))[0];
  if (process.platform === 'win32') {
    const dir = pick(/^win.*unpacked$/);
    const exe = dir && fs.readdirSync(path.join(dist, dir)).find((f) => /^sourtube\.exe$/i.test(f));
    return exe && path.join(dist, dir, exe);
  }
  if (process.platform === 'darwin') {
    const dir = pick(/^mac/);
    const bundle = dir && fs.readdirSync(path.join(dist, dir)).find((f) => f.endsWith('.app'));
    const macos = bundle && path.join(dist, dir, bundle, 'Contents', 'MacOS');
    return macos && path.join(macos, fs.readdirSync(macos)[0]);
  }
  const dir = pick(/^linux.*unpacked$/);
  return dir && path.join(dist, dir, 'sourtube');
}

const exe = findApp();
if (!exe || !fs.existsSync(exe)) {
  console.error('No packed app found in', dist);
  process.exit(1);
}
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sourtube-selftest-out-')), 'report.json');
console.log('Self-testing', exe);
const run = spawnSync(exe, process.platform === 'linux' ? ['--no-sandbox'] : [], {
  env: { ...process.env, SOURTUBE_SELFTEST: '1', SOURTUBE_SELFTEST_OUT: out },
  stdio: 'inherit',
  timeout: 8 * 60_000,
});
console.log(fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : 'The app wrote no report.');
if (run.error) console.error(run.error.message);
process.exit(run.status === 0 ? 0 : 1);

const test = require('node:test');
const assert = require('node:assert/strict');
const { readConfig, lanAddresses } = require('../lib/config');

test('what the app remembers is read carefully', () => {
  assert.deepEqual(readConfig(null), { mode: '', server: '', share: false });
  assert.deepEqual(readConfig({ server: 'umbrel.local:3418' }), { mode: 'server', server: 'http://umbrel.local:3418', share: false }, 'a file from before "this computer" existed');
  assert.deepEqual(readConfig({ mode: 'builtin', share: true }), { mode: 'builtin', server: '', share: true });
  assert.deepEqual(readConfig({ mode: 'builtin', server: 'http://umbrel.local:3418', share: 'yes' }), { mode: 'builtin', server: 'http://umbrel.local:3418', share: false });
  assert.deepEqual(readConfig({ mode: 'server', server: 'file:///etc/passwd' }), { mode: '', server: '', share: false });
  assert.deepEqual(readConfig('nonsense'), { mode: '', server: '', share: false });
});

test('the addresses other devices can use', () => {
  const interfaces = {
    lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    tailscale0: [{ address: '100.80.1.2', family: 'IPv4', internal: false }],
    eth0: [{ address: 'fe80::1', family: 'IPv6', internal: false }, { address: '192.168.1.20', family: 'IPv4', internal: false }],
    wlan0: [{ address: '192.168.1.20', family: 'IPv4', internal: false }, { address: '169.254.3.4', family: 'IPv4', internal: false }],
  };
  assert.deepEqual(lanAddresses(interfaces, 3418), ['192.168.1.20:3418', '100.80.1.2:3418']);
  assert.deepEqual(lanAddresses({}, 3418), []);
  assert.deepEqual(lanAddresses(undefined, 3418), []);
});

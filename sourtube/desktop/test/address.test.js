const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeServer, sameMachine, isWeb } = require('../lib/address');

test('what people type becomes the address the app opens', () => {
  assert.equal(normalizeServer('umbrel.local:3418'), 'http://umbrel.local:3418');
  assert.equal(normalizeServer('  192.168.1.20:3418/ '), 'http://192.168.1.20:3418');
  assert.equal(normalizeServer('http://umbrel.local:3418/#/shorts'), 'http://umbrel.local:3418');
  assert.equal(normalizeServer('https://tube.example.com'), 'https://tube.example.com');
  assert.equal(normalizeServer('UMBREL.local:3418'), 'http://umbrel.local:3418');
});

test('unusable addresses are explained', () => {
  assert.throws(() => normalizeServer(''), /Type the address/);
  assert.throws(() => normalizeServer('file:///etc/passwd'), /http/);
  assert.throws(() => normalizeServer('javascript://alert(1)'), /http/);
  assert.throws(() => normalizeServer('http://'), /does not look like an address/);
  assert.throws(() => normalizeServer('not an address'), /does not look like an address/);
});

test('the window only stays on the server\'s own machine', () => {
  const server = 'http://umbrel.local:3418';
  assert.equal(sameMachine('http://umbrel.local:3418/#/watch/abc', server), true);
  assert.equal(sameMachine('http://umbrel.local/login?redirect=x', server), true, 'Umbrel\'s login page is on another port');
  assert.equal(sameMachine('https://umbrel.local.evil.example/', server), false);
  assert.equal(sameMachine('https://studio.blender.org/', server), false);
  assert.equal(sameMachine('not a url', server), false);
  assert.equal(isWeb('https://example.com'), true);
  assert.equal(isWeb('file:///etc/passwd'), false);
  assert.equal(isWeb('javascript:alert(1)'), false);
});

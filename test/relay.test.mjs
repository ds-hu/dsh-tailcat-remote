import assert from 'node:assert/strict';
import test from 'node:test';
import { RemoteAccessError } from '../src/errors.js';
import { normalizeDerpMapUrl, relayView } from '../src/relay.js';

/** @param {unknown} value - candidate URL. @returns {RemoteAccessError} the thrown error. */
function rejection(value) {
  try {
    normalizeDerpMapUrl(value);
  } catch (error) {
    assert.ok(error instanceof RemoteAccessError, 'the panel needs a stable error type');
    return error;
  }
  assert.fail(`expected ${JSON.stringify(value)} to be rejected`);
}

test('empty and absent values mean no panel override', () => {
  assert.equal(normalizeDerpMapUrl(''), '');
  assert.equal(normalizeDerpMapUrl('   '), '');
  assert.equal(normalizeDerpMapUrl(null), '');
  assert.equal(normalizeDerpMapUrl(undefined), '');
});

test('absolute HTTP(S) URLs are trimmed and kept for tailcat', () => {
  assert.equal(normalizeDerpMapUrl(' https://relay.example/derpmap.json '), 'https://relay.example/derpmap.json');
  assert.equal(normalizeDerpMapUrl('http://192.0.2.10/derpmap.json'), 'http://192.0.2.10/derpmap.json');
  assert.equal(normalizeDerpMapUrl('https://relay.example:8443/map.json?v=2'), 'https://relay.example:8443/map.json?v=2');
});

test('non-string, relative and non-HTTP URLs are rejected', () => {
  assert.equal(rejection(42).code, 'invalid-derp-map-url');
  assert.equal(rejection('/derpmap.json').status, 400);
  assert.match(rejection('ftp://relay.example/map.json').message, /http:\/\/ or https:\/\//);
  assert.match(rejection('file:///tmp/derpmap.json').message, /http:\/\/ or https:\/\//);
});

test('credentials, fragments and oversized URLs are rejected', () => {
  assert.match(rejection('https://user:pass@relay.example/map.json').message, /credentials/);
  assert.match(rejection('https://relay.example/map.json#fragment').message, /fragment/);
  assert.match(rejection(`https://relay.example/${'a'.repeat(2_100)}`).message, /at most/);
});

test('the relay view names the source and the client environment variable', () => {
  assert.deepEqual(relayView('', 'default'), {
    mapUrl: '',
    custom: false,
    source: 'default',
    insecure: false,
    fullAddress: false,
    needsClientMap: false,
    clientEnv: '',
  });

  const custom = relayView('https://relay.example/derpmap.json', 'panel');
  assert.equal(custom.custom, true);
  assert.equal(custom.source, 'panel');
  assert.equal(custom.insecure, false);
  assert.equal(custom.clientEnv, 'TAILCAT_DERPMAP_URL=https://relay.example/derpmap.json');

  const insecure = relayView('http://relay.example/derpmap.json', 'config');
  assert.equal(insecure.source, 'config');
  assert.equal(insecure.insecure, true);
});

test('a full address does not ask clients for a map', () => {
  const view = relayView('https://relay.example/derpmap.json', 'panel', { fullAddress: true });
  assert.equal(view.fullAddress, true);
  assert.equal(view.needsClientMap, false);
  assert.equal(view.clientEnv, '');
  assert.equal(view.custom, true);
});

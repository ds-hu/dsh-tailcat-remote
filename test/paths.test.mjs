import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { dataDir, dshHome, doorEndpoint, doorTarget, defaultSocketPath } from '../src/paths.js';

const previousHome = process.env.DSH_HOME;

/**
 * @param {string | undefined} value - DSH_HOME to install for the callback.
 * @param {() => void} run - body.
 */
function withHome(value, run) {
  if (value === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = value;
  try {
    run();
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
  }
}

test('the plugin data lives under the Host DSH_HOME, not the user config root', () => {
  withHome(path.resolve('/srv/dsh'), () => {
    assert.equal(dshHome(), path.resolve('/srv/dsh'));
    assert.equal(dataDir(), path.resolve('/srv/dsh/tailcat-remote'));
    assert.equal(defaultSocketPath(), path.resolve('/srv/dsh/tailcat-remote.sock'));
  });
});

test('an unset or blank DSH_HOME falls back to ~/.dsh', () => {
  withHome(undefined, () => {
    assert.equal(path.basename(dshHome()), '.dsh');
  });
  withHome('   ', () => {
    assert.equal(path.basename(dshHome()), '.dsh');
  });
});

test('the door defaults to a Unix socket and places its own default path', () => {
  withHome(path.resolve('/srv/dsh'), () => {
    assert.deepEqual(doorEndpoint({ listen: 'socket', port: 13080, socketPath: '' }), {
      mode: 'socket',
      socketPath: path.resolve('/srv/dsh/tailcat-remote.sock'),
    });
    assert.deepEqual(doorEndpoint({ listen: 'socket', port: 13080, socketPath: '/tmp/custom.sock' }), {
      mode: 'socket',
      socketPath: '/tmp/custom.sock',
    });
  });
});

test('tcp mode maps the virtual port to the same loopback port', () => {
  const endpoint = doorEndpoint({ listen: 'tcp', port: 13080, socketPath: '' });
  assert.deepEqual(endpoint, { mode: 'tcp', port: 13080 });
  assert.equal(doorTarget(endpoint, 13080), '13080:127.0.0.1:13080');
});

test('socket mode maps the virtual port to the socket path', () => {
  const endpoint = { mode: 'socket', socketPath: '/tmp/door.sock' };
  assert.equal(doorTarget(endpoint, 13080), '13080:/tmp/door.sock');
});

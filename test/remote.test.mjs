import assert from 'node:assert/strict';
import test from 'node:test';
import { RemoteAccess } from '../src/remote.js';

/**
 * Builds just enough of a RemoteAccess instance to exercise the map plumbing
 * without a Host, a door, or a tailcat process. The methods under test read
 * `preferences`, `config`, and `tailcat`, so those are the only collaborators
 * the fake owns.
 * @param {{ configUrl?: string, preference?: string, running?: boolean, online?: boolean[] }} [options] - starting facts.
 */
function fakeRemote({ configUrl = '', preference = '', running = true, online = [] } = {}) {
  const calls = { restarts: 0, waits: [], warnings: [] };
  const answers = [...online];
  const remote = Object.assign(Object.create(RemoteAccess.prototype), {
    config: { derpMapUrl: configUrl },
    preferences: {
      snapshot: () => ({ derpMapUrl: preference }),
      setDerpMapUrl: (next) => {
        preference = next;
      },
    },
    logger: { warn: (line) => calls.warnings.push(line) },
    tailcat: {
      get desired() {
        return running;
      },
      get handle() {
        return null;
      },
      restart: async () => {
        calls.restarts += 1;
      },
      waitForOnline: async (timeout) => {
        calls.waits.push(timeout);
        return answers.length > 0 ? answers.shift() : true;
      },
    },
    installer: { detectSystem: async () => {} },
    ensureDoor: async () => {},
    disposed: false,
    enqueue: (operation) => operation(),
    snapshot: () => ({ ok: true }),
  });
  return { remote, calls, getPreference: () => preference };
}

test('the effective map prefers the panel override and falls back to the config', () => {
  const { remote } = fakeRemote({ configUrl: 'https://config.example/derpmap.json' });
  assert.equal(remote.effectiveDerpMapUrl(), 'https://config.example/derpmap.json');
  assert.equal(remote.relaySnapshot().source, 'config');

  remote.preferences.setDerpMapUrl('https://panel.example/derpmap.json');
  assert.equal(remote.effectiveDerpMapUrl(), 'https://panel.example/derpmap.json');
  assert.equal(remote.relaySnapshot().source, 'panel');
});

test('saving a map while the tunnel is stopped persists it without a restart', async () => {
  const { remote, calls, getPreference } = fakeRemote({ running: false });

  await remote.saveDerpMapUrl('https://panel.example/derpmap.json');

  assert.equal(getPreference(), 'https://panel.example/derpmap.json');
  assert.equal(calls.restarts, 0, 'a stopped tunnel reads the new map on its next start');
});

test('saving a map on a running tunnel restarts and waits for the same short address', async () => {
  const { remote, calls, getPreference } = fakeRemote({ running: true });

  await remote.saveDerpMapUrl('https://panel.example/derpmap.json');

  assert.equal(getPreference(), 'https://panel.example/derpmap.json');
  assert.equal(calls.restarts, 1);
  assert.deepEqual(calls.waits, [30_000]);
});

test('a map that never comes online is rolled back and the old map restarts', async () => {
  const { remote, calls, getPreference } = fakeRemote({
    preference: 'https://old.example/derpmap.json',
    running: true,
    online: [false, true],
  });

  await assert.rejects(remote.saveDerpMapUrl('https://new.example/derpmap.json'), (error) => {
    assert.equal(error.code, 'derp-map-start-failed');
    assert.equal(error.status, 502);
    return true;
  });

  assert.equal(getPreference(), 'https://old.example/derpmap.json', 'the preference rolls back');
  assert.equal(calls.restarts, 2, 'the old map is restarted');
  assert.deepEqual(calls.waits, [30_000, 15_000]);
  assert.equal(calls.warnings.length, 1);
});

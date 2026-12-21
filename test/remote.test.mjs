import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { RemoteAccess } from '../src/remote.js';
import { resolveConfig } from '../src/config.js';

const previousHome = process.env.DSH_HOME;

/**
 * Run a test with an isolated DSH_HOME so the sidebar file and any manager
 * state never touch the real home directory.
 * @param {(dir: string) => Promise<void>} run - body.
 * @returns {Promise<void>} resolved after cleanup.
 */
async function withTempHome(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tailcat-remote-test-'));
  process.env.DSH_HOME = dir;
  try {
    await run(dir);
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * @param {object} [overrides] - snapshot fields to override.
 * @returns {object} a manager read model shaped like the shared core's.
 */
function managerSnapshot(overrides = {}) {
  return {
    now: '2026-12-05T00:00:00.000Z',
    config: { binaryPath: 'tailcat', keyName: 'dsh-tailcat', addressMode: 'stable', autoStart: true, logAccess: true, restartEnabled: true, customDerpMap: false },
    settings: { extraTargets: ['8080:localhost:8080'], addressMode: 'stable', sources: {} },
    relay: { mapUrl: '', source: 'default' },
    tailcat: { phase: 'online', address: 'tcExample', region: { id: 1, name: 'Test' } },
    installer: { installed: false, system: { status: 'found', path: '/usr/bin/tailcat' } },
    devices: { allow: [], count: 0, enforced: false, warnings: [] },
    preferences: { derpMapUrl: '', settings: {}, file: '/tmp/preferences.json', warnings: [] },
    pairing: { address: 'tcExample', port: 13080, localPort: 18080, command: 'tailcat forward tcExample 18080:13080', qr: { size: 1, rows: ['1'] }, targets: [] },
    warnings: [],
    ...overrides,
  };
}

/**
 * @param {{ snapshot?: object, gate?: Promise<void> }} [options] - fake behavior.
 * @returns {object} fake manager.
 */
function fakeManager(options = {}) {
  const calls = { activate: 0, start: 0, stop: 0, restart: 0, rotate: [], settings: [], devices: [], derpMap: [], install: [], disposed: 0 };
  const state = options.snapshot ?? managerSnapshot();
  return {
    calls,
    effectiveSettings: () => state.settings,
    activate: async () => {
      calls.activate += 1;
      if (options.gate) await options.gate;
      return state;
    },
    startTunnel: async () => {
      calls.start += 1;
      return state;
    },
    stopTunnel: async () => {
      calls.stop += 1;
      return state;
    },
    restartTunnel: async () => {
      calls.restart += 1;
      return state;
    },
    rotateAddress: async (region) => {
      calls.rotate.push(region);
      return state;
    },
    saveSettings: async (patch) => {
      calls.settings.push(patch);
      return state;
    },
    saveDevices: async (allow) => {
      calls.devices.push(allow);
      return state;
    },
    saveDerpMapUrl: async (url) => {
      calls.derpMap.push(url);
      return state;
    },
    installTailcat: async (installOptions) => {
      calls.install.push(installOptions);
      return state;
    },
    dispose: async () => {
      calls.disposed += 1;
    },
    snapshot: () => state,
  };
}

/**
 * @returns {object} fake door.
 */
function fakeDoor() {
  const calls = { start: 0, stop: 0 };
  const door = {
    calls,
    start: async () => {
      calls.start += 1;
    },
    stop: async () => {
      calls.stop += 1;
    },
    snapshot: () => ({
      phase: door.phase ?? 'stopped',
      listening: false,
      mode: 'socket',
      socketPath: '/tmp/door.sock',
      port: null,
      target: null,
      lastError: door.lastError ?? null,
    }),
  };
  return door;
}

/**
 * @param {object} [options] - test seams.
 * @param {object} [options.manager] - fake manager.
 * @param {object} [options.door] - fake door.
 * @param {number} [options.webPort] - Host Web port.
 * @param {object} [options.config] - raw config patch.
 * @param {object} [options.session] - capability session handed to the door.
 * @param {Function} [options.createDoor] - door factory override.
 * @returns {RemoteAccess} runtime under test.
 */
function makeRemote(options = {}) {
  const manager = options.manager ?? fakeManager();
  const door = options.door ?? fakeDoor();
  const ctx = {
    logger: { info() {}, warn() {} },
    webServer: { protocol: 'http:', port: options.webPort ?? 3080 },
    subprocess: {
      resolveExecutable: async (command) => `/resolved/${command}`,
      spawn: () => ({ done: Promise.resolve({ exitCode: 0 }) }),
    },
  };
  const config = resolveConfig({
    ...options.config,
    listen: 'socket',
    socketPath: '/tmp/door.sock',
  });
  const remote = new RemoteAccess(ctx, config, {
    session: options.session,
    createManager: () => manager,
    createDoor: options.createDoor ?? (() => door),
  });
  return Object.assign(remote, { manager, door });
}

test('the snapshot keeps the panel contract while the core owns the data', () =>
  withTempHome(async () => {
    const remote = makeRemote({ webPort: 3080 });
    const snapshot = remote.snapshot();
    assert.equal(snapshot.plugin.name, '@ds-hu/dsh-tailcat-remote');
    assert.match(snapshot.plugin.version, /^0\.7\.0$/);
    assert.deepEqual(snapshot.web, { protocol: 'http:', port: 3080 });
    assert.equal(snapshot.config.port, 13080);
    assert.equal(snapshot.door.phase, 'stopped');
    assert.equal(snapshot.tailcat.phase, 'online');
    assert.equal(snapshot.tailcat.port, 13080);
    assert.deepEqual(snapshot.tailcat.endpoint, { mode: 'socket', socketPath: '/tmp/door.sock' });
    assert.equal(snapshot.settings.extraTargets[0], '8080:localhost:8080');
    assert.equal(snapshot.preferences.sidebarEntry, true, 'the Host-only preference is merged into the shared preferences view');
    assert.deepEqual(snapshot.safety, { allowListEnforced: false, rotateRevokesBrowserSessions: false });
    assert.equal(snapshot.pairing.command, 'tailcat forward tcExample 18080:13080');
  }));

test('the manager options wire the door into the shared core', () =>
  withTempHome(async () => {
    const remote = makeRemote();
    const options = remote.managerOptions();
    assert.equal(options.stateDir, path.join(process.env.DSH_HOME, 'tailcat-remote'));
    assert.equal(options.serve.label, 'door');
    assert.deepEqual(options.serve.reservedPorts(), [13080]);
    assert.deepEqual(options.serve.targets(), ['13080:/tmp/door.sock', '8080:localhost:8080']);
    assert.deepEqual(options.pairing.virtualPort(), 13080);
    assert.equal(options.pairing.localPort, 18080);
    assert.equal(options.installer.releaseTag, 'v0.7.0');
    await options.serve.ready();
    assert.equal(remote.door.calls.start, 1);
  }));

test('the capability session is handed to the door factory', () =>
  withTempHome(async () => {
    const door = fakeDoor();
    const session = { cookiePairFor: () => undefined };
    let received;
    const remote = makeRemote({
      door,
      session,
      createDoor: (...args) => {
        received = args;
        return door;
      },
    });

    assert.equal(received[1].port, 13080);
    assert.equal(received[3], session, 'the door factory receives the session as its fourth argument');
    await remote.dispose();
  }));

test('a runtime adapter forwards resolution and spawn to the Host subprocess service', () =>
  withTempHome(async () => {
    const remote = makeRemote();
    const runtime = remote.managerOptions().runtime;
    assert.equal(await runtime.resolveExecutable('tailcat'), '/resolved/tailcat');
    const handle = runtime.spawn({ argv: ['tailcat', 'version'] });
    assert.equal(await handle.done.then((outcome) => outcome.exitCode), 0);
  }));

test('activation binds the door even when the tunnel does not auto-start', () =>
  withTempHome(async () => {
    const remote = makeRemote({ config: { autoStart: false } });
    await remote.start();
    assert.equal(remote.door.calls.start, 1, 'the Host door is always available to the panel');
    assert.equal(remote.manager.calls.activate, 1);
    assert.equal(remote.manager.calls.start, 0, 'the tunnel still waits for an explicit start');
  }));

test('a door that cannot bind is reported without stopping activation', () =>
  withTempHome(async () => {
    const door = fakeDoor();
    door.start = async () => {
      throw Object.assign(new Error('socket busy'), { code: 'EADDRINUSE' });
    };
    const remote = makeRemote({ door });
    await remote.start();
    assert.equal(remote.manager.calls.activate, 1, 'the manager still gets a chance to report the installer');
    assert.equal(remote.snapshot().door.phase, 'error');
    assert.match(remote.snapshot().door.lastError, /socket busy/);
  }));

test('actions wait for activation, so a click cannot race the auto-start pass', () =>
  withTempHome(async () => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const manager = fakeManager({ gate });
    const remote = makeRemote({ manager });
    const started = remote.start();
    const startTunnel = remote.startTunnel();
    assert.equal(manager.calls.start, 0, 'the tunnel is not started before activation finishes');
    release();
    await started;
    await startTunnel;
    assert.equal(manager.calls.activate, 1);
    assert.equal(manager.calls.start, 1);
  }));

test('the sidebar preference is Host state in its own file', () =>
  withTempHome(async (dir) => {
    const remote = makeRemote();
    assert.equal(remote.snapshot().preferences.sidebarEntry, true);
    const after = await remote.saveSidebarEntry(false);
    assert.equal(after.preferences.sidebarEntry, false);
    const file = path.join(dir, 'tailcat-remote', 'sidebar.json');
    const document = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(document, { sidebarEntry: false });
    await assert.rejects(
      () => remote.saveSidebarEntry('yes'),
      (error) => error.code === 'invalid-preference' && error.status === 400,
    );
  }));

test('an extra mapping may not point at the Host Web listener', () =>
  withTempHome(async () => {
    const remote = makeRemote({ webPort: 3080 });
    const validate = remote.managerOptions().serve.validate;
    validate({ extraTargets: ['8080:localhost:8080'] });
    for (const mapping of ['9:127.0.0.1:3080', '9:localhost:3080', '9:[::1]:3080']) {
      assert.throws(
        () => validate({ extraTargets: [mapping] }),
        (error) => error.code === 'invalid-settings' && error.status === 400,
        `${mapping} must be rejected`,
      );
    }
    validate({ extraTargets: ['9:localhost:8081', '10:unix:/tmp/app.sock'] });
  }));

test('the Host-only actions delegate to the shared manager and return the full snapshot', () =>
  withTempHome(async () => {
    const remote = makeRemote();
    await remote.start();
    const result = await remote.saveSettings({ hybrid: true });
    assert.equal(result.plugin.name, '@ds-hu/dsh-tailcat-remote');
    assert.deepEqual(remote.manager.calls.settings, [{ hybrid: true }]);
    await remote.saveDevices([]);
    await remote.saveDerpMapUrl('');
    await remote.installTailcat({ force: true });
    assert.deepEqual(remote.manager.calls.devices, [[]]);
    assert.deepEqual(remote.manager.calls.derpMap, ['']);
    assert.deepEqual(remote.manager.calls.install, [{ force: true }]);
    await remote.rotateAddress({ regionMode: 'auto' });
    assert.deepEqual(remote.manager.calls.rotate, [{ regionMode: 'auto' }]);
  }));

test('dispose releases the manager before the door and is idempotent', () =>
  withTempHome(async () => {
    const remote = makeRemote();
    await remote.dispose();
    await remote.dispose();
    assert.equal(remote.manager.calls.disposed, 1);
    assert.equal(remote.door.calls.stop, 1);
  }));

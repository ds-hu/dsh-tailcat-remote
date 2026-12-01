// The panel preference document is small enough to read as documentation, and
// that is the point: the sidebar shortcut is a choice the page owns, not
// deployment config, so it has one durable home and one on-by-default fallback.
// These tests pin the fallbacks: an absent, malformed, or half-valid document
// must never remove a feature the user did not switch off.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createPreferenceStore } from '../src/preferences.js';

/**
 * Runs one case in a throwaway data directory and removes it afterwards.
 * @param {(dir: string) => void} body - the test body.
 */
function withTempDir(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tcr-preferences-'));
  try {
    body(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Writes a preferences document, creating the directory on the way. */
function writeDocument(dir, document) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'preferences.json'), typeof document === 'string' ? document : JSON.stringify(document));
}

test('the defaults keep the sidebar shortcut on and the DERP map unset', () => {
  withTempDir((dir) => {
    const store = createPreferenceStore({ dir });

    assert.equal(store.snapshot().sidebarEntry, true, 'a profile with no preferences file still gets the fast path');
    assert.equal(store.snapshot().derpMapUrl, '', 'no panel override means the config or tailcat default applies');
    assert.deepEqual(store.snapshot().settings, {}, 'untouched tailcat settings keep following the profile config');
    assert.equal(store.snapshot().file, path.join(dir, 'preferences.json'));
    assert.deepEqual(store.snapshot().warnings, []);
  });
});

test('turning the switch off survives a reload', () => {
  withTempDir((dir) => {
    createPreferenceStore({ dir }).setSidebarEntry(false);

    const reopened = createPreferenceStore({ dir });
    assert.equal(reopened.snapshot().sidebarEntry, false);

    const document = JSON.parse(fs.readFileSync(reopened.file, 'utf8'));
    assert.equal(document.version, 2);
    assert.equal(document.sidebarEntry, false);
    assert.equal(typeof document.updatedAt, 'string');
  });
});

test('a custom DERP map URL survives a reload and is trimmed', () => {
  withTempDir((dir) => {
    const store = createPreferenceStore({ dir });
    store.setDerpMapUrl('  https://relay.example/derpmap.json  ');

    const reopened = createPreferenceStore({ dir });
    assert.equal(reopened.snapshot().derpMapUrl, 'https://relay.example/derpmap.json');

    const document = JSON.parse(fs.readFileSync(reopened.file, 'utf8'));
    assert.equal(document.derpMapUrl, 'https://relay.example/derpmap.json');
    assert.equal(document.sidebarEntry, true, 'saving one preference keeps the other');
  });
});

test('an empty DERP map URL clears the panel override', () => {
  withTempDir((dir) => {
    const store = createPreferenceStore({ dir });
    store.setDerpMapUrl('https://relay.example/derpmap.json');
    store.setDerpMapUrl('   ');

    assert.equal(store.snapshot().derpMapUrl, '');
  });
});

test('the writer rejects a malformed DERP map URL without changing the stored value', () => {
  withTempDir((dir) => {
    const store = createPreferenceStore({ dir });
    store.setDerpMapUrl('https://relay.example/derpmap.json');

    assert.throws(() => store.setDerpMapUrl('file:///tmp/derpmap.json'), /http:\/\/ or https:\/\//);
    assert.throws(() => store.setDerpMapUrl(undefined), /must be a string/);
    assert.equal(store.snapshot().derpMapUrl, 'https://relay.example/derpmap.json');
  });
});

test('a malformed persisted DERP map URL is ignored with a warning', () => {
  withTempDir((dir) => {
    writeDocument(dir, { sidebarEntry: true, derpMapUrl: 'file:///tmp/derpmap.json' });

    const warnings = [];
    const store = createPreferenceStore({ dir, logger: { warn: (...args) => warnings.push(args.join(' ')) } });

    assert.equal(store.snapshot().derpMapUrl, '', 'the fallback is the profile config or tailcat default');
    assert.match(store.snapshot().warnings.join(' '), /invalid derpMapUrl/);
    assert.equal(warnings.length, 1);
  });
});

test('the store keeps unknown keys instead of dropping another version of them', () => {
  withTempDir((dir) => {
    writeDocument(dir, { sidebarEntry: true, future: { density: 'compact' } });

    const store = createPreferenceStore({ dir });
    store.setSidebarEntry(false);

    const document = JSON.parse(fs.readFileSync(store.file, 'utf8'));
    assert.deepEqual(document.future, { density: 'compact' });
    assert.equal(document.sidebarEntry, false);
  });
});

test('a malformed document falls back to the defaults and warns', () => {
  withTempDir((dir) => {
    writeDocument(dir, '{not json');

    const warnings = [];
    const store = createPreferenceStore({ dir, logger: { warn: (...args) => warnings.push(args.join(' ')) } });

    assert.equal(store.snapshot().sidebarEntry, true);
    assert.equal(store.snapshot().warnings.length, 1);
    assert.match(store.snapshot().warnings[0], /not valid JSON/);
    assert.equal(warnings.length, 1, 'the warning reaches the Host log');
  });
});

test('a non-boolean switch value is ignored, not treated as off', () => {
  withTempDir((dir) => {
    writeDocument(dir, { sidebarEntry: 'off' });

    const store = createPreferenceStore({ dir });
    assert.equal(store.snapshot().sidebarEntry, true);
    assert.match(store.snapshot().warnings.join(' '), /non-boolean/);
  });
});

test('the writer rejects anything that is not a boolean', () => {
  withTempDir((dir) => {
    const store = createPreferenceStore({ dir });

    assert.throws(() => store.setSidebarEntry('yes'), /sidebarEntry must be a boolean/);
    assert.throws(() => store.setSidebarEntry(0), /sidebarEntry must be a boolean/);
    assert.equal(store.snapshot().sidebarEntry, true);
  });
});

test('the file lands private instead of world readable', () => {
  withTempDir((dir) => {
    const store = createPreferenceStore({ dir });
    store.setSidebarEntry(false);

    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(store.file).mode & 0o777, 0o600);
    }
  });
});

test('tailcat settings persist as overrides and can be reset to the config', () => {
  withTempDir((dir) => {
    const store = createPreferenceStore({ dir });
    store.setSettings({ addressMode: 'ephemeral', fullAddress: true, extraTargets: ['8080:localhost:8080'] });

    const reopened = createPreferenceStore({ dir });
    assert.equal(reopened.snapshot().settings.addressMode, 'ephemeral');
    assert.equal(reopened.snapshot().settings.fullAddress, true);
    assert.deepEqual(reopened.snapshot().settings.extraTargets, ['8080:localhost:8080']);

    reopened.setSettings({ addressMode: null });
    assert.equal('addressMode' in reopened.snapshot().settings, false, 'null removes the override');
  });
});

test('an invalid persisted setting is dropped with a warning', () => {
  withTempDir((dir) => {
    writeDocument(dir, { sidebarEntry: true, settings: { addressMode: 'rotating', hybrid: 'yes' } });

    const warnings = [];
    const store = createPreferenceStore({ dir, logger: { warn: (...args) => warnings.push(args.join(' ')) } });

    assert.deepEqual(store.snapshot().settings, {});
    assert.match(store.snapshot().warnings.join(' '), /invalid addressMode/);
    assert.match(store.snapshot().warnings.join(' '), /invalid hybrid/);
    assert.equal(warnings.length, 1);
  });
});

test('the settings writer rejects an unknown key or an impossible allow-list', () => {
  withTempDir((dir) => {
    const store = createPreferenceStore({ dir });

    assert.throws(() => store.setSettings({ typo: true }), /Unknown setting/);
    assert.throws(() => store.setSettings({ extraTargets: [{ virtual: 0, target: 'x' }] }), /tunnel port/);
    assert.deepEqual(store.snapshot().settings, {});
  });
});

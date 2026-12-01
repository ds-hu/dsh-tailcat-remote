import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveConfig } from '../src/config.js';
import {
  effectiveSettings,
  mergeSettings,
  normalizeSettingsPatch,
  settingsChangeAddress,
  settingsNeedRestart,
  settingsSources,
  validateEffectiveSettings,
} from '../src/settings.js';

test('untouched settings follow the profile config', () => {
  const config = resolveConfig({ addressMode: 'ephemeral', psk: false, fullAddress: true, extraTargets: ['8080:localhost:8080'] });
  const value = effectiveSettings(config, {});
  assert.equal(value.addressMode, 'ephemeral');
  assert.equal(value.psk, false);
  assert.equal(value.fullAddress, true);
  assert.deepEqual(value.extraTargets, ['8080:localhost:8080']);
  assert.equal(settingsSources(config, {}).addressMode, 'config');
});

test('panel overrides win field by field', () => {
  const config = resolveConfig({});
  const value = effectiveSettings(config, { addressMode: 'ephemeral', autoStart: false });
  assert.equal(value.addressMode, 'ephemeral');
  assert.equal(value.autoStart, false);
  assert.equal(value.keyName, 'dsh-tailcat', 'unset fields still come from the config');
  assert.equal(settingsSources(config, { addressMode: 'ephemeral' }).addressMode, 'panel');
});

test('patches validate types and ranges', () => {
  assert.deepEqual(normalizeSettingsPatch({ maxRestartAttempts: 0, hybrid: true }), { maxRestartAttempts: 0, hybrid: true });
  assert.throws(() => normalizeSettingsPatch({ keyName: '   ' }), /cannot be empty/);
  assert.throws(() => normalizeSettingsPatch({ restartBaseDelayMs: 99 }), /100 to 60000/);
  assert.throws(() => normalizeSettingsPatch({ unknown: true }), /Unknown setting/);
  assert.throws(() => normalizeSettingsPatch(null), /must be an object/);
});

test('null removes an override when patches merge', () => {
  assert.deepEqual(mergeSettings({ addressMode: 'ephemeral', psk: false }, { addressMode: null }), { psk: false });
});

test('relationships that cannot be checked per field are rejected', () => {
  const config = resolveConfig({});
  assert.throws(() => validateEffectiveSettings(effectiveSettings(config, { hybrid: true, psk: false }), config.port), /hybrid/);
  assert.throws(
    () => validateEffectiveSettings(effectiveSettings(config, { regionMode: 'explicit', regionValue: '' }), config.port),
    /Choose a region/,
  );
  assert.throws(
    () => validateEffectiveSettings(effectiveSettings(config, { restartBaseDelayMs: 10_000, restartMaxDelayMs: 2_000 }), config.port),
    /cannot be larger/,
  );
  assert.throws(
    () => validateEffectiveSettings(effectiveSettings(config, { extraTargets: ['13080:localhost:8080'] }), config.port),
    /already used/,
  );
});

test('restart and address impact are explicit', () => {
  const before = effectiveSettings(resolveConfig({}), {});
  assert.equal(settingsNeedRestart(before, { ...before, fullAddress: true }), true);
  assert.equal(settingsChangeAddress(before, { ...before, fullAddress: true }), true);
  assert.equal(settingsNeedRestart(before, { ...before, regionMode: 'explicit', regionValue: '304' }), false);
  assert.equal(settingsChangeAddress(before, { ...before, autoStart: false }), false);
});

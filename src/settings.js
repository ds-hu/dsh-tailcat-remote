import { RemoteAccessError } from './errors.js';
import { normalizeServeTargets } from './serve.js';

/** Fields the panel may override. Everything else is deployment config. */
export const SETTING_KEYS = Object.freeze([
  'addressMode',
  'keyName',
  'regionMode',
  'regionValue',
  'psk',
  'hybrid',
  'fullAddress',
  'verbose',
  'logAccess',
  'autoStart',
  'restartEnabled',
  'maxRestartAttempts',
  'restartBaseDelayMs',
  'restartMaxDelayMs',
  'extraTargets',
]);

/** Fields whose change only takes effect on a running tunnel restart. */
const RESTART_FIELDS = Object.freeze([
  'addressMode',
  'keyName',
  'psk',
  'hybrid',
  'fullAddress',
  'verbose',
  'logAccess',
  'extraTargets',
]);

const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * The concrete settings the runtime uses, after panel overrides are folded
 * over the deployment config. `overrides` only carries keys the owner actually
 * saved; everything else keeps following the profile config.
 * @param {ReturnType<import('./config.js').resolveConfig>} config - resolved profile config.
 * @param {Record<string, unknown>} [overrides] - panel settings.
 * @returns {object} effective settings.
 */
export function effectiveSettings(config, overrides = {}) {
  const o = overrides && typeof overrides === 'object' && !Array.isArray(overrides) ? overrides : {};
  const pick = (key) => (o[key] !== undefined ? o[key] : config[key]);
  const maxRestartAttempts = integer(pick('maxRestartAttempts'), 0, 100, config.maxRestartAttempts);
  const restartBaseDelayMs = integer(pick('restartBaseDelayMs'), 100, 60_000, config.restartBaseDelayMs);
  const restartMaxDelayMs = integer(pick('restartMaxDelayMs'), 1_000, 600_000, config.restartMaxDelayMs);
  return {
    addressMode: pick('addressMode') === 'ephemeral' ? 'ephemeral' : 'stable',
    keyName: text(pick('keyName'), config.keyName, 256),
    regionMode: ['auto', 'explicit', 'hosts'].includes(pick('regionMode')) ? pick('regionMode') : 'auto',
    regionValue: text(pick('regionValue'), '', 512),
    psk: pick('psk') !== false,
    hybrid: pick('hybrid') === true,
    fullAddress: pick('fullAddress') === true,
    verbose: pick('verbose') === true,
    logAccess: pick('logAccess') !== false,
    autoStart: pick('autoStart') !== false,
    restartEnabled: pick('restartEnabled') !== false,
    maxRestartAttempts,
    restartBaseDelayMs,
    restartMaxDelayMs,
    extraTargets: normalizeServeTargets(pick('extraTargets') ?? []),
  };
}

/**
 * Which layer supplied each effective value. The panel marks only `panel`
 * fields, so an unmarked field keeps following the profile config.
 * @param {ReturnType<import('./config.js').resolveConfig>} config - resolved profile config.
 * @param {Record<string, unknown>} [overrides] - panel settings.
 * @returns {Record<string, 'panel' | 'config'>} origins.
 */
export function settingsSources(config, overrides = {}) {
  const o = overrides && typeof overrides === 'object' ? overrides : {};
  const sources = {};
  for (const key of SETTING_KEYS) sources[key] = o[key] !== undefined ? 'panel' : 'config';
  return sources;
}

/**
 * Validate one patch from the control API. `null` removes an override and
 * makes that field follow the profile config again. Unknown keys are rejected
 * so a typo cannot quietly do nothing.
 * @param {unknown} patch - candidate settings object.
 * @returns {Record<string, unknown>} normalized patch, with nulls for resets.
 * @throws {RemoteAccessError} on an invalid value.
 */
export function normalizeSettingsPatch(patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new RemoteAccessError('invalid-settings', 'settings must be an object.', 400);
  }
  const normalized = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!SETTING_KEYS.includes(key)) {
      throw new RemoteAccessError('invalid-settings', `Unknown setting ${JSON.stringify(key)}.`, 400);
    }
    if (value === null) {
      normalized[key] = null;
      continue;
    }
    normalized[key] = normalizeValue(key, value);
  }
  return normalized;
}

/**
 * Merge a patch into the stored override object.
 * @param {Record<string, unknown>} current - stored overrides.
 * @param {Record<string, unknown>} patch - normalized patch.
 * @returns {Record<string, unknown>} next overrides.
 */
export function mergeSettings(current, patch) {
  const next = { ...(current ?? {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next;
}

/**
 * Check the relationships that cannot be expressed per field.
 * @param {object} settings - effective settings.
 * @param {number} doorPort - reserved virtual Harness port.
 * @param {number} [webPort] - Host Web listener port; extra mappings may not point at it.
 * @throws {RemoteAccessError} when a combination is impossible.
 */
export function validateEffectiveSettings(settings, doorPort, webPort) {
  if (settings.hybrid && !settings.psk) {
    throw new RemoteAccessError('invalid-settings', 'The hybrid handshake requires the WireGuard pre-shared key.', 400);
  }
  if (settings.regionMode !== 'auto' && settings.regionValue.trim() === '') {
    throw new RemoteAccessError('invalid-settings', 'Choose a region or a DERP host for the selected region mode.', 400);
  }
  if (settings.restartBaseDelayMs > settings.restartMaxDelayMs) {
    throw new RemoteAccessError('invalid-settings', 'The restart base delay cannot be larger than the maximum delay.', 400);
  }
  normalizeServeTargets(settings.extraTargets, doorPort);
  if (Number.isInteger(webPort)) assertExtraTargetsDoNotBypassDoor(settings.extraTargets, webPort, doorPort);
}

/**
 * The extra mappings must not point straight at the DSH Web listener: doing so
 * would bypass the door's remote-authority and cookie handling. Loopback
 * aliases are rejected because all of them reach the same listener.
 * @param {string[]} targets - canonical mappings.
 * @param {number} webPort - the Host Web listener port.
 * @param {number} doorPort - the Harness virtual port.
 * @throws {RemoteAccessError} when a mapping targets the raw Web listener.
 */
function assertExtraTargetsDoNotBypassDoor(targets, webPort, doorPort) {
  const loopback = new Set(['localhost', '127.0.0.1', '[::1]', '[::]', '0.0.0.0']);
  for (const mapping of targets) {
    const target = mapping.slice(mapping.indexOf(':') + 1);
    if (target.startsWith('unix:')) continue;
    const split = target.lastIndexOf(':');
    const host = target.slice(0, split);
    const port = Number(target.slice(split + 1));
    if (port === webPort && loopback.has(host)) {
      throw new RemoteAccessError(
        'invalid-settings',
        `An extra port cannot target the DSH Web listener; use the Harness door (port ${doorPort}) instead.`,
        400,
      );
    }
  }
}

/**
 * @param {object} before - effective settings before a save.
 * @param {object} after - effective settings after a save.
 * @returns {boolean} whether a running tunnel must restart to apply the change.
 */
export function settingsNeedRestart(before, after) {
  return RESTART_FIELDS.some((key) => !same(before[key], after[key]));
}

/**
 * @param {unknown} value - candidate.
 * @param {number} min - lower bound.
 * @param {number} max - upper bound.
 * @param {number} fallback - value used when absent.
 * @returns {number} normalized integer.
 */
function integer(value, min, max, fallback) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) return fallback;
  return value;
}

/**
 * @param {unknown} value - candidate.
 * @param {string} fallback - value used when absent.
 * @param {number} maxLength - maximum accepted length.
 * @returns {string} trimmed text.
 */
function text(value, fallback, maxLength) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed.length <= maxLength ? trimmed : trimmed.slice(0, maxLength);
}

/**
 * @param {('addressMode'|'keyName'|'regionMode'|'regionValue'|'psk'|'hybrid'|'fullAddress'|'verbose'|'logAccess'|'autoStart'|'restartEnabled'|'maxRestartAttempts'|'restartBaseDelayMs'|'restartMaxDelayMs'|'extraTargets')} key - field.
 * @param {unknown} value - candidate.
 * @returns {unknown} normalized value.
 * @throws {RemoteAccessError} when invalid.
 */
function normalizeValue(key, value) {
  const fail = (message) => {
    throw new RemoteAccessError('invalid-settings', message, 400);
  };
  switch (key) {
    case 'addressMode':
      if (value !== 'stable' && value !== 'ephemeral') fail('addressMode must be stable or ephemeral.');
      return value;
    case 'keyName': {
      if (typeof value !== 'string') fail('The key name must be a string.');
      const trimmed = value.trim();
      if (trimmed === '') fail('The key name cannot be empty.');
      if (trimmed.length > 256) fail('The key name is too long.');
      if (CONTROL.test(trimmed)) fail('The key name contains a control character.');
      return trimmed;
    }
    case 'regionMode':
      if (!['auto', 'explicit', 'hosts'].includes(value)) fail('regionMode must be auto, explicit, or hosts.');
      return value;
    case 'regionValue': {
      if (typeof value !== 'string') fail('The region value must be a string.');
      const trimmed = value.trim();
      if (trimmed.length > 512) fail('The region value is too long.');
      if (CONTROL.test(trimmed)) fail('The region value contains a control character.');
      return trimmed;
    }
    case 'psk':
    case 'hybrid':
    case 'fullAddress':
    case 'verbose':
    case 'logAccess':
    case 'autoStart':
    case 'restartEnabled':
      if (typeof value !== 'boolean') fail(`${key} must be a boolean.`);
      return value;
    case 'maxRestartAttempts':
      if (!Number.isInteger(value) || value < 0 || value > 100) fail('maxRestartAttempts must be an integer from 0 to 100.');
      return value;
    case 'restartBaseDelayMs':
      if (!Number.isInteger(value) || value < 100 || value > 60_000) fail('restartBaseDelayMs must be from 100 to 60000.');
      return value;
    case 'restartMaxDelayMs':
      if (!Number.isInteger(value) || value < 1_000 || value > 600_000) fail('restartMaxDelayMs must be from 1000 to 600000.');
      return value;
    case 'extraTargets':
      try {
        return normalizeServeTargets(value);
      } catch (error) {
        fail(error instanceof Error ? error.message : String(error));
      }
    // no default: SETTING_KEYS already limited the key.
  }
  return value;
}

/**
 * @param {unknown} a - left value.
 * @param {unknown} b - right value.
 * @returns {boolean} structural equality for settings values.
 */
function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

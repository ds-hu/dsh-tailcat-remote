import { RemoteAccessError } from './errors.js';

/** Bounded so a malformed preference cannot bloat the argv or the control body. */
const MAX_DERP_MAP_URL_LENGTH = 2_048;

/**
 * Normalize the optional DERP map URL owned by the panel. Empty means "no
 * panel override": the Host falls back to the profile config, then to
 * tailcat's own default map. tailcat fetches the URL as-is, so only absolute
 * HTTP(S) URLs are accepted; credentials and fragments are rejected because
 * they would not survive tailcat's cache key or HTTP request meaningfully.
 * @param {unknown} value - draft or persisted value.
 * @returns {string} trimmed URL, or an empty string.
 * @throws {RemoteAccessError} when the value is not a usable HTTP(S) URL.
 */
export function normalizeDerpMapUrl(value) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') {
    throw new RemoteAccessError('invalid-derp-map-url', 'The DERP map URL must be a string.', 400);
  }
  const trimmed = value.trim();
  if (trimmed === '') return '';
  if (trimmed.length > MAX_DERP_MAP_URL_LENGTH) {
    throw new RemoteAccessError(
      'invalid-derp-map-url',
      `The DERP map URL must be at most ${MAX_DERP_MAP_URL_LENGTH} characters.`,
      400,
    );
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new RemoteAccessError('invalid-derp-map-url', 'The DERP map URL must be an absolute URL.', 400);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new RemoteAccessError('invalid-derp-map-url', 'The DERP map URL must use http:// or https://.', 400);
  }
  if (parsed.hostname === '') {
    throw new RemoteAccessError('invalid-derp-map-url', 'The DERP map URL must name a host.', 400);
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new RemoteAccessError(
      'invalid-derp-map-url',
      'The DERP map URL must not embed credentials; tailcat shows the URL in its process arguments.',
      400,
    );
  }
  if (parsed.hash !== '') {
    throw new RemoteAccessError('invalid-derp-map-url', 'The DERP map URL must not carry a fragment.', 400);
  }
  return trimmed;
}

/**
 * Display-safe relay facts for the panel. The URL is shown because the owner
 * has to copy it to clients; it is kept out of `configView`, which is the
 * deployment-settings surface.
 * @param {string} mapUrl - effective URL, or empty for tailcat's default map.
 * @param {'panel' | 'config' | 'default'} source - where the effective value came from.
 * @param {{ fullAddress?: boolean }} [options] - whether the address embeds its DERP nodes.
 * @returns {{ mapUrl: string, custom: boolean, source: 'panel' | 'config' | 'default', insecure: boolean, fullAddress: boolean, needsClientMap: boolean, clientEnv: string }} relay view.
 */
export function relayView(mapUrl, source, options = {}) {
  const url = typeof mapUrl === 'string' ? mapUrl : '';
  const fullAddress = options.fullAddress === true;
  return {
    mapUrl: url,
    custom: url !== '',
    source: source === 'panel' || source === 'config' ? source : 'default',
    insecure: /^http:\/\//i.test(url),
    fullAddress,
    needsClientMap: url !== '' && !fullAddress,
    clientEnv: url === '' || fullAddress ? '' : `TAILCAT_DERPMAP_URL=${url}`,
  };
}

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Prefix shared by the door's capability cookie names. The suffix hashes the
 * request authority, so two DSH listeners on different ports never overwrite
 * each other's cookie: cookies are scoped to a host, not a port.
 */
export const CAPABILITY_COOKIE_PREFIX = 'dsh-tailcat-';

const SECRET_BYTES = 32;

/**
 * Read one request header from either a Fetch `Headers` or a plain Node-style
 * header map. Repeated Cookie headers are joined with `; ` so a duplicate stays
 * visible to the capability check.
 * @param {object | null | undefined} headers - Fetch Headers or plain object.
 * @param {string} name - lower-case header name.
 * @returns {string | undefined} header value.
 */
function headerValue(headers, name) {
  if (headers === null || typeof headers !== 'object') return undefined;
  if (typeof headers.get === 'function') {
    const value = headers.get(name);
    return typeof value === 'string' ? value : undefined;
  }
  let value = headers[name];
  if (value === undefined) {
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === name) {
        value = headers[key];
        break;
      }
    }
  }
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    const values = value.filter((item) => typeof item === 'string');
    if (values.length === 0) return undefined;
    return values.join(name === 'cookie' ? '; ' : ', ');
  }
  return undefined;
}

/**
 * The Host authority a capability cookie is scoped to. Mirrors DSH's own
 * plain-HTTP request audience: a WHATWG-normalized `host` (or `host:port`), or
 * undefined when the Host header is absent or malformed.
 * @param {object | null | undefined} headers - Fetch Headers or plain object.
 * @returns {string | undefined} normalized authority.
 */
export function authorityFor(headers) {
  const host = headerValue(headers, 'host');
  if (host === undefined || host === '' || /[\s/\\?#@]/u.test(host)) return undefined;
  try {
    return new URL(`http://${host}`).host;
  } catch {
    return undefined;
  }
}

/**
 * Derive the capability cookie name for one authority.
 * @param {string} authority - normalized Host authority.
 * @returns {string} generated cookie name.
 */
export function cookieNameForAuthority(authority) {
  const digest = createHash('sha256').update(authority).digest('base64url');
  return `${CAPABILITY_COOKIE_PREFIX}${digest}`;
}

/**
 * Find the value of a cookie only when it occurs exactly once. A combined
 * Cookie header may separate pairs with either `;` or `,`: header joining can
 * collapse repeated Cookie headers into one value.
 * @param {string | undefined} header - Cookie header text.
 * @param {string} name - exact cookie name to match.
 * @returns {string | undefined} the single value, or undefined for none or duplicates.
 */
function singleCookieValue(header, name) {
  if (typeof header !== 'string') return undefined;
  let value;
  let count = 0;
  for (const segment of header.split(/[;,]/u)) {
    const equals = segment.indexOf('=');
    const candidate = (equals === -1 ? segment : segment.slice(0, equals)).trim();
    if (candidate !== name) continue;
    count += 1;
    value = equals === -1 ? '' : segment.slice(equals + 1).trim();
  }
  return count === 1 ? value : undefined;
}

/**
 * Create the door's per-activation capability session: one random secret, one
 * shared owner Peer, and one authentication provider. The secret stays in this
 * closure, never in a log, snapshot, or URL.
 * @param {object} ctx - Host plugin context with `connection` and `connection:authentication`
 *   (the `ctx.connection.authentication` property).
 * @returns {{ authenticate: (request: object) => object | undefined, cookieNameFor: (headers: object) => string | undefined, cookiePairFor: (headers: object) => string | undefined, dispose: () => Promise<void> }} session.
 */
export function createCapabilitySession(ctx) {
  const connection = ctx.connection;
  const authentication = connection.authentication;
  const secret = randomBytes(SECRET_BYTES).toString('base64url');
  const expected = Buffer.from(secret, 'utf8');
  const peer = connection.createPeer({ principal: { kind: 'owner' } });
  let disposed = false;

  /** @param {object} request - Connection trust request. @returns {object | undefined} the shared owner Peer. */
  function authenticate(request) {
    if (disposed || peer.signal?.aborted) return undefined;
    const headers = request?.headers;
    const authority = authorityFor(headers);
    if (authority === undefined) return undefined;
    const value = singleCookieValue(
      headerValue(headers, 'cookie'),
      cookieNameForAuthority(authority),
    );
    if (value === undefined) return undefined;
    const actual = Buffer.from(value, 'utf8');
    if (actual.byteLength !== expected.byteLength) return undefined;
    return timingSafeEqual(actual, expected) ? peer : undefined;
  }

  let unregister;
  try {
    unregister = authentication.register({ authenticate });
  } catch (error) {
    disposed = true;
    void peer.dispose().catch(() => {});
    throw error;
  }

  let disposal;
  return {
    authenticate,
    /**
     * @param {object} headers - Fetch Headers or plain header map.
     * @returns {string | undefined} cookie name for this request's Host.
     */
    cookieNameFor(headers) {
      if (disposed) return undefined;
      const authority = authorityFor(headers);
      return authority === undefined ? undefined : cookieNameForAuthority(authority);
    },
    /**
     * @param {object} headers - Fetch Headers or plain header map.
     * @returns {string | undefined} `name=value` for a Set-Cookie header, or undefined for a missing/invalid Host.
     */
    cookiePairFor(headers) {
      if (disposed) return undefined;
      const authority = authorityFor(headers);
      if (authority === undefined) return undefined;
      return `${cookieNameForAuthority(authority)}=${secret}`;
    },
    /** Withdraw the provider and release the owner Peer. Safe to call more than once. */
    dispose() {
      disposed = true;
      disposal ??= (async () => {
        try {
          if (typeof unregister === 'function') await unregister();
        } finally {
          await peer.dispose();
        }
      })();
      return disposal;
    },
  };
}

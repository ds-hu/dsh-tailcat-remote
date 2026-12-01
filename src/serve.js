/**
 * Validation for the extra ports the owner may expose through tailcat.
 *
 * tailcat's serve spec accepts ports, ranges, port mappings and Unix sockets
 * in one comma-separated list. The panel deliberately exposes the mapping
 * subset: one virtual port per row, pointing at a loopback port, a host:port,
 * or a Unix socket. Ranges and service names stay out of the panel because
 * they either multiply the exposure silently or need tailcat flags and build
 * tags the plugin cannot promise on every platform.
 */

const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * @param {unknown} value - candidate virtual port.
 * @returns {number} validated port.
 * @throws {Error} when it is not a whole port number in range.
 */
export function normalizeVirtualPort(value) {
  const port = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('The tunnel port must be a whole number from 1 to 65535.');
  }
  return port;
}

/**
 * @param {unknown} value - target port, host:port or Unix socket path.
 * @returns {string} canonical tailcat target.
 * @throws {Error} when the target is not a single dialable endpoint.
 */
export function normalizeTarget(value) {
  if (typeof value !== 'string') throw new Error('The target must be a port, host:port, or Unix socket path.');
  const text = value.trim();
  if (text === '') throw new Error('The target cannot be empty.');
  if (text.length > 512) throw new Error('The target is too long.');
  if (CONTROL.test(text)) throw new Error('The target contains a control character.');

  const socket = text.startsWith('unix:') ? text.slice('unix:'.length) : text.startsWith('/') ? text : '';
  if (socket) {
    if (!socket.startsWith('/')) throw new Error('A Unix socket target must use an absolute path.');
    return `unix:${socket}`;
  }

  if (/^\d+$/.test(text)) {
    const port = Number(text);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('The target port must be from 1 to 65535.');
    return `localhost:${port}`;
  }

  const bracketed = /^\[([0-9a-fA-F:.]+)\]:(\d+)$/.exec(text);
  if (bracketed) {
    const port = Number(bracketed[2]);
    if (!(port >= 1 && port <= 65535)) throw new Error('The target port must be from 1 to 65535.');
    return `[${bracketed[1]}]:${port}`;
  }

  const split = text.lastIndexOf(':');
  if (split <= 0) throw new Error('The target must be a port, host:port, or Unix socket path.');
  const host = text.slice(0, split);
  const port = Number(text.slice(split + 1));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('The target port must be from 1 to 65535.');
  if (host === 'localhost') return `localhost:${port}`;
  if (!/^[A-Za-z0-9._-]+$/.test(host) && !/^\[[0-9a-fA-F:.]+\]$/.test(host)) {
    throw new Error('The target host must be a DNS name or an IPv6 address in brackets.');
  }
  return `${host}:${port}`;
}

/**
 * Normalize one row from the panel (`virtual` + `target`) into the canonical
 * `virtual:target` form tailcat understands.
 * @param {{ virtual?: unknown, target?: unknown } | string} input - row or canonical string.
 * @returns {string} canonical mapping.
 */
export function normalizeServeTarget(input) {
  if (typeof input === 'string') {
    const text = input.trim();
    const split = text.indexOf(':');
    if (split <= 0) throw new Error('A serve mapping must contain a virtual port and a target.');
    return normalizeServeTarget({ virtual: text.slice(0, split), target: text.slice(split + 1) });
  }
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Each extra port must be an object with a virtual port and a target.');
  }
  const virtual = normalizeVirtualPort(input.virtual);
  const target = normalizeTarget(input.target);
  return `${virtual}:${target}`;
}

/**
 * @param {unknown} value - candidate array.
 * @param {number} [doorPort] - virtual port reserved for the Harness door.
 * @returns {string[]} canonical, unique mappings.
 */
export function normalizeServeTargets(value, doorPort) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('The extra ports must be an array.');
  if (value.length > 32) throw new Error('At most 32 extra ports can be configured.');
  const seen = new Set();
  if (doorPort !== undefined) seen.add(String(doorPort));
  const result = [];
  for (const item of value) {
    const canonical = normalizeServeTarget(item);
    const virtual = canonical.slice(0, canonical.indexOf(':'));
    if (seen.has(virtual)) {
      throw new Error(`Virtual port ${virtual} is already used by the Harness door or another extra port.`);
    }
    seen.add(virtual);
    result.push(canonical);
  }
  return result;
}

/**
 * Turn a canonical mapping back into the two fields the panel edits.
 * @param {string} value - canonical `virtual:target`.
 * @returns {{ virtual: string, target: string }} editable row.
 */
export function serveTargetRow(value) {
  const text = String(value);
  const split = text.indexOf(':');
  return { virtual: text.slice(0, split), target: text.slice(split + 1) };
}

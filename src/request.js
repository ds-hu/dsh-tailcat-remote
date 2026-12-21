/**
 * Minimal HTTP/1.x request-head parsing for the raw door path. Node's HTTP
 * parser is not involved there: the door forwards bytes, but it must read the
 * request line and headers to decide whether to issue its capability cookie.
 */

/**
 * Index of the first byte after the HTTP header block, or -1 when the block
 * is still incomplete.
 * @param {Buffer} buffer - accumulated bytes.
 * @returns {number} body offset.
 */
export function headerEnd(buffer) {
  const crlf = buffer.indexOf('\r\n\r\n');
  if (crlf !== -1) return crlf + 4;
  const lf = buffer.indexOf('\n\n');
  return lf === -1 ? -1 : lf + 2;
}

/**
 * Parse a raw HTTP/1.x request head. Node's HTTP parser is not involved on
 * the raw door path, so this only needs the request line and header map.
 * @param {Buffer} buffer - bytes containing at least the header block.
 * @returns {{ method: string, target: string, path: string, tokenPresent: boolean, headers: Record<string, string> } | null}
 */
export function parseRequestHead(buffer) {
  const end = headerEnd(buffer);
  if (end === -1) return null;
  const lines = buffer.subarray(0, end).toString('latin1').split(/\r?\n/);
  const requestLine = lines.shift() ?? '';
  const request = /^(\S+)\s+(\S+)\s+HTTP\/\d(?:\.\d)?$/i.exec(requestLine);
  if (!request) return null;
  const method = request[1].toUpperCase();
  const target = request[2];
  let url;
  try {
    url = new URL(target, 'http://door.invalid');
  } catch {
    return null;
  }
  /** @type {Record<string, string>} */
  const headers = {};
  for (const line of lines) {
    if (!line) continue;
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (!name) continue;
    if (headers[name] === undefined) headers[name] = value;
    else if (name === 'cookie') headers[name] = `${headers[name]}; ${value}`;
    else headers[name] = `${headers[name]}, ${value}`;
  }
  return {
    method,
    target,
    path: url.pathname,
    tokenPresent: url.searchParams.has('token'),
    headers,
  };
}

/**
 * Whether a request is the one moment that may exchange the tailcat address for
 * this plugin's capability cookie: a top-level GET of `/` without a DSH token
 * parameter.
 * @param {ReturnType<typeof parseRequestHead>} head - parsed request.
 * @returns {boolean} true when the door should consider issuing its capability cookie.
 */
export function isBootstrapRequest(head) {
  return head !== null && head.method === 'GET' && head.path === '/' && !head.tokenPresent;
}

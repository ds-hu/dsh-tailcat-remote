import os from 'node:os';
import path from 'node:path';

/** Absolute harness data directory, matching the Host's own DSH_HOME. */
export function dshHome() {
  const configured = process.env.DSH_HOME?.trim();
  return configured ? path.resolve(configured) : path.join(os.homedir(), '.dsh');
}

/**
 * Plugin-owned runtime data: the managed tailcat copy, the device allow-list,
 * the saved panel preferences and (tailcat-webui's own files) the shared stores.
 */
export function dataDir() {
  return path.join(dshHome(), 'tailcat-remote');
}

/** Default Unix-domain door socket inside the harness data directory. */
export function defaultSocketPath() {
  return path.join(dshHome(), 'tailcat-remote.sock');
}

/**
 * The local endpoint the door listens on and tailcat maps its virtual port to.
 * @param {{ listen: 'socket' | 'tcp', port: number, socketPath: string }} config - resolved config.
 * @returns {{ mode: 'socket', socketPath: string } | { mode: 'tcp', port: number }} endpoint.
 */
export function doorEndpoint(config) {
  if (config.listen === 'tcp') return { mode: 'tcp', port: config.port };
  return { mode: 'socket', socketPath: config.socketPath || defaultSocketPath() };
}

/**
 * The tailcat serve target for the door. Kept next to the endpoint so the
 * socket/file and the target string can never disagree.
 * @param {ReturnType<typeof doorEndpoint>} endpoint - door endpoint.
 * @param {number} port - virtual port inside tailcat.
 * @returns {string} one serve mapping.
 */
export function doorTarget(endpoint, port) {
  return endpoint.mode === 'socket' ? `${port}:${endpoint.socketPath}` : `${port}:127.0.0.1:${endpoint.port}`;
}

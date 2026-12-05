import fs from 'node:fs';
import path from 'node:path';
import { RemoteAccessError, errorMessage } from './errors.js';

const FILE = 'sidebar.json';

/**
 * DSH presentation state: whether the optional sidebar shortcut is shown.
 *
 * This is not tailcat state, so it must not live in the shared
 * `preferences.json` the tailcat-webui core owns. Keeping it in its own file
 * means the console package can keep deleting/rewriting its document on every
 * save without ever seeing, or clobbering, a Host-only preference.
 *
 * @param {{ dir: string, logger?: { warn: (...args: any[]) => void } }} options - store options.
 * @returns {{ snapshot: () => { sidebarEntry: boolean }, setSidebarEntry: (value: unknown) => { sidebarEntry: boolean }, file: string }} store.
 */
export function createSidebarPreferenceStore({ dir, logger }) {
  const file = path.join(dir, FILE);
  let sidebarEntry = true;
  let warnings = [];

  load();

  /** @returns {{ sidebarEntry: boolean }} documented default. */
  function snapshot() {
    const value = { sidebarEntry };
    // Warnings are surfaced once, on the snapshot they concern, and then
    // cleared; the same malformed file must not log forever.
    if (warnings.length > 0) {
      for (const warning of warnings) logger?.warn(`tailcat-remote: ${warning}`);
      warnings = [];
    }
    return value;
  }

  /**
   * Read the durable document, tolerating absence and malformed rows. A broken
   * file must not stop the Host from loading: fall back to the default.
   */
  function load() {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (error) {
      if (error && error.code === 'ENOENT') return;
      warnings.push(`could not read the sidebar preference: ${errorMessage(error)}`);
      return;
    }
    let document;
    try {
      document = JSON.parse(text);
    } catch {
      warnings.push('the sidebar preference file is not valid JSON; showing the shortcut by default.');
      return;
    }
    if (document === null || typeof document !== 'object' || Array.isArray(document)) {
      warnings.push('the sidebar preference file has an unknown shape; showing the shortcut by default.');
      return;
    }
    if (typeof document.sidebarEntry === 'boolean') sidebarEntry = document.sidebarEntry;
    else if (document.sidebarEntry !== undefined) warnings.push('ignored a non-boolean sidebarEntry preference.');
  }

  /**
   * Persist whether the Host should keep the sidebar shortcut.
   * @param {unknown} value - next preference.
   * @returns {{ sidebarEntry: boolean }} the persisted value.
   * @throws {RemoteAccessError} when the value is not a boolean.
   */
  function setSidebarEntry(value) {
    if (typeof value !== 'boolean') {
      throw new RemoteAccessError('invalid-preference', 'sidebarEntry must be a boolean.', 400);
    }
    if (value === sidebarEntry) return snapshot();
    const previous = sidebarEntry;
    sidebarEntry = value;
    try {
      write();
    } catch (error) {
      sidebarEntry = previous;
      throw error;
    }
    return snapshot();
  }

  /** Write the document atomically, creating the state directory first. */
  function write() {
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const temporary = `${file}.tmp-${process.pid}`;
      const body = `${JSON.stringify({ sidebarEntry }, null, 2)}\n`;
      fs.writeFileSync(temporary, body, { mode: 0o600 });
      fs.renameSync(temporary, file);
    } catch (error) {
      throw new RemoteAccessError(
        'preference-write-failed',
        `Could not save the sidebar preference: ${errorMessage(error)}`,
        500,
      );
    }
  }

  return { snapshot, setSidebarEntry, file };
}

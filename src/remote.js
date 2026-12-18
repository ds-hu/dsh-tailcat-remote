import fs from 'node:fs';
import { RemoteAccessError, errorMessage } from './errors.js';
import { configView } from './config.js';
import { Door } from './door.js';
import { dataDir, doorEndpoint, doorTarget } from './paths.js';
import { createSidebarPreferenceStore } from './sidebar.js';
import { surfaceOf } from './surface.js';
import { createTailcatManager, serveTargetRow } from 'tailcat-webui/core';

const LOCAL_CLIENT_PORT = 18_080;
const loopbackNames = new Set(['localhost', '127.0.0.1', '[::1]', '[::]', '0.0.0.0']);
const plugin = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

/**
 * The DSH side of remote access: the door (a virtual port that maps into this
 * Host's Web listener) and the Host-only sidebar preference.
 *
 * Everything tailcat-shaped — the supervisor, the managed installer, the
 * device allow-list, the saved panel settings, the pairing ticket and the QR —
 * lives in the `tailcat-webui` core package, which is what the standalone
 * console runs too. This class only supplies the placement, the ready hook and
 * the extra targets that make the shared core a DSH remote door.
 */
export class RemoteAccess {
  /**
   * @param {object} ctx - Host plugin context.
   * @param {ReturnType<import('./config.js').resolveConfig>} config - resolved config.
   * @param {object} [options] - test seams and the capability session.
   * @param {object} [options.session] - capability session shared with the door.
   * @param {Function} [options.createManager] - manager factory.
   * @param {Function} [options.createDoor] - door factory.
   */
  constructor(ctx, config, options = {}) {
    this.ctx = ctx;
    this.config = config;
    this.logger = ctx.logger;
    this.surface = surfaceOf(ctx);
    const session = options.session ?? null;
    this.door = options.createDoor
      ? options.createDoor(ctx, config, ctx.logger, session)
      : new Door(ctx, config, ctx.logger, session);
    this.sidebar = createSidebarPreferenceStore({ dir: dataDir(), logger: ctx.logger });
    this.startPromise = null;
    this.disposed = false;
    this.manager = (options.createManager ?? createTailcatManager)(this.managerOptions());
  }

  /** @private @returns {object} options for the shared manager. */
  managerOptions() {
    return {
      config: this.config,
      stateDir: dataDir(),
      logger: this.logger,
      runtime: {
        resolveExecutable: (command, env) => this.ctx.subprocess.resolveExecutable(command, env),
        spawn: (spec) => this.ctx.subprocess.spawn(spec),
      },
      serve: {
        // The door mapping is always first; user mappings follow it. The core
        // derives argv, snapshot.targets and validation from this one list.
        targets: () => [this.doorMapping(), ...this.manager.effectiveSettings().extraTargets],
        reservedPorts: () => [this.config.port],
        ready: () => this.door.start(),
        validate: (settings) => this.validateSettings(settings),
        label: 'door',
      },
      pairing: { virtualPort: () => this.config.port, localPort: LOCAL_CLIENT_PORT },
      installer: { releaseTag: `v${plugin.version}` },
    };
  }

  /** @private @returns {string} the tailcat serve mapping that reaches the door. */
  doorMapping() {
    return doorTarget(doorEndpoint(this.config), this.config.port);
  }

  /**
   * Extra mappings may not point straight at this Host's Web listener: doing so
   * would bypass the door's remote-authority and cookie handling.
   * @private
   * @param {{ extraTargets: string[] }} settings - effective settings.
   * @throws {RemoteAccessError} when a mapping bypasses the door.
   */
  validateSettings(settings) {
    const webPort = this.ctx.webServer?.port;
    if (!Number.isInteger(webPort)) return;
    for (const mapping of settings.extraTargets) {
      const { target } = serveTargetRow(mapping);
      if (target.startsWith('unix:')) continue;
      const split = target.lastIndexOf(':');
      const host = target.slice(0, split);
      const port = Number(target.slice(split + 1));
      if (port === webPort && loopbackNames.has(host)) {
        throw new RemoteAccessError(
          'invalid-settings',
          `An extra port cannot target the DSH Web listener; use the Harness door (port ${this.config.port}) instead.`,
          400,
        );
      }
    }
  }

  /**
   * Activate the shared manager once. The tunnel starts only when autoStart is
   * on and the door can be brought up; a failure is reported in the snapshot.
   * @returns {Promise<object>} snapshot.
   */
  start() {
    if (this.startPromise) return this.startPromise;
    this.startPromise = (async () => {
      // The door is the Host's local endpoint and must be bound even when the
      // tunnel is configured not to auto-start: the panel shows its state and
      // a later Start should not have to discover a placement problem first.
      try {
        await this.door.start();
      } catch (error) {
        this.door.phase = 'error';
        this.door.lastError = errorMessage(error);
        this.logger.warn(`tailcat-remote: door unavailable: ${errorMessage(error)}`);
      }
      try {
        await this.manager.activate();
      } catch (error) {
        this.logger.warn(`tailcat-remote: activation failed: ${errorMessage(error)}`);
      }
      return this.snapshot();
    })().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  /**
   * Wait for activation before an operator action, so a fast click cannot race
   * the auto-start pass. Activation failures are already reported by `start`.
   * @private
   * @returns {Promise<void>} resolved when the manager can accept work.
   */
  async ready() {
    if (this.startPromise) await this.startPromise;
  }

  /** @returns {Promise<object>} snapshot after starting the tunnel. */
  async startTunnel() {
    await this.ready();
    await this.manager.startTunnel();
    return this.snapshot();
  }

  /** @returns {Promise<object>} snapshot after stopping the tunnel. */
  async stopTunnel() {
    await this.ready();
    await this.manager.stopTunnel();
    return this.snapshot();
  }

  /** @returns {Promise<object>} snapshot after restarting the tunnel. */
  async restartTunnel() {
    await this.ready();
    await this.manager.restartTunnel();
    return this.snapshot();
  }

  /**
   * @param {{ regionMode?: string, regionValue?: string }} [region] - region patch.
   * @returns {Promise<object>} snapshot.
   */
  async rotateAddress(region) {
    await this.ready();
    await this.manager.rotateAddress(region);
    return this.snapshot();
  }

  /** @param {unknown} patch - settings patch. @returns {Promise<object>} snapshot. */
  async saveSettings(patch) {
    await this.ready();
    await this.manager.saveSettings(patch);
    return this.snapshot();
  }

  /** @param {unknown} allow - device allow-list. @returns {Promise<object>} snapshot. */
  async saveDevices(allow) {
    await this.ready();
    await this.manager.saveDevices(allow);
    return this.snapshot();
  }

  /** @param {unknown} mapUrl - DERP map URL. @returns {Promise<object>} snapshot. */
  async saveDerpMapUrl(mapUrl) {
    await this.ready();
    await this.manager.saveDerpMapUrl(mapUrl);
    return this.snapshot();
  }

  /** @param {{ force?: boolean }} [options] - install options. @returns {Promise<object>} snapshot. */
  async installTailcat(options = {}) {
    await this.ready();
    await this.manager.installTailcat(options);
    return this.snapshot();
  }

  /**
   * @param {unknown} sidebarEntry - whether the sidebar keeps the shortcut row.
   * @returns {Promise<object>} snapshot.
   */
  async saveSidebarEntry(sidebarEntry) {
    this.sidebar.setSidebarEntry(sidebarEntry);
    return this.snapshot();
  }

  /** Release the child process, the door listeners, and the shared manager. */
  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    try {
      await this.manager.dispose();
    } catch (error) {
      this.logger.warn(`tailcat-remote: manager shutdown failed: ${errorMessage(error)}`);
    }
    try {
      await this.door.stop();
    } catch (error) {
      this.logger.warn(`tailcat-remote: door shutdown failed: ${errorMessage(error)}`);
    }
  }

  /** @returns {object} the complete read model sent to the panel. */
  snapshot() {
    const snapshot = this.manager.snapshot();
    const settings = snapshot.settings ?? {};
    return {
      plugin: { name: plugin.name, version: plugin.version },
      surface: this.surface,
      now: snapshot.now,
      web: {
        protocol: this.ctx.webServer.protocol,
        port: this.ctx.webServer.port ?? null,
      },
      // The shared config view has no door placement; this Host adds its own.
      config: configView(this.config),
      relay: snapshot.relay,
      settings,
      door: this.door.snapshot(),
      // The console shows the door as the primary target and keeps the rest
      // as extra mappings; the Host adds its door port/endpoint back so the
      // panel contract stays the same across both surfaces.
      tailcat: {
        ...snapshot.tailcat,
        port: this.config.port,
        listen: this.config.listen,
        endpoint: doorEndpoint(this.config),
        settings: snapshot.tailcat?.settings ?? settings,
      },
      installer: snapshot.installer,
      devices: snapshot.devices,
      preferences: { ...snapshot.preferences, ...this.sidebar.snapshot() },
      pairing: snapshot.pairing,
      safety: {
        allowListEnforced: Boolean(snapshot.devices?.enforced),
        rotateRevokesBrowserSessions: false,
      },
      warnings: snapshot.warnings ?? [],
    };
  }
}

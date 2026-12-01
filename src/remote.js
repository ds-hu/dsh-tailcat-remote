import fs from 'node:fs';
import { RemoteAccessError, errorMessage } from './errors.js';
import { configView } from './config.js';
import { createDeviceStore } from './devices.js';
import { createPreferenceStore } from './preferences.js';
import { Door } from './door.js';
import { buildForwardCommand } from './parse.js';
import { qrMatrix } from './qr.js';
import { relayView } from './relay.js';
import { effectiveSettings as resolveEffectiveSettings, mergeSettings, normalizeSettingsPatch, settingsNeedRestart, settingsSources, validateEffectiveSettings } from './settings.js';
import { TailcatInstaller } from './installer.js';
import { surfaceOf } from './surface.js';
import { TailcatSupervisor } from './tailcat.js';

const LOCAL_CLIENT_PORT = 18_080;
const plugin = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

/**
 * Owns the door and the supervisor for one Host plugin instance, and exposes
 * the read model and operations the panel uses. Mutating operations are
 * serialized so two clicks cannot start two tailcat processes.
 */
export class RemoteAccess {
  /**
   * @param {object} ctx - Host plugin context.
   * @param {ReturnType<import('./config.js').resolveConfig>} config - resolved config.
   */
  constructor(ctx, config) {
    this.ctx = ctx;
    this.config = config;
    this.logger = ctx.logger;
    this.surface = surfaceOf(ctx);
    this.devices = createDeviceStore({ logger: ctx.logger });
    this.preferences = createPreferenceStore({ logger: ctx.logger });
    this.installer = new TailcatInstaller(ctx, {
      logger: ctx.logger,
      releaseTag: `v${plugin.version}`,
      requestedBinary: config.binaryPath,
    });
    this.tailcat = new TailcatSupervisor(ctx, config, {
      devices: this.devices,
      logger: ctx.logger,
      installer: this.installer,
      derpMapUrl: () => this.effectiveDerpMapUrl(),
      settings: () => this.effectiveSettings(),
    });
    this.door = new Door(ctx, config, ctx.logger);
    this.ops = Promise.resolve();
    this.startPromise = null;
    this.started = false;
    this.disposed = false;
    this.qrCache = null;
  }

  /** Activate the door, then optionally start the tunnel. */
  start() {
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.enqueue(() => this.activate()).finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  /** @private */
  async activate() {
    if (this.started) return this.snapshot();
    this.started = true;
    try {
      await this.door.start();
    } catch (error) {
      this.door.phase = 'error';
      this.door.lastError = errorMessage(error);
      this.logger.warn(`tailcat-remote: door unavailable: ${errorMessage(error)}`);
    }
    try {
      await this.installer.detectSystem();
    } catch (error) {
      this.logger.warn(`tailcat-remote: could not inspect an existing tailcat: ${errorMessage(error)}`);
    }
    if (this.effectiveSettings().autoStart && this.door.phase === 'listening') {
      try {
        await this.tailcat.start();
      } catch (error) {
        this.logger.warn(`tailcat-remote: tunnel did not start: ${errorMessage(error)}`);
      }
    }
    return this.snapshot();
  }

  /** Start the tunnel, bringing the door up first if necessary. */
  startTunnel() {
    return this.enqueue(async () => {
      await this.ensureDoor();
      await this.installer.detectSystem();
      await this.tailcat.start();
      return this.snapshot();
    });
  }

  /** Stop the tunnel; the door stays bound for a later start. */
  stopTunnel() {
    return this.enqueue(async () => {
      await this.tailcat.stop();
      return this.snapshot();
    });
  }

  /** Restart the tunnel with the current settings and allow-list. */
  restartTunnel() {
    return this.enqueue(async () => {
      await this.ensureDoor();
      await this.installer.detectSystem();
      await this.tailcat.restart();
      return this.snapshot();
    });
  }

  /**
   * Replace the tailcat address and wait until the new server is online. The
   * optional region patch is saved first, because region choices only matter at
   * key-generation time. Saving it does not restart the tunnel on its own.
   * @param {object} [region] - optional regionMode/regionValue patch.
   */
  rotateAddress(region) {
    return this.enqueue(async () => {
      if (region && typeof region === 'object') {
        if (this.effectiveSettings().addressMode === 'ephemeral') {
          throw new RemoteAccessError('invalid-settings', 'An ephemeral key has no region to pin; switch to the stable key first.', 400);
        }
        const patch = {};
        if (region.regionMode !== undefined) patch.regionMode = region.regionMode;
        if (region.regionValue !== undefined) patch.regionValue = region.regionValue;
        if (Object.keys(patch).length > 0) {
          const normalized = normalizeSettingsPatch(patch);
          const next = resolveEffectiveSettings(this.config, mergeSettings(this.preferences.snapshot().settings, normalized));
          validateEffectiveSettings(next, this.config.port, this.ctx.webServer?.port);
          this.preferences.setSettings(patch);
        }
      }
      await this.ensureDoor();
      await this.installer.detectSystem();
      await this.tailcat.rotate();
      return this.snapshot();
    });
  }

  /**
   * Replace the device allow-list. Persisting the list is the primary
   * operation; a running tunnel is restarted so tailcat applies it. A restart
   * failure leaves the saved list in place and surfaces through status.
   * @param {string[]} allow - canonical or paste-ready keys.
   */
  saveDevices(allow) {
    return this.enqueue(async () => {
      this.devices.replace(allow);
      if (this.tailcat.desired || this.tailcat.handle) {
        try {
          await this.installer.detectSystem();
          await this.tailcat.restart();
        } catch (error) {
          this.logger.warn(`tailcat-remote: allow-list saved but tailcat did not restart: ${errorMessage(error)}`);
        }
      }
      return this.snapshot();
    });
  }

  /**
   * Persist one panel preference. Nothing restarts: the sidebar row is a client
   * registration, so the page picks the change up on its next load.
   * @param {unknown} sidebarEntry - whether the sidebar keeps the shortcut row.
   */
  saveSidebarEntry(sidebarEntry) {
    return this.enqueue(async () => {
      this.preferences.setSidebarEntry(sidebarEntry);
      return this.snapshot();
    });
  }

  /**
   * The map tailcat should read: the panel override first, then the profile
   * config, then tailcat's own default. The panel cannot change the saved key,
   * so this never rotates the address by itself.
   * @returns {string} effective DERP map URL, or empty for tailcat's default.
   */
  effectiveDerpMapUrl() {
    const preference = this.preferences.snapshot().derpMapUrl;
    return preference !== '' ? preference : this.config.derpMapUrl;
  }

  /**
   * The effective tailcat settings: panel overrides first, then the profile
   * config, then the safe default baked into resolveConfig. This is read again
   * at every spawn, so a saved change reaches the next tailcat process.
   * @returns {object} effective settings.
   */
  effectiveSettings() {
    return resolveEffectiveSettings(this.config, this.preferences.snapshot().settings);
  }

  /**
   * @private
   * @returns {object} effective settings plus per-field origin.
   */
  settingsSnapshot() {
    const overrides = this.preferences.snapshot().settings;
    return {
      ...resolveEffectiveSettings(this.config, overrides),
      sources: settingsSources(this.config, overrides),
    };
  }

  /**
   * Persist a settings patch and apply it. Fields that tailcat only reads at
   * spawn time restart a running tunnel; the previous overrides are restored if
   * the new settings cannot come online. Region fields are saved without a
   * restart because they are only read by the next explicit rotation.
   * @param {unknown} patch - partial settings from the panel.
   */
  saveSettings(patch) {
    return this.enqueue(async () => {
      const previousOverrides = this.preferences.snapshot().settings;
      const before = this.effectiveSettings();
      const normalized = normalizeSettingsPatch(patch);
      const nextOverrides = mergeSettings(previousOverrides, normalized);
      const after = resolveEffectiveSettings(this.config, nextOverrides);
      validateEffectiveSettings(after, this.config.port, this.ctx.webServer?.port);
      if (JSON.stringify(before) === JSON.stringify(after)) return this.snapshot();

      this.preferences.setSettings(patch);
      const wasRunning = this.tailcat.desired || Boolean(this.tailcat.handle);
      if (!wasRunning || !settingsNeedRestart(before, after)) return this.snapshot();
      if (this.disposed) return this.snapshot();

      try {
        await this.ensureDoor();
        await this.installer.detectSystem();
        await this.tailcat.restart();
        if (!(await this.tailcat.waitForOnline(30_000))) {
          throw new RemoteAccessError(
            'settings-start-failed',
            'tailcat did not come online with the new settings. The previous settings were restored.',
            502,
          );
        }
        return this.snapshot();
      } catch (error) {
        this.logger.warn(`tailcat-remote: settings did not apply: ${errorMessage(error)}`);
        try {
          this.restoreSettings(previousOverrides);
        } catch (restoreError) {
          this.logger.warn(`tailcat-remote: could not restore the previous settings: ${errorMessage(restoreError)}`);
        }
        if (!this.disposed) {
          try {
            await this.ensureDoor();
            await this.tailcat.restart();
            await this.tailcat.waitForOnline(15_000);
          } catch (restartError) {
            this.logger.warn(`tailcat-remote: could not restart with the previous settings: ${errorMessage(restartError)}`);
          }
        }
        if (error instanceof RemoteAccessError) throw error;
        throw new RemoteAccessError('settings-apply-failed', `Could not apply the tailcat settings: ${errorMessage(error)}`, 502);
      }
    });
  }

  /**
   * @private
   * @param {Record<string, unknown>} overrides - complete previous set.
   */
  restoreSettings(overrides) {
    const patch = {};
    for (const key of Object.keys(this.preferences.snapshot().settings)) patch[key] = null;
    for (const [key, value] of Object.entries(overrides ?? {})) patch[key] = value;
    this.preferences.setSettings(patch);
  }

  /**
   * Save the optional DERP map URL and apply it to a running tunnel. The key is
   * never regenerated: a stable saved key keeps the same address, and the new
   * map must contain that key's region. A restart that cannot come online is
   * rolled back to the previous preference so editing the map cannot silently
   * leave the tunnel down.
   * @param {unknown} mapUrl - absolute HTTP(S) URL; empty restores the default.
   */
  saveDerpMapUrl(mapUrl) {
    return this.enqueue(async () => {
      const previousPreference = this.preferences.snapshot().derpMapUrl;
      const previousMapUrl = this.effectiveDerpMapUrl();
      this.preferences.setDerpMapUrl(mapUrl);
      const nextMapUrl = this.effectiveDerpMapUrl();
      if (nextMapUrl === previousMapUrl) return this.snapshot();

      const wasRunning = this.tailcat.desired || Boolean(this.tailcat.handle);
      if (!wasRunning) return this.snapshot();
      try {
        await this.ensureDoor();
        await this.installer.detectSystem();
        await this.tailcat.restart();
        if (!(await this.tailcat.waitForOnline(30_000))) {
          throw new RemoteAccessError(
            'derp-map-start-failed',
            'tailcat did not come online with the new DERP map. The previous map was restored; the tailcat address was not rotated.',
            502,
          );
        }
        return this.snapshot();
      } catch (error) {
        this.logger.warn(`tailcat-remote: custom DERP map did not apply: ${errorMessage(error)}`);
        try {
          this.preferences.setDerpMapUrl(previousPreference);
        } catch (restoreError) {
          this.logger.warn(`tailcat-remote: could not restore the previous DERP map preference: ${errorMessage(restoreError)}`);
        }
        if (!this.disposed) {
          try {
            await this.ensureDoor();
            await this.tailcat.restart();
            await this.tailcat.waitForOnline(15_000);
          } catch (restartError) {
            this.logger.warn(`tailcat-remote: could not restart with the previous DERP map: ${errorMessage(restartError)}`);
          }
        }
        if (error instanceof RemoteAccessError) throw error;
        throw new RemoteAccessError('derp-map-apply-failed', `Could not apply the custom DERP map: ${errorMessage(error)}`, 502);
      }
    });
  }

  /**
   * @private
   * @returns {ReturnType<typeof relayView>} effective map and where it came from.
   */
  relaySnapshot() {
    const fullAddress = this.effectiveSettings().fullAddress;
    const preference = this.preferences.snapshot().derpMapUrl;
    if (preference !== '') return relayView(preference, 'panel', { fullAddress });
    if (this.config.derpMapUrl !== '') return relayView(this.config.derpMapUrl, 'config', { fullAddress });
    return relayView('', 'default', { fullAddress });
  }

  /**
   * Install the plugin-managed tailcat, then restore the previous desired
   * tunnel state. A pre-existing user-installed tailcat is never modified.
   * @param {{force?: boolean}} [options] - reinstall even when a managed copy exists.
   */
  installTailcat(options = {}) {
    return this.enqueue(async () => {
      if (this.config.binaryPath !== 'tailcat') {
        throw new RemoteAccessError(
          'tailcat-binary-overridden',
          `binaryPath is set to "${this.config.binaryPath}", so the managed install would not be used. Set binaryPath back to "tailcat" or install there manually.`,
          409,
        );
      }
      await this.installer.detectSystem();
      const wasDesired = this.tailcat.desired || Boolean(this.tailcat.handle);
      if (this.tailcat.handle) await this.tailcat.stop();
      try {
        await this.installer.install({ force: options.force === true });
      } catch (error) {
        if (wasDesired && !this.disposed) {
          try {
            await this.ensureDoor();
            await this.tailcat.start();
          } catch (restartError) {
            this.logger.warn(`tailcat-remote: could not restart the previous tailcat: ${errorMessage(restartError)}`);
          }
        }
        throw error;
      }
      this.tailcat.reloadBinary();
      if (wasDesired && !this.disposed) {
        try {
          await this.ensureDoor();
          await this.tailcat.start();
        } catch (error) {
          this.logger.warn(`tailcat-remote: installed tailcat but could not start it: ${errorMessage(error)}`);
        }
      }
      return this.snapshot();
    });
  }

  /** Stop both halves and release the plugin's resources. */
  async dispose() {
    this.disposed = true;
    this.installer.dispose();
    try {
      await this.ops;
    } catch {
      // A rejected operation already surfaced through its caller.
    }
    await this.tailcat.dispose();
    await this.door.stop();
    this.started = false;
  }

  /** @private */
  async ensureDoor() {
    if (this.door.phase === 'listening') return;
    try {
      await this.door.start();
    } catch (error) {
      this.door.phase = 'error';
      this.door.lastError = errorMessage(error);
      throw error;
    }
  }

  /** @returns {object} the complete read model sent to the panel. */
  snapshot() {
    const tailcat = this.tailcat.snapshot();
    const pairing = this.pairing(tailcat.address);
    return {
      plugin: { name: plugin.name, version: plugin.version },
      surface: this.surface,
      now: new Date().toISOString(),
      web: {
        protocol: this.ctx.webServer.protocol,
        port: this.ctx.webServer.port ?? null,
      },
      config: configView(this.config),
      relay: this.relaySnapshot(),
      settings: this.settingsSnapshot(),
      door: this.door.snapshot(),
      tailcat,
      installer: this.installer.snapshot(),
      devices: this.devices.snapshot(),
      preferences: this.preferences.snapshot(),
      pairing,
      safety: {
        allowListEnforced: this.devices.snapshot().enforced,
        rotateRevokesBrowserSessions: false,
      },
    };
  }

  /** @private */
  pairing(address) {
    if (!address) return null;
    if (this.qrCache?.address !== address) {
      try {
        this.qrCache = { address, matrix: qrMatrix(address) };
      } catch (error) {
        this.logger.warn(`tailcat-remote: could not build the pairing QR: ${errorMessage(error)}`);
        this.qrCache = { address, matrix: null };
      }
    }
    return {
      address,
      port: this.config.port,
      localPort: LOCAL_CLIENT_PORT,
      command: buildForwardCommand(address, this.config.port, LOCAL_CLIENT_PORT),
      qr: this.qrCache.matrix,
    };
  }

  /**
   * @private
   * @param {() => Promise<unknown>} task - operation.
   * @returns {Promise<unknown>} task result.
   */
  enqueue(task) {
    if (this.disposed) {
      return Promise.reject(new RemoteAccessError('disposed', 'The remote-access runtime is shutting down.', 503));
    }
    const run = this.ops.then(task, task);
    this.ops = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

export { RemoteAccessError };

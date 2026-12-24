import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import type { Logger } from "../core/logger.js";
import type {
  IntegrationRegistry,
  IntegrationPlugin,
} from "../integrations/integration-registry.js";
import type { PluginManifest, PluginInfo } from "../shared/types.js";
import type { PluginDeps, PluginFactory } from "../shared/plugin-api.js";
import type { SharedAccessApi } from "../shared/types.js";
import type { PackageManager, InstallOptions } from "../packages/package-manager.js";
import { hotCopyDist } from "../packages/hot-copy.js";
import { SOLITE_INTEGRATION_ID } from "../shared/annex-ownership.js";
import {
  makeDeviceManagerProxy,
  makeEventBusProxy,
  makeSettingsManagerProxy,
  type RaisedAlarm,
  wrapPluginMethods,
} from "./scoped-deps.js";

/** What every plugin's deps are built from. `sharedAccessFor` binds the plugin
 *  id into the shared-access API (spec 181 R9). */
type CoreDeps = Omit<PluginDeps, "pluginDir" | "sharedAccess"> & {
  sharedAccessFor?: (pluginId: string) => SharedAccessApi;
};

/** Long enough for a cloud login, short enough for who waits for the answer. */
const HOT_START_TIMEOUT_MS = 30_000;

/**
 * Integration-specific plugin loader.
 * Uses PackageManager for distribution, handles integration lifecycle
 * (import, createPlugin, register with IntegrationRegistry).
 */
export class PluginLoader {
  private packageManager: PackageManager;
  private integrationRegistry: IntegrationRegistry;
  private coreDeps: CoreDeps;
  private logger: Logger;
  private loadedPlugins: Map<string, IntegrationPlugin> = new Map();
  private booted = false;
  /** Per plugin, the end of the last operation asked for (see `exclusive`). */
  private queues: Map<string, Promise<void>> = new Map();
  /** Spec 124 — when true, `loadPlugin` is a no-op + warn log so that
   * neither boot, nor user-triggered install/enable/update paths can
   * dial out. Set via `SOWEL_SHADOW_MODE` in env. */
  private readonly shadowMode: boolean;

  constructor(
    packageManager: PackageManager,
    integrationRegistry: IntegrationRegistry,
    deps: CoreDeps,
    logger: Logger,
    shadowMode = false,
  ) {
    this.packageManager = packageManager;
    this.integrationRegistry = integrationRegistry;
    this.coreDeps = deps;
    this.logger = logger.child({ module: "plugin-loader" });
    this.shadowMode = shadowMode;
  }

  /**
   * One operation at a time per plugin: enabling one while its update or its
   * download runs would start a second copy of it, beside the first.
   */
  private async exclusive<T>(pluginId: string, work: () => Promise<T>): Promise<T> {
    const before = this.queues.get(pluginId) ?? Promise.resolve();
    const result = before.then(work);
    const end = result.then(
      () => {},
      () => {},
    );
    this.queues.set(pluginId, end);
    try {
      return await result;
    } finally {
      if (this.queues.get(pluginId) === end) this.queues.delete(pluginId);
    }
  }

  private isLoaded(pluginId: string): boolean {
    return this.loadedPlugins.has(pluginId);
  }

  /**
   * Load all enabled integration packages on startup.
   */
  async loadAll(): Promise<void> {
    this.packageManager.ensureDir();

    const packages = this.packageManager.getInstalledByType("integration");
    let loaded = 0;

    for (const pkg of packages) {
      if (!pkg.enabled) {
        this.logger.debug({ pluginId: pkg.manifest.id }, "Plugin disabled, skipping");
        continue;
      }

      if (await this.exclusive(pkg.manifest.id, () => this.loadAtBoot(pkg.manifest.id))) loaded++;
    }

    this.booted = true;
    this.logger.info({ loaded, total: packages.length }, "Plugins loaded");
  }

  /** Whether the package was loaded. It may have been acted on while it waited. */
  private async loadAtBoot(pluginId: string): Promise<boolean> {
    const pkg = this.packageManager.getById(pluginId);
    if (!pkg?.enabled || this.isLoaded(pluginId)) return false;
    const { repo } = pkg.manifest;

    // Auto-download if plugin directory is missing (e.g. after backup restore)
    const entryPath = resolve(this.packageManager.getPackageDir(pluginId), "dist/index.js");
    if (!existsSync(entryPath)) {
      if (!repo) {
        this.logger.warn({ pluginId }, "Plugin missing on disk and no repo in manifest, skipping");
        return false;
      }
      this.logger.warn({ pluginId, repo }, "Plugin missing on disk, downloading");
      try {
        await this.packageManager.downloadMissing(pluginId);
      } catch (err) {
        this.logger.error({ err, pluginId }, "Failed to auto-download plugin");
        return false;
      }
    }

    try {
      await this.loadPlugin(pluginId);
      return true;
    } catch (err) {
      this.logger.error({ err, pluginId }, "Failed to load plugin");
      return false;
    }
  }

  /**
   * Install from GitHub — delegates to PackageManager, then loads the plugin.
   * If the plugin is already installed (reinstall), routes to update() which handles
   * unload → fetch fresh files → reload, avoiding the "already installed" error and
   * stale in-memory module state.
   */
  async install(repo: string, opts: InstallOptions = {}): Promise<PluginManifest> {
    // Peek the plugin id from the repo name (convention: sowel-plugin-<id>) to detect reinstall.
    const repoName = repo.split("/").pop() ?? "";
    const candidateId = repoName.replace(/^sowel-plugin-/, "");
    return this.exclusive(candidateId, async () => {
      if (candidateId && this.packageManager.getById(candidateId)) {
        this.logger.info(
          { pluginId: candidateId },
          "Plugin already installed, redirecting to update",
        );
        return this.runUpdate(candidateId, opts);
      }

      const manifest = await this.packageManager.installFromGitHub(repo, opts);
      if (manifest.id === candidateId) await this.loadInstalled(manifest.id);
      else await this.loadNewlyInstalled(manifest.id);
      return manifest;
    });
  }

  /**
   * Load a package that was just installed through PackageManager directly
   * (spec 136 personal installs, where the type is only known post-install).
   * Errors are confined — the package stays installed, load is retried at
   * next boot.
   */
  async loadNewlyInstalled(pluginId: string): Promise<void> {
    return this.exclusive(pluginId, () => this.loadInstalled(pluginId));
  }

  private async loadInstalled(pluginId: string): Promise<void> {
    if (this.isLoaded(pluginId)) return;
    try {
      await this.loadPlugin(pluginId);
    } catch (err) {
      this.logger.error({ err, pluginId }, "Failed to start plugin after install");
    }
  }

  /**
   * Update — stop plugin, update files via PackageManager, reload.
   */
  async update(pluginId: string, opts: InstallOptions = {}): Promise<PluginManifest> {
    return this.exclusive(pluginId, () => this.runUpdate(pluginId, opts));
  }

  private async runUpdate(pluginId: string, opts: InstallOptions): Promise<PluginManifest> {
    const pkg = this.packageManager.getById(pluginId);
    if (!pkg) {
      throw new Error(`Plugin "${pluginId}" is not installed`);
    }

    this.logger.info({ pluginId, from: pkg.manifest.version }, "Updating plugin");

    // Spec 136: for an unconfirmed personal update, probe BEFORE stopping
    // the plugin — a confirmation-required outcome must leave the running
    // instance untouched while the user decides in the UI.
    await this.packageManager.probePersonalUpdate(pluginId, opts);

    // Stop plugin
    await this.unloadPlugin(pluginId);

    // Update files + DB. If it fails the old files are still there: bring the
    // old version back instead of leaving an enabled plugin silently stopped.
    let newManifest: PluginManifest;
    try {
      newManifest = await this.packageManager.updateFiles(pluginId, opts);
    } catch (err) {
      if (pkg.enabled) {
        try {
          await this.loadPlugin(pluginId);
        } catch (reloadErr) {
          this.logger.error(
            { err: reloadErr, pluginId },
            "Failed to restart plugin after a failed update",
          );
        }
      }
      throw err;
    }

    // Reload if was enabled
    if (pkg.enabled) {
      try {
        await this.loadPlugin(pluginId);
      } catch (err) {
        this.logger.error({ err, pluginId }, "Failed to start plugin after update");
      }
    }

    this.logger.info(
      { pluginId, from: pkg.manifest.version, to: newManifest.version },
      "Plugin updated",
    );
    return newManifest;
  }

  /**
   * Uninstall — stop plugin, remove files via PackageManager.
   */
  async uninstall(pluginId: string): Promise<void> {
    await this.exclusive(pluginId, async () => {
      await this.unloadPlugin(pluginId);
      this.packageManager.removeFiles(pluginId);
    });
    this.logger.info({ pluginId }, "Plugin uninstalled");
  }

  /**
   * Enable — set DB flag, load plugin.
   */
  async enable(pluginId: string): Promise<void> {
    await this.exclusive(pluginId, async () => {
      this.packageManager.setEnabled(pluginId, true);
      if (this.isLoaded(pluginId)) return;
      try {
        await this.loadPlugin(pluginId);
      } catch (err) {
        this.logger.error({ err, pluginId }, "Failed to load plugin on enable");
        throw err;
      }
    });

    this.logger.info({ pluginId }, "Plugin enabled");
  }

  /**
   * Disable — set DB flag, stop plugin.
   */
  async disable(pluginId: string): Promise<void> {
    await this.exclusive(pluginId, async () => {
      this.packageManager.setEnabled(pluginId, false);
      await this.unloadPlugin(pluginId);
    });
    this.logger.info({ pluginId }, "Plugin disabled");
  }

  /**
   * Get installed plugins enriched with runtime info (status, device counts, latest version).
   */
  getInstalled(): PluginInfo[] {
    const packages = this.packageManager.getInstalledByType("integration");
    const allDevices = this.coreDeps.deviceManager.getAll();

    return packages.map((pkg) => {
      const plugin = this.integrationRegistry.getById(pkg.manifest.id);
      const status = plugin ? plugin.getStatus() : "disconnected";

      const pluginDevices = allDevices.filter((d) => d.integrationId === pkg.manifest.id);
      const offlineDevices = pluginDevices.filter((d) => d.status === "offline");

      // Spec 136: source-aware — personal packages check their source repo.
      const update = this.packageManager.getAvailableUpdateFor(pkg);
      // Spec 243: the same name on every page that shows it.
      const connection = this.packageManager.resolveConnection(pkg.manifest);

      return {
        manifest: connection ? { ...pkg.manifest, connection } : pkg.manifest,
        enabled: pkg.enabled,
        installedAt: pkg.installedAt,
        status,
        deviceCount: pluginDevices.length,
        offlineDeviceCount: offlineDevices.length,
        source: pkg.source,
        ...(update ? { latestVersion: update } : {}),
      };
    });
  }

  // ============================================================
  // Internal
  // ============================================================

  private async loadPlugin(pluginId: string): Promise<void> {
    // Spec 124 — central choke point. Every code path that boots a
    // plugin (boot loadAll, install, enable, update, reload) funnels
    // through here. Gating here ensures no admin click in the shadow
    // UI can rotate an OAuth token or fire a real MQTT publish.
    if (this.shadowMode) {
      this.logger.warn(
        { pluginId, module: "shadow-mode" },
        "Shadow mode: refusing to load plugin (boot stays inert)",
      );
      return;
    }

    const pkgDir = this.packageManager.getPackageDir(pluginId);
    const manifestPath = resolve(pkgDir, "manifest.json");

    if (!existsSync(manifestPath)) {
      throw new Error(`Plugin directory or manifest.json not found for "${pluginId}"`);
    }

    // Build deps for this plugin. Spec 111: every plugin runs with
    // scoped Proxies (settings, event bus, device manager) and a method
    // wrapper that confines lifecycle errors. The wrapping is transparent
    // at the API level; plugins do not need to be modified.
    const pluginLogger = this.coreDeps.logger.child({ module: `plugin:${pluginId}` });
    const deps: PluginDeps = {
      logger: pluginLogger,
      eventBus: makeEventBusProxy(
        pluginId,
        this.coreDeps.eventBus,
        pluginLogger,
        this.openAlarmsFor(pluginId),
      ),
      settingsManager: makeSettingsManagerProxy(
        pluginId,
        this.coreDeps.settingsManager,
        pluginLogger,
      ),
      deviceManager: makeDeviceManagerProxy(pluginId, this.coreDeps.deviceManager, pluginLogger),
      pluginDir: pkgDir,
      sharedAccess: this.coreDeps.sharedAccessFor?.(pluginId),
    };

    // Spec 230 — `solite` is the core integration of the annexes' devices.
    if (pluginId === SOLITE_INTEGRATION_ID) {
      throw new Error(`Plugin id "${pluginId}" is reserved by the core`);
    }
    // Import from a fresh copy of dist/ so a hot-reload also reloads every
    // file the entry imports, not just the entry (see hotCopyDist).
    const hotDir = hotCopyDist(pkgDir, this.logger);
    const entryPath = resolve(hotDir, "index.js");
    if (!existsSync(entryPath)) {
      throw new Error(`Plugin entry point not found after copy: ${entryPath}`);
    }

    const mod = (await import(pathToFileURL(entryPath).href)) as {
      createPlugin?: PluginFactory;
      default?: { createPlugin?: PluginFactory };
    };

    const factory = mod.createPlugin ?? mod.default?.createPlugin;
    if (typeof factory !== "function") {
      throw new Error(`Plugin "${pluginId}" does not export a createPlugin function`);
    }

    const rawPlugin = factory(deps);

    // The registry is keyed on the plugin's own id: a package whose createPlugin
    // returns another id would replace that other integration.
    if (rawPlugin.id !== pluginId) {
      throw new Error(
        `Plugin package "${pluginId}" returned a plugin with id "${rawPlugin.id}", refusing to register it`,
      );
    }

    // Spec 111: wrap lifecycle methods to confine errors and surface
    // slow calls. Transparent to callers (same IntegrationPlugin shape).
    const plugin: IntegrationPlugin = wrapPluginMethods(rawPlugin, pluginId, pluginLogger);

    // Register with integration registry
    this.integrationRegistry.register(plugin);
    this.loadedPlugins.set(pluginId, plugin);

    // Auto-start if this is a hot-load (install/update), not the initial boot.
    // During boot, startAll() handles staggered startup for all plugins.
    if (this.booted && plugin.isConfigured()) {
      await this.startHotLoaded(pluginId, plugin);
    }
  }

  /** A plugin that never ends its start must not hold who installs or updates it. */
  private async startHotLoaded(pluginId: string, plugin: IntegrationPlugin): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"late">((resolveLate) => {
      timer = setTimeout(() => resolveLate("late"), HOT_START_TIMEOUT_MS);
    });
    const started = plugin.start({});
    started.catch(() => {}); // told by the race, unless it comes after it
    try {
      if ((await Promise.race([started, late])) === "late") {
        this.logger.warn({ pluginId }, "Plugin still starting, not waited for");
      } else {
        this.logger.info({ pluginId }, "Plugin started after hot-load");
      }
    } finally {
      clearTimeout(timer);
    }
  }

  private async unloadPlugin(pluginId: string): Promise<void> {
    // Out of the registry first: whoever restarts it at this moment sees that it
    // is gone, and does not start it again behind its stop (spec 243).
    this.integrationRegistry.unregister(pluginId);
    const plugin = this.loadedPlugins.get(pluginId);
    if (plugin) {
      // Always call stop() — plugin.stop() must be idempotent. The previous
      // implementation skipped stop() when status was "disconnected", which
      // missed plugins still inside an in-flight start() (status not yet
      // flipped to "connected"). When that races with `update()`, the old
      // plugin keeps its MQTT/poller running in parallel with the new one.
      try {
        await plugin.stop();
      } catch (err) {
        this.logger.error({ err, pluginId }, "Error stopping plugin");
      }
      this.loadedPlugins.delete(pluginId);
    }

    // The next plugin object cannot resolve this one's alarms: do it here.
    for (const raised of this.openAlarms.get(pluginId)?.values() ?? []) {
      this.coreDeps.eventBus.emit({
        type: "system.alarm.resolved",
        alarmId: raised.alarmId,
        source: raised.source,
        message: "Plugin unloaded",
        ...(raised.zoneId !== undefined ? { zoneId: raised.zoneId } : {}),
      });
    }
    this.openAlarms.delete(pluginId);
  }

  private openAlarms = new Map<string, Map<string, RaisedAlarm>>();

  private openAlarmsFor(pluginId: string): Map<string, RaisedAlarm> {
    let m = this.openAlarms.get(pluginId);
    if (!m) this.openAlarms.set(pluginId, (m = new Map()));
    return m;
  }
}

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PluginLoader } from "./plugin-loader.js";
import { makeEventBusProxy } from "./scoped-deps.js";
import type { EngineEvent } from "../shared/types.js";
import { createLogger } from "../core/logger.js";
import type {
  IntegrationPlugin,
  IntegrationRegistry,
} from "../integrations/integration-registry.js";
import type { PackageManager } from "../packages/package-manager.js";
import type { PluginDeps } from "../shared/plugin-api.js";

const logger = createLogger("silent").logger;

/**
 * Minimal stub plugin whose status mimics a slow-starting MQTT plugin —
 * `status` stays "disconnected" until something flips it. The real bug
 * race only became visible when the loader called `unloadPlugin()` on a
 * plugin still inside an in-flight `start()` (so its status was "disconnected"
 * not "connected"), and we want to ensure stop() is called regardless.
 */
function makeStubPlugin(
  opts: {
    id?: string;
    status?: "connected" | "disconnected" | "error" | "not_configured";
  } = {},
): IntegrationPlugin & { stopCalls: number } {
  let stopCalls = 0;
  const plugin = {
    id: opts.id ?? "stub_plugin",
    name: "Stub",
    description: "Stub plugin for unit tests",
    icon: "Zap",
    apiVersion: 2 as const,
    getStatus: () => opts.status ?? "disconnected",
    isConfigured: () => true,
    getSettingsSchema: () => [],
    start: async () => {},
    stop: async () => {
      stopCalls++;
    },
    executeOrder: async () => {},
    get stopCalls() {
      return stopCalls;
    },
  };
  return plugin as unknown as IntegrationPlugin & { stopCalls: number };
}

function makePackageManager(): PackageManager {
  return {
    ensureDir: vi.fn(),
    getInstalledByType: vi.fn(() => []),
    getLatestVersions: vi.fn(() => ({})),
    setEnabled: vi.fn(),
    getById: vi.fn(),
  } as unknown as PackageManager;
}

function makeIntegrationRegistry(): IntegrationRegistry & { unregisterCalls: string[] } {
  const calls: string[] = [];
  const reg = {
    register: vi.fn(),
    unregister: (id: string) => {
      calls.push(id);
    },
    getById: vi.fn(),
    unregisterCalls: calls,
  };
  return reg as unknown as IntegrationRegistry & { unregisterCalls: string[] };
}

function makeCoreDeps(): Omit<PluginDeps, "pluginDir"> {
  return {
    logger,
    eventBus: { on: () => () => {}, emit: () => {} } as unknown as PluginDeps["eventBus"],
    settingsManager: {
      get: () => undefined,
      set: () => {},
    } as unknown as PluginDeps["settingsManager"],
    deviceManager: { getAll: () => [] } as unknown as PluginDeps["deviceManager"],
  };
}

describe("PluginLoader.unloadPlugin", () => {
  let loader: PluginLoader;
  let packageManager: PackageManager;
  let registry: IntegrationRegistry & { unregisterCalls: string[] };
  const emitted: EngineEvent[] = [];

  beforeEach(() => {
    emitted.length = 0;
    packageManager = makePackageManager();
    registry = makeIntegrationRegistry();
    const deps = makeCoreDeps();
    (deps.eventBus as unknown as { emit: (e: EngineEvent) => void }).emit = (e) => emitted.push(e);
    loader = new PluginLoader(packageManager, registry, deps, logger);
  });

  it("resolves the alarms the plugin raised and never resolved", async () => {
    const open = (
      loader as unknown as { openAlarmsFor: (id: string) => Map<string, never> }
    ).openAlarmsFor("zigbee2mqtt");
    const bus = makeEventBusProxy("zigbee2mqtt", { emit: () => {} } as never, logger, open);
    const alarm = { level: "error", source: "zigbee2mqtt", message: "x" } as const;
    bus.emit({ type: "system.alarm.raised", alarmId: "poll-fail:zigbee2mqtt", ...alarm });
    bus.emit({ type: "system.alarm.raised", alarmId: "b", ...alarm });
    bus.emit({ type: "system.alarm.resolved", alarmId: "b", source: "zigbee2mqtt", message: "ok" });
    await (loader as unknown as { unloadPlugin: (id: string) => Promise<void> }).unloadPlugin(
      "zigbee2mqtt",
    );
    expect(emitted).toEqual([
      expect.objectContaining({
        type: "system.alarm.resolved",
        alarmId: "poll-fail:zigbee2mqtt",
        source: "zigbee2mqtt",
      }),
    ]);
  });

  /**
   * Drop a fake plugin into the loader's private map so we can exercise
   * unload paths without going through dynamic-import / packageManager.
   */
  function inject(plugin: IntegrationPlugin): void {
    (loader as unknown as { loadedPlugins: Map<string, IntegrationPlugin> }).loadedPlugins.set(
      plugin.id,
      plugin,
    );
  }

  async function unload(pluginId: string): Promise<void> {
    await (loader as unknown as { unloadPlugin: (id: string) => Promise<void> }).unloadPlugin(
      pluginId,
    );
  }

  it("calls stop() on a plugin in 'connected' status", async () => {
    const p = makeStubPlugin({ status: "connected" });
    inject(p);
    await unload(p.id);
    expect(p.stopCalls).toBe(1);
  });

  it("calls stop() on a plugin in 'error' status", async () => {
    const p = makeStubPlugin({ status: "error" });
    inject(p);
    await unload(p.id);
    expect(p.stopCalls).toBe(1);
  });

  it("calls stop() on a plugin in 'disconnected' status (regression for prod race)", async () => {
    // Reproduces the prod race: when the user clicks "Update plugin" while
    // the plugin's start() is still inside `await mqtt.connect()`, status
    // is still "disconnected" — the previous guard skipped stop() here and
    // left the plugin's MQTT subscription / engine running in parallel
    // with the freshly-loaded new plugin instance.
    const p = makeStubPlugin({ status: "disconnected" });
    inject(p);
    await unload(p.id);
    expect(p.stopCalls).toBe(1);
  });

  it("calls stop() on a plugin in 'not_configured' status", async () => {
    const p = makeStubPlugin({ status: "not_configured" });
    inject(p);
    await unload(p.id);
    expect(p.stopCalls).toBe(1);
  });

  it("is out of the registry before it is stopped (spec 243)", async () => {
    const p = makeStubPlugin({ status: "connected" });
    const order: string[] = [];
    p.stop = async () => {
      order.push(`stop, out of ${registry.unregisterCalls.join()}`);
    };
    inject(p);
    await unload(p.id);
    expect(order).toEqual([`stop, out of ${p.id}`]);
  });

  it("does not wait for ever for a plugin that never ends its start (spec 243)", async () => {
    vi.useFakeTimers();
    try {
      const p = makeStubPlugin({ status: "disconnected" });
      p.start = () => new Promise(() => {});
      const { startHotLoaded } = loader as unknown as {
        startHotLoaded: (id: string, plugin: IntegrationPlugin) => Promise<void>;
      };
      const started = startHotLoaded.call(loader, p.id, p);
      await vi.advanceTimersByTimeAsync(30_000);
      await expect(started).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("removes the plugin from the registry even if stop() throws", async () => {
    const p = makeStubPlugin({ status: "connected" });
    p.stop = async () => {
      throw new Error("boom");
    };
    inject(p);

    await unload(p.id); // does not throw

    expect(registry.unregisterCalls).toContain(p.id);
    const loaded = (loader as unknown as { loadedPlugins: Map<string, IntegrationPlugin> })
      .loadedPlugins;
    expect(loaded.has(p.id)).toBe(false);
  });

  it("is a no-op for an unknown pluginId", async () => {
    await unload("does-not-exist"); // does not throw
    expect(registry.unregisterCalls).toContain("does-not-exist");
  });
});

// Spec 124 — runtime gate on loadPlugin: every code path that boots a
// plugin (boot loadAll, install, enable, update) funnels through the
// private loadPlugin method. When constructed with shadowMode=true, it
// must early-return without touching the filesystem or the registry.
describe("PluginLoader.loadPlugin (shadow mode runtime gate)", () => {
  function loadPluginOf(loader: PluginLoader, pluginId: string): Promise<void> {
    return (loader as unknown as { loadPlugin: (id: string) => Promise<void> }).loadPlugin(
      pluginId,
    );
  }

  it("shadowMode=true: refuses to load, does not touch the registry", async () => {
    const packageManager = makePackageManager();
    const registry = makeIntegrationRegistry();
    const loader = new PluginLoader(packageManager, registry, makeCoreDeps(), logger, true);

    await loadPluginOf(loader, "any-plugin");

    expect(registry.register).not.toHaveBeenCalled();
  });

  it("shadowMode=true: returns even for a pluginId that does not exist on disk", async () => {
    // Without shadow mode this would throw on the manifest existence
    // check. The guard runs before any FS access.
    const packageManager = makePackageManager();
    const registry = makeIntegrationRegistry();
    const loader = new PluginLoader(packageManager, registry, makeCoreDeps(), logger, true);

    await expect(loadPluginOf(loader, "unknown")).resolves.toBeUndefined();
  });

  it("shadowMode=false: behaves as before (still throws on missing manifest)", async () => {
    const packageManager = makePackageManager();
    // Point getPackageDir at a path that won't exist.
    (packageManager as unknown as { getPackageDir: (id: string) => string }).getPackageDir = () =>
      "/tmp/sowel-shadow-mode-test-missing";
    const registry = makeIntegrationRegistry();
    const loader = new PluginLoader(packageManager, registry, makeCoreDeps(), logger, false);

    await expect(loadPluginOf(loader, "missing")).rejects.toThrow(/manifest/i);
  });
});

describe("PluginLoader — plugin missing on disk", () => {
  it("asks for the download by package id, not by repository (#1511)", async () => {
    const downloadMissing = vi.fn().mockRejectedValue(new Error("offline"));
    const gone = { enabled: true, manifest: { id: "gone", repo: "owner/gone" } };
    const packageManager = Object.assign(makePackageManager(), {
      getInstalledByType: vi.fn(() => [gone]),
      getById: () => gone,
      getPackageDir: () => "/tmp/sowel-loader-test-missing",
      downloadMissing,
    });
    const loader = new PluginLoader(
      packageManager,
      makeIntegrationRegistry(),
      makeCoreDeps(),
      logger,
      false,
    );

    await loader.loadAll();

    expect(downloadMissing).toHaveBeenCalledExactlyOnceWith("gone");
  });
});

describe("PluginLoader — plugin id and failed update", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sowel-loader-"));
    mkdirSync(join(dir, "dist"));
    writeFileSync(join(dir, "manifest.json"), "{}");
    writeFileSync(
      join(dir, "dist", "index.js"),
      'export function createPlugin() { return { id: "zigbee2mqtt", getStatus: () => "disconnected", isConfigured: () => false, getSettingsSchema: () => [], executeOrder: async () => {}, start: async () => {}, stop: async () => {} }; }',
    );
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function makeLoader(overrides: Record<string, unknown> = {}) {
    const packageManager = {
      ...makePackageManager(),
      getPackageDir: () => dir,
      ...overrides,
    } as unknown as PackageManager;
    const registry = makeIntegrationRegistry();
    return { loader: new PluginLoader(packageManager, registry, makeCoreDeps(), logger), registry };
  }

  it("refuses a package whose plugin id differs from the package id", async () => {
    const { loader, registry } = makeLoader();
    await expect(loader.enable("mine")).rejects.toThrow(/refusing to register/);
    expect(registry.register).not.toHaveBeenCalled();
  });

  it("registers a plugin whose id matches the package id", async () => {
    const { loader, registry } = makeLoader();
    await loader.enable("zigbee2mqtt");
    expect(registry.register).toHaveBeenCalledTimes(1);
  });

  it("reloads the old version when updateFiles throws on an enabled plugin, then rethrows", async () => {
    const updateFiles = vi.fn().mockRejectedValue(new Error("download failed"));
    const { loader, registry } = makeLoader({
      getById: () => ({ enabled: true, manifest: { version: "1.0.0" } }),
      checkUpdate: vi.fn(),
      updateFiles,
    });

    await expect(loader.update("zigbee2mqtt")).rejects.toThrow("download failed");

    expect(registry.unregisterCalls).toContain("zigbee2mqtt");
    expect(registry.register).toHaveBeenCalledTimes(1);
  });

  it("leaves the plugin running when the update is refused beforehand (#1654)", async () => {
    const updateFiles = vi.fn();
    const { loader, registry } = makeLoader({
      getById: () => ({ enabled: true, manifest: { version: "1.0.0" } }),
      checkUpdate: vi.fn().mockRejectedValue(new Error("requires Sowel >= 999.0.0")),
      updateFiles,
    });

    await expect(loader.update("zigbee2mqtt")).rejects.toThrow("requires Sowel");

    expect(registry.unregisterCalls).toEqual([]);
    expect(updateFiles).not.toHaveBeenCalled();
  });

  it("does not start a second copy when it is enabled during its update", async () => {
    let downloaded = () => {};
    const updateFiles = vi.fn(
      () => new Promise((done) => (downloaded = () => done({ version: "2.0.0" }))),
    );
    const { loader, registry } = makeLoader({
      getById: () => ({ enabled: true, manifest: { version: "1.0.0" } }),
      checkUpdate: vi.fn(),
      updateFiles,
    });
    const update = loader.update("zigbee2mqtt");
    await vi.waitFor(() => expect(updateFiles).toHaveBeenCalled());
    const enable = loader.enable("zigbee2mqtt");
    await new Promise((r) => setTimeout(r, 5));
    expect(registry.register).not.toHaveBeenCalled();
    downloaded();
    await Promise.all([update, enable]);
    expect(registry.register).toHaveBeenCalledTimes(1);
  });

  it("does not load at boot a plugin removed while another was downloading", async () => {
    const { loader, registry } = makeLoader({
      getInstalledByType: () => [{ enabled: true, manifest: { id: "zigbee2mqtt" } }],
      getById: () => undefined,
    });
    await loader.loadAll();
    expect(registry.register).not.toHaveBeenCalled();
  });

  it("does not reload a disabled plugin when updateFiles throws", async () => {
    const { loader, registry } = makeLoader({
      getById: () => ({ enabled: false, manifest: { version: "1.0.0" } }),
      checkUpdate: vi.fn(),
      updateFiles: vi.fn().mockRejectedValue(new Error("boom")),
    });
    await expect(loader.update("zigbee2mqtt")).rejects.toThrow("boom");
    expect(registry.register).not.toHaveBeenCalled();
  });
});

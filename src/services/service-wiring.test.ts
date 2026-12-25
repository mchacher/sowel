import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createMigratedTestDb } from "../test-helpers/migrations.js";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import { SettingsManager } from "../core/settings-manager.js";
import type {
  EngineEvent,
  PluginManifest,
  ServiceCatalogEntry,
  ServiceInstance,
} from "../shared/types.js";
import { loadCapabilities } from "./capabilities.js";
import type { DockerHost } from "./docker-host.js";
import type { ServiceCatalog } from "./service-catalog.js";
import { ServiceManager } from "./service-manager.js";
import { ServiceStore } from "./service-store.js";
import { restartIntegration, mergeList, ServiceWiring } from "./service-wiring.js";

const logger = createLogger("silent").logger;
const catalog = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../services/registry.json"), "utf-8"),
) as ServiceCatalogEntry[];

const setting = (key: string, required = false) => ({
  key,
  label: key,
  type: "text" as const,
  required,
});
const plugin = {
  id: "zigbee2mqtt",
  name: "Zigbee2MQTT",
  version: "3.0.0",
  settings: [
    setting("mqtt_url", true),
    setting("mqtt_username"),
    setting("mqtt_password"),
    setting("base_topic", true),
  ],
  requires: [
    {
      capability: "mqtt-broker",
      settings: { url: "mqtt_url", username: "mqtt_username", password: "mqtt_password" },
    },
    { capability: "zigbee2mqtt", settings: { base_topic: "base_topic" }, combine: "comma-list" },
  ],
} as unknown as PluginManifest;

describe("ServiceWiring", () => {
  let db: Database.Database;
  let store: ServiceStore;
  let settings: SettingsManager;
  let wiring: ServiceWiring;
  let events: EngineEvent[];
  let manifests: PluginManifest[];
  const integration = {
    isConfigured: () => true,
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
  };

  const add = (
    serviceId: string,
    id: string,
    over: Partial<ServiceInstance> = {},
    requires: Record<string, string> = {},
  ) =>
    store.insert(
      {
        id,
        serviceId,
        name: id,
        containerName: `sowel-${id}`,
        entry: catalog.find((e) => e.id === serviceId)!,
        previousEntry: null,
        rollback: null,
        inputs: {},
        secrets: { sowel: "pw" },
        external: {},
        hostPorts: {},
        desired: "running",
        hasData: true,
        state: "running",
        stateReason: null,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        ...over,
      },
      requires,
    );
  const z2m = (id: string, topic: string, over: Partial<ServiceInstance> = {}) =>
    add("zigbee2mqtt", id, { inputs: { base_topic: topic }, ...over }, { "mqtt-broker": "broker" });
  const value = (key: string) => settings.get(`integration.zigbee2mqtt.${key}`);
  const need = (capability: string) =>
    wiring.requirements("zigbee2mqtt").find((r) => r.capability === capability)!;

  beforeEach(() => {
    vi.clearAllMocks();
    db = createMigratedTestDb();
    store = new ServiceStore(db);
    settings = new SettingsManager(db);
    const eventBus = new EventBus(logger);
    events = [];
    eventBus.on((e) => events.push(e));
    manifests = [plugin];
    const serviceManager = new ServiceManager({
      db,
      docker: {} as DockerHost,
      catalog: {} as ServiceCatalog,
      eventBus,
      logger,
      sowelId: "me",
      shadowMode: false,
      snapshotDir: "/nonexistent",
      restoreDir: "/nonexistent",
    });
    wiring = new ServiceWiring({
      db,
      serviceManager,
      settingsManager: settings,
      integrationRegistry: { getById: () => integration as never },
      manifests: () => manifests,
      capabilities: loadCapabilities(
        logger,
        resolve(import.meta.dirname, "../../services/capabilities.json"),
      ),
      eventBus,
      logger,
    });
    add("mosquitto", "broker");
  });
  afterEach(() => db.close());

  it("fills the plugin's own settings, and restarts it once", async () => {
    await wiring.link("zigbee2mqtt", "mqtt-broker", ["broker"]);
    expect(value("mqtt_url")).toBe("mqtt://sowel-broker:1883");
    expect(value("mqtt_username")).toBe("sowel");
    expect(value("mqtt_password")).toBe("pw");
    expect(integration.stop).toHaveBeenCalledTimes(1);
    expect(integration.start).toHaveBeenCalledTimes(1);
    expect(events.map((e) => e.type)).toEqual(["settings.changed"]);
    expect(JSON.stringify(events)).not.toContain('"pw"');
    await wiring.push("broker");
    expect(integration.stop).toHaveBeenCalledTimes(1);
  });

  it("gives a changed value to the plugins linked", async () => {
    await wiring.link("zigbee2mqtt", "mqtt-broker", ["broker"]);
    store.update("broker", { secrets: { sowel: "new" } });
    await wiring.push("broker");
    expect(value("mqtt_password")).toBe("new");
    expect(integration.stop).toHaveBeenCalledTimes(2);
  });

  it("adds a topic to those typed by hand, and changes only its own", async () => {
    settings.set("integration.zigbee2mqtt.base_topic", "byhand");
    z2m("a", "za");
    z2m("b", "zb");
    await wiring.link("zigbee2mqtt", "zigbee2mqtt", ["a", "b"]);
    expect(value("base_topic")).toBe("byhand, za, zb");
    store.update("a", { inputs: { base_topic: "za2" } });
    await wiring.push("a");
    expect(value("base_topic")).toBe("byhand, za2, zb");
    await wiring.link("zigbee2mqtt", "zigbee2mqtt", ["b"]);
    expect(value("base_topic")).toBe("byhand, zb");
  });

  it("detaching keeps the last values", async () => {
    await wiring.link("zigbee2mqtt", "mqtt-broker", ["broker"]);
    await wiring.link("zigbee2mqtt", "mqtt-broker", []);
    expect(value("mqtt_url")).toBe("mqtt://sowel-broker:1883");
    expect(need("mqtt-broker")).toMatchObject({ instances: [], met: true });
  });

  it("brings the broker along with a Zigbee2MQTT, unless the plugin has one", async () => {
    z2m("a", "za");
    await wiring.linkAll("zigbee2mqtt", "a");
    expect(value("mqtt_url")).toBe("mqtt://sowel-broker:1883");
    expect(value("base_topic")).toBe("za");

    await wiring.link("zigbee2mqtt", "mqtt-broker", []);
    settings.set("integration.zigbee2mqtt.mqtt_url", "mqtt://10.0.0.9:1883");
    await expect(wiring.linkAll("zigbee2mqtt", "a")).rejects.toMatchObject({
      code: "source_differs",
    });
    expect(need("mqtt-broker").differsFrom).toEqual(["a"]);
    expect(value("mqtt_url")).toBe("mqtt://10.0.0.9:1883");
  });

  it("a topic taken over from a hand install keeps its place, push after push", async () => {
    settings.set("integration.zigbee2mqtt.base_topic", "zigbee2mqtt, maison2");
    z2m("a", "zigbee2mqtt");
    await wiring.link("zigbee2mqtt", "zigbee2mqtt", ["a"]);
    await wiring.push("a");
    await wiring.link("zigbee2mqtt", "mqtt-broker", ["broker"]);
    expect(value("base_topic")).toBe("zigbee2mqtt, maison2");
  });

  it("follows a Zigbee2MQTT that moves to another broker, and back", async () => {
    const external = { "mqtt-broker": { url: "mqtt://10.0.0.9:1883" } };
    const managed = { links: { "mqtt-broker": "broker" }, external: {} };
    z2m("a", "za");
    await wiring.linkAll("zigbee2mqtt", "a");
    store.setRequires("a", {});
    store.update("a", { external });
    await wiring.follow("a", managed);
    expect(value("mqtt_url")).toBe("mqtt://10.0.0.9:1883");
    expect(value("mqtt_password")).toBe("");
    expect(need("mqtt-broker")).toMatchObject({ instances: [], met: true, differsFrom: [] });

    store.setRequires("a", { "mqtt-broker": "broker" });
    store.update("a", { external: {} });
    await wiring.follow("a", { links: {}, external });
    expect(value("mqtt_url")).toBe("mqtt://sowel-broker:1883");
  });

  it("does not follow when another of its services stays on the broker", async () => {
    z2m("a", "za");
    z2m("b", "zb");
    await wiring.linkAll("zigbee2mqtt", "a");
    await wiring.linkAll("zigbee2mqtt", "b");
    store.setRequires("a", {});
    store.update("a", { external: { "mqtt-broker": { url: "mqtt://10.0.0.9:1883" } } });
    await wiring.follow("a", { links: { "mqtt-broker": "broker" }, external: {} });
    expect(value("mqtt_url")).toBe("mqtt://sowel-broker:1883");
    expect(need("mqtt-broker").differsFrom).toEqual(["a"]);
  });

  it("does not wait for ever for a plugin that hangs", async () => {
    vi.useFakeTimers();
    integration.stop.mockImplementationOnce(() => new Promise(() => {}));
    const linked = wiring.link("zigbee2mqtt", "mqtt-broker", ["broker"]);
    await vi.advanceTimersByTimeAsync(30_000);
    await linked;
    vi.useRealTimers();
  });

  it("detaches a requirement the plugin no longer declares, and does not blame it", async () => {
    await wiring.link("zigbee2mqtt", "mqtt-broker", ["broker"]);
    store.update("broker", { state: "stopped" });
    manifests = [{ ...plugin, requires: [] }];
    expect(wiring.diagnose("zigbee2mqtt")).toBeNull();
    await wiring.link("zigbee2mqtt", "mqtt-broker", []);
    expect(store.links()).toEqual([]);
  });

  it("refuses what the plugin does not ask, or the service does not give", async () => {
    z2m("a", "za");
    add("mosquitto", "broker2");
    const link = (capability: string, ids: string[], id = "zigbee2mqtt") =>
      expect(wiring.link(id, capability, ids)).rejects;
    await link("nope", ["broker"]).toMatchObject({ code: "unknown_requirement" });
    await link("mqtt-broker", ["a"]).toMatchObject({ code: "invalid_requirement" });
    await link("mqtt-broker", ["broker", "broker2"]).toMatchObject({ code: "single_requirement" });
    await link("mqtt-broker", ["broker"], "x").toMatchObject({ code: "unknown_plugin" });
    expect(store.links().filter((l) => l.consumerKind === "plugin")).toEqual([]);
  });

  it("ignores a requirement that names a setting the plugin does not declare", () => {
    manifests = [
      { ...plugin, requires: [{ capability: "mqtt-broker", settings: { url: "other.key" } }] },
      { ...plugin, id: "odd", requires: "x" as never },
    ];
    expect(wiring.requirements("zigbee2mqtt")).toEqual([]);
    expect(wiring.requirements("odd")).toEqual([]);
  });

  it("is not met while a required setting is empty", () => {
    expect(need("mqtt-broker").met).toBe(false);
    settings.set("integration.zigbee2mqtt.mqtt_url", "mqtt://x");
    expect(need("mqtt-broker").met).toBe(true);
  });

  it("forgets an uninstalled plugin, and leaves the services", async () => {
    await wiring.link("zigbee2mqtt", "mqtt-broker", ["broker"]);
    wiring.forgetPlugin("zigbee2mqtt");
    expect(store.links()).toEqual([]);
    expect(store.list()).toHaveLength(1);
  });

  it("takes back what the services had written, and leaves what was typed (spec 243)", async () => {
    settings.set("integration.zigbee2mqtt.base_topic", "maison");
    z2m("house", "garage");
    await wiring.link("zigbee2mqtt", "mqtt-broker", ["broker"]);
    await wiring.link("zigbee2mqtt", "zigbee2mqtt", ["house"]);
    expect(value("base_topic")).toBe("maison, garage");
    expect(value("mqtt_url")).toContain("sowel-broker");
    manifests = []; // the plugin is gone when it is forgotten
    wiring.forgetPlugin("zigbee2mqtt");
    manifests = [plugin];
    expect(value("base_topic")).toBe("maison");
    expect(value("mqtt_url")).toBe("");
    expect(value("mqtt_password")).toBe("");
    expect(wiring.sources("zigbee2mqtt")[0].external).toBeNull();
    expect(wiring.externals().filter((e) => e.capability === "mqtt-broker")).toEqual([]);
  });

  it("keeps an address typed over the one of a service", async () => {
    await wiring.link("zigbee2mqtt", "mqtt-broker", ["broker"]);
    settings.set("integration.zigbee2mqtt.mqtt_url", "mqtt://mine:1883");
    wiring.forgetPlugin("zigbee2mqtt");
    expect(value("mqtt_url")).toBe("mqtt://mine:1883");
  });

  it("replaces the list typed when asked to, and keeps an alias of the same topic", async () => {
    settings.set("integration.zigbee2mqtt.base_topic", "maison, garage:Garage");
    z2m("house", "garage");
    await wiring.link("zigbee2mqtt", "zigbee2mqtt", ["house"], { insteadOf: true });
    expect(value("base_topic")).toBe("garage:Garage");
  });

  it("does not start again an integration paused while it was stopping", async () => {
    let registered: unknown = integration;
    const registry = { getById: () => registered as never };
    integration.stop.mockImplementationOnce(async () => {
      registered = undefined;
    });
    await restartIntegration(registry, integration as never);
    expect(integration.start).not.toHaveBeenCalled();
    registered = integration;
    await restartIntegration(registry, integration as never);
    expect(integration.start).toHaveBeenCalledOnce();
  });

  describe("diagnosis", () => {
    beforeEach(async () => {
      z2m("a", "za");
      await wiring.link("zigbee2mqtt", "zigbee2mqtt", ["a"]);
    });

    it("says nothing when every service runs, or for a plugin linked to none", () => {
      expect(wiring.diagnose("zigbee2mqtt")).toBeNull();
      expect(wiring.diagnose("other")).toBeNull();
    });

    it("names the broker, not the Zigbee2MQTT that fell with it", () => {
      store.update("a", { state: "unhealthy" });
      expect(wiring.diagnose("zigbee2mqtt")).toMatchObject({ instanceId: "a", action: "restart" });
      store.update("broker", { state: "stopped" });
      expect(wiring.diagnose("zigbee2mqtt")).toMatchObject({
        instanceId: "broker",
        action: "start",
      });
    });

    it.each([
      ["needs_attention", "device_missing", "choose_device"],
      ["missing", null, "recreate"],
      ["error", "interrupted", "recreate"],
      ["updating", null, null],
    ] as const)("%s (%s): %s", (state, stateReason, action) => {
      store.update("a", { state, stateReason });
      expect(wiring.diagnose("zigbee2mqtt")).toMatchObject({ state, action });
    });
  });

  describe("sources and services elsewhere (spec 243)", () => {
    const type = (values: Record<string, string>) =>
      settings.setMany(
        Object.fromEntries(
          Object.entries(values).map(([k, v]) => [`integration.zigbee2mqtt.${k}`, v]),
        ),
      );

    it("makes one entry of the same address, whoever uses it, and never shows a secret", () => {
      type({ mqtt_url: "mqtt://nas:1883", mqtt_username: "me", mqtt_password: "hush" });
      const external = { url: "mqtt://nas:1883", username: "me", password: "other" };
      z2m("house", "zigbee2mqtt", { external: { "mqtt-broker": external } });
      // Linked to the broker in the fixture: an address typed beside does not count.
      const found = wiring.externals().filter((e) => e.capability === "mqtt-broker");
      expect(found).toEqual([
        {
          key: expect.stringMatching(/^[0-9a-f]{16}$/),
          capability: "mqtt-broker",
          values: { url: "mqtt://nas:1883", username: "me" },
          integrations: ["zigbee2mqtt"],
          instances: ["house"],
        },
      ]);
    });

    it("makes two entries of two users at the same address", () => {
      type({ mqtt_url: "mqtt://nas:1883", mqtt_username: "me" });
      z2m("house", "t", {
        external: { "mqtt-broker": { url: "mqtt://nas:1883", username: "you", password: "" } },
      });
      expect(new Set(wiring.externals().map((e) => e.key)).size).toBe(2);
    });

    it("tells the source of each requirement, and none for a default never saved", async () => {
      expect(wiring.sources("zigbee2mqtt").map((s) => [s.instances, s.external])).toEqual([
        [[], null],
        [[], null],
      ]);
      await wiring.link("zigbee2mqtt", "mqtt-broker", ["broker"]);
      type({ base_topic: "zigbee2mqtt" });
      const [broker, topic] = wiring.sources("zigbee2mqtt");
      expect(broker).toMatchObject({ instances: ["broker"], external: null });
      expect(topic).toMatchObject({ instances: [], external: expect.any(String), multiple: true });
    });

    it("keeps a secret left empty, and nothing else", () => {
      type({ mqtt_url: "mqtt://nas:1883", mqtt_username: "me", mqtt_password: "hush" });
      const { key } = wiring.externals()[0];
      const typed = { url: " mqtt://b ", username: "me", password: "" };
      expect(wiring.mergeExternal(key, typed)).toEqual({
        url: "mqtt://b",
        username: "me",
        password: "hush",
      });
      // No user any more: a password alone keeps the plugins from connecting.
      expect(wiring.mergeExternal(key, { ...typed, username: "" })).toEqual({
        url: "mqtt://b",
        username: "",
        password: "",
      });
      expect(() => wiring.externalValues("nope")).toThrow(/not used any more/);
    });

    it("carries a login nobody saw over to another address, unless one is typed", () => {
      type({ mqtt_url: "mqtt://me:s3cret@nas:1883" });
      const { key } = wiring.externals()[0];
      const url = (given: string) => wiring.mergeExternal(key, { url: given }).url;
      expect(url("mqtt://nas:1883")).toBe("mqtt://me:s3cret@nas:1883");
      expect(url("mqtts://nas2:8883")).toBe("mqtts://me:s3cret@nas2:8883");
      expect(url("mqtt://you:pw@nas2")).toBe("mqtt://you:pw@nas2");
    });

    it("lets a typed user or password win over the login the address hides", () => {
      type({ mqtt_url: "mqtt://me:s3cret@nas:1883" });
      const [{ key }] = wiring.externals();
      const shown = { url: "mqtt://nas:1883", username: "", password: "" };
      expect(wiring.mergeExternal(key, { ...shown, username: "you", password: "n:w@" })).toEqual({
        url: "mqtt://nas:1883",
        username: "you",
        password: "n:w@",
      });
      expect(wiring.mergeExternal(key, { ...shown, password: "n:w@" }).url).toBe(
        "mqtt://me:n%3Aw%40@nas:1883",
      );
      expect(wiring.mergeExternal(key, { password: "new" }).url).toBe("mqtt://me:new@nas:1883");
      expect(wiring.mergeExternal(key, shown).url).toBe("mqtt://me:s3cret@nas:1883");
    });

    it("tells every fault of a chain, the end of it first", async () => {
      z2m("house", "zigbee2mqtt", { state: "needs_attention", stateReason: "device_missing" });
      await wiring.link("zigbee2mqtt", "zigbee2mqtt", ["house"]);
      store.update("broker", { state: "stopped" });
      expect(wiring.diagnoseAll("zigbee2mqtt")).toMatchObject([
        { instanceId: "broker", action: "start" },
        { instanceId: "house", action: "choose_device" },
      ]);
      expect(wiring.diagnose("zigbee2mqtt")?.instanceId).toBe("broker");
    });
  });
});

describe("mergeList", () => {
  it.each([
    ["adds at the end", "x", [["", "a"]], "x, a"],
    ["changes in place", "a, x", [["a", "b"]], "b, x"],
    ["keeps an alias", "x, a:etage", [["a", "b"]], "x, b:etage"],
    ["recognises an aliased entry already there", "a:etage, x", [["", "a"]], "a:etage, x"],
    ["removes only its own", "x, a, ab", [["a", null]], "x, ab"],
    [
      "swaps",
      "a, b",
      [
        ["a", "b"],
        ["b", "a"],
      ],
      "b, a",
    ],
    ["adds again what was taken out by hand", "x", [["a", "a"]], "x, a"],
  ] as Array<[string, string, Array<[string, string | null]>, string]>)(
    "%s",
    (_, current, changes, expected) => {
      const given = changes.map(([before, now]) => ({ before, now }));
      expect(mergeList(current, given)).toBe(expected);
    },
  );
});

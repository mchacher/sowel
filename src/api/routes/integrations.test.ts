import { describe, it, expect, afterEach } from "vitest";
import Fastify from "fastify";
import { createLogger } from "../../core/logger.js";
import { IntegrationRegistry } from "../../integrations/integration-registry.js";
import type { IntegrationPlugin } from "../../integrations/integration-registry.js";
import { registerIntegrationRoutes } from "./integrations.js";

const logger = createLogger("silent").logger;

function plugin(over: Partial<IntegrationPlugin> = {}): IntegrationPlugin {
  return {
    id: "zigbee2mqtt",
    name: "Zigbee2MQTT",
    description: "Zigbee devices",
    icon: "Radio",
    getStatus: () => "disconnected",
    isConfigured: () => true,
    getSettingsSchema: () => [],
    start: async () => {},
    stop: async () => {},
    executeOrder: async () => {},
    ...over,
  };
}

async function list(p: IntegrationPlugin, over: Record<string, unknown> = {}) {
  const registry = new IntegrationRegistry(logger);
  registry.register(p);
  const app = Fastify({ logger: false });
  app.addHook("onRequest", async (request) => {
    request.auth = { userId: "u1", role: "admin" };
  });
  registerIntegrationRoutes(app, {
    integrationRegistry: registry,
    settingsManager: { get: () => undefined },
    deviceManager: { getAll: () => [] },
    pluginLoader: {
      getInstalled: () => [
        {
          manifest: { id: p.id, name: p.name, type: "integration", version: "1.0.0" },
          enabled: true,
          latestVersion: "1.1.0",
        },
      ],
    },
    logger,
    ...over,
  } as unknown as Parameters<typeof registerIntegrationRoutes>[1]);
  apps.push(app);
  const res = await app.inject({ method: "GET", url: "/api/v1/integrations" });
  expect(res.statusCode).toBe(200);
  return res.json()[0];
}

const apps: ReturnType<typeof Fastify>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

describe("GET /api/v1/integrations statusDetail (spec 216)", () => {
  it("relays the plugin's reason", async () => {
    const body = await list(plugin({ getStatusDetail: () => "Connection refused on host:1883." }));
    expect(body.statusDetail).toBe("Connection refused on host:1883.");
  });

  it("leaves the field out when the plugin has none", async () => {
    expect("statusDetail" in (await list(plugin()))).toBe(false);
  });
});

describe("GET /api/v1/integrations declarations (spec 243)", () => {
  it("gives how the integration is presented, and its newer version", async () => {
    const connection = { name: { en: "Zigbee", fr: "Zigbee" } };
    const body = await list(plugin(), { resolveConnection: () => connection });
    expect(body).toMatchObject({ connection, pluginVersion: "1.0.0", latestVersion: "1.1.0" });
  });

  it("leaves the block out when nothing declares one", async () => {
    expect("connection" in (await list(plugin(), { resolveConnection: () => undefined }))).toBe(
      false,
    );
  });
});

describe("GET /api/v1/integrations services (spec 243)", () => {
  const source = { capability: "mqtt-broker", optional: false, instances: [], external: null };
  const issues = [
    { instanceId: "a", state: "stopped" },
    { instanceId: "b", state: "starting" },
  ];
  const wiring = (over = {}) => ({
    serviceWiring: { sources: () => [{ ...source, ...over }], diagnoseAll: () => issues },
  });

  it("tells a required service that is missing, not an optional or a linked one", async () => {
    expect((await list(plugin(), wiring())).missing).toEqual(["mqtt-broker"]);
    expect((await list(plugin(), wiring({ optional: true }))).missing).toBeUndefined();
    expect((await list(plugin(), wiring({ instances: ["i"] }))).missing).toBeUndefined();
    expect((await list(plugin(), wiring({ external: "key" }))).missing).toBeUndefined();
  });

  it("takes devices that answer as the proof that nothing is missing", async () => {
    const device = (status: string) => ({
      deviceManager: { getAll: () => [{ integrationId: "zigbee2mqtt", status }] },
    });
    const missing = async (p: IntegrationPlugin, status: string) =>
      (await list(p, { ...wiring(), ...device(status) })).missing;
    const connected = plugin({ getStatus: () => "connected" });
    expect(await missing(connected, "online")).toBeUndefined();
    expect(await missing(connected, "offline")).toHaveLength(1);
    expect(await missing(connected, "unknown")).toHaveLength(1);
    // Devices keep their last status when the integration stops.
    expect(await missing(plugin(), "online")).toHaveLength(1);
  });

  it("gives every service at fault, and once connected those that do not come back", async () => {
    expect((await list(plugin(), wiring())).serviceIssues).toEqual(issues);
    const connected = plugin({ getStatus: () => "connected" });
    // A broker that works says nothing of the service behind it.
    expect((await list(connected, wiring())).serviceIssues).toEqual([issues[0]]);
  });
});

describe("POST /api/v1/integrations/:id/start", () => {
  async function post(p: IntegrationPlugin) {
    const registry = new IntegrationRegistry(logger);
    registry.register(p);
    const app = Fastify({ logger: false });
    app.addHook("onRequest", async (request) => {
      request.auth = { userId: "u1", role: "admin" };
    });
    registerIntegrationRoutes(app, {
      integrationRegistry: registry,
      logger,
    } as unknown as Parameters<typeof registerIntegrationRoutes>[1]);
    apps.push(app);
    return app.inject({ method: "POST", url: `/api/v1/integrations/${p.id}/start` });
  }

  it("stops the running instance before starting", async () => {
    const calls: string[] = [];
    const res = await post(
      plugin({
        stop: async () => void calls.push("stop"),
        start: async () => void calls.push("start"),
      }),
    );
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual(["stop", "start"]);
  });

  it("starts even when stop fails", async () => {
    const calls: string[] = [];
    const res = await post(
      plugin({
        stop: async () => {
          throw new Error("not running");
        },
        start: async () => void calls.push("start"),
      }),
    );
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual(["start"]);
  });
});

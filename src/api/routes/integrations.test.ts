import { describe, it, expect, afterEach } from "vitest";
import Fastify from "fastify";
import { createLogger } from "../../core/logger.js";
import { IntegrationRegistry } from "../../integrations/integration-registry.js";
import type { IntegrationPlugin, PairingControl } from "../../integrations/integration-registry.js";
import type { PairingState } from "../../shared/types.js";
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

describe("/api/v1/integrations/:id/pairing (spec 243)", () => {
  async function serve(p: IntegrationPlugin, role = "admin") {
    const registry = new IntegrationRegistry(logger);
    registry.register(p);
    const app = Fastify({ logger: false });
    app.addHook("onRequest", async (request) => {
      request.auth = { userId: "u1", role } as typeof request.auth;
    });
    registerIntegrationRoutes(app, {
      integrationRegistry: registry,
      settingsManager: { get: () => undefined },
      deviceManager: { getAll: () => [] },
      logger,
    } as unknown as Parameters<typeof registerIntegrationRoutes>[1]);
    apps.push(app);
    return (method: "GET" | "POST" | "DELETE", payload?: object, id = p.id) =>
      app.inject({ method, url: `/api/v1/integrations/${id}/pairing`, payload });
  }
  /** A network that keeps count, as a plugin would. */
  function network(over: Partial<PairingState> = {}) {
    const opened: unknown[][] = [];
    let state: PairingState = { open: false, secondsLeft: 0, joining: 0, ...over };
    const pairing: PairingControl = {
      open: async (...args) => {
        opened.push(args);
        state = { ...state, open: true, secondsLeft: args[0] };
      },
      close: async () => {
        state = { ...state, open: false };
      },
      state: () => state,
    };
    return { opened, pairing };
  }
  const connected = (over: Partial<IntegrationPlugin>) =>
    plugin({ getStatus: () => "connected", ...over });

  it("opens for as long as Zigbee allows, tells, and closes", async () => {
    const { opened, pairing } = network();
    const ask = await serve(connected({ pairing }));
    expect((await ask("POST")).json()).toEqual({ open: true, secondsLeft: 254, joining: 0 });
    expect(opened).toEqual([[254, undefined]]);
    expect((await ask("GET")).json().open).toBe(true);
    expect((await ask("DELETE")).json()).toEqual({ open: false, secondsLeft: 0, joining: 0 });
  });

  it("passes the network chosen, and lists them only when there are several", async () => {
    const two = network({ networks: ["home", "barn"] });
    const ask = await serve(connected({ pairing: two.pairing }));
    expect((await ask("POST", { seconds: 60, network: "barn" })).json().networks).toEqual([
      "home",
      "barn",
    ]);
    expect(two.opened).toEqual([[60, "barn"]]);
    const one = await serve(connected({ pairing: network({ networks: ["home"] }).pairing }));
    expect("networks" in (await one("GET")).json()).toBe(false);
  });

  it("refuses a time the network could not hold", async () => {
    const ask = await serve(connected({ pairing: network().pairing }));
    expect((await ask("POST", { seconds: 255 })).statusCode).toBe(400);
    expect((await ask("POST", { seconds: 0 })).statusCode).toBe(400);
  });

  it("says what is in the way", async () => {
    const { pairing } = network();
    const cannot = await (await serve(connected({})))("POST");
    expect([cannot.statusCode, cannot.json().code]).toEqual([400, "pairing_unsupported"]);
    const down = await (await serve(plugin({ pairing })))("POST");
    expect([down.statusCode, down.json().code]).toEqual([409, "not_connected"]);
    const broken = { ...pairing, open: async () => Promise.reject(new Error("no answer")) };
    const failed = await (await serve(connected({ pairing: broken })))("POST");
    expect([failed.statusCode, failed.json()]).toEqual([
      502,
      { error: "no answer", code: "pairing_failed" },
    ]);
    expect((await (await serve(connected({})))("GET", undefined, "ghost")).statusCode).toBe(404);
  });

  it("is for administrators", async () => {
    const { opened, pairing } = network();
    const ask = await serve(connected({ pairing }), "standard");
    for (const method of ["GET", "POST", "DELETE"] as const) {
      expect((await ask(method)).statusCode).toBe(403);
    }
    expect(opened).toEqual([]);
  });

  it("keeps nonsense from a plugin off the page", async () => {
    const odd = { open: 1, secondsLeft: Number.NaN, joining: -2, networks: "x" };
    const pairing = { ...network().pairing, state: () => odd as unknown as PairingState };
    expect((await (await serve(connected({ pairing })))("GET")).json()).toEqual({
      open: false,
      secondsLeft: 0,
      joining: 0,
    });
  });

  it("is announced in the list, like reading the list again", async () => {
    const able = await list(connected({ pairing: network().pairing, refresh: async () => {} }));
    expect(able).toMatchObject({ supportsPairing: true, supportsRefresh: true });
    const not = await list(connected({}));
    expect("supportsPairing" in not || "supportsRefresh" in not).toBe(false);
  });
});

import { describe, it, expect } from "vitest";
import Fastify from "fastify";
import { registerHistoryRoutes } from "./history.js";
import { createLogger } from "../../core/logger.js";
import type { HistoryWriter } from "../../history/history-writer.js";
import type { InfluxClient } from "../../core/influx-client.js";
import type { EquipmentManager } from "../../equipments/equipment-manager.js";
import type { EventBus } from "../../core/event-bus.js";

// Spec 231 — the zone route of the room history sheet.

const logger = createLogger("silent").logger;

async function makeApp(opts: { connected: boolean; equipments?: unknown[]; known?: boolean }) {
  const app = Fastify();
  const equipmentManager = {
    getById: () => (opts.known ? ({ id: "eq1" } as never) : null),
    getAllWithDetails: () => opts.equipments ?? [],
    getDataBindingsWithValues: () => [],
  } as unknown as EquipmentManager;
  const influxClient = {
    isConnected: () => opts.connected,
    getConfig: () => ({ org: "o", bucket: "sowel" }),
    getClient: () => ({ getQueryApi: () => ({}) }),
  } as unknown as InfluxClient;
  registerHistoryRoutes(app, {
    historyWriter: {} as HistoryWriter,
    influxClient,
    equipmentManager,
    eventBus: {} as EventBus,
    zoneManager: {
      getById: (id: string) => (id === "z1" ? ({ id } as never) : null),
      getDescendantIds: (id: string) => (id === "z1" ? ["z1", "z1-child"] : [id]),
    },
    sunlightManager: { getNights: () => [] },
    logger,
  });
  await app.ready();
  return app;
}

describe("GET /api/v1/history/zone/:zoneId", () => {
  it("answers 404 for an unknown zone", async () => {
    const app = await makeApp({ connected: true });
    const res = await app.inject({ method: "GET", url: "/api/v1/history/zone/nope" });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("Zone not found");
  });

  it("answers 400 for a window longer than 7 days", async () => {
    const app = await makeApp({ connected: true });
    const res = await app.inject({ method: "GET", url: "/api/v1/history/zone/z1?from=-8d" });
    expect(res.statusCode).toBe(400);
  });

  it("answers 200 with no series when InfluxDB is disconnected", async () => {
    const app = await makeApp({ connected: false });
    const res = await app.inject({ method: "GET", url: "/api/v1/history/zone/z1" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ zoneId: "z1", series: [], nights: [], offline: [] });
  });

  it("reads the equipments of the zone's sub-zones (spec 235)", async () => {
    const pir = {
      id: "eq-pir",
      name: "PIR chambre",
      zoneId: "z1-child",
      type: "sensor",
      enabled: true,
      status: "offline",
      dataBindings: [
        { id: "b1", alias: "occupancy", category: "motion", type: "boolean", historize: 0 },
      ],
      orderBindings: [],
    };
    const app = await makeApp({ connected: true, equipments: [pir] });
    const res = await app.inject({ method: "GET", url: "/api/v1/history/zone/z1" });
    expect(res.statusCode).toBe(200);
    expect(res.json().offline).toEqual(["PIR chambre"]);
  });

  it("is not caught by /:equipmentId/:alias", async () => {
    const app = await makeApp({ connected: true });
    const res = await app.inject({ method: "GET", url: "/api/v1/history/zone/z1" });
    // The equipment route would answer 404 "Equipment not found"
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ zoneId: "z1", resolution: "raw" });
  });
});

describe("GET /api/v1/history/:equipmentId/:alias — date validation", () => {
  it.each(["from=garbage", "from=-5x", "to=not-a-date"])("answers 400 for %s", async (q) => {
    const app = await makeApp({ connected: true, known: true });
    const res = await app.inject({ method: "GET", url: `/api/v1/history/eq1/power?${q}` });
    expect(res.statusCode).toBe(400);
  });
});

describe("GET /api/v1/history/sparkline/zone/:zoneId/:category", () => {
  it("answers 404 for an unknown zone", async () => {
    const app = await makeApp({ connected: true });
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/history/sparkline/zone/nope/power",
    });
    expect(res.statusCode).toBe(404);
  });
});

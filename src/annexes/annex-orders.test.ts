import { describe, it, expect, afterEach, beforeEach } from "vitest";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import type Database from "better-sqlite3";
import { createLogger } from "../core/logger.js";
import { EventBus } from "../core/event-bus.js";
import { SettingsManager } from "../core/settings-manager.js";
import { ZoneManager } from "../zones/zone-manager.js";
import { ZoneAggregator } from "../zones/zone-aggregator.js";
import { DeviceManager } from "../devices/device-manager.js";
import { EquipmentManager, EquipmentError } from "../equipments/equipment-manager.js";
import { OrderConfirmationTracker } from "../equipments/order-confirmation-tracker.js";
import { TimedActionManager } from "../equipments/timed-action-manager.js";
import { ModeManager } from "../modes/mode-manager.js";
import { RecipeManager } from "../recipes/engine/recipe-manager.js";
import type { SunlightManager } from "../zones/sunlight-manager.js";
import type { IntegrationPlugin } from "../integrations/integration-registry.js";
import { createMigratedTestDb } from "../test-helpers/migrations.js";
import { ROOT_ZONE_ID } from "../shared/constants.js";
import { ANNEX_UNREACHABLE } from "../shared/annex-ownership.js";
import type { Device, EngineEvent } from "../shared/types.js";
import type { RecipeContext } from "../recipes/engine/recipe.js";
import { registerEquipmentRoutes } from "../api/routes/equipments.js";
import { registerZoneRoutes } from "../api/routes/zones.js";
import { AnnexClient, ORDER_NO_ANSWER, ORDER_NOT_SENT, type AnnexTimings } from "./annex-client.js";
import { AnnexManager, type AnnexClientFactory } from "./annex-manager.js";
import { AnnexMirror, type MirrorTimings } from "./annex-mirror.js";
import { createSoliteIntegration } from "./solite-integration.js";
import {
  BOX_ORDER_ANSWERS,
  FakeBox,
  RECORDED_IDS,
  SAFE_MODE_ANSWER,
  recordedAnnex,
} from "./test/fake-box.js";

// Spec 230, slice C — orders on an annex's equipments go to the box (FR11),
// against the fake box. Every caller comes through EquipmentManager.runOrder:
// the equipment route, zone orders, recipes, modes, timed actions.

const silentLogger = createLogger("silent").logger;
let timings: Partial<AnnexTimings>;
const MIRROR_FAST: Partial<MirrorTimings> = { debounceMs: 120, retryMs: 250, offlineAfterMs: 500 };

const clients: AnnexClientFactory = (row, hooks) =>
  new AnnexClient({
    annexId: row.id,
    address: row.address,
    token: row.token,
    logger: silentLogger,
    topics: ["system", "devices", "zones", "equipments"],
    timings,
    ...hooks,
  });

async function waitFor(check: () => boolean, ms = 4000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let db: Database.Database;
let bus: EventBus;
let events: EngineEvent[];
let zones: ZoneManager;
let devices: DeviceManager;
let equipments: EquipmentManager;
let aggregator: ZoneAggregator;
let mirror: AnnexMirror;
let manager: AnnexManager;
let box: FakeBox;
let tracker: OrderConfirmationTracker;
/** Orders a Sowel-local integration received: `deviceName key value`. */
let localOrders: string[];

beforeEach(async () => {
  timings = {
    reconnectMs: 150,
    silenceMs: 3000,
    requestTimeoutMs: 400,
    busyRetryMs: 50,
    orderTimeoutMs: 1500,
  };
  db = createMigratedTestDb();
  bus = new EventBus(silentLogger);
  events = [];
  bus.on((e) => events.push(e));
  zones = new ZoneManager(db, bus, silentLogger);
  zones.ensureRootZone();
  devices = new DeviceManager(db, bus, silentLogger);
  localOrders = [];
  const local: Pick<IntegrationPlugin, "getStatus" | "executeOrder"> = {
    getStatus: () => "connected",
    executeOrder: async (device: Device, key: string, value: unknown) => {
      localOrders.push(`${device.name} ${key} ${String(value)}`);
    },
  };
  // eslint-disable-next-line prefer-const -- the registry reads the manager built below
  let solite: IntegrationPlugin;
  const registry = {
    getById: (id: string) => (id === "solite" ? solite : local),
    dispatchOrder: async (id: string, device: Device, key: string, value: unknown) => {
      if (id === "solite") return solite.executeOrder(device, key, value);
      return local.executeOrder(device, key, value);
    },
    noteUnreachable: () => undefined,
  };
  equipments = new EquipmentManager(db, bus, registry as never, devices, silentLogger);
  aggregator = new ZoneAggregator(zones, equipments, bus, silentLogger);
  mirror = new AnnexMirror({
    db,
    eventBus: bus,
    deviceManager: devices,
    deviceWriter: devices.takeMirrorWriter(),
    zoneWriter: zones.takeMirrorWriter(),
    equipmentWriter: equipments.takeMirrorWriter(),
    logger: silentLogger,
    getClient: (id) => manager.getClient(id),
    getAnnex: (id) => manager.getById(id),
    timings: MIRROR_FAST,
  });
  manager = new AnnexManager(db, bus, new SettingsManager(db), zones, silentLogger, {
    makeClient: clients,
    mirror,
  });
  solite = createSoliteIntegration(manager);
  equipments.setAnnexOrderDispatcher(manager);
  tracker = new OrderConfirmationTracker(bus, equipments, devices, registry as never, silentLogger);
  tracker.init();
  manager.start();
  box = new FakeBox();
  box.snapshot = recordedAnnex();
  await box.start();
});

afterEach(async () => {
  tracker.destroy();
  manager.stop();
  aggregator.destroy();
  equipments.destroy();
  await box.stop();
  db.close();
});

/** Attaches the box and waits for its first reconcile. */
async function attach(parentZoneId = ROOT_ZONE_ID): Promise<string> {
  const { annex } = await manager.attach({
    address: box.address,
    code: box.code,
    name: "Garage",
    parentZoneId,
  });
  await waitFor(() => manager.getById(annex.id)?.zoneId != null);
  await waitFor(() => equipments.getAll().filter((e) => e.annexId).length > 0);
  await settle();
  return annex.id;
}

/** Waits until no request has reached the box for a while. */
async function settle(ms = 300): Promise<void> {
  let last = box.requests.length;
  for (;;) {
    await sleep(ms);
    if (box.requests.length === last) return;
    last = box.requests.length;
  }
}

const sowelIdOf = (remoteId: string) =>
  (
    db.prepare("SELECT id FROM equipments WHERE annex_remote_id = ?").get(remoteId) as
      { id: string } | undefined
  )?.id;

const outcomes = (equipmentId: string) =>
  events.filter(
    (e) =>
      (e.type === "equipment.order.executed" || e.type === "equipment.order.failed") &&
      e.equipmentId === equipmentId,
  );

/** A Sowel-local light in `zoneId`, on a device of the local integration. */
function localLight(zoneId: string, name = "Plafonnier"): string {
  const deviceId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO devices (id, mqtt_base_topic, mqtt_name, name, source, status, integration_id, source_device_id)
     VALUES (?, ?, ?, ?, 'zigbee2mqtt', 'online', 'zigbee2mqtt', ?)`,
  ).run(deviceId, `z2m/${name}`, name, name, name);
  const orderId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO device_orders (id, device_id, key, type, category, enum_values)
     VALUES (?, ?, 'state', 'enum', 'toggle_power', '["ON","OFF"]')`,
  ).run(orderId, deviceId);
  const eq = equipments.create({ name, type: "light_onoff", zoneId });
  equipments.addOrderBinding(eq.id, orderId, "state");
  return eq.id;
}

async function withRoutes<T>(fn: (app: FastifyInstance) => Promise<T>): Promise<T> {
  const app = Fastify({ logger: false });
  app.addHook("onRequest", async (request: FastifyRequest) => {
    (request as unknown as { auth: unknown }).auth = { userId: "u", role: "admin" };
  });
  registerEquipmentRoutes(app, { equipmentManager: equipments, logger: silentLogger });
  registerZoneRoutes(app, {
    zoneManager: zones,
    zoneAggregator: aggregator,
    equipmentManager: equipments,
    logger: silentLogger,
  });
  await app.ready();
  try {
    return await fn(app);
  } finally {
    await app.close();
  }
}

describe("an order on an annex's equipment", () => {
  it("goes to the box's equipment with the alias and the value as received, and its state follows", async () => {
    const annexId = await attach();
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
    box.onOrderAccepted = (order) =>
      box.pushEvents([
        {
          type: "device.data.updated",
          deviceId: RECORDED_IDS.lampDevice,
          key: "state",
          value: order.value === "ON",
          timestamp: new Date().toISOString(),
        },
      ]);

    const res = await withRoutes((app) =>
      app.inject({
        method: "POST",
        url: `/api/v1/equipments/${lamp}/orders/state`,
        payload: { value: "ON" },
      }),
    );

    expect(res.statusCode).toBe(200);
    expect(box.orders).toEqual([
      expect.objectContaining({
        equipmentId: RECORDED_IDS.lamp,
        alias: "state",
        value: "ON",
        body: { value: "ON" },
      }),
    ]);
    expect(outcomes(lamp)).toEqual([
      expect.objectContaining({
        type: "equipment.order.executed",
        orderAlias: "state",
        value: "ON",
        source: { kind: "manual", userId: "u" },
      }),
    ]);
    // Nothing went to the annex's devices through the `solite` integration.
    expect(events.some((e) => e.type === "equipment.order.failed")).toBe(false);
    // The new value comes back by the stream.
    await waitFor(
      () =>
        equipments.getDataBindingsWithValues(lamp).find((b) => b.alias === "state")?.value === true,
    );
    expect(manager.getById(annexId)?.status).toBe("connected");
  });

  it("skips every local step: inversion, VMC decomposition, the binding lookup, the shape check", async () => {
    const snapshot = recordedAnnex();
    const shutter = snapshot.equipments.find((e) => e.name === "Volet garage")!;
    shutter.invertDirection = true;
    snapshot.equipments.push({
      id: "11111111-2222-4333-8444-555555555555",
      name: "VMC",
      zoneId: RECORDED_IDS.garage,
      type: "vmc",
      enabled: true,
      createdAt: "2026-12-03T00:05:22.279Z",
      updatedAt: "2026-12-03T00:05:22.279Z",
      dataBindings: [],
      orderBindings: [],
    });
    box.snapshot = snapshot;
    await attach();
    const shutterId = sowelIdOf(shutter.id as string)!;
    expect(equipments.getById(shutterId)?.invertDirection).toBe(true);
    const vmc = sowelIdOf("11111111-2222-4333-8444-555555555555")!;
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;

    await equipments.executeOrder(shutterId, "state", "OPEN");
    await equipments.executeOrder(vmc, "speed", "V2");
    await equipments.executeOrder(lamp, "flash", 3);
    await equipments.executeOrder(lamp, "state", { state: "ON", on_time: 600 });

    expect(box.orders.map((o) => [o.equipmentId, o.alias, o.value])).toEqual([
      [shutter.id, "state", "OPEN"],
      ["11111111-2222-4333-8444-555555555555", "speed", "V2"],
      [RECORDED_IDS.lamp, "flash", 3],
      [RECORDED_IDS.lamp, "state", { state: "ON", on_time: 600 }],
    ]);
    expect(localOrders).toEqual([]);
  });

  it("is accepted by validateOrderValue whatever its value", async () => {
    await attach();
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
    expect(() => equipments.validateOrderValue(lamp, "state", { anything: [1, 2] })).not.toThrow();
    expect(() => equipments.validateOrderValue(lamp, "nope", 42)).not.toThrow();
  });

  it.each([
    [BOX_ORDER_ANSWERS.invalidValue("state"), "Invalid value for state"],
    [BOX_ORDER_ANSWERS.disabled, "Equipment is disabled"],
    [BOX_ORDER_ANSWERS.aliasNotFound("nope"), "Order alias not found: nope"],
    [BOX_ORDER_ANSWERS.noAnswer, "device did not answer"],
    [SAFE_MODE_ANSWER, "Safe mode: the engine is stopped"],
  ])("a refusal %j fails with the box's text, the route's 502, no retry", async (answer, text) => {
    await attach();
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
    box.orderAnswers.push(answer);

    const res = await withRoutes((app) =>
      app.inject({
        method: "POST",
        url: `/api/v1/equipments/${lamp}/orders/state`,
        payload: { value: true },
      }),
    );

    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({ error: text });
    expect(box.orders).toHaveLength(1);
    expect(outcomes(lamp)).toEqual([
      expect.objectContaining({ type: "equipment.order.failed", error: text, value: true }),
    ]);
    await sleep(700);
    expect(box.orders).toHaveLength(1);
  });

  it("a box in safe mode refuses every order with its text", async () => {
    await attach();
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
    box.safeMode = true;
    const result = await equipments.executeOrder(lamp, "state", true);
    expect(result).toEqual({ success: false, error: "Safe mode: the engine is stopped" });
  });

  it("an order whose connection is refused is Annex unreachable, not 'no answer': nothing left Sowel", async () => {
    // Review fix 4: the box's port closed under the link (a box switched off
    // at that instant). Whether the socket's close or the order comes first,
    // the outcome is the same: 503 `Annex unreachable`, nothing sent.
    const annexId = await attach();
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
    const stopped = box.stop();
    const order = equipments.executeOrder(lamp, "state", true);
    await stopped;
    await expect(order).rejects.toMatchObject({ message: ANNEX_UNREACHABLE, status: 503 });
    expect(box.orders).toEqual([]);
    expect(outcomes(lamp)).toEqual([
      expect.objectContaining({ type: "equipment.order.failed", error: ANNEX_UNREACHABLE }),
    ]);
    expect(manager.getById(annexId)?.status).toBe("unreachable");
    await box.start();
    await waitFor(() => manager.getById(annexId)?.status === "connected");
    expect(box.orders).toEqual([]);
  });

  it("an order the box cut after it was written is 'no answer', the link kept", async () => {
    const annexId = await attach();
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
    box.resetNext = 1;
    const result = await equipments.executeOrder(lamp, "state", true);
    expect(result).toEqual({ success: false, error: ORDER_NO_ANSWER, noAnswer: true });
    expect(manager.getById(annexId)?.status).toBe("connected");
  });

  it("is sent again once, 500 ms later, when the box answers Busy", async () => {
    await attach();
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
    box.orderAnswers.push(BOX_ORDER_ANSWERS.busy);

    const result = await equipments.executeOrder(lamp, "state", true);

    expect(result).toEqual({ success: true });
    expect(box.orders).toHaveLength(2);
    const gap = box.orders[1].at - box.orders[0].at;
    expect(gap).toBeGreaterThanOrEqual(450);
    expect(gap).toBeLessThan(1500);
    expect(outcomes(lamp)).toEqual([expect.objectContaining({ type: "equipment.order.executed" })]);
  });

  it("fails after a second Busy, without a third send", async () => {
    await attach();
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
    box.orderAnswers.push(
      { status: 503, body: { error: "Busy" } },
      { status: 503, body: { error: "Busy" } },
    );

    const result = await equipments.executeOrder(lamp, "state", true);

    expect(result).toEqual({ success: false, error: "Busy" });
    expect(box.orders).toHaveLength(2);
  });

  it("fails at once with Annex unreachable while the link is down, and nothing is sent on return", async () => {
    const annexId = await attach();
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
    await box.stop();
    await waitFor(() => manager.getById(annexId)?.status === "unreachable");

    const started = Date.now();
    await expect(equipments.executeOrder(lamp, "state", true)).rejects.toMatchObject({
      message: ANNEX_UNREACHABLE,
      status: 503,
    });
    expect(Date.now() - started).toBeLessThan(100);
    const res = await withRoutes((app) =>
      app.inject({
        method: "POST",
        url: `/api/v1/equipments/${lamp}/orders/state`,
        payload: { value: true },
      }),
    );
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: ANNEX_UNREACHABLE });
    expect(outcomes(lamp)).toEqual([
      expect.objectContaining({ type: "equipment.order.failed", error: ANNEX_UNREACHABLE }),
      expect.objectContaining({ type: "equipment.order.failed", error: ANNEX_UNREACHABLE }),
    ]);

    await box.start();
    await waitFor(() => manager.getById(annexId)?.status === "connected");
    // The `solite` integration connected again, and the lamp's device online.
    bus.emit({ type: "system.integration.connected", integrationId: "solite" });
    await settle();
    expect(box.orders).toEqual([]);
  });

  it("queued when the link drops, it is not sent on the next link", async () => {
    const annexId = await attach();
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
    // The first order holds the queue while the link drops.
    box.orderAnswers.push({ status: 200, body: { success: true }, delayMs: 400 });

    const first = equipments.executeOrder(lamp, "state", true);
    await waitFor(() => box.orders.length === 1);
    const second = equipments.executeOrder(lamp, "state", false);
    box.closeAll(1001, "going away");

    await expect(first).resolves.toEqual({ success: true });
    await expect(second).rejects.toMatchObject({ message: ANNEX_UNREACHABLE });
    await waitFor(() => manager.getById(annexId)?.status === "connected");
    await settle();
    expect(box.orders.map((o) => o.value)).toEqual([true]);
  });

  it("is not sent again after a Busy when the link dropped meanwhile", async () => {
    const annexId = await attach();
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
    box.orderAnswers.push({ status: 503, body: { error: "Busy" } });

    const order = equipments.executeOrder(lamp, "state", true);
    await waitFor(() => box.orders.length === 1);
    box.closeAll(1001, "going away");

    await expect(order).rejects.toMatchObject({ message: ANNEX_UNREACHABLE, status: 503 });
    await waitFor(() => manager.getById(annexId)?.status === "connected");
    await settle();
    expect(box.orders).toHaveLength(1);
  });

  it("sent and not answered in time: fails with its fate unknown, and keeps the link", async () => {
    timings.orderTimeoutMs = 300;
    const annexId = await attach();
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
    box.orderAnswers.push({ status: 200, body: { success: true }, delayMs: 800 });
    const statuses: string[] = [];
    bus.on((e) => {
      if (e.type === "annex.status.changed") statuses.push(e.status);
    });

    const result = await equipments.executeOrder(lamp, "state", true);

    expect(result).toEqual({ success: false, error: ORDER_NO_ANSWER, noAnswer: true });
    await sleep(600);
    expect(statuses).toEqual([]);
    expect(manager.getById(annexId)?.status).toBe("connected");
    // The next order goes out on the same link.
    expect(await equipments.executeOrder(lamp, "state", false)).toEqual({ success: true });
  });

  it("sends five orders one at a time, in the order they came", async () => {
    await attach();
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
    for (let i = 0; i < 5; i++) {
      box.orderAnswers.push({ status: 200, body: { success: true }, delayMs: 40 });
    }
    box.maxConcurrent = 0;

    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((n) => equipments.executeOrder(lamp, "brightness", n)),
    );

    expect(results.every((r) => r.success)).toBe(true);
    expect(box.orders.map((o) => o.value)).toEqual([1, 2, 3, 4, 5]);
    expect(box.maxConcurrent).toBe(1);
  });

  it("is failed, and never sent, when its turn does not come in time", async () => {
    timings.orderQueueLimitMs = 300;
    await attach();
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
    box.orderAnswers.push({ status: 200, body: { success: true }, delayMs: 700 });

    const first = equipments.executeOrder(lamp, "state", true);
    await waitFor(() => box.orders.length === 1);
    const started = Date.now();
    const second = await equipments.executeOrder(lamp, "state", false);

    expect(second).toEqual({ success: false, error: ORDER_NOT_SENT });
    expect(Date.now() - started).toBeLessThan(600);
    // The first was already sent when the limit passed: its answer counts.
    expect(await first).toEqual({ success: true });
    await settle();
    expect(box.orders.map((o) => o.value)).toEqual([true]);
  });
});

describe("every caller reaches the box", () => {
  it("a zone order on the parent zone switches Sowel's lights and the annex's", async () => {
    const parent = zones.create({ name: "Dehors", parentId: ROOT_ZONE_ID }).id;
    const plafonnier = localLight(parent);
    await attach(parent);

    const res = await withRoutes((app) =>
      app.inject({ method: "POST", url: `/api/v1/zones/${parent}/orders/allLightsOn` }),
    );

    expect(res.json()).toEqual({ executed: 2, errors: 0 });
    expect(localOrders).toEqual(["Plafonnier state ON"]);
    expect(box.orders.map((o) => [o.equipmentId, o.alias, o.value])).toEqual([
      [RECORDED_IDS.lamp, "state", "ON"],
    ]);
    expect(outcomes(plafonnier)).toHaveLength(1);
  });

  it("a zone order counts an unreachable annex's light as an error", async () => {
    const parent = zones.create({ name: "Dehors", parentId: ROOT_ZONE_ID }).id;
    localLight(parent);
    const annexId = await attach(parent);
    await box.stop();
    await waitFor(() => manager.getById(annexId)?.status === "unreachable");

    const result = await equipments.executeZoneOrder(
      zones.getDescendantIds(parent),
      "allLightsOff",
    );

    expect(result).toEqual({ executed: 1, errors: 1 });
    expect(localOrders).toEqual(["Plafonnier state OFF"]);
  });

  it("a recipe's dispatchOrder", async () => {
    await attach();
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
    const sunlight = {
      getSunlightData: () => ({ sunrise: "07:30", sunset: "21:00", isDaylight: true }),
    } as unknown as SunlightManager;
    const recipes = new RecipeManager(
      db,
      bus,
      equipments,
      zones,
      aggregator,
      sunlight,
      null,
      silentLogger,
    );
    let ctx: RecipeContext | null = null;
    recipes.registerExternal({
      id: "motion-light",
      name: "Motion light",
      description: "",
      slots: [{ id: "light", name: "Light", description: "", type: "equipment", required: true }],
      validate: () => {},
      createInstance: (_params, c) => {
        ctx = c;
        return { stop: () => {} };
      },
    });
    const instance = recipes.createInstance("motion-light", { light: lamp });
    try {
      await ctx!.dispatchOrder(lamp, "state", true);
      expect(box.orders.map((o) => [o.equipmentId, o.alias, o.value])).toEqual([
        [RECORDED_IDS.lamp, "state", true],
      ]);
      expect(outcomes(lamp)[0]).toMatchObject({
        type: "equipment.order.executed",
        source: expect.objectContaining({ kind: "recipe", instanceId: instance.id }),
      });
    } finally {
      recipes.stopAll();
    }
  });

  it("a mode's impact", async () => {
    await attach();
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
    const recipes = { enableInstance() {}, disableInstance() {}, updateInstanceParams() {} };
    const modes = new ModeManager(db, bus, equipments, recipes as never, silentLogger);
    const night = modes.createMode("Night");
    modes.setZoneImpact(night.id, ROOT_ZONE_ID, [
      { type: "order", equipmentId: lamp, orderAlias: "state", value: false },
    ]);

    modes.activateMode(night.id);

    await waitFor(() => box.orders.length === 1);
    expect(box.orders[0]).toMatchObject({ equipmentId: RECORDED_IDS.lamp, value: false });
    await waitFor(() => outcomes(lamp).length === 1);
    expect(outcomes(lamp)[0]).toMatchObject({ source: expect.objectContaining({ kind: "mode" }) });
  });

  it("a timed action, armed then reverted", async () => {
    await attach();
    const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
    const timed = new TimedActionManager(
      db,
      bus,
      equipments,
      devices,
      { getById: () => undefined },
      silentLogger,
    );
    timed.start();
    try {
      await timed.arm(lamp, {
        alias: "state",
        value: true,
        revertValue: false,
        durationMs: 60_000,
      });
      expect(box.orders.map((o) => o.value)).toEqual([true]);
      await timed.revertNow(lamp, "test");
      expect(box.orders.map((o) => o.value)).toEqual([true, false]);
    } finally {
      timed.stop();
    }
  });
});

describe("orders on local equipments", () => {
  it("still go to their integration, never to an annex", async () => {
    await attach();
    const zone = zones.create({ name: "Salon", parentId: ROOT_ZONE_ID }).id;
    const plafonnier = localLight(zone);

    const result = await equipments.executeOrder(plafonnier, "state", "on");

    expect(result).toEqual({ success: true });
    // The local path resolves the enum ("on" -> "ON"); nothing reached the box.
    expect(localOrders).toEqual(["Plafonnier state ON"]);
    expect(box.orders).toEqual([]);
  });

  it("an order without the dispatcher fails as unreachable, never through the devices", async () => {
    const bare = new EquipmentManager(
      db,
      bus,
      { getById: () => undefined } as never,
      devices,
      silentLogger,
    );
    try {
      await attach();
      const lamp = sowelIdOf(RECORDED_IDS.lamp)!;
      await expect(bare.executeOrder(lamp, "state", true)).rejects.toBeInstanceOf(EquipmentError);
      expect(box.orders).toEqual([]);
    } finally {
      bare.destroy();
    }
  });
});

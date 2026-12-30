import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import Database from "better-sqlite3";
import { EquipmentManager, EquipmentError } from "./equipment-manager.js";
import { RETRY_CHANNEL } from "./order-repeat.js";
import { BUDGET_FLOOR_MS, BUDGET_LEARNING_MS } from "../shared/reading-freshness.js";
import { applyMigrations } from "../test-helpers/migrations.js";
import { DeviceManager } from "../devices/device-manager.js";
import { ZoneManager } from "../zones/zone-manager.js";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import type { DataCategory, EngineEvent, EquipmentType } from "../shared/types.js";

function createTestDb(): Database.Database {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  applyMigrations(db);
  return db;
}

const logger = createLogger("silent").logger;

// Helper to seed a device with data and orders
function seedDevice(
  db: Database.Database,
  opts: {
    deviceId?: string;
    name?: string;
    dataKeys?: {
      id?: string;
      key: string;
      type?: string;
      category?: string;
      value?: string;
      enumValues?: string[];
    }[];
    orderKeys?: {
      id?: string;
      key: string;
      type?: string;
      category?: string;
      enumValues?: string[];
      valueOn?: string | number | boolean;
      valueOff?: string | number | boolean;
    }[];
  } = {},
) {
  const deviceId = opts.deviceId ?? crypto.randomUUID();
  const name = opts.name ?? "Test Device";
  db.prepare(
    `INSERT INTO devices (id, mqtt_base_topic, mqtt_name, name, source, status, integration_id, source_device_id)
     VALUES (?, ?, ?, ?, 'zigbee2mqtt', 'online', 'zigbee2mqtt', ?)`,
  ).run(deviceId, `z2m/${name}`, name, name, name);

  const dataIds: string[] = [];
  for (const d of opts.dataKeys ?? []) {
    const id = d.id ?? crypto.randomUUID();
    db.prepare(
      `INSERT INTO device_data (id, device_id, key, type, category, value, enum_values)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      deviceId,
      d.key,
      d.type ?? "boolean",
      d.category ?? "generic",
      d.value ?? null,
      d.enumValues ? JSON.stringify(d.enumValues) : null,
    );
    dataIds.push(id);
  }

  const orderIds: string[] = [];
  for (const o of opts.orderKeys ?? []) {
    const id = o.id ?? crypto.randomUUID();
    db.prepare(
      `INSERT INTO device_orders (id, device_id, key, type, category, enum_values, value_on, value_off)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      deviceId,
      o.key,
      o.type ?? "boolean",
      o.category ?? null,
      o.enumValues ? JSON.stringify(o.enumValues) : null,
      o.valueOn !== undefined ? JSON.stringify(o.valueOn) : null,
      o.valueOff !== undefined ? JSON.stringify(o.valueOff) : null,
    );
    orderIds.push(id);
  }

  return { deviceId, dataIds, orderIds };
}

describe("EquipmentManager", () => {
  let db: Database.Database;
  let eventBus: EventBus;
  let zoneManager: ZoneManager;
  let manager: EquipmentManager;
  let events: EngineEvent[];
  let mockPublished: { topic: string; payload: string }[];
  let deviceManager: DeviceManager;
  // Connection status the mock integration reports (test hook for #702).
  let pluginStatus: "connected" | "disconnected";
  // What the mock plugin declares polling at, or null for a streaming plugin
  // (test hook for the spec 175 freshness budget).
  let pluginPollingInfo: { lastPollAt: string; intervalMs: number } | null;
  // Order keys whose dispatch should throw (test hook for failure paths).
  let failOrderKeys: Set<string>;
  // Order keys whose dispatch throws exactly once, then recovers (transient
  // failure hook for the retry path). The key is removed on the first throw.
  let failOnceOrderKeys: Set<string>;

  beforeEach(() => {
    db = createTestDb();
    eventBus = new EventBus(logger);
    zoneManager = new ZoneManager(db, eventBus, logger);
    mockPublished = [];
    pluginStatus = "connected";
    pluginPollingInfo = null;
    failOrderKeys = new Set();
    failOnceOrderKeys = new Set();
    deviceManager = new DeviceManager(db, eventBus, logger);
    const mockPlugin = {
      id: "zigbee2mqtt",
      getStatus: () => pluginStatus,
      getPollingInfo: () => pluginPollingInfo,
      executeOrder: async (_device: any, orderKey: string, value: unknown) => {
        if (failOnceOrderKeys.delete(orderKey)) {
          throw new Error(`transient dispatch failure for ${orderKey}`);
        }
        if (failOrderKeys.has(orderKey)) throw new Error(`dispatch failed for ${orderKey}`);
        mockPublished.push({
          topic: `z2m/${_device.name}/set`,
          payload: JSON.stringify({ [orderKey]: value }),
        });
      },
    };
    const mockIntegrationRegistry = {
      getById: () => mockPlugin,
      dispatchOrder: async (
        _integrationId: string,
        device: any,
        orderKey: string,
        value: unknown,
      ) => {
        await mockPlugin.executeOrder(device, orderKey, value);
      },
    };
    manager = new EquipmentManager(
      db,
      eventBus,
      mockIntegrationRegistry as any,
      deviceManager,
      logger,
    );
    events = [];
    eventBus.on((event) => events.push(event));
  });

  afterEach(() => {
    db.close();
  });

  // ============================================================
  // Freshness budget on the payload (spec 175)
  // ============================================================

  describe("a device in measures only (spec 263)", () => {
    const seedTv = () =>
      seedDevice(db, {
        name: "TV",
        dataKeys: [{ key: "volume", type: "number" }],
        orderKeys: [{ key: "mute", category: "toggle_mute" }],
      });
    const seedPlug = () =>
      seedDevice(db, {
        name: "Plug",
        dataKeys: [
          { key: "state", category: "on_off_state" },
          { key: "power", type: "number", category: "power" },
        ],
        orderKeys: [{ key: "state", category: "toggle_power" }],
      });
    const zoneId = () => zoneManager.create({ name: "Salon" }).id;
    const createTv = (deviceIds: string[]) =>
      manager.createWithAutoBindings({
        name: "TV",
        type: "media_player",
        zoneId: zoneId(),
        deviceIds,
      });

    it.each([false, true])("gives a TV its readings and no command (plug first: %s)", (first) => {
      const tv = seedTv();
      const plug = seedPlug();
      manager.setDeviceMeasuresOnly(plug.deviceId, true);
      const eq = createTv(first ? [plug.deviceId, tv.deviceId] : [tv.deviceId, plug.deviceId]);
      // Not the plug's `state`: a TV reads its own on/off (spec 264).
      expect(eq.dataBindings.map((b) => b.key).sort()).toEqual(["power", "volume"]);
      expect(eq.orderBindings.map((b) => b.key)).toEqual(["mute"]);
    });

    it("binds the command as before while it is off", () => {
      const eq = createTv([seedTv().deviceId, seedPlug().deviceId]);
      expect(eq.orderBindings.map((b) => b.key).sort()).toEqual(["mute", "state"]);
    });

    it("refuses a command bound by hand, until it is turned off", () => {
      const plug = seedPlug();
      const eq = manager.create({ name: "Plug", type: "switch", zoneId: zoneId() });
      manager.setDeviceMeasuresOnly(plug.deviceId, true);
      expect(() => manager.addOrderBinding(eq.id, plug.orderIds[0]!, "state")).toThrow(
        expect.objectContaining({ status: 409 }),
      );
      manager.setDeviceMeasuresOnly(plug.deviceId, false);
      expect(manager.addOrderBinding(eq.id, plug.orderIds[0]!, "state").alias).toBe("state");
    });

    it("names the equipments using its commands, and removes them only once confirmed", () => {
      const tv = seedTv();
      const plug = seedPlug();
      const eq = createTv([tv.deviceId, plug.deviceId]);
      const other = manager.create({ name: "Freezer", type: "switch", zoneId: eq.zoneId });
      manager.addOrderBinding(other.id, plug.orderIds[0]!, "state");
      const orders = (id: string) => manager.getOrderBindingsWithDetails(id).map((b) => b.key);
      events.length = 0;

      expect(manager.setDeviceMeasuresOnly(plug.deviceId, true)).toEqual([
        { id: other.id, name: "Freezer" },
        { id: eq.id, name: "TV" },
      ]);
      expect(orders(other.id)).toEqual(["state"]);
      expect(deviceManager.getById(plug.deviceId)!.measuresOnly).toBeUndefined();
      expect(events).toEqual([]);

      expect(manager.setDeviceMeasuresOnly(plug.deviceId, true, true)).toEqual([]);
      expect(orders(other.id)).toEqual([]);
      expect(orders(eq.id)).toEqual(["mute"]);
      expect(manager.getByIdWithDetails(eq.id)!.dataBindings).toHaveLength(2);
      expect(deviceManager.getById(plug.deviceId)!.measuresOnly).toBe(true);
      expect(events.map((e) => e.type)).toEqual(["equipment.updated", "equipment.updated"]);
    });

    // Its readings say nothing (`generic`): only its commands tell the TV from the plug.
    it.each([
      ["before the TV is created", true],
      ["afterwards", false],
    ])("never takes the plug's relay for the TV's on/off: set %s", (_, before) => {
      const tv = seedDevice(db, {
        name: "TV",
        dataKeys: [{ key: "onoff", category: "generic" }],
        orderKeys: [
          { key: "switch", category: "toggle_power" },
          { key: "mute", category: "toggle_mute" },
        ],
      });
      const plug = seedPlug();
      if (before) manager.setDeviceMeasuresOnly(tv.deviceId, true);
      const eq = createTv([tv.deviceId, plug.deviceId]);
      if (!eq.dataBindings.some((b) => b.deviceId === tv.deviceId)) {
        manager.addDataBinding(eq.id, tv.dataIds[0]!, "tv");
      }
      if (!before) manager.setDeviceMeasuresOnly(tv.deviceId, true, true);

      const orders = manager.getByIdWithDetails(eq.id)!.orderBindings;
      expect(orders.map((o) => o.deviceId)).toEqual([plug.deviceId]);
      expect(orders[0]!.category).toBeUndefined();

      // A TV that is only a plug is still switched by it.
      const lone = createTv([plug.deviceId]);
      expect(lone.orderBindings.map((o) => o.category)).toEqual(["toggle_power"]);
    });

    describe("the state of what another device switches", () => {
      const seedRelay = (name: string, value: string, category = "on_off_state") =>
        seedDevice(db, {
          name,
          dataKeys: [
            { key: "state", category, value },
            { key: "power", type: "number", category: "power" },
          ],
          orderKeys: [{ key: "state", category: "toggle_power" }],
        });
      const readings = (id: string) =>
        manager
          .getDataBindingsWithValues(id)
          .filter((b) => b.key === "state")
          .map((b) => `${b.alias} ${b.deviceName}${b.ofMeter ? " (meter)" : ""}`);
      const bound = (type: EquipmentType, ...deviceIds: string[]) =>
        manager.createWithAutoBindings({ name: "Lamp", type, zoneId: zoneId(), deviceIds }).id;

      it.each<EquipmentType>([
        "light_onoff",
        "light_dimmable",
        "switch",
        "heater",
        "water_heater",
        "water_valve",
      ])("a %s reads the device that switches it first", (type) => {
        const plug = seedRelay("Plug", "true");
        const relay = seedRelay("Relay", "false");
        const id = bound(type, plug.deviceId, relay.deviceId);
        expect(readings(id)).toEqual(["state Plug", "state_2 Relay"]);
        manager.setDeviceMeasuresOnly(plug.deviceId, true, true);
        expect(readings(id)).toEqual(["state_2 Relay", "state Plug (meter)"]);
        manager.setDeviceMeasuresOnly(plug.deviceId, false);
        expect(readings(id)).toEqual(["state Plug", "state_2 Relay"]);
      });

      it("changes nothing when no other device says whether it is on", () => {
        const plug = seedRelay("Plug", "true");
        const blind = seedRelay("Relay", "false", "generic");
        const id = bound("light_onoff", plug.deviceId);
        manager.setDeviceMeasuresOnly(plug.deviceId, true, true);
        expect(readings(id)).toEqual(["state Plug"]);
        manager.addOrderBinding(id, blind.orderIds[0]!, "state");
        expect(readings(id)).toEqual(["state Plug"]);
      });

      // The order left is the plug's: the player, and the machine, still speak for themselves.
      it.each<EquipmentType>(["media_player", "washing_machine"])(
        "changes nothing for a %s in measures only, on its plug",
        (type) => {
          const own = seedDevice(db, {
            name: "Own",
            dataKeys: [
              { key: "state", category: "on_off_state" },
              {
                key: "program",
                category: type === "media_player" ? "media_input" : "cycle_program",
              },
            ],
          });
          const plug = seedRelay("Plug", "true");
          const id = manager.create({ name: "TV", type, zoneId: zoneId() }).id;
          own.dataIds.forEach((dataId, i) => manager.addDataBinding(id, dataId, `own${i}`));
          manager.addDataBinding(id, plug.dataIds[0]!, "state");
          manager.addOrderBinding(id, plug.orderIds[0]!, "state");
          manager.setDeviceMeasuresOnly(own.deviceId, true);
          expect(readings(id)).toEqual(["own0 Own", "state Plug"]);
        },
      );

      it("changes nothing for a command taken off by hand", () => {
        const id = bound(
          "light_onoff",
          seedRelay("Plug", "true").deviceId,
          seedRelay("Relay", "false").deviceId,
        );
        const [first] = manager.getOrderBindingsWithDetails(id);
        manager.removeOrderBinding(id, first!.id);
        expect(readings(id)).toEqual(["state Plug", "state_2 Relay"]);
      });

      it("tells the screens when the setting changes and no command was bound", () => {
        const plug = seedRelay("Plug", "true");
        manager.setDeviceMeasuresOnly(plug.deviceId, true);
        bound("light_onoff", plug.deviceId, seedRelay("Relay", "false").deviceId);
        events.length = 0;
        manager.setDeviceMeasuresOnly(plug.deviceId, false);
        expect(events.map((e) => e.type)).toEqual(["equipment.updated"]);
      });
    });

    it("answers 404 for a device that does not exist", () => {
      expect(() => manager.setDeviceMeasuresOnly("nope", true)).toThrow(
        expect.objectContaining({ status: 404 }),
      );
    });
  });

  describe("freshness budget on the payload (spec 175)", () => {
    function seedMeter(): { equipmentId: string; dataId: string } {
      const { dataIds } = seedDevice(db, {
        name: "Clamp",
        dataKeys: [
          { key: "power", type: "number", category: "power", value: "1200" },
          { key: "temperature", type: "number", category: "temperature", value: "21" },
        ],
      });
      const zone = zoneManager.create({ name: "Garage" });
      const eq = manager.create({ name: "Clamp", type: "energy_meter", zoneId: zone.id });
      manager.addDataBinding(eq.id, dataIds[0]!, "power");
      manager.addDataBinding(eq.id, dataIds[1]!, "temperature");
      return { equipmentId: eq.id, dataId: dataIds[0]! };
    }

    function powerBudget(equipmentId: string): number | undefined {
      const bindings = manager.getDataBindingsWithValues(equipmentId);
      return bindings.find((b) => b.alias === "power")?.freshnessBudgetMs;
    }

    it("falls back to the learning window when nothing is known about the source", () => {
      const { equipmentId } = seedMeter();

      expect(powerBudget(equipmentId)).toBe(BUDGET_LEARNING_MS);
    });

    it("uses what the integration declares polling at", () => {
      const { equipmentId } = seedMeter();
      pluginPollingInfo = { lastPollAt: new Date().toISOString(), intervalMs: 300_000 };

      expect(powerBudget(equipmentId)).toBe(750_000);
    });

    it("prefers the cadence the source actually reports at", () => {
      const { equipmentId, dataId } = seedMeter();
      pluginPollingInfo = { lastPollAt: new Date().toISOString(), intervalMs: 300_000 };
      const base = Date.now() - 10_000;
      for (let i = 0; i <= 5; i++) deviceManager.cadence.record(dataId, base + i * 1000);

      // A source arriving every second earns the floor, not the 12.5 min its
      // plugin's timer would have claimed for it.
      expect(powerBudget(equipmentId)).toBe(BUDGET_FLOOR_MS);
    });

    it("budgets a home battery's power like any other power (spec 258)", () => {
      const { dataIds } = seedDevice(db, {
        name: "Battery",
        dataKeys: [
          { key: "battery_power", type: "number", category: "battery_power", value: "-800" },
          { key: "battery_level", type: "number", category: "battery_level", value: "60" },
        ],
      });
      const zone = zoneManager.create({ name: "Cellar" });
      const eq = manager.create({ name: "Battery", type: "home_battery", zoneId: zone.id });
      for (const id of dataIds) manager.addDataBinding(eq.id, id, id);
      const base = Date.now() - 10_000;
      for (let i = 0; i <= 5; i++) deviceManager.cadence.record(dataIds[0]!, base + i * 1000);

      const bindings = manager.getDataBindingsWithValues(eq.id);
      const budgetOf = (c: string) => bindings.find((b) => b.category === c)?.freshnessBudgetMs;
      expect(budgetOf("battery_power")).toBe(BUDGET_FLOOR_MS);
      expect(budgetOf("battery_level")).toBeUndefined();
    });

    it("budgets power bindings only", () => {
      const { equipmentId } = seedMeter();
      const other = manager
        .getDataBindingsWithValues(equipmentId)
        .find((b) => b.alias === "temperature");

      // Annotating the rest would invite wiring this into the spec 116 windows,
      // which spec 175 deliberately leaves alone.
      expect(other?.freshnessBudgetMs).toBeUndefined();
    });

    it("leaves the spec 116 staleness flags untouched", () => {
      const { equipmentId, dataId } = seedMeter();
      db.prepare("UPDATE device_data SET last_updated = ? WHERE id = ?").run(
        new Date(Date.now() - 30 * 60 * 1000).toISOString(),
        dataId,
      );

      const power = manager.getDataBindingsWithValues(equipmentId).find((b) => b.alias === "power");

      // A declared meter half an hour quiet is stale by the category window,
      // exactly as before, and now also carries a budget for the display
      // surfaces. The two answers are separate on purpose.
      expect(power?.stale).toBe(true);
      expect(power?.freshnessBudgetMs).toBe(BUDGET_LEARNING_MS);
    });

    it("does not flag the silent 0 W of a production meter that still counts (#1736)", () => {
      const { dataIds } = seedDevice(db, {
        name: "Solar",
        dataKeys: [
          { key: "power", type: "number", category: "power", value: "0" },
          { key: "energy", type: "number", category: "energy", value: "0" },
        ],
      });
      const zone = zoneManager.create({ name: "Roof" });
      const eq = manager.create({ name: "PV", type: "energy_production_meter", zoneId: zone.id });
      manager.addDataBinding(eq.id, dataIds[0]!, "power");
      manager.addDataBinding(eq.id, dataIds[1]!, "energy");
      const report = (id: string, value: string, ageMs: number) =>
        db
          .prepare("UPDATE device_data SET value = ?, last_updated = ? WHERE id = ?")
          .run(value, new Date(Date.now() - ageMs).toISOString(), id);
      const stale = () =>
        manager.getDataBindingsWithValues(eq.id).find((b) => b.alias === "power")?.stale;

      report(dataIds[0]!, "0", 4 * 60_000);
      report(dataIds[1]!, "0", 20_000);
      expect(stale()).toBe(false);
      // The counter adds energy up: that 0 W is a dead channel, not the night.
      report(dataIds[1]!, "35", 20_000);
      expect(stale()).toBe(true);
    });

    it("forgets a deleted device's cadence", () => {
      const { dataId } = seedMeter();
      const base = Date.now() - 10_000;
      for (let i = 0; i <= 5; i++) deviceManager.cadence.record(dataId, base + i * 1000);
      const deviceId = (
        db.prepare("SELECT device_id AS id FROM device_data WHERE id = ?").get(dataId) as {
          id: string;
        }
      ).id;

      deviceManager.delete(deviceId);

      expect(deviceManager.cadence.observedIntervalMs(dataId)).toBeNull();
    });
  });

  // ============================================================
  // Invert direction (spec 154, issue #614)
  // ============================================================

  describe("order step (spec 236)", () => {
    it("carries the device order's step to the order binding, none when undeclared", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Thermostat", type: "thermostat", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "Supla",
        orderKeys: [
          { key: "temperature_setpoint", type: "number", category: "set_setpoint" },
          { key: "mode", type: "enum", enumValues: ["auto", "heat", "off"] },
        ],
      });
      db.prepare("UPDATE device_orders SET step_value = 0.1 WHERE id = ?").run(orderIds[0]);
      manager.addOrderBinding(eq.id, orderIds[0]!, "setpoint");
      manager.addOrderBinding(eq.id, orderIds[1]!, "mode");

      const bindings = manager.getOrderBindingsWithDetails(eq.id);
      expect(bindings.find((b) => b.alias === "setpoint")?.step).toBe(0.1);
      expect(bindings.find((b) => b.alias === "mode")).not.toHaveProperty("step");
    });
  });

  describe("invert direction", () => {
    function seedShutter(invert: boolean) {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Store", type: "awning", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "StoreDev",
        orderKeys: [
          {
            key: "state",
            type: "enum",
            category: "shutter_move",
            enumValues: ["OPEN", "CLOSE", "STOP"],
          },
          { key: "position", type: "number", category: "set_shutter_position" },
        ],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");
      manager.addOrderBinding(eq.id, orderIds[1], "position");
      if (invert) manager.update(eq.id, { invertDirection: true });
      return eq;
    }
    const lastPayload = () => JSON.parse(mockPublished[mockPublished.length - 1].payload);

    it("swaps OPEN<->CLOSE on shutter_move when inverted", async () => {
      const eq = seedShutter(true);
      await manager.executeOrder(eq.id, "state", "OPEN");
      expect(lastPayload()).toEqual({ state: "CLOSE" });
      await manager.executeOrder(eq.id, "state", "CLOSE");
      expect(lastPayload()).toEqual({ state: "OPEN" });
    });

    it("leaves STOP unchanged when inverted", async () => {
      const eq = seedShutter(true);
      await manager.executeOrder(eq.id, "state", "STOP");
      expect(lastPayload()).toEqual({ state: "STOP" });
    });

    it("maps a position command v -> 100-v when inverted", async () => {
      const eq = seedShutter(true);
      await manager.executeOrder(eq.id, "position", 30);
      expect(lastPayload()).toEqual({ position: 70 });
    });

    it("dispatches the raw command when NOT inverted (default, regression guard)", async () => {
      const eq = seedShutter(false);
      expect(manager.getById(eq.id)?.invertDirection).toBe(false);
      await manager.executeOrder(eq.id, "state", "OPEN");
      expect(lastPayload()).toEqual({ state: "OPEN" });
      await manager.executeOrder(eq.id, "position", 30);
      expect(lastPayload()).toEqual({ position: 30 });
    });

    it("does not re-invert a delivery-retry replay (no double-invert, spec 141)", async () => {
      // The confirmation tracker replays the already-inverted RESOLVED value it
      // captured (e.g. user pressed OPEN -> we sent CLOSE -> tracker stores CLOSE).
      // The retry must send CLOSE again, not re-invert it back to OPEN.
      const eq = seedShutter(true);
      await manager.executeOrder(eq.id, "state", "CLOSE", {
        kind: "external",
        channel: RETRY_CHANNEL,
      });
      expect(lastPayload()).toEqual({ state: "CLOSE" });
    });

    it("inverts a pool_cover's move + position commands too", async () => {
      const zone = zoneManager.create({ name: "Piscine" });
      const eq = manager.create({ name: "Volet", type: "pool_cover", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "VoletDev",
        orderKeys: [
          {
            key: "state",
            type: "enum",
            category: "pool_cover_move",
            enumValues: ["OPEN", "CLOSE", "STOP"],
          },
          { key: "position", type: "number", category: "pool_cover_position" },
        ],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");
      manager.addOrderBinding(eq.id, orderIds[1], "position");
      manager.update(eq.id, { invertDirection: true });

      await manager.executeOrder(eq.id, "state", "OPEN");
      expect(lastPayload()).toEqual({ state: "CLOSE" });
      await manager.executeOrder(eq.id, "position", 30);
      expect(lastPayload()).toEqual({ position: 70 });
    });

    it("round-trips invertDirection through update", () => {
      const eq = seedShutter(false);
      manager.update(eq.id, { invertDirection: true });
      expect(manager.getById(eq.id)?.invertDirection).toBe(true);
      manager.update(eq.id, { invertDirection: false });
      expect(manager.getById(eq.id)?.invertDirection).toBe(false);
    });

    // Issue #627 — extended to boolean gate triggers: a relay wired to pulse
    // on the opposite edge (some installs trigger on OFF, not ON).
    function seedGate(invert: boolean) {
      const zone = zoneManager.create({ name: "Garage" });
      const eq = manager.create({ name: "Porte", type: "gate", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "MINI-ZBD",
        orderKeys: [
          {
            key: "state",
            type: "boolean",
            category: "toggle_power",
            valueOn: "ON",
            valueOff: "OFF",
          },
        ],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "command");
      if (invert) manager.update(eq.id, { invertDirection: true });
      return eq;
    }

    it("resolves an empty gate trigger to OFF when inverted", async () => {
      const eq = seedGate(true);
      await manager.executeOrder(eq.id, "command", null);
      expect(lastPayload()).toEqual({ state: "OFF" });
    });

    it("resolves an empty gate trigger to ON when NOT inverted (default, regression guard)", async () => {
      const eq = seedGate(false);
      expect(manager.getById(eq.id)?.invertDirection).toBe(false);
      await manager.executeOrder(eq.id, "command", null);
      expect(lastPayload()).toEqual({ state: "ON" });
    });

    it("sends OFF on every consecutive inverted gate trigger (no state dependency, issue #627)", async () => {
      const eq = seedGate(true);
      await manager.executeOrder(eq.id, "command", null);
      expect(lastPayload()).toEqual({ state: "OFF" });
      await manager.executeOrder(eq.id, "command", null);
      expect(lastPayload()).toEqual({ state: "OFF" });
      await manager.executeOrder(eq.id, "command", null);
      expect(lastPayload()).toEqual({ state: "OFF" });
    });

    it("does not invert an explicit non-empty gate value (only the empty-trigger default is affected)", async () => {
      const eq = seedGate(true);
      await manager.executeOrder(eq.id, "command", "ON");
      expect(lastPayload()).toEqual({ state: "ON" });
    });

    it("the delivery-retry guard disables the invert flag on an empty value too (spec 141)", async () => {
      // Same isDeliveryRetry guard as the shutter case, exercised directly:
      // an empty value arriving as a retry must resolve to the un-inverted
      // default (true/ON), not the inverted one, even though the equipment
      // has invertDirection set.
      const eq = seedGate(true);
      await manager.executeOrder(eq.id, "command", null, {
        kind: "external",
        channel: RETRY_CHANNEL,
      });
      expect(lastPayload()).toEqual({ state: "ON" });
    });
  });

  // ============================================================
  // Energy profile (spec 140)
  // ============================================================

  describe("energy profile", () => {
    it("round-trips the profile through update and the learned writer", () => {
      const zone = zoneManager.create({ name: "Piscine" });
      const eq = manager.create({ name: "Pompe", type: "pool_pump", zoneId: zone.id });
      expect(eq.energyProfile).toBeUndefined();

      manager.update(eq.id, {
        energyProfile: { class: "deferrable", nominalPowerW: 600, minOnS: 900, minOffS: 300 },
      });
      const read = manager.getById(eq.id);
      expect(read?.energyProfile?.class).toBe("deferrable");
      expect(read?.energyProfile?.nominalPowerW).toBe(600);

      manager.setEnergyProfileLearned(eq.id, {
        watts: 640,
        atIso: "2026-08-12T10:00:00Z",
        runs: 1,
      });
      expect(manager.getById(eq.id)?.energyProfile?.learned?.watts).toBe(640);

      // Clearing removes the profile (and the learned estimate with it).
      manager.update(eq.id, { energyProfile: null });
      expect(manager.getById(eq.id)?.energyProfile).toBeUndefined();
      // Learned writer on an unprofiled equipment is a no-op, never a crash.
      manager.setEnergyProfileLearned(eq.id, {
        watts: 700,
        atIso: "2026-08-12T10:00:00Z",
        runs: 2,
      });
      expect(manager.getById(eq.id)?.energyProfile).toBeUndefined();
    });

    it("treats invalid profile JSON in the DB as unprofiled without crashing", () => {
      const zone = zoneManager.create({ name: "Piscine" });
      const eq = manager.create({ name: "Pompe", type: "pool_pump", zoneId: zone.id });
      db.prepare("UPDATE equipments SET energy_profile = ? WHERE id = ?").run("{not json", eq.id);
      expect(manager.getById(eq.id)?.energyProfile).toBeUndefined();
    });
  });

  // ============================================================
  // Require confirmation (spec 146)
  // ============================================================

  // Spec 190 FR7 — the edit form switches a shutter to a door through update().
  describe("type change", () => {
    it("switches a shutter to a door, keeping its id and bindings", () => {
      const zone = zoneManager.create({ name: "Poulailler" });
      const eq = manager.create({ name: "Porte", type: "shutter", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "CoopDoor",
        orderKeys: [
          { key: "state", category: "shutter_move", enumValues: ["OPEN", "CLOSE", "STOP"] },
        ],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");

      const updated = manager.update(eq.id, { type: "door" });
      expect(updated?.id).toBe(eq.id);
      expect(updated?.type).toBe("door");
      expect(manager.getByIdWithDetails(eq.id)?.orderBindings.map((b) => b.alias)).toEqual([
        "state",
      ]);
    });

    it("switches a shutter to a window, keeping its id and bindings (spec 257)", () => {
      const zone = zoneManager.create({ name: "Grenier" });
      const eq = manager.create({ name: "Velux", type: "shutter", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "RoofWindow",
        orderKeys: [
          { key: "state", category: "shutter_move", enumValues: ["OPEN", "CLOSE", "STOP"] },
        ],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");

      const updated = manager.update(eq.id, { type: "window" });
      expect(updated?.id).toBe(eq.id);
      expect(updated?.type).toBe("window");
      expect(manager.getByIdWithDetails(eq.id)?.orderBindings.map((b) => b.alias)).toEqual([
        "state",
      ]);
    });

    it("accepts the current type, as the edit form always sends it", () => {
      const zone = zoneManager.create({ name: "Cuisine" });
      const eq = manager.create({ name: "Lampe", type: "light_onoff", zoneId: zone.id });
      expect(manager.update(eq.id, { name: "Plafonnier", type: "light_onoff" })?.name).toBe(
        "Plafonnier",
      );
    });
  });

  describe("family (spec 208)", () => {
    it("stores a switch's family, returns it, and clears it on null", () => {
      const zone = zoneManager.create({ name: "Bureau" });
      const eq = manager.create({ name: "Radiateur Bureau", type: "switch", zoneId: zone.id });
      expect(manager.getById(eq.id)!.family).toBeUndefined();

      manager.update(eq.id, { family: "climate" });
      expect(manager.getById(eq.id)!.family).toBe("climate");
      // An update that does not mention it keeps it.
      manager.update(eq.id, { name: "Radiateur" });
      expect(manager.getById(eq.id)!.family).toBe("climate");

      manager.update(eq.id, { family: null });
      expect(manager.getById(eq.id)!.family).toBeUndefined();
    });

    it("drops the family of a switch that stops being one", () => {
      const zone = zoneManager.create({ name: "Garage" });
      const eq = manager.create({ name: "Prise", type: "switch", zoneId: zone.id });
      manager.update(eq.id, { family: "water" });
      manager.update(eq.id, { type: "light_onoff" });
      expect(manager.getById(eq.id)!.family).toBeUndefined();
    });
  });

  // Spec 214 — data a recipe publishes on an equipment.
  describe("recipe outputs (spec 214)", () => {
    const STATE = {
      slot: "equipment",
      alias: "state",
      type: "enum" as const,
      category: "appliance_state" as const,
      enumValues: ["off", "ready", "running", "finished"],
    };

    function appliance(name = "Lave-linge"): string {
      const zone = zoneManager.create({ name: "Buanderie" });
      return manager.create({ name, type: "appliance", zoneId: zone.id }).id;
    }

    const state = (equipmentId: string) =>
      manager.getDataBindingsWithValues(equipmentId).find((b) => b.alias === "state");

    it("shows an attached output first, null until published", () => {
      const eq = appliance();
      events = [];
      manager.attachRecipeOutputs("i1", "Cycle", [{ equipmentId: eq, def: STATE }]);
      expect(manager.getDataBindingsWithValues(eq)[0]).toMatchObject({
        id: "virtual:recipe:i1:state",
        alias: "state",
        category: "appliance_state",
        value: null,
      });
      expect(events.some((e) => e.type === "equipment.updated")).toBe(true);
    });

    it("emits one change per new value, none for the same value", () => {
      const eq = appliance();
      manager.attachRecipeOutputs("i1", "Cycle", [{ equipmentId: eq, def: STATE }]);
      events = [];
      manager.publishRecipeData("i1", eq, "state", "running");
      manager.publishRecipeData("i1", eq, "state", "running");
      const changes = events.filter((e) => e.type === "equipment.data.changed");
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({ alias: "state", value: "running", previous: null });
      expect(state(eq)?.value).toBe("running");
    });

    it("denies an undeclared alias, another equipment, a value outside the enum", () => {
      const eq = appliance();
      const other = appliance("Sèche-linge");
      manager.attachRecipeOutputs("i1", "Cycle", [{ equipmentId: eq, def: STATE }]);
      events = [];
      expect(manager.publishRecipeData("i1", eq, "phase", "wash").ok).toBe(false);
      expect(manager.publishRecipeData("i1", other, "state", "running").ok).toBe(false);
      expect(manager.publishRecipeData("i1", eq, "state", "spinning").ok).toBe(false);
      expect(manager.publishRecipeData("i2", eq, "state", "running").ok).toBe(false);
      expect(events.filter((e) => e.type === "equipment.data.changed")).toEqual([]);
    });

    it("lets a device binding added later win", () => {
      const eq = appliance();
      manager.attachRecipeOutputs("i1", "Cycle", [{ equipmentId: eq, def: STATE }]);
      const { dataIds } = seedDevice(db, {
        dataKeys: [{ key: "state", type: "enum", category: "appliance_state", value: '"run"' }],
      });
      manager.addDataBinding(eq, dataIds[0]!, "state");
      expect(state(eq)?.id.startsWith("virtual:")).toBe(false);
      expect(manager.publishRecipeData("i1", eq, "state", "running").ok).toBe(false);
    });

    it("refuses a device-bound alias and an alias another instance publishes", () => {
      const eq = appliance();
      manager.attachRecipeOutputs("i1", "Cycle", [{ equipmentId: eq, def: STATE }]);
      expect(() => manager.checkPublishable("i2", [{ equipmentId: eq, def: STATE }])).toThrow(
        /already gets "state" from recipe instance i1/,
      );
      expect(() => manager.checkPublishable("i1", [{ equipmentId: eq, def: STATE }])).not.toThrow();

      const bound = appliance("Lave-vaisselle");
      const { dataIds } = seedDevice(db, {
        dataKeys: [{ key: "state", type: "enum", category: "appliance_state" }],
      });
      manager.addDataBinding(bound, dataIds[0]!, "state");
      expect(() => manager.checkPublishable("i3", [{ equipmentId: bound, def: STATE }])).toThrow(
        /from a device/,
      );
    });

    it("drops every output on detach", () => {
      const eq = appliance();
      const other = appliance("Sèche-linge");
      manager.attachRecipeOutputs("i1", "Cycle", [
        { equipmentId: eq, def: STATE },
        { equipmentId: other, def: STATE },
      ]);
      events = [];
      manager.detachRecipeOutputs("i1");
      expect(state(eq)).toBeUndefined();
      expect(state(other)).toBeUndefined();
      expect(events.filter((e) => e.type === "equipment.updated")).toHaveLength(2);
    });

    it("skips an equipment that no longer exists, keeps the others", () => {
      const eq = appliance();
      const kept = manager.checkPublishable("i1", [
        { equipmentId: "gone", def: STATE },
        { equipmentId: eq, def: STATE },
      ]);
      expect(kept.map((t) => t.equipmentId)).toEqual([eq]);
    });

    it("refuses the same alias twice on one equipment from one instance", () => {
      const eq = appliance();
      expect(() =>
        manager.checkPublishable("i1", [
          { equipmentId: eq, def: STATE },
          { equipmentId: eq, def: { ...STATE, slot: "other" } },
        ]),
      ).toThrow(/twice/);
    });

    it("denies publishing an alias the core derives (a gate's state)", () => {
      const zone = zoneManager.create({ name: "Allée" });
      const gate = manager.create({ name: "Portail", type: "gate", zoneId: zone.id }).id;
      manager.attachRecipeOutputs("i1", "Cycle", [{ equipmentId: gate, def: STATE }]);
      expect(manager.publishRecipeData("i1", gate, "state", "running").ok).toBe(false);
      const states = manager.getDataBindingsWithValues(gate).filter((b) => b.alias === "state");
      expect(states.every((b) => !b.id.startsWith("virtual:recipe:"))).toBe(true);
    });
  });

  // Spec 188 O10 — null is the type's default; true / false the admin's choice.
  describe("track order outcome", () => {
    it("starts at the type's default and round-trips true, false and null", () => {
      const zone = zoneManager.create({ name: "Cour" });
      const eq = manager.create({ name: "Portail", type: "gate", zoneId: zone.id });
      expect(manager.getById(eq.id)?.trackOrderOutcome).toBeNull();
      manager.update(eq.id, { trackOrderOutcome: false });
      expect(manager.getById(eq.id)?.trackOrderOutcome).toBe(false);
      manager.update(eq.id, { name: "Portail entrée" });
      expect(manager.getById(eq.id)?.trackOrderOutcome).toBe(false);
      manager.update(eq.id, { trackOrderOutcome: true });
      expect(manager.getById(eq.id)?.trackOrderOutcome).toBe(true);
      manager.update(eq.id, { trackOrderOutcome: null });
      expect(manager.getById(eq.id)?.trackOrderOutcome).toBeNull();
    });
  });

  describe("require confirmation", () => {
    it("defaults to false on a freshly created equipment", () => {
      const zone = zoneManager.create({ name: "Entrée" });
      const eq = manager.create({ name: "Portail", type: "gate", zoneId: zone.id });
      expect(eq.requireConfirmation).toBe(false);
      expect(manager.getById(eq.id)?.requireConfirmation).toBe(false);
    });

    it("round-trips true and false through update", () => {
      const zone = zoneManager.create({ name: "Entrée" });
      const eq = manager.create({ name: "Portail", type: "gate", zoneId: zone.id });

      manager.update(eq.id, { requireConfirmation: true });
      expect(manager.getById(eq.id)?.requireConfirmation).toBe(true);

      manager.update(eq.id, { requireConfirmation: false });
      expect(manager.getById(eq.id)?.requireConfirmation).toBe(false);
    });

    it("preserves the flag when an update omits it", () => {
      const zone = zoneManager.create({ name: "Entrée" });
      const eq = manager.create({ name: "Portail", type: "gate", zoneId: zone.id });
      manager.update(eq.id, { requireConfirmation: true });

      // An unrelated update (rename) must not reset the flag.
      manager.update(eq.id, { name: "Portail entrée" });
      const read = manager.getById(eq.id);
      expect(read?.name).toBe("Portail entrée");
      expect(read?.requireConfirmation).toBe(true);
    });
  });

  describe("create", () => {
    it("creates an equipment in a zone", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });

      expect(eq.name).toBe("Spots");
      expect(eq.type).toBe("light_dimmable");
      expect(eq.zoneId).toBe(zone.id);
      expect(eq.enabled).toBe(true);
      expect(eq.id).toBeDefined();
    });

    it("emits equipment.created event", () => {
      const zone = zoneManager.create({ name: "Salon" });
      events = [];
      manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });

      const eqEvents = events.filter((e) => e.type === "equipment.created");
      expect(eqEvents).toHaveLength(1);
    });

    it("rejects invalid equipment type", () => {
      const zone = zoneManager.create({ name: "Salon" });
      expect(() => {
        manager.create({ name: "Test", type: "invalid" as never, zoneId: zone.id });
      }).toThrow(EquipmentError);
    });

    it("creates a water_valve equipment", () => {
      const zone = zoneManager.create({ name: "Jardin" });
      const eq = manager.create({
        name: "Vanne potager",
        type: "water_valve",
        zoneId: zone.id,
      });
      expect(eq.type).toBe("water_valve");
      expect(eq.name).toBe("Vanne potager");
    });

    it("creates an awning equipment", () => {
      const zone = zoneManager.create({ name: "Terrasse" });
      const eq = manager.create({
        name: "Store banne",
        type: "awning",
        zoneId: zone.id,
      });
      expect(eq.type).toBe("awning");
      expect(eq.name).toBe("Store banne");
    });

    // Spec 120 — display equipment.
    it("creates a display equipment", () => {
      const zone = zoneManager.create({ name: "Cuisine" });
      const eq = manager.create({
        name: "Cadran énergie",
        type: "display",
        zoneId: zone.id,
      });
      expect(eq.type).toBe("display");
      expect(eq.name).toBe("Cadran énergie");
    });

    // Spec 133 — camera equipment.
    it("creates a camera equipment", () => {
      const zone = zoneManager.create({ name: "Entrée" });
      const eq = manager.create({
        name: "Caméra entrée",
        type: "camera",
        zoneId: zone.id,
      });
      expect(eq.type).toBe("camera");
      expect(eq.name).toBe("Caméra entrée");
    });

    it("rejects non-existent zone", () => {
      expect(() => {
        manager.create({ name: "Test", type: "light_onoff", zoneId: "non-existent" });
      }).toThrow(EquipmentError);
    });
  });

  describe("getById", () => {
    it("returns equipment by id", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const found = manager.getById(eq.id);

      expect(found).not.toBeNull();
      expect(found!.name).toBe("Spots");
    });

    it("returns null for non-existent id", () => {
      expect(manager.getById("non-existent")).toBeNull();
    });
  });

  describe("getAll", () => {
    it("returns all equipments sorted by name", () => {
      const zone = zoneManager.create({ name: "Salon" });
      manager.create({ name: "Zebra", type: "light_onoff", zoneId: zone.id });
      manager.create({ name: "Alpha", type: "light_dimmable", zoneId: zone.id });

      const all = manager.getAll();
      expect(all).toHaveLength(2);
      expect(all[0].name).toBe("Alpha");
      expect(all[1].name).toBe("Zebra");
    });
  });

  describe("update", () => {
    it("updates equipment name", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const updated = manager.update(eq.id, { name: "Spots Plafond" });

      expect(updated!.name).toBe("Spots Plafond");
    });

    it("updates enabled status", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const updated = manager.update(eq.id, { enabled: false });

      expect(updated!.enabled).toBe(false);
    });

    it("emits equipment.updated event", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      events = [];
      manager.update(eq.id, { name: "Updated" });

      const updateEvents = events.filter((e) => e.type === "equipment.updated");
      expect(updateEvents).toHaveLength(1);
    });

    it("returns null for non-existent id", () => {
      expect(manager.update("non-existent", { name: "test" })).toBeNull();
    });

    // Spec 179 — the flag must round-trip, default to false, and survive an
    // update that does not mention it (undefined preserves, like spec 173).
    it("persists separateSupply, defaults it to false, and keeps it on omission", () => {
      const zone = zoneManager.create({ name: "Garage" });
      const eq = manager.create({ name: "ConsommationVE", type: "energy_meter", zoneId: zone.id });
      expect(eq.separateSupply).toBe(false);

      expect(manager.update(eq.id, { separateSupply: true })!.separateSupply).toBe(true);
      expect(manager.update(eq.id, { name: "VE" })!.separateSupply).toBe(true);
      expect(manager.update(eq.id, { separateSupply: false })!.separateSupply).toBe(false);
    });

    // Spec 193 — a charger's usual vehicle: a vehicle, on a charger only,
    // kept on omission, cleared by null, by a type change and by the
    // vehicle's removal.
    it("sets, keeps, validates and clears a charger's usual vehicle", () => {
      const zone = zoneManager.create({ name: "Garage" });
      const charger = manager.create({ name: "Borne", type: "ev_charger", zoneId: zone.id });
      const car = manager.create({ name: "Car", type: "electric_vehicle", zoneId: zone.id });
      const lamp = manager.create({ name: "Lamp", type: "light_onoff", zoneId: zone.id });

      expect(manager.update(charger.id, { usualVehicleId: car.id })!.usualVehicleId).toBe(car.id);
      expect(manager.update(charger.id, { name: "Borne 2" })!.usualVehicleId).toBe(car.id);
      expect(() => manager.update(charger.id, { usualVehicleId: lamp.id })).toThrow(EquipmentError);
      expect(() => manager.update(lamp.id, { usualVehicleId: car.id })).toThrow(EquipmentError);
      expect(manager.update(charger.id, { usualVehicleId: null })!.usualVehicleId).toBeUndefined();

      manager.update(charger.id, { usualVehicleId: car.id });
      events = [];
      manager.delete(car.id);
      expect(manager.getById(charger.id)!.usualVehicleId).toBeUndefined();
      expect(events.some((e) => e.type === "equipment.updated")).toBe(true);

      const other = manager.create({ name: "Car 2", type: "electric_vehicle", zoneId: zone.id });
      manager.update(charger.id, { usualVehicleId: other.id });
      manager.update(other.id, { type: "switch" });
      expect(manager.getById(charger.id)!.usualVehicleId).toBeUndefined();

      const third = manager.create({ name: "Car 3", type: "electric_vehicle", zoneId: zone.id });
      manager.update(charger.id, { usualVehicleId: third.id });
      expect(manager.update(charger.id, { type: "switch" })!.usualVehicleId).toBeUndefined();
    });
  });

  describe("delete", () => {
    it("deletes an equipment", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      manager.delete(eq.id);

      expect(manager.getById(eq.id)).toBeNull();
    });

    it("emits equipment.removed event", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      events = [];
      manager.delete(eq.id);

      const removeEvents = events.filter((e) => e.type === "equipment.removed");
      expect(removeEvents).toHaveLength(1);
    });

    it("throws for non-existent equipment", () => {
      expect(() => manager.delete("non-existent")).toThrow(EquipmentError);
    });

    it("cascades to bindings", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const { dataIds, orderIds } = seedDevice(db, {
        dataKeys: [{ key: "state", category: "on_off_state" }],
        orderKeys: [{ key: "state" }],
      });
      manager.addDataBinding(eq.id, dataIds[0], "state");
      manager.addOrderBinding(eq.id, orderIds[0], "state");

      manager.delete(eq.id);
      // No error — bindings are cascade-deleted
      expect(manager.getById(eq.id)).toBeNull();
    });
  });

  // ============================================================
  // Zone delete guard
  // ============================================================

  describe("zone delete guard", () => {
    it("prevents deleting zone with equipments", () => {
      const zone = zoneManager.create({ name: "Salon" });
      manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });

      expect(() => zoneManager.delete(zone.id)).toThrow(/equipment/i);
    });
  });

  // ============================================================
  // DataBinding
  // ============================================================

  describe("getEquipmentsForDeviceId (spec 143/#472)", () => {
    it("returns every equipment bound to any data of the device, ordered by name", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eqB = manager.create({ name: "Beta", type: "light_dimmable", zoneId: zone.id });
      const eqA = manager.create({ name: "Alpha", type: "light_dimmable", zoneId: zone.id });
      const { dataIds } = seedDevice(db, {
        deviceId: "dev-x",
        dataKeys: [
          { key: "temperature", category: "temperature" },
          { key: "battery", category: "battery" },
        ],
      });
      // Two equipments each bind a different data of the same device.
      manager.addDataBinding(eqB.id, dataIds[0], "temperature");
      manager.addDataBinding(eqA.id, dataIds[1], "battery");

      expect(manager.getEquipmentsForDeviceId("dev-x").map((e) => e.name)).toEqual([
        "Alpha",
        "Beta",
      ]);
    });

    it("returns an empty array for an unbound device", () => {
      seedDevice(db, {
        deviceId: "dev-unbound",
        dataKeys: [{ key: "battery", category: "battery" }],
      });
      expect(manager.getEquipmentsForDeviceId("dev-unbound")).toEqual([]);
    });
  });

  describe("addDataBinding", () => {
    it("creates a data binding", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const { dataIds } = seedDevice(db, {
        dataKeys: [{ key: "state", category: "on_off_state" }],
      });

      const binding = manager.addDataBinding(eq.id, dataIds[0], "state");
      expect(binding.alias).toBe("state");
      expect(binding.equipmentId).toBe(eq.id);
      expect(binding.deviceDataId).toBe(dataIds[0]);
    });

    it("rejects duplicate alias on same equipment", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const { dataIds } = seedDevice(db, {
        dataKeys: [
          { key: "state", category: "on_off_state" },
          { key: "brightness", category: "light_brightness" },
        ],
      });

      manager.addDataBinding(eq.id, dataIds[0], "state");
      expect(() => {
        manager.addDataBinding(eq.id, dataIds[1], "state"); // Same alias
      }).toThrow(EquipmentError);
    });

    it("rejects non-existent equipment", () => {
      const { dataIds } = seedDevice(db, {
        dataKeys: [{ key: "state" }],
      });
      expect(() => {
        manager.addDataBinding("non-existent", dataIds[0], "state");
      }).toThrow(EquipmentError);
    });

    it("rejects non-existent device data", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      expect(() => {
        manager.addDataBinding(eq.id, "non-existent", "state");
      }).toThrow(EquipmentError);
    });
  });

  describe("repairMeasureCategories (spec 245)", () => {
    /** One bound reading stored as an older Sowel would; the category it is read under. */
    function stored(type: EquipmentType, key: string, category: string, alias: string) {
      const zone = zoneManager.create({ name: `Z ${key} ${type}` });
      const { dataIds } = seedDevice(db, {
        name: `D ${key} ${type}`,
        dataKeys: [{ key, type: "number", category }],
      });
      const eq = manager.create({ name: "E", type, zoneId: zone.id });
      const id = manager.addDataBinding(eq.id, dataIds[0], alias).id;
      db.prepare("UPDATE data_bindings SET category_override = NULL WHERE id = ?").run(id);
      return {
        dataId: dataIds[0],
        read: () => manager.getDataBindingsWithValues(eq.id)[0].category,
      };
    }

    it("corrects the update and the restore of an older backup, and leaves the rest", () => {
      const rows = [
        stored("sensor", "device_temperature", "temperature", "device_temperature"),
        stored("sensor", "soil_temperature", "temperature", "soil_temperature"),
        stored("sensor", "soil_moisture", "humidity", "soil_moisture"),
        stored("water_heater", "temperature", "temperature", "water_temperature"),
        stored("ev_charger", "temperature", "temperature", "charger_temperature"),
        stored("pool_heat_pump", "temperature", "temperature", "temperature"),
        stored("thermostat", "target", "temperature", "setpoint"),
        stored("sensor", "room_temp", "temperature", "room_temp"),
        stored("weather", "temperature", "temperature_outdoor", "temperature"),
        stored("sensor", "humidity", "humidity", "humidity"),
      ];
      const expected = [
        "temperature_device",
        "temperature_soil",
        "humidity_soil",
        "temperature_water",
        "temperature_device",
        "temperature_water",
        "setpoint",
        "temperature",
        "temperature_outdoor",
        "humidity",
      ];
      manager.repairMeasureCategories();
      expect(rows.map((r) => r.read())).toEqual(expected);
      manager.repairMeasureCategories();
      expect(rows.map((r) => r.read())).toEqual(expected);
    });

    it("lets go of an override once the device declares the reading better", () => {
      const probe = stored("pool_heat_pump", "air", "temperature", "air");
      manager.repairMeasureCategories();
      expect(probe.read()).toBe("temperature_water");
      db.prepare("UPDATE device_data SET category = 'temperature_outdoor' WHERE id = ?").run(
        probe.dataId,
      );
      manager.repairMeasureCategories();
      expect(probe.read()).toBe("temperature_outdoor");
    });

    it("does not touch an override that is not a temperature's", () => {
      const relay = stored("water_heater", "state_l2", "on_off_state", "solar_state");
      db.prepare("UPDATE data_bindings SET category_override = 'solar_state'").run();
      manager.repairMeasureCategories();
      expect(relay.read()).toBe("solar_state");
    });
  });

  describe("setDataBindingCategory (spec 245)", () => {
    function seed(category = "temperature", type: EquipmentType = "sensor") {
      const zone = zoneManager.create({ name: "Cellier" });
      const { dataIds } = seedDevice(db, {
        dataKeys: [
          { key: "reading", type: "number", category },
          { key: "power", type: "number", category: "power" },
        ],
      });
      const eq = manager.create({ name: "Probe", type, zoneId: zone.id });
      const reading = manager.addDataBinding(eq.id, dataIds[0], "reading");
      const power = manager.addDataBinding(eq.id, dataIds[1], "power");
      const read = () => manager.getDataBindingsWithValues(eq.id).find((b) => b.id === reading.id)!;
      return { eqId: eq.id, reading, power, read };
    }

    it("gives the reading the owner's category and keeps the default to go back to", () => {
      const { eqId, reading, read } = seed();
      expect(read().defaultCategory).toBeUndefined();
      events.length = 0;

      manager.setDataBindingCategory(eqId, reading.id, "temperature_other");
      expect(read()).toMatchObject({
        category: "temperature_other",
        defaultCategory: "temperature",
      });
      expect(events.map((e) => e.type)).toContain("equipment.updated");

      manager.setDataBindingCategory(eqId, reading.id, null);
      expect(read().category).toBe("temperature");
      expect(read().defaultCategory).toBeUndefined();
    });

    it("takes the default chosen again as no choice", () => {
      const { eqId, reading, read } = seed();
      manager.setDataBindingCategory(eqId, reading.id, "temperature_other");
      manager.setDataBindingCategory(eqId, reading.id, "temperature");
      expect(read().defaultCategory).toBeUndefined();
    });

    it("keeps the owner's choice when the equipment changes type", () => {
      const { eqId, reading, read } = seed();
      manager.setDataBindingCategory(eqId, reading.id, "temperature_other");
      manager.update(eqId, { type: "water_heater" });
      expect(read()).toMatchObject({
        category: "temperature_other",
        defaultCategory: "temperature_water",
      });
    });

    it("refuses another kind of reading, and a binding that is not the equipment's", () => {
      const { eqId, reading, power, read } = seed();
      const set = (id: string, c: DataCategory) => () =>
        manager.setDataBindingCategory(eqId, id, c);
      expect(set(reading.id, "humidity")).toThrow(/cannot be/);
      expect(set(reading.id, "nonsense" as DataCategory)).toThrow(/cannot be/);
      expect(set(power.id, "temperature")).toThrow(/cannot be/);
      expect(set("unknown", "temperature_other")).toThrow(/not found/);
      expect(read().category).toBe("temperature");
    });
  });

  describe("removeDataBinding", () => {
    it("removes a data binding", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const { dataIds } = seedDevice(db, {
        dataKeys: [{ key: "state", category: "on_off_state" }],
      });
      const binding = manager.addDataBinding(eq.id, dataIds[0], "state");

      manager.removeDataBinding(eq.id, binding.id);
      const details = manager.getByIdWithDetails(eq.id);
      expect(details!.dataBindings).toHaveLength(0);
    });

    it("throws for non-existent binding", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      expect(() => {
        manager.removeDataBinding(eq.id, "non-existent");
      }).toThrow(EquipmentError);
    });
  });

  describe("binding mutations emit equipment.updated", () => {
    // Downstream caches (HistoryWriter, EnergyAggregator) refresh on
    // equipment.updated — without this event, freshly added bindings would
    // be invisible until the equipment itself is otherwise modified.
    it("addDataBinding emits equipment.updated", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const { dataIds } = seedDevice(db, {
        dataKeys: [{ key: "state", category: "on_off_state" }],
      });
      events.length = 0;

      manager.addDataBinding(eq.id, dataIds[0], "state");

      const updated = events.filter((e) => e.type === "equipment.updated");
      expect(updated).toHaveLength(1);
      if (updated[0].type === "equipment.updated") {
        expect(updated[0].equipment.id).toBe(eq.id);
      }
    });

    it("removeDataBinding emits equipment.updated", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const { dataIds } = seedDevice(db, {
        dataKeys: [{ key: "state", category: "on_off_state" }],
      });
      const binding = manager.addDataBinding(eq.id, dataIds[0], "state");
      events.length = 0;

      manager.removeDataBinding(eq.id, binding.id);

      const updated = events.filter((e) => e.type === "equipment.updated");
      expect(updated).toHaveLength(1);
    });

    it("setHistorize emits equipment.updated", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const { dataIds } = seedDevice(db, {
        dataKeys: [{ key: "state", category: "on_off_state" }],
      });
      const binding = manager.addDataBinding(eq.id, dataIds[0], "state");
      events.length = 0;

      manager.setHistorize(binding.id, 1);

      const updated = events.filter((e) => e.type === "equipment.updated");
      expect(updated).toHaveLength(1);
    });

    it("addOrderBinding emits equipment.updated", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        orderKeys: [{ key: "state", category: "toggle_power" }],
      });
      events.length = 0;

      manager.addOrderBinding(eq.id, orderIds[0], "state");

      const updated = events.filter((e) => e.type === "equipment.updated");
      expect(updated).toHaveLength(1);
    });

    it("removeOrderBinding emits equipment.updated", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        orderKeys: [{ key: "state", category: "toggle_power" }],
      });
      const binding = manager.addOrderBinding(eq.id, orderIds[0], "state");
      events.length = 0;

      manager.removeOrderBinding(eq.id, binding.id);

      const updated = events.filter((e) => e.type === "equipment.updated");
      expect(updated).toHaveLength(1);
    });
  });

  describe("getDataBindingsWithValues", () => {
    it("returns bindings with resolved device data values", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const { dataIds } = seedDevice(db, {
        name: "Variateur",
        dataKeys: [
          { key: "state", category: "on_off_state", value: JSON.stringify(true) },
          { key: "brightness", category: "light_brightness", value: JSON.stringify(180) },
        ],
      });
      manager.addDataBinding(eq.id, dataIds[0], "state");
      manager.addDataBinding(eq.id, dataIds[1], "brightness");

      const bindings = manager.getDataBindingsWithValues(eq.id);
      expect(bindings).toHaveLength(2);

      const stateBinding = bindings.find((b) => b.alias === "state");
      expect(stateBinding!.value).toBe(true);
      expect(stateBinding!.deviceName).toBe("Variateur");

      const brightnessBinding = bindings.find((b) => b.alias === "brightness");
      expect(brightnessBinding!.value).toBe(180);
    });
  });

  // ============================================================
  // OrderBinding
  // ============================================================

  describe("addOrderBinding", () => {
    it("creates an order binding", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        orderKeys: [{ key: "state" }],
      });

      const binding = manager.addOrderBinding(eq.id, orderIds[0], "state");
      expect(binding.alias).toBe("state");
    });

    it.skip("allows same alias with different device orders (multi-device)", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const device1 = seedDevice(db, { name: "D1", orderKeys: [{ key: "state" }] });
      const device2 = seedDevice(db, { name: "D2", orderKeys: [{ key: "state" }] });

      manager.addOrderBinding(eq.id, device1.orderIds[0], "state");
      manager.addOrderBinding(eq.id, device2.orderIds[0], "state");

      const details = manager.getByIdWithDetails(eq.id);
      expect(details!.orderBindings).toHaveLength(2);
    });

    it("rejects duplicate (alias + same device order)", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const { orderIds } = seedDevice(db, { orderKeys: [{ key: "state" }] });

      manager.addOrderBinding(eq.id, orderIds[0], "state");
      expect(() => {
        manager.addOrderBinding(eq.id, orderIds[0], "state");
      }).toThrow(EquipmentError);
    });
  });

  // ============================================================
  // Order execution
  // ============================================================

  describe("executeOrder", () => {
    it("publishes MQTT message to bound device", async () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_onoff", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "Switch",
        orderKeys: [{ key: "state" }],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");

      events = [];
      await manager.executeOrder(eq.id, "state", "ON");

      expect(mockPublished).toHaveLength(1);
      expect(mockPublished[0].topic).toBe("z2m/Switch/set");
      expect(JSON.parse(mockPublished[0].payload)).toEqual({ state: "ON" });

      const execEvents = events.filter((e) => e.type === "equipment.order.executed");
      expect(execEvents).toHaveLength(1);
    });

    // Sequence of (relay key, on?) actually dispatched, wire-value agnostic.
    const dispatchSeq = () =>
      mockPublished.map((p) => {
        const payload = JSON.parse(p.payload) as Record<string, unknown>;
        const k = Object.keys(payload)[0];
        return { k, on: payload[k] === true || payload[k] === "ON" };
      });

    it("accepts the ups type and rejects an unknown one (spec 156)", () => {
      const zone = zoneManager.create({ name: "Baie" });
      const eq = manager.create({ name: "Onduleur baie", type: "ups", zoneId: zone.id });
      expect(eq.type).toBe("ups");
      expect(manager.getById(eq.id)?.type).toBe("ups");

      expect(() =>
        manager.create({
          name: "Nope",
          type: "not_a_type" as unknown as "ups",
          zoneId: zone.id,
        }),
      ).toThrow(/Invalid equipment type/);
    });

    it("accepts the ev_charger type (spec 182)", () => {
      const zone = zoneManager.create({ name: "Garage" });
      const eq = manager.create({ name: "Borne", type: "ev_charger", zoneId: zone.id });
      expect(eq.type).toBe("ev_charger");
      expect(manager.getById(eq.id)?.type).toBe("ev_charger");
    });

    it("binds an EV charger under its contract aliases through the API path (spec 182)", () => {
      const zone = zoneManager.create({ name: "Garage" });
      const { deviceId } = seedDevice(db, {
        name: "dé charger",
        dataKeys: [
          // A vendor point whose key equals a contract alias, listed first:
          // the contract point must still win the alias.
          { key: "vehicle", type: "text", category: "generic" },
          { key: "charge", type: "boolean", category: "on_off_state" },
          { key: "vehicleState", type: "enum", category: "ev_vehicle_state" },
          { key: "watts", type: "number", category: "power" },
          { key: "temperature", type: "number", category: "temperature" },
          { key: "status", type: "text", category: "generic" },
        ],
        orderKeys: [
          { key: "charge", type: "boolean", category: "toggle_power" },
          { key: "current", type: "number", category: "set_ev_charge_current" },
          { key: "plugInAction", type: "enum" },
        ],
      });
      const eq = manager.createWithAutoBindings({
        name: "Borne",
        type: "ev_charger",
        zoneId: zone.id,
        deviceIds: [deviceId],
      });
      const data = Object.fromEntries(eq.dataBindings.map((b) => [b.key, b.alias]));
      const orders = Object.fromEntries(eq.orderBindings.map((b) => [b.key, b.alias]));
      expect(data.charge).toBe("state");
      expect(data.vehicleState).toBe("vehicle");
      expect(data.watts).toBe("power");
      // Out of the zone room average.
      expect(data.temperature).toBe("charger_temperature");
      expect(data.status).toBe("status");
      // The vendor point named `vehicle` cannot take the alias from the
      // contract point: it is numbered, as the form does (spec 267).
      expect(data.vehicle).toBe("vehicle_2");
      // A setting of the charger is no longer bound, as in the form.
      expect(orders).toEqual({ charge: "state", current: "charge_current" });
    });

    it.each([true, false])(
      "binds a heater through the API path, pilot wire: %s (spec 217)",
      (pilot) => {
        const zone = zoneManager.create({ name: "Salon" });
        const { deviceId } = seedDevice(db, {
          name: "module",
          dataKeys: [
            { key: "state", type: "boolean", category: "on_off_state" },
            { key: "power", type: "number", category: "power" },
            ...(pilot ? [{ key: "wire", type: "enum", category: "pilot_wire_mode" }] : []),
          ],
          orderKeys: [
            { key: "state", type: "boolean", category: "toggle_power" },
            ...(pilot ? [{ key: "wire", type: "enum", category: "set_pilot_wire_mode" }] : []),
          ],
        });
        const eq = manager.createWithAutoBindings({
          name: "Radiateur",
          type: "heater",
          zoneId: zone.id,
          deviceIds: [deviceId],
        });
        const wire = pilot ? "pilot_wire_mode" : "state";
        expect(eq.dataBindings.map((b) => b.alias).sort()).toEqual([wire, "power"].sort());
        expect(eq.orderBindings.map((b) => b.alias)).toEqual([wire]);
      },
    );

    it.each(["washing_machine", "appliance"] as const)(
      "binds a %s under the cycle contract through the API path (spec 246)",
      (type) => {
        const zone = zoneManager.create({ name: "Buanderie" });
        const { deviceId } = seedDevice(db, {
          name: "Machine",
          dataKeys: [
            // A maker point whose key equals a contract alias, listed first.
            { key: "state", type: "text", category: "generic" },
            { key: "status", type: "enum", category: "appliance_state" },
            { key: "programPhase", type: "enum", category: "cycle_phase" },
            { key: "left", type: "number", category: "cycle_remaining_time" },
            { key: "eco_kwh", type: "number", category: "session_energy" },
            { key: "signal_door", type: "enum", category: "appliance_door" },
            { key: "detergent_level_1", type: "number", category: "generic" },
          ],
        });
        const eq = manager.createWithAutoBindings({
          name: "Lave-linge",
          type,
          zoneId: zone.id,
          deviceIds: [deviceId],
        });
        const aliasOf = Object.fromEntries(eq.dataBindings.map((b) => [b.key, b.alias]));
        expect(aliasOf).toEqual({
          status: "state",
          programPhase: "phase",
          left: "remaining_time",
          eco_kwh: "cycle_energy",
          signal_door: "door",
          detergent_level_1: "detergent_level_1",
          // Numbered, not lost: it is what the panel lists under Other data.
          state: "state_2",
        });
      },
    );

    it.each(["washing_machine", "appliance"] as const)(
      "binds only what a plug measures on a %s, never its relay nor its command (spec 246)",
      (type) => {
        const zone = zoneManager.create({ name: "Buanderie" });
        const { deviceId } = seedDevice(db, {
          name: "Prise",
          dataKeys: [
            { key: "state", type: "boolean", category: "on_off_state" },
            { key: "power", type: "number", category: "power" },
            { key: "energy", type: "number", category: "energy" },
          ],
          orderKeys: [{ key: "state", type: "boolean", category: "toggle_power" }],
        });
        const eq = manager.createWithAutoBindings({
          name: "Lave-linge",
          type,
          zoneId: zone.id,
          deviceIds: [deviceId],
        });
        // `state` stays free for the recipe that reads the watts (spec 214).
        expect(eq.dataBindings.map((b) => b.alias).sort()).toEqual(["energy", "power"]);
        expect(eq.orderBindings).toEqual([]);
      },
    );

    it("keeps `power` for the watts when the machine also reports an on/off (spec 246)", () => {
      const zone = zoneManager.create({ name: "Buanderie" });
      const washer = seedDevice(db, {
        name: "Washer",
        dataKeys: [
          { key: "power", type: "boolean", category: "on_off_state" },
          { key: "state", type: "enum", category: "appliance_state" },
        ],
      });
      const plug = seedDevice(db, {
        name: "Prise",
        dataKeys: [{ key: "power", type: "number", category: "power" }],
      });
      const eq = manager.createWithAutoBindings({
        name: "Lave-linge",
        type: "washing_machine",
        zoneId: zone.id,
        deviceIds: [washer.deviceId, plug.deviceId],
      });
      const byAlias = Object.fromEntries(
        eq.dataBindings.map((b) => [b.alias, [b.type, b.category]]),
      );
      expect(byAlias).toEqual({
        on: ["boolean", "on_off_state"],
        state: ["enum", "appliance_state"],
        power: ["number", "power"],
      });
    });

    describe("a media player (spec 256)", () => {
      const TV = {
        name: "TV",
        // A maker's names, in an order that would let its own keys win.
        dataKeys: [
          { key: "volume", type: "text", category: "generic" },
          { key: "rssi", type: "number", category: "rssi" },
          { key: "onoff", type: "boolean", category: "on_off_state" },
          { key: "source", type: "enum", category: "media_input" },
          { key: "level", type: "number", category: "media_volume" },
          { key: "muted", type: "boolean", category: "media_mute" },
          { key: "tuner", type: "text", category: "media_channel" },
        ],
        orderKeys: [
          { key: "switch", type: "boolean", category: "toggle_power" },
          { key: "launch", type: "enum", category: "set_input" },
          { key: "setLevel", type: "number", category: "set_volume" },
          { key: "muting", type: "boolean", category: "toggle_mute" },
          { key: "button", type: "enum", category: "media_key" },
          { key: "reboot", type: "boolean", category: "generic" },
        ],
      };
      // Its relay is filed like the TV's own on/off.
      const PLUG = {
        name: "Prise",
        dataKeys: [
          { key: "state", type: "boolean", category: "on_off_state" },
          { key: "power", type: "number", category: "power" },
          { key: "energy", type: "number", category: "energy" },
          { key: "voltage", type: "number", category: "voltage" },
        ],
        orderKeys: [{ key: "relay", type: "boolean", category: "toggle_power" }],
      };
      const create = (...devices: Parameters<typeof seedDevice>[1][]) => {
        const zone = zoneManager.create({ name: "Salon" });
        return manager.createWithAutoBindings({
          name: "TV",
          type: "media_player",
          zoneId: zone.id,
          deviceIds: devices.map((d) => seedDevice(db, d).deviceId),
        });
      };
      const aliases = (list: { key: string; alias: string }[]) =>
        Object.fromEntries(list.map((b) => [b.key, b.alias]));

      it("binds the points of the contract, and only those", () => {
        const eq = create(TV);
        expect(aliases(eq.dataBindings)).toEqual({
          onoff: "state",
          source: "input_source",
          level: "volume",
          muted: "mute",
          tuner: "channel",
          volume: "volume_2",
        });
        expect(aliases(eq.orderBindings)).toEqual({
          switch: "state",
          launch: "input_source",
          setLevel: "volume",
          muting: "mute",
          button: "key",
        });
      });

      it.each([
        ["TV first", [TV, PLUG]],
        ["plug first", [PLUG, TV]],
      ])("binds a plug beside it like any device: %s", (_, devices) => {
        const eq = create(...devices);
        const byAlias = Object.fromEntries(eq.dataBindings.map((b) => [b.alias, b]));
        // `state` is the TV's own, never the relay of the plug.
        expect(byAlias.state).toMatchObject({ key: "onoff", category: "on_off_state" });
        expect(Object.keys(byAlias).filter((a) => a.startsWith("state_"))).toEqual([]);
        expect(byAlias.voltage).toMatchObject({ type: "number", category: "voltage" });
        expect(byAlias.power).toMatchObject({ type: "number", category: "power" });
        expect(byAlias.energy).toMatchObject({ type: "number", category: "energy" });
        // Both commands are bound: the TV's is `state`, whatever was chosen first.
        expect(aliases(eq.orderBindings)).toMatchObject({ switch: "state", relay: "state_2" });
      });

      it("tries a key once, and power twice", async () => {
        vi.useFakeTimers();
        try {
          const eq = create(TV);
          failOnceOrderKeys.add("button");
          const key = manager.executeOrder(eq.id, "key", "digit_5");
          await vi.advanceTimersByTimeAsync(5000);
          // The first attempt fails, a second one would pass.
          expect((await key).success).toBe(false);

          failOnceOrderKeys.add("switch");
          const power = manager.executeOrder(eq.id, "state", true);
          await vi.advanceTimersByTimeAsync(5000);
          expect((await power).success).toBe(true);
        } finally {
          vi.useRealTimers();
        }
      });
    });

    it("binds an electric vehicle under its contract aliases through the API path (spec 183)", () => {
      const zone = zoneManager.create({ name: "Garage" });
      const { deviceId } = seedDevice(db, {
        name: "Rafale",
        dataKeys: [
          // A maker point whose key equals a contract alias, listed first.
          { key: "range", type: "number", category: "generic" },
          { key: "batteryLevel", type: "number", category: "battery_level" },
          { key: "batteryAutonomy", type: "number", category: "ev_range" },
          { key: "plugStatus", type: "boolean", category: "ev_plugged" },
          { key: "chargingStatus", type: "enum", category: "ev_charging_state" },
          { key: "timestamp", type: "text", category: "ev_reported_at" },
          { key: "totalMileage", type: "number", category: "ev_mileage" },
          { key: "socTarget", type: "number", category: "ev_charge_limit" },
          { key: "fuelAutonomy", type: "number", category: "generic" },
        ],
        orderKeys: [
          { key: "lights", type: "boolean", category: "wake" },
          { key: "chargeStart", type: "boolean", category: "ev_charge_start" },
          { key: "setSoc", type: "number", category: "set_ev_charge_limit" },
          { key: "readNow", type: "boolean", category: "ev_refresh" },
        ],
      });
      const eq = manager.createWithAutoBindings({
        name: "Rafale",
        type: "electric_vehicle",
        zoneId: zone.id,
        deviceIds: [deviceId],
      });
      const data = Object.fromEntries(eq.dataBindings.map((b) => [b.key, b.alias]));
      const orders = Object.fromEntries(eq.orderBindings.map((b) => [b.key, b.alias]));
      expect(data).toMatchObject({
        batteryLevel: "battery_level",
        batteryAutonomy: "range",
        plugStatus: "plugged",
        chargingStatus: "charging_state",
        timestamp: "reported_at",
        totalMileage: "mileage",
        socTarget: "charge_limit",
        fuelAutonomy: "fuelAutonomy",
      });
      // The maker point named `range` cannot take the alias from the contract.
      expect(data.range).toBe("range_2");
      // `charge_limit` is both a data and an order alias: separate tables.
      expect(orders).toEqual({
        lights: "wake",
        chargeStart: "charge_start",
        setSoc: "charge_limit",
        readNow: "refresh",
      });
    });

    it("never keeps an energy profile on an electric vehicle (spec 183 FR5)", () => {
      const zone = zoneManager.create({ name: "Garage" });
      const eq = manager.create({ name: "Borne", type: "ev_charger", zoneId: zone.id });
      const profile = {
        class: "deferrable" as const,
        nominalPowerW: 1800,
        minOnS: 600,
        minOffS: 300,
      };
      manager.update(eq.id, { energyProfile: profile });
      expect(manager.getById(eq.id)?.energyProfile).toBeTruthy();
      // Re-typed as a car: the carried-over profile is cleared.
      manager.update(eq.id, { type: "electric_vehicle" });
      expect(manager.getById(eq.id)?.energyProfile ?? null).toBeNull();
      // And a profile sent for a car is refused (cleared).
      manager.update(eq.id, { energyProfile: profile });
      expect(manager.getById(eq.id)?.energyProfile ?? null).toBeNull();
    });

    it("binds a home battery by category, without its orders (spec 258)", () => {
      const zone = zoneManager.create({ name: "Garage" });
      const { deviceId } = seedDevice(db, {
        name: "Pack",
        dataKeys: [
          { key: "power", type: "number", category: "battery_power" },
          { key: "electricLevel", type: "number", category: "battery_level" },
          { key: "cycles", type: "number", category: "generic" },
        ],
        orderKeys: [{ key: "outputLimit", type: "number" }],
      });
      const eq = manager.createWithAutoBindings({
        name: "Batterie",
        type: "home_battery",
        zoneId: zone.id,
        deviceIds: [deviceId],
      });
      expect(Object.fromEntries(eq.dataBindings.map((b) => [b.key, b.alias]))).toEqual({
        power: "battery_power",
        electricLevel: "battery_level",
        cycles: "cycles",
      });
      expect(eq.orderBindings).toEqual([]);
    });

    describe("a meter on the home battery's cable (spec 258)", () => {
      const n = (key: string, category: string, value = "1900") => ({
        key,
        type: "number",
        category,
        value,
      });
      const clamp = () => seedDevice(db, { name: "Pince", dataKeys: [n("power", "power")] });
      const create = (type: EquipmentType, deviceIds: string[], invertDirection?: boolean) =>
        manager.createWithAutoBindings({
          name: `Un ${type}`,
          type,
          zoneId: zoneManager.create({ name: `Z ${Math.random()}` }).id,
          deviceIds,
          invertDirection,
        });
      const bound = (eq: { dataBindings: { key: string; alias: string; category: string }[] }) =>
        eq.dataBindings.map((b) => [b.key, b.alias, b.category]).sort();

      it("gives the battery its power, and the maker's device its level", () => {
        const maker = seedDevice(db, {
          name: "Pack",
          dataKeys: [n("p", "battery_power"), n("soc", "battery_level")],
        });
        // The meter wins, whatever the order.
        expect(bound(create("home_battery", [maker.deviceId, clamp().deviceId]))).toEqual([
          ["power", "battery_power", "battery_power"],
          ["soc", "battery_level", "battery_level"],
        ]);
      });

      it("leaves a hybrid inverter its grid and its panels", () => {
        const { deviceId, dataIds } = seedDevice(db, {
          name: "Hybride",
          dataKeys: [n("grid", "power"), n("pv", "power"), n("bat", "battery_power")],
        });
        const grid = create("sensor", []);
        manager.addDataBinding(grid.id, dataIds[0], "power");
        expect(bound(create("home_battery", [deviceId]))).toEqual([
          ["bat", "battery_power", "battery_power"],
        ]);
      });

      it("creates nothing without a power", () => {
        const { deviceId } = seedDevice(db, { dataKeys: [n("soc", "battery_level")] });
        expect(() => create("home_battery", [deviceId])).toThrow(
          "None of these devices measures a battery's power",
        );
        expect(manager.getAll()).toEqual([]);
      });

      it("turns the sign once, in what is read and in what is announced", () => {
        const { deviceId, dataIds } = clamp();
        const eq = create("home_battery", [deviceId], true);
        expect(eq.dataBindings[0].value).toBe(-1900);
        events = [];
        eventBus.emit({
          type: "device.data.updated",
          deviceId,
          deviceName: "Pince",
          dataId: dataIds[0],
          key: "power",
          value: 800,
          previous: 1900,
          timestamp: new Date().toISOString(),
        });
        expect(events.find((e) => e.type === "equipment.data.changed")).toMatchObject({
          alias: "battery_power",
          value: -800,
          previous: -1900,
        });
        manager.update(eq.id, { invertDirection: false });
        expect(manager.getDataBindingsWithValues(eq.id)[0].value).toBe(1900);
      });

      it("never feeds a submeter too, whichever came first", () => {
        const first = clamp();
        const meter = create("energy_meter", [first.deviceId]);
        expect(() => create("home_battery", [first.deviceId])).toThrow(
          "This meter already feeds an equipment: Un energy_meter",
        );
        expect(manager.getAll()).toHaveLength(1);
        manager.delete(meter.id);
        create("home_battery", [first.deviceId]);
        const other = manager.create({
          name: "Compteur",
          type: "energy_meter",
          zoneId: zoneManager.create({ name: "Cave" }).id,
        });
        expect(() => manager.addDataBinding(other.id, first.dataIds[0], "power")).toThrow(
          "This meter already feeds an equipment: Un home_battery",
        );
      });
    });

    it.each(["energy_meter", "switch"] as const)(
      "keeps the energy counter of the battery's meter from a %s (spec 258)",
      (type) => {
        const zone = zoneManager.create({ name: "Garage" });
        const plug = seedDevice(db, {
          name: "Prise",
          dataKeys: [
            { key: "energy", type: "number", category: "energy" },
            { key: "power", type: "number", category: "power" },
          ],
        });
        const make = (t: EquipmentType) =>
          manager.createWithAutoBindings({
            name: `Un ${t}`,
            type: t,
            zoneId: zone.id,
            deviceIds: [plug.deviceId],
          });
        const battery = make("home_battery");
        // Nothing of the cable is read twice, the counter included.
        expect(make(type).dataBindings).toEqual([]);
        manager.delete(battery.id);

        // The other way round: an equipment that holds the counter alone.
        const holder = manager.create({ name: "Compteur", type, zoneId: zone.id });
        manager.addDataBinding(holder.id, plug.dataIds[0], "energy");
        expect(() => make("home_battery")).toThrow(
          "This meter already feeds an equipment: Compteur",
        );
      },
    );

    it("takes the free channel of a clamp whose other one is the grid's (spec 258)", () => {
      const zone = zoneManager.create({ name: "Garage" });
      const clamp = seedDevice(db, {
        name: "Pince",
        dataKeys: [
          { key: "energy_a", type: "number", category: "energy" },
          { key: "power_a", type: "number", category: "power" },
          { key: "power_b", type: "number", category: "power" },
        ],
      });
      const grid = manager.create({ name: "Réseau", type: "main_energy_meter", zoneId: zone.id });
      manager.addDataBinding(grid.id, clamp.dataIds[0], "energy");
      manager.addDataBinding(grid.id, clamp.dataIds[1], "power");
      const battery = manager.createWithAutoBindings({
        name: "Batterie",
        type: "home_battery",
        zoneId: zone.id,
        deviceIds: [clamp.deviceId],
      });
      expect(battery.dataBindings.map((b) => b.key)).toEqual(["power_b"]);
    });

    it("accepts one enabled home battery, whatever the way in (spec 258)", () => {
      const zone = zoneManager.create({ name: "Garage" });
      const first = manager.create({ name: "Batterie", type: "home_battery", zoneId: zone.id });
      const second = () => manager.create({ name: "Autre", type: "home_battery", zoneId: zone.id });
      expect(second).toThrow("A home battery already exists: Batterie");
      try {
        second();
      } catch (err) {
        expect((err as EquipmentError).status).toBe(409);
      }

      // Its own update is not a second one.
      expect(manager.update(first.id, { name: "Batterie 2" })!.name).toBe("Batterie 2");

      // Replaced: the old one is disabled, then cannot be enabled again.
      manager.update(first.id, { enabled: false });
      const other = second();
      expect(() => manager.update(first.id, { enabled: true })).toThrow(EquipmentError);
      expect(manager.getById(first.id)!.enabled).toBe(false);

      // Nor by a type change.
      const sensor = manager.create({ name: "Capteur", type: "sensor", zoneId: zone.id });
      const pack = seedDevice(db, {
        dataKeys: [{ key: "p", type: "number", category: "battery_power" }],
      });
      manager.addDataBinding(sensor.id, pack.dataIds[0], "p");
      expect(() => manager.update(sensor.id, { type: "home_battery" })).toThrow(
        "A home battery already exists: Autre",
      );
      manager.delete(other.id);
      expect(manager.update(sensor.id, { type: "home_battery" })!.type).toBe("home_battery");
    });

    describe("a change of type that a creation would refuse (spec 267)", () => {
      const make = (type: EquipmentType, name: string = type) =>
        manager.create({ name, type, zoneId: zoneManager.create({ name: `Z ${name}` }).id });
      const refusal = (id: string, type: EquipmentType): string => {
        const before = manager.getById(id);
        try {
          manager.update(id, { type, name: "Autre nom" });
        } catch (err) {
          expect(manager.getById(id)).toEqual(before);
          return `${(err as EquipmentError).status} ${(err as EquipmentError).message}`;
        }
        return "accepted";
      };

      it.each([
        ["main_energy_meter", "409 A main energy meter already exists"],
        ["energy_production_meter", "409 A production energy meter already exists"],
      ] as const)("a second %s", (type, message) => {
        const first = make(type);
        const other = make("energy_meter");
        expect(refusal(other.id, type)).toBe(message);
        // Two of them already, as some installations may have: the present type is accepted.
        db.prepare("UPDATE equipments SET type = ? WHERE id = ?").run(type, other.id);
        expect(manager.update(other.id, { type, name: "Deux" })!.name).toBe("Deux");
        manager.delete(other.id);
        manager.delete(first.id);
        expect(manager.update(make("sensor").id, { type })!.type).toBe(type);
      });

      it("a home battery without the power of one, or on a meter another equipment reads", () => {
        const clamp = seedDevice(db, {
          dataKeys: [{ key: "power", type: "number", category: "power" }],
        });
        const meter = make("energy_meter");
        const none =
          "400 This equipment does not read a battery's power. Create a home battery from the device that measures it instead.";
        expect(refusal(meter.id, "home_battery")).toBe(none);
        const binding = manager.addDataBinding(meter.id, clamp.dataIds[0], "power");
        // Under this name it would stay a consumption.
        expect(refusal(meter.id, "home_battery")).toBe(none);
        manager.removeDataBinding(meter.id, binding.id);
        manager.addDataBinding(meter.id, clamp.dataIds[0], "battery_power");
        const other = make("switch", "Prise");
        manager.addDataBinding(other.id, clamp.dataIds[0], "power");
        expect(refusal(meter.id, "home_battery")).toBe(
          "409 This meter already feeds an equipment: Prise",
        );
        manager.delete(other.id);
        expect(manager.update(meter.id, { type: "home_battery" })!.type).toBe("home_battery");
      });

      it("accepts the others as before", () => {
        make("main_energy_meter");
        const plug = make("switch");
        for (const type of ["electric_vehicle", "gate", "energy_meter", "sensor"] as const) {
          expect(manager.update(plug.id, { type })!.type).toBe(type);
        }
      });
    });

    it("never keeps an energy profile on a home battery (spec 258)", () => {
      const zone = zoneManager.create({ name: "Garage" });
      const eq = manager.create({ name: "Batterie", type: "home_battery", zoneId: zone.id });
      manager.update(eq.id, {
        energyProfile: { class: "deferrable", nominalPowerW: 1800, minOnS: 600, minOffS: 300 },
      });
      expect(manager.getById(eq.id)?.energyProfile ?? null).toBeNull();
    });

    it("VMC speed order decomposes to break-before-make relay orders (spec 153)", async () => {
      const zone = zoneManager.create({ name: "Buanderie" });
      const eq = manager.create({ name: "VMC", type: "vmc", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "MiniDuo",
        orderKeys: [{ key: "l1" }, { key: "l2" }],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "low");
      manager.addOrderBinding(eq.id, orderIds[1], "high");

      // V2 = break low, then make high.
      await manager.executeOrder(eq.id, "speed", "v2");
      expect(dispatchSeq()).toEqual([
        { k: "l1", on: false },
        { k: "l2", on: true },
      ]);

      // V1 = break high, then make low.
      mockPublished = [];
      await manager.executeOrder(eq.id, "speed", "v1");
      expect(dispatchSeq()).toEqual([
        { k: "l2", on: false },
        { k: "l1", on: true },
      ]);

      // A `speed` data change is emitted optimistically.
      const speedEvents = events.filter(
        (e) => e.type === "equipment.data.changed" && e.alias === "speed",
      );
      expect(speedEvents.length).toBeGreaterThan(0);
    });

    it("a VMC speed change reports its relay steps and one composite order (#1122)", async () => {
      const zone = zoneManager.create({ name: "Buanderie" });
      const eq = manager.create({ name: "VMC", type: "vmc", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "MiniDuo",
        orderKeys: [{ key: "l1" }, { key: "l2" }],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "low");
      manager.addOrderBinding(eq.id, orderIds[1], "high");
      const source = { kind: "recipe" as const, instanceId: "i-1", recipeName: "VMC" };
      events.length = 0;

      await manager.executeOrder(eq.id, "speed", "off", source);

      const executed = events.flatMap((e) => (e.type === "equipment.order.executed" ? [e] : []));
      expect(executed.map((e) => [e.orderAlias, e.partOf, e.composite])).toEqual([
        ["high", "speed", undefined],
        ["low", "speed", undefined],
        ["speed", undefined, true],
      ]);
      expect(executed[2]).toMatchObject({ value: "off", source });
    });

    it("an aborted VMC speed change reports no composite order (#1122)", async () => {
      vi.useFakeTimers();
      try {
        const zone = zoneManager.create({ name: "Cave" });
        const eq = manager.create({ name: "VMC", type: "vmc", zoneId: zone.id });
        const { orderIds } = seedDevice(db, {
          name: "MiniDuo",
          orderKeys: [{ key: "l1" }, { key: "l2" }],
        });
        manager.addOrderBinding(eq.id, orderIds[0], "low");
        manager.addOrderBinding(eq.id, orderIds[1], "high");
        failOrderKeys.add("l1");
        events.length = 0;

        const p = manager.executeOrder(eq.id, "speed", "v2");
        await vi.advanceTimersByTimeAsync(5000);
        await p;

        expect(events.some((e) => e.type === "equipment.order.executed" && e.composite)).toBe(
          false,
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("an aborted VMC speed change still reports the relays it switched (#1122)", async () => {
      vi.useFakeTimers();
      try {
        const zone = zoneManager.create({ name: "Cave" });
        const eq = manager.create({ name: "VMC", type: "vmc", zoneId: zone.id });
        const { orderIds } = seedDevice(db, {
          name: "MiniDuo",
          orderKeys: [{ key: "l1" }, { key: "l2" }],
        });
        manager.addOrderBinding(eq.id, orderIds[0], "low");
        manager.addOrderBinding(eq.id, orderIds[1], "high");
        // V2 = break low (l1, succeeds), then make high (l2, fails).
        failOrderKeys.add("l2");
        events.length = 0;

        const p = manager.executeOrder(eq.id, "speed", "v2");
        await vi.advanceTimersByTimeAsync(5000);
        const res = await p;

        expect(res.success).toBe(false);
        const summaries = events.flatMap((e) =>
          e.type === "equipment.order.executed" && e.composite ? [[e.orderAlias, e.value]] : [],
        );
        expect(summaries).toEqual([["low", false]]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("rejects V2 on a single-speed VMC (no high relay)", async () => {
      const zone = zoneManager.create({ name: "WC" });
      const eq = manager.create({ name: "Extracteur", type: "vmc", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "Relay",
        orderKeys: [{ key: "state" }],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "low");

      await expect(manager.executeOrder(eq.id, "speed", "v2")).rejects.toThrow(/V2/i);
    });

    it("aborts and never energizes the target when the break step fails (spec 153)", async () => {
      vi.useFakeTimers();
      try {
        const zone = zoneManager.create({ name: "Cave" });
        const eq = manager.create({ name: "VMC", type: "vmc", zoneId: zone.id });
        const { orderIds } = seedDevice(db, {
          name: "MiniDuo",
          orderKeys: [{ key: "l1" }, { key: "l2" }],
        });
        manager.addOrderBinding(eq.id, orderIds[0], "low");
        manager.addOrderBinding(eq.id, orderIds[1], "high");

        // V2 = break low (l1) then make high (l2). Make the break fail.
        failOrderKeys.add("l1");
        const p = manager.executeOrder(eq.id, "speed", "v2");
        await vi.advanceTimersByTimeAsync(5000); // elapse the dispatch retry
        const res = await p;

        expect(res.success).toBe(false);
        // The high winding (l2) must NEVER be energized after a failed break.
        expect(mockPublished.some((m) => m.payload.includes("l2"))).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it.skip("dispatches to multiple devices (multi-device)", async () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "All Lights", type: "light_onoff", zoneId: zone.id });
      const d1 = seedDevice(db, { name: "L1", orderKeys: [{ key: "state" }] });
      const d2 = seedDevice(db, { name: "L2", orderKeys: [{ key: "state" }] });
      manager.addOrderBinding(eq.id, d1.orderIds[0], "state");
      manager.addOrderBinding(eq.id, d2.orderIds[0], "state");

      await manager.executeOrder(eq.id, "state", "ON");

      expect(mockPublished).toHaveLength(2);
      expect(mockPublished.map((p) => p.topic).sort()).toEqual(["z2m/L1/set", "z2m/L2/set"]);
    });

    it("throws for non-existent equipment", async () => {
      await expect(manager.executeOrder("non-existent", "state", "ON")).rejects.toThrow(
        EquipmentError,
      );
    });

    it("throws for disabled equipment", async () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_onoff", zoneId: zone.id });
      manager.update(eq.id, { enabled: false });

      await expect(manager.executeOrder(eq.id, "state", "ON")).rejects.toThrow(/disabled/i);
    });

    it("throws for non-existent alias", async () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_onoff", zoneId: zone.id });

      await expect(manager.executeOrder(eq.id, "non-existent", "ON")).rejects.toThrow(/not found/i);
    });

    it("throws when integration not found", async () => {
      // Create a manager with a registry that returns undefined (no integration)
      const emptyRegistry = { getById: () => undefined };
      const noIntegrationManager = new EquipmentManager(
        db,
        eventBus,
        emptyRegistry as any,
        deviceManager,
        logger,
      );
      const zone = zoneManager.create({ name: "Salon" });
      const eq = noIntegrationManager.create({
        name: "Spots",
        type: "light_onoff",
        zoneId: zone.id,
      });
      const { orderIds } = seedDevice(db, { orderKeys: [{ key: "state" }] });
      noIntegrationManager.addOrderBinding(eq.id, orderIds[0], "state");

      await expect(noIntegrationManager.executeOrder(eq.id, "state", "ON")).rejects.toThrow(
        /integration/i,
      );
    });

    it("dispatches via dispatchOrder with orderKey", async () => {
      const zone = zoneManager.create({ name: "Garage" });
      const eq = manager.create({ name: "Gate", type: "gate", zoneId: zone.id });
      const { orderIds } = seedDevice(db, { name: "garage", orderKeys: [{ key: "R1" }] });
      manager.addOrderBinding(eq.id, orderIds[0], "command");

      await manager.executeOrder(eq.id, "command", "latch");

      expect(mockPublished).toHaveLength(1);
      expect(JSON.parse(mockPublished[0].payload)).toEqual({ R1: "latch" });
    });

    // #1621 — only the first contact was read, and a silent reed counted as closed.
    it.each([
      ["RS1", "RS2", "generic", "1", "0", "open"],
      ["RS1", "RS2", "generic", "0", "1", "open"],
      ["RS1", "RS2", "generic", "1", "1", "closed"],
      ["RS1", "RS2", "generic", "1", undefined, "unknown"],
      ["left", "right", "contact_door", "true", "false", "open"],
      ["left", "right", "contact_door", "false", "true", "open"],
      ["left", "right", "contact_door", "true", "true", "closed"],
      ["left", "right", "contact_door", "true", undefined, "unknown"],
    ])(
      "a gate with contacts %s and %s (%s) at %s and %s is %s",
      (k1, k2, category, v1, v2, state) => {
        const zone = zoneManager.create({ name: "Garden" });
        const eq = manager.create({ name: "Gate", type: "gate", zoneId: zone.id });
        const { dataIds } = seedDevice(db, {
          name: "gate",
          dataKeys: [
            { key: k1, category, value: v1 },
            { key: k2, category, value: v2 },
          ],
        });
        manager.addDataBinding(eq.id, dataIds[0], "contact");
        manager.addDataBinding(eq.id, dataIds[1], "contact_2");
        const read = manager
          .getDataBindingsWithValues(eq.id)
          .find((b) => b.category === "opening_state")?.value;
        expect(read).toBe(state);
      },
    );

    it("a gate whose contact is gone is unknown, not what the contact last said", () => {
      const eq = manager.create({
        name: "Gate",
        type: "gate",
        zoneId: zoneManager.create({ name: "Garden" }).id,
      });
      const contacts = ["true", "false"].map((value, i) =>
        seedDevice(db, {
          name: `contact ${i}`,
          dataKeys: [{ key: "contact", category: "contact_door", value }],
        }),
      );
      contacts.forEach(({ dataIds }, i) => manager.addDataBinding(eq.id, dataIds[0]!, `c${i}`));
      const state = () =>
        manager.getDataBindingsWithValues(eq.id).find((b) => b.category === "opening_state")?.value;
      const gone = (deviceId: string) =>
        db.prepare("UPDATE devices SET missing_since = datetime('now') WHERE id = ?").run(deviceId);
      expect(state()).toBe("open");
      gone(contacts[1]!.deviceId);
      expect(state()).toBe("closed");
      gone(contacts[0]!.deviceId);
      expect(state()).toBe("unknown");
    });

    it("resolves null to true on a boolean binding (gate momentary command, spec 150)", async () => {
      // GateControl's single button sends null ("just trigger it"). On enum
      // bindings null resolves to the first enum value; on a boolean Zigbee
      // relay it used to reach the wire verbatim and Z2M dropped {state:null}.
      const zone = zoneManager.create({ name: "Garage" });
      const eq = manager.create({ name: "Porte", type: "gate", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "MINI-ZBD",
        orderKeys: [
          {
            key: "state",
            type: "boolean",
            category: "toggle_power",
            valueOn: "ON",
            valueOff: "OFF",
          },
        ],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "command");

      await manager.executeOrder(eq.id, "command", null);

      expect(mockPublished).toHaveLength(1);
      expect(JSON.parse(mockPublished[0].payload)).toEqual({ state: "ON" });
    });

    it("leaves non-empty strings untouched on a boolean binding without wire values", async () => {
      // Pre-2.3.0 z2m plugins rely on raw "ON" strings passing through; only
      // the EMPTY value resolves to true (momentary gate command, spec 150).
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Cloud Switch", type: "light_onoff", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "CloudPlug",
        orderKeys: [{ key: "power", type: "boolean" }],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "power");

      await manager.executeOrder(eq.id, "power", "ON");

      expect(JSON.parse(mockPublished[0].payload)).toEqual({ power: "ON" });
    });

    it("maps boolean values onto declared wire values (issue #360)", async () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Relay", type: "light_onoff", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "WHD02",
        orderKeys: [{ key: "state", type: "boolean", valueOn: "ON", valueOff: "OFF" }],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");

      await manager.executeOrder(eq.id, "state", true);
      await manager.executeOrder(eq.id, "state", false);

      expect(mockPublished).toHaveLength(2);
      expect(JSON.parse(mockPublished[0].payload)).toEqual({ state: "ON" });
      expect(JSON.parse(mockPublished[1].payload)).toEqual({ state: "OFF" });
    });

    it("keeps accepting on/off strings when wire values are declared", async () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Relay", type: "light_onoff", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "WHD02",
        orderKeys: [{ key: "state", type: "boolean", valueOn: "ON", valueOff: "OFF" }],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");

      await manager.executeOrder(eq.id, "state", "ON");
      await manager.executeOrder(eq.id, "state", "off");

      expect(mockPublished).toHaveLength(2);
      expect(JSON.parse(mockPublished[0].payload)).toEqual({ state: "ON" });
      expect(JSON.parse(mockPublished[1].payload)).toEqual({ state: "OFF" });
    });

    it("maps booleans onto non-standard wire values (LOCK/UNLOCK)", async () => {
      const zone = zoneManager.create({ name: "Entrée" });
      const eq = manager.create({ name: "Serrure", type: "light_onoff", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "Lock",
        orderKeys: [{ key: "state", type: "boolean", valueOn: "LOCK", valueOff: "UNLOCK" }],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");

      await manager.executeOrder(eq.id, "state", true);

      expect(JSON.parse(mockPublished[0].payload)).toEqual({ state: "LOCK" });
    });

    it("dispatches booleans untouched when no wire values are declared", async () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Cloud Switch", type: "light_onoff", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "CloudPlug",
        orderKeys: [{ key: "power", type: "boolean" }],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "power");

      await manager.executeOrder(eq.id, "power", true);

      expect(JSON.parse(mockPublished[0].payload)).toEqual({ power: true });
    });

    it("leaves non-boolean-ish values untouched even with wire values declared", async () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Relay", type: "light_onoff", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "WHD02",
        orderKeys: [{ key: "state", type: "boolean", valueOn: "ON", valueOff: "OFF" }],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");

      await manager.executeOrder(eq.id, "state", "TOGGLE");

      expect(JSON.parse(mockPublished[0].payload)).toEqual({ state: "TOGGLE" });
    });

    it("resolves enum value case-insensitively", async () => {
      const zone = zoneManager.create({ name: "Garage" });
      const eq = manager.create({ name: "Light", type: "light_onoff", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "LoraLight",
        orderKeys: [{ key: "state", enumValues: ["on", "off"] }],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");

      await manager.executeOrder(eq.id, "state", "ON");

      expect(mockPublished).toHaveLength(1);
      expect(JSON.parse(mockPublished[0].payload)).toEqual({ state: "on" });
    });

    it("retries a transient dispatch failure and succeeds on the 2nd attempt without raising an alarm", async () => {
      vi.useFakeTimers();
      try {
        const zone = zoneManager.create({ name: "Salon" });
        const eq = manager.create({ name: "Lampe", type: "light_onoff", zoneId: zone.id });
        const { orderIds } = seedDevice(db, {
          name: "Relay",
          orderKeys: [{ key: "state", type: "boolean", valueOn: "ON", valueOff: "OFF" }],
        });
        manager.addOrderBinding(eq.id, orderIds[0], "state");

        // Attempt 1 throws (transient), attempt 2 (after the 2s retry) succeeds.
        failOnceOrderKeys.add("state");
        const p = manager.executeOrder(eq.id, "state", true);
        await vi.advanceTimersByTimeAsync(2000);
        const res = await p;

        expect(res.success).toBe(true);
        // Dispatched exactly once — the failed first attempt published nothing.
        expect(mockPublished).toHaveLength(1);
        expect(JSON.parse(mockPublished[0].payload)).toEqual({ state: "ON" });
        // A transient failure that recovers must not raise an alarm.
        expect(events.some((e) => e.type === "system.alarm.raised")).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it("raises an order-fail alarm once on a persistent failure and resolves it on recovery", async () => {
      vi.useFakeTimers();
      try {
        const zone = zoneManager.create({ name: "Salon" });
        const eq = manager.create({ name: "Lampe", type: "light_onoff", zoneId: zone.id });
        const { orderIds } = seedDevice(db, {
          name: "Relay",
          orderKeys: [{ key: "state", type: "boolean", valueOn: "ON", valueOff: "OFF" }],
        });
        manager.addOrderBinding(eq.id, orderIds[0], "state");

        const raised = () =>
          events.filter(
            (e) => e.type === "system.alarm.raised" && e.alarmId === "order-fail:zigbee2mqtt",
          );
        const resolved = () =>
          events.filter(
            (e) => e.type === "system.alarm.resolved" && e.alarmId === "order-fail:zigbee2mqtt",
          );

        // First persistent failure (both attempts throw) raises the alarm once.
        failOrderKeys.add("state");
        const p1 = manager.executeOrder(eq.id, "state", true);
        await vi.advanceTimersByTimeAsync(2000);
        expect((await p1).success).toBe(false);
        expect(raised()).toHaveLength(1);

        // A second failure while the integration is already flagged does not
        // re-raise the alarm.
        const p2 = manager.executeOrder(eq.id, "state", true);
        await vi.advanceTimersByTimeAsync(2000);
        await p2;
        expect(raised()).toHaveLength(1);

        // Recovery (succeeds on the first attempt) resolves the standing alarm.
        failOrderKeys.delete("state");
        const res = await manager.executeOrder(eq.id, "state", true);
        expect(res.success).toBe(true);
        expect(resolved()).toHaveLength(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("ends the order-fail alarm when the integration is uninstalled, and can raise it again", async () => {
      vi.useFakeTimers();
      try {
        const zone = zoneManager.create({ name: "Salon" });
        const eq = manager.create({ name: "Lampe", type: "light_onoff", zoneId: zone.id });
        const { orderIds } = seedDevice(db, {
          name: "Relay",
          orderKeys: [{ key: "state", type: "boolean", valueOn: "ON", valueOff: "OFF" }],
        });
        manager.addOrderBinding(eq.id, orderIds[0], "state");
        const count = (type: string) =>
          events.filter(
            (e) => e.type === type && "alarmId" in e && e.alarmId === "order-fail:zigbee2mqtt",
          ).length;
        const fail = async () => {
          const p = manager.executeOrder(eq.id, "state", true);
          await vi.advanceTimersByTimeAsync(2000);
          await p;
        };

        // Nothing standing: nothing to say.
        manager.forgetIntegration("zigbee2mqtt");
        expect(count("system.alarm.resolved")).toBe(0);

        failOrderKeys.add("state");
        await fail();
        manager.forgetIntegration("zigbee2mqtt");
        manager.forgetIntegration("zigbee2mqtt");
        expect(count("system.alarm.resolved")).toBe(1);

        await fail();
        expect(count("system.alarm.raised")).toBe(2);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // ============================================================
  // Zone orders with order categories
  // ============================================================

  describe("order value shape (issue #1310)", () => {
    function seedValve() {
      const zone = zoneManager.create({ name: "Jardin" });
      const eq = manager.create({ name: "Vanne", type: "water_valve", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "SWV",
        orderKeys: [{ key: "state", type: "boolean", category: "toggle_power" }],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");
      return eq;
    }

    it("refuses device attributes sent as an object, before any plugin call", async () => {
      const eq = seedValve();
      await expect(
        manager.executeOrder(eq.id, "state", { overload_protection: 0, child_lock: "LOCK" }),
      ).rejects.toMatchObject({ status: 400 });
      expect(mockPublished).toHaveLength(0);
    });

    it("still dispatches the timed watering composite unchanged", async () => {
      const eq = seedValve();
      await manager.executeOrder(eq.id, "state", { state: "ON", on_time: 600 });
      expect(mockPublished).toHaveLength(1);
      expect(JSON.parse(mockPublished[0].payload)).toEqual({
        state: { state: "ON", on_time: 600 },
      });
    });

    it("leaves primitive orders exactly as before", async () => {
      const eq = seedValve();
      await manager.executeOrder(eq.id, "state", "ON");
      expect(JSON.parse(mockPublished[0].payload)).toEqual({ state: "ON" });
    });
  });

  describe("zone orders with order categories", () => {
    it("finds order binding by order category (toggle_power)", async () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_onoff", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "ZLight",
        orderKeys: [{ key: "state", category: "toggle_power", enumValues: ["ON", "OFF"] }],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");

      const result = await manager.executeZoneOrder([zone.id], "allLightsOn");
      expect(result.executed).toBe(1);
      expect(result.errors).toBe(0);
      expect(mockPublished).toHaveLength(1);
    });

    // #1140 — a two-channel light is one light, on when any channel is on, so
    // "all lights off" must switch every channel off, not only the first.
    it("sends allLightsOff to every toggle_power channel of a light", async () => {
      const zone = zoneManager.create({ name: "Cuisine" });
      const eq = manager.create({ name: "Plafonnier", type: "light_onoff", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "ZDual",
        orderKeys: [
          { key: "state_l1", category: "toggle_power", enumValues: ["ON", "OFF"] },
          { key: "state_l2", category: "toggle_power", enumValues: ["ON", "OFF"] },
        ],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");
      manager.addOrderBinding(eq.id, orderIds[1], "state_2");

      const result = await manager.executeZoneOrder([zone.id], "allLightsOff");
      expect(result).toEqual({ executed: 2, errors: 0 });
      expect(mockPublished.map((m) => JSON.parse(m.payload))).toEqual([
        { state_l1: "OFF" },
        { state_l2: "OFF" },
      ]);
    });

    it("finds order binding by order category (shutter_move)", async () => {
      const zone = zoneManager.create({ name: "Bureau" });
      const eq = manager.create({ name: "Volet", type: "shutter", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "ZShutter",
        orderKeys: [
          { key: "position", category: "set_shutter_position" },
          { key: "state", category: "shutter_move", enumValues: ["OPEN", "CLOSE", "STOP"] },
        ],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "position");
      manager.addOrderBinding(eq.id, orderIds[1], "state");

      const result = await manager.executeZoneOrder([zone.id], "allShuttersOpen");
      expect(result.executed).toBe(1);
      expect(mockPublished).toHaveLength(1);
      expect(JSON.parse(mockPublished[0].payload)).toEqual({ state: "OPEN" });
    });

    it("skips equipment without matching order category", async () => {
      const zone = zoneManager.create({ name: "Empty" });
      manager.create({ name: "Sensor", type: "light_onoff", zoneId: zone.id });
      // No order bindings at all
      const result = await manager.executeZoneOrder([zone.id], "allLightsOn");
      expect(result.executed).toBe(0);
    });

    it("allAwningsExtend hits awnings only, never shutters in the same zone", async () => {
      const zone = zoneManager.create({ name: "Terrasse" });
      const shutter = manager.create({ name: "Volet", type: "shutter", zoneId: zone.id });
      const awning = manager.create({ name: "Store", type: "awning", zoneId: zone.id });

      const { orderIds: shutterOrderIds } = seedDevice(db, {
        name: "ZShutterX",
        orderKeys: [
          { key: "state", category: "shutter_move", enumValues: ["OPEN", "CLOSE", "STOP"] },
        ],
      });
      manager.addOrderBinding(shutter.id, shutterOrderIds[0], "state");

      const { orderIds: awningOrderIds } = seedDevice(db, {
        name: "ZAwningX",
        orderKeys: [
          { key: "state", category: "shutter_move", enumValues: ["OPEN", "CLOSE", "STOP"] },
        ],
      });
      manager.addOrderBinding(awning.id, awningOrderIds[0], "state");

      mockPublished.length = 0;
      const result = await manager.executeZoneOrder([zone.id], "allAwningsExtend");
      expect(result.executed).toBe(1);
      expect(mockPublished).toHaveLength(1);
      expect(JSON.parse(mockPublished[0].payload)).toEqual({ state: "CLOSE" });

      mockPublished.length = 0;
      const shutterResult = await manager.executeZoneOrder([zone.id], "allShuttersOpen");
      expect(shutterResult.executed).toBe(1);
      expect(JSON.parse(mockPublished[0].payload)).toEqual({ state: "OPEN" });
    });

    it("allShuttersClose leaves the doors of the zone alone (spec 190)", async () => {
      const zone = zoneManager.create({ name: "Cour" });
      const shutter = manager.create({ name: "Volet", type: "shutter", zoneId: zone.id });
      const door = manager.create({ name: "Porte", type: "door", zoneId: zone.id });
      for (const [eq, name] of [
        [shutter, "ZShutterD"],
        [door, "ZDoorD"],
      ] as const) {
        const { orderIds } = seedDevice(db, {
          name,
          orderKeys: [
            { key: "state", category: "shutter_move", enumValues: ["OPEN", "CLOSE", "STOP"] },
          ],
        });
        manager.addOrderBinding(eq.id, orderIds[0], "state");
      }

      mockPublished.length = 0;
      const result = await manager.executeZoneOrder([zone.id], "allShuttersClose");
      expect(result.executed).toBe(1);
      expect(mockPublished).toHaveLength(1);
      expect(mockPublished[0].topic).toContain("ZShutterD");
    });

    // Spec 257 — motorised windows have their own zone commands.
    describe("windows (spec 257)", () => {
      function seedCover(type: "shutter" | "window", name: string, zoneId: string) {
        const eq = manager.create({ name, type, zoneId });
        const { orderIds } = seedDevice(db, {
          name: `Z${name}`,
          orderKeys: [
            { key: "state", category: "shutter_move", enumValues: ["OPEN", "CLOSE", "STOP"] },
          ],
        });
        manager.addOrderBinding(eq.id, orderIds[0], "state");
        return eq;
      }

      it("allWindowsClose closes the windows of the zone and nothing else", async () => {
        const zone = zoneManager.create({ name: "Combles" });
        seedCover("shutter", "VoletW1", zone.id);
        seedCover("window", "VeluxW1", zone.id);

        mockPublished.length = 0;
        const result = await manager.executeZoneOrder([zone.id], "allWindowsClose");
        expect(result).toEqual({ executed: 1, errors: 0 });
        expect(mockPublished).toHaveLength(1);
        expect(mockPublished[0].topic).toContain("ZVeluxW1");
        expect(JSON.parse(mockPublished[0].payload)).toEqual({ state: "CLOSE" });
      });

      it("allShuttersClose leaves the windows of the zone alone", async () => {
        const zone = zoneManager.create({ name: "Combles2" });
        seedCover("shutter", "VoletW2", zone.id);
        seedCover("window", "VeluxW2", zone.id);

        mockPublished.length = 0;
        const result = await manager.executeZoneOrder([zone.id], "allShuttersClose");
        expect(result.executed).toBe(1);
        expect(mockPublished[0].topic).toContain("ZVoletW2");
      });

      it("allWindowsOpen reaches a window in a child zone", async () => {
        const parent = zoneManager.create({ name: "Etage" });
        const child = zoneManager.create({ name: "Chambre", parentId: parent.id });
        seedCover("window", "VeluxW3", child.id);

        mockPublished.length = 0;
        // The route passes the zone and its descendants.
        const result = await manager.executeZoneOrder([parent.id, child.id], "allWindowsOpen");
        expect(result.executed).toBe(1);
        expect(JSON.parse(mockPublished[0].payload)).toEqual({ state: "OPEN" });
      });

      it("allWindowsStop on a zone without windows does nothing", async () => {
        const zone = zoneManager.create({ name: "Garage" });
        seedCover("shutter", "VoletW4", zone.id);

        mockPublished.length = 0;
        const result = await manager.executeZoneOrder([zone.id], "allWindowsStop");
        expect(result).toEqual({ executed: 0, errors: 0 });
        expect(mockPublished).toHaveLength(0);
      });

      it("allWindowsOpen sends CLOSE to an inverted window (spec 154)", async () => {
        const zone = zoneManager.create({ name: "Combles5" });
        const eq = seedCover("window", "VeluxW5", zone.id);
        manager.update(eq.id, { invertDirection: true });

        mockPublished.length = 0;
        await manager.executeZoneOrder([zone.id], "allWindowsOpen");
        expect(JSON.parse(mockPublished[0].payload)).toEqual({ state: "CLOSE" });
      });
    });

    it.each([
      ["shutter", "allShuttersStop"],
      ["awning", "allAwningsStop"],
      ["window", "allWindowsStop"],
    ] as const)(
      "a %s that lists its commands without STOP gets none (#1642)",
      async (type, order) => {
        const zone = zoneManager.create({ name: "Bureau" });
        const cover = (name: string, enumValues?: string[]) => {
          const { orderIds } = seedDevice(db, {
            name,
            orderKeys: [{ key: "state", category: "shutter_move", enumValues }],
          });
          const eq = manager.create({ name, type, zoneId: zone.id });
          manager.addOrderBinding(eq.id, orderIds[0], "state");
        };
        cover("NoStop", ["OPEN", "CLOSE"]);
        cover("Stops", ["OPEN", "CLOSE", "STOP"]);
        cover("Undeclared");

        mockPublished.length = 0;
        const result = await manager.executeZoneOrder([zone.id], order);
        expect(result).toEqual({ executed: 2, errors: 0 });
        expect(mockPublished.map((m) => m.topic).join()).not.toContain("NoStop");
      },
    );

    it("allAwningsRetract maps to RF OPEN, allAwningsExtend to CLOSE", async () => {
      const zone = zoneManager.create({ name: "Terrasse2" });
      const awning = manager.create({ name: "Store2", type: "awning", zoneId: zone.id });

      const { orderIds } = seedDevice(db, {
        name: "ZAwning2",
        orderKeys: [
          { key: "state", category: "shutter_move", enumValues: ["OPEN", "CLOSE", "STOP"] },
        ],
      });
      manager.addOrderBinding(awning.id, orderIds[0], "state");

      mockPublished.length = 0;
      await manager.executeZoneOrder([zone.id], "allAwningsRetract");
      expect(JSON.parse(mockPublished[0].payload)).toEqual({ state: "OPEN" });

      mockPublished.length = 0;
      await manager.executeZoneOrder([zone.id], "allAwningsStop");
      expect(JSON.parse(mockPublished[0].payload)).toEqual({ state: "STOP" });
    });
  });

  // Spec 218 — one zone order puts every heater in a mode, each through its wiring.
  describe("zone order allHeatersMode (spec 218)", () => {
    function relayHeater(zoneId: string, name: string, enabled = true) {
      const eq = manager.create({ name, type: "heater", zoneId });
      if (!enabled) manager.update(eq.id, { enabled: false });
      const { dataIds, orderIds } = seedDevice(db, {
        name: `Z${name}`,
        dataKeys: [{ key: "state", type: "enum", category: "on_off_state", value: '"OFF"' }],
        orderKeys: [
          { key: "state", type: "enum", category: "toggle_power", enumValues: ["ON", "OFF"] },
        ],
      });
      manager.addDataBinding(eq.id, dataIds[0]!, "state");
      manager.addOrderBinding(eq.id, orderIds[0]!, "state");
      return eq;
    }
    function pilotHeater(zoneId: string, name: string, modes: string[]) {
      const eq = manager.create({ name, type: "heater", zoneId });
      const { dataIds, orderIds } = seedDevice(db, {
        name: `Z${name}`,
        dataKeys: [
          { key: "pilot_wire_mode", type: "enum", category: "pilot_wire_mode", value: '"comfort"' },
        ],
        orderKeys: [
          {
            key: "pilot_wire_mode",
            type: "enum",
            category: "set_pilot_wire_mode",
            enumValues: modes,
          },
        ],
      });
      manager.addDataBinding(eq.id, dataIds[0]!, "pilot_wire_mode");
      manager.addOrderBinding(eq.id, orderIds[0]!, "pilot_wire_mode");
      return eq;
    }
    const payloads = () => mockPublished.map((m) => [m.topic, JSON.parse(m.payload)]);

    it("puts pilot heaters in eco and switches relays ON", async () => {
      const zone = zoneManager.create({ name: "Salon" });
      relayHeater(zone.id, "Relay");
      pilotHeater(zone.id, "Pilot", ["comfort", "eco", "frost_protection", "off"]);
      mockPublished.length = 0;

      const result = await manager.executeZoneOrder([zone.id], "allHeatersMode", "eco");
      expect(result).toEqual({ executed: 2, errors: 0 });
      expect(payloads()).toEqual(
        expect.arrayContaining([
          [expect.stringContaining("ZRelay"), { state: "ON" }],
          [expect.stringContaining("ZPilot"), { pilot_wire_mode: "eco" }],
        ]),
      );
    });

    it("leaves relays and modules that do not take the mode untouched", async () => {
      const zone = zoneManager.create({ name: "Etage" });
      relayHeater(zone.id, "Relay2");
      pilotHeater(zone.id, "PilotFull", ["comfort", "eco", "frost_protection"]);
      pilotHeater(zone.id, "PilotShort", ["comfort", "eco"]);
      mockPublished.length = 0;

      const result = await manager.executeZoneOrder(
        [zone.id],
        "allHeatersMode",
        "frost_protection",
      );
      expect(result).toEqual({ executed: 1, errors: 0 });
      expect(payloads()).toEqual([
        [expect.stringContaining("ZPilotFull"), { pilot_wire_mode: "frost_protection" }],
      ]);
    });

    it("refuses a value that is not a heater mode, sending nothing", async () => {
      const zone = zoneManager.create({ name: "Bureau" });
      relayHeater(zone.id, "Relay3");
      mockPublished.length = 0;

      await expect(
        manager.executeZoneOrder([zone.id], "allHeatersMode", "ON"),
      ).rejects.toMatchObject({
        status: 400,
      });
      await expect(manager.executeZoneOrder([zone.id], "allHeatersMode")).rejects.toMatchObject({
        status: 400,
      });
      expect(mockPublished).toHaveLength(0);
    });

    it("skips a disabled heater", async () => {
      const zone = zoneManager.create({ name: "Chambre" });
      relayHeater(zone.id, "Relay4", false);
      relayHeater(zone.id, "Relay5");
      mockPublished.length = 0;

      const result = await manager.executeZoneOrder([zone.id], "allHeatersMode", "comfort");
      expect(result).toEqual({ executed: 1, errors: 0 });
      expect(payloads()).toEqual([[expect.stringContaining("ZRelay5"), { state: "OFF" }]]);
    });
  });

  // ============================================================
  // Reactive pipeline: device.data.updated -> equipment.data.changed
  // ============================================================

  describe("reactive pipeline", () => {
    it("emits equipment.data.changed when bound device data updates", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const { dataIds } = seedDevice(db, {
        dataKeys: [{ id: "data-1", key: "state", category: "on_off_state" }],
      });
      manager.addDataBinding(eq.id, dataIds[0], "state");

      events = [];
      // Simulate device.data.updated event
      eventBus.emit({
        type: "device.data.updated",
        deviceId: "any",
        deviceName: "any",
        dataId: "data-1",
        key: "state",
        value: true,
        previous: false,
        timestamp: new Date().toISOString(),
      });

      const eqEvents = events.filter((e) => e.type === "equipment.data.changed");
      expect(eqEvents).toHaveLength(1);
      if (eqEvents[0].type === "equipment.data.changed") {
        expect(eqEvents[0].equipmentId).toBe(eq.id);
        expect(eqEvents[0].alias).toBe("state");
        expect(eqEvents[0].value).toBe(true);
        expect(eqEvents[0].previous).toBe(false);
      }
    });

    // Spec 133 — camera_detection reuses the button "action" pattern: a
    // momentary event reflected as a normal bound data category, riding
    // the existing equipment.data.changed pipeline with zero bespoke
    // EventBus wiring. This is the acceptance criterion that a recipe can
    // trigger on a camera detection the same way it triggers on a button.
    it("emits equipment.data.changed for a camera_detection binding, same as any other bound category", () => {
      const zone = zoneManager.create({ name: "Entrée" });
      const eq = manager.create({ name: "Caméra entrée", type: "camera", zoneId: zone.id });
      const { dataIds } = seedDevice(db, {
        dataKeys: [{ id: "data-detect", key: "last_event", category: "camera_detection" }],
      });
      manager.addDataBinding(eq.id, dataIds[0], "detection");

      events = [];
      eventBus.emit({
        type: "device.data.updated",
        deviceId: "any",
        deviceName: "any",
        dataId: "data-detect",
        key: "last_event",
        value: "person",
        previous: null,
        timestamp: new Date().toISOString(),
      });

      const eqEvents = events.filter((e) => e.type === "equipment.data.changed");
      expect(eqEvents).toHaveLength(1);
      if (eqEvents[0].type === "equipment.data.changed") {
        expect(eqEvents[0].equipmentId).toBe(eq.id);
        expect(eqEvents[0].alias).toBe("detection");
        expect(eqEvents[0].value).toBe("person");
      }
    });

    it("does not emit for unbound device data", () => {
      events = [];
      eventBus.emit({
        type: "device.data.updated",
        deviceId: "any",
        deviceName: "any",
        dataId: "unbound-data",
        key: "state",
        value: true,
        previous: false,
        timestamp: new Date().toISOString(),
      });

      const eqEvents = events.filter((e) => e.type === "equipment.data.changed");
      expect(eqEvents).toHaveLength(0);
    });
  });

  describe("camera notifications (spec 251)", () => {
    function camera(opts: { enumValues?: string[]; detects?: boolean } = {}) {
      const zone = zoneManager.create({ name: "Entrée" });
      const eq = manager.create({ name: "Cam", type: "camera", zoneId: zone.id });
      const { dataIds } = seedDevice(db, {
        dataKeys: [
          { key: "monitoring", category: "camera_monitoring" },
          ...(opts.detects === false
            ? []
            : [
                {
                  id: "detect",
                  key: "detection",
                  type: "text",
                  category: "camera_detection",
                  value: '"human"',
                  enumValues: opts.enumValues ?? ["human", "animal"],
                },
              ]),
        ],
      });
      manager.addDataBinding(eq.id, dataIds[0], "monitoring");
      return eq;
    }

    it("needs no binding of the detection, and is off at first", () => {
      const eq = camera();
      expect(manager.getByIdWithDetails(eq.id)?.cameraDetection?.kinds).toEqual([
        "person",
        "animal",
      ]);
      expect(manager.getById(eq.id)?.cameraNotify).toBeUndefined();
      expect(manager.getCamerasNotifying("detect")).toEqual([]);
    });

    it("takes the kinds of the camera and five minutes by default", () => {
      const eq = camera();
      manager.update(eq.id, { cameraNotify: {} });
      const notify = { kinds: ["person", "animal"], throttleMs: 300_000 };
      expect(manager.getById(eq.id)?.cameraNotify).toEqual(notify);
      expect(manager.getCamerasNotifying("detect")).toEqual([{ id: eq.id, name: "Cam", notify }]);
    });

    it("keeps the setting on another change, and clears it on demand", () => {
      const eq = camera();
      manager.update(eq.id, { cameraNotify: { kinds: ["animal"], throttleMs: 60_000 } });
      manager.update(eq.id, { name: "Cam 2" });
      expect(manager.getById(eq.id)?.cameraNotify).toEqual({
        kinds: ["animal"],
        throttleMs: 60_000,
      });
      manager.update(eq.id, { cameraNotify: null });
      expect(manager.getCamerasNotifying("detect")).toEqual([]);
    });

    it("says nothing for a disabled camera, nor for another data of the device", () => {
      const eq = camera();
      manager.update(eq.id, { cameraNotify: {} });
      const other = manager.getDataBindingsWithValues(eq.id)[0].deviceDataId;
      expect(manager.getCamerasNotifying(other)).toEqual([]);
      manager.update(eq.id, { enabled: false });
      expect(manager.getCamerasNotifying("detect")).toEqual([]);
    });

    it("refuses what the camera does not report, and any other equipment", () => {
      const eq = camera();
      expect(() => manager.update(eq.id, { cameraNotify: { kinds: ["vehicle"] } })).toThrow(
        EquipmentError,
      );
      const light = manager.create({ name: "L", type: "light_onoff", zoneId: eq.zoneId });
      expect(() => manager.update(light.id, { cameraNotify: {} })).toThrow(EquipmentError);
    });

    it("refuses a camera that reports no detection", () => {
      const eq = camera({ detects: false });
      expect(manager.getByIdWithDetails(eq.id)?.cameraDetection).toBeUndefined();
      expect(() => manager.update(eq.id, { cameraNotify: {} })).toThrow(EquipmentError);
    });
  });

  // ============================================================
  // getByIdWithDetails
  // ============================================================

  describe("getByIdWithDetails", () => {
    it("returns equipment with resolved bindings", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      const { dataIds, orderIds } = seedDevice(db, {
        name: "Variateur",
        dataKeys: [{ key: "state", category: "on_off_state", value: JSON.stringify("ON") }],
        orderKeys: [{ key: "state" }],
      });
      manager.addDataBinding(eq.id, dataIds[0], "state");
      manager.addOrderBinding(eq.id, orderIds[0], "state");

      const details = manager.getByIdWithDetails(eq.id);
      expect(details).not.toBeNull();
      expect(details!.dataBindings).toHaveLength(1);
      expect(details!.dataBindings[0].alias).toBe("state");
      expect(details!.dataBindings[0].value).toBe("ON");
      expect(details!.dataBindings[0].deviceName).toBe("Variateur");
      expect(details!.orderBindings).toHaveLength(1);
      expect(details!.orderBindings[0].alias).toBe("state");
      expect(details!.orderBindings[0].deviceName).toBe("Variateur");
    });

    it("returns null for non-existent equipment", () => {
      expect(manager.getByIdWithDetails("non-existent")).toBeNull();
    });
  });

  // ============================================================
  // countByZone
  // ============================================================

  describe("countByZone", () => {
    it("counts equipments in a zone", () => {
      const zone = zoneManager.create({ name: "Salon" });
      manager.create({ name: "Spots", type: "light_dimmable", zoneId: zone.id });
      manager.create({ name: "Lampe", type: "light_onoff", zoneId: zone.id });

      expect(manager.countByZone(zone.id)).toBe(2);
    });

    it("returns 0 for empty zone", () => {
      const zone = zoneManager.create({ name: "Salon" });
      expect(manager.countByZone(zone.id)).toBe(0);
    });
  });

  describe("data binding enum values", () => {
    it("includes enumValues in data binding response", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Remote", type: "button", zoneId: zone.id });
      const { dataIds } = seedDevice(db, {
        dataKeys: [
          {
            key: "action",
            type: "enum",
            category: "action",
            enumValues: ["1_single", "1_double", "2_single"],
          },
        ],
      });
      manager.addDataBinding(eq.id, dataIds[0], "action");

      const detail = manager.getByIdWithDetails(eq.id);
      const actionBinding = detail?.dataBindings.find((b) => b.alias === "action");
      expect(actionBinding?.enumValues).toEqual(["1_single", "1_double", "2_single"]);
    });

    it("returns undefined enumValues for non-enum data", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Remote", type: "button", zoneId: zone.id });
      const { dataIds } = seedDevice(db, {
        dataKeys: [{ key: "battery", type: "number", category: "battery" }],
      });
      manager.addDataBinding(eq.id, dataIds[0], "battery");

      const detail = manager.getByIdWithDetails(eq.id);
      const batteryBinding = detail?.dataBindings.find((b) => b.alias === "battery");
      expect(batteryBinding?.enumValues).toBeUndefined();
    });
  });

  // ============================================================
  // Pool equipments — category override + virtual cover_state
  // ============================================================

  describe("pool category overrides", () => {
    it("addOrderBinding on pool_pump persists toggle_power override", () => {
      const zone = zoneManager.create({ name: "Piscine" });
      const eq = manager.create({ name: "Pompe", type: "pool_pump", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        orderKeys: [{ key: "R1", type: "enum", enumValues: ["ON", "OFF"] }],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");

      const details = manager.getByIdWithDetails(eq.id);
      expect(details!.orderBindings[0].category).toBe("toggle_power");
    });

    it("addOrderBinding on plain switch keeps device order category (no override)", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Lampe", type: "switch", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        orderKeys: [
          { key: "R1", type: "enum", category: "toggle_power", enumValues: ["ON", "OFF"] },
        ],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");

      const details = manager.getByIdWithDetails(eq.id);
      expect(details!.orderBindings[0].category).toBe("toggle_power");
    });

    it("update({type: pool_pump}) re-tags existing binding to toggle_power", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const eq = manager.create({ name: "Relais", type: "switch", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        orderKeys: [
          { key: "R1", type: "enum", category: "toggle_power", enumValues: ["ON", "OFF"] },
        ],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");

      manager.update(eq.id, { type: "pool_pump" });
      const details = manager.getByIdWithDetails(eq.id);
      expect(details!.orderBindings[0].category).toBe("toggle_power");
    });

    it("update({type: switch}) clears pool_pump override (back to device order category)", () => {
      const zone = zoneManager.create({ name: "Piscine" });
      const eq = manager.create({ name: "Pompe", type: "pool_pump", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        orderKeys: [
          { key: "R1", type: "enum", category: "toggle_power", enumValues: ["ON", "OFF"] },
        ],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");

      manager.update(eq.id, { type: "switch" });
      const details = manager.getByIdWithDetails(eq.id);
      expect(details!.orderBindings[0].category).toBe("toggle_power");
    });
  });

  describe("pool_cover virtual cover_state binding", () => {
    function setupCover(positionValue: string | null) {
      const zone = zoneManager.create({ name: "Piscine" });
      const eq = manager.create({ name: "Volet", type: "pool_cover", zoneId: zone.id });
      const { dataIds } = seedDevice(db, {
        dataKeys: [
          {
            key: "shutter_position",
            type: "number",
            category: "shutter_position",
            // `null` means "no value seeded"; the option is optional, not nullable.
            value: positionValue ?? undefined,
          },
        ],
      });
      manager.addDataBinding(eq.id, dataIds[0], "position");
      return eq;
    }

    it("position=2 → CLOSED", () => {
      const eq = setupCover("2");
      const bindings = manager.getDataBindingsWithValues(eq.id);
      const cover = bindings.find((b) => b.alias === "cover_state");
      expect(cover?.value).toBe("CLOSED");
    });

    it("position=50 → PARTIAL", () => {
      const eq = setupCover("50");
      const bindings = manager.getDataBindingsWithValues(eq.id);
      const cover = bindings.find((b) => b.alias === "cover_state");
      expect(cover?.value).toBe("PARTIAL");
    });

    it("position=98 → OPEN", () => {
      const eq = setupCover("98");
      const bindings = manager.getDataBindingsWithValues(eq.id);
      const cover = bindings.find((b) => b.alias === "cover_state");
      expect(cover?.value).toBe("OPEN");
    });

    it("position=null → null", () => {
      const eq = setupCover(null);
      const bindings = manager.getDataBindingsWithValues(eq.id);
      const cover = bindings.find((b) => b.alias === "cover_state");
      expect(cover?.value).toBe(null);
    });
  });

  // ============================================================
  // Solar command channel (spec 152)
  // ============================================================

  describe("solar command channel (spec 152)", () => {
    function seedWaterHeaterWithChannels() {
      const zone = zoneManager.create({ name: "Buanderie" });
      const eq = manager.create({ name: "Chauffe-eau", type: "water_heater", zoneId: zone.id });

      const main = seedDevice(db, {
        name: "MainRelay",
        dataKeys: [{ key: "state", type: "boolean", category: "on_off_state", value: "OFF" }],
        orderKeys: [{ key: "state", type: "boolean", category: "toggle_power" }],
      });
      const solar = seedDevice(db, {
        name: "SolarRelay",
        dataKeys: [{ key: "state", type: "boolean", category: "on_off_state", value: "OFF" }],
        orderKeys: [{ key: "state", type: "boolean", category: "toggle_power" }],
      });
      return { eq, main, solar };
    }

    it("tags an on/off order bound under alias `solar` as solar_toggle", () => {
      const { eq, solar } = seedWaterHeaterWithChannels();
      manager.addOrderBinding(eq.id, solar.orderIds[0], "solar");
      const ob = manager.getOrderBindingsWithDetails(eq.id).find((b) => b.alias === "solar");
      expect(ob?.category).toBe("solar_toggle");
    });

    it("tags a state binding under alias `solar_state` as solar_state", () => {
      const { eq, solar } = seedWaterHeaterWithChannels();
      manager.addDataBinding(eq.id, solar.dataIds[0], "solar_state");
      const sb = manager.getDataBindingsWithValues(eq.id).find((b) => b.alias === "solar_state");
      expect(sb?.category).toBe("solar_state");
    });

    it("executeOrder(solar) dispatches only the solar device; the main relay is untouched", async () => {
      const { eq, main, solar } = seedWaterHeaterWithChannels();
      manager.addOrderBinding(eq.id, main.orderIds[0], "state");
      manager.addOrderBinding(eq.id, solar.orderIds[0], "solar");

      mockPublished.length = 0;
      await manager.executeOrder(eq.id, "solar", true);

      expect(mockPublished).toHaveLength(1);
      expect(mockPublished[0].topic).toBe("z2m/SolarRelay/set");
    });

    it("executeOrder(state) dispatches only the main device; the solar contact is untouched", async () => {
      const { eq, main, solar } = seedWaterHeaterWithChannels();
      manager.addOrderBinding(eq.id, main.orderIds[0], "state");
      manager.addOrderBinding(eq.id, solar.orderIds[0], "solar");

      mockPublished.length = 0;
      await manager.executeOrder(eq.id, "state", true);

      expect(mockPublished).toHaveLength(1);
      expect(mockPublished[0].topic).toBe("z2m/MainRelay/set");
    });

    it("a solar-only water heater (no main binding) still actuates via the solar alias", async () => {
      const { eq, solar } = seedWaterHeaterWithChannels();
      manager.addOrderBinding(eq.id, solar.orderIds[0], "solar");

      mockPublished.length = 0;
      await manager.executeOrder(eq.id, "solar", true);
      expect(mockPublished).toHaveLength(1);
      expect(mockPublished[0].topic).toBe("z2m/SolarRelay/set");

      await expect(manager.executeOrder(eq.id, "state", true)).rejects.toThrow(/not found/i);
    });
  });

  // ============================================================
  // Issue #702 — an order that cannot reach the wire must be reported
  // ============================================================

  describe("order at a disconnected integration (#702)", () => {
    function seedSwitch() {
      const zone = zoneManager.create({ name: "Piscine" });
      const eq = manager.create({ name: "Pompe Piscine", type: "switch", zoneId: zone.id });
      const { orderIds } = seedDevice(db, {
        name: "PompeDev",
        orderKeys: [{ key: "state", type: "boolean", category: "power" }],
      });
      manager.addOrderBinding(eq.id, orderIds[0], "state");
      return eq;
    }

    it("emits equipment.order.failed instead of dropping the order silently", async () => {
      const eq = seedSwitch();
      pluginStatus = "disconnected";
      events.length = 0;

      await expect(manager.executeOrder(eq.id, "state", false)).rejects.toThrow(/not connected/);

      // The throw used to skip emitOrderOutcome entirely, so the order was
      // neither executed nor failed and nothing downstream could see it.
      const failed = events.filter((e) => e.type === "equipment.order.failed");
      expect(failed).toHaveLength(1);
      expect(failed[0]).toMatchObject({
        equipmentId: eq.id,
        orderAlias: "state",
        value: false,
      });
      // Nothing reached the wire.
      expect(mockPublished).toHaveLength(0);
    });

    it("still throws, so recipes and API callers keep today's contract", async () => {
      const eq = seedSwitch();
      pluginStatus = "disconnected";

      await expect(manager.executeOrder(eq.id, "state", true)).rejects.toThrow(
        "Integration zigbee2mqtt not connected",
      );
    });

    it("emits order.executed as usual once the integration is connected", async () => {
      const eq = seedSwitch();
      events.length = 0;

      await manager.executeOrder(eq.id, "state", true);

      expect(events.filter((e) => e.type === "equipment.order.failed")).toHaveLength(0);
      expect(events.filter((e) => e.type === "equipment.order.executed")).toHaveLength(1);
    });
  });
});

// ============================================================
// deriveCoverState (pure helper)
// ============================================================

describe("deriveCoverState", () => {
  function pos(value: unknown) {
    return {
      id: "x",
      equipmentId: "x",
      deviceDataId: "x",
      alias: "position",
      deviceId: "x",
      deviceName: "x",
      key: "x",
      type: "number" as const,
      category: "shutter_position" as const,
      value,
      lastUpdated: null,
      lastChanged: null,
      // Spec 116 added this to DataBindingWithValue; the fixture predates it.
      stale: false,
    };
  }

  it("position 0 → CLOSED", async () => {
    const { deriveCoverState } = await import("./equipment-manager.js");
    expect(deriveCoverState(pos(0))).toBe("CLOSED");
  });

  it("position 100 → OPEN", async () => {
    const { deriveCoverState } = await import("./equipment-manager.js");
    expect(deriveCoverState(pos(100))).toBe("OPEN");
  });

  it("position 50 → PARTIAL", async () => {
    const { deriveCoverState } = await import("./equipment-manager.js");
    expect(deriveCoverState(pos(50))).toBe("PARTIAL");
  });

  it("position 3 (tolerance) → CLOSED", async () => {
    const { deriveCoverState } = await import("./equipment-manager.js");
    expect(deriveCoverState(pos(3))).toBe("CLOSED");
  });

  it("position 97 (tolerance) → OPEN", async () => {
    const { deriveCoverState } = await import("./equipment-manager.js");
    expect(deriveCoverState(pos(97))).toBe("OPEN");
  });

  it("undefined / null position → null", async () => {
    const { deriveCoverState } = await import("./equipment-manager.js");
    expect(deriveCoverState(undefined)).toBe(null);
    expect(deriveCoverState(pos(null))).toBe(null);
  });
});

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import Database from "better-sqlite3";
import { ZoneManager } from "./zone-manager.js";
import { applyMigrations } from "../test-helpers/migrations.js";
import { ZoneAggregator } from "./zone-aggregator.js";
import { EquipmentManager } from "../equipments/equipment-manager.js";
import { DeviceManager } from "../devices/device-manager.js";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import type { EngineEvent, EquipmentType } from "../shared/types.js";

function createTestDb(): Database.Database {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  applyMigrations(db);
  return db;
}

const logger = createLogger("silent").logger;

function seedDevice(
  db: Database.Database,
  opts: {
    deviceId?: string;
    name?: string;
    dataKeys?: { id?: string; key: string; type?: string; category?: string; value?: string }[];
    orderKeys?: { id?: string; key: string; type?: string; payloadKey?: string }[];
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
    ).run(id, deviceId, d.key, d.type ?? "boolean", d.category ?? "generic", d.value ?? null, null);
    dataIds.push(id);
  }

  const orderIds: string[] = [];
  for (const o of opts.orderKeys ?? []) {
    const id = o.id ?? crypto.randomUUID();
    db.prepare(
      `INSERT INTO device_orders (id, device_id, key, type)
       VALUES (?, ?, ?, ?)`,
    ).run(id, deviceId, o.key, o.type ?? "boolean");
    orderIds.push(id);
  }

  return { deviceId, dataIds, orderIds };
}

describe("ZoneAggregator", () => {
  let db: Database.Database;
  let eventBus: EventBus;
  let zoneManager: ZoneManager;
  let equipmentManager: EquipmentManager;
  let aggregator: ZoneAggregator;
  let events: EngineEvent[];
  beforeEach(() => {
    db = createTestDb();
    eventBus = new EventBus(logger);
    zoneManager = new ZoneManager(db, eventBus, logger);
    const mockIntegrationRegistry = { getById: () => undefined };
    const deviceManager = new DeviceManager(db, eventBus, logger);
    equipmentManager = new EquipmentManager(
      db,
      eventBus,
      mockIntegrationRegistry as any,
      deviceManager,
      logger,
    );
    aggregator = new ZoneAggregator(zoneManager, equipmentManager, eventBus, logger);
    events = [];
    eventBus.on((event) => events.push(event));
  });

  afterEach(() => {
    aggregator.destroy();
    db.close();
  });

  // ============================================================
  // computeAll
  // ============================================================

  describe("computeAll", () => {
    it("returns empty data for a zone with no equipments", () => {
      const zone = zoneManager.create({ name: "Salon" });
      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data).toEqual({
        temperature: null,
        humidity: null,
        luminosity: null,
        motion: false,
        motionSensors: 0,
        motionSince: null,
        openDoors: 0,
        openWindows: 0,
        waterLeak: false,
        smoke: false,
        lightsOn: 0,
        lightsTotal: 0,
        shuttersOpen: 0,
        shuttersTotal: 0,
        averageShutterPosition: null,
        doorsOpen: 0,
        doorsTotal: 0,
        windowsOpen: 0,
        windowsTotal: 0,
        waterValvesOpen: 0,
        waterValvesTotal: 0,
        waterFlowTotal: null,
        powerTotal: null,
        sunrise: null,
        sunset: null,
        isDaylight: null,
        displaysOnline: 0,
        displaysTotal: 0,
        unavailableEquipmentsByCategory: {},
        unavailableEquipmentNamesByCategory: {},
      });
    });

    it("aggregates temperature as AVG", () => {
      const zone = zoneManager.create({ name: "Salon" });

      // Create two temperature sensors
      const dev1 = seedDevice(db, {
        name: "Temp1",
        dataKeys: [{ key: "temperature", type: "number", category: "temperature", value: "20" }],
      });
      const dev2 = seedDevice(db, {
        name: "Temp2",
        dataKeys: [{ key: "temperature", type: "number", category: "temperature", value: "22" }],
      });

      const eq1 = equipmentManager.create({ name: "Sensor 1", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq1.id, dev1.dataIds[0], "temperature");

      const eq2 = equipmentManager.create({ name: "Sensor 2", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq2.id, dev2.dataIds[0], "temperature");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.temperature).toBe(21);
    });

    // ──────────────────────────────────────────────────────────────
    // Spec 116 — offline equipments excluded from aggregation
    // ──────────────────────────────────────────────────────────────

    it("skips offline equipments from aggregation and counts them in unavailableEquipmentsByCategory", () => {
      const zone = zoneManager.create({ name: "Salon" });

      const dev1 = seedDevice(db, {
        name: "Temp1",
        dataKeys: [{ key: "temperature", type: "number", category: "temperature", value: "20" }],
      });
      const dev2 = seedDevice(db, {
        name: "Temp2",
        dataKeys: [{ key: "temperature", type: "number", category: "temperature", value: "22" }],
      });
      // Flip dev2 offline directly in DB — simulates a plugin reporting offline.
      db.prepare("UPDATE devices SET status = 'offline' WHERE id = ?").run(dev2.deviceId);

      const eq1 = equipmentManager.create({ name: "Sensor 1", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq1.id, dev1.dataIds[0], "temperature");
      const eq2 = equipmentManager.create({ name: "Sensor 2", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq2.id, dev2.dataIds[0], "temperature");

      aggregator.computeAll();
      const data = aggregator.getByZoneId(zone.id);

      // Average uses only the online sensor (20°C), not the (20+22)/2 = 21.
      expect(data?.temperature).toBe(20);
      expect(data?.unavailableEquipmentsByCategory).toEqual({ temperature: 1 });
      expect(data?.unavailableEquipmentNamesByCategory).toEqual({ temperature: ["Sensor 2"] });
    });

    // #1134 — the Piscine zone in production: everything offline.
    it("counts an offline equipment as an unavailable light or shutter only if it would count online", () => {
      const parent = zoneManager.create({ name: "Maison" });
      const pool = zoneManager.create({ name: "Piscine", parentId: parent.id });
      const offline = (name: string, type: EquipmentType, bindings: [string, string][]) => {
        const dev = seedDevice(db, {
          name,
          dataKeys: bindings.map(([key, category]) => ({ key, category, value: "true" })),
        });
        db.prepare("UPDATE devices SET status = 'offline' WHERE id = ?").run(dev.deviceId);
        const eq = equipmentManager.create({ name, type, zoneId: pool.id });
        bindings.forEach(([key], i) => equipmentManager.addDataBinding(eq.id, dev.dataIds[i], key));
      };
      offline("Spot Piscine", "light_onoff", [["state", "on_off_state"]]);
      // Two channels of one light: one unavailable light, not two.
      offline("Guirlande", "light_onoff", [
        ["state", "on_off_state"],
        ["state_2", "on_off_state"],
      ]);
      offline("Pompe Piscine", "pool_pump", [["state", "on_off_state"]]);
      offline("PAC Piscine", "pool_heat_pump", [["state", "on_off_state"]]);
      offline("Volet Piscine", "pool_cover", [["position", "shutter_position"]]);

      aggregator.computeAll();

      for (const zoneId of [pool.id, parent.id]) {
        const data = aggregator.getByZoneId(zoneId);
        expect(data?.lightsTotal).toBe(0);
        expect(data?.unavailableEquipmentsByCategory.on_off_state).toBe(2);
        expect(data?.unavailableEquipmentNamesByCategory.on_off_state).toEqual([
          "Guirlande",
          "Spot Piscine",
        ]);
        expect(data?.unavailableEquipmentsByCategory.shutter_position).toBeUndefined();
      }
    });

    it("emits zone.data.changed when an offline light is renamed, though the count is the same", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const dev = seedDevice(db, {
        name: "Lampe",
        dataKeys: [{ key: "state", category: "on_off_state", value: "true" }],
      });
      db.prepare("UPDATE devices SET status = 'offline' WHERE id = ?").run(dev.deviceId);
      const eq = equipmentManager.create({ name: "Lampe A", type: "light_onoff", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "state");
      aggregator.computeAll();
      events.length = 0;

      // Through the event bus: a count-only comparison would swallow this change
      // and leave the tooltip naming « Lampe A ».
      equipmentManager.update(eq.id, { name: "Lampe B" });

      const changed = events.filter(
        (e): e is Extract<EngineEvent, { type: "zone.data.changed" }> =>
          e.type === "zone.data.changed" && e.zoneId === zone.id,
      );
      expect(changed).toHaveLength(1);
      expect(changed[0].aggregatedData.unavailableEquipmentsByCategory).toEqual({
        on_off_state: 1,
      });
      expect(changed[0].aggregatedData.unavailableEquipmentNamesByCategory).toEqual({
        on_off_state: ["Lampe B"],
      });
    });

    it("flags the temperature pill only for a binding that would feed it online", () => {
      const zone = zoneManager.create({ name: "Local technique" });
      const dev = seedDevice(db, {
        name: "PAC",
        dataKeys: [{ key: "water_temp", type: "number", category: "temperature", value: "40" }],
      });
      db.prepare("UPDATE devices SET status = 'offline' WHERE id = ?").run(dev.deviceId);
      const eq = equipmentManager.create({ name: "PAC", type: "pool_heat_pump", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "water_temp");

      aggregator.computeAll();
      expect(
        aggregator.getByZoneId(zone.id)?.unavailableEquipmentsByCategory.temperature,
      ).toBeUndefined();
    });

    it("leaves unavailableEquipmentsByCategory empty when all equipments are online", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const dev = seedDevice(db, {
        name: "Temp",
        dataKeys: [{ key: "temperature", type: "number", category: "temperature", value: "21" }],
      });
      const eq = equipmentManager.create({ name: "Sensor", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "temperature");

      aggregator.computeAll();
      const data = aggregator.getByZoneId(zone.id);
      expect(data?.unavailableEquipmentsByCategory).toEqual({});
    });

    it("aggregates humidity as AVG", () => {
      const zone = zoneManager.create({ name: "Salon" });

      const dev = seedDevice(db, {
        name: "TH1",
        dataKeys: [{ key: "humidity", type: "number", category: "humidity", value: "45" }],
      });

      const eq = equipmentManager.create({ name: "Sensor", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "humidity");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.humidity).toBe(45);
    });

    it("aggregates motion as OR (true if any active)", () => {
      const zone = zoneManager.create({ name: "Salon" });

      const dev1 = seedDevice(db, {
        name: "PIR1",
        dataKeys: [{ key: "occupancy", type: "boolean", category: "motion", value: "false" }],
      });
      const dev2 = seedDevice(db, {
        name: "PIR2",
        dataKeys: [{ key: "occupancy", type: "boolean", category: "motion", value: "true" }],
      });

      const eq1 = equipmentManager.create({ name: "PIR 1", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq1.id, dev1.dataIds[0], "occupancy");

      const eq2 = equipmentManager.create({ name: "PIR 2", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq2.id, dev2.dataIds[0], "occupancy");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.motion).toBe(true);
      expect(data?.motionSensors).toBe(2);
      expect(data?.motionSince).toEqual(expect.any(String));
    });

    it("aggregates motion as OR (false if all inactive)", () => {
      const zone = zoneManager.create({ name: "Salon" });

      const dev1 = seedDevice(db, {
        name: "PIR1",
        dataKeys: [{ key: "occupancy", type: "boolean", category: "motion", value: "false" }],
      });

      const eq1 = equipmentManager.create({ name: "PIR 1", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq1.id, dev1.dataIds[0], "occupancy");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.motion).toBe(false);
      expect(data?.motionSensors).toBe(1);
      expect(data?.motionSince).toEqual(expect.any(String));
    });

    it("leaves a motion sensor's sensitivity out of the zone (spec 234)", () => {
      const zone = zoneManager.create({ name: "Bureau" });
      const dev = seedDevice(db, {
        name: "PIR",
        dataKeys: [
          { key: "occupancy", type: "boolean", category: "motion", value: "false" },
          { key: "sensitivity", type: "enum", category: "motion_sensitivity", value: "low" },
        ],
      });
      const eq = equipmentManager.create({ name: "PIR", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "occupancy");
      aggregator.computeAll();
      const before = JSON.stringify(aggregator.getByZoneId(zone.id));

      equipmentManager.addDataBinding(eq.id, dev.dataIds[1], "sensitivity");
      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(JSON.stringify(data)).toBe(before);
      expect(data?.motion).toBe(false);
      expect(data?.motionSensors).toBe(1);
    });

    it("does not count a machine's open door (spec 246)", () => {
      const zone = zoneManager.create({ name: "Buanderie" });
      const dev = seedDevice(db, {
        name: "Machine",
        dataKeys: [{ key: "door", type: "enum", category: "appliance_door", value: "open" }],
      });
      const eq = equipmentManager.create({
        name: "Lave-linge",
        type: "washing_machine",
        zoneId: zone.id,
      });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "door");
      aggregator.computeAll();
      expect(aggregator.getByZoneId(zone.id)?.openDoors).toBe(0);
    });

    it("counts open doors from contact_door category", () => {
      const zone = zoneManager.create({ name: "Entrée" });

      // contact=false means open, contact=true means closed
      const dev1 = seedDevice(db, {
        name: "Door1",
        dataKeys: [{ key: "contact", type: "boolean", category: "contact_door", value: "false" }],
      });
      const dev2 = seedDevice(db, {
        name: "Door2",
        dataKeys: [{ key: "contact", type: "boolean", category: "contact_door", value: "true" }],
      });

      const eq1 = equipmentManager.create({
        name: "Porte entrée",
        type: "sensor",
        zoneId: zone.id,
      });
      equipmentManager.addDataBinding(eq1.id, dev1.dataIds[0], "contact");

      const eq2 = equipmentManager.create({
        name: "Porte garage",
        type: "sensor",
        zoneId: zone.id,
      });
      equipmentManager.addDataBinding(eq2.id, dev2.dataIds[0], "contact");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.openDoors).toBe(1);
    });

    it("counts open windows from contact_window category", () => {
      const zone = zoneManager.create({ name: "Chambre" });

      const dev = seedDevice(db, {
        name: "Window1",
        dataKeys: [{ key: "contact", type: "boolean", category: "contact_window", value: "false" }],
      });

      const eq = equipmentManager.create({ name: "Fenêtre", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "contact");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.openWindows).toBe(1);
    });

    it("aggregates water_leak as OR", () => {
      const zone = zoneManager.create({ name: "Cuisine" });

      const dev = seedDevice(db, {
        name: "Leak1",
        dataKeys: [{ key: "water_leak", type: "boolean", category: "water_leak", value: "true" }],
      });

      const eq = equipmentManager.create({ name: "Fuite eau", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "water_leak");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.waterLeak).toBe(true);
    });

    it("aggregates smoke as OR", () => {
      const zone = zoneManager.create({ name: "Salon" });

      const dev = seedDevice(db, {
        name: "Smoke1",
        dataKeys: [{ key: "smoke", type: "boolean", category: "smoke", value: "false" }],
      });

      const eq = equipmentManager.create({
        name: "Détecteur fumée",
        type: "sensor",
        zoneId: zone.id,
      });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "smoke");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.smoke).toBe(false);
    });

    it("aggregates shutter position as AVG and counts open/total", () => {
      const zone = zoneManager.create({ name: "Salon" });

      // Shutter 1: position 80 (open)
      const dev1 = seedDevice(db, {
        name: "Shutter1",
        dataKeys: [{ key: "position", type: "number", category: "shutter_position", value: "80" }],
      });
      // Shutter 2: position 0 (closed)
      const dev2 = seedDevice(db, {
        name: "Shutter2",
        dataKeys: [{ key: "position", type: "number", category: "shutter_position", value: "0" }],
      });
      // Shutter 3: position 50 (open)
      const dev3 = seedDevice(db, {
        name: "Shutter3",
        dataKeys: [{ key: "position", type: "number", category: "shutter_position", value: "50" }],
      });

      const eq1 = equipmentManager.create({
        name: "Volet Salon",
        type: "shutter",
        zoneId: zone.id,
      });
      equipmentManager.addDataBinding(eq1.id, dev1.dataIds[0], "position");

      const eq2 = equipmentManager.create({
        name: "Volet Chambre",
        type: "shutter",
        zoneId: zone.id,
      });
      equipmentManager.addDataBinding(eq2.id, dev2.dataIds[0], "position");

      const eq3 = equipmentManager.create({
        name: "Volet Bureau",
        type: "shutter",
        zoneId: zone.id,
      });
      equipmentManager.addDataBinding(eq3.id, dev3.dataIds[0], "position");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.shuttersTotal).toBe(3);
      expect(data?.shuttersOpen).toBe(2); // position > 0
      expect(data?.averageShutterPosition).toBe(43); // round((80+0+50)/3) = 43
    });

    it("counts a shutter with two motors once (#1642)", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const shutter = (name: string, positions: string[]) => {
        const device = seedDevice(db, {
          name,
          dataKeys: positions.map((value, i) => ({
            key: `shutter${i + 1}_position`,
            type: "number",
            category: "shutter_position",
            value,
          })),
        });
        const eq = equipmentManager.create({ name, type: "shutter", zoneId: zone.id });
        device.dataIds.forEach((id, i) => {
          equipmentManager.addDataBinding(eq.id, id, `shutter${i + 1}_position`);
        });
      };
      shutter("Two motors", ["0", "50"]);
      shutter("One motor", ["100"]);
      shutter("Closed", ["0", "0"]);

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.shuttersTotal).toBe(3);
      expect(data?.shuttersOpen).toBe(2);
      expect(data?.averageShutterPosition).toBe(30); // per motor: round((0+50+100+0+0)/5)
    });

    it("ignores awnings and pool covers in shutter zone aggregates (shutter type only)", () => {
      const zone = zoneManager.create({ name: "Terrasse" });

      // Awning at 50 — must not bump shutter counts
      const devA = seedDevice(db, {
        name: "AwningRtm",
        dataKeys: [{ key: "position", type: "number", category: "shutter_position", value: "50" }],
      });
      // Shutter at 50 (open)
      const devS = seedDevice(db, {
        name: "ShutterRtm",
        dataKeys: [{ key: "position", type: "number", category: "shutter_position", value: "50" }],
      });
      // Awning at 0
      const devA0 = seedDevice(db, {
        name: "AwningRet",
        dataKeys: [{ key: "position", type: "number", category: "shutter_position", value: "0" }],
      });
      // Pool cover at 80 — must not bump shutter counts either
      const devPc = seedDevice(db, {
        name: "PoolCoverRtm",
        dataKeys: [{ key: "position", type: "number", category: "shutter_position", value: "80" }],
      });

      const awning = equipmentManager.create({ name: "Store 1", type: "awning", zoneId: zone.id });
      equipmentManager.addDataBinding(awning.id, devA.dataIds[0], "position");

      const shutter = equipmentManager.create({
        name: "Volet 1",
        type: "shutter",
        zoneId: zone.id,
      });
      equipmentManager.addDataBinding(shutter.id, devS.dataIds[0], "position");

      const awning2 = equipmentManager.create({
        name: "Store 2",
        type: "awning",
        zoneId: zone.id,
      });
      equipmentManager.addDataBinding(awning2.id, devA0.dataIds[0], "position");

      const poolCover = equipmentManager.create({
        name: "Volet Piscine",
        type: "pool_cover",
        zoneId: zone.id,
      });
      equipmentManager.addDataBinding(poolCover.id, devPc.dataIds[0], "position");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      // Awnings and pool covers are intentionally excluded from zone
      // aggregates — only `type=shutter` feeds the shutter counters. This
      // prevents zone-level phantom "all shutters" commands appearing on
      // pool / outdoor zones that contain only pool covers or awnings.
      expect(data?.shuttersTotal).toBe(1);
      expect(data?.shuttersOpen).toBe(1);
      expect(data?.averageShutterPosition).toBe(50);
    });

    it("returns null averageShutterPosition when no shutters", () => {
      const zone = zoneManager.create({ name: "Salon" });

      const dev = seedDevice(db, {
        name: "Temp1",
        dataKeys: [{ key: "temperature", type: "number", category: "temperature", value: "20" }],
      });
      const eq = equipmentManager.create({ name: "Sensor", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "temperature");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.shuttersTotal).toBe(0);
      expect(data?.shuttersOpen).toBe(0);
      expect(data?.averageShutterPosition).toBeNull();
    });

    // ──────────────────────────────────────────────────────────────
    // Spec 120 — display equipment aggregation
    // ──────────────────────────────────────────────────────────────

    it("counts displays total and online (one online + one offline)", () => {
      const zone = zoneManager.create({ name: "Cuisine" });

      // Online display: bound to an online device with a fresh telemetry value.
      const devOnline = seedDevice(db, {
        name: "Cadran cuisine",
        dataKeys: [
          {
            key: "version",
            type: "text",
            category: "firmware_version",
            value: JSON.stringify("1.0.0"),
          },
        ],
      });
      const eqOnline = equipmentManager.create({
        name: "Cadran cuisine",
        type: "display",
        zoneId: zone.id,
      });
      equipmentManager.addDataBinding(eqOnline.id, devOnline.dataIds[0], "version");

      // Offline display: same shape but the device is offline.
      const devOffline = seedDevice(db, {
        name: "Cadran garage",
        dataKeys: [
          {
            key: "version",
            type: "text",
            category: "firmware_version",
            value: JSON.stringify("1.0.0"),
          },
        ],
      });
      db.prepare("UPDATE devices SET status = 'offline' WHERE id = ?").run(devOffline.deviceId);
      const eqOffline = equipmentManager.create({
        name: "Cadran garage",
        type: "display",
        zoneId: zone.id,
      });
      equipmentManager.addDataBinding(eqOffline.id, devOffline.dataIds[0], "version");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.displaysTotal).toBe(2);
      expect(data?.displaysOnline).toBe(1);
    });

    it("returns zero displays in a zone with none", () => {
      const zone = zoneManager.create({ name: "Vide" });
      aggregator.computeAll();
      const data = aggregator.getByZoneId(zone.id);
      expect(data?.displaysTotal).toBe(0);
      expect(data?.displaysOnline).toBe(0);
    });

    it("counts water valves total and open with state alias", () => {
      const zone = zoneManager.create({ name: "Jardin" });

      // Valve 1: open with flow 1.5
      const dev1 = seedDevice(db, {
        name: "Valve1",
        dataKeys: [
          { key: "state", type: "boolean", category: "on_off_state", value: JSON.stringify("ON") },
          { key: "flow", type: "number", category: "generic", value: "1.5" },
        ],
      });
      // Valve 2: closed
      const dev2 = seedDevice(db, {
        name: "Valve2",
        dataKeys: [
          { key: "state", type: "boolean", category: "on_off_state", value: JSON.stringify("OFF") },
          { key: "flow", type: "number", category: "generic", value: "0" },
        ],
      });

      const eq1 = equipmentManager.create({
        name: "Vanne potager",
        type: "water_valve",
        zoneId: zone.id,
      });
      equipmentManager.addDataBinding(eq1.id, dev1.dataIds[0], "state");
      equipmentManager.addDataBinding(eq1.id, dev1.dataIds[1], "flow");

      const eq2 = equipmentManager.create({
        name: "Vanne pelouse",
        type: "water_valve",
        zoneId: zone.id,
      });
      equipmentManager.addDataBinding(eq2.id, dev2.dataIds[0], "state");
      equipmentManager.addDataBinding(eq2.id, dev2.dataIds[1], "flow");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.waterValvesTotal).toBe(2);
      expect(data?.waterValvesOpen).toBe(1);
      expect(data?.waterFlowTotal).toBe(1.5);
    });

    it("water valve flow is summed only across open valves", () => {
      const zone = zoneManager.create({ name: "Jardin" });

      // Closed valve with non-zero flow value (should not contribute)
      const dev1 = seedDevice(db, {
        name: "Valve1",
        dataKeys: [
          { key: "state", type: "boolean", category: "on_off_state", value: JSON.stringify("OFF") },
          { key: "flow", type: "number", category: "generic", value: "2.5" },
        ],
      });

      const eq = equipmentManager.create({
        name: "Vanne fermée",
        type: "water_valve",
        zoneId: zone.id,
      });
      equipmentManager.addDataBinding(eq.id, dev1.dataIds[0], "state");
      equipmentManager.addDataBinding(eq.id, dev1.dataIds[1], "flow");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.waterValvesTotal).toBe(1);
      expect(data?.waterValvesOpen).toBe(0);
      expect(data?.waterFlowTotal).toBeNull();
    });

    it("water valve flow is found by its category, whatever its alias (spec 271)", () => {
      const zone = zoneManager.create({ name: "Jardin" });
      const dev = seedDevice(db, {
        name: "Valve1",
        dataKeys: [
          { key: "state", type: "boolean", category: "on_off_state", value: JSON.stringify("ON") },
          { key: "debit", type: "number", category: "water_flow", value: "1.5" },
        ],
      });
      const eq = equipmentManager.create({ name: "Vanne", type: "water_valve", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "state");
      equipmentManager.addDataBinding(eq.id, dev.dataIds[1], "debit");
      aggregator.computeAll();
      expect(aggregator.getByZoneId(zone.id)?.waterFlowTotal).toBe(1.5);
    });

    it("water valve aggregation defaults to zero/null with no valves", () => {
      const zone = zoneManager.create({ name: "Salon" });

      const dev = seedDevice(db, {
        name: "Temp1",
        dataKeys: [{ key: "temperature", type: "number", category: "temperature", value: "20" }],
      });
      const eq = equipmentManager.create({ name: "Sensor", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "temperature");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.waterValvesTotal).toBe(0);
      expect(data?.waterValvesOpen).toBe(0);
      expect(data?.waterFlowTotal).toBeNull();
    });

    // Spec 190 — doors are counted apart from shutters.
    describe("doors (spec 190)", () => {
      function seedDoor(
        zoneId: string,
        keys: { key: string; type: string; category: string; value: string }[],
      ) {
        const dev = seedDevice(db, { name: `Door-${crypto.randomUUID()}`, dataKeys: keys });
        const eq = equipmentManager.create({ name: "Porte", type: "door", zoneId });
        keys.forEach((k, i) => equipmentManager.addDataBinding(eq.id, dev.dataIds[i], k.key));
        return eq;
      }
      const word = (v: string) => ({
        key: "state",
        type: "enum",
        category: "generic",
        value: JSON.stringify(v),
      });
      const position = (v: number) => ({
        key: "position",
        type: "number",
        category: "shutter_position",
        value: String(v),
      });

      it("counts a closed and an open door", () => {
        const zone = zoneManager.create({ name: "Poulailler" });
        seedDoor(zone.id, [word("CLOSED")]);
        seedDoor(zone.id, [word("OPENING")]);
        aggregator.computeAll();
        const data = aggregator.getByZoneId(zone.id);
        expect(data?.doorsTotal).toBe(2);
        expect(data?.doorsOpen).toBe(1);
      });

      it("keeps a door's position out of the shutter counts", () => {
        const zone = zoneManager.create({ name: "Garage" });
        seedDoor(zone.id, [position(100)]);
        aggregator.computeAll();
        const data = aggregator.getByZoneId(zone.id);
        expect(data?.doorsOpen).toBe(1);
        expect(data?.shuttersTotal).toBe(0);
        expect(data?.shuttersOpen).toBe(0);
        expect(data?.averageShutterPosition).toBeNull();
      });

      it("counts a door with no state as open (#1768)", () => {
        const zone = zoneManager.create({ name: "Cellier" });
        seedDoor(zone.id, [
          { key: "state", type: "enum", category: "generic", value: JSON.stringify("UNKNOWN") },
        ]);
        aggregator.computeAll();
        const data = aggregator.getByZoneId(zone.id);
        expect(data?.doorsTotal).toBe(1);
        expect(data?.doorsOpen).toBe(1);
      });

      it("counts a child zone's door in the parent", () => {
        const parent = zoneManager.create({ name: "Extérieur" });
        const child = zoneManager.create({ name: "Poulailler", parentId: parent.id });
        seedDoor(child.id, [word("OPEN")]);
        aggregator.computeAll();
        expect(aggregator.getByZoneId(parent.id)?.doorsOpen).toBe(1);
        expect(aggregator.getByZoneId(parent.id)?.doorsTotal).toBe(1);
      });
    });

    // Spec 257 — motorised windows are counted apart from shutters and contact sensors.
    describe("windows (spec 257)", () => {
      function seedWindow(
        zoneId: string,
        keys: { key: string; type: string; category: string; value: string }[],
      ) {
        const dev = seedDevice(db, { name: `Window-${crypto.randomUUID()}`, dataKeys: keys });
        const eq = equipmentManager.create({ name: "Velux", type: "window", zoneId });
        keys.forEach((k, i) => equipmentManager.addDataBinding(eq.id, dev.dataIds[i], k.key));
        return eq;
      }
      const position = (v: number) => ({
        key: "position",
        type: "number",
        category: "shutter_position",
        value: String(v),
      });

      it("counts a closed window and one left ajar at 5 %", () => {
        const zone = zoneManager.create({ name: "Combles" });
        seedWindow(zone.id, [position(0)]);
        seedWindow(zone.id, [position(5)]);
        aggregator.computeAll();
        const data = aggregator.getByZoneId(zone.id);
        expect(data?.windowsTotal).toBe(2);
        expect(data?.windowsOpen).toBe(1);
      });

      it("keeps a window's position out of the shutter counts", () => {
        const zone = zoneManager.create({ name: "Bureau" });
        seedWindow(zone.id, [position(100)]);
        aggregator.computeAll();
        const data = aggregator.getByZoneId(zone.id);
        expect(data?.windowsOpen).toBe(1);
        expect(data?.shuttersTotal).toBe(0);
        expect(data?.averageShutterPosition).toBeNull();
        expect(data?.doorsTotal).toBe(0);
      });

      it("counts a window and an open contact sensor separately", () => {
        const zone = zoneManager.create({ name: "Chambre" });
        seedWindow(zone.id, [position(30)]);
        const dev = seedDevice(db, {
          name: "Contact1",
          dataKeys: [
            { key: "contact", type: "boolean", category: "contact_window", value: "false" },
          ],
        });
        const sensor = equipmentManager.create({
          name: "Capteur",
          type: "sensor",
          zoneId: zone.id,
        });
        equipmentManager.addDataBinding(sensor.id, dev.dataIds[0], "contact");
        aggregator.computeAll();
        const data = aggregator.getByZoneId(zone.id);
        expect(data?.openWindows).toBe(1);
        expect(data?.windowsOpen).toBe(1);
        expect(data?.windowsTotal).toBe(1);
      });

      it("counts a child zone's window in the parent", () => {
        const parent = zoneManager.create({ name: "Etage" });
        const child = zoneManager.create({ name: "Chambre Amy", parentId: parent.id });
        seedWindow(child.id, [position(50)]);
        aggregator.computeAll();
        expect(aggregator.getByZoneId(parent.id)?.windowsOpen).toBe(1);
        expect(aggregator.getByZoneId(parent.id)?.windowsTotal).toBe(1);
      });

      it("counts a window with no state as open (#1768)", () => {
        const zone = zoneManager.create({ name: "Grenier" });
        seedWindow(zone.id, [{ key: "rssi", type: "number", category: "rssi", value: "-60" }]);
        aggregator.computeAll();
        const data = aggregator.getByZoneId(zone.id);
        expect(data?.windowsTotal).toBe(1);
        expect(data?.windowsOpen).toBe(1);
      });
    });

    it("counts an opening that says nothing as open (#1768)", () => {
      const zone = zoneManager.create({ name: "Grange" });
      const add = (type: "sensor" | "shutter", key: string, category: string, value: string) => {
        const device = seedDevice(db, {
          name: `${key} ${value}`,
          dataKeys: [
            { key, type: type === "shutter" ? "number" : "boolean", category, value } as never,
          ],
        });
        const eq = equipmentManager.create({ name: `${key} ${value}`, type, zoneId: zone.id });
        equipmentManager.addDataBinding(eq.id, device.dataIds[0], key);
      };
      add("sensor", "door", "contact_door", "null");
      add("sensor", "door", "contact_door", "true");
      add("sensor", "window", "contact_window", "null");
      add("shutter", "position", "shutter_position", "null");
      add("shutter", "position", "shutter_position", "0");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.openDoors).toBe(1);
      expect(data?.openWindows).toBe(1);
      expect(data?.shuttersTotal).toBe(2);
      expect(data?.shuttersOpen).toBe(1);
      expect(data?.averageShutterPosition).toBe(0);
    });

    it("counts lights on and total from on_off_state category", () => {
      const zone = zoneManager.create({ name: "Salon" });

      const dev1 = seedDevice(db, {
        name: "Light1",
        dataKeys: [
          { key: "state", type: "boolean", category: "on_off_state", value: JSON.stringify("ON") },
        ],
        orderKeys: [{ key: "state", payloadKey: "state" }],
      });
      const dev2 = seedDevice(db, {
        name: "Light2",
        dataKeys: [
          { key: "state", type: "boolean", category: "on_off_state", value: JSON.stringify("OFF") },
        ],
        orderKeys: [{ key: "state", payloadKey: "state" }],
      });

      const eq1 = equipmentManager.create({ name: "Spots", type: "light_onoff", zoneId: zone.id });
      equipmentManager.addDataBinding(eq1.id, dev1.dataIds[0], "state");

      const eq2 = equipmentManager.create({ name: "Lampe", type: "light_onoff", zoneId: zone.id });
      equipmentManager.addDataBinding(eq2.id, dev2.dataIds[0], "state");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.lightsOn).toBe(1);
      expect(data?.lightsTotal).toBe(2);
    });

    // #1140 — a light counts once, whatever its channels: on when any is on.
    it("counts a two-channel light once, on when any channel is on", () => {
      const zone = zoneManager.create({ name: "Cuisine" });

      const dev = seedDevice(db, {
        name: "DualSwitch",
        dataKeys: [
          {
            key: "state_l1",
            type: "boolean",
            category: "on_off_state",
            value: JSON.stringify("OFF"),
          },
          {
            key: "state_l2",
            type: "boolean",
            category: "on_off_state",
            value: JSON.stringify("ON"),
          },
        ],
      });
      const dual = equipmentManager.create({
        name: "Plafonnier",
        type: "light_onoff",
        zoneId: zone.id,
      });
      equipmentManager.addDataBinding(dual.id, dev.dataIds[0], "state");
      equipmentManager.addDataBinding(dual.id, dev.dataIds[1], "state_2");

      aggregator.computeAll();
      expect(aggregator.getByZoneId(zone.id)?.lightsTotal).toBe(1);
      expect(aggregator.getByZoneId(zone.id)?.lightsOn).toBe(1);

      // Both channels off: still one light, now off.
      db.prepare("UPDATE device_data SET value = ? WHERE id = ?").run(
        JSON.stringify("OFF"),
        dev.dataIds[1],
      );
      aggregator.computeAll();
      expect(aggregator.getByZoneId(zone.id)?.lightsTotal).toBe(1);
      expect(aggregator.getByZoneId(zone.id)?.lightsOn).toBe(0);
    });

    // Spec 152 — the solar command channel state is an internal actuator state,
    // never a zone-level measurement. A water_heater's solar_state binding must
    // not leak into any aggregate (in particular it is not counted as a light).
    it("excludes solar_state from zone aggregation", () => {
      const zone = zoneManager.create({ name: "Buanderie" });

      const light = seedDevice(db, {
        name: "Light",
        dataKeys: [
          { key: "state", type: "boolean", category: "on_off_state", value: JSON.stringify("ON") },
        ],
      });
      const solar = seedDevice(db, {
        name: "SolarRelay",
        dataKeys: [
          { key: "state", type: "boolean", category: "on_off_state", value: JSON.stringify("ON") },
        ],
      });

      const lamp = equipmentManager.create({ name: "Lampe", type: "light_onoff", zoneId: zone.id });
      equipmentManager.addDataBinding(lamp.id, light.dataIds[0], "state");

      const heater = equipmentManager.create({
        name: "Chauffe-eau",
        type: "water_heater",
        zoneId: zone.id,
      });
      // Bound under the solar alias → category override solar_state.
      equipmentManager.addDataBinding(heater.id, solar.dataIds[0], "solar_state");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      // Only the actual light counts; the solar_state binding is ignored.
      expect(data?.lightsTotal).toBe(1);
      expect(data?.lightsOn).toBe(1);
    });
  });

  // ============================================================
  // Recursive aggregation
  // ============================================================

  describe("recursive aggregation", () => {
    it("parent zone aggregates children data", () => {
      const parent = zoneManager.create({ name: "Étage 1" });
      const child1 = zoneManager.create({ name: "Salon", parentId: parent.id });
      const child2 = zoneManager.create({ name: "Cuisine", parentId: parent.id });

      // Salon: temperature 20
      const dev1 = seedDevice(db, {
        name: "TempSalon",
        dataKeys: [{ key: "temperature", type: "number", category: "temperature", value: "20" }],
      });
      const eq1 = equipmentManager.create({
        name: "Temp Salon",
        type: "sensor",
        zoneId: child1.id,
      });
      equipmentManager.addDataBinding(eq1.id, dev1.dataIds[0], "temperature");

      // Cuisine: temperature 22
      const dev2 = seedDevice(db, {
        name: "TempCuisine",
        dataKeys: [{ key: "temperature", type: "number", category: "temperature", value: "22" }],
      });
      const eq2 = equipmentManager.create({
        name: "Temp Cuisine",
        type: "sensor",
        zoneId: child2.id,
      });
      equipmentManager.addDataBinding(eq2.id, dev2.dataIds[0], "temperature");

      aggregator.computeAll();

      // Parent should have AVG of 20 and 22 = 21
      const parentData = aggregator.getByZoneId(parent.id);
      expect(parentData?.temperature).toBe(21);

      // Children should have their own values
      expect(aggregator.getByZoneId(child1.id)?.temperature).toBe(20);
      expect(aggregator.getByZoneId(child2.id)?.temperature).toBe(22);
    });

    it("parent aggregates motion OR across children", () => {
      const parent = zoneManager.create({ name: "Étage 1" });
      const child1 = zoneManager.create({ name: "Salon", parentId: parent.id });
      const child2 = zoneManager.create({ name: "Cuisine", parentId: parent.id });

      // Salon: no motion
      const dev1 = seedDevice(db, {
        name: "PIRSalon",
        dataKeys: [{ key: "occupancy", type: "boolean", category: "motion", value: "false" }],
      });
      const eq1 = equipmentManager.create({ name: "PIR Salon", type: "sensor", zoneId: child1.id });
      equipmentManager.addDataBinding(eq1.id, dev1.dataIds[0], "occupancy");

      // Cuisine: motion detected
      const dev2 = seedDevice(db, {
        name: "PIRCuisine",
        dataKeys: [{ key: "occupancy", type: "boolean", category: "motion", value: "true" }],
      });
      const eq2 = equipmentManager.create({
        name: "PIR Cuisine",
        type: "sensor",
        zoneId: child2.id,
      });
      equipmentManager.addDataBinding(eq2.id, dev2.dataIds[0], "occupancy");

      aggregator.computeAll();

      // Parent has motion because Cuisine has motion
      expect(aggregator.getByZoneId(parent.id)?.motion).toBe(true);
      expect(aggregator.getByZoneId(parent.id)?.motionSensors).toBe(2);
      expect(aggregator.getByZoneId(child1.id)?.motion).toBe(false);
      expect(aggregator.getByZoneId(child1.id)?.motionSensors).toBe(1);
      expect(aggregator.getByZoneId(child2.id)?.motion).toBe(true);
      expect(aggregator.getByZoneId(child2.id)?.motionSensors).toBe(1);
    });

    it("parent aggregates shutter data from children", () => {
      const parent = zoneManager.create({ name: "Maison" });
      const child1 = zoneManager.create({ name: "Salon", parentId: parent.id });
      const child2 = zoneManager.create({ name: "Chambre", parentId: parent.id });

      // Salon: shutter at 100 (open)
      const dev1 = seedDevice(db, {
        name: "Shutter1",
        dataKeys: [{ key: "position", type: "number", category: "shutter_position", value: "100" }],
      });
      const eq1 = equipmentManager.create({
        name: "Volet Salon",
        type: "shutter",
        zoneId: child1.id,
      });
      equipmentManager.addDataBinding(eq1.id, dev1.dataIds[0], "position");

      // Chambre: shutter at 0 (closed)
      const dev2 = seedDevice(db, {
        name: "Shutter2",
        dataKeys: [{ key: "position", type: "number", category: "shutter_position", value: "0" }],
      });
      const eq2 = equipmentManager.create({
        name: "Volet Chambre",
        type: "shutter",
        zoneId: child2.id,
      });
      equipmentManager.addDataBinding(eq2.id, dev2.dataIds[0], "position");

      aggregator.computeAll();

      const parentData = aggregator.getByZoneId(parent.id);
      expect(parentData?.shuttersTotal).toBe(2);
      expect(parentData?.shuttersOpen).toBe(1);
      expect(parentData?.averageShutterPosition).toBe(50); // (100+0)/2

      expect(aggregator.getByZoneId(child1.id)?.shuttersOpen).toBe(1);
      expect(aggregator.getByZoneId(child2.id)?.shuttersOpen).toBe(0);
    });

    it("parent sums light counts from children", () => {
      const parent = zoneManager.create({ name: "Maison" });
      const child1 = zoneManager.create({ name: "Salon", parentId: parent.id });
      const child2 = zoneManager.create({ name: "Cuisine", parentId: parent.id });

      // Salon: 1 light on
      const dev1 = seedDevice(db, {
        name: "Light1",
        dataKeys: [
          { key: "state", type: "boolean", category: "on_off_state", value: JSON.stringify("ON") },
        ],
      });
      const eq1 = equipmentManager.create({
        name: "Spots Salon",
        type: "light_onoff",
        zoneId: child1.id,
      });
      equipmentManager.addDataBinding(eq1.id, dev1.dataIds[0], "state");

      // Cuisine: 1 light off
      const dev2 = seedDevice(db, {
        name: "Light2",
        dataKeys: [
          { key: "state", type: "boolean", category: "on_off_state", value: JSON.stringify("OFF") },
        ],
      });
      const eq2 = equipmentManager.create({
        name: "Plafonnier Cuisine",
        type: "light_onoff",
        zoneId: child2.id,
      });
      equipmentManager.addDataBinding(eq2.id, dev2.dataIds[0], "state");

      aggregator.computeAll();

      const parentData = aggregator.getByZoneId(parent.id);
      expect(parentData?.lightsOn).toBe(1);
      expect(parentData?.lightsTotal).toBe(2);
    });
  });

  // ============================================================
  // Reactive updates via equipment.data.changed
  // ============================================================

  describe("what a temperature measures (spec 245)", () => {
    /** A sensor of `zoneId` with one reading per `[alias, category, value]`. */
    function seedSensor(
      zoneId: string,
      type: EquipmentType,
      readings: [alias: string, category: string, value: number][],
    ): string {
      const dev = seedDevice(db, {
        name: `Probe ${readings.map((r) => r.join("-")).join()}`,
        dataKeys: readings.map(([alias, category, value]) => ({
          key: alias,
          type: "number",
          category,
          value: String(value),
        })),
      });
      const eq = equipmentManager.create({ name: "Probe", type, zoneId });
      readings.forEach(([alias], i) =>
        equipmentManager.addDataBinding(eq.id, dev.dataIds[i], alias),
      );
      return eq.id;
    }

    it("averages a room temperature whatever its alias", () => {
      const zone = zoneManager.create({ name: "Salon" });
      seedSensor(zone.id, "sensor", [["room_temp", "temperature", 21]]);
      seedSensor(zone.id, "sensor", [["temperature", "temperature", 19]]);
      aggregator.computeAll();
      expect(aggregator.getByZoneId(zone.id)?.temperature).toBe(20);
    });

    it("leaves out every other temperature and humidity, even under the alias `temperature`", () => {
      const zone = zoneManager.create({ name: "Salon" });
      for (const c of ["outdoor", "water", "soil", "device", "other"]) {
        seedSensor(zone.id, "sensor", [["temperature", `temperature_${c}`, 80]]);
      }
      for (const c of ["outdoor", "soil", "other"]) {
        seedSensor(zone.id, "sensor", [["humidity", `humidity_${c}`, 99]]);
      }
      aggregator.computeAll();
      expect(aggregator.getByZoneId(zone.id)?.temperature).toBeNull();
      expect(aggregator.getByZoneId(zone.id)?.humidity).toBeNull();
    });

    it("leaves out a water heater's, a charger's and a pool heat pump's plain temperature", () => {
      const zone = zoneManager.create({ name: "Garage" });
      seedSensor(zone.id, "water_heater", [["water_temperature", "temperature", 55]]);
      seedSensor(zone.id, "ev_charger", [["charger_temperature", "temperature", 40]]);
      seedSensor(zone.id, "pool_heat_pump", [["temperature", "temperature", 28]]);
      seedSensor(zone.id, "thermostat", [["setpoint", "temperature", 24]]);
      aggregator.computeAll();
      expect(aggregator.getByZoneId(zone.id)?.temperature).toBeNull();
    });

    it("follows at once what the owner says a reading measures", () => {
      const zone = zoneManager.create({ name: "Cellier" });
      seedSensor(zone.id, "sensor", [
        ["temperature", "temperature", 20],
        ["humidity", "humidity", 50],
      ]);
      const freezer = seedSensor(zone.id, "sensor", [
        ["temperature", "temperature", -18],
        ["humidity", "humidity", 10],
      ]);
      aggregator.computeAll();
      expect(aggregator.getByZoneId(zone.id)?.temperature).toBe(1);

      const idOf = (alias: string) =>
        equipmentManager.getDataBindingsWithValues(freezer).find((b) => b.alias === alias)!.id;
      equipmentManager.setDataBindingCategory(freezer, idOf("temperature"), "temperature_other");
      equipmentManager.setDataBindingCategory(freezer, idOf("humidity"), "humidity_other");
      expect(aggregator.getByZoneId(zone.id)?.temperature).toBe(20);
      expect(aggregator.getByZoneId(zone.id)?.humidity).toBe(50);

      equipmentManager.setDataBindingCategory(freezer, idOf("temperature"), null);
      expect(aggregator.getByZoneId(zone.id)?.temperature).toBe(1);
    });
  });

  describe("reactive updates", () => {
    it("updates aggregation when equipment data changes", () => {
      const zone = zoneManager.create({ name: "Salon" });

      const dev = seedDevice(db, {
        name: "Temp1",
        dataKeys: [{ key: "temperature", type: "number", category: "temperature", value: "20" }],
      });
      const eq = equipmentManager.create({ name: "Sensor", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "temperature");

      aggregator.computeAll();
      expect(aggregator.getByZoneId(zone.id)?.temperature).toBe(20);

      // Simulate device data update → equipment.data.changed
      db.prepare("UPDATE device_data SET value = ? WHERE id = ?").run("25", dev.dataIds[0]);
      events.length = 0;

      eventBus.emit({
        type: "equipment.data.changed",
        equipmentId: eq.id,
        alias: "temperature",
        value: 25,
        previous: 20,
      });

      expect(aggregator.getByZoneId(zone.id)?.temperature).toBe(25);

      // Should have emitted zone.data.changed
      const zoneEvents = events.filter((e) => e.type === "zone.data.changed");
      expect(zoneEvents.length).toBeGreaterThanOrEqual(1);
    });

    it("does not emit zone.data.changed when aggregation is unchanged", () => {
      const zone = zoneManager.create({ name: "Salon" });

      const dev = seedDevice(db, {
        name: "Temp1",
        dataKeys: [{ key: "temperature", type: "number", category: "temperature", value: "20" }],
      });
      const eq = equipmentManager.create({ name: "Sensor", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "temperature");

      aggregator.computeAll();
      events.length = 0;

      // Emit equipment.data.changed but value didn't actually change in DB
      eventBus.emit({
        type: "equipment.data.changed",
        equipmentId: eq.id,
        alias: "temperature",
        value: 20,
        previous: 20,
      });

      const zoneEvents = events.filter((e) => e.type === "zone.data.changed");
      expect(zoneEvents).toHaveLength(0);
    });

    it("propagates changes up the parent chain", () => {
      const parent = zoneManager.create({ name: "Étage" });
      const child = zoneManager.create({ name: "Salon", parentId: parent.id });

      const dev = seedDevice(db, {
        name: "PIR1",
        dataKeys: [{ key: "occupancy", type: "boolean", category: "motion", value: "false" }],
      });
      const eq = equipmentManager.create({ name: "PIR", type: "sensor", zoneId: child.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "occupancy");

      aggregator.computeAll();
      expect(aggregator.getByZoneId(parent.id)?.motion).toBe(false);

      // Motion detected
      db.prepare("UPDATE device_data SET value = ? WHERE id = ?").run("true", dev.dataIds[0]);
      events.length = 0;

      eventBus.emit({
        type: "equipment.data.changed",
        equipmentId: eq.id,
        alias: "occupancy",
        value: true,
        previous: false,
      });

      expect(aggregator.getByZoneId(child.id)?.motion).toBe(true);
      expect(aggregator.getByZoneId(parent.id)?.motion).toBe(true);

      // Both zones should have emitted zone.data.changed
      const zoneEvents = events.filter((e) => e.type === "zone.data.changed");
      expect(zoneEvents).toHaveLength(2);
    });

    it("updates motionSince on motion state transition", () => {
      const zone = zoneManager.create({ name: "Entrée" });

      const dev = seedDevice(db, {
        name: "PIR1",
        dataKeys: [{ key: "occupancy", type: "boolean", category: "motion", value: "false" }],
      });
      const eq = equipmentManager.create({ name: "PIR", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "occupancy");

      aggregator.computeAll();
      const initialSince = aggregator.getByZoneId(zone.id)?.motionSince;
      expect(initialSince).toEqual(expect.any(String));

      // Simulate same-value update (no motion change) — motionSince should be preserved
      eventBus.emit({
        type: "equipment.data.changed",
        equipmentId: eq.id,
        alias: "occupancy",
        value: false,
        previous: false,
      });
      expect(aggregator.getByZoneId(zone.id)?.motionSince).toBe(initialSince);

      // Now motion detected — motionSince should change
      db.prepare("UPDATE device_data SET value = ? WHERE id = ?").run("true", dev.dataIds[0]);
      eventBus.emit({
        type: "equipment.data.changed",
        equipmentId: eq.id,
        alias: "occupancy",
        value: true,
        previous: false,
      });

      const newSince = aggregator.getByZoneId(zone.id)?.motionSince;
      expect(newSince).toEqual(expect.any(String));
      expect(aggregator.getByZoneId(zone.id)?.motion).toBe(true);
    });

    it("motionSince is null for zones without motion sensors", () => {
      const zone = zoneManager.create({ name: "Salon" });

      const dev = seedDevice(db, {
        name: "Temp1",
        dataKeys: [{ key: "temperature", type: "number", category: "temperature", value: "20" }],
      });
      const eq = equipmentManager.create({ name: "Sensor", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "temperature");

      aggregator.computeAll();
      expect(aggregator.getByZoneId(zone.id)?.motionSince).toBeNull();
    });
  });

  // ============================================================
  // Edge cases
  // ============================================================

  describe("edge cases", () => {
    it("handles null values in bindings (excluded from AVG)", () => {
      const zone = zoneManager.create({ name: "Salon" });

      // One sensor with value, one with null
      const dev1 = seedDevice(db, {
        name: "Temp1",
        dataKeys: [{ key: "temperature", type: "number", category: "temperature", value: "20" }],
      });
      const dev2 = seedDevice(db, {
        name: "Temp2",
        dataKeys: [
          {
            key: "temperature",
            type: "number",
            category: "temperature",
            value: null as unknown as string,
          },
        ],
      });

      const eq1 = equipmentManager.create({ name: "Sensor 1", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq1.id, dev1.dataIds[0], "temperature");

      const eq2 = equipmentManager.create({ name: "Sensor 2", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq2.id, dev2.dataIds[0], "temperature");

      aggregator.computeAll();

      // Should only use the non-null value
      const data = aggregator.getByZoneId(zone.id);
      expect(data?.temperature).toBe(20);
    });

    it("getAll returns data for all zones", () => {
      const z1 = zoneManager.create({ name: "Salon" });
      const z2 = zoneManager.create({ name: "Cuisine" });

      aggregator.computeAll();

      const all = aggregator.getAll();
      expect(Object.keys(all)).toHaveLength(2);
      expect(all[z1.id]).toBeDefined();
      expect(all[z2.id]).toBeDefined();
    });

    it("returns null for unknown zone", () => {
      expect(aggregator.getByZoneId("unknown")).toBeNull();
    });

    it("handles mixed sensor and light data in same zone", () => {
      const zone = zoneManager.create({ name: "Salon" });

      const devTemp = seedDevice(db, {
        name: "Temp1",
        dataKeys: [{ key: "temperature", type: "number", category: "temperature", value: "21.5" }],
      });
      const devLight = seedDevice(db, {
        name: "Light1",
        dataKeys: [
          { key: "state", type: "boolean", category: "on_off_state", value: JSON.stringify("ON") },
        ],
      });

      const eqTemp = equipmentManager.create({ name: "Temp", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eqTemp.id, devTemp.dataIds[0], "temperature");

      const eqLight = equipmentManager.create({
        name: "Spots",
        type: "light_onoff",
        zoneId: zone.id,
      });
      equipmentManager.addDataBinding(eqLight.id, devLight.dataIds[0], "state");

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.temperature).toBe(21.5);
      expect(data?.lightsOn).toBe(1);
      expect(data?.lightsTotal).toBe(1);
    });
  });

  // ============================================================
  // Spec 170 — power aggregation
  // ============================================================

  describe("power aggregation (spec 170)", () => {
    /** Seed a device exposing one numeric `power` channel and bind it to a new equipment. */
    function seedMeter(
      zoneId: string,
      opts: {
        name: string;
        watts?: string | null;
        type?: EquipmentType;
        dataType?: string;
        category?: string;
        /** The binding alias, for a meter whose live channel is not `power`. */
        alias?: string;
      },
    ) {
      const alias = opts.alias ?? "power";
      const dev = seedDevice(db, {
        name: opts.name,
        dataKeys: [
          {
            key: alias,
            type: opts.dataType ?? "number",
            category: opts.category ?? "power",
            value: opts.watts ?? undefined,
          },
        ],
      });
      const eq = equipmentManager.create({
        name: opts.name,
        type: opts.type ?? "energy_meter",
        zoneId,
      });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], alias);
      return { dev, eq };
    }

    it("leaves a home battery out, a stray power reading included (spec 258)", () => {
      const zone = zoneManager.create({ name: "Garage" });
      seedMeter(zone.id, { name: "Feed", watts: "39.4" });
      seedMeter(zone.id, { name: "Batterie", watts: "2000", type: "home_battery" });

      aggregator.computeAll();

      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBe(39);
    });

    it("sums one submeter's live power", () => {
      const zone = zoneManager.create({ name: "Gite" });
      seedMeter(zone.id, { name: "Feed", watts: "39.4" });

      aggregator.computeAll();

      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBe(39);
    });

    it("rolls up submeters from descendant zones", () => {
      const parent = zoneManager.create({ name: "Gite" });
      const child = zoneManager.create({ name: "Salle à manger", parentId: parent.id });
      seedMeter(parent.id, { name: "Feed", watts: "39.4" });
      seedMeter(child.id, { name: "Hob", watts: "8.2" });

      aggregator.computeAll();

      expect(aggregator.getByZoneId(parent.id)?.powerTotal).toBe(48);
      expect(aggregator.getByZoneId(child.id)?.powerTotal).toBe(8);
    });

    it("reports null — not zero — for a zone with no metered equipment", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const dev = seedDevice(db, {
        name: "Temp",
        dataKeys: [{ key: "temperature", type: "number", category: "temperature", value: "20" }],
      });
      const eq = equipmentManager.create({ name: "Sensor", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "temperature");

      aggregator.computeAll();

      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBeNull();
    });

    it("excludes the main energy meter", () => {
      const zone = zoneManager.create({ name: "Domaine" });
      seedMeter(zone.id, { name: "EDF", watts: "1200", type: "main_energy_meter" });

      aggregator.computeAll();

      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBeNull();
    });

    it("excludes production meters", () => {
      const zone = zoneManager.create({ name: "Domaine" });
      seedMeter(zone.id, { name: "Solaire", watts: "800", type: "energy_production_meter" });

      aggregator.computeAll();

      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBeNull();
    });

    it("includes a metering switch (a plug reporting power alongside state)", () => {
      const zone = zoneManager.create({ name: "Bureau" });
      const dev = seedDevice(db, {
        name: "Plug",
        dataKeys: [
          { key: "state", type: "boolean", category: "on_off_state", value: "true" },
          { key: "power", type: "number", category: "power", value: "62.5" },
        ],
      });
      const eq = equipmentManager.create({ name: "Plug", type: "switch", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "state");
      equipmentManager.addDataBinding(eq.id, dev.dataIds[1], "power");

      aggregator.computeAll();

      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBe(63);
    });

    it("drops a stale reading instead of counting it as 0 W", () => {
      const zone = zoneManager.create({ name: "Gite" });
      const { dev } = seedMeter(zone.id, { name: "Feed", watts: "39.4" });
      // Older than the 2-minute power budget: the clamp stopped reporting, which
      // says nothing about whether the load is running.
      db.prepare("UPDATE device_data SET last_updated = ? WHERE id = ?").run(
        new Date(Date.now() - 30 * 60 * 1000).toISOString(),
        dev.dataIds[0],
      );

      aggregator.computeAll();

      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBeNull();
    });

    it("excludes an offline submeter and counts it in unavailableEquipmentsByCategory", () => {
      const zone = zoneManager.create({ name: "Gite" });
      seedMeter(zone.id, { name: "Feed", watts: "39.4" });
      const offline = seedMeter(zone.id, { name: "Hob", watts: "8.2" });
      db.prepare("UPDATE devices SET status = 'offline' WHERE id = ?").run(offline.dev.deviceId);

      aggregator.computeAll();

      const data = aggregator.getByZoneId(zone.id);
      expect(data?.powerTotal).toBe(39);
      expect(data?.unavailableEquipmentsByCategory).toEqual({ power: 1 });
    });

    it("ignores a power binding with no value", () => {
      const zone = zoneManager.create({ name: "Gite" });
      seedMeter(zone.id, { name: "Feed", watts: null });

      aggregator.computeAll();

      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBeNull();
    });

    it("ignores a non-numeric power channel (a state, not a measurement)", () => {
      const zone = zoneManager.create({ name: "Salon" });
      seedMeter(zone.id, {
        name: "Thermostat",
        watts: "true",
        type: "thermostat",
        dataType: "boolean",
      });

      aggregator.computeAll();

      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBeNull();
    });

    it("reports a measured 0 W as 0, distinct from null", () => {
      const zone = zoneManager.create({ name: "Gite" });
      seedMeter(zone.id, { name: "Feed", watts: "0" });
      seedMeter(zone.id, { name: "Hob", watts: "0" });

      aggregator.computeAll();

      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBe(0);
    });

    it("sums a backwards clamp as reported, without absolute value or clamping", () => {
      const zone = zoneManager.create({ name: "Gite" });
      seedMeter(zone.id, { name: "Backwards", watts: "-250" });
      seedMeter(zone.id, { name: "Feed", watts: "100" });

      aggregator.computeAll();

      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBe(-150);
    });

    it("keeps a meter seeing local production signed (spec 195)", () => {
      const zone = zoneManager.create({ name: "Piscine" });
      const { eq } = seedMeter(zone.id, { name: "Piscine", watts: "-412" });
      equipmentManager.update(eq.id, { localProduction: true });
      seedMeter(zone.id, { name: "Spot", watts: "30" });

      aggregator.computeAll();

      // The panel behind the pool meter is exporting: the zone shows it.
      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBe(-382);
    });

    it("rounds the sum to whole watts", () => {
      const zone = zoneManager.create({ name: "Gite" });
      seedMeter(zone.id, { name: "A", watts: "39.4" });
      seedMeter(zone.id, { name: "B", watts: "8.2" });
      seedMeter(zone.id, { name: "C", watts: "0.04" });

      aggregator.computeAll();

      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBe(48);
    });

    it("emits zone.data.changed when only the power total moved", () => {
      const zone = zoneManager.create({ name: "Gite" });
      const { dev, eq } = seedMeter(zone.id, { name: "Feed", watts: "39.4" });

      aggregator.computeAll();
      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBe(39);

      db.prepare("UPDATE device_data SET value = ? WHERE id = ?").run("2400", dev.dataIds[0]);
      events.length = 0;

      eventBus.emit({
        type: "equipment.data.changed",
        equipmentId: eq.id,
        alias: "power",
        value: 2400,
        previous: 39.4,
      });

      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBe(2400);
      expect(events.filter((e) => e.type === "zone.data.changed").length).toBeGreaterThanOrEqual(1);
    });

    it("counts a meter six minutes quiet whose cadence is not known yet", () => {
      const zone = zoneManager.create({ name: "Gite" });
      const { dev } = seedMeter(zone.id, { name: "NLPC", watts: "850" });
      // Six minutes old, and nothing here has ever recorded an arrival, so the
      // binding carries the learning budget (spec 175). Under the old
      // two-minute meter window a healthy 300 s source dropped out of the total
      // for most of every cycle, while its own card still printed live watts.
      db.prepare("UPDATE device_data SET last_updated = ? WHERE id = ?").run(
        new Date(Date.now() - 6 * 60 * 1000).toISOString(),
        dev.dataIds[0],
      );

      aggregator.computeAll();

      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBe(850);
    });

    it("still drops a reading past the learning budget", () => {
      const zone = zoneManager.create({ name: "Gite" });
      const { dev } = seedMeter(zone.id, { name: "NLPC", watts: "850" });
      db.prepare("UPDATE device_data SET last_updated = ? WHERE id = ?").run(
        new Date(Date.now() - 30 * 60 * 1000).toISOString(),
        dev.dataIds[0],
      );

      aggregator.computeAll();

      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBeNull();
    });

    it("ignores a `demand_5min` channel, which no plugin has ever produced", () => {
      // The alias was a fallback in `LIVE_POWER_ALIASES` on the premise that a
      // Legrand NLPC has no `power` channel. It has one, and no integration in
      // the registry has ever declared `demand_5min` (spec 175). A meter
      // carrying only that channel contributes nothing, which is the honest
      // answer for a channel nothing produces.
      const zone = zoneManager.create({ name: "Gite" });
      const dev = seedDevice(db, {
        name: "Meter",
        dataKeys: [{ key: "demand_5min", type: "number", category: "power", value: "300" }],
      });
      const eq = equipmentManager.create({ name: "Meter", type: "energy_meter", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "demand_5min");

      aggregator.computeAll();

      expect(aggregator.getByZoneId(zone.id)?.powerTotal).toBeNull();
    });

    it("drops a reading that ages out with no event, on its own tick", () => {
      vi.useFakeTimers();
      const ticking = new ZoneAggregator(zoneManager, equipmentManager, eventBus, logger);
      try {
        const zone = zoneManager.create({ name: "Gite" });
        const { dev } = seedMeter(zone.id, { name: "Feed", watts: "39.4" });
        ticking.computeAll();
        expect(ticking.getByZoneId(zone.id)?.powerTotal).toBe(39);

        // The clamp goes quiet. Nothing reports, so nothing recomputes the zone
        // except the wallclock tick: without it the pill keeps printing 39 W
        // for as long as the zone stays quiet.
        db.prepare("UPDATE device_data SET last_updated = ? WHERE id = ?").run(
          new Date(Date.now() - 30 * 60 * 1000).toISOString(),
          dev.dataIds[0],
        );
        vi.advanceTimersByTime(60_000);

        expect(ticking.getByZoneId(zone.id)?.powerTotal).toBeNull();
      } finally {
        ticking.destroy();
        vi.useRealTimers();
      }
    });
  });

  // ============================================================
  // Stale-aggregate fixes, all driven through the event bus
  // ============================================================

  describe("event-bus driven recomputation", () => {
    const zoneChanges = (zoneId: string) =>
      events.filter(
        (e): e is Extract<EngineEvent, { type: "zone.data.changed" }> =>
          e.type === "zone.data.changed" && e.zoneId === zoneId,
      );

    function motionSensor(zoneId: string, name = "PIR") {
      const dev = seedDevice(db, {
        name,
        dataKeys: [{ key: "motion", category: "motion", value: "true" }],
      });
      const eq = equipmentManager.create({ name, type: "sensor", zoneId });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "motion");
      return { eq, dev };
    }

    it("drops an offline sensor's value on equipment.status.changed", () => {
      const zone = zoneManager.create({ name: "Salon" });
      const dev = seedDevice(db, {
        name: "Temp",
        dataKeys: [{ key: "temperature", type: "number", category: "temperature", value: "20" }],
      });
      const eq = equipmentManager.create({ name: "Temp", type: "sensor", zoneId: zone.id });
      equipmentManager.addDataBinding(eq.id, dev.dataIds[0], "temperature");
      aggregator.computeAll();
      expect(aggregator.getByZoneId(zone.id)?.temperature).toBe(20);
      events.length = 0;

      db.prepare("UPDATE devices SET status = 'offline' WHERE id = ?").run(dev.deviceId);
      eventBus.emit({
        type: "equipment.status.changed",
        equipmentId: eq.id,
        equipmentName: "Temp",
        oldStatus: "online",
        newStatus: "offline",
      });

      expect(aggregator.getByZoneId(zone.id)?.temperature).toBeNull();
      expect(zoneChanges(zone.id)).toHaveLength(1);
    });

    it("clears the old zone when an equipment moves (equipment.updated)", () => {
      const a = zoneManager.create({ name: "A" });
      const b = zoneManager.create({ name: "B" });
      const { eq } = motionSensor(a.id);
      aggregator.computeAll();
      expect(aggregator.getByZoneId(a.id)?.motion).toBe(true);
      events.length = 0;

      equipmentManager.update(eq.id, { zoneId: b.id });

      expect(aggregator.getByZoneId(a.id)?.motion).toBe(false);
      expect(aggregator.getByZoneId(a.id)?.motionSensors).toBe(0);
      expect(aggregator.getByZoneId(b.id)?.motion).toBe(true);
      expect(zoneChanges(a.id)).toHaveLength(1);
      expect(zoneChanges(b.id)).toHaveLength(1);
    });

    it("drops a removed zone from the cache and stays silent for zones that did not change", () => {
      const parent = zoneManager.create({ name: "Parent" });
      const child = zoneManager.create({ name: "Child", parentId: parent.id });
      const { eq } = motionSensor(child.id);
      aggregator.computeAll();
      expect(aggregator.getByZoneId(parent.id)?.motion).toBe(true);
      equipmentManager.delete(eq.id);
      events.length = 0;

      zoneManager.delete(child.id);

      expect(aggregator.getByZoneId(child.id)).toBeNull();
      expect(Object.keys(aggregator.getAll())).not.toContain(child.id);
      expect(zoneChanges(parent.id)).toHaveLength(0);
    });

    it("stays silent at boot even when sunlight.changed reaches the cache first", () => {
      zoneManager.ensureRootZone();
      const zone = zoneManager.create({ name: "Salon" });
      motionSensor(zone.id);
      aggregator.destroy();
      const booting = new ZoneAggregator(zoneManager, equipmentManager, eventBus, logger);
      try {
        events.length = 0;
        eventBus.emit({ type: "sunlight.changed" });
        events.length = 0;
        eventBus.emit({ type: "system.started" });
        expect(events.filter((e) => e.type === "zone.data.changed")).toHaveLength(0);
      } finally {
        booting.destroy();
      }
    });

    it("stays silent on the first computation and on a recompute that changes nothing", () => {
      const zone = zoneManager.create({ name: "Salon" });
      motionSensor(zone.id);
      events.length = 0;

      eventBus.emit({ type: "system.started" });
      expect(events.filter((e) => e.type === "zone.data.changed")).toHaveLength(0);

      eventBus.emit({ type: "zone.updated", zone: zoneManager.getById(zone.id)! } as EngineEvent);
      expect(events.filter((e) => e.type === "zone.data.changed")).toHaveLength(0);
    });
  });
});

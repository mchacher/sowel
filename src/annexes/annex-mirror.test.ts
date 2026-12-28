import { describe, it, expect, afterEach, beforeEach } from "vitest";
import Fastify, { type FastifyRequest } from "fastify";
import type Database from "better-sqlite3";
import { createLogger } from "../core/logger.js";
import { EventBus } from "../core/event-bus.js";
import { SettingsManager } from "../core/settings-manager.js";
import { ZoneManager, ZoneError } from "../zones/zone-manager.js";
import { ZoneAggregator } from "../zones/zone-aggregator.js";
import { DeviceManager, DeviceError } from "../devices/device-manager.js";
import {
  EquipmentManager,
  EquipmentError,
  type MirrorEquipmentInput,
} from "../equipments/equipment-manager.js";
import { ModeManager } from "../modes/mode-manager.js";
import type { RecipeManager } from "../recipes/engine/recipe-manager.js";
import { createMigratedTestDb } from "../test-helpers/migrations.js";
import { ROOT_ZONE_ID } from "../shared/constants.js";
import { isSubmeterEquipment } from "../equipments/metering.js";
import { SOLITE_INTEGRATION_ID } from "../shared/annex-ownership.js";
import type { EngineEvent } from "../shared/types.js";
import { installValidationErrorHandler, validationAjvOptions } from "../api/error-handler.js";
import { registerZoneRoutes } from "../api/routes/zones.js";
import { registerEquipmentRoutes } from "../api/routes/equipments.js";
import { registerDeviceRoutes } from "../api/routes/devices.js";
import { registerDashboardRoutes } from "../api/routes/dashboard.js";
import { registerAnnexRoutes } from "../api/routes/annexes.js";
import { registerIntegrationRoutes } from "../api/routes/integrations.js";
import { IntegrationRegistry } from "../integrations/integration-registry.js";
import { makeDeviceManagerProxy } from "../plugins/scoped-deps.js";
import { AnnexClient, type AnnexTimings } from "./annex-client.js";
import { AnnexManager, type AnnexClientFactory } from "./annex-manager.js";
import { AnnexMirror, type MirrorTimings } from "./annex-mirror.js";
import { FakeBox, RECORDED_IDS, recordedAnnex, type BoxSnapshot } from "./test/fake-box.js";
import { createSoliteIntegration, SOLITE_ORDER_REFUSED } from "./solite-integration.js";
import { HistoryWriter } from "../history/history-writer.js";
import type { InfluxClient } from "../core/influx-client.js";

// Spec 230, slice B — the annex mirrored (FR5 to FR10), against a fake box
// that answers JSON recorded from Solite's host program.

const silentLogger = createLogger("silent").logger;
const FAST: Partial<AnnexTimings> = {
  reconnectMs: 150,
  silenceMs: 3000,
  requestTimeoutMs: 400,
  busyRetryMs: 50,
};
const MIRROR_FAST: Partial<MirrorTimings> = { debounceMs: 120, retryMs: 250, offlineAfterMs: 500 };

const clients: AnnexClientFactory = (row, hooks) =>
  new AnnexClient({
    annexId: row.id,
    address: row.address,
    token: row.token,
    logger: silentLogger,
    topics: ["system", "devices", "zones", "equipments"],
    timings: FAST,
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
/** Set to a box equipment id to make the mirror's write of it throw (a failed transaction). */
let failOnEquipment: string | null;

beforeEach(async () => {
  db = createMigratedTestDb();
  bus = new EventBus(silentLogger);
  events = [];
  bus.on((e) => events.push(e));
  zones = new ZoneManager(db, bus, silentLogger);
  zones.ensureRootZone();
  devices = new DeviceManager(db, bus, silentLogger);
  const registry = { getById: () => undefined };
  equipments = new EquipmentManager(db, bus, registry as never, devices, silentLogger);
  aggregator = new ZoneAggregator(zones, equipments, bus, silentLogger);
  failOnEquipment = null;
  const equipmentWriter = equipments.takeMirrorWriter();
  mirror = new AnnexMirror({
    db,
    eventBus: bus,
    deviceManager: devices,
    deviceWriter: devices.takeMirrorWriter(),
    zoneWriter: zones.takeMirrorWriter(),
    equipmentWriter: {
      mirrorUpsert: (input: MirrorEquipmentInput) => {
        if (input.remoteId === failOnEquipment) throw new Error("disk full");
        return equipmentWriter.mirrorUpsert(input);
      },
      mirrorDelete: (id: string) => equipmentWriter.mirrorDelete(id),
    },
    logger: silentLogger,
    getClient: (id) => manager.getClient(id),
    getAnnex: (id) => manager.getById(id),
    timings: MIRROR_FAST,
  });
  manager = new AnnexManager(db, bus, new SettingsManager(db), zones, silentLogger, {
    makeClient: clients,
    mirror,
  });
  manager.start();
  box = new FakeBox();
  box.snapshot = recordedAnnex();
  await box.start();
});

afterEach(async () => {
  manager.stop();
  aggregator.destroy();
  equipments.destroy();
  await box.stop();
  db.close();
});

/** A Sowel zone to graft the annex under. */
function sowelZone(name = "Dehors"): string {
  return zones.create({ name, parentId: ROOT_ZONE_ID }).id;
}

/** Attaches the box and waits for its first reconcile. */
async function attach(parentZoneId = ROOT_ZONE_ID, name = "Garage") {
  const { annex } = await manager.attach({
    address: box.address,
    code: box.code,
    name,
    parentZoneId,
  });
  await waitFor(() => manager.getById(annex.id)?.zoneId != null);
  await waitFor(() => equipments.getAll().filter((e) => e.annexId).length > 0);
  await settle();
  return annex.id;
}

/** Waits until no reconcile has read the box for a while. */
async function settle(ms = 300): Promise<void> {
  let last = box.requests.length;
  for (;;) {
    await sleep(ms);
    if (box.requests.length === last) return;
    last = box.requests.length;
  }
}

const mirroredZones = () => zones.getAll().filter((z) => z.annexId);
const mirroredEquipments = () => equipments.getAll().filter((e) => e.annexId);
const mirroredDevices = () => devices.getAll().filter((d) => d.integrationId === "solite");
const byRemote = (table: "zones" | "equipments", remoteId: string) =>
  (
    db.prepare(`SELECT id FROM ${table} WHERE annex_remote_id = ?`).get(remoteId) as
      { id: string } | undefined
  )?.id;
const deviceOf = (annexId: string, boxId: string) =>
  devices.getAll().find((d) => d.sourceDeviceId === `${annexId}/${boxId}`);
const writes = () => (db.prepare("SELECT total_changes() AS n").get() as { n: number }).n;

function boxZone(snapshot: BoxSnapshot, id: string): Record<string, unknown> {
  const walk = (list: Record<string, unknown>[]): Record<string, unknown> | undefined => {
    for (const z of list) {
      if (z.id === id) return z;
      const found = walk((z.children as Record<string, unknown>[]) ?? []);
      if (found) return found;
    }
    return undefined;
  };
  return walk(snapshot.zones)!;
}

describe("the reconcile", () => {
  it("mirrors a box's rooms, equipments and devices under the chosen zone", async () => {
    const parent = sowelZone();
    const annexId = await attach(parent);

    const annex = manager.getById(annexId)!;
    const grafted = zones.getById(annex.zoneId!)!;
    expect(grafted).toMatchObject({ name: "Garage", parentId: parent, annexId });
    expect(mirroredZones()).toHaveLength(4);
    const atelier = zones.getById(byRemote("zones", RECORDED_IDS.atelier)!)!;
    expect(atelier).toMatchObject({
      name: "Atelier",
      parentId: grafted.id,
      icon: "wrench",
      description: "Le banc",
    });
    const garage = byRemote("zones", RECORDED_IDS.garage)!;
    expect(zones.getById(byRemote("zones", RECORDED_IDS.cave)!)!.parentId).toBe(garage);

    expect(mirroredEquipments()).toHaveLength(8);
    const lamp = equipments.getByIdWithDetails(byRemote("equipments", RECORDED_IDS.lamp)!)!;
    expect(lamp).toMatchObject({ name: "Lampe établi", type: "light_onoff", annexId });
    expect(lamp.zoneId).toBe(atelier.id);
    expect(lamp.dataBindings.map((b) => b.alias)).toEqual(["state"]);
    // Spec 264 — the box was recorded on a Sowel that had another name for it.
    expect(JSON.stringify(box.snapshot)).toContain('"light_state"');
    expect(lamp.dataBindings.map((b) => b.category)).toEqual(["on_off_state"]);
    expect(lamp.orderBindings.map((b) => b.alias)).toEqual(["state"]);
    expect(JSON.stringify(box.snapshot)).toContain('"light_toggle"');
    expect(lamp.orderBindings.map((b) => b.category)).toEqual(["toggle_power"]);
    expect(lamp.dataBindings[0].deviceId).toBe(deviceOf(annexId, RECORDED_IDS.lampDevice)!.id);

    expect(mirroredDevices()).toHaveLength(8);
    const plug = deviceOf(annexId, RECORDED_IDS.plugDevice)!;
    expect(plug).toMatchObject({ name: "PLG01 2054", model: "PLG01", annexId, source: "solite" });
    // The box's values come with the snapshot.
    const power = devices.getDeviceData(plug.id).find((d) => d.key === "power");
    expect(power?.value).toBe(1257);
    expect(plug.status).toBe("online");
    expect(events.some((e) => e.type === "annex.updated" && e.annex.zoneId === grafted.id)).toBe(
      true,
    );
  });

  it("writes nothing and emits nothing when the box did not change", async () => {
    const annexId = await attach();
    const before = writes();
    events.length = 0;
    await mirror.reconcileNow(annexId);
    expect(writes()).toBe(before);
    expect(events).toEqual([]);
  });

  it("takes an order's step from the box and does not rewrite it at the next reconcile (spec 236)", async () => {
    const lampDevice = box.snapshot.devices.find((d) => d.id === RECORDED_IDS.lampDevice)!;
    (lampDevice.orders as { step?: number }[])[0].step = 0.1;
    const annexId = await attach();
    expect(devices.getDeviceOrders(deviceOf(annexId, RECORDED_IDS.lampDevice)!.id)[0].step).toBe(
      0.1,
    );

    const before = writes();
    await mirror.reconcileNow(annexId);
    expect(writes()).toBe(before);
  });

  it("follows what the box's owner says a reading measures (spec 245)", async () => {
    // The contact's battery reading stands for a freezer probe.
    const contact = box.snapshot.equipments.find((e) => e.name === "Contact cave")!;
    const binding = (
      contact.dataBindings as { key: string; category: string; defaultCategory?: string }[]
    ).find((b) => b.key === "battery")!;
    const device = box.snapshot.devices.find(
      (d) => d.id === (binding as unknown as { deviceId: string }).deviceId,
    )!;
    const data = (device.data as { key: string; category: string }[]).find(
      (d) => d.key === "battery",
    )!;
    data.category = "temperature";
    binding.category = "temperature_other";
    binding.defaultCategory = "temperature";
    const annexId = await attach();
    const read = () =>
      equipments
        .getDataBindingsWithValues(mirroredEquipments().find((e) => e.name === "Contact cave")!.id)
        .find((b) => b.key === "battery")!;
    expect(read()).toMatchObject({
      category: "temperature_other",
      defaultCategory: "temperature",
    });

    const before = writes();
    await mirror.reconcileNow(annexId);
    expect(writes()).toBe(before);

    binding.category = "temperature";
    delete binding.defaultCategory;
    await mirror.reconcileNow(annexId);
    expect(read().category).toBe("temperature");
    expect(read().defaultCategory).toBeUndefined();
  });

  it("follows a room renamed, an equipment added and a device removed on the box", async () => {
    const annexId = await attach();
    boxZone(box.snapshot, RECORDED_IDS.atelier).name = "Atelier bois";
    const lamp = box.snapshot.equipments.find((e) => e.id === RECORDED_IDS.lamp)!;
    box.snapshot.equipments.push({ ...lamp, id: "new-equipment", name: "Lampe 2" });
    box.snapshot.devices = box.snapshot.devices.filter((d) => d.id !== RECORDED_IDS.motionDevice);
    events.length = 0;
    box.pushEvents([{ type: "zone.updated", zone: { id: RECORDED_IDS.atelier } }]);
    await waitFor(
      () => zones.getById(byRemote("zones", RECORDED_IDS.atelier)!)!.name !== "Atelier",
    );
    await settle();

    expect(zones.getById(byRemote("zones", RECORDED_IDS.atelier)!)!.name).toBe("Atelier bois");
    expect(equipments.getById(byRemote("equipments", "new-equipment")!)!.name).toBe("Lampe 2");
    expect(deviceOf(annexId, RECORDED_IDS.motionDevice)).toBeUndefined();
    const types = events.map((e) => e.type);
    expect(types).toContain("zone.updated");
    expect(types).toContain("equipment.created");
    expect(types).toContain("device.removed");
    // The equipment that bound the removed device keeps its other bindings.
    const presence = mirroredEquipments().find((e) => e.name === "Présence garage")!;
    expect(equipments.getDataBindingsWithValues(presence.id)).toEqual([]);
  });

  it("takes a device renamed on the box (no event) at the next connection", async () => {
    const annexId = await attach();
    box.snapshot.devices.find((d) => d.id === RECORDED_IDS.plugDevice)!.name = "Prise compteur";
    box.closeAll(1001);
    await waitFor(() => deviceOf(annexId, RECORDED_IDS.plugDevice)!.name === "Prise compteur");
  });

  it("follows a device renamed on the box within the debounce, on its `device.updated` event", async () => {
    // Review fix 11: the box now sends `device.updated` for a rename (with
    // the device, as its `device.discovered` does); Sowel reads it again.
    const annexId = await attach();
    const plug = box.snapshot.devices.find((d) => d.id === RECORDED_IDS.plugDevice)!;
    plug.name = "Prise compteur";
    const reads = box.count("GET /api/v1/devices");
    const started = Date.now();
    box.pushEvents([{ type: "device.updated", device: { id: plug.id, name: plug.name } }]);
    await waitFor(() => deviceOf(annexId, RECORDED_IDS.plugDevice)!.name === "Prise compteur");
    expect(Date.now() - started).toBeLessThan(MIRROR_FAST.debounceMs! + 1500);
    expect(box.count("GET /api/v1/devices")).toBe(reads + 1);
    expect(box.liveSockets).toBe(1); // no reconnection was needed
  });

  it("does not push a value again when the box words it otherwise than Sowel stores it", async () => {
    // Review fix 10: the box sends the plug's power as the string "1257";
    // Sowel stores the number 1257 (spec 150). Compared raw, every reconcile
    // re-pushed it (a spurious change, history point and recipe trigger).
    const annexId = await attach();
    const plug = box.snapshot.devices.find((d) => d.id === RECORDED_IDS.plugDevice)!;
    const power = (plug.data as { key: string; value: unknown }[]).find((d) => d.key === "power")!;
    power.value = "1257";
    const src = `${annexId}/${RECORDED_IDS.plugDevice}`;
    events.length = 0;
    await mirror.reconcileNow(annexId);
    await mirror.reconcileNow(annexId);
    expect(events.filter((e) => e.type === "device.data.updated")).toEqual([]);
    expect(devices.getDeviceDataValue(SOLITE_INTEGRATION_ID, src, "power")).toBe(1257);

    // A real change, still as a string: pushed once, stored as a number.
    power.value = "1300";
    await mirror.reconcileNow(annexId);
    await mirror.reconcileNow(annexId);
    expect(events.filter((e) => e.type === "device.data.updated")).toHaveLength(1);
    expect(devices.getDeviceDataValue(SOLITE_INTEGRATION_ID, src, "power")).toBe(1300);
  });

  it("changes nothing when a read fails, and reads again 30 s later", async () => {
    const annexId = await attach();
    boxZone(box.snapshot, RECORDED_IDS.atelier).name = "Atelier bois";
    box.failing.add("/api/v1/equipments");
    const before = writes();
    events.length = 0;
    const reads = box.count("GET /api/v1/devices");
    await mirror.reconcileNow(annexId);
    expect(writes()).toBe(before);
    expect(events.filter((e) => !e.type.startsWith("annex."))).toEqual([]);
    expect(zones.getById(byRemote("zones", RECORDED_IDS.atelier)!)!.name).toBe("Atelier");

    box.failing.clear();
    await waitFor(() => box.count("GET /api/v1/devices") > reads + 1);
    await waitFor(
      () => zones.getById(byRemote("zones", RECORDED_IDS.atelier)!)!.name !== "Atelier",
    );
  });

  it("changes nothing and emits nothing when the transaction fails on the last equipment", async () => {
    const annexId = await attach();
    boxZone(box.snapshot, RECORDED_IDS.atelier).name = "Atelier bois";
    box.snapshot.devices = box.snapshot.devices.filter((d) => d.id !== RECORDED_IDS.motionDevice);
    const last = box.snapshot.equipments[box.snapshot.equipments.length - 1];
    last.name = "Renamed";
    failOnEquipment = last.id as string;
    events.length = 0;
    await mirror.reconcileNow(annexId);
    expect(zones.getById(byRemote("zones", RECORDED_IDS.atelier)!)!.name).toBe("Atelier");
    expect(deviceOf(annexId, RECORDED_IDS.motionDevice)).toBeDefined();
    expect(events).toEqual([]);
  });

  it("skips a gate's derived binding; Sowel derives its own state", async () => {
    await attach();
    const gate = equipments.getByIdWithDetails(byRemote("equipments", RECORDED_IDS.gate)!)!;
    expect(gate.type).toBe("gate");
    const stored = db
      .prepare("SELECT alias FROM data_bindings WHERE equipment_id = ? ORDER BY alias")
      .all(gate.id) as { alias: string }[];
    expect(stored.map((r) => r.alias)).toEqual(["battery", "contact", "state", "voltage"]);
    const virtual = gate.dataBindings.find((b) => b.category === "opening_state");
    expect(virtual?.deviceId).toBe("");
    expect(gate.orderBindings.map((b) => b.alias)).toEqual(["command"]);
  });

  it("mirrors an equipment type Sowel does not know as a sensor", async () => {
    box.snapshot.equipments.find((e) => e.id === RECORDED_IDS.lamp)!.type = "hologram";
    await attach();
    const lamp = equipments.getById(byRemote("equipments", RECORDED_IDS.lamp)!)!;
    expect(lamp.type).toBe("sensor");
  });

  it("mirrors the box's home battery as a sensor, the house's slot stays free (spec 258)", async () => {
    const battery = box.snapshot.equipments.find((e) => e.id === RECORDED_IDS.lamp)!;
    const binding = (battery.dataBindings as Record<string, unknown>[])[0]!;
    battery.type = "home_battery";
    battery.invertDirection = true;
    battery.dataBindings = ["battery_power", "power", "energy"].map((key) => ({
      ...binding,
      key,
      alias: key,
    }));
    const device = box.snapshot.devices.find((d) => d.id === binding.deviceId)!;
    const reading = (device.data as Record<string, unknown>[])[0]!;
    device.data = ["battery_power", "power", "energy"].map((key) => ({
      ...reading,
      key,
      type: "number",
      category: key,
      value: 100,
    }));
    await attach();
    const mirrored = equipments.getById(byRemote("equipments", RECORDED_IDS.lamp)!)!;
    expect(mirrored.type).toBe("sensor");
    // Whatever else its device reports, it never joins the house's submeters.
    const bindings = equipments.getDataBindingsWithValues(mirrored.id);
    expect(bindings.map((b) => b.category)).toEqual(["battery_power"]);
    // The device's own figure: only a battery of this house has its sign turned.
    expect(bindings[0].value).toBe(100);
    expect(isSubmeterEquipment(mirrored.type, bindings)).toBe(false);
    expect(() =>
      equipments.create({ name: "Batterie", type: "home_battery", zoneId: ROOT_ZONE_ID }),
    ).not.toThrow();
  });

  it("mirrors the box's main energy meter as an energy meter, Sowel's or not", async () => {
    await attach();
    const meter = equipments.getById(byRemote("equipments", RECORDED_IDS.meter)!)!;
    expect(meter.type).toBe("energy_meter");
    // The house's slot stays free for Sowel's own meter.
    expect(() =>
      equipments.create({ name: "Linky", type: "main_energy_meter", zoneId: ROOT_ZONE_ID }),
    ).not.toThrow();
  });

  it("says on the annex which of the box's meters became energy meters, and follows a change", async () => {
    const annexId = await attach();
    expect(manager.getById(annexId)?.retypedMeters).toEqual(["Compteur annexe"]);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "annex.updated",
        annex: expect.objectContaining({ retypedMeters: ["Compteur annexe"] }),
      }),
    );

    box.snapshot.equipments = box.snapshot.equipments.filter((e) => e.id !== RECORDED_IDS.meter);
    box.pushEvents([{ type: "equipment.removed", equipmentId: RECORDED_IDS.meter }]);
    await waitFor(() => manager.getById(annexId)?.retypedMeters.length === 0);
  });

  it("mirrors a second main energy meter as an energy meter", async () => {
    equipments.create({ name: "Linky", type: "main_energy_meter", zoneId: ROOT_ZONE_ID });
    await attach();
    const meter = equipments.getById(byRemote("equipments", RECORDED_IDS.meter)!)!;
    expect(meter.type).toBe("energy_meter");
  });
});

describe("live data", () => {
  it("turns a data event of the box into Sowel's equipment and zone events", async () => {
    const parent = sowelZone();
    const annexId = await attach(parent);
    events.length = 0;
    box.pushEvents([
      {
        type: "device.data.updated",
        deviceId: RECORDED_IDS.lampDevice,
        deviceName: "ZBMINIR2 2050",
        dataId: "box-data-id",
        key: "state",
        value: true,
        previous: false,
        timestamp: "2026-12-03T00:05:58.598Z",
      },
    ]);
    const lamp = byRemote("equipments", RECORDED_IDS.lamp)!;
    await waitFor(() =>
      events.some(
        (e) => e.type === "equipment.data.changed" && e.equipmentId === lamp && e.value === true,
      ),
    );
    await waitFor(() => events.some((e) => e.type === "zone.data.changed" && e.zoneId === parent));
    expect(
      devices.getDeviceDataValue(
        SOLITE_INTEGRATION_ID,
        `${annexId}/${RECORDED_IDS.lampDevice}`,
        "state",
      ),
    ).toBe(true);
  });

  it("counts the annex's motion in the parent zone's aggregation", async () => {
    const parent = sowelZone();
    await attach(parent);
    expect(aggregator.getByZoneId(parent)?.motion).toBe(false);
    box.pushEvents([
      {
        type: "device.data.updated",
        deviceId: RECORDED_IDS.motionDevice,
        key: "occupancy",
        value: true,
        timestamp: new Date().toISOString(),
      },
    ]);
    await waitFor(() => aggregator.getByZoneId(parent)?.motion === true);
    expect(aggregator.getByZoneId(parent)?.motionSensors).toBeGreaterThan(0);
  });

  it("reads the box again for a key it does not know, then applies the value", async () => {
    const annexId = await attach();
    const plug = box.snapshot.devices.find((d) => d.id === RECORDED_IDS.plugDevice)!;
    (plug.data as Record<string, unknown>[]).push({
      deviceId: RECORDED_IDS.plugDevice,
      id: "new-data",
      key: "linkquality",
      type: "number",
      category: "generic",
      value: null,
      lastUpdated: null,
    });
    const reads = box.count("GET /api/v1/devices");
    box.pushEvents([
      {
        type: "device.data.updated",
        deviceId: RECORDED_IDS.plugDevice,
        key: "linkquality",
        value: 87,
        timestamp: new Date().toISOString(),
      },
    ]);
    const src = `${annexId}/${RECORDED_IDS.plugDevice}`;
    await waitFor(
      () => devices.getDeviceDataValue(SOLITE_INTEGRATION_ID, src, "linkquality") === 87,
    );
    expect(box.count("GET /api/v1/devices")).toBe(reads + 1);
  });

  it("reads the box once for ten structure events in one second", async () => {
    await attach();
    const reads = box.count("GET /api/v1/devices");
    for (let i = 0; i < 10; i++) {
      box.pushEvents([{ type: "equipment.updated", equipment: { id: RECORDED_IDS.lamp } }]);
      await sleep(30);
    }
    await sleep(MIRROR_FAST.debounceMs! + 300);
    expect(box.count("GET /api/v1/devices")).toBe(reads + 1);
  });

  it("applies the events that came during the reads after them, none lost", async () => {
    box.answerDelayMs = 150;
    const { annex } = await manager.attach({
      address: box.address,
      code: box.code,
      name: "Garage",
      parentZoneId: ROOT_ZONE_ID,
    });
    // The first reads are under way (slowed down): the box streams meanwhile.
    await waitFor(() => box.count("GET /api/v1/devices") === 1);
    for (const value of [10, 20, 30]) {
      box.pushEvents([
        {
          type: "device.data.updated",
          deviceId: RECORDED_IDS.plugDevice,
          key: "power",
          value,
          timestamp: new Date().toISOString(),
        },
      ]);
    }
    const src = `${annex.id}/${RECORDED_IDS.plugDevice}`;
    await waitFor(() => devices.getDeviceDataValue(SOLITE_INTEGRATION_ID, src, "power") === 30);
    const powers = events
      .filter((e) => e.type === "device.data.updated" && e.key === "power")
      .map((e) => (e as { value: unknown }).value);
    // The snapshot's value first, then the three held ones in order.
    expect(powers).toEqual([1257, 10, 20, 30]);
  });
});

describe("link loss", () => {
  it("keeps the devices for a short loss, marks them offline after a minute, brings values back", async () => {
    const annexId = await attach();
    const plug = () => deviceOf(annexId, RECORDED_IDS.plugDevice)!;
    expect(plug().status).toBe("online");
    await box.stop();
    await waitFor(() => manager.getById(annexId)?.status === "unreachable");
    await sleep(200);
    expect(plug().status).toBe("online");
    await waitFor(() => plug().status === "offline", 2000);
    const lamp = equipments.getByIdWithDetails(byRemote("equipments", RECORDED_IDS.lamp)!)!;
    expect(lamp.status).toBe("offline");
    expect(mirroredEquipments()).toHaveLength(8);

    const p = box.snapshot.devices.find((d) => d.id === RECORDED_IDS.plugDevice)!;
    (p.data as Record<string, unknown>[]).find((d) => d.key === "power")!.value = 42;
    // A box just restarted knows nothing yet of a quiet sensor: `unknown`.
    box.snapshot.devices.find((d) => d.id === RECORDED_IDS.climateDevice)!.status = "unknown";
    await box.start();
    await waitFor(() => plug().status === "online", 3000);
    await waitFor(() => deviceOf(annexId, RECORDED_IDS.climateDevice)!.status === "online");
    await waitFor(
      () =>
        devices.getDeviceDataValue(
          SOLITE_INTEGRATION_ID,
          `${annexId}/${RECORDED_IDS.plugDevice}`,
          "power",
        ) === 42,
    );
  });

  it("a value the box lost in a restart (null) reads unknown, once and with no history point; it comes back", async () => {
    const annexId = await attach();
    const src = `${annexId}/${RECORDED_IDS.lampDevice}`;
    const lampId = byRemote("equipments", RECORDED_IDS.lamp)!;
    const lampState = () =>
      equipments.getByIdWithDetails(lampId)!.dataBindings.find((b) => b.alias === "state")?.value;
    const points: unknown[] = [];
    const influx = { isConnected: () => true, writePoint: (p: unknown) => points.push(p) };
    const history = new HistoryWriter(
      bus,
      new SettingsManager(db),
      equipments,
      influx as unknown as InfluxClient,
      silentLogger,
    );
    history.init();
    try {
      const dataEvent = (deviceId: string, key: string, value: unknown) => ({
        type: "device.data.updated",
        deviceId,
        key,
        value,
      });
      const lampEvent = (value: unknown) => dataEvent(RECORDED_IDS.lampDevice, "state", value);
      const temperature = (value: unknown) =>
        dataEvent(RECORDED_IDS.climateDevice, "temperature", value);
      box.pushEvents([lampEvent(true), temperature(14)]);
      await waitFor(() => lampState() === true);
      await waitFor(() => points.length > 0); // the temperature is historized
      const historized = points.length;

      // The box restarts and has lost the relay's state and the temperature:
      // `null` in `/devices`.
      await box.stop();
      await waitFor(() => manager.getById(annexId)?.status === "unreachable");
      const boxData = (id: string, key: string) =>
        (box.snapshot.devices.find((d) => d.id === id)!.data as Record<string, unknown>[]).find(
          (d) => d.key === key,
        )!;
      boxData(RECORDED_IDS.lampDevice, "state").value = null;
      boxData(RECORDED_IDS.climateDevice, "temperature").value = null;
      events.length = 0;
      await box.start();
      await waitFor(() => manager.getById(annexId)?.status === "connected");
      await waitFor(() => lampState() === null);
      await settle();
      await mirror.reconcileNow(annexId);
      expect(devices.getDeviceDataValue(SOLITE_INTEGRATION_ID, src, "state")).toBeNull();
      const cleared = events.filter(
        (e) => e.type === "device.data.updated" && e.key === "state" && e.value === null,
      );
      expect(cleared).toHaveLength(1);
      expect(
        devices.getDeviceDataValue(
          SOLITE_INTEGRATION_ID,
          `${annexId}/${RECORDED_IDS.climateDevice}`,
          "temperature",
        ),
      ).toBeNull();
      expect(points).toHaveLength(historized);

      // The relay and the sensor report again: back to normal.
      box.pushEvents([lampEvent(false), temperature(15)]);
      await waitFor(() => lampState() === false);
      await waitFor(
        () =>
          devices.getDeviceDataValue(
            SOLITE_INTEGRATION_ID,
            `${annexId}/${RECORDED_IDS.climateDevice}`,
            "temperature",
          ) === 15,
      );

      // The live path: a `null` event clears it the same way.
      box.pushEvents([lampEvent(null)]);
      await waitFor(() => lampState() === null);
      expect(devices.getDeviceDataValue(SOLITE_INTEGRATION_ID, src, "state")).toBeNull();

      // A data event with no `value` at all is dropped, not taken as a value.
      box.pushEvents([lampEvent(true)]);
      await waitFor(() => lampState() === true);
      const mark = events.length;
      box.pushEvents([
        { type: "device.data.updated", deviceId: RECORDED_IDS.lampDevice, key: "state" },
      ]);
      await sleep(200);
      expect(lampState()).toBe(true);
      expect(events.slice(mark).filter((e) => e.type === "device.data.updated")).toHaveLength(0);
    } finally {
      history.destroy();
    }
  });

  it("marks the devices offline at once when the box detaches, and keeps the mirror", async () => {
    const annexId = await attach();
    box.detachFromBox();
    await waitFor(() => manager.getById(annexId)?.status === "detached");
    await waitFor(() => mirroredDevices().every((d) => d.status === "offline"), 300);
    expect(mirroredEquipments()).toHaveLength(8);
    expect(mirroredZones()).toHaveLength(4);
  });
});

describe("the owners' guard (FR9)", () => {
  const TEXT = 'Managed by the annex "Garage": change it on the box';

  it("refuses every change of a mirrored row by the managers, and the row stays", async () => {
    const annexId = await attach();
    const graftedId = manager.getById(annexId)!.zoneId!;
    const room = byRemote("zones", RECORDED_IDS.atelier)!;
    const lamp = byRemote("equipments", RECORDED_IDS.lamp)!;
    const plug = deviceOf(annexId, RECORDED_IDS.plugDevice)!;
    const local = equipments.create({ name: "Local", type: "sensor", zoneId: ROOT_ZONE_ID });
    const lampData = devices.getDeviceData(deviceOf(annexId, RECORDED_IDS.lampDevice)!.id)[0];
    const lampOrder = devices.getDeviceOrders(deviceOf(annexId, RECORDED_IDS.lampDevice)!.id)[0];
    const binding = equipments.getDataBindingsWithValues(lamp)[0];
    const orderBinding = equipments.getOrderBindingsWithDetails(lamp)[0];
    const localZone = sowelZone("Salon");

    const refused: [string, () => unknown, new (...a: never[]) => Error][] = [
      ["rename a room", () => zones.update(room, { name: "X" }), ZoneError],
      ["rename the grafted zone", () => zones.update(graftedId, { name: "X" }), ZoneError],
      ["move a room", () => zones.update(room, { parentId: ROOT_ZONE_ID }), ZoneError],
      ["delete a room", () => zones.delete(room), ZoneError],
      ["create a zone in a room", () => zones.create({ name: "X", parentId: room }), ZoneError],
      ["move a zone into a room", () => zones.update(localZone, { parentId: room }), ZoneError],
      ["reorder the rooms", () => zones.reorderSiblings(graftedId, [room]), ZoneError],
      ["rename an equipment", () => equipments.update(lamp, { name: "X" }), EquipmentError],
      ["delete an equipment", () => equipments.delete(lamp), EquipmentError],
      [
        "create an equipment in a room",
        () => equipments.create({ name: "X", type: "sensor", zoneId: room }),
        EquipmentError,
      ],
      [
        "move an equipment into a room",
        () => equipments.update(local.id, { zoneId: room }),
        EquipmentError,
      ],
      [
        "add a binding",
        () => equipments.addDataBinding(lamp, lampData.id, "other"),
        EquipmentError,
      ],
      ["remove a binding", () => equipments.removeDataBinding(lamp, binding.id), EquipmentError],
      [
        "remove an order binding",
        () => equipments.removeOrderBinding(lamp, orderBinding.id),
        EquipmentError,
      ],
      [
        "bind a mirrored device elsewhere",
        () => equipments.addDataBinding(local.id, lampData.id, "state"),
        EquipmentError,
      ],
      [
        "bind a mirrored order elsewhere",
        () => equipments.addOrderBinding(local.id, lampOrder.id, "state"),
        EquipmentError,
      ],
      [
        "make an equipment of a mirrored device",
        () =>
          equipments.createWithAutoBindings({
            name: "X",
            type: "switch",
            zoneId: ROOT_ZONE_ID,
            deviceIds: [plug.id],
          }),
        EquipmentError,
      ],
      [
        "set the history of a binding",
        () => equipments.setHistorize(binding.id, 1),
        EquipmentError,
      ],
      ["rename a device", () => devices.update(plug.id, { name: "X" }), DeviceError],
      ["delete a device", () => devices.delete(plug.id), DeviceError],
      [
        "move the annex's devices to another integration",
        () => devices.migrateIntegrationId(SOLITE_INTEGRATION_ID, "zigbee2mqtt"),
        DeviceError,
      ],
    ];
    const before = writes();
    for (const [what, act, type] of refused) {
      let caught: unknown;
      try {
        act();
      } catch (err) {
        caught = err;
      }
      expect(caught, what).toBeInstanceOf(type);
      if (what !== "move the annex's devices to another integration") {
        expect((caught as Error).message, what).toBe(TEXT);
      }
      expect((caught as { status: number }).status, what).toBe(409);
    }
    expect(writes()).toBe(before);
    expect(equipments.getAll().filter((e) => e.name === "X")).toEqual([]);
    expect(zones.getById(room)!.name).toBe("Atelier");
    // The grafted zone keeps its place among Sowel's zones: reordering it there is Sowel's.
    expect(() => zones.reorderSiblings(ROOT_ZONE_ID, [localZone, graftedId])).not.toThrow();
  });

  it("refuses the same by the API with 409 and the text", async () => {
    const annexId = await attach();
    const app = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(app);
    app.addHook("onRequest", async (request: FastifyRequest) => {
      (request as unknown as { auth: unknown }).auth = { userId: "u", role: "admin" };
    });
    registerZoneRoutes(app, {
      zoneManager: zones,
      zoneAggregator: aggregator,
      equipmentManager: equipments,
      logger: silentLogger,
    });
    registerEquipmentRoutes(app, { equipmentManager: equipments, logger: silentLogger });
    registerDeviceRoutes(app, {
      deviceManager: devices,
      equipmentManager: equipments,
      logger: silentLogger,
    });
    registerDashboardRoutes(app, {
      db,
      recipeManager: { getRecipeById: () => undefined } as never,
    });
    await app.ready();
    try {
      const room = byRemote("zones", RECORDED_IDS.atelier)!;
      const lamp = byRemote("equipments", RECORDED_IDS.lamp)!;
      const plug = deviceOf(annexId, RECORDED_IDS.plugDevice)!.id;
      const binding = equipments.getDataBindingsWithValues(lamp)[0].id;
      const lampData = devices.getDeviceData(deviceOf(annexId, RECORDED_IDS.lampDevice)!.id)[0].id;
      const calls: [string, string, unknown?][] = [
        ["PUT", `/api/v1/zones/${room}`, { name: "X" }],
        ["DELETE", `/api/v1/zones/${room}`],
        ["POST", "/api/v1/zones", { name: "X", parentId: room }],
        ["PUT", `/api/v1/equipments/${lamp}`, { name: "X" }],
        ["PUT", `/api/v1/equipments/${lamp}`, { meteringParentId: "nope" }],
        ["DELETE", `/api/v1/equipments/${lamp}`],
        ["POST", "/api/v1/equipments", { name: "X", type: "sensor", zoneId: room }],
        [
          "POST",
          `/api/v1/equipments/${lamp}/data-bindings`,
          { deviceDataId: lampData, alias: "y" },
        ],
        ["DELETE", `/api/v1/equipments/${lamp}/data-bindings/${binding}`],
        ["PUT", `/api/v1/devices/${plug}`, { name: "X" }],
        ["PUT", `/api/v1/devices/${plug}`, { measuresOnly: true }],
        ["DELETE", `/api/v1/devices/${plug}`],
      ];
      for (const [method, url, payload] of calls) {
        const res = await app.inject({
          method: method as "PUT",
          url,
          ...(payload ? { payload: payload as object } : {}),
        });
        expect(res.statusCode, `${method} ${url}`).toBe(409);
        expect(res.json().error, `${method} ${url}`).toBe(TEXT);
      }

      // Allowed: a dashboard tile on a mirrored equipment and on a mirrored zone.
      const tile = await app.inject({
        method: "POST",
        url: "/api/v1/dashboard/widgets",
        payload: { type: "equipment", equipmentId: lamp },
      });
      expect(tile.statusCode).toBe(201);
      const zoneTile = await app.inject({
        method: "POST",
        url: "/api/v1/dashboard/widgets",
        payload: { type: "zone", zoneId: room, family: "lights" },
      });
      expect(zoneTile.statusCode).toBe(201);
    } finally {
      await app.close();
    }
  });

  it("accepts a mode's impact on a mirrored zone and equipment", async () => {
    await attach();
    const modes = new ModeManager(db, bus, equipments, {} as RecipeManager, silentLogger);
    const mode = modes.createMode("Nuit");
    const room = byRemote("zones", RECORDED_IDS.atelier)!;
    const lamp = byRemote("equipments", RECORDED_IDS.lamp)!;
    const impact = modes.setZoneImpact(mode.id, room, [
      { type: "order", equipmentId: lamp, orderAlias: "state", value: false } as never,
    ]);
    expect(impact.zoneId).toBe(room);
  });
});

describe("the annex itself", () => {
  it("renames and moves its grafted zone (PUT /annexes/:id)", async () => {
    const annexId = await attach();
    const app = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(app);
    app.addHook("onRequest", async (request: FastifyRequest) => {
      (request as unknown as { auth: unknown }).auth = { userId: "u", role: "admin" };
    });
    registerAnnexRoutes(app, { annexManager: manager });
    await app.ready();
    try {
      const grafted = manager.getById(annexId)!.zoneId!;
      const res = await app.inject({
        method: "PUT",
        url: `/api/v1/annexes/${annexId}`,
        payload: { name: "Atelier du fond" },
      });
      expect(res.statusCode).toBe(200);
      expect(zones.getById(grafted)!.name).toBe("Atelier du fond");
      expect(events.some((e) => e.type === "zone.updated" && e.zone.id === grafted)).toBe(true);

      const parent = sowelZone("Jardin");
      const moved = await app.inject({
        method: "PUT",
        url: `/api/v1/annexes/${annexId}`,
        payload: { parentZoneId: parent },
      });
      expect(moved.statusCode).toBe(200);
      expect(zones.getById(grafted)!.parentId).toBe(parent);

      // Not under one of its own rooms.
      const room = byRemote("zones", RECORDED_IDS.atelier)!;
      const refused = await app.inject({
        method: "PUT",
        url: `/api/v1/annexes/${annexId}`,
        payload: { parentZoneId: room },
      });
      expect(refused.statusCode).toBe(400);

      // The next reconcile keeps Sowel's name, not the box's root name.
      await mirror.reconcileNow(annexId);
      expect(zones.getById(grafted)!.name).toBe("Atelier du fond");
    } finally {
      await app.close();
    }
  });

  it("removes its equipments, zones and devices with it, and nothing else", async () => {
    const local = equipments.create({ name: "Local", type: "sensor", zoneId: ROOT_ZONE_ID });
    const localZone = sowelZone("Salon");
    devices.upsertFromDiscovery("zigbee2mqtt", "zigbee2mqtt", {
      friendlyName: "local-plug",
      data: [{ key: "state", type: "boolean", category: "on_off_state" }],
      orders: [],
    });
    const annexId = await attach();
    events.length = 0;
    await manager.remove(annexId);
    expect(mirroredZones()).toEqual([]);
    expect(mirroredEquipments()).toEqual([]);
    expect(mirroredDevices()).toEqual([]);
    expect(equipments.getById(local.id)).not.toBeNull();
    expect(zones.getById(localZone)).not.toBeNull();
    expect(devices.getAll().map((d) => d.name)).toEqual(["local-plug"]);
    const types = new Set(events.map((e) => e.type));
    expect(types).toEqual(
      new Set([
        "equipment.removed",
        "zone.removed",
        "device.removed",
        "annex.removed",
        // The parent zones' aggregates lose what the annex counted for.
        "zone.data.changed",
      ]),
    );
  });
});

describe("the core integration solite", () => {
  it("is connected when an annex is, and refuses orders to devices", async () => {
    const integration = createSoliteIntegration(manager);
    // No annex: not configured, so the recipes' start does not wait for it.
    expect(integration.getStatus()).toBe("not_configured");
    expect(integration.isConfigured()).toBe(false);
    const annexId = await attach();
    await waitFor(() => manager.getById(annexId)?.status === "connected");
    expect(integration.getStatus()).toBe("connected");
    await expect(
      integration.executeOrder(deviceOf(annexId, RECORDED_IDS.lampDevice)!, "state", true),
    ).rejects.toThrow(SOLITE_ORDER_REFUSED);
  });

  it("has a line in the Integrations list while an annex is attached", async () => {
    const registry = new IntegrationRegistry(silentLogger);
    registry.register(createSoliteIntegration(manager));
    const app = Fastify({ logger: false });
    app.addHook("onRequest", async (request: FastifyRequest) => {
      (request as unknown as { auth: unknown }).auth = { userId: "u", role: "admin" };
    });
    registerIntegrationRoutes(app, {
      integrationRegistry: registry,
      settingsManager: new SettingsManager(db),
      deviceManager: devices,
      annexCount: () => manager.getAll().length,
      logger: silentLogger,
    });
    await app.ready();
    try {
      const none = await app.inject({ method: "GET", url: "/api/v1/integrations" });
      expect(none.json()).toEqual([]);
      await attach();
      const res = await app.inject({ method: "GET", url: "/api/v1/integrations" });
      expect(res.json()).toEqual([
        expect.objectContaining({ id: "solite", name: "Solite", core: true, deviceCount: 8 }),
      ]);
    } finally {
      await app.close();
    }
  });

  it("hands its writers out once, and never to a plugin", () => {
    const db2 = createMigratedTestDb();
    const z = new ZoneManager(db2, bus, silentLogger);
    z.takeMirrorWriter();
    expect(() => z.takeMirrorWriter()).toThrow();
    expect((z as unknown as Record<string, unknown>).mirrorUpsert).toBeUndefined();
    const scoped = makeDeviceManagerProxy("zigbee2mqtt", devices, silentLogger);
    expect(() => scoped.takeMirrorWriter()).toThrow();
    expect(() =>
      scoped.upsertFromDiscovery("solite", "solite", { friendlyName: "x", data: [], orders: [] }),
    ).toThrow();
    db2.close();
  });
});

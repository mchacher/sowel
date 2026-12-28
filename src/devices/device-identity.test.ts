import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import { EquipmentManager } from "../equipments/equipment-manager.js";
import type { DataCategory, EngineEvent, EquipmentType } from "../shared/types.js";
import { applyMigrations } from "../test-helpers/migrations.js";
import { ZoneAggregator } from "../zones/zone-aggregator.js";
import { ZoneManager } from "../zones/zone-manager.js";
import { BatteryMonitor } from "./battery-monitor.js";
import { DeviceManager, type DiscoveredDevice } from "./device-manager.js";

// Spec 265 — a device keeps its identity. Real managers, a real database, and the
// calls the Zigbee2MQTT plugin (2.13.1) makes, in the order it makes them.

const logger = createLogger("silent").logger;
const Z2M = "zigbee2mqtt";
const A = "0x00158d0001a2b3c4";
const B = "0x00158d0001a2b3c5";
const C = "0x00158d0001a2b3c6";

type Point = [key: string, category: string, type: string];
interface Model {
  model: string;
  data: Point[];
  orders: Point[];
}
const PLUG: Model = {
  model: "TS011F",
  data: [
    ["state", "on_off_state", "boolean"],
    ["power", "power", "number"],
    ["energy_total", "generic", "number"],
  ],
  orders: [["state", "toggle_power", "boolean"]],
};
const PIR: Model = {
  model: "SNZB-03P",
  data: [
    ["occupancy", "motion", "boolean"],
    ["illumination", "generic", "enum"],
  ],
  orders: [],
};
const REMOTE: Model = { model: "TS0044", data: [["action", "action", "enum"]], orders: [] };

let db: Database.Database;
let bus: EventBus;
let devices: DeviceManager;
let equipments: EquipmentManager;
let aggregator: ZoneAggregator;
let zone: string;
/** What reached the integration: `source id.key=value`. */
let sent: string[];
let events: EngineEvent[];

/** Sowel starts on the database it left: nothing in memory survives. */
function startSowel(): void {
  bus = new EventBus(logger);
  bus.on((e) => events.push(e));
  devices = new DeviceManager(db, bus, logger);
  const zones = new ZoneManager(db, bus, logger);
  zone ??= zones.create({ name: "Kitchen" }).id;
  equipments = new EquipmentManager(
    db,
    bus,
    {
      getById: () => ({ getStatus: () => "connected" }),
      dispatchOrder: async (_: string, d: { sourceDeviceId: string }, key: string, v: unknown) => {
        sent.push(`${d.sourceDeviceId}.${key}=${v}`);
      },
    } as never,
    devices,
    logger,
  );
  aggregator = new ZoneAggregator(zones, equipments, bus, logger);
}

beforeEach(() => {
  sent = [];
  events = [];
  zone = undefined as never;
  db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  applyMigrations(db);
  startSowel();
});
afterEach(() => db.close());

interface ZigbeeDevice {
  address: string;
  name: string;
  model: Model;
}

/**
 * A Zigbee2MQTT network and the plugin that reads it: every known device is
 * announced one by one, then the names of all the networks together say which
 * devices are gone, once each network has answered.
 */
class Networks {
  private readonly reported = new Map<string, Set<string>>();
  constructor(private readonly prefixes: string[] = [""]) {}

  list(list: ZigbeeDevice[], prefix = ""): void {
    const names = new Set<string>();
    for (const { address, name, model } of list) {
      names.add(prefix + name);
      devices.upsertFromDiscovery(Z2M, Z2M, discovered(address, prefix + name, model));
    }
    this.reported.set(prefix, names);
    if (this.reported.size < this.prefixes.length) return;
    const union = new Set([...this.reported.values()].flatMap((s) => [...s]));
    devices.removeStaleDevices(Z2M, union);
  }
}

function discovered(address: string, friendlyName: string, model: Model): DiscoveredDevice {
  const points = (list: Point[]) => list.map(([key, category, type]) => ({ key, category, type }));
  return {
    ieeeAddress: address,
    friendlyName,
    model: model.model,
    manufacturer: "Maker",
    data: points(model.data),
    orders: points(model.orders),
  } as DiscoveredDevice;
}

const on = (address: string, name: string, model = PLUG): ZigbeeDevice => ({
  address,
  name,
  model,
});
const bySource = (source: string) =>
  devices.getAll().find((d) => d.sourceDeviceId === source) ?? null;
const state = (source: string, payload: Record<string, unknown>) =>
  devices.updateDeviceData(Z2M, source, payload);

function build(name: string, type: EquipmentType, ...sources: string[]): string {
  return equipments.createWithAutoBindings({
    name,
    type,
    zoneId: zone,
    deviceIds: sources.map((s) => bySource(s)!.id),
  } as never).id;
}
const details = (id: string) => equipments.getByIdWithDetails(id)!;
const valueOf = (id: string, key: string) =>
  details(id).dataBindings.find((b) => b.key === key)?.value;

/** Who an equipment commands, by what reaches the integration. */
async function commands(id: string): Promise<string> {
  sent.length = 0;
  const alias = details(id).orderBindings[0]!.alias;
  const result = await equipments.executeOrder(id, alias, true);
  return result.success ? sent.join() : `refused: ${result.error}`;
}

describe("a device renamed in Zigbee2MQTT", () => {
  it("keeps its id, bindings, values and orders through the whole rename sequence", async () => {
    const z2m = new Networks();
    z2m.list([on(A, "plug"), on(B, "other")]);
    const plug = build("Coffee", "switch", "plug");
    state("plug", { state: true, power: 40, energy_total: 12.5 });
    const before = { device: bySource("plug")!, bindings: details(plug).dataBindings };
    events.length = 0;

    // The new availability topic comes before the device list, the old one is cleared.
    devices.updateDeviceStatus(Z2M, "coffee_plug", "online");
    z2m.list([on(A, "coffee_plug"), on(B, "other")]);

    const after = bySource("coffee_plug")!;
    expect(after.id).toBe(before.device.id);
    expect(after.name).toBe("coffee_plug");
    expect(after.status).toBe("online");
    expect(bySource("plug")).toBeNull();
    expect(devices.getAll()).toHaveLength(2);
    expect(
      details(plug).dataBindings.map(({ id, deviceDataId, value }) => [id, deviceDataId, value]),
    ).toEqual(before.bindings.map(({ id, deviceDataId, value }) => [id, deviceDataId, value]));
    // The plugin reads its energy counter back under the new name.
    expect(devices.getDeviceDataValue(Z2M, "coffee_plug", "energy_total")).toBe(12.5);
    expect(await commands(plug)).toBe("coffee_plug.state=true");

    state("coffee_plug", { power: 55 });
    expect(valueOf(plug, "power")).toBe(55);
    // A retained message still arrives under the old name.
    state("plug", { power: 1 });
    expect(valueOf(plug, "power")).toBe(55);

    // A client that follows the events ends with the same list.
    const seen = new Map([[before.device.id, "plug"]]);
    for (const e of events) {
      if (e.type === "device.discovered") seen.set(e.device.id, e.device.sourceDeviceId);
      if (e.type === "device.removed") seen.delete(e.deviceId);
    }
    expect([...seen]).toEqual([[before.device.id, "coffee_plug"]]);
  });

  it("keeps a name chosen in Sowel, for a device no equipment uses too", () => {
    const z2m = new Networks();
    z2m.list([on(A, "plug")]);
    const { id } = bySource("plug")!;
    devices.update(id, { name: "Coffee machine" });
    z2m.list([on(A, "coffee_plug")]);
    expect(bySource("coffee_plug")).toMatchObject({ id, name: "Coffee machine" });
  });

  it("is recognised when the rename happened while Sowel was stopped", async () => {
    new Networks().list([on(A, "plug"), on(B, "other")]);
    const plug = build("Coffee", "switch", "plug");
    startSowel();
    new Networks().list([on(B, "other"), on(A, "coffee_plug")]);
    expect(await commands(plug)).toBe("coffee_plug.state=true");
  });

  it("is recognised when paired again under its address, then named again", async () => {
    const z2m = new Networks();
    z2m.list([on(A, "plug"), on(B, "other")]);
    const plug = build("Coffee", "switch", "plug");
    z2m.list([on(B, "other")]);
    expect(details(plug).status).toBe("offline");
    z2m.list([on(B, "other"), on(A, A)]);
    expect(await commands(plug)).toBe(`${A}.state=true`);
    expect(details(plug).status).toBe("online");
    z2m.list([on(B, "other"), on(A, "plug")]);
    expect(await commands(plug)).toBe("plug.state=true");
    expect(devices.getAll()).toHaveLength(2);
  });

  it("two devices that swap their names keep their equipments, Sowel running or not", async () => {
    for (const steps of [
      [
        [on(A, "tmp"), on(B, "two")],
        [on(A, "tmp"), on(B, "one")],
        [on(A, "two"), on(B, "one")],
      ],
      [[on(A, "one"), on(B, "two")]], // back at once, Sowel stopped
    ]) {
      if (steps.length > 1) {
        new Networks().list([on(A, "one"), on(B, "two")]);
        build("First", "switch", "one");
        build("Second", "switch", "two");
      }
      startSowel();
      const z2m = new Networks();
      for (const list of steps) z2m.list(list);
      const [first, second] = ["First", "Second"].map(
        (n) => equipments.getAll().find((e) => e.name === n)!.id,
      );
      const last = steps.at(-1)!;
      expect(await commands(first!)).toBe(`${last[0]!.name}.state=true`);
      expect(await commands(second!)).toBe(`${last[1]!.name}.state=true`);
      expect(bySource("one")!.name).toBe("one");
      expect(bySource("two")!.name).toBe("two");
      expect(devices.getAll()).toHaveLength(2);
    }
  });
});

describe("two devices that are both present are never merged", () => {
  it("keeps the two channels of one meter apart, through a rename", () => {
    const channel = (letter: string): Model => ({ ...PLUG, model: `PJ-1203A channel ${letter}` });
    const meter = (name: string) => [
      on(A, `${name}:a`, channel("A")),
      on(A, `${name}:b`, channel("B")),
    ];
    const z2m = new Networks();
    z2m.list(meter("meter"));
    expect(devices.getAll()).toHaveLength(2);
    const [a, b] = [bySource("meter:a")!.id, bySource("meter:b")!.id];
    const solar = build("Solar", "switch", "meter:b");
    z2m.list(meter("clamp"));
    expect(bySource("clamp:a")!.id).toBe(a);
    expect(bySource("clamp:b")!.id).toBe(b);
    expect(details(solar).dataBindings[0]!.deviceId).toBe(b);
  });

  it("leaves alone two rows of one address that were announced together", () => {
    const z2m = new Networks();
    z2m.list([on(A, "left"), on(A, "right")]);
    const left = build("Left", "switch", "left");
    z2m.list([on(A, "right")]);
    expect(details(left).status).toBe("offline");
    expect(bySource("right")!.id).not.toBe(details(left).dataBindings[0]!.deviceId);
  });

  it.each(["", "0x0000000000000000", "0xffffffffffffffff", "undefined", "12", "AA:BB:CC:DD:EE:FF"])(
    "does not take %j for an identity",
    (address) => {
      const z2m = new Networks();
      z2m.list([on(address, "plug"), on(B, "other")]);
      const plug = build("Coffee", "switch", "plug");
      z2m.list([on(address, "coffee_plug"), on(B, "other")]);
      expect(details(plug).status).toBe("offline");
      expect(bySource("coffee_plug")!.id).not.toBe(bySource("plug")!.id);
    },
  );

  it("does not look in another integration", () => {
    new Networks().list([on(A, "plug"), on(B, "other")]);
    devices.upsertFromDiscovery("other", "other" as never, discovered(A, "plug2", PLUG));
    devices.removeStaleDevices("other", new Set(["plug2"]));
    expect(devices.getAll()).toHaveLength(3);
  });
});

describe("a device that takes the name of another one", () => {
  it("replaces it: the equipments of the name go on with the new device", async () => {
    const z2m = new Networks();
    z2m.list([on(A, "plug"), on(B, "other")]);
    const plug = build("Coffee", "switch", "plug");
    const { id } = bySource("plug")!;
    // The broken plug is removed, its replacement joins, then takes its name.
    z2m.list([on(B, "other")]);
    z2m.list([on(B, "other"), on(C, C)]);
    z2m.list([on(B, "other"), on(C, "plug")]);
    expect(bySource("plug")).toMatchObject({ id, ieeeAddress: C });
    expect(devices.getAll()).toHaveLength(2);
    expect(await commands(plug)).toBe("plug.state=true");
  });

  it("replaces it when all of it happened while Sowel was stopped", async () => {
    new Networks().list([on(A, "plug"), on(B, "other")]);
    const plug = build("Coffee", "switch", "plug");
    startSowel();
    new Networks().list([on(A, "plug_old"), on(C, "plug"), on(B, "other")]);
    expect(await commands(plug)).toBe("plug.state=true");
    expect(bySource("plug")!.ieeeAddress).toBe(C);
  });

  it("keeps its own equipments when it has some, and the others are shown offline", async () => {
    const z2m = new Networks();
    z2m.list([on(A, "plug"), on(C, C)]);
    const [old, mine] = [build("Coffee", "switch", "plug"), build("Lamp", "switch", C)];
    z2m.list([on(C, C)]);
    z2m.list([on(C, "plug")]);
    expect(await commands(mine)).toBe("plug.state=true");
    expect(details(old).status).toBe("offline");
    expect(await commands(old)).toContain("refused");
    // The first device comes back: it is recognised, under any name.
    z2m.list([on(C, "plug"), on(A, "spare")]);
    expect(await commands(old)).toBe("spare.state=true");
    expect(bySource("spare")!.name).toBe("spare");
  });
});

describe("a device that is gone from its integration", () => {
  it("is kept offline while an equipment uses it, then back as it was", async () => {
    const z2m = new Networks();
    z2m.list([on(A, "plug"), on(B, "other")]);
    const plug = build("Coffee", "switch", "plug");
    state("plug", { state: true, power: 40 });
    const ids = details(plug).dataBindings.map((b) => b.id);
    events.length = 0;

    z2m.list([on(B, "other")]); // disabled in Zigbee2MQTT
    expect(bySource("plug")).toMatchObject({ status: "offline" });
    expect(bySource("plug")!.missingSince).toBeTruthy();
    expect(details(plug).status).toBe("offline");
    expect(details(plug).dataBindings.map((b) => b.missing)).toEqual(ids.map(() => "device"));
    expect(details(plug).orderBindings[0]!.missing).toBe("device");
    expect(await commands(plug)).toContain("no longer announced");
    expect(sent).toEqual([]);

    // Retained topics, on a restart: nothing is alive behind them.
    startSowel();
    new Networks().list([on(B, "other")]);
    state("plug", { power: 41 });
    devices.updateDeviceStatus(Z2M, "plug", "online");
    expect(bySource("plug")!.status).toBe("offline");
    expect(valueOf(plug, "power")).toBe(40);
    const count = (type: string) => events.filter((e) => e.type === type).length;
    expect(count("device.status_changed")).toBe(1);
    expect(count("device.removed")).toBe(0);

    new Networks().list([on(A, "plug"), on(B, "other")]);
    expect(bySource("plug")).toMatchObject({ status: "unknown" });
    expect(bySource("plug")!.missingSince).toBeUndefined();
    expect(details(plug).status).toBe("online");
    expect(details(plug).dataBindings.map((b) => [b.id, b.missing])).toEqual(
      ids.map((id) => [id, undefined]),
    );
    expect(await commands(plug)).toBe("plug.state=true");
  });

  it("is deleted when no equipment uses it, at once or later, or by hand", () => {
    const z2m = new Networks();
    z2m.list([on(A, "plug"), on(B, "other"), on(C, "third")]);
    const [plug, third] = [build("Coffee", "switch", "plug"), build("Lamp", "switch", "third")];
    z2m.list([on(B, "other")]);
    expect(devices.getAll()).toHaveLength(3);
    equipments.delete(plug);
    z2m.list([on(B, "other")]);
    expect(bySource("plug")).toBeNull();
    expect(devices.delete(bySource("third")!.id)).toBe(true);
    expect(details(third).dataBindings).toEqual([]);
  });

  it("is kept when only an order uses it, and when the integration names it", () => {
    new Networks().list([on(A, "plug"), on(B, "other")]);
    const id = equipments.create({ name: "Bell", type: "switch", zoneId: zone } as never).id;
    const order = devices.getDeviceOrders(bySource("plug")!.id)[0]!;
    equipments.addOrderBinding(id, order.id, "state");
    devices.markRemoved(Z2M, "plug");
    devices.markRemoved(Z2M, "other");
    expect(bySource("plug")!.missingSince).toBeTruthy();
    expect(bySource("other")).toBeNull();
  });

  it("no longer counts in its zone, nor for the batteries, nor as a silent remote", async () => {
    const z2m = new Networks();
    const pir = { ...PIR, data: [...PIR.data, ["battery", "battery", "number"] as Point] };
    z2m.list([on(A, "pir1", pir), on(B, "pir2", pir), on(C, "remote", REMOTE)]);
    const presence = build("Presence", "sensor", "pir1");
    const second = devices.getDeviceData(bySource("pir2")!.id).find((d) => d.key === "occupancy")!;
    equipments.addDataBinding(presence, second.id, "motion_2");
    const remote = build("Remote", "button", "remote");
    state("pir1", { occupancy: true, battery: 3 });
    state("pir2", { occupancy: false });
    devices.updateDeviceStatus(Z2M, "remote", "offline");
    const batteries = new BatteryMonitor(db, bus, devices, equipments, logger);
    batteries.sweep();
    aggregator.computeAll();
    expect(aggregator.getByZoneId(zone)!.motion).toBe(true);
    expect(batteries.getActiveAlerts()).toHaveLength(1);
    expect(details(remote).status).toBe("online");

    z2m.list([on(B, "pir2", pir)]);
    batteries.sweep();
    aggregator.computeAll();
    expect(aggregator.getByZoneId(zone)!.motion).toBe(false);
    expect(batteries.getActiveAlerts()).toHaveLength(0);
    expect(details(remote).status).toBe("offline");
    expect(details(presence).status).toBe("degraded");
  });

  it("takes no part in the orders of its zone, as when it was deleted", async () => {
    const z2m = new Networks();
    z2m.list([on(A, "lamp1"), on(B, "lamp2")]);
    build("One", "light_onoff", "lamp1");
    build("Two", "light_onoff", "lamp2");
    z2m.list([on(B, "lamp2")]);
    expect(await equipments.executeZoneOrder([zone], "allLightsOff")).toEqual({
      executed: 1,
      errors: 0,
    });
  });
});

describe("two Zigbee networks", () => {
  it("recognises a rename once every network has answered, with what came in between", async () => {
    let z2m = new Networks(["", "annex/"]);
    z2m.list([on(A, "plug")]);
    z2m.list([on(B, "plug")], "annex/");
    const plug = build("Coffee", "switch", "plug");
    const annex = build("Heater", "switch", "annex/plug");
    state("plug", { power: 10, energy_total: 5 });

    startSowel();
    z2m = new Networks(["", "annex/"]);
    z2m.list([on(A, "coffee")]);
    state("coffee", { power: 20, energy_total: 6 });
    z2m.list([on(A, "coffee_plug")]); // renamed once more
    state("coffee_plug", { power: 30, energy_total: 7 });
    expect(details(plug).dataBindings[0]!.missing).toBeUndefined();
    z2m.list([on(B, "plug")], "annex/");

    expect(await commands(plug)).toBe("coffee_plug.state=true");
    expect(await commands(annex)).toBe("annex/plug.state=true");
    expect(valueOf(plug, "power")).toBe(30);
    expect(devices.getDeviceDataValue(Z2M, "coffee_plug", "energy_total")).toBe(7);
    expect(bySource("coffee_plug")!.status).toBe("online");
    expect(devices.getAll()).toHaveLength(2);
  });

  it("follows a device moved to the other network, not one both networks list", async () => {
    const z2m = new Networks(["", "annex/"]);
    z2m.list([on(A, "plug"), on(C, "lamp")]);
    z2m.list([on(B, "other")], "annex/");
    const [plug, lamp] = [build("Coffee", "switch", "plug"), build("Lamp", "switch", "lamp")];
    z2m.list([on(C, "lamp")]);
    z2m.list([on(B, "other"), on(A, "plug"), on(C, "lamp")], "annex/");
    expect(await commands(plug)).toBe("annex/plug.state=true");
    expect(await commands(lamp)).toBe("lamp.state=true");
    expect(devices.getAll()).toHaveLength(4);
  });
});

describe("a key the device no longer announces", () => {
  const without = (key: string): Model => ({
    ...PIR,
    data: [...PIR.data.filter(([k]) => k !== key), ["light_level", "generic", "enum"]],
  });

  it("marks the binding that uses it, until it is announced again", () => {
    const z2m = new Networks();
    z2m.list([on(A, "pir", PIR)]);
    const pir = build("Presence", "sensor", "pir");
    const data = devices.getDeviceData(bySource("pir")!.id);
    if (!details(pir).dataBindings.some((b) => b.key === "illumination")) {
      equipments.addDataBinding(pir, data.find((d) => d.key === "illumination")!.id, "light");
    }
    const missing = () => details(pir).dataBindings.map((b) => [b.key, b.missing]);
    z2m.list([on(A, "pir", without("illumination"))]);
    expect(missing()).toContainEqual(["illumination", "key"]);
    expect(missing()).toContainEqual(["occupancy", undefined]);
    // The reading goes on as before: a partial announcement must not blind a house.
    expect(details(pir).status).toBe("online");
    z2m.list([on(A, "pir", PIR)]);
    expect(missing()).toContainEqual(["illumination", undefined]);
  });

  it("marks an order too, and still sends it", async () => {
    const z2m = new Networks();
    z2m.list([on(A, "plug")]);
    const plug = build("Coffee", "switch", "plug");
    z2m.list([on(A, "plug", { ...PLUG, orders: [["switch", "toggle_power", "boolean"]] })]);
    expect(details(plug).orderBindings[0]!.missing).toBe("key");
    expect(devices.getDeviceOrders(bySource("plug")!.id).map((o) => [o.key, o.missing])).toEqual([
      ["state", true],
      ["switch", undefined],
    ]);
    expect(await commands(plug)).toBe("plug.state=true");
  });

  it("does not mark a value the device reports without ever announcing it", () => {
    const z2m = new Networks();
    z2m.list([on(A, "pir", PIR)]);
    state("pir", { battery: 80 });
    const pir = build("Presence", "sensor", "pir");
    const row = devices.getDeviceData(bySource("pir")!.id).find((d) => d.key === "battery")!;
    if (!details(pir).dataBindings.some((b) => b.key === "battery")) {
      equipments.addDataBinding(pir, row.id, "battery");
    }
    const missing = () => details(pir).dataBindings.find((b) => b.key === "battery")!.missing;
    z2m.list([on(A, "pir", PIR)]);
    expect(missing()).toBeUndefined();

    // Announced once, then only reported: the first report settles it.
    z2m.list([on(A, "pir", { ...PIR, data: [...PIR.data, ["battery", "battery", "number"]] })]);
    z2m.list([on(A, "pir", PIR)]);
    expect(missing()).toBe("key");
    state("pir", { battery: 79 });
    expect(missing()).toBeUndefined();
    z2m.list([on(A, "pir", PIR)]);
    expect(missing()).toBeUndefined();
  });
});

describe("migration 061, on a house that already runs", () => {
  it("marks nothing, and keeps every device and binding", () => {
    const dir = resolve(import.meta.dirname, "../../migrations");
    const old = new Database(":memory:");
    old.pragma("foreign_keys = ON");
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const run = (f: string) => old.exec(readFileSync(resolve(dir, f), "utf-8"));
    files.filter((f) => f < "061").forEach(run);
    old.exec(`
      INSERT INTO zones (id, name) VALUES ('z', 'Kitchen');
      INSERT INTO devices (id, integration_id, source_device_id, name, ieee_address, model, status)
        VALUES ('d', 'zigbee2mqtt', 'pir', 'pir', '${A}', '${PIR.model}', 'online');
      INSERT INTO device_data (id, device_id, key, type, category, value) VALUES
        ('d1', 'd', 'occupancy', 'boolean', 'motion', 'true'),
        ('d2', 'd', 'battery', 'number', 'battery', '80'),
        ('d3', 'd', 'illumination', 'enum', 'generic', '"dim"');
      INSERT INTO equipments (id, name, zone_id, type) VALUES ('e', 'Presence', 'z', 'sensor');
      INSERT INTO data_bindings (id, equipment_id, device_data_id, alias)
        VALUES ('b1', 'e', 'd1', 'motion'), ('b2', 'e', 'd2', 'battery'), ('b3', 'e', 'd3', 'light');`);
    files.filter((f) => f >= "061").forEach(run);
    db.close();
    db = old;
    zone = "z";
    startSowel();
    const missing = () =>
      details("e")
        .dataBindings.map((b) => [b.key, b.value, b.missing])
        .sort((x, y) => String(y[0]).localeCompare(String(x[0])));
    expect(missing()).toEqual([
      ["occupancy", true, undefined],
      ["illumination", "dim", undefined],
      ["battery", 80, undefined],
    ]);
    expect(bySource("pir")).toMatchObject({ id: "d", status: "online" });

    // The first announcement: the unannounced battery is fine, a key renamed long ago is not.
    const model: Model = {
      ...PIR,
      data: [["occupancy", "motion" satisfies DataCategory, "boolean"]],
    };
    new Networks().list([on(A, "hall", model)]);
    expect(bySource("hall")!.id).toBe("d");
    expect(missing()).toEqual([
      ["occupancy", true, undefined],
      ["illumination", "dim", "key"],
      ["battery", 80, undefined],
    ]);
  });
});

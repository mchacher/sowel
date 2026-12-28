/**
 * Spec 258: a battery power that is lost or false, and every reader of it, on
 * the real EquipmentManager and SQLite. The simulated days are in
 * home-battery-arbiter.sim.test.ts and home-energy-sim.test.ts.
 */
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Database from "better-sqlite3";
import { registerEquipmentRoutes } from "../api/routes/equipments.js";
import { EventBus } from "../core/event-bus.js";
import type { InfluxClient, Point } from "../core/influx-client.js";
import { createLogger } from "../core/logger.js";
import { DeviceManager } from "../devices/device-manager.js";
import { EquipmentManager } from "../equipments/equipment-manager.js";
import { createMigratedTestDb } from "../test-helpers/migrations.js";
import { ZoneManager } from "../zones/zone-manager.js";
import type { EquipmentType, EquipmentWithDetails } from "../shared/types.js";
import { CapacityArbiter } from "./capacity-arbiter.js";
import { HomeBatteryIntegrator } from "./home-battery-integrator.js";
import { HomeBatteryWatch } from "./home-battery-watch.js";

// Whole days, simulated: several seconds on a busy CI runner.
vi.setConfig({ testTimeout: 30_000 });

const logger = createLogger("silent").logger;
const INTEGRATION = "zigbee2mqtt";

let db: Database.Database;
let bus: EventBus;
let devices: DeviceManager;
let equipments: EquipmentManager;
let stops: (() => void)[];
let changes: number;

/** An equipment on one device per entry, each with its readings. */
function add(type: EquipmentType, parts: Record<string, Record<string, string>>): string {
  const zoneId = db.prepare("SELECT id FROM zones WHERE name = 'Cellar'").pluck().get() as string;
  const id = equipments.create({ name: type, type, zoneId } as never).id;
  bind(id, parts);
  return id;
}

function bind(id: string, parts: Record<string, Record<string, string>>): void {
  for (const [name, data] of Object.entries(parts)) {
    db.prepare(
      `INSERT INTO devices (id, mqtt_base_topic, mqtt_name, name, source, status, integration_id, source_device_id)
       VALUES (@name, @name, @name, @name, @i, 'online', @i, @name)`,
    ).run({ name, i: INTEGRATION });
    for (const [key, category] of Object.entries(data)) {
      db.prepare(
        "INSERT INTO device_data (id, device_id, key, type, category) VALUES (?, ?, ?, 'number', ?)",
      ).run(`${name}:${key}`, name, key, category);
      equipments.addDataBinding(id, `${name}:${key}`, key);
    }
  }
}

const report = (device: string, payload: Record<string, number>) =>
  devices.updateDeviceData(INTEGRATION, device, payload);
const setStatus = (device: string, status: "online" | "offline") =>
  devices.updateDeviceStatus(INTEGRATION, device, status);

/** What every ten seconds brings, for `seconds`. */
function run(seconds: number, each: () => void): void {
  for (let s = 0; s < seconds; s += 10) {
    each();
    vi.advanceTimersByTime(10_000);
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval", "setTimeout"] });
  vi.setSystemTime(new Date("2026-06-18T22:00:00Z"));
  db = createMigratedTestDb();
  // SQLite keeps its own clock: stamp the readings with the test's.
  db.function("test_now", () => new Date().toISOString());
  db.exec(`CREATE TRIGGER stamp AFTER UPDATE ON device_data BEGIN
    UPDATE device_data SET last_updated = test_now(),
      last_changed = CASE WHEN NEW.value IS OLD.value THEN OLD.last_changed ELSE test_now() END
    WHERE id = NEW.id; END`);
  bus = new EventBus(logger);
  changes = 0;
  bus.onType("equipment.home_battery.changed", () => void changes++);
  devices = new DeviceManager(db, bus, logger);
  equipments = new EquipmentManager(
    db,
    bus,
    { getById: () => ({ getPollingInfo: () => null }), dispatchOrder: async () => {} } as never,
    devices,
    logger,
  );
  new ZoneManager(db, bus, logger).create({ name: "Cellar" });
  add("main_energy_meter", { clamp: { power: "power" } });
  add("energy_production_meter", { panels: { power: "power" } });
  stops = [];
});
afterEach(() => {
  for (const stop of stops) stop();
  db.close();
  vi.useRealTimers();
});

/** Every reader, started as src/index.ts does. */
function start(arbiterIs: "on" | "off" | "absent") {
  const settings = {
    get: (k: string) => (k === "energy.arbiter.enabled" ? String(arbiterIs === "on") : undefined),
    set: () => {},
  } as never;
  const watch = new HomeBatteryWatch(bus, settings, equipments, logger);
  watch.start();
  stops.push(() => watch.stop());
  const arbiter =
    arbiterIs === "absent" ? null : new CapacityArbiter(bus, settings, equipments, logger);
  arbiter?.start();
  stops.push(() => arbiter?.stop());
  /** Minutes (epoch s) that have a stored charge. */
  const charged = new Map<number, number>();
  const influx = {
    isConnected: () => true,
    writePoint: (p: Point) => {
      const { tags, fields, time } = p as unknown as {
        tags: Record<string, string>;
        fields: Record<string, string>;
        time: string;
      };
      if (tags.alias === "charged") charged.set(Number(time), Number(fields.value_number));
    },
  } as unknown as InfluxClient;
  const integrator = new HomeBatteryIntegrator(bus, equipments, influx, logger);
  integrator.start();
  stops.push(() => integrator.stop());

  const listed = async () => {
    const app = Fastify({ logger: false });
    registerEquipmentRoutes(app, { equipmentManager: equipments, logger } as never);
    const res = await app.inject({ method: "GET", url: "/api/v1/equipments?type=home_battery" });
    await app.close();
    return (res.json() as (EquipmentWithDetails & { powerReadingCurrent: boolean })[])[0]!;
  };
  return {
    arbiter: () => arbiter?.getPublicState().battery ?? null,
    current: async () => (await listed()).powerReadingCurrent,
    listed,
    chargedWhSince: (at: number) =>
      [...charged].reduce((sum, [m, wh]) => (m * 1000 >= at ? sum + wh : sum), 0),
    storedSince: (at: number) => [...charged.keys()].filter((m) => m * 1000 >= at).length,
  };
}

const night = (batteryW: number, gridW = 0) => {
  report("panels", { power: 0 });
  report("clamp", { power: gridW });
  report("victron", { P: batteryW, SOC: 62 });
};

describe.each(["on", "off", "absent"] as const)("a false power, the arbiter %s", (arbiterIs) => {
  beforeEach(() => {
    add("home_battery", { victron: { P: "battery_power", SOC: "home_battery_level" } });
  });

  it("is refused by every reader at once, and trusted again once it moves", async () => {
    const h = start(arbiterIs);
    run(60, () => night(2000, 2300)); // charged from the grid
    expect(await h.current()).toBe(true);
    run(200, () => night(2000)); // the same charge, from nowhere
    expect(changes).toBe(1);
    expect(await h.current()).toBe(false);
    expect((await h.listed()).dataBindings.find((b) => b.alias === "P")?.contradicted).toBe(true);
    if (arbiterIs !== "absent") {
      expect(h.arbiter()).toMatchObject({ fresh: false, contradicted: true, level: 62 });
    }
    vi.advanceTimersByTime(60_000);
    const refusedAt = Date.now();
    run(1200, () => night(2000));
    expect(h.storedSince(refusedAt)).toBe(0);

    run(200, () => night(-300));
    expect(changes).toBe(2);
    expect(await h.current()).toBe(true);
    expect((await h.listed()).dataBindings.find((b) => b.alias === "P")).not.toHaveProperty(
      "contradicted",
    );
    const trustedAt = Date.now();
    run(300, () => night(-300));
    expect(h.storedSince(trustedAt)).toBeGreaterThan(2);
  });

  it("stays refused through a silence of the battery", async () => {
    const h = start(arbiterIs);
    run(200, () => night(2000));
    run(1200, () => {
      report("panels", { power: 0 });
      report("clamp", { power: 0 });
    });
    const back = Date.now();
    run(300, () => night(2000));
    expect(await h.current()).toBe(false);
    expect(h.storedSince(back)).toBe(0);
  });
});

describe("what the verdict rests on", () => {
  let battery: string;
  beforeEach(() => {
    battery = add("home_battery", { victron: { P: "battery_power", SOC: "home_battery_level" } });
  });
  const lying = () => night(2000);
  const byType = (type: EquipmentType) => equipments.getAll().find((e) => e.type === type)!.id;

  it.each(["repeats one value", "is silent"])(
    "refuses nothing without a proof when the panels' meter %s: only the arbiter waits",
    async (failure) => {
      const h = start("on");
      run(60, () => report("panels", { power: 3000 }));
      const from = Date.now();
      run(2 * 3600, () => {
        if (failure !== "is silent") report("panels", { power: 3000 });
        report("clamp", { power: -900 });
        report("victron", { P: 2000, SOC: 62 }); // at its limit
      });
      expect(await h.current()).toBe(true);
      expect(h.storedSince(from)).toBeGreaterThan(117);
      expect(h.arbiter()).toMatchObject({ fresh: false, contradicted: true });
      expect(changes).toBe(0);
    },
  );

  it("drops a proof given while the panels' meter was stuck, not one given before", async () => {
    const h = start("off");
    const stuckLow = () => {
      report("panels", { power: 800 });
      report("clamp", { power: -900 });
      report("victron", { P: 2000, SOC: 62 });
    };
    run(600, stuckLow);
    expect(await h.current()).toBe(false);
    run(3600, stuckLow);
    expect(await h.current()).toBe(true);
    expect(changes).toBe(2);
  });

  it("keeps its proof when the panels' meter goes quiet for the night", async () => {
    const h = start("off");
    run(200, lying);
    run(2 * 3600, () => {
      report("clamp", { power: 0 });
      report("victron", { P: 2000, SOC: 62 });
    });
    expect(await h.current()).toBe(false);
  });

  it("keeps its proof beside an inverter that reads a few constant watts all night", async () => {
    const h = start("off");
    const standby = () => {
      report("panels", { power: 3 });
      report("clamp", { power: 0 });
      report("victron", { P: 2000, SOC: 62 });
    };
    run(200, standby);
    vi.advanceTimersByTime(60_000);
    const from = Date.now();
    run(3 * 3600, standby);
    expect(await h.current()).toBe(false);
    expect(h.storedSince(from)).toBe(0);
  });

  it.each([
    ["panels", "garage"],
    ["garage", "panels"],
  ])("drops a proof given while %s was stuck, with %s silent since", async (stuck, silent) => {
    // Panels behind a submeter read as a negative draw.
    const garage = add("energy_meter", { garage: { power: "power" } });
    equipments.update(garage, { localProduction: true } as never);
    const sun = (of: string) => report(of, { power: of === "garage" ? -400 : 400 });
    const h = start("off");
    const day = () => {
      sun(stuck);
      report("clamp", { power: -900 });
      report("victron", { P: 2000, SOC: 62 });
    };
    run(600, () => {
      sun(silent);
      day();
    });
    expect(await h.current()).toBe(false);
    run(3700, day);
    expect(await h.current()).toBe(true);
  });

  it("starts over with a new clamp on the same grid meter", async () => {
    const h = start("off");
    run(200, lying); // a true charge, and a clamp that reads 0
    expect(await h.current()).toBe(false);
    const grid = byType("main_energy_meter");
    equipments.removeDataBinding(grid, equipments.getDataBindingsWithValues(grid)[0]!.id);
    bind(grid, { clamp2: { power: "power" } });
    expect(await h.current()).toBe(true);
    run(600, () => {
      report("panels", { power: 0 });
      report("clamp2", { power: 2300 });
      report("victron", { P: 2000, SOC: 62 });
    });
    expect(await h.current()).toBe(true);
    expect(changes).toBe(2);
  });

  it("starts over once the missing production meter is declared", async () => {
    equipments.delete(byType("energy_production_meter"));
    const h = start("off");
    const sun = () => {
      report("clamp", { power: -900 });
      report("victron", { P: 2000, SOC: 62 });
    };
    run(3900, sun);
    expect(await h.current()).toBe(false);
    add("energy_production_meter", { roof: { power: "power" } });
    expect(await h.current()).toBe(true);
    run(600, () => {
      report("roof", { power: 3300 });
      sun();
    });
    expect(await h.current()).toBe(true);
    expect(changes).toBe(2);
  });

  it("reads the loads only when their draw can judge: at night", () => {
    const load = add("pool_pump", { pump: { power: "power" } });
    equipments.update(load, {
      energyProfile: { class: "deferrable", nominalPowerW: 1000 },
    } as never);
    start("absent");
    const reads = vi.spyOn(equipments, "getDataBindingsWithValues");
    const loadReads = () => reads.mock.calls.filter(([id]) => id === load).length;
    report("panels", { power: 3000 });
    report("victron", { P: 2000, SOC: 62 });
    reads.mockClear();
    report("clamp", { power: -900 });
    expect(loadReads()).toBe(0);
    report("panels", { power: 0 });
    reads.mockClear();
    report("clamp", { power: 2300 });
    expect(loadReads()).toBeGreaterThan(0);
  });

  it("starts over with another source of the power, at rest and steady", async () => {
    const h = start("off");
    run(200, lying);
    expect(await h.current()).toBe(false);
    const old = equipments.getDataBindingsWithValues(battery).find((b) => b.alias === "P")!;
    equipments.removeDataBinding(battery, old.id);
    bind(battery, { cable: { P: "battery_power" } });
    report("cable", { P: 0 });
    expect(await h.current()).toBe(true);
    const from = Date.now();
    run(600, () => {
      report("panels", { power: 0 });
      report("clamp", { power: 300 });
      report("cable", { P: 0 });
    });
    expect(await h.current()).toBe(true);
    expect(h.storedSince(from)).toBeGreaterThan(8);
  });

  it("ends with the grid meter that gave it, and tells the pages", async () => {
    const h = start("off");
    run(200, lying);
    expect(changes).toBe(1);
    equipments.delete(byType("main_energy_meter"));
    expect(changes).toBe(2);
    expect(await h.current()).toBe(true);
    const from = Date.now();
    run(300, () => report("victron", { P: 2000, SOC: 62 }));
    expect(h.storedSince(from)).toBeGreaterThan(2);
  });

  it("ends when the settings choose another grid meter", async () => {
    const other = add("energy_meter", { garage: { power: "power" } });
    let chosen = "";
    const settings = {
      get: (k: string) => (k.endsWith("meterEquipmentId") ? chosen : undefined),
    } as never;
    const watch = new HomeBatteryWatch(bus, settings, equipments, logger);
    watch.start();
    stops.push(() => watch.stop());
    run(200, lying);
    expect(changes).toBe(1);
    chosen = other;
    bus.emit({ type: "settings.changed", keys: ["energy.arbiter.meterEquipmentId"] });
    expect(changes).toBe(2);
    expect(equipments.getDataBindingsWithValues(battery)[0]).not.toHaveProperty("contradicted");
  });

  it("stands while the grid meter is only silent", async () => {
    const h = start("off");
    run(200, lying);
    run(3 * 3600, () => report("victron", { P: 2000, SOC: 62 }));
    expect(await h.current()).toBe(false);
  });

  it("starts the stored energy on the right side once the owner turns the direction", async () => {
    const h = start("off");
    run(200, lying);
    equipments.update(battery, { invertDirection: true } as never);
    expect(await h.current()).toBe(true);
    const from = Date.now();
    run(300, () => night(2000));
    expect(h.chargedWhSince(from)).toBe(0);
  });
});

describe("a battery read on two devices", () => {
  beforeEach(() => {
    add("home_battery", {
      victron: { SOC: "home_battery_level" },
      cable: { P: "battery_power" },
    });
  });
  const both = () => {
    report("panels", { power: 3000 });
    report("clamp", { power: -900 });
    report("cable", { P: 1800 });
    report("victron", { SOC: 62 });
  };

  it("loses its power at once with the meter alone, after two minutes in the engine", async () => {
    const h = start("on");
    run(300, both);
    const lost = Date.now();
    setStatus("cable", "offline");
    expect(changes).toBe(1);
    const listed = await h.listed();
    expect(listed).toMatchObject({ status: "degraded", powerReadingCurrent: false });
    expect(h.arbiter()).toMatchObject({ fresh: true, level: 62 }); // the grace
    run(300, () => {
      report("clamp", { power: -900 });
      report("victron", { SOC: 62 });
    });
    expect(h.arbiter()).toMatchObject({ fresh: false, contradicted: false, level: 62 });
    vi.advanceTimersByTime(60_000);
    expect(h.storedSince(lost)).toBeLessThanOrEqual(3);

    run(60, both);
    expect(changes).toBe(2);
    expect(await h.current()).toBe(true);
  });

  it("loses its level alone with its own device", async () => {
    const h = start("on");
    run(300, both);
    const lost = Date.now();
    setStatus("victron", "offline");
    expect(changes).toBe(1);
    run(600, () => {
      report("panels", { power: 3000 });
      report("clamp", { power: -900 });
      report("cable", { P: 1800 });
    });
    expect(await h.current()).toBe(true);
    expect(h.arbiter()).toMatchObject({ fresh: true, powerW: 1800, level: null });
    expect(h.storedSince(lost)).toBeGreaterThan(8);
  });
});

it("reads nothing in a house without a battery, and leaves its bindings as they were", () => {
  const watch = new HomeBatteryWatch(bus, { get: () => undefined } as never, equipments, logger);
  watch.start();
  stops.push(() => watch.stop());
  const reads = [
    vi.spyOn(equipments, "getAll"),
    vi.spyOn(equipments, "getById"),
    vi.spyOn(equipments, "getByIdWithDetails"),
  ];
  const timers = vi.getTimerCount();
  // What the bus brings, without the manager's own reads to pass it on.
  const grid = equipments.getAll().find((e) => e.type === "main_energy_meter")!;
  for (const spy of reads) spy.mockClear();
  bus.emit({
    type: "equipment.data.changed",
    equipmentId: grid.id,
    alias: "power",
    value: 500,
    previous: null,
  });
  bus.emit({ type: "equipment.updated", equipment: grid });
  bus.emit({ type: "settings.changed", keys: ["energy.arbiter.enabled"] });
  for (const spy of reads) expect(spy).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(timers);
  setStatus("clamp", "offline");
  expect(equipments.getDataBindingsWithValues(grid.id)[0]).not.toHaveProperty("deviceOffline");
  expect(changes).toBe(0);
});

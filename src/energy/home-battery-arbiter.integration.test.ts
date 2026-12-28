/**
 * Spec 258: the arbiter on the real EquipmentManager and SQLite.
 *
 * The test bench builds its bindings by hand. This file proves that the engine
 * publishes what the arbiter needs: a battery power with its freshness budget,
 * found by category. Without the budget every reading would pass for silence and
 * no load would ever be granted.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Database from "better-sqlite3";
import { CapacityArbiter } from "./capacity-arbiter.js";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import { DeviceManager } from "../devices/device-manager.js";
import { EquipmentManager } from "../equipments/equipment-manager.js";
import { createMigratedTestDb } from "../test-helpers/migrations.js";
import { ZoneManager } from "../zones/zone-manager.js";
import type { EquipmentType } from "../shared/types.js";

const logger = createLogger("silent").logger;
const INTEGRATION = "zigbee2mqtt";

let db: Database.Database;
let bus: EventBus;
let devices: DeviceManager;
let equipments: EquipmentManager;
let arbiter: CapacityArbiter;
let zoneId: string;
let batteryId: string;

function device(name: string, data: { key: string; category: string }[]): string[] {
  db.prepare(
    `INSERT INTO devices (id, mqtt_base_topic, mqtt_name, name, source, status, integration_id, source_device_id)
     VALUES (?, ?, ?, ?, ?, 'online', ?, ?)`,
  ).run(name, name, name, name, INTEGRATION, INTEGRATION, name);
  return data.map(({ key, category }) => {
    const id = `${name}:${key}`;
    db.prepare(
      "INSERT INTO device_data (id, device_id, key, type, category) VALUES (?, ?, ?, 'number', ?)",
    ).run(id, name, key, category);
    return id;
  });
}

/** One report, stamped with the test's clock (SQLite keeps its own). */
function report(name: string, payload: Record<string, number>): void {
  devices.updateDeviceData(INTEGRATION, name, payload);
  db.prepare("UPDATE device_data SET last_updated = ? WHERE device_id = ?").run(
    new Date().toISOString(),
    name,
  );
}

function run(seconds: number, gridW: number, batteryW: number | null): void {
  for (let s = 0; s < seconds; s += 10) {
    report("clamp", { power: gridW });
    if (batteryW !== null) report("victron", { P: batteryW, SOC: 62 });
    vi.advanceTimersByTime(10_000);
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval", "setTimeout"] });
  db = createMigratedTestDb();
  bus = new EventBus(logger);
  devices = new DeviceManager(db, bus, logger);
  equipments = new EquipmentManager(
    db,
    bus,
    { getById: () => ({ getPollingInfo: () => null }), dispatchOrder: async () => {} } as never,
    devices,
    logger,
  );
  zoneId = new ZoneManager(db, bus, logger).create({ name: "Cellar" }).id;

  const create = (name: string, type: EquipmentType) =>
    equipments.create({ name, type, zoneId } as never).id;
  const [grid] = device("clamp", [{ key: "power", category: "power" }]);
  equipments.addDataBinding(create("Grid", "main_energy_meter"), grid!, "power");
  const heaterId = create("Heater", "water_heater");
  equipments.update(heaterId, {
    energyProfile: { class: "deferrable", nominalPowerW: 2000, minOnS: 60, minOffS: 60 },
  });

  arbiter = new CapacityArbiter(
    bus,
    {
      get: (k: string) => (k === "energy.arbiter.enabled" ? "true" : undefined),
      set: () => {},
    } as never,
    equipments,
    logger,
  );
  arbiter.start();

  // Declared while the arbiter runs, under names that are not the contract's.
  const [power, level] = device("victron", [
    { key: "P", category: "battery_power" },
    { key: "SOC", category: "home_battery_level" },
  ]);
  batteryId = create("Battery", "home_battery");
  equipments.addDataBinding(batteryId, power!, "p_dc");
  equipments.addDataBinding(batteryId, level!, "soc");
});

afterEach(() => {
  arbiter.stop();
  db.close();
  vi.useRealTimers();
});

describe("a home battery on the real engine (spec 258)", () => {
  const claimHeater = () =>
    arbiter.claim("recipe", {
      equipmentId: equipments.getAll().find((e) => e.name === "Heater")!.id,
      onGranted: () => {},
      onRevoked: () => {},
    });

  it("keeps a grant for hours on a battery that reports", () => {
    const heater = claimHeater();
    run(300, 0, 2500);
    expect(heater.status()).toBe("granted");
    run(2 * 3600, 0, 700);
    expect(heater.status()).toBe("granted");
    expect(arbiter.getPublicState()).toMatchObject({
      state: "active",
      battery: { equipmentId: batteryId, name: "Battery", powerW: 700, level: 62, fresh: true },
    });
  });

  it("withdraws it when the battery falls silent, or its device goes offline", () => {
    const heater = claimHeater();
    run(300, 0, 2500);
    run(1800, 0, null);
    expect(heater.status()).toBe("pending");
    expect(arbiter.getPublicState().battery?.fresh).toBe(false);

    run(300, 0, 2500);
    expect(heater.status()).toBe("granted");
    db.prepare("UPDATE devices SET status = 'offline' WHERE id = 'victron'").run();
    run(60, 0, null);
    expect(heater.status()).toBe("granted"); // a short dropout stops nothing
    run(90, 0, null);
    expect(heater.status()).toBe("pending");
  });

  it("goes back to the export when the battery is deleted", () => {
    const heater = claimHeater();
    run(300, -2500, -3000);
    expect(heater.status()).toBe("pending");
    equipments.delete(batteryId);
    run(300, -2500, null);
    expect(arbiter.getPublicState().battery).toBeNull();
    expect(heater.status()).toBe("granted");
  });
});

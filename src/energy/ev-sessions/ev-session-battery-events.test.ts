/**
 * Spec 258, slice F: the battery share of a session, on flows chosen minute by
 * minute. Whole days are in ev-session-battery.test.ts.
 */
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventBus } from "../../core/event-bus.js";
import { createLogger } from "../../core/logger.js";
import type { EquipmentManager } from "../../equipments/equipment-manager.js";
import { createMigratedTestDb } from "../../test-helpers/migrations.js";
import type { TariffClassifier } from "../tariff-classifier.js";
import { EvSessionStore } from "./ev-session-store.js";
import { EvSessionTracker } from "./ev-session-tracker.js";
import { deriveEnergy } from "./summary.js";

const logger = createLogger("silent").logger;
const T0 = new Date(2026, 10, 2, 20, 0, 0).getTime(); // a window boundary
const MIN = 60_000;

interface Minute {
  /** W over the minute, by equipment. The grid is signed, the battery positive charging. */
  a?: number;
  b?: number;
  grid?: number;
  pv?: number;
  /** Behind the pool's submeter (spec 195). */
  local?: number;
  /** The battery says nothing when absent. */
  battery?: number;
}

let db: Database.Database;
let bus: EventBus;
let now: number;
let tracker: EvSessionTracker;
let equipments: Record<string, unknown>[];

const get = (id: string) => equipments.find((e) => e.id === id)!;
const send = (equipmentId: string, alias: string, value: number, extra: object = {}) =>
  bus.emit({
    type: "equipment.data.changed",
    equipmentId,
    alias,
    value,
    previous: null,
    ...extra,
  } as never);

function minutes(count: number, w: Minute): void {
  for (let i = 0; i < count; i++) {
    const minuteS = now / 1000;
    if (w.a !== undefined) send("a", "power", w.a);
    if (w.b !== undefined) send("b", "power", w.b);
    now += MIN;
    if (w.pv !== undefined) send("pv", "energy", w.pv / 60);
    if (w.local !== undefined) {
      send("pool", "production", w.local / 60, { sourceTimestamp: now / 1000 });
    }
    if (w.battery !== undefined) {
      const stamp = { sourceTimestamp: minuteS, derived: true, coveredS: 60 };
      send("battery", "charged", Math.max(0, w.battery) / 60, stamp);
      send("battery", "discharged", Math.max(0, -w.battery) / 60, stamp);
    }
    send("grid", "energy", (w.grid ?? 0) / 60);
  }
}

/** Stop the cars, let the last windows be priced, and read a charger's session. */
function session(charger: string) {
  return tracker.listByCharger(charger, "2026-11")![0];
}
function finish(): void {
  minutes(6, { a: 0, b: 0, battery: 0 });
  tracker.tick();
}

beforeEach(() => {
  db = createMigratedTestDb();
  bus = new EventBus(logger);
  now = T0;
  equipments = [
    ["a", "ev_charger"],
    ["b", "ev_charger"],
    ["grid", "main_energy_meter"],
    ["pv", "energy_production_meter"],
    ["pool", "pool_pump", { localProduction: true }],
    ["battery", "home_battery"],
  ].map(([id, type, extra]) => ({ id, name: id, type, enabled: true, ...(extra as object) }));
  tracker = new EvSessionTracker(
    bus,
    {
      getAll: () => equipments,
      getById: (id: string) => get(id) ?? null,
      getDataBindingsWithValues: (id: string) =>
        id === "pool" ? [{ alias: "power", category: "power", type: "number" }] : [],
    } as unknown as EquipmentManager,
    { classify: (wh: number) => ({ hp: wh, hc: 0 }) } as unknown as TariffClassifier,
    new EvSessionStore(db),
    logger,
    { now: () => now },
  );
  tracker.start();
});
afterEach(() => {
  tracker.stop();
  db.close();
});

describe("two cars, the second one mid-window", () => {
  it("shares the battery on what the grid left each car", () => {
    minutes(2, { a: 3000, grid: 3000, battery: 0 });
    minutes(3, { a: 3000, b: 3000, battery: -4000, pv: 2000 });
    finish();
    // The grid gave 100 Wh before b came: all of it is a's. Both then have 150
    // Wh left to cover, and the battery's 200 Wh is halved.
    expect(session("a").gridHpWh).toBeCloseTo(100, 6);
    expect(session("a").batteryWh).toBeCloseTo(100, 6);
    expect(session("b").gridHpWh).toBeCloseTo(0, 6);
    expect(session("b").batteryWh).toBeCloseTo(100, 6);
    expect(session("b").solarWh).toBeCloseTo(50, 6);
  });

  it("gives no car more than what the battery gave in its own part", () => {
    minutes(2, { a: 3000, grid: 1500, battery: -1500 });
    minutes(3, { a: 3000, b: 3000, battery: -200, pv: 5800 });
    finish();
    expect(session("a").batteryWh).toBeCloseTo(50, 6);
    expect(session("b").batteryWh).toBeCloseTo(10, 6);
  });
});

describe("a silent battery", () => {
  it("reads the panels behind a submeter as sun", () => {
    minutes(10, { a: 3000, local: 3500 });
    finish();
    expect(session("a").solarWh).toBeCloseTo(500, 6);
    expect(session("a")).not.toHaveProperty("batteryWh");
  });

  it.each(["pv", "pool"])("does not read a disabled meter (%s)", (id) => {
    get(id).enabled = false;
    minutes(10, { a: 3000, [id === "pv" ? "pv" : "local"]: 3500 });
    finish();
    expect(session("a").batteryWh).toBeCloseTo(500, 6);
  });

  it("does not read a submeter without local production", () => {
    get("pool").localProduction = false;
    minutes(10, { a: 3000, local: 3500 });
    finish();
    expect(session("a").batteryWh).toBeCloseTo(500, 6);
  });
});

it("a battery share under 1 Wh is not one", () => {
  const sums = { energyWh: 5000, estCarWh: 5000, estGridHpWh: 4000, estGridHcWh: 0 };
  expect(deriveEnergy({ ...sums, batteryWh: 0.99 }, null)).toMatchObject({
    batteryWh: 0,
    solarWh: 1000,
  });
  expect(deriveEnergy({ ...sums, batteryWh: 1 }, null)).toMatchObject({
    batteryWh: 1,
    solarWh: 999,
  });
});

it("forgets the past of a home where no car charges", () => {
  minutes(24 * 60, { grid: 500, pv: 100, battery: -300 });
  const { batteryLedger } = tracker as unknown as { batteryLedger: { size: number } };
  expect(batteryLedger.size).toBeLessThan(50);
});

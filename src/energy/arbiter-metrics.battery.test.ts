/**
 * Spec 258, FR6: the arbiter's daily metrics in a house with a home battery,
 * from the stored samples to the stored day. Real tables, real rollup.
 */
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ArbiterJournalStore } from "./arbiter-journal-store.js";
import { ArbiterMetricsRollup, localMidnight } from "./arbiter-metrics-rollup.js";
import { ArbiterMetricsStore } from "./arbiter-metrics-store.js";
import { ArbiterSurplusStore } from "./arbiter-surplus-store.js";
import { createLogger } from "../core/logger.js";
import { createMigratedTestDb } from "../test-helpers/migrations.js";
import type { ArbiterDecision, Equipment, EquipmentType } from "../shared/types.js";

const logger = createLogger("silent").logger;
const DAY = localMidnight(new Date(2026, 5, 18, 12).getTime());
const at = (hour: number) => DAY + hour * 3_600_000;
/** One five-minute sample of this power, in Wh, as stored. */
const wh = (watts: number) => expect.closeTo((watts * 300) / 3600, 1);

let db: Database.Database;
beforeEach(() => {
  db = createMigratedTestDb();
});
afterEach(() => db.close());

interface Day {
  availableW: number;
  /** Absent without a battery. */
  batteryW?: number;
  priority?: string;
  batteryEquipment?: Partial<Equipment> | null;
  /** The loads claim the surplus from 09:00. */
  waiting?: string[];
  toleratedImportW?: number;
  loadClass?: "comfort" | "deferrable";
}

/** The home row of a day with one sample at noon. */
function homeRow(day: Day) {
  const eq = (id: string, type: EquipmentType, watts?: number): Equipment =>
    ({
      id,
      name: id,
      type,
      enabled: true,
      energyProfile: watts
        ? {
            class: day.loadClass ?? "comfort",
            nominalPowerW: watts,
            minOnS: 0,
            minOffS: 0,
            toleratedImportW: day.toleratedImportW,
          }
        : undefined,
    }) as Equipment;
  const equipments = [eq("heater", "water_heater", 2000), eq("pump", "pool_pump", 1000)];
  if (day.batteryEquipment !== null) {
    equipments.push({ ...eq("battery", "home_battery"), ...day.batteryEquipment });
  }

  const journal = new ArbiterJournalStore(db, logger);
  for (const equipmentId of day.waiting ?? []) {
    journal.insert({
      atIso: new Date(at(9)).toISOString(),
      kind: "waiting",
      equipmentId,
      equipmentName: equipmentId,
      availableW: 0,
    } as ArbiterDecision);
  }
  const surplus = new ArbiterSurplusStore(db, logger);
  surplus.insert({ at: at(12), availableW: day.availableW, batteryW: day.batteryW });
  const metrics = new ArbiterMetricsStore(db, logger);
  new ArbiterMetricsRollup(
    journal,
    surplus,
    metrics,
    { getAll: () => equipments } as never,
    {
      get: (key: string) =>
        key === "energy.arbiter.priority"
          ? (day.priority ?? '["heater","battery","pump"]')
          : undefined,
    } as never,
    logger,
  ).run(at(20), 1);
  const rows = metrics.readHome("2026-06-18", "2026-06-18");
  expect(rows).toHaveLength(1);
  return rows[0]!;
}

describe("a surplus the battery took", () => {
  it("is not missed by a load ranked below it", () => {
    const row = homeRow({ availableW: 2500, batteryW: 2500, waiting: ["pump"] });
    expect(row.waitingExportWh).toBe(0);
    expect(row.exportWh).toEqual(wh(2500));
  });

  it("is missed by a load ranked above it", () => {
    const row = homeRow({ availableW: 2500, batteryW: 2500, waiting: ["heater"] });
    expect(row.waitingExportWh).toEqual(wh(2500));
  });

  it("leaves the export to the loads below: only that part is missed", () => {
    const row = homeRow({ availableW: 3700, batteryW: 2500, waiting: ["pump"] });
    expect(row.waitingExportWh).toEqual(wh(1200));
  });

  it("counts once when loads wait on both sides, for the larger share", () => {
    const row = homeRow({ availableW: 3700, batteryW: 2500, waiting: ["pump", "heater"] });
    expect(row.waitingExportWh).toEqual(wh(3700));
  });

  it("is not missed when the export left is too small for the load below", () => {
    const row = homeRow({ availableW: 3500, batteryW: 2500, waiting: ["pump"] });
    expect(row.waitingExportWh).toBe(0); // 1 000 W left, 1 100 W needed
  });
});

describe("the rules around it", () => {
  it("an idle load below the battery had no opportunity in what charged it", () => {
    const day: Day = { availableW: 1500, batteryW: 1500, loadClass: "deferrable" };
    // The heater needs 2 100 W, the pump 1 100 W.
    expect(homeRow(day).idleClaimableExportWh).toBe(0);
    expect(homeRow({ ...day, priority: '["pump","battery"]' }).idleClaimableExportWh).toEqual(
      wh(1500),
    );
  });

  it("a tolerated import does not lower what a load waits for", () => {
    const day: Day = { availableW: 1700, waiting: ["heater"], toleratedImportW: 500 };
    expect(homeRow({ ...day, batteryW: 1700 }).waitingExportWh).toBe(0);
    expect(homeRow({ ...day, batteryEquipment: null }).waitingExportWh).toEqual(wh(1700));
  });

  it("a discharge is a deficit", () => {
    const row = homeRow({ availableW: -1500, batteryW: -1500, waiting: ["heater"] });
    expect(row).toMatchObject({ exportWh: 0, importWh: wh(1500), waitingExportWh: 0 });
  });

  it("a discharge that ends in the grid is not a surplus for anyone", () => {
    // 1 200 W exported, 900 W of them out of the battery: 300 W from the sun.
    const day: Day = { availableW: 300, batteryW: -900, waiting: ["pump"] };
    expect(homeRow(day).waitingExportWh).toBe(0);
  });

  it("uses the default place of a battery the user has not ranked: last, without a charger", () => {
    const row = homeRow({
      availableW: 2500,
      batteryW: 2500,
      priority: '["heater","pump"]',
      waiting: ["pump"],
    });
    expect(row.waitingExportWh).toEqual(wh(2500));
  });

  it.each([
    ["deleted", null],
    ["disabled", { enabled: false }],
  ])("calls nothing missed on the rank of a battery %s since", (_word, batteryEquipment) => {
    const row = homeRow({
      availableW: 2500,
      batteryW: 2500,
      batteryEquipment,
      waiting: ["heater", "pump"],
    });
    expect(row.waitingExportWh).toBe(0);
  });

  it("survives an unreadable priority list", () => {
    expect(homeRow({ availableW: 2500, batteryW: 0, priority: "{oops" }).exportWh).toEqual(
      wh(2500),
    );
  });
});

describe("the stored samples", () => {
  it("carry the battery's power, 0 W and a discharge included, and nothing without one", () => {
    const store = new ArbiterSurplusStore(db, logger);
    store.insert({ at: 1, availableW: 300 });
    store.insert({ at: 2, availableW: 300, batteryW: 0 });
    store.insert({ at: 3, availableW: -900, batteryW: -900 });
    const samples = [
      { at: 1, availableW: 300 },
      { at: 2, availableW: 300, batteryW: 0 },
      { at: 3, availableW: -900, batteryW: -900 },
    ];
    expect(store.range(0, 10)).toStrictEqual(samples);
    expect(store.loadRecent(0)).toStrictEqual(samples);
  });
});

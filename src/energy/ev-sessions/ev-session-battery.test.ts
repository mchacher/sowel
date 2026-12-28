/**
 * Spec 258, slice F: a car charged in the simulated house, with and without a
 * home battery. The real integrator and tracker, against what truly happened.
 */
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BATTERY,
  clearDay,
  HomeEnergySim,
  type HomeEnergySimOptions,
} from "../../test-helpers/home-energy-sim.js";
import { createMigratedTestDb } from "../../test-helpers/migrations.js";
import type { EvChargeSession } from "../../shared/types.js";
import { EvSessionStore } from "./ev-session-store.js";
import { EvSessionTracker } from "./ev-session-tracker.js";

// Whole days, simulated: several seconds on a busy CI runner.
vi.setConfig({ testTimeout: 30_000 });

const DAY = new Date(2026, 5, 18);
const PRICES = { hp: 0.25, hc: 0.16 };
/** Off-peak from 22:00 to 06:00. */
const TARIFF = {
  schedules: [
    {
      days: [0, 1, 2, 3, 4, 5, 6],
      slots: [
        { start: "06:00", end: "22:00", tariff: "hp" },
        { start: "22:00", end: "06:00", tariff: "hc" },
      ],
    },
  ],
  prices: PRICES,
} as HomeEnergySimOptions["tariff"];

const CHARGER = "charger";

let db: Database.Database;
let tracker: EvSessionTracker;

/** A car drawing `watts` between two hours. */
const car = (fromH: number, toH: number, watts: number) => (h: number) =>
  h >= fromH && h < toH ? watts : 0;

function track(house: HomeEnergySim): void {
  tracker = new EvSessionTracker(
    house.bus,
    house.equipmentManager,
    house.history.getTariffClassifier(),
    new EvSessionStore(db),
    house.logger,
    { pricesOn: () => PRICES },
  );
  tracker.start();
}

function start(o: Omit<HomeEnergySimOptions, "advance">): HomeEnergySim {
  const house = new HomeEnergySim({
    advance: (ms) => vi.advanceTimersByTime(ms),
    baseW: () => 400,
    tariff: TARIFF,
    ...o,
  });
  track(house);
  return house;
}

/** Run to `hour`, plus the half hour that ends a metered session, and read it. */
function sessionAt(house: HomeEnergySim, hour: number): EvChargeSession {
  house.runUntil(hour + 0.75);
  tracker.stop();
  house.stop();
  const list = tracker.listByCharger(CHARGER, "2026-06")!;
  expect(list).toHaveLength(1);
  return list[0];
}

const gridOf = (s: EvChargeSession) => s.gridHpWh + s.gridHcWh;

/** The three shares, within `pct` % of what the car drew. */
function matchesTruth(s: EvChargeSession, house: HomeEnergySim, pct = 2): void {
  const t = house.truthTotal();
  const drew = t.carFromGrid + t.carFromBattery + t.carFromSun;
  const near = (actual: number, expected: number) =>
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual((drew * pct) / 100);
  near(s.energyWh, drew);
  near(gridOf(s), t.carFromGrid);
  near(s.batteryWh ?? 0, t.carFromBattery);
  near(s.solarWh, t.carFromSun);
  expect(gridOf(s) + (s.batteryWh ?? 0) + s.solarWh).toBeCloseTo(s.energyWh, 6);
  expect(s.costEur).toBeCloseTo((s.gridHpWh * PRICES.hp + s.gridHcWh * PRICES.hc) / 1000, 9);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(DAY);
  db = createMigratedTestDb();
});
afterEach(() => {
  tracker.stop();
  db.close();
  vi.useRealTimers();
});

describe("a car charged in a house without a battery", () => {
  it("splits between the grid and the sun, with no new field", () => {
    const house = start({ solarW: clearDay(5000), cars: { [CHARGER]: car(9, 19, 3000) } });
    const s = sessionAt(house, 19);
    matchesTruth(s, house);
    expect(s.solarWh).toBeGreaterThan(5000);
    expect(gridOf(s)).toBeGreaterThan(1000);
    // The payload of the code before the battery, to the key. Recorded when both
    // versions gave the same events and the same lists, byte for byte.
    const moving = ["id", "startedAt", "endedAt", "graceUntil", "updatedAt"];
    const rounded = Object.entries(s)
      .filter(([k]) => !moving.includes(k))
      .map(([k, v]) => [k, typeof v === "number" ? Math.round(v * 1000) / 1000 : v]);
    expect(Object.fromEntries(rounded)).toMatchInlineSnapshot(`
      {
        "attribution": "pending",
        "attributionReason": null,
        "attributionSource": null,
        "batteryEnd": null,
        "batteryStart": null,
        "candidates": [],
        "chargerId": "charger",
        "chargerName": "charger",
        "costEur": 0.655,
        "costHcEur": 0,
        "costHpEur": 0.655,
        "energyWh": 30000,
        "gridHcWh": 0,
        "gridHpWh": 2621.966,
        "solarWh": 27378.034,
        "vehicleDeleted": false,
        "vehicleId": null,
        "vehicleName": null,
      }
    `);
    db.prepare("UPDATE ev_charge_sessions SET attribution = 'vehicle', vehicle_id = 'zoe'").run();
    expect(tracker.summary("zoe", "2026-06")).not.toHaveProperty("batteryWh");
  });
});

describe("a car charged in a house with a battery", () => {
  it("by day, on the sun", () => {
    const house = start({
      solarW: clearDay(6000),
      battery: { soc: 0.3 },
      cars: { [CHARGER]: car(11, 15, 3000) },
    });
    const s = sessionAt(house, 15);
    matchesTruth(s, house);
    expect(s.solarWh / s.energyWh).toBeGreaterThan(0.97);
  });

  it("in the evening, on the battery: not the sun, and free (AC11)", () => {
    const house = start({
      solarW: clearDay(5000, 6, 20),
      battery: { soc: 0.9, capacityWh: 14_000, maxDischargeW: 4000 },
      cars: { [CHARGER]: car(21, 23, 3000) },
    });
    const s = sessionAt(house, 23);
    matchesTruth(s, house);
    expect(s.batteryWh! / s.energyWh).toBeGreaterThan(0.97);
    expect(s.costEur!).toBeLessThan(0.02);
  });

  it("then on the grid once the battery is empty, in peak and off-peak hours", () => {
    const house = start({
      battery: { soc: 0.9, capacityWh: 20_000 },
      cars: { [CHARGER]: car(20, 23, 3000) },
    });
    const s = sessionAt(house, 23);
    matchesTruth(s, house);
    expect(s.batteryWh!).toBeGreaterThan(2000);
    expect(s.gridHpWh).toBeGreaterThan(500);
    expect(s.gridHcWh).toBeGreaterThan(1000);
  });

  it("at night on the grid, while the battery charges too", () => {
    const house = start({
      battery: { soc: 0.1, gridCharge: { fromH: 0, toH: 5, watts: 3000 } },
      cars: { [CHARGER]: car(1, 4, 3700) },
    });
    const s = sessionAt(house, 4);
    matchesTruth(s, house);
    expect(gridOf(s) / s.energyWh).toBeGreaterThan(0.99);
    expect(s.batteryWh ?? 0).toBe(0);
  });

  it("never pays for the import that charges the battery", () => {
    // Midday: the sun gives the car most of its power, the grid fills the battery.
    const house = start({
      solarW: clearDay(3500),
      battery: { soc: 0.1, capacityWh: 14_000, gridCharge: { fromH: 12, toH: 15, watts: 3000 } },
      cars: { [CHARGER]: car(12, 15, 3700) },
    });
    const s = sessionAt(house, 15);
    const t = house.truthTotal((m) => m >= DAY.getTime() / 1000 + 12 * 3600);
    expect(t.gridToBattery).toBeGreaterThan(5000);
    expect(gridOf(s)).toBeLessThan(t.imported / 2);
    matchesTruth(s, house, 3);
  });

  it("when the battery goes silent, its share is what neither grid nor sun explains", () => {
    const house = start({
      battery: {
        soc: 1,
        capacityWh: 14_000,
        maxDischargeW: 4000,
        silent: [{ fromH: 21, toH: 24 }],
        offlineWhenSilent: true,
      },
      solarW: clearDay(5000, 6, 19),
      cars: { [CHARGER]: car(20, 22.5, 3000) },
    });
    const s = sessionAt(house, 22.5);
    // No sun invented at night, and nothing billed that was not bought.
    matchesTruth(s, house, 3);
    expect(s.batteryWh! / s.energyWh).toBeGreaterThan(0.95);
  });

  it("a battery silent by day leaves the sun its share", () => {
    const house = start({
      battery: { soc: 0.3, silent: [{ fromH: 0, toH: 24 }] },
      solarW: clearDay(6000),
      cars: { [CHARGER]: car(11, 14, 3000) },
    });
    const s = sessionAt(house, 14);
    expect(s.solarWh / s.energyWh).toBeGreaterThan(0.97);
  });

  it("declared during the session: counted from then on, the past unchanged", () => {
    const house = start({ cars: { [CHARGER]: car(19, 23, 3000) } });
    house.runUntil(21);
    tracker.tick();
    const before = tracker.listByCharger(CHARGER, "2026-06")![0];
    expect(before.batteryWh).toBeUndefined();
    house.addBattery({ soc: 1, capacityWh: 14_000, maxDischargeW: 4000 });
    const s = sessionAt(house, 23);
    matchesTruth(s, house);
    expect(gridOf(s)).toBeGreaterThan(5800);
    expect(s.batteryWh!).toBeGreaterThan(5800);
  });

  it("with a grid meter read every 5 minutes", () => {
    const house = start({
      battery: { soc: 0.9, capacityWh: 20_000 },
      cars: { [CHARGER]: car(20, 23, 3000) },
      meters: { grid: { cadenceS: 300, offsetS: 40 } },
    });
    matchesTruth(sessionAt(house, 23), house, 3);
  });

  it("two cars at once share what the battery gives", () => {
    const house = start({
      battery: { soc: 1, capacityWh: 14_000 },
      baseW: () => 200,
      cars: { [CHARGER]: car(19, 21, 4000), other: car(19, 21, 2000) },
    });
    const s = sessionAt(house, 21);
    const [other] = tracker.listByCharger("other", "2026-06")!;
    const t = house.truthTotal();
    expect(t.carFromBattery).toBeGreaterThan(4000);
    const shared = s.batteryWh! + other.batteryWh!;
    expect(Math.abs(shared - t.carFromBattery)).toBeLessThan(t.carFromBattery * 0.04);
    expect(s.batteryWh! / shared).toBeCloseTo(2 / 3, 2);
    expect(s.solarWh + other.solarWh).toBeLessThan(150);
  });

  it("removed during the session: what it gave stays, the rest is the grid", () => {
    const house = start({
      battery: { soc: 1, capacityWh: 20_000, maxDischargeW: 4000 },
      cars: { [CHARGER]: car(19, 23, 3000) },
    });
    house.runUntil(21);
    house.removeBattery();
    const s = sessionAt(house, 23);
    matchesTruth(s, house);
    expect(s.batteryWh!).toBeGreaterThan(5800);
  });

  it("removed while silent: the windows not priced yet keep the rule", () => {
    const house = start({
      battery: {
        soc: 1,
        capacityWh: 20_000,
        maxDischargeW: 4000,
        silent: [{ fromH: 20, toH: 24 }],
        offlineWhenSilent: true,
      },
      cars: { [CHARGER]: car(19.5, 20.08, 3000) },
    });
    house.runUntil(20.09);
    house.removeBattery();
    const s = sessionAt(house, 20.1);
    // Three minutes of sun at night would be 150 Wh.
    expect(s.solarWh).toBeLessThan(30);
    matchesTruth(s, house);
  });

  it("restarts during the session: no sun appears around them", () => {
    const house = start({
      battery: { soc: 1, capacityWh: 20_000, maxDischargeW: 4000 },
      cars: { [CHARGER]: car(20, 22, 3000) },
    });
    for (const at of [20.51, 21.013, 21.4]) {
      house.runUntil(at);
      house.batteryEnergy.stop();
      tracker.stop();
      house.batteryEnergy.start();
      track(house);
    }
    const s = sessionAt(house, 22);
    // A restart loses at most a window of the car's energy, never its split.
    expect(s.energyWh).toBeGreaterThan(5200);
    expect(s.solarWh).toBeLessThan(15);
    expect(s.batteryWh! / s.energyWh).toBeGreaterThan(0.98);
  });

  it("a battery that keeps going silent: the half-read minutes are not sun", () => {
    const silent = [];
    for (let h = 20; h < 22; h += 4 / 60) silent.push({ fromH: h + 1.5 / 60, toH: h + 2.5 / 60 });
    const house = start({
      battery: {
        soc: 1,
        capacityWh: 20_000,
        maxDischargeW: 4000,
        silent,
        offlineWhenSilent: true,
      },
      cars: { [CHARGER]: car(20, 22, 3000) },
    });
    const s = sessionAt(house, 22);
    matchesTruth(s, house);
    expect(s.solarWh).toBeLessThan(15);
  });

  it("a plugin's own `charged` / `discharged` counters are not the integrator's", () => {
    for (const alias of ["charged", "discharged"]) {
      vi.setSystemTime(DAY);
      db.exec("DELETE FROM ev_charge_sessions");
      const house = start({
        battery: { soc: 1, capacityWh: 20_000, maxDischargeW: 4000 },
        cars: { [CHARGER]: car(20, 22, 5000) },
      });
      house.runUntil(22, () => {
        const at = Math.floor(Date.now() / 1000);
        if (at % 60 !== 0) return;
        house.bus.emit({
          type: "equipment.data.changed",
          equipmentId: BATTERY,
          alias,
          value: 50,
          previous: null,
          sourceTimestamp: at - 60,
        });
      });
      matchesTruth(sessionAt(house, 22), house);
    }
  });

  it("the month adds the battery's share, and its price per kWh counts it", () => {
    const house = start({
      battery: { soc: 0.9, capacityWh: 20_000 },
      cars: { [CHARGER]: car(20, 23, 3000) },
    });
    const s = sessionAt(house, 23);
    db.prepare("UPDATE ev_charge_sessions SET attribution = 'vehicle', vehicle_id = 'zoe'").run();
    const month = tracker.summary("zoe", "2026-06")!;
    expect(month.batteryWh).toBeCloseTo(s.batteryWh!, 9);
    expect(month.homePriceEurPerKwh).toBeCloseTo(s.costEur! / (s.energyWh / 1000), 9);
    expect(month.gridHpWh + month.gridHcWh + month.batteryWh! + month.solarWh).toBeCloseTo(
      month.energyWh,
      6,
    );
  });
});

describe("the night the clock goes back, in Paris", () => {
  const machine = process.env.TZ;
  beforeEach(() => {
    process.env.TZ = "Europe/Paris";
  });
  afterEach(() => {
    if (machine === undefined) delete process.env.TZ;
    else process.env.TZ = machine;
  });

  it("a car on the battery across the repeated hour, then on the grid until 7:00", () => {
    vi.setSystemTime(new Date(2026, 9, 25));
    // From 1:00 to 7:00: seven hours. The battery gives half of it for
    // about four hours: the grid's share must follow minute by minute too.
    const house = start({
      battery: { soc: 0.9, capacityWh: 10_000, maxDischargeW: 2000 },
      cars: { [CHARGER]: car(1, 8, 3000) },
    });
    house.runUntil(8.75);
    tracker.stop();
    house.stop();
    const [s, ...others] = tracker.listByCharger(CHARGER, "2026-10")!;
    expect(others).toEqual([]);
    matchesTruth(s!, house, 1);
    expect(s!.energyWh).toBeCloseTo(21_000, -2);
    expect(s!.batteryWh!).toBeGreaterThan(5_000);

    // Peak hours start at 6:00 on the wall, seven hours after midnight.
    const hour = (at: number) => new Date(at * 1000).getHours();
    expect(hour(Date.parse(s!.startedAt) / 1000)).toBe(1);
    expect(Date.parse(s!.endedAt!) - Date.parse(s!.startedAt)).toBeCloseTo(7 * 3_600_000, -5);
    const peak = house.truthTotal((at) => hour(at) >= 6).carFromGrid;
    expect(peak).toBeGreaterThan(2500);
    expect(Math.abs(s!.gridHpWh - peak)).toBeLessThan(60);
  });
});

/**
 * Spec 258, slice A: the simulated house, first run.
 *
 * Without a battery it proves the bench (what Sowel stores is what happened)
 * and records the reference of today's code. The recordings in
 * `__fixtures__/home-sim/` must not move: a change there is a change for every
 * house without a battery (AC1).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BATTERY,
  clearDay,
  clouds,
  GRID,
  HomeEnergySim,
  SOLAR,
  type HomeEnergySimOptions,
} from "../test-helpers/home-energy-sim.js";
import type { TariffConfig } from "../shared/types.js";

const DAY = new Date(2026, 5, 18);

/** Off-peak from 22:00 to 06:00, every day. */
const NIGHT_TARIFF: TariffConfig = {
  schedules: [
    {
      days: [0, 1, 2, 3, 4, 5, 6],
      slots: [
        { start: "06:00", end: "22:00", tariff: "hp" },
        { start: "22:00", end: "06:00", tariff: "hc" },
      ],
    },
  ],
  prices: { hp: 0.25, hc: 0.16 },
} as TariffConfig;

const base = (h: number) => 280 + (h > 18.5 && h < 22 ? 900 : 0) + (h > 7 && h < 8.5 ? 700 : 0);

const HEATER = { id: "heater", type: "water_heater" as const, watts: 2000, needWh: 5000 };
const PUMP = { id: "pump", type: "pool_pump" as const, watts: 700, inertiaS: 60 };
const CAR = {
  id: "car",
  type: "ev_charger" as const,
  watts: 3680,
  modulation: { minW: 1380, maxW: 3680, stepW: 230 },
};

const sim = (o: Omit<HomeEnergySimOptions, "advance">) =>
  new HomeEnergySim({
    advance: (ms) => vi.advanceTimersByTime(ms),
    baseW: base,
    tariff: NIGHT_TARIFF,
    ...o,
  });

/** Within `pct` %, and 1 Wh. */
const within = (actual: number, expected: number, pct: number) => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual((Math.abs(expected) * pct) / 100 + 1);
};

/** The days of the plan that make sense without a battery. */
const DAYS: Record<string, Omit<HomeEnergySimOptions, "advance">> = {
  "clear-day-one-load": { solarW: clearDay(5000), loads: [HEATER] },
  "clouds-in-the-afternoon": { solarW: clouds(clearDay(5000), 14, 15.5), loads: [PUMP] },
  "three-loads": { solarW: clearDay(6000), loads: [HEATER, PUMP, CAR] },
  "tolerated-import": {
    solarW: clearDay(2500),
    loads: [{ ...HEATER, toleratedImportW: 400 }],
  },
  "no-panels": { loads: [HEATER] },
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(DAY);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the simulated house without a battery", () => {
  it.each(Object.entries(DAYS))("%s: stores what happened", async (name, options) => {
    const house = sim(options);
    house.runUntil(24).stop();

    const truth = house.truthTotal();
    const metered = house.asMetered();
    within(house.stored(GRID, "energy"), metered.house, 0.2);
    within(
      house.stored(GRID, "energy_hp") + house.stored(GRID, "energy_hc"),
      house.stored(GRID, "energy"),
      0.01,
    );
    if (options.solarW) {
      within(house.stored(SOLAR, "autoconso"), metered.solarToHouse, 0.2);
      within(house.stored(SOLAR, "injection"), truth.exported, 1);
      // What was consumed and not produced is what was bought.
      within(house.stored(GRID, "energy") - house.stored(SOLAR, "autoconso"), truth.imported, 1);
    }
    expect(house.points.every((p) => p.value >= 0)).toBe(true);
    expect(house.rewrittenPoints()).toEqual([]);

    const recording = [
      "# arbiter journal",
      ...house.journalLines(),
      "# stored Wh by hour",
      ...Object.entries(house.storedByHour()).map(([k, v]) => `${k}: ${v.join(" ")}`),
      "",
    ].join("\n");
    await expect(recording).toMatchFileSnapshot(`./__fixtures__/home-sim/${name}.txt`);
  });

  it("grants on the sun and stops with it", () => {
    const house = sim(DAYS["clouds-in-the-afternoon"]!);
    house.runUntil(24).stop();
    const runs = house.runs("pump");
    expect(runs.length).toBeGreaterThanOrEqual(2);
    // Off during the clouds, off at night.
    expect(runs[0].toH).toBeGreaterThan(14);
    expect(runs[0].toH).toBeLessThan(14.6);
    expect(runs.at(-1)!.toH).toBeLessThan(21);
  });
});

/**
 * Why the spec exists: the same house with a battery, on today's code. Each
 * `it.fails` is a defect to correct; it turns red the day it is corrected, and
 * the slice that does so makes it a plain `it`.
 */
describe("the simulated house with a battery", () => {
  const withBattery = (o: Omit<HomeEnergySimOptions, "advance"> = {}) =>
    sim({
      solarW: clearDay(5000),
      loads: [{ id: "pump", type: "pool_pump", watts: 2000 }],
      battery: { capacityWh: 14_400, soc: 0.2 },
      ...o,
    });

  it("behaves like a battery: fills by day, empties in the evening, loses some", () => {
    const house = withBattery({ loads: [] });
    let top = 0;
    house.runUntil(24, () => (top = Math.max(top, house.levelPct))).stop();
    const truth = house.truthTotal();
    expect(top).toBeGreaterThan(80);
    expect(house.levelPct).toBeLessThan(top - 10);
    expect(truth.charged).toBeGreaterThan(truth.discharged);
    // Every watt of the house comes from somewhere.
    within(
      truth.house + truth.charged + truth.exported,
      truth.solar + truth.imported + truth.discharged,
      0.1,
    );
  });

  describe("known defects", () => {
    // Run outside `it.fails`, which would take a crash of the bench for the defect.
    let quiet: HomeEnergySim;
    let pumping: HomeEnergySim;
    beforeEach(() => {
      quiet = withBattery({ loads: [] }).runUntil(24);
      quiet.stop();
      vi.setSystemTime(DAY);
      pumping = withBattery().runUntil(24);
      pumping.stop();
      expect(pumping.runs("pump").length).toBeGreaterThan(0);
    });

    it.fails("stores the house's consumption (slice C)", () => {
      within(quiet.stored(GRID, "energy"), quiet.asMetered().house, 2);
    });

    it.fails("never runs a load on the battery after sunset (slice G)", () => {
      expect(pumping.batteryWhWhileRunning.get("pump") ?? 0).toBeLessThan(600);
    });
  });

  it("is declared and removed while running", () => {
    const house = sim({ solarW: clearDay(5000) });
    house.runUntil(12);
    house.addBattery({ soc: 0.2 });
    house.runUntil(14);
    expect(house.batteryW).toBeGreaterThan(500);
    expect(house.equipmentManager.getById(BATTERY)?.type).toBe("home_battery");
    house.removeBattery();
    house.runUntil(15).stop();
    expect(house.batteryW).toBe(0);
    expect(house.equipmentManager.getById(BATTERY)).toBeNull();
  });
});

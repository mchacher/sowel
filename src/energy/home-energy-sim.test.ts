/**
 * Spec 258, slice A: the simulated house, first run.
 *
 * Without a battery it proves the bench (what Sowel stores is what happened)
 * and records the reference of today's code. The recordings in
 * `__fixtures__/home-sim/` must not move: a change there is a change for every
 * house without a battery (AC1).
 *
 * Moved once, on purpose: `three-loads`, by spec 270. The recording held the
 * defect it corrects (the pump stopped twice for the heater, and the car granted
 * for nine minutes on the watts meant for it).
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

// Whole days, simulated: several seconds on a busy CI runner.
vi.setConfig({ testTimeout: 30_000 });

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
 * The same house with a battery. The defects the spec was written for were
 * `it.fails` until the slice that corrected them.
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

  describe("the defects the spec corrects", () => {
    let pumping: HomeEnergySim;
    beforeEach(() => {
      pumping = withBattery().runUntil(24);
      pumping.stop();
      expect(pumping.runs("pump").length).toBeGreaterThan(0);
    });

    it("never runs a load on the battery after sunset (slice G)", () => {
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

/** Slice C: what is stored with a battery is what the meters read. */
describe("the stored series with a battery", () => {
  const BIG = { capacityWh: 14_400, soc: 0.2 };
  const NIGHT_CHARGE = { fromH: 1, toH: 4, watts: 2300 };
  const BATTERY_GAIN = 0.97;
  const hours = (from: number, to: number) => (minuteS: number) => {
    const h = (minuteS * 1000 - DAY.getTime()) / 3_600_000;
    return h >= from && h < to;
  };
  const sum = (series: Map<number, number>, keep: (at: number) => boolean = () => true) => {
    let wh = 0;
    for (const [at, v] of series) if (keep(at)) wh += v;
    return wh;
  };
  /** What a meter counting by minute says was bought. */
  const bought = (house: HomeEnergySim, keep: (at: number) => boolean = () => true) => {
    let wh = 0;
    for (const [at, f] of house.truth) if (keep(at)) wh += Math.max(0, f.imported - f.exported);
    return wh;
  };

  const check = (house: HomeEnergySim) => {
    const stored = (alias: string) => house.stored(GRID, alias);
    const imported = stored("grid_hp") + stored("grid_hc");
    within(stored("energy"), house.asMetered().house, 0.5);
    within(stored("energy_hp") + stored("energy_hc"), stored("energy"), 0.01);
    within(imported, bought(house), 1);
    // The identity the bill rests on, at each tariff: what neither the grid nor
    // the battery gave the house is the sun.
    const sun = ["hp", "hc"].map(
      (t) =>
        stored(`energy_${t}`) -
        stored(`battery_to_house_${t}`) -
        (stored(`grid_${t}`) - stored(`battery_from_grid_${t}`)),
    );
    within(sun[0]! + sun[1]!, house.stored(SOLAR, "autoconso"), 0.01);
    // The panels only shine in peak hours here.
    within(sun[1]!, 0, 0);
    expect(house.points.every((p) => p.value >= 0)).toBe(true);
    expect(house.rewrittenPoints()).toEqual([]);
  };

  const EVERY_DAY: Record<string, Omit<HomeEnergySimOptions, "advance">> = {
    "a clear day": { solarW: clearDay(5000), battery: BIG },
    "a battery soon full": { solarW: clearDay(5000), battery: { ...BIG, capacityWh: 5000 } },
    "clouds in the afternoon": { solarW: clouds(clearDay(5000), 14, 15.5), battery: BIG },
    "S6, a night charge": {
      solarW: clearDay(1500),
      battery: { ...BIG, gridCharge: NIGHT_CHARGE },
    },
    "S13, no panels": { battery: { ...BIG, gridCharge: NIGHT_CHARGE } },
    "a grid delta once a minute, late": {
      solarW: clearDay(5000),
      battery: BIG,
      meters: { grid: { cadenceS: 60, offsetS: 5 }, solar: { cadenceS: 60, offsetS: 50 } },
    },
    "a battery read once a minute": {
      solarW: clearDay(5000),
      battery: BIG,
      meters: { battery: { cadenceS: 60, offsetS: 40 } },
    },
  };
  it.each(Object.entries(EVERY_DAY))("%s", (_name, options) => {
    const house = sim(options);
    house.bus.onType("equipment.home_battery.changed", () => {
      throw new Error("a true power was refused");
    });
    house.runUntil(24).stop();
    check(house);
    const truth = house.truthTotal();
    within(house.stored(BATTERY, "charged"), truth.charged * BATTERY_GAIN, 0.2);
    within(house.stored(BATTERY, "discharged"), truth.discharged * BATTERY_GAIN, 0.2);
    within(
      house.stored(GRID, "battery_to_house_hp") + house.stored(GRID, "battery_to_house_hc"),
      truth.batteryToHouse,
      5,
    );
  });

  it("a grid meter polled every 5 minutes: the minutes it skipped are not lost", () => {
    const house = sim({
      solarW: clearDay(5000),
      battery: BIG,
      meters: { grid: { cadenceS: 300, offsetS: 30 } },
    });
    house.runUntil(24).stop();
    within(house.stored(GRID, "energy"), house.asMetered().house, 0.5);
    expect(house.rewrittenPoints()).toEqual([]);
  });

  it("S6: the night charge is bought off-peak, and is not consumption", () => {
    const house = sim({
      solarW: clearDay(1500),
      battery: { ...BIG, gridCharge: NIGHT_CHARGE },
    });
    house.runUntil(24).stop();
    const night = hours(1, 4);
    const at = (alias: string) => sum(house.series(GRID, alias), night);
    within(at("energy"), 3 * 280 + 3 * 2300 * (1 - BATTERY_GAIN), 1);
    within(at("grid_hc"), 3 * (2300 + 280), 1);
    expect(at("grid_hp")).toBe(0);
    within(at("battery_from_grid_hc"), 3 * 2300 * BATTERY_GAIN, 1);
    expect(at("battery_from_grid_hp")).toBe(0);
  });

  it("prices what is bought at the tariff of its minute, across both changes", () => {
    // Off-peak from 22:00 to 06:00.
    const evening = sim({ battery: { ...BIG, gridCharge: { fromH: 21, toH: 23, watts: 2300 } } });
    evening.runUntil(24).stop();
    vi.setSystemTime(DAY);
    const dawn = sim({ battery: { ...BIG, gridCharge: { fromH: 5, toH: 7, watts: 2300 } } });
    dawn.runUntil(8).stop();
    const cases: [HomeEnergySim, number, string, string][] = [
      [evening, 21, "grid_hp", "grid_hc"],
      [evening, 22, "grid_hc", "grid_hp"],
      [dawn, 5, "grid_hc", "grid_hp"],
      [dawn, 6, "grid_hp", "grid_hc"],
    ];
    for (const [house, hour, paid, other] of cases) {
      const during = hours(hour, hour + 1);
      expect(sum(house.series(GRID, paid), during)).toBeGreaterThan(2300);
      expect(sum(house.series(GRID, other), during)).toBe(0);
    }
  });

  it("S14: declared at midday, the series start with it and the day stays right", () => {
    const house = sim({ solarW: clearDay(5000) });
    house.runUntil(12.5);
    house.addBattery(BIG);
    house.runUntil(24).stop();
    within(house.stored(GRID, "energy"), house.asMetered().house, 0.5);
    expect(sum(house.series(GRID, "grid_hp"), hours(0, 12.49))).toBe(0);
    expect(house.series(GRID, "grid_hp").size).toBeGreaterThan(11 * 60);
    // Consumption minus sun before, measured after: the whole import of the day.
    const before = hours(0, 12.5);
    within(
      sum(house.series(GRID, "energy"), before) - sum(house.series(SOLAR, "autoconso"), before),
      bought(house, before),
      1,
    );
    expect(house.rewrittenPoints()).toEqual([]);
  });

  it("S15: deleted then replaced, nothing already stored moves", () => {
    const house = sim({ solarW: clearDay(5000), battery: BIG });
    house.runUntil(14.5);
    house.removeBattery();
    house.runUntil(15);
    const past = house.points.filter((p) => hours(0, 14.5)(p.at)).length;
    house.runUntil(18);
    house.addBattery({ ...BIG, id: "battery-2", soc: 0.8 });
    house.runUntil(24).stop();
    expect(house.points.filter((p) => hours(0, 14.5)(p.at))).toHaveLength(past);
    within(house.stored(GRID, "energy"), house.asMetered().house, 0.5);
    // No battery series while there is none.
    const without = hours(14 + 32 / 60, 17.99);
    expect(sum(house.series(GRID, "grid_hp"), without)).toBe(0);
    expect([...house.series(GRID, "grid_hp").keys()].some(without)).toBe(false);
    expect(sum(house.series("battery-2", "discharged"))).toBeGreaterThan(1000);
    expect(house.rewrittenPoints()).toEqual([]);
  });

  it("without panels, a battery removed hands the grid series over with no double author", () => {
    const house = sim({ battery: { ...BIG, soc: 0.9 } });
    house.runUntil(14.505);
    house.removeBattery();
    house.runUntil(16).stop();
    expect(house.rewrittenPoints()).toEqual([]);
    // Every minute has its point, whoever wrote it.
    const minutes = [...house.series(GRID, "energy").keys()].filter(hours(0, 16));
    expect(minutes).toHaveLength(16 * 60);
    within(house.stored(GRID, "energy"), house.asMetered().house, 0.5);
  });

  it.each([false, true])("S16: silent for an hour (offline: %s), nothing invented", (offline) => {
    const house = sim({
      battery: {
        ...BIG,
        soc: 0.9,
        silent: [{ fromH: 10, toH: 11 }],
        offlineWhenSilent: offline,
      },
    });
    house.runUntil(24).stop();
    const discharged = house.series(BATTERY, "discharged");
    // 280 W held for the 10 minutes of its budget, for two minutes when offline.
    // (The battery wanders by 50 W, so the reading held is 230 to 330 W.)
    within(sum(discharged, hours(10, 11)), (280 * BATTERY_GAIN) / (offline ? 30 : 6), 20);
    expect([...discharged.keys()].some(hours(10.2, 10.99))).toBe(false);
    // The bill does not depend on the battery's readings.
    // Little is bought: a tick falling in the next minute weighs a few Wh.
    within(house.stored(GRID, "grid_hp") + house.stored(GRID, "grid_hc"), bought(house), 8);
    expect(house.rewrittenPoints()).toEqual([]);
  });

  it("the meter on its cable offline for an hour, alone: two minutes held, then nothing", () => {
    const house = sim({
      battery: {
        ...BIG,
        soc: 0.9,
        silent: [{ fromH: 10, toH: 11 }],
        offlineWhenSilent: true,
        silentPart: "power",
      },
    });
    house.runUntil(24).stop();
    const minutes = [...house.series(BATTERY, "discharged").keys()];
    expect(minutes.some(hours(10.05, 10.99))).toBe(false);
    within(house.stored(GRID, "grid_hp") + house.stored(GRID, "grid_hc"), bought(house), 8);
  });

  it("its own device offline for an hour, the meter still read: nothing is lost", () => {
    const house = sim({
      battery: {
        ...BIG,
        soc: 0.9,
        silent: [{ fromH: 10, toH: 11 }],
        offlineWhenSilent: true,
        silentPart: "level",
      },
    });
    house.runUntil(24).stop();
    const truth = house.truthTotal();
    within(house.stored(BATTERY, "discharged"), truth.discharged * BATTERY_GAIN, 0.2);
  });

  it.each([8, 9, 12])(
    "a true charge at its limit is stored whole when the panels' meter is stuck from %s:00",
    (fromH) => {
      const house = sim({
        solarW: clearDay(5000),
        battery: { capacityWh: 40_000, soc: 0.1, maxChargeW: 2000 },
        settings: { "energy.arbiter.enabled": "false" },
        meters: { solar: { frozen: [{ fromH, toH: 15 }] } },
      });
      house.runUntil(24).stop();
      const truth = house.truthTotal(hours(fromH + 1.1, 24)).charged * BATTERY_GAIN;
      within(sum(house.series(BATTERY, "charged"), hours(fromH + 1.1, 24)), truth, 0.5);
    },
  );

  it.each(["true", "false"])("a charge frozen at noon, arbiter on: %s", (enabled) => {
    const house = sim({
      solarW: clearDay(5000),
      battery: { ...BIG, capacityWh: 30_000 },
      meters: { battery: { frozen: [{ fromH: 12, toH: 24 }] } },
      settings: { "energy.arbiter.enabled": enabled },
    });
    house.runUntil(24).stop();
    const charged = [...house.series(BATTERY, "charged").keys()];
    // Believed as long as the sun can give it, then no longer counted.
    expect(charged.some(hours(12, 14))).toBe(true);
    expect(charged.some(hours(19, 24))).toBe(false);
    // The house is short of what the battery gave, never charged with a false kWh.
    const evening = hours(20, 24);
    const stored = sum(house.series(GRID, "energy"), evening);
    expect(stored).toBeLessThanOrEqual(house.truthTotal(evening).house);
    // The bill is what the meter bought.
    within(house.stored(GRID, "grid_hp") + house.stored(GRID, "grid_hc"), bought(house), 8);
    expect(house.rewrittenPoints()).toEqual([]);
  });
});

/**
 * Spec 258, slice G: simulated days of a house with a home battery, driving the
 * real arbiter. Scenario numbers are those of the plan (level 2). The battery
 * loses energy, reacts late and holds the grid around 50 W, and the meters
 * disagree: an ideal one hides mistakes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearDay,
  clouds,
  HomeEnergySim,
  type HomeEnergySimOptions,
  type SimLoadOptions,
} from "../test-helpers/home-energy-sim.js";

// Whole days, simulated: several seconds on a busy CI runner.
vi.setConfig({ testTimeout: 30_000 });

const DAY = new Date(2026, 5, 18);
const BASE_W = 300;
const BATTERY = { capacityWh: 14_400, soc: 0.2 };
const PUMP: SimLoadOptions = { id: "pump", type: "pool_pump", watts: 2000 };
const HEATER: SimLoadOptions = {
  id: "heater",
  type: "water_heater",
  watts: 2000,
  needWh: 5000,
};
const CAR: SimLoadOptions = {
  id: "car",
  type: "ev_charger",
  watts: 3680,
  modulation: { minW: 1380, maxW: 3680, stepW: 230 },
};
const PUMP_FIRST = ["pump", "battery"];
const BATTERY_FIRST = ["battery", "pump"];

/** Hours: the engage hold and the release hold, with the average's own delay. */
const ENGAGE_H = 4 / 60;
const RELEASE_H = 14 / 60;
/** A silent battery: the freshness budget, then the next evaluation. */
const SILENT_H = 10.5 / 60;
/** A false reading: two minutes, then a report of every meter. */
const REFUSED_H = 3 / 60;
/** What the battery may give while the release hold runs. */
const HOLD_WH = 400;

const sim = (o: Omit<HomeEnergySimOptions, "advance">) =>
  new HomeEnergySim({
    advance: (ms) => vi.advanceTimersByTime(ms),
    baseW: () => BASE_W,
    solarW: clearDay(5000),
    battery: BATTERY,
    ...o,
  });
const day = (o: Omit<HomeEnergySimOptions, "advance">) => {
  const house = sim(o).runUntil(24);
  house.stop();
  return house;
};
const step = (fromH: number, toH: number, watts: number) => (h: number) =>
  h >= fromH && h < toH ? watts : 0;
const reasons = (house: HomeEnergySim, kind: string) =>
  house.journal.filter((d) => d.kind === kind).map((d) => d.reason);
const fromBattery = (house: HomeEnergySim, id: string) => house.batteryWhWhileRunning.get(id) ?? 0;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(DAY);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a load and the battery's rank", () => {
  it("S1: above the battery, it starts on the sun that charges it, and stops with the sun", () => {
    let levelAtStart = 100;
    const house = sim({ loads: [PUMP], priority: PUMP_FIRST });
    house.runUntil(24, () => {
      if (house.runs("pump").length === 1) levelAtStart = Math.min(levelAtStart, house.levelPct);
    });
    house.stop();
    const runs = house.runs("pump");
    expect(runs).toHaveLength(1);
    // 2 300 W of sun around 09:05, and 2 300 W again around 17:55.
    expect(runs[0].fromH).toBeGreaterThan(8.8);
    expect(runs[0].fromH).toBeLessThan(9.5);
    expect(levelAtStart).toBeLessThan(40);
    expect(runs[0].toH).toBeLessThan(18.5);
    expect(fromBattery(house, "pump")).toBeLessThan(HOLD_WH);
  });

  it("S2: below the battery, it starts on a real export only", () => {
    let exportAtStart: number | null = null;
    const sun = clearDay(5000);
    const house = sim({ solarW: sun, loads: [PUMP], priority: BATTERY_FIRST });
    house.runUntil(24, (h) => {
      // Before it draws: what the battery leaves.
      if (exportAtStart === null && house.runs("pump").length > 0) {
        exportAtStart = sun(h) - BASE_W - house.batteryW;
      }
    });
    house.stop();
    expect(house.runs("pump")).toHaveLength(1);
    expect(house.runs("pump")[0].fromH).toBeGreaterThan(12);
    expect(exportAtStart).toBeGreaterThan(2000);
    expect(fromBattery(house, "pump")).toBeLessThan(HOLD_WH);
  });

  it("S5: water heater, battery, car: each at its rank, the car's budget follows", () => {
    const sun = clearDay(8000);
    let topBudget = 0;
    let importWh = 0;
    // The battery is not in the list: its default place is before the car.
    const house = sim({ solarW: sun, loads: [HEATER, CAR], priority: ["heater", "car"] });
    house.runUntil(24, (h) => {
      const draw = house.loadDrawW("car");
      topBudget = Math.max(topBudget, draw);
      const gridW = BASE_W + draw + house.loadDrawW("heater") + house.batteryW - sun(h);
      if (draw > 100) importWh += (Math.max(0, gridW) * 5) / 3600;
    });
    house.stop();
    const [heater] = house.runs("heater");
    const [car] = house.runs("car");
    expect(heater.fromH).toBeLessThan(car.fromH);
    expect(heater.toH! - heater.fromH).toBeCloseTo(2.5, 1);
    expect(topBudget).toBeGreaterThan(3600);
    expect(importWh).toBeLessThan(HOLD_WH);
    expect(fromBattery(house, "car")).toBeLessThan(HOLD_WH);
  });
});

describe("the sun goes", () => {
  it("S3: clouds release the load within the hold, and it comes back after", () => {
    const house = day({
      solarW: clouds(clearDay(5000), 14, 15.5),
      loads: [PUMP],
      priority: PUMP_FIRST,
    });
    const [before, after] = house.runs("pump");
    expect(before.toH).toBeGreaterThan(14);
    expect(before.toH).toBeLessThan(14 + RELEASE_H);
    expect(after.fromH).toBeGreaterThan(15.5);
    expect(after.fromH).toBeLessThan(15.5 + 2 * ENGAGE_H);
    expect(fromBattery(house, "pump")).toBeLessThan(HOLD_WH);
  });

  it.each([
    ["above", PUMP_FIRST],
    ["below", BATTERY_FIRST],
  ])("S4: %s the battery, nothing runs in the evening and at night", (_side, priority) => {
    const house = day({
      baseW: (h) => BASE_W + (h > 18.5 && h < 22 ? 900 : 0),
      // It would be excused all evening long, on the battery.
      loads: [{ ...PUMP, toleratedImportW: 2500 }],
      priority,
    });
    expect(house.runs("pump").length).toBeGreaterThan(0);
    for (const run of house.runs("pump")) {
      expect(run.fromH).toBeGreaterThan(7);
      expect(run.toH).toBeLessThan(18.6);
    }
    expect(fromBattery(house, "pump")).toBeLessThan(HOLD_WH);
  });

  it("S6: a battery charged from the grid at night is not a surplus", () => {
    const house = day({
      solarW: clearDay(3000),
      loads: [PUMP],
      priority: PUMP_FIRST,
      battery: { ...BATTERY, gridCharge: { fromH: 1, toH: 5, watts: 2500 } },
    });
    expect(house.truthTotal().gridToBattery).toBeGreaterThan(8000);
    for (const run of house.runs("pump")) expect(run.fromH).toBeGreaterThan(8);
  });

  it("S10: a full battery exports, an empty one imports, and both are seen as such", () => {
    const seen: { h: number; surplus: number | null }[] = [];
    const house = sim({ battery: { capacityWh: 4000, soc: 0.1 }, loads: [] });
    for (const h of [3, 13, 23.9]) {
      house.runUntil(h);
      seen.push({ h, surplus: house.arbiter.getPublicState().availableSurplusW });
    }
    house.stop();
    expect(seen[0].surplus).toBeCloseTo(-BASE_W, -1); // empty: the grid feeds the house
    expect(seen[1].surplus).toBeGreaterThan(4000); // full since the morning: exported
    expect(seen[2].surplus).toBeLessThan(-BASE_W + 20); // feeding the house, whoever does it
  });
});

describe("the battery's readings", () => {
  it.each([
    ["silent", false, 10 / 60],
    ["offline", true, 2 / 60],
  ])("S8: %s for 20 minutes: no grant without them, then back", (_how, offline, waitH) => {
    const house = sim({
      loads: [PUMP],
      priority: PUMP_FIRST,
      battery: {
        ...BATTERY,
        silent: [{ fromH: 12, toH: 12 + 20 / 60 }],
        offlineWhenSilent: offline,
      },
    });
    house.runUntil(12.3);
    expect(house.arbiter.getPublicState().state).toBe("degraded");
    house.runUntil(24).stop();
    const [before, after] = house.runs("pump");
    expect(before.toH).toBeGreaterThanOrEqual(12 + waitH);
    expect(before.toH).toBeLessThan(12 + waitH + 0.02);
    expect(after.fromH).toBeGreaterThan(12 + 20 / 60);
    expect(after.fromH).toBeLessThan(12 + 20 / 60 + ENGAGE_H);
    expect(reasons(house, "revoked")).toEqual(["battery-stale", "surplus-deficit"]);
  });

  it("S26: ten seconds offline every hour do not restart a pump", () => {
    const house = day({
      loads: [PUMP],
      priority: PUMP_FIRST,
      battery: {
        ...BATTERY,
        silent: Array.from({ length: 24 }, (_, h) => ({
          fromH: h + 0.5,
          toH: h + 0.5 + 10 / 3600,
        })),
        offlineWhenSilent: true,
      },
    });
    expect(house.runs("pump")).toHaveLength(1);
    expect(reasons(house, "revoked")).toEqual(["surplus-deficit"]);
  });

  it("S9: a plugin that stops while the battery rests leaves no load on it", () => {
    const house = day({
      loads: [PUMP],
      priority: PUMP_FIRST,
      battery: { ...BATTERY, soc: 1, silent: [{ fromH: 13, toH: 24 }] }, // full, at 0 W
    });
    const last = house.runs("pump").at(-1)!;
    expect(last.fromH).toBeLessThan(13);
    expect(last.toH).toBeLessThan(13 + SILENT_H);
    expect(reasons(house, "revoked")).toEqual(["battery-stale"]);
    expect(fromBattery(house, "pump")).toBeLessThan(20);
  });

  it("S18: a charge that stopped, reported once, starts nothing", () => {
    const house = sim({
      // The sun goes at noon, under a battery that will not discharge.
      solarW: step(8, 12, 2200),
      loads: [{ ...PUMP, watts: 1000, wants: (h) => h >= 12 }],
      priority: PUMP_FIRST,
      battery: { capacityWh: 30_000, soc: 0.1, reserve: 0.6 },
      meters: { battery: { onChange: true } },
    });
    house.runUntil(12);
    expect(house.batteryW).toBeGreaterThan(1800);
    house.runUntil(12.15); // within the freshness budget of that one report
    expect(house.arbiter.getPublicState().availableSurplusW).toBeCloseTo(-BASE_W, -1);
    house.runUntil(14).stop();
    expect(house.runs("pump")).toEqual([]);
  });

  it("S12: the same day whatever the reaction and the reporting cadence", () => {
    const combos = [
      { reactionS: 0, cadenceS: 1, offsetS: 0 },
      { reactionS: 5, cadenceS: 20, offsetS: 5 },
      { reactionS: 10, cadenceS: 60, offsetS: 25 },
    ];
    const days = combos.map(({ reactionS, cadenceS, offsetS }) => {
      vi.setSystemTime(DAY);
      const house = sim({
        stepS: cadenceS === 1 ? 1 : 5,
        solarW: clouds(clearDay(5000), 12, 13),
        loads: [PUMP],
        priority: PUMP_FIRST,
        battery: { ...BATTERY, reactionS },
        meters: { grid: { cadenceS }, battery: { cadenceS, offsetS } },
      }).runUntil(14);
      house.stop();
      return house.runs("pump");
    });
    for (const runs of days) {
      expect(runs).toHaveLength(2); // before and after the clouds: no flapping
      expect(Math.abs(runs[0].fromH - days[0][0].fromH)).toBeLessThan(ENGAGE_H);
      expect(Math.abs(runs[0].toH! - days[0][0].toH!)).toBeLessThan(RELEASE_H);
      expect(Math.abs(runs[1].fromH - days[0][1].fromH)).toBeLessThan(ENGAGE_H);
    }
    // Three days, one of them second by second: past 5 s on a loaded CI runner.
  }, 30_000);
});

describe("a battery read with the wrong sign", () => {
  it("S27: never keeps a load on the battery at night, and says why", () => {
    const house = sim({
      loads: [PUMP],
      priority: PUMP_FIRST,
      baseW: () => 500,
      battery: { capacityWh: 14_400, soc: 0.9 },
      meters: { battery: { gain: -1 } },
    });
    house.runUntil(23);
    expect(house.runs("pump").length).toBeGreaterThan(0); // on a real export
    expect(house.arbiter.getPublicState()).toMatchObject({
      state: "degraded",
      battery: { fresh: false, contradicted: true },
    });
    house.runUntil(30).stop();
    // 11 kWh without the check: the evening's discharge read as a surplus.
    expect(fromBattery(house, "pump")).toBeLessThan(1200);
    expect(reasons(house, "revoked")).toEqual(["battery-contradicted"]);
    expect(house.runs("pump").at(-1)!.toH).toBeLessThan(20);
  });
});

describe("a battery whose plugin repeats an old power", () => {
  const LARGE = { capacityWh: 30_000, soc: 0.3 };
  const NIGHT = 20.5;
  const frozenFrom = (fromH: number, toH = 48) => ({ frozen: [{ fromH, toH }] });

  it("S20: a frozen charge starts nothing after sunset, and stops what runs", () => {
    const late: SimLoadOptions = { ...HEATER, needWh: undefined, wants: (h) => h >= NIGHT };
    const house = day({
      loads: [PUMP, late],
      priority: ["pump", "heater", "battery"],
      battery: LARGE,
      meters: { battery: frozenFrom(12) },
    });
    expect(reasons(house, "revoked")).toContain("battery-contradicted");
    expect(house.runs("pump").at(-1)!.toH).toBeLessThan(NIGHT);
    expect(house.runs("heater")).toEqual([]);
    expect(house.arbiter.getPublicState()).toMatchObject({
      state: "degraded",
      battery: { fresh: false },
    });
  });

  it("S21: a frozen rest at 0 W does not keep a load on the battery all night", () => {
    const house = day({
      loads: [PUMP],
      priority: PUMP_FIRST,
      battery: { ...LARGE, soc: 1 },
      meters: { battery: frozenFrom(13) },
    });
    // The sun goes under the pump at about 18:00, and is gone at 20:45.
    expect(house.runs("pump").at(-1)!.toH).toBeLessThan(21);
    expect(reasons(house, "revoked").at(-1)).toBe("battery-contradicted");
  });

  it("S22: panels frozen by the same cloud vouch for nothing", () => {
    const house = day({
      loads: [PUMP],
      priority: PUMP_FIRST,
      battery: LARGE,
      meters: { battery: frozenFrom(17), solar: frozenFrom(17) },
    });
    expect(house.runs("pump").at(-1)!.toH).toBeGreaterThan(17.9);
    expect(house.runs("pump").at(-1)!.toH).toBeLessThan(18 + REFUSED_H);
  });

  it("S23: once refused, it is not trusted again before it moves", () => {
    const house = sim({
      loads: [PUMP],
      priority: PUMP_FIRST,
      battery: LARGE,
      meters: { battery: frozenFrom(17, 38) }, // until 14:00 the next day
    });
    house.runUntil(24);
    const evening = house.runs("pump").length;
    house.runUntil(38); // hours of sun, under which the frozen charge is possible
    expect(house.runs("pump")).toHaveLength(evening);
    house.runUntil(39).stop();
    expect(house.runs("pump")).toHaveLength(evening + 1);
    expect(house.runs("pump").at(-1)!.fromH).toBeLessThan(38 + REFUSED_H + ENGAGE_H);
  });

  it("S24: a battery at its charge limit repeats one value for hours, and is believed", () => {
    const house = day({
      solarW: clearDay(9000),
      loads: [PUMP],
      priority: PUMP_FIRST,
      battery: { capacityWh: 40_000, soc: 0.1, maxChargeW: 2000 },
      // The worst the meters can disagree.
      meters: { battery: { gain: 1.05 }, solar: { gain: 0.95 } },
    });
    expect(reasons(house, "revoked")).toEqual(["surplus-deficit"]);
  });

  it("S25: broken clouds under a production meter read every five minutes accuse nobody", () => {
    const sun = clearDay(5000);
    const house = day({
      solarW: (h) => sun(h) * (Math.floor(h * 15) % 2 === 0 ? 1 : 0.2), // 4 minutes each
      loads: [PUMP],
      priority: PUMP_FIRST,
      battery: LARGE,
      meters: { solar: { cadenceS: 300 }, battery: { cadenceS: 30, offsetS: 10 } },
    });
    expect(house.runs("pump").length).toBeGreaterThan(0);
    expect(reasons(house, "revoked").filter((r) => r?.startsWith("battery"))).toEqual([]);
  });
});

describe("two loads, two sides", () => {
  it("S11: a load that stops 20 minutes late is not accused, nor another shed for it", () => {
    const house = day({
      // Declared with some room, as on a real water heater.
      loads: [{ ...PUMP, inertiaS: 1200, profile: { releaseDelayS: 1500 } }],
      priority: PUMP_FIRST,
      solarW: clouds(clearDay(5000), 14, 15.5),
    });
    expect(reasons(house, "revoked").length).toBeGreaterThan(1);
    expect(reasons(house, "revoke-not-honored")).toEqual([]);
  });

  it("S17: a battery at its maximum, one load on each side: the watts are granted once", () => {
    const house = day({
      solarW: step(10, 14, 3300),
      loads: [
        // Both ask at once, on a settled surplus: they mature in the same pass.
        { id: "above", watts: 1500, wants: (h) => h >= 11 },
        { id: "below", watts: 850, wants: (h) => h >= 11 },
      ],
      priority: ["above", "battery", "below"],
      battery: { ...BATTERY, maxChargeW: 2000 },
    });
    expect(house.runs("above")).toHaveLength(1);
    expect(house.runs("below")).toEqual([]);
  });

  it("S19: two loads below, the first one waiting: no start and stop loop", () => {
    const house = day({
      loads: [
        { id: "first", watts: 2000 },
        { id: "second", watts: 800 },
      ],
      priority: ["battery", "first", "second"],
      battery: { capacityWh: 40_000, soc: 0.1 },
    });
    expect(house.runs("first")).toEqual([]);
    expect(house.runs("second")).toHaveLength(1);
    expect(reasons(house, "revoked")).toEqual(["surplus-deficit"]);
  });
});

/**
 * S7, the known limit. A load below the battery, granted on a real export, keeps
 * running while the sun drops, as long as the battery still charges. A battery
 * that would not have filled that day ends lower than its rank suggests. The
 * figures are in docs/technical/architecture/surplus-arbiter.md; the test holds
 * their order of magnitude, so that a change of rule shows.
 */
describe("S7: what a load below takes from the battery's charge", () => {
  const stored = (loads: SimLoadOptions[], capacityWh: number, soc: number) => {
    vi.setSystemTime(DAY);
    let topPct = 0;
    const house = sim({
      solarW: clearDay(6000),
      loads,
      priority: ["battery", ...loads.map((l) => l.id)],
      battery: { capacityWh, soc },
    });
    house.runUntil(21, () => (topPct = Math.max(topPct, house.levelPct))).stop();
    return { kWh: (topPct * capacityWh) / 100_000, house };
  };

  it.each([
    ["a 2 kW pump", PUMP, 3.8],
    ["a car", CAR, 5.5],
  ])("%s, on a battery too large to fill", (_name, load, lossKWh) => {
    const alone = stored([], 60_000, 0.1);
    const shared = stored([load], 60_000, 0.1);
    expect(alone.kWh - shared.kWh).toBeCloseTo(lossKWh, 0);
    expect(fromBattery(shared.house, load.id)).toBeLessThan(HOLD_WH);
  });

  it("nothing, on a battery that fills", () => {
    expect(stored([PUMP], 14_400, 0.2).kWh).toBeCloseTo(14.4, 1);
  });
});

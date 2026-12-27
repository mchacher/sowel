import { describe, expect, it } from "vitest";
import type { EnergyPoint, EnergyTotals } from "../../types";
import { displayedProductionTotalWh, hasProductionSplit, sunTotals } from "./productionTotal";

function totals(partial: Partial<EnergyTotals>): EnergyTotals {
  return {
    total_consumption: 0,
    total_hp: 0,
    total_hc: 0,
    total_production: 0,
    total_autoconso: 0,
    total_injection: 0,
    ...partial,
  };
}

describe("displayedProductionTotalWh", () => {
  it("returns autoconso + injection", () => {
    expect(
      displayedProductionTotalWh(totals({ total_autoconso: 13_600, total_injection: 2_480 })),
    ).toBe(16_080);
  });

  it("ignores total_production from the raw inverter series", () => {
    // Real-world case from the bug report: solar meter measured 15.01 kWh
    // but autoconso + injection on the grid meter side sums to 16.08 kWh
    // because of per-minute clamping when injection > solar. The label
    // must match the stacked bars, not the raw inverter total.
    const t = totals({
      total_production: 15_010,
      total_autoconso: 13_600,
      total_injection: 2_480,
    });
    expect(displayedProductionTotalWh(t)).toBe(16_080);
  });

  it("returns 0 when both components are 0", () => {
    expect(displayedProductionTotalWh(totals({}))).toBe(0);
  });

  it("falls back to the raw production when there is no split at all", () => {
    // No grid meter (or a grid stream that never paired): the chart plots the
    // raw `prod` series, so the label has to follow it instead of reading 0.
    expect(displayedProductionTotalWh(totals({ total_production: 5_120 }))).toBe(5_120);
  });
});

describe("hasProductionSplit", () => {
  it("is true as soon as one side of the split is non-zero", () => {
    expect(hasProductionSplit(totals({ total_autoconso: 100 }))).toBe(true);
    expect(hasProductionSplit(totals({ total_injection: 70 }))).toBe(true);
  });

  it("is false when production is measured but never split", () => {
    expect(hasProductionSplit(totals({ total_production: 5_120 }))).toBe(false);
  });
});

describe("sunTotals, with a home battery (spec 258)", () => {
  const p = (over: Partial<EnergyPoint>) =>
    ({ hp: 0, hc: 0, prod: 0, autoconso: 0, injection: 0, ...over }) as EnergyPoint;
  const measured = { grid_hp: 0, grid_hc: 0, battery_charged: 0, battery_from_grid: 0 };
  const night = p({ ...measured, battery_charged: 2400, battery_from_grid: 2300 });
  const noon = p({ ...measured, prod: 6000, autoconso: 800, battery_charged: 5000 });
  const evening = p({ ...measured, injection: 3000 });
  const DAY = totals({ total_production: 6000, total_autoconso: 800, total_injection: 3000 });
  const total = (points: EnergyPoint[], t: EnergyTotals) => {
    const sun = sunTotals(points, t);
    return displayedProductionTotalWh(sun.totals, sun.storedWh);
  };

  it("keeps the totals as they are without a battery", () => {
    const t = totals({ total_production: 5000, total_autoconso: 2000, total_injection: 3400 });
    const sun = sunTotals([p({ prod: 5000, autoconso: 2000, injection: 3300 })], t);
    expect(sun.totals).toBe(t);
    expect(sun.storedWh).toBe(0);
  });

  it("does not count twice the sun that the battery exports in the evening", () => {
    const sun = sunTotals([night, noon, evening], DAY);
    expect(sun.storedWh).toBe(5000);
    expect(sun.totals.total_injection).toBe(200);
    expect(total([night, noon, evening], DAY)).toBe(6000);
  });

  it("adds a day from before the battery at what was stored", () => {
    const before = p({ prod: 4000, autoconso: 1000, injection: 3100 });
    const t = totals({ total_production: 10_000, total_autoconso: 1800, total_injection: 6100 });
    expect(sunTotals([before, noon, evening], t).totals.total_injection).toBe(3300);
    expect(total([before, noon, evening], t)).toBe(10_100);
  });

  it("a day whose sun all went to the battery has a split", () => {
    const stored = p({ ...measured, prod: 1900, battery_charged: 1900 });
    const sun = sunTotals([stored], totals({ total_production: 1900 }));
    expect(hasProductionSplit(sun.totals, sun.storedWh)).toBe(true);
    expect(displayedProductionTotalWh(sun.totals, sun.storedWh)).toBe(1900);
  });

  it("shows no production in a home without panels whose battery exports", () => {
    expect(total([night, evening], totals({ total_injection: 3000 }))).toBe(0);
  });
});

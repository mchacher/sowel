import { describe, expect, it } from "vitest";
import type { EnergyPoint, EnergyTotals } from "../../types";
import { displayedProductionTotalWh, hasProductionSplit, storedSunWh } from "./productionTotal";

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

describe("the sun stored in a home battery (spec 258)", () => {
  const p = (over: Partial<EnergyPoint>) => ({ prod: 0, autoconso: 0, ...over }) as EnergyPoint;

  it("adds up hour by hour, a night charge left out", () => {
    const night = p({ battery_charged: 2400, battery_from_grid: 2300 });
    const noon = p({ prod: 3000, autoconso: 800, battery_charged: 1900, battery_from_grid: 0 });
    expect(storedSunWh([night, noon])).toBe(1900);
    expect(storedSunWh([p({ prod: 3000, autoconso: 800 })])).toBe(0);
  });

  it("counts in the total, and is a split of its own", () => {
    const t = totals({ total_production: 5000, total_autoconso: 2000, total_injection: 500 });
    expect(displayedProductionTotalWh(t, 1900)).toBe(4400);
    expect(hasProductionSplit(totals({ total_production: 1900 }), 1900)).toBe(true);
  });
});

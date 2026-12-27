import { describe, expect, it } from "vitest";
import { solarToBatteryWh, statedWh } from "./battery-figures";

// Spec 258: which battery figures are worth a sentence, and the sun it stored.

describe("statedWh", () => {
  it("states nothing without a battery, at zero, or for the grid it holds around zero", () => {
    expect(statedWh(undefined)).toBeNull();
    expect(statedWh(0)).toBeNull();
    expect(statedWh(40)).toBeNull();
    expect(statedWh(7000)).toBe(7000);
  });
});

describe("solarToBatteryWh", () => {
  const p = (prod: number, autoconso: number, charged?: number, fromGrid?: number) => ({
    prod,
    autoconso,
    battery_charged: charged,
    battery_from_grid: fromGrid,
  });

  it("is the charge less what the grid gave", () => {
    expect(solarToBatteryWh(p(3000, 800, 1500, 200))).toBe(1300);
    expect(solarToBatteryWh(p(3000, 800))).toBe(0);
  });

  it("draws no sun at night when the two meters disagree", () => {
    // 2 400 Wh read on the battery, 2 300 on the grid.
    expect(solarToBatteryWh(p(0, 0, 2400, 2300))).toBe(0);
  });

  it("is never negative", () => {
    expect(solarToBatteryWh(p(500, 500, 100, 130))).toBe(0);
    expect(solarToBatteryWh(p(500, 520, 100, 0))).toBe(0);
  });
});

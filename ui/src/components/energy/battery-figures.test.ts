import { describe, expect, it } from "vitest";
import type { EnergyPoint } from "../../types";
import { solarToBatteryWh, solarToGridWh, statedWh } from "./battery-figures";

// Spec 258: which battery figures are worth a sentence, and where the sun went.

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

describe("solarToGridWh", () => {
  const p = (over: Partial<EnergyPoint>) =>
    ({ hp: 0, hc: 0, prod: 0, autoconso: 0, injection: 0, ...over }) as EnergyPoint;
  const measured = { grid_hp: 0, grid_hc: 0, battery_charged: 0, battery_from_grid: 0 };

  it("is the injection as stored without a battery's figures", () => {
    // The two meters disagree: the page has always shown what was stored.
    expect(solarToGridWh(p({ prod: 3000, autoconso: 800, injection: 2350 }))).toBe(2350);
  });

  it("is the sun left by the house and the battery", () => {
    const noon = { ...measured, prod: 6000, autoconso: 1000, injection: 1300 };
    expect(solarToGridWh(p({ ...noon, battery_charged: 4000 }))).toBe(1000);
    expect(solarToGridWh(p({ ...noon, autoconso: 6100 }))).toBe(0);
    expect(solarToGridWh(p({ ...noon, battery_charged: 4999.9999 }))).toBe(0);
  });

  it("leaves out what the battery exports in the evening", () => {
    expect(solarToGridWh(p({ ...measured, injection: 3000 }))).toBe(0);
  });
});

import { describe, expect, it } from "vitest";
import {
  HOME_BATTERY_CATEGORY_ALIASES,
  isHomeBatteryDevice,
  HOME_BATTERY_MAX_W,
  isHomeBatteryReadingFresh,
} from "./home-battery-contract.js";
import { resolveHistorize } from "./history-defaults.js";

describe("home battery contract (spec 258)", () => {
  it("maps its two categories to their aliases", () => {
    expect(HOME_BATTERY_CATEGORY_ALIASES).toEqual({
      battery_power: "battery_power",
      home_battery_level: "battery_level",
    });
  });

  it("recognises a battery by its power, not by a level or a cell", () => {
    expect(isHomeBatteryDevice([{ category: "battery_power" }])).toBe(true);
    expect(isHomeBatteryDevice([{ category: "home_battery_level" }])).toBe(false);
    expect(isHomeBatteryDevice([{ category: "battery" }, { category: "power" }])).toBe(false);
  });

  it("records both by default", () => {
    expect(resolveHistorize(null, "battery_power", "battery_power")).toBe(true);
    expect(resolveHistorize(null, "battery_level", "home_battery_level")).toBe(true);
  });

  describe("freshness of the power", () => {
    const now = 1_800_000_000_000;
    const at = (value: unknown, ageMs: number | null, offline = false) =>
      isHomeBatteryReadingFresh({
        value,
        reportedAt: ageMs === null ? null : now - ageMs,
        budgetMs: 120_000,
        now,
        offline,
      });

    it("trusts a reading within its budget and doubts it after", () => {
      expect(at(-800, 119_000)).toBe(true);
      expect(at(-800, 121_000)).toBe(false);
      expect(at(-800, null)).toBe(false);
    });

    it("takes a night at 0 W without a report for silence: the plugin may be dead", () => {
      expect(at(0, 119_000)).toBe(true);
      expect(at(0, 8 * 3_600_000)).toBe(false);
      expect(at(0, null)).toBe(false);
    });

    it("refuses a power no home battery has", () => {
      expect(at(-HOME_BATTERY_MAX_W, 1000)).toBe(true);
      expect(at(1e9, 1000)).toBe(false);
      expect(at(-1e9, 1000)).toBe(false);
    });

    it("refuses a report from the future, left by a clock set back", () => {
      expect(at(3000, -5_000)).toBe(true);
      expect(at(3000, -6 * 3_600_000)).toBe(false);
    });

    it("never trusts an offline battery, nor a missing value", () => {
      expect(at(0, 1000, true)).toBe(false);
      expect(at(null, 1000)).toBe(false);
      expect(at(Number.NaN, 1000)).toBe(false);
    });
  });
});

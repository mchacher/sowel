import { describe, expect, it } from "vitest";
import {
  HOME_BATTERY_CATEGORY_ALIASES,
  homeBatteryPowerDevice,
  homeBatteryValue,
  isHomeBatteryDevice,
  HOME_BATTERY_MAX_W,
  homeBatteryActivity,
  homeBatteryCells,
  isHomeBatteryReadingFresh,
  readHomeBattery,
} from "./home-battery-contract.js";
import { resolveHistorize } from "./history-defaults.js";

describe("home battery contract (spec 258)", () => {
  it("maps its categories, and a meter's power, to their aliases", () => {
    expect(HOME_BATTERY_CATEGORY_ALIASES).toEqual({
      battery_power: "battery_power",
      power: "battery_power",
      battery_level: "battery_level",
      battery_setpoint: "battery_setpoint",
      set_battery_power: "battery_setpoint",
    });
  });

  it("recognises a battery by its power, not by a level or a cell", () => {
    expect(isHomeBatteryDevice([{ category: "battery_power" }])).toBe(true);
    expect(isHomeBatteryDevice([{ category: "battery_level" }])).toBe(false);
    expect(isHomeBatteryDevice([{ category: "battery" }, { category: "power" }])).toBe(false);
  });

  it("reads the power of the meter the user added, else the battery's own", () => {
    const own = { data: [{ category: "battery_power", type: "number" }] };
    const meter = { data: [{ category: "power", type: "number" }] };
    const level = { data: [{ category: "battery_level", type: "number" }] };
    const plug = { data: [{ category: "power", type: "boolean" }] };
    expect(homeBatteryPowerDevice([level, own, meter])).toBe(meter);
    expect(homeBatteryPowerDevice([level, own])).toBe(own);
    expect(homeBatteryPowerDevice([level, plug])).toBeNull();
  });

  it("turns the power of a reversed battery, and nothing else", () => {
    const battery = { type: "home_battery", invertDirection: true };
    expect(homeBatteryValue(battery, "battery_power", 1900)).toBe(-1900);
    expect(homeBatteryValue(battery, "battery_power", 0)).toBe(0);
    expect(homeBatteryValue(battery, "battery_power", null)).toBeNull();
    expect(homeBatteryValue(battery, "battery_level", 60)).toBe(60);
    expect(homeBatteryValue({ ...battery, invertDirection: false }, "battery_power", 1900)).toBe(
      1900,
    );
    // The same column turns a shutter's orders: its readings stay as they are.
    expect(homeBatteryValue({ ...battery, type: "shutter" }, "battery_power", 1900)).toBe(1900);
  });

  it("records both by default", () => {
    expect(resolveHistorize(null, "battery_power", "battery_power")).toBe(true);
    expect(resolveHistorize(null, "battery_level", "battery_level")).toBe(true);
  });

  it("finds the lowest and highest cell by category, and leaves out a glitch (spec 275)", () => {
    const at = "2026-12-30T20:00:00Z";
    const cell = (value: unknown, more = {}) => ({
      category: "battery_cell_voltage",
      value,
      lastUpdated: at,
      ...more,
    });
    const late = "2026-12-30T20:00:10Z";
    expect(homeBatteryCells([cell(3.23), cell(3.19, { lastUpdated: late }), cell(3.25)])).toEqual({
      minV: 3.19,
      maxV: 3.25,
      at: Date.parse(late),
    });
    expect(homeBatteryCells([cell(0), cell(312), cell(null), cell("3.2")])).toBeNull();
    expect(homeBatteryCells([cell(3.2, { deviceOffline: true })])).toBeNull();
    expect(homeBatteryCells([cell(3.2, { lastUpdated: null })])).toBeNull();
    expect(homeBatteryCells([cell(48, { category: "voltage" })])).toBeNull();
    expect(resolveHistorize(null, "cell_voltage_min", "battery_cell_voltage")).toBe(true);
  });

  it("is at rest under 5 W", () => {
    expect([-5, -4.9, 0, 4.9, 5].map(homeBatteryActivity)).toEqual([
      "discharging",
      "idle",
      "idle",
      "idle",
      "charging",
    ]);
  });

  describe("reading an equipment", () => {
    const at = "2026-06-18T10:00:00Z";
    const now = Date.parse(at) + 60_000;
    const read = (power: unknown, level: unknown, status = "online") => {
      const of = (alias: string, category: string, value: unknown) => ({
        alias,
        category,
        value,
        lastUpdated: at,
        lastChanged: "2026-06-18 09:00:00Z",
      });
      const dataBindings = [of("p_dc", "battery_power", power), of("soc", "battery_level", level)];
      return readHomeBattery({ status, dataBindings }, now);
    };

    it("finds the points by category, whatever their alias", () => {
      expect(read(-800, 42)).toEqual({
        alias: "p_dc",
        powerW: -800,
        level: 42,
        reportedAt: Date.parse(at),
        changedAt: Date.parse(at) - 3_600_000,
        offline: false,
        contradicted: false,
        fresh: true,
      });
      expect(read(-800, 42, "offline")).toMatchObject({ offline: true, fresh: false });
    });

    it("judges each reading by its own device", () => {
      const of = (category: string, value: number, deviceOffline?: boolean) => ({
        alias: category,
        category,
        value,
        lastUpdated: at,
        deviceOffline,
      });
      const two = (meterOffline: boolean, batteryOffline: boolean) =>
        readHomeBattery(
          {
            status: "degraded",
            dataBindings: [
              of("battery_power", 900, meterOffline),
              of("battery_level", 42, batteryOffline),
            ],
          },
          now,
        );
      expect(two(true, false)).toMatchObject({ offline: true, fresh: false, level: 42 });
      expect(two(false, true)).toMatchObject({ offline: false, fresh: true, level: null });
    });

    it("tells a contradicted power from a silent one", () => {
      const power = (lastUpdated: string) =>
        readHomeBattery(
          {
            status: "online",
            dataBindings: [
              {
                alias: "p",
                category: "battery_power",
                value: 900,
                lastUpdated,
                contradicted: true,
              },
            ],
          },
          now,
        );
      expect(power(at)).toMatchObject({ contradicted: true, fresh: false, powerW: 900 });
      expect(power("2026-06-18T09:00:00Z")).toMatchObject({ contradicted: false, fresh: false });
    });

    it("lends an offline battery its last power, to a caller that asks", () => {
      const at = Date.parse("2026-06-18T10:00:00Z");
      const fresh = (ageS: number, budgetMs: number, offlineGraceMs?: number) =>
        isHomeBatteryReadingFresh({
          value: 900,
          reportedAt: at,
          budgetMs,
          now: at + ageS * 1000,
          offline: true,
          offlineGraceMs,
        });
      expect(fresh(0, 600_000)).toBe(false);
      expect(fresh(120, 600_000, 120_000)).toBe(true);
      expect(fresh(121, 600_000, 120_000)).toBe(false);
      expect(fresh(61, 60_000, 120_000)).toBe(false);
    });

    it("holds the level to 0..100, and leaves out what is not a number", () => {
      expect([250, -5, "50", null, NaN].map((level) => read(0, level).level)).toEqual([
        100,
        0,
        null,
        null,
        null,
      ]);
      expect(read(1e9, 50)).toMatchObject({ powerW: null, fresh: false });
    });

    it("reads nothing from an equipment that is gone", () => {
      expect(readHomeBattery(null, now)).toMatchObject({ alias: null, powerW: null, fresh: false });
    });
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

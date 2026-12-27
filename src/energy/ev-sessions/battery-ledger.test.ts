import { describe, expect, it } from "vitest";
import { BatteryLedger } from "./battery-ledger.js";

// Spec 258, FR7: what the house took from the grid and from the battery.

const T0 = Date.UTC(2026, 10, 1, 19, 0, 0);
const MIN = 60_000;
const none = () => 0;

/** `minutes` of constant flows (W); the battery is not read when null. */
function house(minutes: number, w: { grid: number; solar: number; battery: number | null }) {
  const l = new BatteryLedger();
  l.batteryAdded(0);
  for (let m = 0; m < minutes; m++) {
    if (w.battery !== null) l.batteryMinute(T0 + m * MIN, w.battery / 60, MIN);
    l.gridTick(T0 + (m + 1) * MIN, w.grid / 60);
    l.solarTick("pv", T0 + (m + 1) * MIN, w.solar / 60);
  }
  return l;
}

describe("BatteryLedger", () => {
  it("leaves out of the grid's share the import that charges the battery", () => {
    const taken = house(60, { grid: 4000, solar: 3000, battery: 3000 }).takenBetween(
      T0,
      T0 + 60 * MIN,
      none,
    );
    expect(taken.gridWh).toBeCloseTo(1000, 6);
    expect(taken.batteryWh).toBe(0);
  });

  it("reads a discharge as the battery's share, part of a minute included", () => {
    const l = house(60, { grid: 500, solar: 0, battery: -3000 });
    expect(l.takenBetween(T0, T0 + 60 * MIN, none).batteryWh).toBeCloseTo(3000, 6);
    const part = l.takenBetween(T0 + MIN / 2, T0 + 2 * MIN, none);
    expect(part.batteryWh).toBeCloseTo((3000 / 60) * 1.5, 6);
    expect(part.gridWh).toBeCloseTo((500 / 60) * 1.5, 6);
  });

  it("without a reading, takes from the battery only what nothing else explains", () => {
    const drew = (w: number) => (a: number, b: number) => (w * (b - a)) / 3_600_000;
    const hour = [T0, T0 + 60 * MIN] as const;
    const night = house(60, { grid: 500, solar: 0, battery: null });
    expect(night.takenBetween(...hour, drew(3000)).batteryWh).toBeCloseTo(2500, 6);
    const day = house(60, { grid: 0, solar: 4000, battery: null });
    expect(day.takenBetween(...hour, drew(3000)).batteryWh).toBe(0);
    const charging = house(60, { grid: 6000, solar: 0, battery: null });
    expect(charging.takenBetween(...hour, drew(3000))).toMatchObject({ batteryWh: 0 });
  });

  it("concerns only the time the home had a battery", () => {
    const l = new BatteryLedger();
    expect(l.concerns(T0, T0 + MIN)).toBe(false);
    l.batteryAdded(T0 + 5 * MIN);
    expect(l.concerns(T0, T0 + 5 * MIN)).toBe(false);
    expect(l.concerns(T0, T0 + 6 * MIN)).toBe(true);
    // Before that, a minute without a reading is a home without a battery.
    l.gridTick(T0 + MIN, 0);
    expect(l.takenBetween(T0, T0 + MIN, () => 50).batteryWh).toBe(0);
    // Removed: its minutes still count, the next ones do not.
    l.batteryMinute(T0 + 6 * MIN, -10, MIN);
    l.batteryRemoved(T0 + 7 * MIN);
    expect(l.concerns(T0 + 6 * MIN, T0 + 7 * MIN)).toBe(true);
    expect(l.concerns(T0 + 7 * MIN, T0 + 8 * MIN)).toBe(false);
    l.prune(T0 + 7 * MIN);
    expect(l.concerns(T0, T0 + 7 * MIN)).toBe(false);
    expect(l.size).toBe(0);
  });

  it("reads the part of a minute the battery did not report from what the car drew", () => {
    // 4 kW from the battery, reported for 20 s of the minute only.
    const l = new BatteryLedger();
    l.batteryAdded(0);
    l.gridTick(T0 + MIN, 0);
    l.batteryMinute(T0, -4000 / 180, MIN / 3);
    const drawn = (a: number, b: number) => (3000 * (b - a)) / 3_600_000;
    expect(l.takenBetween(T0, T0 + MIN, drawn).batteryWh).toBeCloseTo(50, 6);
    // Declared 40 s into the minute: those 20 s are all there was to report.
    const late = new BatteryLedger();
    late.batteryAdded(T0 + (2 * MIN) / 3);
    late.gridTick(T0 + MIN, 0);
    late.batteryMinute(T0, -4000 / 180, MIN / 3);
    expect(late.takenBetween(T0, T0 + MIN, drawn).batteryWh).toBeCloseTo(4000 / 180, 6);
  });

  it("spreads each solar meter over its own time", () => {
    const l = new BatteryLedger();
    l.batteryAdded(0);
    l.solarTick("pv", T0, 0);
    l.solarTick("pool", T0 + 5 * MIN - 1000, 10);
    l.solarTick("pv", T0 + 5 * MIN, 250); // the last five minutes, not the last second
    l.gridTick(T0 + MIN, 0);
    // The car drew 50 Wh in the first minute, all explained by the sun.
    expect(l.takenBetween(T0, T0 + MIN, () => 50).batteryWh).toBe(0);
  });
});

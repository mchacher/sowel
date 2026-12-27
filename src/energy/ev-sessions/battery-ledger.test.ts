import { describe, expect, it } from "vitest";
import { BatteryLedger } from "./battery-ledger.js";

// Spec 258, FR7: what the house took from the grid and from the battery.

const T0 = Date.UTC(2026, 10, 1, 19, 0, 0);
const MIN = 60_000;
const none = () => 0;

/** `minutes` of constant flows (W); the battery is not read when null. */
function house(minutes: number, w: { grid: number; solar: number; battery: number | null }) {
  const l = new BatteryLedger();
  l.setBatterySince(0);
  for (let m = 0; m < minutes; m++) {
    if (w.battery !== null) l.batteryMinute(T0 + m * MIN, w.battery / 60);
    l.gridTick(T0 + (m + 1) * MIN, w.grid / 60);
    l.solarTick(T0 + (m + 1) * MIN, w.solar / 60);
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
    l.setBatterySince(T0 + 5 * MIN);
    expect(l.concerns(T0, T0 + 5 * MIN)).toBe(false);
    expect(l.concerns(T0, T0 + 6 * MIN)).toBe(true);
    // Before that, a minute without a reading is a home without a battery.
    l.gridTick(T0 + MIN, 0);
    expect(l.takenBetween(T0, T0 + MIN, () => 50).batteryWh).toBe(0);
    // Removed: its minutes still count, the next ones do not.
    l.batteryMinute(T0 + 6 * MIN, -10);
    l.setBatterySince(null);
    expect(l.concerns(T0 + 6 * MIN, T0 + 7 * MIN)).toBe(true);
    expect(l.concerns(T0 + 7 * MIN, T0 + 8 * MIN)).toBe(false);
    l.prune(T0 + 7 * MIN);
    expect(l.concerns(T0, T0 + 7 * MIN)).toBe(false);
  });
});

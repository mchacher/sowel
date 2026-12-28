import { describe, expect, it } from "vitest";
import {
  BatteryPlausibility,
  isImpossibleBatteryPower,
  type HouseReadings,
} from "./battery-plausibility.js";

const HOUR = 3_600_000;
const impossible = (r: Partial<HouseReadings>) =>
  isImpossibleBatteryPower({
    batteryW: 0,
    gridW: 0,
    solarW: 0,
    loadW: 0,
    unchangedMs: 0,
    ...r,
  });

describe("isImpossibleBatteryPower", () => {
  it("needs a source for the charge: the sun or an import", () => {
    expect(impossible({ batteryW: 2285 })).toBe(true);
    expect(impossible({ batteryW: 2285, solarW: 2600, gridW: -20 })).toBe(false);
    expect(impossible({ batteryW: 2285, gridW: 2600 })).toBe(false); // off-peak charge
    expect(impossible({ batteryW: 2285, gridW: -2600 })).toBe(true);
  });

  it("allows what the meters disagree by", () => {
    // 9 000 W of sun read 5 % low, a charge read 5 % high, the house at 100 W.
    expect(impossible({ batteryW: 8900 * 1.05, solarW: 9000 * 0.95 })).toBe(false);
    expect(impossible({ batteryW: 150 })).toBe(false);
  });

  it("needs a source for a load at night, whatever the battery says", () => {
    expect(impossible({ loadW: 2000 })).toBe(true);
    expect(impossible({ loadW: 2000, batteryW: -2300 })).toBe(false);
    expect(impossible({ loadW: 2000, gridW: 2300 })).toBe(false);
    // By day some of the sun may have no meter.
    expect(impossible({ loadW: 2000, solarW: 1000 })).toBe(false);
  });

  it("never doubts a discharge", () => {
    expect(impossible({ batteryW: -3000 })).toBe(false);
    expect(impossible({ batteryW: -3000, solarW: 5000, gridW: -5000 })).toBe(false);
  });

  it("without the sun, looks at a power that has not moved for an hour", () => {
    const blind = { solarW: null, batteryW: 2285 };
    expect(impossible({ ...blind, unchangedMs: HOUR })).toBe(false);
    expect(impossible({ ...blind, unchangedMs: HOUR + 1 })).toBe(true);
    expect(impossible({ ...blind, unchangedMs: null })).toBe(false);
    expect(impossible({ ...blind, batteryW: 0, unchangedMs: 9 * HOUR })).toBe(false);
    // Charged from the grid at one value, or helping a house that needs more.
    expect(impossible({ ...blind, gridW: 2600, unchangedMs: 4 * HOUR })).toBe(false);
    const helping = { solarW: null, batteryW: -3000, gridW: 4000, loadW: 7000 };
    expect(impossible({ ...helping, unchangedMs: 4 * HOUR })).toBe(false);
    // With the sun it is a battery at its charge limit.
    expect(impossible({ ...blind, solarW: 4000, unchangedMs: 5 * HOUR })).toBe(false);
  });
});

describe("BatteryPlausibility", () => {
  const S = 1000;
  /** Every meter reports each second, unless told otherwise. */
  const feed = (
    p: BatteryPlausibility,
    bad: boolean,
    fromS: number,
    toS: number,
    o: { oldestS?: number; changedS?: number } = {},
  ) => {
    for (let s = fromS; s <= toS; s++) {
      p.update(bad, {
        now: s * S,
        oldestReportAt: (o.oldestS ?? s) * S,
        changedAt: (o.changedS ?? s) * S,
      });
    }
  };

  it("refuses after two minutes in a row, not before", () => {
    const p = new BatteryPlausibility();
    feed(p, true, 0, 119);
    expect(p.refused).toBe(false);
    feed(p, false, 120, 120);
    feed(p, true, 121, 240);
    expect(p.refused).toBe(false);
    feed(p, true, 241, 241);
    expect(p.refused).toBe(true);
  });

  it("waits for a report of every meter past those two minutes", () => {
    const p = new BatteryPlausibility();
    feed(p, true, 0, 280, { oldestS: 60 });
    expect(p.refused).toBe(false);
    feed(p, true, 281, 281, { oldestS: 281 });
    expect(p.refused).toBe(true);
  });

  it("trusts again only a power that moved, and after two minutes", () => {
    const p = new BatteryPlausibility();
    feed(p, true, 0, 120);
    feed(p, false, 121, 9000, { changedS: 50 });
    expect(p.refused).toBe(true);
    feed(p, false, 9001, 9120);
    expect(p.refused).toBe(true);
    feed(p, false, 9121, 9121);
    expect(p.refused).toBe(false);
  });

  it("counts nothing through a silence", () => {
    const p = new BatteryPlausibility();
    feed(p, true, 0, 100);
    p.pause();
    feed(p, true, 200, 300);
    expect(p.refused).toBe(false);
  });
});

import { describe, it, expect } from "vitest";
import { describeInstallation } from "./installation.js";
import { clearSkyPeakW } from "./pv/clear-sky-peak.js";
import type { Equipment, SolarPlane } from "../shared/types.js";

// Spec 274 — the figures an energy display scales itself on.
const PARIS = { latitude: 48.85, longitude: 2.35 };
const plane = (azimuthDeg: number, peakWc: number, tiltDeg = 35): SolarPlane => ({
  tiltDeg,
  azimuthDeg,
  peakWc,
});
const meter = (planes?: SolarPlane[], enabled = true) =>
  ({
    type: "energy_production_meter",
    enabled,
    ...(planes ? { solarProfile: { planes } } : {}),
  }) as Pick<Equipment, "type" | "enabled" | "solarProfile">;
const SOUTH = plane(180, 4000);

describe("describeInstallation", () => {
  it("gives the contract, the rated power and what the panels really reach", () => {
    expect(describeInstallation({ kva: 9 }, [meter([SOUTH])], PARIS)).toEqual({
      subscribedKva: 9,
      solarPeakWc: 4000,
      solarMaxW: 3800,
    });
  });

  it("adds the planes and the meters", () => {
    const r = describeInstallation(
      { kva: null },
      [meter([plane(180, 1000), plane(180, 1500)]), meter([plane(180, 500)])],
      PARIS,
    );
    expect(r.subscribedKva).toBeNull();
    expect(r.solarPeakWc).toBe(3000);
    expect(r.solarMaxW).toBe(2800);
  });

  it("says nothing of the sun rather than a part of it", () => {
    const unknown = { subscribedKva: 9, solarPeakWc: null, solarMaxW: null };
    const battery = { type: "home_battery", enabled: true } as const;
    for (const [name, equipments] of [
      ["no meter", [battery]],
      ["a meter without a profile", [meter()]],
      ["an empty profile", [meter([])]],
      ["a broken profile", [meter([plane(180, -5)])]],
      ["one of two without", [meter([SOUTH]), meter()]],
    ] as const) {
      expect(describeInstallation({ kva: 9 }, equipments, PARIS), name).toEqual(unknown);
    }
  });

  it("ignores a disabled meter", () => {
    const r = describeInstallation({ kva: 9 }, [meter([SOUTH]), meter(undefined, false)], PARIS);
    expect(r.solarPeakWc).toBe(4000);
    expect(describeInstallation({ kva: 9 }, [meter([SOUTH], false)], PARIS).solarMaxW).toBeNull();
  });
});

describe("clearSkyPeakW", () => {
  it("agrees with the reference house, measured on clear days", () => {
    // 4 kWc: 3.73 to 3.81 kW. The 3 kWc of before: 2.80 to 2.87 kW.
    const four = clearSkyPeakW([SOUTH], PARIS);
    expect(four).toBeGreaterThan(3700);
    expect(four).toBeLessThan(3850);
    const three = clearSkyPeakW([plane(180, 3000)], PARIS);
    expect(three).toBeGreaterThan(2780);
    expect(three).toBeLessThan(2890);
  });

  it("does not add up planes that never face the sun together", () => {
    const eastWest = clearSkyPeakW([plane(90, 2000), plane(270, 2000)], PARIS);
    expect(eastWest).toBeGreaterThan(2700);
    expect(eastWest).toBeLessThan(3100);
  });

  it("never exceeds the rated power, even near the equator or the pole", () => {
    for (const latitude of [-60, 0, 25, 70]) {
      const w = clearSkyPeakW([plane(180, 4000, 0)], { latitude, longitude: 0 });
      expect(w, String(latitude)).toBeGreaterThan(0);
      expect(w, String(latitude)).toBeLessThanOrEqual(3800);
    }
  });

  it("only applies the yield without a location, and gives 0 without panels", () => {
    expect(clearSkyPeakW([SOUTH], null)).toBeCloseTo(3800);
    expect(clearSkyPeakW([], PARIS)).toBe(0);
  });
});

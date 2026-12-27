import { describe, expect, it } from "vitest";
import { splitHomeFlows, type HomeFlowsInput } from "./home-flows.js";

/** Seeded draws (mulberry32), so that a failure can be replayed. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CASES = 100_000;
const EPS = 1e-6;

/** First case breaking `rule`, with its seed, or null. */
function firstFailure(
  draw: (r: () => number) => HomeFlowsInput,
  rule: (i: HomeFlowsInput, f: ReturnType<typeof splitHomeFlows>) => boolean,
  seed = 258,
): { seed: number; index: number; input: HomeFlowsInput } | null {
  const r = random(seed);
  for (let index = 0; index < CASES; index++) {
    const input = draw(r);
    if (!rule(input, splitHomeFlows(input))) return { seed, index, input };
  }
  return null;
}

/** Any three readings, consistent or not. */
const anyReadings = (r: () => number): HomeFlowsInput => ({
  grid: r() * 12_000 - 6000,
  // Below zero: an inverter on standby at night.
  solar: r() < 0.3 ? -r() * 30 : r() * 6000,
  battery: r() < 0.2 ? 0 : r() * 6000 - 3000,
});

/** Three readings of one real house: grid = house + battery - solar. */
const consistent = (r: () => number): HomeFlowsInput => {
  const house = r() * 5000;
  const solar = r() < 0.3 ? 0 : r() * 6000;
  const battery = r() * 6000 - 3000;
  return { grid: house + battery - solar, solar, battery };
};

describe("splitHomeFlows (spec 258, FR2)", () => {
  it.each<[string, HomeFlowsInput, Partial<ReturnType<typeof splitHomeFlows>>]>([
    [
      "sunny: the house, then the battery, then the grid",
      { grid: -780, solar: 4215, battery: 1900 },
      { house: 1535, solarToHouse: 1535, solarToBattery: 1900, solarToGrid: 780, gridToBattery: 0 },
    ],
    [
      "evening on the battery",
      { grid: 12, solar: 185, battery: -1140 },
      { house: 1337, solarToHouse: 185, batteryToHouse: 1140, gridToHouse: 12 },
    ],
    [
      "night charge from the grid",
      { grid: 2165, solar: 0, battery: 1800 },
      { house: 365, gridToHouse: 365, gridToBattery: 1800, batteryToHouse: 0 },
    ],
    [
      "meters that disagree never bill more than was bought",
      { grid: 2300, solar: 0, battery: 2400 },
      { house: 0, gridToHouse: 0, gridToBattery: 2300 },
    ],
    [
      "battery discharging to the grid",
      { grid: -700, solar: 0, battery: -1000 },
      { house: 300, batteryToHouse: 300, solarToGrid: 0, batteryToGrid: 700, gridToHouse: 0 },
    ],
    [
      "an inverter on standby at night is not production",
      { grid: 300, solar: -20, battery: 0 },
      { house: 300, solarToHouse: 0, gridToHouse: 300 },
    ],
  ])("%s", (_name, input, expected) => {
    expect(splitHomeFlows(input)).toMatchObject(expected);
  });

  it("is never negative, whatever the readings", () => {
    expect(
      firstFailure(anyReadings, (_i, f) => Object.values(f).every((v) => v >= -EPS)),
    ).toBeNull();
  });

  it("never bills more than the import, whatever the readings", () => {
    expect(
      firstFailure(
        anyReadings,
        (i, f) => f.gridToHouse + f.gridToBattery <= Math.max(0, i.grid) + EPS,
      ),
    ).toBeNull();
  });

  it("shares the house's use between its three sources", () => {
    expect(
      firstFailure(
        anyReadings,
        (_i, f) => Math.abs(f.solarToHouse + f.batteryToHouse + f.gridToHouse - f.house) < EPS,
      ),
    ).toBeNull();
  });

  it("accounts for the whole import and the whole production when the readings agree", () => {
    expect(
      firstFailure(consistent, (i, f) => {
        const importOk = Math.abs(f.gridToHouse + f.gridToBattery - Math.max(0, i.grid)) < EPS;
        const solarOk = Math.abs(f.solarToHouse + f.solarToBattery + f.solarToGrid - i.solar) < EPS;
        const batteryOk =
          Math.abs(f.batteryToHouse + f.batteryToGrid - Math.max(0, -i.battery)) < EPS;
        return importOk && solarOk && batteryOk;
      }),
    ).toBeNull();
  });

  it("is today's formula exactly without a battery", () => {
    expect(
      firstFailure(
        (r) => ({ ...anyReadings(r), battery: 0 }),
        (i, f) => {
          const injection = Math.max(0, -i.grid);
          const autoconso = Math.max(0, i.solar - injection);
          return (
            Math.abs(f.house - (Math.max(0, i.grid) + autoconso)) < EPS &&
            Math.abs(f.solarToHouse - autoconso) < EPS &&
            f.gridToBattery < EPS &&
            f.solarToGrid === injection &&
            f.batteryToGrid === 0 &&
            f.batteryToHouse === 0
          );
        },
      ),
    ).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import type { EnergyPoint } from "../../types";
import { addPoint, barFigures, emptyBar, pricedPoints, stackParts } from "./consumption-bars";

// Spec 258: a Consumption bar with a home battery, and the same without one.

function point(over: Partial<EnergyPoint> = {}): EnergyPoint {
  return {
    time: "2026-06-18T00:00:00Z",
    hp: 0,
    hc: 0,
    prod: 0,
    autoconso: 0,
    injection: 0,
    cost_hp: 0,
    cost_hc: 0,
    cost_total: 0,
    ...over,
  };
}
const bar = (...points: EnergyPoint[]) => {
  const totals = emptyBar();
  for (const p of points) addPoint(totals, p);
  return barFigures(totals);
};
const battery = (over: Partial<EnergyPoint>) =>
  point({
    battery_to_house: 0,
    battery_charged: 0,
    battery_from_grid_hp: 0,
    battery_from_grid_hc: 0,
    ...over,
    battery_from_grid: (over.battery_from_grid_hp ?? 0) + (over.battery_from_grid_hc ?? 0),
  });

/** A day: 10 kWh used at peak, 5 off-peak, 4 from the sun, 6 from the battery. */
const DAY = battery({
  hp: 10_000,
  hc: 5000,
  autoconso: 4000,
  battery_to_house: 6000,
  grid_hp: 500,
  grid_hc: 4500,
});

describe("barFigures", () => {
  it("without a battery, takes the sun from each tariff in proportion", () => {
    const b = bar(point({ hp: 6000, hc: 2000, autoconso: 4000, cost_hp: 1.2, cost_hc: 0.3 }));
    expect(b).toEqual({
      hp: 6,
      hc: 2,
      autoconso: 4,
      battery: 0,
      houseFromGridHp: 3,
      houseFromGridHc: 1,
      cost_hp: 1.2,
      cost_hc: 0.3,
    });
  });

  it("with a battery, shows what was measured at each tariff", () => {
    const b = bar(DAY);
    // In proportion it would read 3.3 kWh at peak: 0.5 was bought.
    expect(b.houseFromGridHp).toBeCloseTo(0.5);
    expect(b.houseFromGridHc).toBeCloseTo(4.5);
    expect(b.autoconso).toBeCloseTo(4);
    expect(b.battery).toBeCloseTo(6);
  });

  it("keeps the bar at what the house used", () => {
    expect(bar(DAY)).toMatchObject({ hp: 10, hc: 5 });
  });

  it("leaves out of the bar what charged the battery from the grid", () => {
    const b = bar(
      battery({
        hc: 1000,
        battery_charged: 7000,
        battery_from_grid_hc: 7000,
        grid_hp: 0,
        grid_hc: 8000,
      }),
    );
    expect(b.hp + b.hc).toBeCloseTo(1);
    expect(b.houseFromGridHc).toBeCloseTo(1);
    expect(b.houseFromGridHp).toBeCloseTo(0);
  });

  it("takes the charge off the tariff it was bought at", () => {
    const b = bar(
      battery({
        hp: 5000,
        hc: 2000,
        battery_to_house: 1000,
        battery_from_grid_hp: 2500,
        battery_from_grid_hc: 500,
        grid_hp: 6500,
        grid_hc: 2500,
      }),
    );
    expect(b.houseFromGridHp).toBeCloseTo(4);
    expect(b.houseFromGridHc).toBeCloseTo(2);
  });

  it("adds a month that starts before the battery and ends after it", () => {
    const b = bar(point({ hp: 6000, hc: 2000, autoconso: 4000 }), DAY);
    expect(b.hp + b.hc).toBeCloseTo(23);
    expect(b.battery).toBeCloseTo(6);
    expect(b.houseFromGridHp + b.houseFromGridHc + b.autoconso + b.battery).toBeCloseTo(23);
    expect(b.houseFromGridHp).toBeCloseTo(3.5);
    expect(b.houseFromGridHc).toBeCloseTo(5.5);
  });

  it("holds at zero and when the parts exceed the consumption", () => {
    expect(bar(battery({ grid_hp: 0, grid_hc: 0 }))).toMatchObject({ hp: 0, hc: 0, battery: 0 });
    const skew = bar(
      battery({ hp: 1000, autoconso: 700, battery_to_house: 600, grid_hp: 0, grid_hc: 0 }),
    );
    expect(skew.hp + skew.hc).toBeCloseTo(1);
    expect(skew.battery).toBeCloseTo(0.3);
    expect(skew.houseFromGridHp + skew.houseFromGridHc).toBeCloseTo(0);
  });
});

describe("stackParts", () => {
  const parts = (over: Partial<EnergyPoint>, px = 200) =>
    stackParts(bar(battery(over)), px).map((p) => [p.key, Math.round(p.height * 10) / 10, p.last]);

  it("stacks sun, battery, off-peak then peak, and rounds the top one alone", () => {
    expect(
      parts({
        hp: 2000,
        hc: 2000,
        autoconso: 1000,
        battery_to_house: 1000,
        grid_hp: 1000,
        grid_hc: 1000,
      }),
    ).toEqual([
      ["autoconso", 50, false],
      ["battery", 50, false],
      ["hc", 50, false],
      ["hp", 50, true],
    ]);
  });

  it("a part too thin to see leaves the top to the one below, which closes the bar", () => {
    // An hour on the battery: 3 Wh of 2 kWh came from the grid, 0.3 px of 200.
    const hour = { battery_to_house: 1997, grid_hp: 0, grid_hc: 3 };
    expect(parts({ hc: 2000, ...hour })).toEqual([["battery", 200, true]]);
    expect(parts({ hp: 2000, ...hour, grid_hp: 3, grid_hc: 0 })).toEqual([["battery", 200, true]]);
  });

  it("puts each part on top of the one before", () => {
    const all = stackParts(bar(DAY), 150);
    expect(all.map((p) => p.top)).toEqual([40, 100, 145, 150]);
  });

  it("draws nothing for an hour without consumption", () => {
    expect(parts({ grid_hp: 0, grid_hc: 0 })).toEqual([]);
    expect(parts({ hc: 2000, grid_hp: 0, grid_hc: 2000 }, 0)).toEqual([]);
  });
});

describe("pricedPoints", () => {
  const before = point({ hp: 4000, hc: 1000, autoconso: 2500, cost_hp: 0.8, cost_hc: 0.16 });
  const night = battery({
    hc: 500,
    battery_from_grid_hc: 6000,
    grid_hp: 0,
    grid_hc: 6500,
    cost_hc: 0.08,
    cost_grid_hp: 0,
    cost_grid_hc: 1.03,
  });

  it("returns the same points without a battery", () => {
    const points = [before];
    expect(pricedPoints(points)).toBe(points);
  });

  it("prices the import, so the bars add up to the bill", () => {
    const [a, b] = pricedPoints([before, night]);
    expect(b.cost_hc).toBe(1.03);
    // Half of the day before the battery came from the sun: half was billed.
    expect(a.cost_hp).toBeCloseTo(0.4);
    expect(a.cost_hc).toBeCloseTo(0.08);
  });
});

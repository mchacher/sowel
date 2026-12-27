/**
 * Spec 258, slice D: prices and Bilan of points that carry a home battery's
 * figures. Prices are round on purpose: 0.20 € in peak hours, 0.10 € off-peak.
 */
import { describe, expect, it } from "vitest";
import { computeBilan, gridWhOf, splitPoint, usageRows } from "./bilan.js";
import { gridSide, monthlyPricingPoints, pricePoints, priceTotals } from "./pricing.js";
import type { EnergyPoint, EnergyTotals, TariffVersion } from "../shared/types.js";

const version = (id: string, startDate: string | null, hp: number, hc: number): TariffVersion => ({
  id,
  startDate,
  prices: { hp, hc },
  fixedFeeYear: null,
  kva: null,
  origin: "manual",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});
const FLAT = [version("v", null, 0.2, 0.1)];

type Wh = Parameters<typeof pricePoints>[0][number];
const wh = (time: Date, o: Partial<Wh>): Wh => ({
  time: time.toISOString(),
  hp: 0,
  hc: 0,
  prod: 0,
  autoconso: 0,
  injection: 0,
  ...o,
});
const battery = (o: Partial<Wh>): Partial<Wh> => ({
  battery_to_house: 0,
  battery_charged: 0,
  battery_from_grid: 0,
  grid_hp: 0,
  grid_hc: 0,
  ...o,
});
const at = (d: number, h = 0) => new Date(2026, 5, d, h);

/** An evening on the battery: 3 kWh used, 1 bought. */
const EVENING = wh(at(10, 20), {
  hp: 3000,
  ...battery({ battery_to_house: 2000, grid_hp: 1000 }),
});
/** A night: 0.5 kWh used, 4 put in the battery. */
const NIGHT = wh(at(11, 2), {
  hc: 500,
  ...battery({ battery_charged: 4000, battery_from_grid: 4000, grid_hc: 4500 }),
});
/** The whole day: sun, evening and night in one point. */
const WHOLE_DAY = wh(at(10), {
  hp: 9000,
  hc: 1000,
  prod: 8000,
  autoconso: 4000,
  ...battery({
    battery_charged: 7000,
    battery_from_grid: 4000,
    battery_to_house: 5000,
    grid_hp: 500,
    grid_hc: 4500,
  }),
});
/** Half a day before the battery was declared: 2 kWh bought and not measured. */
const DECLARATION = wh(at(9), {
  hp: 6000,
  hc: 2000,
  autoconso: 3000,
  ...battery({ battery_to_house: 1000, grid_hp: 1500, grid_hc: 500 }),
});

describe("the bill with a home battery", () => {
  it("bills the measured import, at the price of its hours", () => {
    expect(gridSide(EVENING)).toEqual({ hp: 1000, hc: 0 });
    expect(gridSide(NIGHT)).toEqual({ hp: 0, hc: 4500 });
    expect(gridSide(WHOLE_DAY)).toEqual({ hp: 500, hc: 4500 });
    expect(priceTotals([EVENING, NIGHT], FLAT)).toEqual({
      cost_hp: 0.2,
      cost_hc: 0.45,
      cost_total: 0.65,
    });
  });

  it("shares what the measure does not cover in proportion, the total right", () => {
    const grid = gridSide(DECLARATION);
    // 8 used, 3 from the sun, 1 from the battery: 4 bought, 2 of them measured.
    expect(grid.hp + grid.hc).toBeCloseTo(4000, 9);
    expect(grid.hp).toBeCloseTo(1500 + 2000 * 0.75, 9);
  });

  it("never lowers a measured import, whatever the meters say", () => {
    const skewed = wh(at(10), { hp: 100, autoconso: 400, ...battery({ grid_hp: 50 }) });
    expect(gridSide(skewed)).toEqual({ hp: 50, hc: 0 });
    expect(gridSide(wh(at(10), battery({ grid_hc: 70, battery_from_grid: 90 })))).toEqual({
      hp: 0,
      hc: 70,
    });
  });

  it("prices the import of a month crossed by a price change from its days", () => {
    const versions = [...FLAT, version("next", "2026-06-11", 0.4, 0.3)];
    const month = wh(at(1), {
      hp: 3000,
      hc: 500,
      ...battery({ battery_to_house: 2000, battery_from_grid: 4000, grid_hp: 1000, grid_hc: 4500 }),
    });
    const days = [EVENING, NIGHT];
    const [p] = pricePoints([month], versions, { monthly: true, daily: days });
    expect(p).toMatchObject({ cost_grid_hp: 0.2, cost_grid_hc: 1.35 });
    expect(priceTotals(monthlyPricingPoints([month], versions, days), versions).cost_total).toBe(
      1.55,
    );
  });

  it("adds no field to a point without a battery", () => {
    const [p] = pricePoints([wh(at(10), { hp: 3000, autoconso: 1000 })], FLAT);
    expect(Object.keys(p!).filter((k) => /batter|grid/.test(k))).toEqual([]);
    const { bill, ...rest } = bilanOf([p!], 2000, 0);
    expect(bill.total).toBe(0.4);
    expect(JSON.stringify(rest)).not.toMatch(/batter/i);
  });
});

function bilanOf(points: EnergyPoint[], hp: number, hc: number, extra: Partial<EnergyTotals> = {}) {
  const totals: EnergyTotals = {
    total_consumption: hp + hc,
    total_hp: hp,
    total_hc: hc,
    total_production: 0,
    total_autoconso: points.reduce((s, p) => s + p.autoconso, 0),
    total_injection: 0,
    ...priceTotals(points, FLAT),
    ...extra,
  };
  return computeBilan({
    period: "month",
    from: at(1),
    to: new Date(2026, 6, 1),
    resolution: "1d",
    now: new Date(2026, 7, 1).getTime(),
    tariffConfigured: true,
    prices: { hp: 0.2, hc: 0.1 },
    hasProduction: true,
    points,
    totals,
    reference: [],
    usage: [],
    arbiter: { enabled: false, since: null, measured: "none", solarWh: 0, avoided: 0, loads: [] },
    fee: null,
    priceSpans: [],
  });
}

describe("the Bilan with a home battery", () => {
  const points = pricePoints([DECLARATION, WHOLE_DAY, EVENING, NIGHT], FLAT);

  it("paid, avoided by the sun and saved by the battery make the consumed value", () => {
    const grid = points.map(gridSide);
    const sum = (key: "battery_to_house" | "battery_from_grid") =>
      points.reduce((s, p) => s + (p[key] ?? 0), 0);
    const bilan = bilanOf(
      points,
      grid.reduce((s, g) => s + g.hp, 0),
      grid.reduce((s, g) => s + g.hc, 0),
      {
        total_battery_to_house: sum("battery_to_house"),
        total_battery_from_grid: sum("battery_from_grid"),
      },
    );
    const value = points.reduce((s, p) => s + p.cost_total, 0);
    expect(bilan.bill.total + bilan.avoided + bilan.batteryAvoided!).toBeCloseTo(value, 3);
    for (const [i, p] of bilan.points.entries()) {
      expect(p.paidHp + p.paidHc + p.avoided + p.avoidedBattery!).toBeCloseTo(
        points[i]!.cost_total,
        3,
      );
    }
    // In kWh: what the house used, the charge from the grid apart.
    const used = points.reduce((s, p) => s + p.hp + p.hc, 0);
    expect(bilan.energy.consumedWh).toBe(used);
    expect(bilan.energy.batteryWh).toBe(8000);
    expect(bilan.batteryToHouseWh).toBe(8000);
    expect(bilan.energy.batteryFromGridWh).toBe(8000);
    expect(bilan.energy.gridHpWh + bilan.energy.gridHcWh).toBe(14_500);
    expect(points.map((p) => Math.round(gridWhOf([p])))).toEqual([4000, 5000, 1000, 4500]);
  });

  it("the saving is net: negative on the night of the charge", () => {
    const [evening, night] = pricePoints([EVENING, NIGHT], FLAT).map(splitPoint);
    // 2 kWh at 0.20 not bought in the evening, 4 kWh at 0.10 bought at night.
    expect(evening!.battery!.avoided).toBeCloseTo(0.4, 9);
    expect(night!.battery!.avoided).toBeCloseTo(-0.4, 9);
    expect(night!.paidHc).toBeCloseTo(0.45, 9);
  });

  it("a charge while the house reads 0 is still paid", () => {
    const [p] = pricePoints(
      [wh(at(11, 3), battery({ battery_from_grid: 900, grid_hc: 900 }))],
      FLAT,
    );
    const sp = splitPoint(p!);
    expect(sp.paidHc).toBeCloseTo(0.09, 9);
    expect(sp.battery!.avoided).toBeCloseTo(-0.09, 9);
  });

  it("a usage does not pay for the charge of the battery", () => {
    const priced = pricePoints([WHOLE_DAY], FLAT);
    const row = (id: string, share: number) => ({
      id,
      name: id,
      colorIndex: 0,
      points: priced.map((p) => ({ time: p.time, wh: (p.hp + p.hc) * share })),
    });
    const rows = usageRows([row("a", 0.75), row("b", 0.25)], priced);
    const paid = rows.reduce((s, r) => s + r.paid, 0);
    const avoided = rows.reduce((s, r) => s + r.avoided, 0);
    // The bill is 0.55 € for 5 kWh, 4 of them in the battery.
    expect(paid).toBeCloseTo(0.11, 3);
    expect(avoided).toBeCloseTo(1.79, 3);
    expect(paid + avoided).toBeCloseTo(
      priced.reduce((s, p) => s + p.cost_total, 0),
      3,
    );
  });
});

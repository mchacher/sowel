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
/** A battery's figures as the route gives them: the sums from the tariffs. */
const battery = (o: Partial<Wh>): Partial<Wh> => {
  const all = {
    battery_charged: 0,
    grid_hp: 0,
    grid_hc: 0,
    battery_to_house_hp: 0,
    battery_to_house_hc: 0,
    battery_from_grid_hp: 0,
    battery_from_grid_hc: 0,
    ...o,
  };
  return {
    ...all,
    battery_to_house: all.battery_to_house_hp + all.battery_to_house_hc,
    battery_from_grid: all.battery_from_grid_hp + all.battery_from_grid_hc,
  };
};
const at = (d: number, h = 0) => new Date(2026, 5, d, h);

/** An evening on the battery: 3 kWh used, 1 bought. */
const EVENING = wh(at(10, 20), {
  hp: 3000,
  ...battery({ battery_to_house_hp: 2000, grid_hp: 1000 }),
});
/** A night: 0.5 kWh used, 4 put in the battery. */
const NIGHT = wh(at(11, 2), {
  hc: 500,
  ...battery({ battery_charged: 4000, battery_from_grid_hc: 4000, grid_hc: 4500 }),
});
/** The whole day: sun, evening and night in one point. */
const WHOLE_DAY = wh(at(10), {
  hp: 9000,
  hc: 1000,
  prod: 8000,
  autoconso: 4000,
  ...battery({
    battery_charged: 7000,
    battery_from_grid_hc: 4000,
    battery_to_house_hp: 4500,
    battery_to_house_hc: 500,
    grid_hp: 500,
    grid_hc: 4500,
  }),
});
/** Half a day before the battery was declared: 2 kWh bought and not measured. */
const DECLARATION = wh(at(9), {
  hp: 6000,
  hc: 2000,
  autoconso: 3000,
  ...battery({ battery_to_house_hp: 1000, grid_hp: 1500, grid_hc: 500 }),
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
    expect(gridSide(wh(at(10), battery({ grid_hc: 70, battery_from_grid_hc: 90 })))).toEqual({
      hp: 0,
      hc: 70,
    });
  });

  it("prices the import of a month crossed by a price change from its days", () => {
    const versions = [...FLAT, version("next", "2026-06-11", 0.4, 0.3)];
    const month = wh(at(1), {
      hp: 3000,
      hc: 500,
      ...battery({
        battery_to_house_hp: 2000,
        battery_from_grid_hc: 4000,
        grid_hp: 1000,
        grid_hc: 4500,
      }),
    });
    const days = [EVENING, NIGHT];
    const [p] = pricePoints([month], versions, { monthly: true, daily: days });
    expect(p).toMatchObject({
      cost_grid_hp: 0.2,
      cost_grid_hc: 1.35,
      cost_battery_to_house: 0.4,
      cost_battery_from_grid: 1.2,
    });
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

  it("the parts of the kWh total, each tariff less its charge, add up to it", () => {
    let seed = 258;
    const rnd = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
    for (let run = 0; run < 200; run++) {
      const list = Array.from({ length: 1 + Math.floor(rnd() * 24) }, (_, i) => {
        // Each source to the house, at peak and off-peak; some points measured none.
        const [sunHp, sunHc, batHp, batHc, gridHp, gridHc] = Array.from(
          { length: 6 },
          () => rnd() * 3000,
        ) as [number, number, number, number, number, number];
        if (rnd() < 0.2)
          return wh(at(1 + i), { hp: gridHp, hc: gridHc, autoconso: rnd() * gridHp });
        const [chargeHp, chargeHc] = [rnd() * 3000, rnd() * 3000];
        return wh(at(1 + i), {
          hp: sunHp + batHp + gridHp,
          hc: sunHc + batHc + gridHc,
          autoconso: sunHp + sunHc,
          ...battery({
            battery_to_house_hp: batHp,
            battery_to_house_hc: batHc,
            battery_from_grid_hp: chargeHp,
            battery_from_grid_hc: chargeHc,
            grid_hp: gridHp + chargeHp,
            grid_hc: gridHc + chargeHc,
          }),
        });
      });
      const sum = (f: (p: Wh) => number | undefined) => list.reduce((s, p) => s + (f(p) ?? 0), 0);
      const { energy } = bilanOf(
        pricePoints(list, FLAT),
        sum((p) => gridSide(p).hp),
        sum((p) => gridSide(p).hc),
        {
          total_battery_to_house: sum((p) => p.battery_to_house),
          total_battery_from_grid: sum((p) => p.battery_from_grid),
          total_battery_from_grid_hp: sum((p) => p.battery_from_grid_hp),
          total_battery_from_grid_hc: sum((p) => p.battery_from_grid_hc),
        },
      );
      const house =
        energy.gridHpWh -
        energy.batteryFromGridHpWh! +
        energy.gridHcWh -
        energy.batteryFromGridHcWh!;
      const parts = house + energy.solarWh + energy.batteryWh!;
      // Six figures rounded to the Wh.
      expect(Math.abs(parts - energy.consumedWh)).toBeLessThanOrEqual(3.5);
      expect(Math.abs(parts - sum((p) => p.hp + p.hc))).toBeLessThanOrEqual(3);
    }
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
      [wh(at(11, 3), battery({ battery_from_grid_hc: 900, grid_hc: 900 }))],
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
    // The bill is 0.55 €, 0.40 € of it for the 4 kWh put in the battery.
    expect(paid).toBeCloseTo(0.15, 3);
    expect(avoided).toBeCloseTo(1.75, 3);
    expect(paid + avoided).toBeCloseTo(
      priced.reduce((s, p) => s + p.cost_total, 0),
      3,
    );
  });

  it("the usages of a day pay the bill less the charge, both prices apart", () => {
    // 10 kWh bought at night for the battery; for the house 3 in peak hours, 1 off-peak.
    const day = wh(at(10), {
      hp: 3000,
      hc: 1000,
      ...battery({
        battery_charged: 10_000,
        battery_from_grid_hc: 10_000,
        grid_hp: 3000,
        grid_hc: 11_000,
      }),
    });
    const priced = pricePoints([day], [version("v", null, 0.25, 0.16)]);
    const all = { id: "a", name: "a", colorIndex: 0, points: [{ time: day.time, wh: 4000 }] };
    expect(usageRows([all], priced)[0]).toMatchObject({ paid: 0.91, avoided: 0 });
  });

  it("a usage never pays more than its own cost, nor less than nothing", () => {
    const paidShare = (o: Partial<Wh>) =>
      splitPoint(pricePoints([wh(at(10), o)], FLAT)[0]!).battery!.paidShare;
    // The grid meter reads more than the house used: a skew, or a lag.
    expect(paidShare({ hp: 100, ...battery({ grid_hp: 900 }) })).toBe(1);
    const charge = battery({ grid_hp: 50, battery_from_grid_hp: 90, battery_to_house_hp: 50 });
    expect(paidShare({ hp: 100, autoconso: 100, ...charge })).toBe(0);
    expect(paidShare(battery({ grid_hp: 900 }))).toBe(0);
  });

  it("gives the same split from hours, days and a month", () => {
    const hours = Array.from({ length: 48 }, (_, h) => {
      const peak = h % 24 >= 6 && h % 24 < 22;
      const noon = h % 24 >= 10 && h % 24 < 16;
      const t = peak ? "hp" : "hc";
      if (noon) return wh(at(10, h), { hp: 700, prod: 900, autoconso: 700, ...battery({}) });
      const night = h % 24 < 3;
      return wh(at(10, h), {
        [t]: 600,
        ...battery(
          night
            ? { [`grid_${t}`]: 2600, [`battery_from_grid_${t}`]: 2000 }
            : { [`grid_${t}`]: 200, [`battery_to_house_${t}`]: 400 },
        ),
      });
    });
    const merge = (points: Wh[]): Wh => {
      const out = { ...points[0]! } as Record<string, number | string>;
      for (const p of points.slice(1)) {
        for (const [k, v] of Object.entries(p)) {
          if (typeof v === "number") out[k] = (out[k] as number) + v;
        }
      }
      return out as unknown as Wh;
    };
    const split = (points: Wh[]) => {
      const all = pricePoints(points, FLAT).map(splitPoint);
      const sum = (of: (s: (typeof all)[number]) => number) => all.reduce((a, s) => a + of(s), 0);
      return [
        sum((s) => s.paidHp + s.paidHc),
        sum((s) => s.avoided),
        sum((s) => s.battery!.avoided),
      ];
    };
    const byHour = split(hours);
    // 6 hours a day of sun at 0.20.
    expect(byHour[1]).toBeCloseTo(2 * 6 * 0.7 * 0.2, 3);
    for (const points of [[hours.slice(0, 24), hours.slice(24)].map(merge), [merge(hours)]]) {
      split(points).forEach((v, i) => expect(v).toBeCloseTo(byHour[i]!, 3));
    }
  });
});

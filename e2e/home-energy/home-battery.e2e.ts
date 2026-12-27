/**
 * Spec 258, level 5: three weeks of a simulated house in a real Sowel.
 *
 * The house (src/test-helpers/home-energy-sim.ts) runs the real writers on
 * fake time. What they wrote goes into a real InfluxDB, through the real
 * downsampling scripts, and the real API is asked for days, weeks and months.
 * The answers are compared with what truly happened in the house.
 *
 * Two houses, same sun and same habits. One never has a battery. The other
 * declares one at midday ten days ago, deletes it four days ago and replaces
 * it the next morning.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { splitHomeFlows } from "../../src/shared/home-flows.js";
import type { TariffConfig } from "../../src/shared/types.js";
import {
  BATTERY,
  GRID,
  HomeEnergySim,
  SOLAR,
  clearDay,
  clouds,
  type TrueFlows,
} from "../../src/test-helpers/home-energy-sim.js";
import { midnight, writeEnergyHistory } from "./history.js";
import { startStack, stopAllStacks, type Stack } from "./stack.js";

const DAYS = 21;
const DECLARED_H = (DAYS - 10) * 24 + 12;
const DELETED_H = (DAYS - 4) * 24 + 15;
const REPLACED_H = (DAYS - 3) * 24 + 9;
const SECOND = "battery-2";
const PRICES = { hp: 0.25, hc: 0.16 };
const TARIFF = {
  schedules: [
    {
      days: [0, 1, 2, 3, 4, 5, 6],
      slots: [
        { start: "06:00", end: "22:00", tariff: "hp" },
        { start: "22:00", end: "06:00", tariff: "hc" },
      ],
    },
  ],
  prices: PRICES,
} as TariffConfig;

interface Points {
  points: Record<string, number | string>[];
  totals: Record<string, number>;
}

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const priceAt = (minuteS: number) => {
  const h = new Date(minuteS * 1000).getHours();
  return h >= 6 && h < 22 ? PRICES.hp : PRICES.hc;
};

describe.each([
  ["without a battery", false],
  ["with a battery", true],
] as const)("a house %s", (_house, withBattery) => {
  let house: HomeEnergySim;
  let stack: Stack;
  const ids: Record<string, string> = {};
  const now = Date.now();

  /**
   * What truly happened between two dates, and what it cost. Sowel counts the
   * grid by the minute: a battery that holds it between -50 and +50 W buys and
   * sells a little within each minute, and only the difference is stored.
   */
  function truth(from: Date, to: Date): TrueFlows & { bill: number; gross: number; saved: number } {
    const keep = (m: number) => m * 1000 >= from.getTime() && m * 1000 < to.getTime();
    let bill = 0;
    let imported = 0;
    let exported = 0;
    let saved = 0;
    for (const [m, f] of house.truth) {
      if (!keep(m)) continue;
      saved += ((f.batteryToHouse - f.gridToBattery) / 1000) * priceAt(m);
      const net = f.imported - f.exported;
      imported += Math.max(0, net);
      exported += Math.max(0, -net);
      bill += (Math.max(0, net) / 1000) * priceAt(m);
    }
    const total = house.truthTotal(keep);
    return { ...total, imported, exported, bill, gross: total.imported, saved };
  }

  /**
   * The battery's shares as this house's meters read them: sun 2 % high, battery
   * 3 % low, minute by minute. What the whole chain must give back.
   */
  function metered(from: Date, to: Date) {
    const out = { toHouse: 0, fromGrid: 0, saved: 0, value: 0 };
    for (const [m, f] of house.truth) {
      if (m * 1000 < from.getTime() || m * 1000 >= to.getTime()) continue;
      const flows = splitHomeFlows({
        grid: f.imported - f.exported,
        solar: 1.02 * f.solar,
        battery: 0.97 * (f.charged - f.discharged),
      });
      out.toHouse += flows.batteryToHouse;
      out.fromGrid += flows.gridToBattery;
      out.saved += ((flows.batteryToHouse - flows.gridToBattery) / 1000) * priceAt(m);
      out.value += (flows.house / 1000) * priceAt(m);
    }
    return out;
  }

  const near = (actual: number, expected: number, pct: number, slack = 0) => {
    expect(Math.abs(actual - expected), `${actual} for ${expected}`).toBeLessThanOrEqual(
      (Math.abs(expected) * pct) / 100 + slack,
    );
  };

  beforeAll(async () => {
    // 1. Three weeks of the house, on fake time.
    const start = midnight(DAYS);
    vi.useFakeTimers();
    vi.setSystemTime(start);
    const sun = [5000, 3200, 1200, 4500, 900, 5200, 2600];
    const curves = sun.map((w, i) =>
      i % 3 === 1 ? clouds(clearDay(w), 13, 15) : clearDay(w, 7.5, 19),
    );
    house = new HomeEnergySim({
      advance: (ms) => vi.advanceTimersByTime(ms),
      stepS: 10,
      tariff: TARIFF,
      solarW: (h) => curves[Math.floor(h / 24) % curves.length]!(h % 24),
      baseW: (h) => 300 + (h % 24 > 18.5 && h % 24 < 22 ? 1100 : 0) + (h % 24 < 7 ? 80 : 0),
      // The grid meter is the reference; the others disagree with it.
      meters: { grid: { cadenceS: 10 }, solar: { cadenceS: 10 }, battery: { cadenceS: 10 } },
    });
    const nightCharge = { fromH: 0, toH: 0, watts: 1500 };
    house.runUntil(DECLARED_H);
    if (withBattery) house.addBattery({ capacityWh: 8000, soc: 0.2, gridCharge: nightCharge });
    // One night in three, two hours of off-peak charge.
    const each = (h: number) => {
      if (Math.floor(h / 24) % 3 !== 0) return;
      nightCharge.fromH = Math.floor(h / 24) * 24 + 2;
      nightCharge.toH = nightCharge.fromH + 2;
    };
    house.runUntil(DELETED_H, each);
    if (withBattery) house.removeBattery();
    house.runUntil(REPLACED_H);
    if (withBattery) {
      house.addBattery({ id: SECOND, capacityWh: 5000, soc: 0.5, gridCharge: nightCharge });
    }
    house.runUntil(Math.floor((now - start.getTime()) / 60_000) / 60, each).stop();
    vi.useRealTimers();

    // 2. A real Sowel, with the same equipments.
    stack = await startStack();
    await stack.api("PUT", "/settings/energy/tariff", TARIFF);
    const zone = await stack.api<{ id: string }>("POST", "/zones", { name: "House" });
    const create = (name: string, type: string) =>
      stack.api<{ id: string }>("POST", "/equipments", { name, type, zoneId: zone.id });
    ids[GRID] = (await create("Grid", "main_energy_meter")).id;
    ids[SOLAR] = (await create("Solar", "energy_production_meter")).id;
    if (withBattery) {
      ids[BATTERY] = (await create("Battery", "home_battery")).id;
      const second = await stack.call("POST", "/equipments", {
        name: "Second",
        type: "home_battery",
        zoneId: zone.id,
      });
      expect(second.status).toBe(409);
      await stack.api("DELETE", `/equipments/${ids[BATTERY]}`);
      ids[SECOND] = (await create("Second", "home_battery")).id;
    }

    // 3. What the writers wrote.
    await writeEnergyHistory(stack, house.points, ids, zone.id, DAYS);
  });

  afterAll(async () => {
    vi.useRealTimers();
    // Not `stack.stop()`: a start that timed out never gave a stack.
    await stopAllStacks();
  });

  const history = (period: string, day: Date) =>
    stack.api<Points>("GET", `/energy/history?period=${period}&date=${iso(day)}`);

  const bilanOf = (period: string, day: Date) =>
    stack.api<{ bill: { total: number }; avoided: number; batteryAvoided?: number }>(
      "GET",
      `/energy/bilan?period=${period}&date=${iso(day)}`,
    );

  /** Every day of the story, with what it is there for. */
  const STORY: [string, number][] = [
    ["before the battery", 12],
    ["the day it is declared, at midday", 10],
    ["a night charge, from the hourly bucket", 9],
    ["with the battery, from the hourly bucket", 8],
    ["another night charge", 6],
    ["the day it is deleted", 4],
    ["the day another one replaces it", 3],
    ["with the second one", 1],
  ];

  describe("in a real Sowel", () => {
    it.each(STORY)("%s (%i days ago)", async (_what, daysAgo) => {
      const from = midnight(daysAgo);
      const to = midnight(daysAgo - 1);
      const real = truth(from, to);
      const { totals, points } = await history("day", from);
      // 23 or 25 on the days the clock changes.
      expect(points).toHaveLength((to.getTime() - from.getTime()) / 3_600_000);

      // Points carry the whole consumption of the house, as its meters read it.
      const used = points.reduce((sum, p) => sum + Number(p.hp) + Number(p.hc), 0);
      const inDay = (m: number) => m * 1000 >= from.getTime() && m * 1000 < to.getTime();
      near(used, house.asMetered(inDay).house, 0.5, 5);
      // Totals carry what was bought: the grid meter is exact.
      near(totals.total_hp! + totals.total_hc!, real.imported, 0.5, 15);
      near(totals.total_injection, real.exported, 0.5, 15);
      near(totals.cost_total, real.bill, 0.5, 0.005);
      // What counting by the minute hides, one way.
      expect(real.gross - real.imported).toBeGreaterThanOrEqual(-1e-6);
      expect(real.gross - real.imported).toBeLessThan(200);
      if (!withBattery) {
        expect(Object.keys({ ...totals, ...points[12] }).filter((k) => /batter/i.test(k))).toEqual(
          [],
        );
      } else if (real.charged === 0) {
        expect(totals.total_battery_to_house ?? 0).toBe(0);
      } else {
        const charged = points.reduce((sum, p) => sum + Number(p.battery_charged ?? 0), 0);
        near(charged, 0.97 * real.charged, 0.5, 5);
        const shares = metered(from, to);
        near(totals.total_battery_to_house!, shares.toHouse, 0.5, 15);
        near(totals.total_battery_from_grid!, shares.fromGrid, 0.5, 15);
        // And what truly happened, less what hovers around 0 W in each minute.
        near(totals.total_battery_to_house!, real.batteryToHouse, 3, 60);
        near(totals.total_battery_from_grid!, real.gridToBattery, 3, 90);
      }
    });

    it.runIf(withBattery).each([9, 6])(
      "the night charge of %i days ago is bought off-peak, and taken off the saving",
      async (daysAgo) => {
        const from = midnight(daysAgo);
        const real = truth(from, midnight(daysAgo - 1));
        // Two hours at 1500 W.
        expect(real.gridToBattery).toBeGreaterThan(2900);
        const { points } = await history("day", from);
        const fromGrid = (t: string) =>
          points.reduce((sum, p) => sum + Number(p[`battery_from_grid_${t}`] ?? 0), 0);
        near(fromGrid("hc"), 0.97 * 3000, 0.5, 15);
        expect(fromGrid("hp")).toBeLessThan(60);
        const bilan = await bilanOf("day", from);
        near(bilan.batteryAvoided!, metered(from, midnight(daysAgo - 1)).saved, 0.5, 0.005);
        near(bilan.batteryAvoided!, real.saved, 3, 0.04);
      },
    );

    it.each(["week", "month"])(
      "the bill of the %s is the sum of what was bought",
      async (period) => {
        const { totals, points } = await history(period, midnight(1));
        // A point of the daily bucket is a UTC day, a known approximation; the
        // week is summed from hours, by local day.
        const start = (d: Date) =>
          period === "week" ? d : new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
        const first = new Date(points[0]!.time as string);
        const end = new Date(first);
        if (period === "week") end.setDate(end.getDate() + 7);
        else end.setMonth(end.getMonth() + 1);

        // A daily point without a battery shares the sun between peak and
        // off-peak in proportion to the consumption, though it only shines in
        // peak hours: up to 6 % too much. Measured with a battery, no error.
        let measured = 0;
        let shared = 0;
        for (const p of points) {
          const day = new Date(p.time as string);
          const next = new Date(day);
          next.setDate(next.getDate() + 1);
          const { bill } = truth(start(day), start(next));
          const ago = Math.round((midnight(0).getTime() - day.getTime()) / 86_400_000);
          const whole = withBattery && ((ago < 10 && ago > 4) || ago < 3);
          if (whole && bill > 0) {
            near(Number(p.cost_grid_hp) + Number(p.cost_grid_hc), bill, 0.5, 0.005);
          }
          if (whole) measured += bill;
          else shared += bill;
        }
        near(measured + shared, truth(start(first), start(end)).bill, 0, 1e-6);
        near(totals.cost_total!, measured + shared, 0, 0.005 * measured + 0.06 * shared + 0.02);
      },
    );

    it("the Bilan adds up: paid, avoided by the sun, saved by the battery", async () => {
      const day = midnight(8);
      const real = truth(day, midnight(7));
      const bilan = await bilanOf("day", day);
      near(bilan.bill.total, real.bill, 0.5, 0.005);
      const { value, saved } = metered(day, midnight(7));
      near(bilan.bill.total + bilan.avoided + (bilan.batteryAvoided ?? 0), value, 0.5, 0.01);
      if (withBattery) near(bilan.batteryAvoided!, saved, 0.5, 0.005);
    });

    it("logs no error", () => {
      const errors = stack
        .log()
        .split("\n")
        .filter((l) => /"level":(50|60)/.test(l));
      expect(errors).toEqual([]);
    });
  });
});

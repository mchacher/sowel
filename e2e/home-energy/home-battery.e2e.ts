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
import { buildEnergySumDailyFlux, buildEnergySumHourlyFlux } from "../../src/core/influx-client.js";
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
import { startStack, type Stack } from "./stack.js";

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

const midnight = (daysAgo: number) => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  return d;
};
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
  function truth(from: Date, to: Date): TrueFlows & { bill: number } {
    const keep = (m: number) => m * 1000 >= from.getTime() && m * 1000 < to.getTime();
    let bill = 0;
    let imported = 0;
    let exported = 0;
    for (const [m, f] of house.truth) {
      if (!keep(m)) continue;
      const net = f.imported - f.exported;
      imported += Math.max(0, net);
      exported += Math.max(0, -net);
      bill += (Math.max(0, net) / 1000) * priceAt(m);
    }
    return { ...house.truthTotal(keep), imported, exported, bill };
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

    // 3. What the writers wrote. Raw points live 7 days: older ones are written
    // hour by hour, as the hourly task left them.
    const rawFrom = midnight(5).getTime() / 1000;
    const line = (p: { equipmentId: string; alias: string }, value: number, at: number) =>
      `equipment_data,equipmentId=${ids[p.equipmentId]},alias=${p.alias},category=energy,zoneId=${zone.id},type=number value_number=${value} ${at}`;
    const last = new Map<string, (typeof house.points)[number]>();
    for (const p of house.points) last.set(`${p.equipmentId}|${p.alias}|${p.at}`, p);
    const raw: string[] = [];
    const hourly = new Map<string, number>();
    for (const p of last.values()) {
      if (p.at >= rawFrom) raw.push(line(p, p.value, p.at));
      else {
        const key = `${p.equipmentId}|${p.alias}|${Math.floor(p.at / 3600) * 3600}`;
        hourly.set(key, (hourly.get(key) ?? 0) + p.value);
      }
    }
    await stack.write("sowel", raw);
    await stack.write(
      "sowel-energy-hourly",
      [...hourly].map(([key, v]) => {
        const [equipmentId, alias, at] = key.split("|") as [string, string, string];
        return line({ equipmentId, alias }, v, Number(at));
      }),
    );
    // The real scripts, over the whole period instead of the last hours.
    const once = (script: string, range: string) =>
      script.replace(/^option task = .*\n/, "").replace(/range\(start: -\w+\)/, range);
    await stack.flux(
      once(
        buildEnergySumHourlyFlux("sowel", "sowel-energy-hourly", "sowel"),
        `range(start: ${rawFrom})`,
      ),
    );
    await stack.flux(
      once(
        buildEnergySumDailyFlux("sowel-energy-hourly", "sowel-energy-daily", "sowel"),
        `range(start: -${DAYS + 2}d)`,
      ),
    );
  });

  afterAll(async () => {
    vi.useRealTimers();
    await stack?.stop();
  });

  const history = (period: string, day: Date) =>
    stack.api<Points>("GET", `/energy/history?period=${period}&date=${iso(day)}`);

  /** Every day of the story, with what it is there for. */
  const STORY: [string, number][] = [
    ["before the battery", 12],
    ["the day it is declared, at midday", 10],
    ["with the battery, from the hourly bucket", 8],
    ["the day it is deleted", 4],
    ["the day another one replaces it", 3],
    ["with the second one", 1],
  ];

  describe("in a real Sowel", () => {
    it.each(STORY)("%s (%i days ago)", async (_what, daysAgo) => {
      const from = midnight(daysAgo);
      const real = truth(from, midnight(daysAgo - 1));
      const { totals, points } = await history("day", from);
      expect(points).toHaveLength(24);
      // The sun and battery meters are off by 2 and 3 %.
      const meters = 0.02 * real.solar + 0.03 * (real.charged + real.discharged) + 10;

      // Points carry the whole consumption of the house, totals what was bought.
      const house = points.reduce((sum, p) => sum + Number(p.hp) + Number(p.hc), 0);
      near(house, real.house, 1, meters);
      near(totals.total_hp! + totals.total_hc!, real.imported, 1, 10);
      near(totals.total_injection, real.exported, 1, 10);
      near(totals.cost_total, real.bill, 1, 0.01);
      if (!withBattery) {
        expect(Object.keys({ ...totals, ...points[12] }).filter((k) => /batter/i.test(k))).toEqual(
          [],
        );
      } else if (real.charged === 0) {
        expect(totals.total_battery_to_house ?? 0).toBe(0);
      } else {
        near(totals.total_battery_to_house!, real.batteryToHouse, 1, meters);
        near(totals.total_battery_charged!, real.charged, 4, 10);
        near(totals.total_battery_from_grid!, real.gridToBattery, 1, meters);
      }
    });

    it.each(["week", "month"])(
      "the bill of the %s is the sum of what was bought",
      async (period) => {
        const day = midnight(1);
        const { totals, points } = await history(period, day);
        const from = new Date(points[0]!.time as string);
        const to = midnight(-1);
        // A daily point shares the sun between peak and off-peak in proportion of
        // the consumption, though the sun only shines in peak hours: up to 6 % too
        // much, battery or not. Days measured with a battery do not have that error.
        near(totals.cost_total!, truth(from, to).bill, 6, 0.05);
      },
    );

    it("the Bilan adds up: paid, avoided by the sun, saved by the battery", async () => {
      const day = midnight(8);
      const real = truth(day, midnight(7));
      const bilan = await stack.api<{
        bill: { total: number };
        avoided: number;
        batteryAvoided?: number;
      }>("GET", `/energy/bilan?period=day&date=${iso(day)}`);
      near(bilan.bill.total, real.bill, 1, 0.01);
      let value = 0;
      for (const [m, f] of house.truth) {
        if (m * 1000 >= day.getTime() && m * 1000 < midnight(7).getTime()) {
          value += (f.house / 1000) * priceAt(m);
        }
      }
      near(bilan.bill.total + bilan.avoided + (bilan.batteryAvoided ?? 0), value, 3, 0.02);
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

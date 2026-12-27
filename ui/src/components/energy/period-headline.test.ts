import { describe, it, expect } from "vitest";
import i18n from "../../i18n";
import "../../i18n/energy";
import type { EnergyTotals, PvForecastResponse } from "../../types";
import { localDateStr } from "../../lib/local-date";
import { exact, seeded, stated } from "./adds-up.testing";
import {
  boughtForBatteryLine,
  consumptionHeadline,
  consumptionSentence,
  periodContextLabel,
  productionYTicks,
  todayForecast,
} from "./period-headline";

// Spec 197 (FR-E6.1–2) — the figures the Consumption and Production cards open on.

function totals(over: Partial<EnergyTotals> = {}): EnergyTotals {
  return {
    total_consumption: 9050,
    total_hp: 7080,
    total_hc: 1970,
    total_production: 60,
    total_autoconso: 60,
    total_injection: 0,
    cost_hp: 1.47,
    cost_hc: 0.31,
    cost_total: 1.78,
    ...over,
  };
}

describe("consumptionHeadline", () => {
  it("in Wh, totals the grid and the sun, split by tariff", () => {
    const h = consumptionHeadline(totals(), "wh", true);
    expect(h.total).toBe(9110);
    expect(h.peak).toBe(7080);
    expect(h.offPeak).toBe(1970);
    expect(h.selfPct).toBeCloseTo((60 / 9110) * 100);
  });

  it("in €, the total is the bill: self-consumption stays out of it", () => {
    const h = consumptionHeadline(totals(), "eur", true);
    expect(h.total).toBe(1.78);
    expect(h.peak).toBe(1.47);
    expect(h.offPeak).toBe(0.31);
    // The share is a share of energy in both views.
    expect(h.selfPct).toBeCloseTo((60 / 9110) * 100);
  });

  it("drops the tariff split without HP/HC, and the share without the sun", () => {
    const h = consumptionHeadline(
      totals({ total_hp: 9050, total_hc: 0, total_autoconso: 0 }),
      "wh",
      true,
    );
    expect(h.peak).toBeNull();
    expect(h.offPeak).toBeNull();
    expect(h.selfPct).toBeNull();

    expect(consumptionHeadline(totals(), "wh", false).selfPct).toBeNull();
  });

  it("says nothing of a battery in a house without one", () => {
    const h = consumptionHeadline(totals(), "wh", true);
    expect(h.batteryPct).toBeNull();
    expect(h.boughtForBatteryWh).toBeNull();
  });
});

describe("consumptionHeadline with a home battery (spec 258)", () => {
  const winter = totals({
    total_consumption: 12_000,
    total_hp: 4000,
    total_hc: 8000,
    total_autoconso: 2000,
    total_battery_to_house: 6000,
    total_battery_charged: 7000,
    total_battery_from_grid: 7000,
    total_battery_from_grid_hp: 1000,
    total_battery_from_grid_hc: 6000,
  });
  const say = (t: EnergyTotals, unit: "wh" | "eur" = "wh", sun = true, lang = "fr") =>
    consumptionSentence(
      consumptionHeadline(t, unit, sun),
      unit,
      lang === "fr" ? "fr-FR" : "en-GB",
      i18n.getFixedT(lang),
    ).replace(/[\u00a0\u202f]/g, " ");

  it("totals what the house used: the battery's part in, the grid charge out", () => {
    const h = consumptionHeadline(winter, "wh", true);
    expect(h.total).toBe(13_000);
    expect(h.selfPct).toBeCloseTo((2 / 13) * 100);
    expect(h.batteryPct).toBeCloseTo((6 / 13) * 100);
    expect(h.boughtForBatteryWh).toBe(7000);
    // Each tariff less what it put in the battery: with 2 and 6 kWh, 13 in all.
    expect([h.peak, h.offPeak]).toEqual([3000, 2000]);
  });

  it("in €, the total stays the bill", () => {
    const h = consumptionHeadline(winter, "eur", true);
    expect(h.total).toBe(1.78);
    // The bill and its split hold the charge.
    expect([h.peak, h.offPeak]).toEqual([1.47, 0.31]);
    expect(h.boughtForBatteryWh).toBe(7000);
  });

  it("keeps the sun's share on a day when nothing was bought", () => {
    const h = consumptionHeadline(
      totals({
        total_consumption: 0,
        total_hp: 0,
        total_hc: 0,
        total_autoconso: 6000,
        total_battery_to_house: 4000,
      }),
      "wh",
      true,
    );
    expect(h.total).toBe(10_000);
    expect(h.selfPct).toBe(60);
    expect(h.batteryPct).toBe(40);
  });

  it("states neither a zero share nor the few Wh of the regulation", () => {
    const h = consumptionHeadline(
      totals({
        total_battery_to_house: 10,
        total_battery_charged: 30,
        total_battery_from_grid: 30,
      }),
      "wh",
      true,
    );
    expect(h.batteryPct).toBeNull();
    expect(h.boughtForBatteryWh).toBeNull();
  });

  const bought = (t: EnergyTotals, unit: "wh" | "eur" = "wh", lang = "fr") =>
    boughtForBatteryLine(
      consumptionHeadline(t, unit, true),
      unit,
      lang === "fr" ? "fr-FR" : "en-GB",
      i18n.getFixedT(lang),
    )?.replace(/[\u00a0\u202f]/g, " ") ?? null;

  it("says what the house used, the battery before the sun, and the charge apart", () => {
    expect(say(winter)).toBe(
      "3 kWh en heures pleines – 2 kWh en heures creuses – 46 % depuis la batterie – 15 % autoconsommé",
    );
    expect(bought(winter)).toBe("En plus, 7 kWh achetés pour charger la batterie.");
    expect(say(winter, "wh", true, "en")).toBe(
      "3 kWh at peak hours – 2 kWh at off-peak hours – 46% from the battery – 15% self-consumed",
    );
    expect(bought(winter, "wh", "en")).toBe("Plus 7 kWh bought to charge the battery.");
  });

  it("says the charge in the same words with a single price", () => {
    const flat = { ...winter, total_hp: 12_000, total_hc: 0 };
    expect(say(flat)).toBe("46 % depuis la batterie – 15 % autoconsommé");
    // A night that only charged.
    const night = { ...flat, total_autoconso: 0, total_battery_to_house: 0 };
    expect(say(night)).toBe("");
    expect(bought(night)).toBe("En plus, 7 kWh achetés pour charger la batterie.");
  });

  it("in €, says that the bill holds it", () => {
    expect(say(winter, "eur")).toBe(
      "1,47 € en heures pleines – 0,31 € en heures creuses – 46 % depuis la batterie – 15 % autoconsommé",
    );
    expect(bought(winter, "eur")).toBe(
      "La facture comprend 7 kWh achetés pour charger la batterie.",
    );
    expect(bought(winter, "eur", "en")).toBe(
      "The bill includes 7 kWh bought to charge the battery.",
    );
  });

  it("says it from 1 % of what the house used", () => {
    // 20 kWh used, apart from the charge.
    const charged = (wh: number) =>
      bought(
        totals({
          total_consumption: 20_000 + wh,
          total_autoconso: 0,
          total_battery_to_house: 0,
          total_battery_from_grid: wh,
        }),
      );
    expect(charged(199)).toBeNull();
    expect(charged(200)).toBe("En plus, 0,2 kWh achetés pour charger la batterie.");
  });

  it("whatever the period, the figures under the total add up to it", () => {
    const rnd = seeded(258);
    for (let i = 0; i < 400; i++) {
      const [hp, hc, sun, given, charge] = Array.from(
        { length: 5 },
        () => rnd() * 10 ** (2 + rnd() * 4),
      );
      const chargeHp = charge * rnd();
      const t = totals({
        total_hp: hp + chargeHp,
        total_hc: hc + charge - chargeHp,
        total_consumption: hp + hc + charge,
        total_autoconso: sun,
        total_battery_to_house: given,
        total_battery_from_grid: charge,
        total_battery_from_grid_hp: chargeHp,
        total_battery_from_grid_hc: charge - chargeHp,
      });
      const h = consumptionHeadline(t, "wh", true);
      const used = say(t).split(" – ").map(stated);
      const total = exact(h.total);
      const sum = used.map((v) =>
        v.unit === "%" ? exact((v.value * h.total) / 100, (v.error * h.total) / 100) : v,
      );
      const missing = h.batteryPct === null ? 0.005 * h.total : 0;
      const gap = Math.abs(sum.reduce((s, v) => s + v.value, 0) - total.value);
      expect(gap, say(t)).toBeLessThanOrEqual(sum.reduce((s, v) => s + v.error, missing + 1e-6));
    }
  });

  it("works without panels", () => {
    const h = consumptionHeadline({ ...winter, total_autoconso: 0 }, "wh", false);
    expect(h.total).toBe(11_000);
    expect(h.selfPct).toBeNull();
    expect(h.batteryPct).toBeCloseTo((6 / 11) * 100);
  });
});

function forecast(curve: { at: string; watts: number }[], active = true): PvForecastResponse {
  return { active, curve } as unknown as PvForecastResponse;
}

/** A local hour of the given day, as the ISO instant the API sends. */
function at(day: Date, hour: number): string {
  const d = new Date(day);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

describe("todayForecast", () => {
  const now = new Date(2026, 10, 8, 9, 30);
  const tomorrow = new Date(2026, 10, 9, 12);

  it("sums today's hours and keeps the largest one", () => {
    const f = todayForecast(
      [
        forecast([
          { at: at(now, 10), watts: 1200 },
          { at: at(now, 13), watts: 2400 },
          { at: at(tomorrow, 13), watts: 9000 },
        ]),
      ],
      now,
    );
    expect(f).toEqual({ totalKwh: 3.6, peakHourKwh: 2.4 });
  });

  it("adds the arrays hour by hour before taking the peak", () => {
    const f = todayForecast(
      [
        forecast([
          { at: at(now, 12), watts: 1000 },
          { at: at(now, 13), watts: 1500 },
        ]),
        forecast([
          { at: at(now, 12), watts: 1000 },
          { at: at(now, 13), watts: 200 },
        ]),
      ],
      now,
    );
    expect(f?.peakHourKwh).toBeCloseTo(2);
    expect(f?.totalKwh).toBeCloseTo(3.7);
  });

  it("is null without a curve for today or without an active array", () => {
    expect(todayForecast([], now)).toBeNull();
    expect(todayForecast([forecast([{ at: at(tomorrow, 12), watts: 900 }])], now)).toBeNull();
    expect(todayForecast([forecast([{ at: at(now, 12), watts: 900 }], false)], now)).toBeNull();
  });
});

describe("productionYTicks", () => {
  it("keeps the 0.5 kWh frame of a day without a forecast", () => {
    expect(productionYTicks(0.05, "day")).toEqual([0, 0.5]);
  });

  it("raises the day view's top to the forecast peak hour", () => {
    expect(productionYTicks(0.05, "day", 2.3)).toEqual([0, 0.5, 1, 1.5, 2, 2.5]);
  });

  it("keeps the real maximum when it beats the forecast", () => {
    expect(productionYTicks(3.1, "day", 2.3).at(-1)).toBe(3.5);
  });

  it("ignores the floor on the other periods", () => {
    expect(productionYTicks(12, "week", 40)).toEqual([0, 5, 10, 15]);
  });
});

describe("periodContextLabel", () => {
  const t = (key: string) => key;

  it("names the running period", () => {
    expect(periodContextLabel("day", localDateStr(), "fr-FR", t)).toBe(
      "energy.headline.current.day",
    );
  });

  it("names a past period by its date, where « aujourd'hui » would be false", () => {
    expect(periodContextLabel("day", "2026-03-09", "fr-FR", t)).toBe("9 mars 2026");
  });
});

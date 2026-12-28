import type { EnergyTotals, PvForecastResponse } from "../../types";
import type { EnergyUnit } from "../../store/useUiState";
import { canGoForward } from "../../store/useEnergy";
import { formatDateLabel, type SelectorPeriod } from "../../lib/period-label";
import { formatPercent } from "../../lib/format";
import type { Translate } from "../../i18n/translate";
import { houseImport, statedWh } from "./battery-figures";
import { formatEur, formatWh } from "./format";

/**
 * The figures the Consumption and Production cards open on (spec 197,
 * FR-E6.1–2). Pure, so the arithmetic is tested without rendering a chart.
 */

/** The Consumption headline: the period total and what it is made of. */
export interface ConsumptionHeadline {
  /** Wh, or € in the € view. */
  total: number;
  /** Peak / off-peak split, in the same unit; null without an HP/HC tariff.
   *  With the shares below it adds up to the Wh total. */
  peak: number | null;
  offPeak: number | null;
  /** Share of the consumption the sun covered, percent; null without any. */
  selfPct: number | null;
  /** Spec 258: share the home battery gave, percent; null without any. */
  batteryPct: number | null;
  /** Spec 258: bought from the grid to charge the battery, Wh; null under 1 % of
   *  what the house used, where it is the battery's own regulation. */
  boughtForBatteryWh: number | null;
}

/**
 * In Wh the total is everything the house used: the grid's share plus the
 * solar self-consumption. In € it is the bill, which self-consumption is not
 * on (spec 123), so the € total stays `cost_total`. The self-consumed share is
 * a share of energy in both views.
 *
 * Spec 258: with a home battery the house also uses what the battery gives
 * back, and what the grid put in it is bought but not used yet. That part is
 * in the bill, not in the Wh total nor in its tariff split.
 */
export function consumptionHeadline(
  totals: EnergyTotals,
  unit: EnergyUnit,
  hasProduction: boolean,
): ConsumptionHeadline {
  const autoconso = totals.total_autoconso ?? 0;
  const battery = totals.total_battery_to_house ?? 0;
  const forBattery = totals.total_battery_from_grid ?? 0;
  const used = Math.max(0, totals.total_consumption - forBattery + autoconso + battery);
  // A house on its sun and its battery can buy nothing at all.
  const consumed =
    totals.total_battery_to_house === undefined ? totals.total_consumption > 0 : used > 0;
  const batteryPct = used > 0 ? (battery / used) * 100 : 0;
  const hasHpHc = totals.total_hc > 0;
  const eur = unit === "eur";
  const peak = houseImport(totals.total_hp, totals.total_battery_from_grid_hp);
  const offPeak = houseImport(totals.total_hc, totals.total_battery_from_grid_hc);
  return {
    total: eur ? totals.cost_total : used,
    peak: hasHpHc ? (eur ? totals.cost_hp : peak) : null,
    offPeak: hasHpHc ? (eur ? totals.cost_hc : offPeak) : null,
    selfPct: hasProduction && consumed && autoconso > 0 ? (autoconso / used) * 100 : null,
    // Under half a percent it would read "0% from the battery".
    batteryPct: batteryPct >= 0.5 ? batteryPct : null,
    boughtForBatteryWh: forBattery >= used / 100 ? statedWh(forBattery) : null,
  };
}

/** The words under the Consumption total: what it is made of. */
export function consumptionSentence(
  h: ConsumptionHeadline,
  unit: EnergyUnit,
  locale: string,
  t: Translate,
): string {
  const eur = unit === "eur";
  const fmt = (v: number) => (eur ? formatEur(v, locale) : formatWh(v, locale));
  return [
    h.peak !== null && t("energy.headline.peak", { value: fmt(h.peak) }),
    h.offPeak !== null && t("energy.headline.offPeak", { value: fmt(h.offPeak) }),
    h.batteryPct !== null &&
      t("energy.headline.fromBattery", { pct: formatPercent(h.batteryPct, { locale }) }),
    h.selfPct !== null &&
      t("energy.headline.selfConsumed", { pct: formatPercent(h.selfPct, { locale }) }),
  ]
    .filter(Boolean)
    .join("\u00a0– ");
}

/**
 * Spec 258: what was bought to charge the battery, on a line of its own. The
 * bill holds that purchase, the Wh total does not. Null when there is none.
 */
export function boughtForBatteryLine(
  h: ConsumptionHeadline,
  unit: EnergyUnit,
  locale: string,
  t: Translate,
): string | null {
  if (h.boughtForBatteryWh === null) return null;
  return t(unit === "eur" ? "energy.headline.boughtEur" : "energy.headline.boughtWh", {
    value: formatWh(h.boughtForBatteryWh, locale),
  });
}

/** What today's forecast says, summed over every declared array. */
export interface TodayForecast {
  /** Expected energy for the whole local day, kWh. */
  totalKwh: number;
  /** The largest expected hour, kWh — the Production day view's axis floor. */
  peakHourKwh: number;
}

/**
 * Today's expected production across the declared arrays, or null when none
 * has a curve for today. Each curve point is one hour's mean power, so its
 * watts are that hour's watt-hours; arrays are summed hour by hour before the
 * peak is taken, since two arrays peak at the same hour.
 */
export function todayForecast(
  responses: readonly PvForecastResponse[],
  now: Date = new Date(),
): TodayForecast | null {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);

  const byHour = new Map<number, number>();
  for (const r of responses) {
    if (!r.active) continue;
    for (const p of r.curve) {
      const ms = Date.parse(p.at);
      if (!Number.isFinite(ms) || ms < start.getTime() || ms >= end.getTime()) continue;
      if (!Number.isFinite(p.watts)) continue;
      byHour.set(ms, (byHour.get(ms) ?? 0) + p.watts);
    }
  }
  if (byHour.size === 0) return null;

  let totalWh = 0;
  let peakWh = 0;
  for (const wh of byHour.values()) {
    totalWh += wh;
    if (wh > peakWh) peakWh = wh;
  }
  if (totalWh <= 0) return null;
  return { totalKwh: totalWh / 1000, peakHourKwh: peakWh / 1000 };
}

/**
 * The Production chart's Y ticks: a step per period, the top rounded up from
 * the largest bar. On the day view `floorKwh` (today's forecast peak hour)
 * lifts that top, so a morning's first bars sit in the frame of the day they
 * announce instead of filling a 0.5 kWh one (FR-E6.2).
 */
export function productionYTicks(maxBarKwh: number, period: string, floorKwh = 0): number[] {
  const stepByPeriod: Record<string, number> = { day: 0.5, week: 5, month: 10, year: 200 };
  const step = stepByPeriod[period] ?? 0.5;
  const floor = period === "day" ? floorKwh : 0;
  const top = Math.ceil(Math.max(maxBarKwh, floor, step) / step) * step;
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
}

/**
 * The words beside the total: « aujourd'hui », « cette semaine »… for the
 * running period, the period's own label (« 7 novembre 2026 ») for a past
 * one, where « aujourd'hui » would be false.
 */
export function periodContextLabel(
  period: SelectorPeriod,
  date: string,
  locale: string,
  t: (key: string) => string,
): string {
  return canGoForward(date, period)
    ? formatDateLabel(date, period, locale)
    : t(`energy.headline.current.${period}`);
}

import type {
  BilanArbiter,
  BilanComparison,
  BilanFee,
  BilanPeriod,
  BilanPoint,
  BilanPriceSpan,
  BilanUsageRow,
  EnergyBilanResponse,
  EnergyByUsagePoint,
  EnergyPoint,
  EnergyTotals,
  TariffPrices,
} from "../shared/types.js";
import { localDateStr } from "../shared/local-date.js";
import type { ArbiterGainRow } from "./arbiter-gain-store.js";
import { computeCost } from "./cost-calculator.js";
import { gridSide, hasBatteryFigures } from "./pricing.js";

// Spec 200 — the Energy Bilan, computed from what /energy/history and
// /energy/by-usage already read. Pure: the route does the queries.
//
// A history point prices the WHOLE consumption of its bucket (spec 123), solar
// included, while the totals price only the grid side. So one point splits
// exactly into what was paid (its cost times the grid share) and what solar
// avoided (its cost times the self-consumed share): bill + avoided is the sum
// of the points' costs, by construction.
//
// Spec 258: with a home battery, a point is paid at its measured import, the
// battery saves the value of what it gave less the price of its charge from the
// grid, and the sun avoided the rest. The three add up to the point's cost.

const DAY_MS = 86_400_000;
/** A month compares only with this many days at most without data, in both
 *  years: a meter installed on April 28 must not make "April" comparable. */
const MAX_MISSING_DAYS = 2;
/** The month projection waits for two complete days of data (spec 200 FR3). */
const PROJECTION_MIN_ELAPSED_MS = 2 * DAY_MS;

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function consumptionOf(p: EnergyPoint): number {
  return p.hp + p.hc;
}

export interface PointSplit {
  paidHp: number;
  paidHc: number;
  avoided: number;
  /** Self-consumed share of the point's consumption, in [0, 1]. */
  share: number;
  /** The point's blended price, € per kWh. */
  rate: number;
  /** Spec 258: only for a point with a home battery's figures. */
  battery?: {
    /** € it saved, net of its charge from the grid; can be negative. */
    avoided: number;
    /** Share of the consumption's cost paid to the grid when it was used. */
    paidShare: number;
  };
}

/** Split one history point into paid (grid) and avoided (solar) €. */
export function splitPoint(p: EnergyPoint): PointSplit {
  if (hasBatteryFigures(p)) return splitBatteryPoint(p);
  const conso = consumptionOf(p);
  if (conso <= 0) return { paidHp: 0, paidHc: 0, avoided: 0, share: 0, rate: 0 };
  // A meter skew can report more self-consumption than consumption: clamp.
  const share = Math.min(1, Math.max(0, p.autoconso / conso));
  const rate = (p.cost_total * 1000) / conso;
  return {
    paidHp: p.cost_hp * (1 - share),
    paidHc: p.cost_hc * (1 - share),
    avoided: p.cost_total * share,
    share,
    rate,
  };
}

/**
 * Spec 258: the split of a point that carries a home battery's figures. The
 * battery's part is measured at each tariff, so the sun's is what remains: the
 * three are the same from hours, days or months.
 */
function splitBatteryPoint(p: EnergyPoint): PointSplit {
  const conso = consumptionOf(p);
  const paidHp = p.cost_grid_hp ?? 0;
  const paidHc = p.cost_grid_hc ?? 0;
  const paid = paidHp + paidHc;
  const charge = p.cost_battery_from_grid ?? 0;
  const saved = (p.cost_battery_to_house ?? 0) - charge;
  return {
    paidHp,
    paidHc,
    // Without sun, only the rounding of the four costs would be left.
    avoided: p.autoconso > 0 ? Math.max(0, p.cost_total - paid - saved) : 0,
    share: conso > 0 ? Math.min(1, Math.max(0, p.autoconso / conso)) : 0,
    rate: conso > 0 ? (p.cost_total * 1000) / conso : 0,
    battery: {
      avoided: saved,
      // What charged the battery is no meter's consumption: a usage pays its
      // part of the import that went straight to the house.
      paidShare: p.cost_total > 0 ? Math.min(1, Math.max(0, (paid - charge) / p.cost_total)) : 0,
    },
  };
}

/** Spec 207 — the Wh bought from the grid over these points: each point's
 *  consumption times its grid share (points carry the whole house, solar
 *  included), or its measured import with a home battery (spec 258). Never
 *  negative: the share is clamped. */
export function gridWhOf(points: EnergyPoint[]): number {
  return points.reduce((s, p) => {
    if (hasBatteryFigures(p)) {
      const grid = gridSide(p);
      return s + grid.hp + grid.hc;
    }
    return s + consumptionOf(p) * (1 - splitPoint(p).share);
  }, 0);
}

/** What the grid cost over these points, €. */
export function billOf(points: EnergyPoint[]): number {
  return points.reduce((s, p) => {
    const sp = splitPoint(p);
    return s + sp.paidHp + sp.paidHc;
  }, 0);
}

function hasData(points: EnergyPoint[]): boolean {
  return points.some((p) => consumptionOf(p) > 0);
}

/** Spec 207 — the self-consumed solar Wh, each point clamped to its consumption
 *  (a meter skew never counts more solar than the house used). */
export function solarWhOf(points: EnergyPoint[]): number {
  return points.reduce((s, p) => s + Math.min(Math.max(0, p.autoconso), consumptionOf(p)), 0);
}

/** Do these daily points cover the month starting `start`, but for MAX_MISSING_DAYS? */
function coversMonth(daily: EnergyPoint[], start: Date): boolean {
  const length = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  return daily.filter((p) => consumptionOf(p) > 0).length >= length - MAX_MISSING_DAYS;
}

/** Day view: the average bill of the reference days that have consumption. */
export function dayComparison(previousDays: EnergyPoint[]): BilanComparison | null {
  const days = previousDays.filter((p) => consumptionOf(p) > 0);
  if (days.length === 0) return null;
  return {
    kind: "days",
    days: days.length,
    averageBill: round4(billOf(days) / days.length),
    averageGridWh: Math.round(gridWhOf(days) / days.length),
  };
}

/** Month view: the pace projection (current month) and the same month a year
 *  earlier. `gridWh` is the period's grid Wh (the totals'), projected at the
 *  bill's pace. */
export function monthComparison(
  bill: number,
  points: EnergyPoint[],
  from: Date,
  to: Date,
  now: number,
  previousYear: EnergyPoint[],
  gridWh: number = gridWhOf(points),
): BilanComparison {
  const start = from.getTime();
  const end = to.getTime();
  // The daily bucket is written once a day, so the bill holds the days up to
  // the last one with data, not today's hours: measure the pace over those.
  let covered = start;
  for (const p of points) {
    if (consumptionOf(p) <= 0) continue;
    const next = new Date(p.time);
    next.setDate(next.getDate() + 1);
    covered = Math.max(covered, next.getTime());
  }
  const elapsed = Math.min(covered, now) - start;
  const projects = now < end && elapsed >= PROJECTION_MIN_ELAPSED_MS;
  const pace = (end - start) / elapsed;
  const previous = hasData(previousYear);
  return {
    kind: "month",
    projectedBill: projects ? round4(bill * pace) : null,
    previousYearBill: previous ? round4(billOf(previousYear)) : null,
    projectedGridWh: projects ? Math.round(gridWh * pace) : null,
    previousYearGridWh: previous ? Math.round(gridWhOf(previousYear)) : null,
    // The year view's rule: both months have data on all days but two.
    comparable:
      previous &&
      coversMonth(points, from) &&
      coversMonth(previousYear, new Date(from.getFullYear() - 1, from.getMonth(), 1)),
  };
}

/** The local "YYYY-MM" of a bucket start. */
function monthKey(time: string): string {
  return localDateStr(new Date(time)).slice(0, 7);
}

/** The local end of the month a bucket starts. */
function monthEnd(time: string): number {
  const d = new Date(time);
  return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
}

/** Days with consumption per local month ("MM", the year left out). */
function daysWithData(daily: EnergyPoint[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of daily) {
    if (consumptionOf(p) <= 0) continue;
    const key = monthKey(p.time).slice(5);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Is this monthly bucket covered by daily data, but for MAX_MISSING_DAYS? */
function covered(month: EnergyPoint, counts: Map<string, number>): boolean {
  const d = new Date(month.time);
  const length = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return (counts.get(monthKey(month.time).slice(5)) ?? 0) >= length - MAX_MISSING_DAYS;
}

/** Daily data of both years, to tell a complete month from a partial one. */
export interface YearCoverage {
  current: EnergyPoint[];
  previous: EnergyPoint[];
}

/**
 * Year view: the months fully elapsed that are covered by data in both years.
 * `points` and `previousYear` are the 12 monthly buckets of their year.
 */
export function yearComparison(
  points: EnergyPoint[],
  previousYear: EnergyPoint[],
  coverage: YearCoverage,
  now: number,
): BilanComparison | null {
  const current = daysWithData(coverage.current);
  const previous = daysWithData(coverage.previous);
  const months: string[] = [];
  let bill = 0;
  let previousYearBill = 0;
  let gridWh = 0;
  let previousYearGridWh = 0;
  points.forEach((p, i) => {
    const prev = previousYear[i];
    if (!prev || monthEnd(p.time) > now) return;
    if (!covered(p, current) || !covered(prev, previous)) return;
    months.push(monthKey(p.time));
    bill += billOf([p]);
    previousYearBill += billOf([prev]);
    gridWh += gridWhOf([p]);
    previousYearGridWh += gridWhOf([prev]);
  });
  if (months.length === 0) return null;
  return {
    kind: "year",
    months,
    bill: round4(bill),
    previousYearBill: round4(previousYearBill),
    gridWh: Math.round(gridWh),
    previousYearGridWh: Math.round(previousYearGridWh),
  };
}

export interface UsageSeries {
  /** Null for "other". */
  id: string | null;
  name: string;
  colorIndex: number | null;
  /** Aligned on the history points (same buckets, same order). */
  points: EnergyByUsagePoint[];
}

/**
 * Each meter's Wh priced and split per point, sorted by paid € (spec 200 FR7).
 * Spec 258: with a home battery, "avoided" is what the sun and the battery fed;
 * the charge bought from the grid belongs to no usage, so the rows' paid adds
 * up to the bill less that charge.
 */
export function usageRows(series: UsageSeries[], points: EnergyPoint[]): BilanUsageRow[] {
  const splits = points.map(splitPoint);
  const rows = series.map((s) => {
    let wh = 0;
    let paid = 0;
    let avoided = 0;
    s.points.forEach((pt, i) => {
      const sp = splits[i];
      if (!sp) return;
      wh += pt.wh;
      const paidShare = sp.battery?.paidShare ?? 1 - sp.share;
      paid += (pt.wh / 1000) * sp.rate * paidShare;
      avoided += (pt.wh / 1000) * sp.rate * (sp.battery ? 1 - paidShare : sp.share);
    });
    return {
      id: s.id,
      name: s.name,
      colorIndex: s.colorIndex,
      wh: Math.round(wh),
      paid: round4(paid),
      avoided: round4(avoided),
    };
  });
  return rows.filter((r) => r.wh > 0).sort((a, b) => b.paid - a.paid);
}

/**
 * The arbiter tile: the period's gain and how much of it was measured.
 *
 * Spec 202 — the gain is booked in Wh, peak and off-peak, and priced here with
 * the prices of each row's day (`pricesOf`). `avoidedEur` is what a row booked
 * in euros before that, kept as booked: a row of the upgrade day holds both.
 */
export function arbiterTile(
  enabled: boolean,
  since: string | null,
  rows: ArbiterGainRow[],
  fromDay: string,
  toDay: string,
  nameOf: (equipmentId: string) => string | null,
  pricesOf: (day: string) => TariffPrices,
): BilanArbiter {
  const measured: BilanArbiter["measured"] =
    since === null || since > toDay ? "none" : since <= fromDay ? "full" : "partial";
  const byLoad = new Map<string, { solarWh: number; avoided: number }>();
  for (const r of rows) {
    if (r.day < fromDay || r.day > toDay) continue;
    const acc = byLoad.get(r.equipmentId) ?? { solarWh: 0, avoided: 0 };
    acc.solarWh += r.solarWh;
    acc.avoided += r.avoidedEur + computeCost(r.solarHpWh, r.solarHcWh, pricesOf(r.day)).cost_total;
    byLoad.set(r.equipmentId, acc);
  }
  const loads = [...byLoad.entries()]
    .map(([equipmentId, v]) => ({
      equipmentId,
      name: nameOf(equipmentId),
      solarWh: Math.round(v.solarWh),
      avoided: round4(v.avoided),
    }))
    .sort((a, b) => b.avoided - a.avoided);
  return {
    enabled,
    since,
    measured,
    solarWh: loads.reduce((s, l) => s + l.solarWh, 0),
    avoided: round4(loads.reduce((s, l) => s + l.avoided, 0)),
    loads,
  };
}

export interface BilanInput {
  period: BilanPeriod;
  from: Date;
  to: Date;
  resolution: EnergyBilanResponse["resolution"];
  now: number;
  tariffConfigured: boolean;
  prices: TariffPrices;
  hasProduction: boolean;
  points: EnergyPoint[];
  totals: EnergyTotals;
  /** Day: the 7 days before (1 d). Month: the same month a year earlier (1 d).
   *  Year: the previous year (1 mo). */
  reference: EnergyPoint[];
  /** Year only: daily points of both years (FR3, complete months). */
  coverage?: YearCoverage;
  usage: UsageSeries[];
  arbiter: BilanArbiter;
  /** Spec 205 — the prorated fixed fee, passed through (the route computes it). */
  fee: BilanFee | null;
  /** Spec 205 — the versions over the period, passed through. */
  priceSpans: BilanPriceSpan[];
}

export function computeBilan(input: BilanInput): EnergyBilanResponse {
  const { period, points, totals, reference, now } = input;
  const yearRef = period === "year" ? reference : null;
  const coverage = input.coverage ?? { current: [], previous: [] };
  const previousCounts = daysWithData(coverage.previous);
  const bilanPoints: BilanPoint[] = points.map((p, i) => {
    const sp = splitPoint(p);
    const point: BilanPoint = {
      time: p.time,
      paidHp: round4(sp.paidHp),
      paidHc: round4(sp.paidHc),
      avoided: round4(sp.avoided),
    };
    if (sp.battery) point.avoidedBattery = round4(sp.battery.avoided);
    if (yearRef) {
      const prev = yearRef[i];
      // A partial month of the previous year is no reference: no tick.
      point.previousYearBill =
        prev && covered(prev, previousCounts) ? round4(billOf([prev])) : null;
    }
    return point;
  });

  let comparison: BilanComparison | null;
  if (period === "day") comparison = dayComparison(reference);
  else if (period === "month")
    comparison = monthComparison(
      totals.cost_total,
      points,
      input.from,
      input.to,
      now,
      reference,
      totals.total_hp + totals.total_hc,
    );
  else comparison = yearComparison(points, reference, coverage, now);

  const solarWh = solarWhOf(points);
  // Spec 258: undefined without a battery's figures, and then no field at all.
  const batteryWh = totals.total_battery_to_house;
  const fromGridWh = totals.total_battery_from_grid ?? 0;
  return {
    period,
    from: input.from.toISOString(),
    to: input.to.toISOString(),
    resolution: input.resolution,
    tariffConfigured: input.tariffConfigured,
    prices: input.prices,
    hasProduction: input.hasProduction,
    bill: { total: totals.cost_total, hp: totals.cost_hp, hc: totals.cost_hc },
    avoided: round4(points.reduce((s, p) => s + splitPoint(p).avoided, 0)),
    selfConsumedWh: Math.round(totals.total_autoconso),
    ...(batteryWh !== undefined
      ? {
          batteryAvoided: round4(
            points.reduce((s, p) => s + (splitPoint(p).battery?.avoided ?? 0), 0),
          ),
          batteryToHouseWh: Math.round(batteryWh),
        }
      : {}),
    points: bilanPoints,
    comparison,
    usage: usageRows(input.usage, points),
    arbiter: input.arbiter,
    fee: input.fee,
    priceSpans: input.priceSpans,
    // Spec 207 — the totals are grid-only: add the self-consumed solar.
    energy: {
      gridHpWh: Math.round(totals.total_hp),
      gridHcWh: Math.round(totals.total_hc),
      solarWh: Math.round(solarWh),
      ...(batteryWh !== undefined
        ? {
            batteryWh: Math.round(batteryWh),
            batteryFromGridWh: Math.round(fromGridWh),
            batteryFromGridHpWh: Math.round(totals.total_battery_from_grid_hp ?? 0),
            batteryFromGridHcWh: Math.round(totals.total_battery_from_grid_hc ?? 0),
          }
        : {}),
      consumedWh: Math.round(
        totals.total_hp + totals.total_hc + solarWh + (batteryWh ?? 0) - fromGridWh,
      ),
    },
  };
}

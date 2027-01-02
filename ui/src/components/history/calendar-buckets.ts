import type { HistoryPoint } from "../../types";
import { currentLocale, formatClockTime, formatRange } from "../../lib/format";
import type { ChartRow } from "./chart-utils";
import { familyOf, periodToWindow, type Period } from "./history-utils";

// ============================================================
// Calendar bars (spec 277)
// ============================================================
//
// Rain and energy are amounts: what a bar says depends on how long it covers.
// The period chosen decides it, not the points received: a day is cut in hours,
// a week and a month in days, a year in months, and a bucket without data keeps
// its place on the axis.

export type Resolution = "raw" | "1h" | "1d";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** How long one history point covers. */
const SPAN_MS: Record<Resolution, number> = { raw: 0, "1h": HOUR_MS, "1d": DAY_MS };

/** One bar's place on the axis: `[start, end)`, epoch ms. */
export interface CalendarBucket {
  start: number;
  end: number;
}

/** The instant a bar stands for on the axis: the middle of its bucket. */
export function bucketMiddle(bucket: CalendarBucket): number {
  return (bucket.start + bucket.end) / 2;
}

/**
 * The buckets of a period, in order and without a gap: the hours of a day (23
 * or 25 when the clock changes), the days of a week or a month, the months of a
 * year. Days and months follow the local calendar, whatever their length.
 */
export function calendarBuckets(dateStr: string, period: Period): CalendarBucket[] {
  const { from, to } = periodToWindow(dateStr, period);
  const buckets: CalendarBucket[] = [];
  let start = from;
  while (start < to) {
    let end: Date;
    if (period === "day") {
      end = new Date(start.getTime() + HOUR_MS);
    } else {
      end = new Date(start);
      if (period === "year") end.setMonth(end.getMonth() + 1);
      else end.setDate(end.getDate() + 1);
    }
    buckets.push({ start: start.getTime(), end: Math.min(end.getTime(), to.getTime()) });
    start = end;
  }
  return buckets;
}

/** Index of the bucket holding `time`, -1 outside the period. */
export function bucketIndexAt(buckets: readonly CalendarBucket[], time: number): number {
  return buckets.findIndex((b) => time >= b.start && time < b.end);
}

/**
 * The total of each bucket, null where nothing was received: an hour still to
 * come is not an hour without rain.
 *
 * Cumulative points are stamped at the start of the hour or day they cover, so
 * each goes to the bucket that holds its middle. A viewer a few hours away from
 * the house still gets each of its days on the right bar.
 */
export function sumIntoBuckets(
  points: readonly HistoryPoint[],
  resolution: Resolution,
  buckets: readonly CalendarBucket[],
): (number | null)[] {
  const sums: (number | null)[] = buckets.map(() => null);
  for (const p of points) {
    const index = bucketIndexAt(buckets, Date.parse(p.time) + SPAN_MS[resolution] / 2);
    if (index >= 0 && Number.isFinite(p.value)) sums[index] = (sums[index] ?? 0) + p.value;
  }
  return sums;
}

/** The sum of the bars, null when none has a value. */
export function bucketsTotal(values: readonly (number | null)[]): number | null {
  const known = values.filter((v) => v !== null);
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
}

/** What to ask the history for, so that it can be added up into the period's buckets. */
export function barAggregation(period: Period): "1h" | "1d" {
  return period === "day" || period === "week" ? "1h" : "1d";
}

// ============================================================
// Curves beside the bars
// ============================================================
//
// An averaged measurement is stamped at the END of the hour or UTC day it covers.
// Alone on a chart nobody sees it; over daily bars, the mean of the 5th would sit
// on the bar of the 6th. Beside bars, each mean is drawn in the middle of what it
// covers.

/**
 * What to ask the history for a curve drawn beside bars: the usual resolution, and
 * a window that holds the means of the period's last hour or day, stamped at its end.
 *
 * Hours are asked by name: `auto` gives days for the 169 hours of the week the
 * clock goes back. Power over a day is raw, and what is not a measurement may be
 * a state read raw: both are asked as they are, on the period itself.
 */
export function curveRequest(
  window: { from: Date; to: Date },
  period: Period,
  category: string,
): { from: Date; to: Date; aggregation: "1h" | "auto" } {
  const shift = (d: Date, ms: number) => new Date(d.getTime() + ms);
  if (familyOf(category) !== "measurements" || (period === "day" && category === "power")) {
    return { ...window, aggregation: "auto" };
  }
  if (period === "day" || period === "week") {
    return {
      from: shift(window.from, HOUR_MS),
      to: shift(window.to, HOUR_MS),
      aggregation: "1h",
    };
  }
  return { from: window.from, to: shift(window.to, DAY_MS), aggregation: "auto" };
}

/** The means moved to the middle of what they cover, those outside the period left out. */
export function centreMeans(
  points: readonly HistoryPoint[],
  resolution: Resolution,
  buckets: readonly CalendarBucket[],
): HistoryPoint[] {
  const centred: HistoryPoint[] = [];
  for (const p of points) {
    const time = Date.parse(p.time) - SPAN_MS[resolution] / 2;
    if (bucketIndexAt(buckets, time) < 0) continue;
    centred.push({ ...p, time: new Date(time).toISOString() });
  }
  return centred;
}

/**
 * Add the bars to the rows of the curves.
 *
 * A bar is drawn from its bucket, not from its row: the row only carries its
 * value. So it goes on the curve row nearest the middle of the bucket, where the
 * tooltip finds both. A bucket without a curve point gets a row of its own, even
 * empty, for the pointer not to jump to the next bar.
 */
export function addBarsToRows(
  rows: readonly ChartRow[],
  buckets: readonly CalendarBucket[],
  bars: Readonly<Record<string, readonly (number | null)[]>>,
): ChartRow[] {
  const result = rows.map((row) => ({ ...row }));
  const nearest: (ChartRow | undefined)[] = buckets.map(() => undefined);
  for (const row of result) {
    const index = bucketIndexAt(buckets, row.time);
    if (index < 0) continue;
    const middle = bucketMiddle(buckets[index]);
    const held = nearest[index];
    if (!held || Math.abs(row.time - middle) < Math.abs(held.time - middle)) nearest[index] = row;
  }
  buckets.forEach((bucket, index) => {
    let row = nearest[index];
    if (!row) {
      row = { time: bucketMiddle(bucket) };
      result.push(row);
    }
    for (const [id, values] of Object.entries(bars)) {
      const value = values[index];
      if (value !== null) row[id] = value;
    }
  });
  return result.sort((a, b) => a.time - b.time);
}

// ============================================================
// Words
// ============================================================

/** A bar's label on the axis. */
export function bucketTick(bucket: CalendarBucket, period: Period): string {
  const d = new Date(bucket.start);
  switch (period) {
    case "day":
      return formatClockTime(d);
    case "week":
      return d.toLocaleDateString(currentLocale(), { weekday: "short", day: "numeric" });
    case "month":
      return d.toLocaleDateString(currentLocale(), { day: "numeric", month: "short" });
    case "year":
      return d.toLocaleDateString(currentLocale(), { month: "short" });
  }
}

/** What a bar covers, in full, for the tooltip. */
export function bucketLabel(bucket: CalendarBucket, period: Period): string {
  const d = new Date(bucket.start);
  switch (period) {
    case "day":
      return formatRange(formatClockTime(d), formatClockTime(bucket.end));
    case "week":
    case "month":
      return dayLabel(d);
    case "year":
      return d.toLocaleDateString(currentLocale(), { month: "long", year: "numeric" });
  }
}

function dayLabel(d: Date): string {
  return d.toLocaleDateString(currentLocale(), {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

/** When a curve point was read, no finer than what it covers. */
export function pointLabel(time: number, resolution: Resolution): string {
  const d = new Date(time);
  if (resolution === "1d") return dayLabel(d);
  if (resolution === "1h") {
    const start = time - HOUR_MS / 2;
    return `${dayLabel(d)}, ${formatRange(formatClockTime(start), formatClockTime(start + HOUR_MS))}`;
  }
  return `${dayLabel(d)}, ${formatClockTime(d)}`;
}

/** Whether a curve point covers just what a bar does: one label then says both. */
export function sameSpan(resolution: Resolution, period: Period): boolean {
  if (resolution === "1h") return period === "day";
  return resolution === "1d" && (period === "week" || period === "month");
}

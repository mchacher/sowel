import { afterAll, describe, expect, it } from "vitest";
import {
  addBarsToRows,
  barAggregation,
  bucketIndexAt,
  bucketMiddle,
  bucketsTotal,
  calendarBuckets,
  centreMeans,
  curveRequest,
  sameSpan,
  sumIntoBuckets,
} from "./calendar-buckets";
import { periodToWindow } from "./history-utils";

// The calendar is the local one: a zone with a clock change, whatever the machine.
// Set before any date is made, and given back to the other test files.
const TZ = process.env.TZ;
process.env.TZ = "Europe/Paris";
afterAll(() => {
  if (TZ === undefined) delete process.env.TZ;
  else process.env.TZ = TZ;
});

const HOUR = 3_600_000;
const point = (d: Date, value: number) => ({ time: d.toISOString(), value });

describe("calendarBuckets", () => {
  it.each([
    ["day", "2026-11-10", 24],
    ["week", "2026-11-10", 7],
    ["month", "2026-11-10", 30],
    ["month", "2026-02-10", 28],
    ["month", "2028-02-10", 29],
    ["year", "2026-11-10", 12],
  ] as const)("cuts a %s (%s) in %i, edge to edge", (period, date, count) => {
    const buckets = calendarBuckets(date, period);
    const { from, to } = periodToWindow(date, period);
    expect(buckets).toHaveLength(count);
    expect(buckets[0].start).toBe(from.getTime());
    expect(buckets[count - 1].end).toBe(to.getTime());
    for (let i = 1; i < count; i++) expect(buckets[i].start).toBe(buckets[i - 1].end);
  });

  it("has 23 hours the day the clock goes forward, 25 the day it goes back", () => {
    expect(calendarBuckets("2026-03-29", "day")).toHaveLength(23);
    expect(calendarBuckets("2026-10-25", "day")).toHaveLength(25);
  });

  it("starts every day at local midnight across a clock change", () => {
    for (const date of ["2026-03-29", "2026-10-25"]) {
      const buckets = calendarBuckets(date, "month");
      expect(buckets).toHaveLength(31);
      expect(buckets.every((b) => new Date(b.start).getHours() === 0)).toBe(true);
    }
  });

  it("starts the week on Monday", () => {
    const [monday] = calendarBuckets("2027-01-03", "week");
    expect(new Date(monday.start)).toEqual(new Date(2026, 11, 28));
  });
});

describe("sumIntoBuckets", () => {
  it("adds the hours of a week up per day, and keeps the days without data", () => {
    const buckets = calendarBuckets("2026-11-10", "week");
    const sums = sumIntoBuckets(
      [
        point(new Date(2026, 10, 9, 0), 1),
        point(new Date(2026, 10, 9, 23), 2),
        point(new Date(2026, 10, 11, 12), 4),
      ],
      "1h",
      buckets,
    );
    expect(sums).toEqual([3, null, 4, null, null, null, null]);
    expect(bucketsTotal(sums)).toBe(7);
  });

  it("adds the days of a year up per month", () => {
    const buckets = calendarBuckets("2026-11-10", "year");
    const sums = sumIntoBuckets(
      [
        point(new Date(2026, 0, 1), 1),
        point(new Date(2026, 0, 31), 2),
        point(new Date(2026, 9, 31), 4),
        point(new Date(2026, 11, 31), 8),
      ],
      "1d",
      buckets,
    );
    expect(sums[0]).toBe(3);
    expect(sums[9]).toBe(4);
    expect(sums[11]).toBe(8);
    expect(sums.filter((v) => v === null)).toHaveLength(9);
  });

  it("leaves out what is before or after the period", () => {
    const buckets = calendarBuckets("2027-01-02", "day");
    const sums = sumIntoBuckets(
      [
        point(new Date(2027, 0, 1, 23), 1),
        point(new Date(2027, 0, 2, 0), 2),
        point(new Date(2027, 0, 2, 23), 4),
        point(new Date(2027, 0, 3, 0), 8),
      ],
      "1h",
      buckets,
    );
    expect(sums[0]).toBe(2);
    expect(sums[23]).toBe(4);
    expect(bucketsTotal(sums)).toBe(6);
  });

  it("puts each hour of a 25 h day in its own bar", () => {
    const buckets = calendarBuckets("2026-10-25", "day");
    const midnight = new Date(2026, 9, 25).getTime();
    const points = Array.from({ length: 25 }, (_, i) => point(new Date(midnight + i * HOUR), 1));
    expect(sumIntoBuckets(points, "1h", buckets)).toEqual(Array(25).fill(1));
  });

  it("keeps the days of a house in another zone on their own bar", () => {
    // Midnight in Athens is 23:00 the day before in Paris.
    const buckets = calendarBuckets("2026-11-10", "month");
    const sums = sumIntoBuckets([{ time: "2026-11-09T22:00:00Z", value: 5 }], "1d", buckets);
    expect(sums.indexOf(5)).toBe(9);
  });

  it("tells no data from a total of zero", () => {
    const buckets = calendarBuckets("2026-11-10", "day");
    expect(bucketsTotal(sumIntoBuckets([], "1h", buckets))).toBeNull();
    expect(bucketsTotal(sumIntoBuckets([point(new Date(2026, 10, 10), 0)], "1h", buckets))).toBe(0);
  });
});

describe("what is asked of the history", () => {
  it("asks for hours up to a week, for days beyond", () => {
    expect(["day", "week", "month", "year"].map((p) => barAggregation(p as "day"))).toEqual([
      "1h",
      "1h",
      "1d",
      "1d",
    ]);
  });

  it("asks for the means of a curve's last hour or day, stamped at its end", () => {
    const hours = { aggregation: "1h" as const };
    // The week the clock goes back has 169 hours: `auto` would give days.
    for (const [date, period] of [
      ["2026-11-10", "day"],
      ["2026-10-25", "week"],
    ] as const) {
      const { from, to } = periodToWindow(date, period);
      expect(curveRequest({ from, to }, period, "temperature")).toEqual({
        from: new Date(from.getTime() + HOUR),
        to: new Date(to.getTime() + HOUR),
        ...hours,
      });
    }
    const month = periodToWindow("2026-11-10", "month");
    expect(curveRequest(month, "month", "temperature")).toEqual({
      from: month.from,
      to: new Date(month.to.getTime() + 24 * HOUR),
      aggregation: "auto",
    });
  });

  it("asks for a curve that may be raw over the period itself", () => {
    const day = periodToWindow("2026-11-10", "day");
    expect(curveRequest(day, "day", "power")).toEqual({ ...day, aggregation: "auto" });
    const week = periodToWindow("2026-11-10", "week");
    expect(curveRequest(week, "week", "opening_state")).toEqual({ ...week, aggregation: "auto" });
  });
});

describe("curves beside the bars", () => {
  const november = calendarBuckets("2026-11-10", "month");

  it("puts a daily mean, stamped at the end of its day, on the bar of that day", () => {
    const means = centreMeans(
      [
        { time: "2026-11-01T00:00:00Z", value: 1 }, // October 31
        { time: "2026-11-06T00:00:00Z", value: 2, min: 0, max: 4 }, // November 5
        { time: "2026-12-01T00:00:00Z", value: 3 }, // November 30
      ],
      "1d",
      november,
    );
    expect(means.map((p) => bucketIndexAt(november, Date.parse(p.time)))).toEqual([4, 29]);
    expect(means[0]).toMatchObject({ value: 2, min: 0, max: 4 });
  });

  it("leaves raw points where they are", () => {
    const day = calendarBuckets("2026-11-10", "day");
    const raw = point(new Date(2026, 10, 10, 9, 5), 1);
    expect(centreMeans([raw], "raw", day)).toEqual([raw]);
  });

  it("puts a bar on the curve row nearest its middle, and a row in an empty bucket", () => {
    const buckets = calendarBuckets("2026-11-10", "week");
    const at = (day: number, hour: number) => new Date(2026, 10, day, hour).getTime();
    const curve = [
      { time: at(9, 1), t: 10 },
      { time: at(9, 13), t: 11 },
      { time: at(9, 22), t: 12 },
    ];
    const rows = addBarsToRows(curve, buckets, { rain: [5, null, 6, null, null, null, null] });
    expect(rows).toHaveLength(3 + 6);
    expect(rows[1]).toEqual({ time: at(9, 13), t: 11, rain: 5 });
    expect(rows[0]).not.toHaveProperty("rain");
    expect(rows[3]).toEqual({ time: bucketMiddle(buckets[1]) });
    expect(rows[4]).toEqual({ time: bucketMiddle(buckets[2]), rain: 6 });
    expect(curve[1]).not.toHaveProperty("rain");
  });

  it("knows when a curve point covers just what a bar does", () => {
    expect(sameSpan("1h", "day")).toBe(true);
    expect(sameSpan("1d", "month")).toBe(true);
    expect(sameSpan("1h", "week")).toBe(false);
    expect(sameSpan("1d", "year")).toBe(false);
    expect(sameSpan("raw", "day")).toBe(false);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAggregatedFluxQuery,
  buildFluxQuery,
  onePointPerTime,
  buildLastBeforeQuery,
  applyDiscreteBoundaries,
  queryHistory,
  querySparkline,
  queryZoneSparkline,
  queryHistorizedAliases,
} from "./history-query.js";
import type { HistoryPoint } from "../shared/types.js";
import { createLogger } from "../core/logger.js";
import type { InfluxClient } from "../core/influx-client.js";

const logger = createLogger("silent").logger;

const baseParams = {
  bucket: "sowel",
  equipmentId: "eq-1",
  alias: "sum_rain_24",
  from: new Date("2026-05-01T00:00:00Z"),
  to: new Date("2026-06-01T00:00:00Z"),
};

/**
 * Build a fake InfluxClient. `rows` is the list of row objects each query
 * iteration should yield; `capture` (optional) records every Flux string run.
 * Pass `configured: false` to simulate an unconfigured client.
 */
function makeInflux(options: {
  rows?: Record<string, unknown>[];
  /** Rows returned specifically for the discrete carry-in `last()` query, so a
   *  test can prove the anchor value comes from *before* the window rather than
   *  leaking the in-window rows. Falls back to `rows` when omitted. */
  lastRows?: Record<string, unknown>[];
  capture?: string[];
  configured?: boolean;
  throwOnQuery?: boolean;
  /** Throw only for the queries this predicate matches (e.g. a missing bucket). */
  throwWhen?: (flux: string) => boolean;
  /** Yield the first row, then throw, for the queries this predicate matches. */
  failAfterFirstRowWhen?: (flux: string) => boolean;
}): InfluxClient {
  const {
    rows = [],
    lastRows,
    capture,
    configured = true,
    throwOnQuery = false,
    throwWhen,
    failAfterFirstRowWhen,
  } = options;

  const queryApi = {
    iterateRows(flux: string) {
      capture?.push(flux);
      if (throwOnQuery || throwWhen?.(flux)) throw new Error("influx boom");
      const out = lastRows && flux.includes("|> last()") ? lastRows : rows;
      const failMidway = failAfterFirstRowWhen?.(flux) ?? false;
      return {
        async *[Symbol.asyncIterator]() {
          for (const row of out) {
            yield { values: row, tableMeta: { toObject: (v: unknown) => v } };
            if (failMidway) throw new Error("influx boom mid-stream");
          }
        },
      };
    },
  };

  return {
    getConfig: () => (configured ? { org: "sowel-org", bucket: "sowel" } : null),
    getClient: () => (configured ? { getQueryApi: () => queryApi } : null),
  } as unknown as InfluxClient;
}

describe("buildFluxQuery", () => {
  describe("raw bucket", () => {
    it("filters on value_number for raw resolution", () => {
      const flux = buildFluxQuery({
        ...baseParams,
        resolution: "raw",
      });
      expect(flux).toContain('_field == "value_number"');
      expect(flux).not.toContain("aggregateWindow");
      // Spec 264 — the category is a tag: one renamed in the window is two
      // series, to be put on one line before they are sorted and cut.
      expect(flux).toMatch(/group\(\)\s+\|> sort\(columns: \["_time"\]\)\s+\|> limit/);
    });

    it("aggregates with sum on raw bucket fallback for cumulative categories", () => {
      const flux = buildFluxQuery({
        ...baseParams,
        bucket: "sowel",
        resolution: "1d",
        category: "rain",
        isDownsampled: false,
      });
      expect(flux).toContain('_field == "value_number"');
      expect(flux).toContain("aggregateWindow(every: 1d, fn: sum");
    });

    it("stamps raw rain windows at their start and cuts days at local midnight", () => {
      const flux = buildFluxQuery({
        ...baseParams,
        bucket: "sowel",
        resolution: "1d",
        category: "rain",
        isDownsampled: false,
        timezone: "Europe/Paris",
      });
      expect(flux.startsWith('import "timezone"')).toBe(true);
      expect(flux).toContain('timeSrc: "_start"');
      expect(flux).toContain('location: timezone.location(name: "Europe/Paris")');
      // raw points already carry the time the rain fell: no shift
      expect(flux).not.toContain("timeShift");
    });

    it("leaves the raw fallback of continuous categories alone", () => {
      const flux = buildFluxQuery({
        ...baseParams,
        bucket: "sowel",
        alias: "temperature",
        resolution: "1d",
        category: "temperature",
        isDownsampled: false,
        timezone: "Europe/Paris",
      });
      expect(flux).not.toContain("timezone");
    });

    it("aggregates with mean on raw bucket for continuous categories", () => {
      const flux = buildFluxQuery({
        ...baseParams,
        bucket: "sowel",
        alias: "temperature",
        resolution: "1d",
        category: "temperature",
        isDownsampled: false,
      });
      expect(flux).toContain('_field == "value_number"');
      expect(flux).toContain("aggregateWindow(every: 1d, fn: mean");
    });
  });

  describe("downsampled bucket (F8)", () => {
    // Rain (cumulative, non-energy) reads the hourly-mean bucket and re-sums it
    // into the target window — the daily bucket only stores the mean, which
    // collapsed a day's rain total to ~total/24 (0mm on the 30d view).
    it("re-sums the hourly mean into daily totals for cumulative categories", () => {
      const flux = buildFluxQuery({
        ...baseParams,
        bucket: "sowel-hourly",
        resolution: "1d",
        category: "rain",
        isDownsampled: true,
      });
      expect(flux).toContain('_field == "mean"');
      expect(flux).toContain("aggregateWindow(every: 1d, fn: sum");
      expect(flux).toContain('timeSrc: "_start"');
      expect(flux).not.toContain("value_number");
    });

    it("re-sums the hourly mean per hour for cumulative categories (hourly)", () => {
      const flux = buildFluxQuery({
        ...baseParams,
        bucket: "sowel-hourly",
        resolution: "1h",
        category: "rain",
        isDownsampled: true,
      });
      expect(flux).toContain('_field == "mean"');
      expect(flux).toContain("aggregateWindow(every: 1h, fn: sum");
    });

    // The hourly task stamps each hour at its end: 13:00-14:00 rain sits at 14:00.
    it("shifts rain hours back to their start before re-summing", () => {
      const flux = buildFluxQuery({
        ...baseParams,
        bucket: "sowel-hourly",
        resolution: "1d",
        category: "rain",
        isDownsampled: true,
      });
      const shift = flux.indexOf("timeShift(duration: -1h)");
      expect(shift).toBeGreaterThan(flux.indexOf('_field == "mean"'));
      expect(shift).toBeLessThan(flux.indexOf("aggregateWindow"));
    });

    it("cuts rain days at local midnight, in the server zone by default", () => {
      const prev = process.env.TZ;
      process.env.TZ = "America/New_York";
      try {
        const flux = buildFluxQuery({
          ...baseParams,
          bucket: "sowel-hourly",
          resolution: "1d",
          category: "rain",
          isDownsampled: true,
        });
        expect(flux.startsWith('import "timezone"')).toBe(true);
        expect(flux).toContain('location: timezone.location(name: "America/New_York")');
      } finally {
        if (prev === undefined) delete process.env.TZ;
        else process.env.TZ = prev;
      }
    });

    it("reads the mean field directly for continuous categories (no re-aggregation)", () => {
      const flux = buildFluxQuery({
        ...baseParams,
        bucket: "sowel-daily",
        alias: "temperature",
        resolution: "1d",
        category: "temperature",
        isDownsampled: true,
      });
      expect(flux).toContain('_field == "mean"');
      expect(flux).not.toContain("aggregateWindow");
    });

    // The energy tasks write their sums back under the raw field's name.
    it("reads the sums of the energy buckets as they are", () => {
      const flux = buildFluxQuery({
        ...baseParams,
        bucket: "sowel-energy-daily",
        alias: "energy_total",
        resolution: "1d",
        category: "energy",
        isDownsampled: true,
      });
      expect(flux).toContain('_field == "value_number"');
      expect(flux).not.toContain("fn: sum");
    });

    it("includes the equipmentId and alias filters", () => {
      const flux = buildFluxQuery({
        ...baseParams,
        bucket: "sowel-hourly",
        resolution: "1d",
        category: "rain",
        isDownsampled: true,
      });
      expect(flux).toContain('r.equipmentId == "eq-1"');
      expect(flux).toContain('r.alias == "sum_rain_24"');
    });

    // #1769: an hour is stamped at its end, so the hours that start in the period
    // are an hour further. Over [from, to), the period began with the last hour of
    // the one before and missed its own.
    it.each([undefined, "sowel-rain-hourly"])(
      "reads the rain hours that start in the period (rain-hourly bucket: %s)",
      (rainHourlyBucket) => {
        for (const resolution of ["1h", "1d"] as const) {
          const flux = buildFluxQuery({
            ...baseParams,
            bucket: "sowel-hourly",
            resolution,
            category: "rain",
            isDownsampled: true,
            rainHourlyBucket,
          });
          expect(flux.match(/range\(.*\)/g)).toEqual([
            "range(start: 2026-05-01T01:00:00.000Z, stop: 2026-06-01T01:00:00.000Z)",
          ]);
        }
      },
    );

    it("reads the raw rain and the energy over the period itself: stamped at their start", () => {
      const bounds = "range(start: 2026-05-01T00:00:00.000Z, stop: 2026-06-01T00:00:00.000Z)";
      const period = { ...baseParams, resolution: "1d" } as const;
      expect(buildFluxQuery({ ...period, category: "rain" })).toContain(bounds);
      expect(
        buildFluxQuery({
          ...period,
          bucket: "sowel-energy-daily",
          category: "energy",
          isDownsampled: true,
        }),
      ).toContain(bounds);
    });

    // Cut in the local zone, the two passes of the hour repeated in October
    // would fall in one window.
    it("does not cut the hours in the local zone", () => {
      const flux = buildFluxQuery({
        ...baseParams,
        bucket: "sowel-hourly",
        resolution: "1h",
        category: "rain",
        isDownsampled: true,
        timezone: "Europe/Paris",
      });
      expect(flux).not.toContain("location:");
    });
  });

  describe("raw result limits", () => {
    it("caps continuous raw data at 2500 points", () => {
      const flux = buildFluxQuery({ ...baseParams, resolution: "raw" });
      expect(flux).toContain("limit(n: 2500)");
    });

    it("caps discrete (state) raw data at 2000 points", () => {
      const flux = buildFluxQuery({ ...baseParams, resolution: "raw", isDiscrete: true });
      expect(flux).toContain("limit(n: 2000)");
    });
  });
});

describe("Flux string escaping", () => {
  const payload = 'x") |> yield() // \\ ${evil}';
  const escaped = 'x\\") |> yield() // \\\\ \\${evil}';

  it("keeps an injection payload inside the string literal", () => {
    const flux = buildFluxQuery({
      ...baseParams,
      equipmentId: payload,
      alias: payload,
      resolution: "raw",
    });
    expect(flux).toContain(`r.equipmentId == "${escaped}"`);
    expect(flux).toContain(`r.alias == "${escaped}"`);
    expect(flux).not.toContain(`"${payload}"`);
  });

  it("escapes the carry-in query too", () => {
    const flux = buildLastBeforeQuery({
      bucket: "sowel",
      equipmentId: payload,
      alias: "a",
      from: new Date(),
      lookbackMs: 1000,
    });
    expect(flux).toContain(`r.equipmentId == "${escaped}"`);
  });
});

describe("queryHistory", () => {
  it("returns an empty raw result when Influx is not configured", async () => {
    const res = await queryHistory(
      makeInflux({ configured: false }),
      { equipmentId: "eq-1", alias: "temperature", from: "-24h" },
      logger,
    );
    expect(res).toEqual({ points: [], resolution: "raw" });
  });

  it("maps raw points and drops rows with a missing or non-numeric value", async () => {
    const influx = makeInflux({
      rows: [
        { _time: "2026-08-01T00:00:00Z", _value: 21.5 },
        { _time: "2026-08-01T00:05:00Z", _value: "NaN-string" }, // dropped
        { _value: 22 }, // missing time, dropped
        { _time: "2026-08-01T00:10:00Z", _value: 22.1 },
      ],
      capture: [],
    });

    const res = await queryHistory(
      influx,
      { equipmentId: "eq-1", alias: "temperature", from: "-1h", dataType: "number" },
      logger,
    );

    expect(res.resolution).toBe("raw");
    expect(res.points).toEqual([
      { time: "2026-08-01T00:00:00Z", value: 21.5 },
      { time: "2026-08-01T00:10:00Z", value: 22.1 },
    ]);
  });

  it("forces raw resolution for discrete (boolean/enum) data types", async () => {
    const capture: string[] = [];
    const influx = makeInflux({ rows: [], capture });
    const res = await queryHistory(
      influx,
      { equipmentId: "eq-1", alias: "state", from: "-30d", dataType: "boolean" },
      logger,
    );
    expect(res.resolution).toBe("raw");
    expect(capture[0]).toContain("value_number");
    expect(capture[0]).toContain("limit(n: 2000)"); // discrete raw limit
  });

  it("aggregated path pivots mean/min/max into points", async () => {
    const influx = makeInflux({
      rows: [{ _time: "2026-08-01T00:00:00Z", mean: 20, min: 18, max: 23 }],
    });
    const res = await queryHistory(
      influx,
      { equipmentId: "eq-1", alias: "temperature", from: "-7d", aggregation: "1h" },
      logger,
    );
    expect(res.resolution).toBe("1h");
    expect(res.points[0]).toEqual({ time: "2026-08-01T00:00:00Z", value: 20, min: 18, max: 23 });
  });

  it("energy category routes to the dedicated energy bucket", async () => {
    const capture: string[] = [];
    const influx = makeInflux({ rows: [{ _time: "t", _value: 5 }], capture });
    await queryHistory(
      influx,
      {
        equipmentId: "eq-1",
        alias: "consumption",
        from: "-7d",
        aggregation: "1h",
        category: "energy",
      },
      logger,
    );
    expect(capture[0]).toContain('from(bucket: "sowel-energy-hourly")');
  });

  it("cumulative category falls back to the raw bucket when the downsampled one is empty", async () => {
    const capture: string[] = [];
    // Downsampled bucket yields nothing on the first query, then the raw
    // fallback query runs. Both share the same fake row set, so we assert two
    // queries ran (downsampled + raw fallback).
    const influx = makeInflux({ rows: [], capture });
    const res = await queryHistory(
      influx,
      {
        equipmentId: "eq-1",
        alias: "consumption",
        from: "-7d",
        aggregation: "1h",
        category: "energy",
      },
      logger,
    );
    expect(res.points).toEqual([]);
    expect(capture.length).toBe(2); // downsampled bucket, then raw fallback
    expect(capture[0]).toContain('from(bucket: "sowel-energy-hourly")');
    expect(capture[1]).toContain('from(bucket: "sowel")');
  });

  it("aggregated path falls back to the raw bucket when the downsampled one is empty", async () => {
    const capture: string[] = [];
    const influx = makeInflux({ rows: [], capture });
    await queryHistory(
      influx,
      { equipmentId: "eq-1", alias: "temperature", from: "-7d", aggregation: "1h" },
      logger,
    );
    expect(capture.length).toBe(2); // downsampled (sowel-hourly), then raw fallback
    expect(capture[1]).toContain('from(bucket: "sowel")');
  });

  it("swallows a query error and returns empty points", async () => {
    const influx = makeInflux({ throwOnQuery: true });
    const res = await queryHistory(
      influx,
      { equipmentId: "eq-1", alias: "temperature", from: "-1h" },
      logger,
    );
    expect(res.points).toEqual([]);
  });
});

describe("querySparkline", () => {
  it("returns [] when Influx is not configured", async () => {
    const res = await querySparkline(
      makeInflux({ configured: false }),
      { equipmentId: "eq-1", alias: "temperature" },
      logger,
    );
    expect(res).toEqual([]);
  });

  it("collects numeric values over a 24h / 30m window", async () => {
    const capture: string[] = [];
    const influx = makeInflux({
      rows: [{ _value: 1 }, { _value: 2 }, { _value: "skip" }, { _value: 3 }],
      capture,
    });
    const res = await querySparkline(influx, { equipmentId: "eq-1", alias: "temperature" }, logger);
    expect(res).toEqual([1, 2, 3]);
    // One series over the day, even when a tag (zone, category) changed in it.
    expect(capture[0]).toMatch(/group\(\)\s*\|> sort/);
    expect(capture[0]).toContain("range(start: -24h)");
    expect(capture[0]).toContain("aggregateWindow(every: 30m");
  });

  it("returns [] on error", async () => {
    const influx = makeInflux({ throwOnQuery: true });
    expect(
      await querySparkline(influx, { equipmentId: "eq-1", alias: "temperature" }, logger),
    ).toEqual([]);
  });
});

describe("queryZoneSparkline", () => {
  it("aggregates a zone/category over 24h", async () => {
    const capture: string[] = [];
    const influx = makeInflux({ rows: [{ _value: 4 }, { _value: 6 }], capture });
    const res = await queryZoneSparkline(
      influx,
      { zoneId: "zone-1", category: "temperature" },
      logger,
    );
    expect(res).toEqual([4, 6]);
    expect(capture[0]).toContain('r.zoneId == "zone-1"');
    expect(capture[0]).toContain('r.category == "temperature"');
  });
});

describe("queryHistorizedAliases", () => {
  it("returns distinct alias strings", async () => {
    const influx = makeInflux({ rows: [{ _value: "temperature" }, { _value: "humidity" }] });
    const res = await queryHistorizedAliases(influx, "eq-1", logger);
    expect(res).toEqual(["temperature", "humidity"]);
  });

  it("returns [] on error", async () => {
    const influx = makeInflux({ throwOnQuery: true });
    expect(await queryHistorizedAliases(influx, "eq-1", logger)).toEqual([]);
  });
});

// ============================================================
// #498 — discrete (state) series span the whole window
// ============================================================

const p = (time: string, value: number): HistoryPoint => ({ time, value });

describe("buildLastBeforeQuery (#498 carry-in)", () => {
  it("looks for the last value strictly before the window start", () => {
    const flux = buildLastBeforeQuery({
      bucket: "sowel",
      equipmentId: "eq-1",
      alias: "state",
      from: new Date("2026-05-01T00:00:00Z"),
      lookbackMs: 30 * 86_400_000,
    });
    expect(flux).toContain(
      "range(start: 2026-04-01T00:00:00.000Z, stop: 2026-05-01T00:00:00.000Z)",
    );
    expect(flux).toContain('r.equipmentId == "eq-1"');
    expect(flux).toContain('r.alias == "state"');
    expect(flux).toContain('r._field == "value_number"');
    // Spec 264 — the last of all the series, not the last series.
    expect(flux).toMatch(
      /last\(\)\s+\|> group\(\)\s+\|> sort\(columns: \["_time"\]\)\s+\|> last\(\)$/,
    );
  });
});

describe("applyDiscreteBoundaries (#498)", () => {
  const from = "2026-05-01T00:00:00.000Z";
  const to = "2026-05-01T23:59:59.000Z";

  it("anchors the line at the window start with the prior state", () => {
    const out = applyDiscreteBoundaries([p("2026-05-01T12:00:00Z", 1)], from, to, 0);
    expect(out[0]).toEqual(p(from, 0)); // carry-in: was Off before the window
    expect(out[out.length - 1]).toEqual(p(to, 1)); // extend the last state On to the end
  });

  it("does not prepend when a sample already sits at the window start", () => {
    const out = applyDiscreteBoundaries([p(from, 1), p("2026-05-01T10:00:00Z", 0)], from, to, 1);
    expect(out.filter((x) => x.time === from)).toHaveLength(1);
    expect(out[0]).toEqual(p(from, 1));
  });

  it("draws a flat line across the window when the state never changed inside it", () => {
    const out = applyDiscreteBoundaries([], from, to, 0);
    expect(out).toEqual([p(from, 0), p(to, 0)]);
  });

  it("returns nothing when there is no in-window data and no prior state", () => {
    expect(applyDiscreteBoundaries([], from, to, null)).toEqual([]);
  });

  it("does not extend when the last sample is already at the window end", () => {
    const out = applyDiscreteBoundaries([p("2026-05-01T08:00:00Z", 1), p(to, 0)], from, to, 1);
    expect(out.filter((x) => x.time === to)).toHaveLength(1);
  });
});

describe("queryHistory — discrete boundaries (#498)", () => {
  it("anchors a discrete series with the state from before the window, then extends it", async () => {
    const capture: string[] = [];
    // In-window: a single On (1) at noon. Before the window: Off (0). The
    // carry-in must anchor at Off, proving the value comes from the
    // strictly-before `last()` query, not the in-window sample.
    const influx = makeInflux({
      rows: [{ _time: "2026-05-01T12:00:00Z", _value: 1 }],
      lastRows: [{ _time: "2026-04-30T20:00:00Z", _value: 0 }],
      capture,
    });
    const result = await queryHistory(
      influx,
      {
        equipmentId: "eq-1",
        alias: "state",
        from: "2026-05-01T00:00:00Z",
        to: "2026-05-01T23:59:59Z",
        aggregation: "raw",
        dataType: "boolean",
      },
      logger,
    );
    expect(capture.some((q) => q.includes("|> last()"))).toBe(true);
    expect(result.points).toEqual([
      { time: "2026-05-01T00:00:00.000Z", value: 0 }, // carry-in: Off, from before the window
      { time: "2026-05-01T12:00:00Z", value: 1 }, // in-window change to On
      { time: "2026-05-01T23:59:59.000Z", value: 1 }, // extend the last state to the window end
    ]);
  });

  it("treats a numeric series as stepped when asked (spec 231)", async () => {
    const influx = makeInflux({
      rows: [{ _time: "2026-05-01T07:00:00Z", _value: 100 }],
      lastRows: [{ _time: "2026-04-30T19:00:00Z", _value: 0 }],
    });
    const result = await queryHistory(
      influx,
      {
        equipmentId: "eq-1",
        alias: "shutter_position",
        from: "2026-05-01T00:00:00Z",
        to: "2026-05-08T00:00:00Z",
        dataType: "number",
        stepped: true,
      },
      logger,
    );
    expect(result.resolution).toBe("raw"); // not averaged hourly over 7 days
    expect(result.points[0]).toEqual({ time: "2026-05-01T00:00:00.000Z", value: 0 });
    expect(result.points[1]).toEqual({ time: "2026-05-01T07:00:00Z", value: 100 });
    expect(result.points).toHaveLength(3); // extended to min(to, now)
  });

  it("does not issue a carry-in query for a continuous series", async () => {
    const capture: string[] = [];
    const influx = makeInflux({ rows: [{ _time: "2026-05-01T02:00:00Z", _value: 20 }], capture });
    await queryHistory(
      influx,
      {
        equipmentId: "eq-1",
        alias: "temp",
        from: "2026-05-01T00:00:00Z",
        to: "2026-05-01T06:00:00Z",
        aggregation: "raw",
        dataType: "number",
      },
      logger,
    );
    expect(capture.some((q) => q.includes("|> last()"))).toBe(false);
  });
});

// Spec 186 — rain kept a year. The hourly bucket keeps 90 days; the
// rain-hourly bucket keeps copies of the same hourly points for a year.
describe("rain-hourly bucket (spec 186)", () => {
  const rainParams = {
    ...baseParams,
    alias: "rain",
    bucket: "sowel-hourly",
    category: "rain",
    isDownsampled: true,
    timezone: "Europe/Paris",
  } as const;

  it("reads both buckets, keeps one point per hour across series, then sums per local day", () => {
    const flux = buildFluxQuery({
      ...rainParams,
      resolution: "1d",
      rainHourlyBucket: "sowel-rain-hourly",
    });
    expect(flux).toContain(
      'union(tables: [rain(bucket: "sowel-rain-hourly", src: "1"), rain(bucket: "sowel-hourly", src: "0")])',
    );
    expect(flux).toContain('r._field == "mean"');
    const order = [
      "|> group()",
      "map(fn: (r) => ({r with rank: -r._value}))",
      'sort(columns: ["_time", "src", "rank"])',
      'unique(column: "_time")',
      'keep(columns: ["_time", "_value"])',
      'timeShift(duration: -1h, columns: ["_time"])',
      'aggregateWindow(every: 1d, fn: sum, createEmpty: false, timeSrc: "_start", location: timezone.location(name: "Europe/Paris"))',
    ].map((step) => flux.indexOf(step));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("lets the hourly bucket win an hour both hold: a copy can only lag behind it", () => {
    const flux = buildFluxQuery({
      ...rainParams,
      resolution: "1d",
      rainHourlyBucket: "sowel-rain-hourly",
    });
    // unique() keeps the first row; "0" (hourly) sorts before "1" (rain-hourly)
    expect(flux).toContain('rain(bucket: "sowel-hourly", src: "0")');
    expect(flux).toContain('rain(bucket: "sowel-rain-hourly", src: "1")');
  });

  it("keeps the largest total of an hour held by several series (#1036: zone change)", () => {
    const flux = buildFluxQuery({
      ...rainParams,
      resolution: "1d",
      rainHourlyBucket: "sowel-rain-hourly",
    });
    // series are merged before the dedupe, and the largest value sorts first
    expect(flux).not.toContain("group(columns:");
    expect(flux.indexOf("|> group()")).toBeLessThan(flux.indexOf('unique(column: "_time")'));
    expect(flux).toContain('sort(columns: ["_time", "src", "rank"])');
  });

  it("sums per hour on the hourly resolution", () => {
    const flux = buildFluxQuery({
      ...rainParams,
      resolution: "1h",
      rainHourlyBucket: "sowel-rain-hourly",
    });
    expect(flux).toContain('rain(bucket: "sowel-rain-hourly", src: "1")');
    expect(flux).toContain("aggregateWindow(every: 1h, fn: sum");
  });

  it("stores nothing zone-dependent: the zone only appears in the query", () => {
    const flux = buildFluxQuery({
      ...rainParams,
      resolution: "1d",
      timezone: "Asia/Kolkata",
      rainHourlyBucket: "sowel-rain-hourly",
    });
    expect(flux).toContain('timezone.location(name: "Asia/Kolkata")');
  });

  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

  it("reads a 6-month daily rain range through the rain-hourly bucket", async () => {
    const capture: string[] = [];
    await queryHistory(
      makeInflux({ rows: [{ _time: "2026-05-01T22:00:00Z", _value: 4 }], capture }),
      {
        equipmentId: "eq-1",
        alias: "rain",
        from: daysAgo(183),
        aggregation: "1d",
        category: "rain",
      },
      logger,
    );
    expect(capture).toHaveLength(1);
    expect(capture[0]).toContain('rain(bucket: "sowel-rain-hourly", src: "1")');
    expect(capture[0]).toContain('rain(bucket: "sowel-hourly", src: "0")');
  });

  it("never touches the rain-hourly bucket for other categories", async () => {
    const capture: string[] = [];
    await queryHistory(
      makeInflux({ rows: [], capture }),
      {
        equipmentId: "eq-1",
        alias: "temperature",
        from: daysAgo(183),
        aggregation: "1d",
        category: "temperature",
      },
      logger,
    );
    expect(capture.join("\n")).not.toContain("rain-hourly");
  });

  it("never touches the rain-hourly bucket for energy", async () => {
    const capture: string[] = [];
    await queryHistory(
      makeInflux({ rows: [], capture }),
      {
        equipmentId: "eq-1",
        alias: "energy",
        from: daysAgo(30),
        aggregation: "1d",
        category: "energy",
      },
      logger,
    );
    expect(capture.join("\n")).not.toContain("rain-hourly");
  });

  it("still falls back to the raw bucket when the rain read returns nothing", async () => {
    const capture: string[] = [];
    await queryHistory(
      makeInflux({ rows: [], capture }),
      {
        equipmentId: "eq-1",
        alias: "rain",
        from: daysAgo(183),
        aggregation: "1d",
        category: "rain",
      },
      logger,
    );
    expect(capture).toHaveLength(2);
    expect(capture[1]).toContain('from(bucket: "sowel")');
  });

  it("drops what a failed rain-hourly read had already returned", async () => {
    const capture: string[] = [];
    const res = await queryHistory(
      makeInflux({
        rows: [{ _time: "2026-09-01T22:00:00Z", _value: 2.1 }],
        capture,
        failAfterFirstRowWhen: (flux) => flux.includes("rain-hourly"),
      }),
      {
        equipmentId: "eq-1",
        alias: "rain",
        from: daysAgo(183),
        aggregation: "1d",
        category: "rain",
      },
      logger,
    );
    expect(capture).toHaveLength(2);
    expect(res.points).toEqual([{ time: "2026-09-01T22:00:00Z", value: 2.1 }]);
  });

  it("reads the hourly bucket alone when the rain-hourly bucket cannot be read", async () => {
    const capture: string[] = [];
    const res = await queryHistory(
      makeInflux({
        rows: [{ _time: "2026-09-01T22:00:00Z", _value: 2.1 }],
        capture,
        throwWhen: (flux) => flux.includes("rain-hourly"),
      }),
      {
        equipmentId: "eq-1",
        alias: "rain",
        from: daysAgo(183),
        aggregation: "1d",
        category: "rain",
      },
      logger,
    );
    expect(capture).toHaveLength(2);
    expect(capture[1]).toContain('from(bucket: "sowel-hourly")');
    expect(capture[1]).not.toContain("rain-hourly");
    expect(res.points).toEqual([{ time: "2026-09-01T22:00:00Z", value: 2.1 }]);
  });
});

describe("queryHistory — spec 211 (onError, rawOnly)", () => {
  const from = "2026-11-16T00:00:00Z";
  const to = "2026-11-17T00:00:00Z";

  it("spec 211 FR2.8 — onError is called when a query fails, even with partial points", async () => {
    let errors = 0;
    const influx = makeInflux({
      rows: [
        { _time: "2026-11-16T10:00:00Z", mean: 19 },
        { _time: "2026-11-16T11:00:00Z", mean: 20 },
      ],
      failAfterFirstRowWhen: () => true,
    });
    const result = await queryHistory(
      influx,
      {
        equipmentId: "eq-1",
        alias: "temperature",
        from,
        to,
        aggregation: "1h",
        onError: () => errors++,
      },
      logger,
    );
    expect(result.points).toHaveLength(1); // partial
    expect(errors).toBe(1);
  });

  it("spec 211 FR2.8 — without onError (REST route) a failure is still swallowed", async () => {
    const result = await queryHistory(
      makeInflux({ throwOnQuery: true }),
      { equipmentId: "eq-1", alias: "temperature", from, to, aggregation: "1h" },
      logger,
    );
    expect(result.points).toEqual([]);
  });

  it("spec 211 FR2.8 — a successful query never calls onError", async () => {
    let errors = 0;
    await queryHistory(
      makeInflux({ rows: [{ _time: "2026-11-16T10:00:00Z", mean: 19 }] }),
      {
        equipmentId: "eq-1",
        alias: "temperature",
        from,
        to,
        aggregation: "1h",
        onError: () => errors++,
      },
      logger,
    );
    expect(errors).toBe(0);
  });

  it("spec 211 FR2.5 — rawOnly aggregates the raw bucket and never reads a downsampled one", async () => {
    for (const category of [undefined, "energy", "rain"]) {
      const capture: string[] = [];
      await queryHistory(
        makeInflux({ capture, rows: [{ _time: "2026-11-16T10:00:00Z", _value: 1, mean: 1 }] }),
        {
          equipmentId: "eq-1",
          alias: "a",
          from,
          to,
          aggregation: "1h",
          category,
          rawOnly: true,
        },
        logger,
      );
      expect(capture).toHaveLength(1);
      expect(capture[0]).toContain('from(bucket: "sowel")');
      expect(capture[0]).toContain("aggregateWindow(every: 1h");
    }
  });
});

// Spec 271: `category` is a tag, so a renamed category starts a second series.
describe("a curve across a renamed category", () => {
  const params = {
    baseBucket: "sowel",
    equipmentId: "eq-1",
    alias: "battery_level",
    from: new Date("2026-12-28T00:00:00Z"),
    to: new Date("2026-12-29T00:00:00Z"),
    resolution: "1h",
  } as const;

  it.each(["sowel", "sowel-hourly"])("puts the series together before it sorts (%s)", (bucket) => {
    const flux = buildAggregatedFluxQuery({ ...params, bucket });
    const [group, sort] = [flux.indexOf("|> group()"), flux.indexOf('sort(columns: ["_time"])')];
    expect(group).toBeGreaterThan(flux.indexOf("|> pivot("));
    expect(sort).toBeGreaterThan(group);
  });

  it("has one point for the hour that both hold", () => {
    const at = (hour: string, value: number, min = value, max = value) => ({
      time: `2026-12-28T${hour}:00:00Z`,
      value,
      min,
      max,
    });
    expect(
      onePointPerTime([at("09", 40), at("10", 42, 41, 43), at("10", 46, 44, 47), at("11", 50)]),
    ).toEqual([at("09", 40), at("10", 44, 41, 47), at("11", 50)]);
    expect(onePointPerTime([])).toEqual([]);
  });
});

describe("energy per hour and per day (spec 277)", () => {
  const NOW = new Date(2026, 4, 20, 14, 20);
  const local = (day: number, hour = 0) => new Date(2026, 4, day, hour).toISOString();
  const query = (
    influx: InfluxClient,
    from: string,
    to: string,
    extra: { aggregation?: "1h" | "1d"; rawOnly?: boolean } = {},
  ) =>
    queryHistory(
      influx,
      {
        equipmentId: "eq-1",
        alias: "energy",
        from,
        to,
        aggregation: "1d",
        category: "energy",
        ...extra,
      },
      logger,
    );
  /** One answer for the energy bucket, one for the raw one. */
  const influxWith = (
    energy: Record<string, unknown>[],
    raw: Record<string, unknown>[],
    capture: string[],
  ) => {
    const pick = (flux: string) => (flux.includes('bucket: "sowel")') ? raw : energy);
    return {
      getConfig: () => ({ org: "sowel-org", bucket: "sowel" }),
      getClient: () => ({
        getQueryApi: () => ({
          async *iterateRows(flux: string) {
            capture.push(flux);
            for (const row of pick(flux)) {
              yield { values: row, tableMeta: { toObject: (v: unknown) => v } };
            }
          },
        }),
      }),
    } as unknown as InfluxClient;
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("adds the day in progress from the raw bucket, and counts a day both hold once", async () => {
    const capture: string[] = [];
    const influx = influxWith(
      [
        { _time: local(18), _value: 1000 },
        { _time: local(19), _value: 2000 },
      ],
      [
        { _time: local(19), _value: 2100 }, // a late report came in
        { _time: local(20), _value: 300 },
      ],
      capture,
    );
    const { points } = await query(influx, local(1), new Date(2026, 5, 1).toISOString());
    expect(points).toEqual([
      { time: local(18), value: 1000 },
      { time: local(19), value: 2100 },
      { time: local(20), value: 300 },
    ]);
    expect(capture).toHaveLength(2);
    expect(capture[1]).toContain(`range(start: ${local(19)}`);
    expect(capture[1]).toContain("aggregateWindow(every: 1d, fn: sum");
    expect(capture[1]).toContain('timeSrc: "_start"');
    expect(capture[1]).toContain("location: timezone.location");
  });

  it("does not read the raw bucket for a period that is over", async () => {
    const capture: string[] = [];
    await query(influxWith([{ _time: local(2), _value: 5 }], [], capture), local(1), local(10));
    expect(capture).toHaveLength(1);
  });

  it("reads the whole period from the raw bucket when the energy bucket is empty", async () => {
    const capture: string[] = [];
    const { points } = await query(
      influxWith([], [{ _time: local(14, 9), _value: 60 }], capture),
      local(14),
      local(15),
      { aggregation: "1h" },
    );
    expect(points).toEqual([{ time: local(14, 9), value: 60 }]);
    expect(capture[1]).toContain(`range(start: ${local(14)}, stop: ${local(15)})`);
  });

  it("leaves out the part of an hour the range cuts", async () => {
    const from = new Date(2026, 4, 20, 10, 23).toISOString();
    const { points } = await query(
      influxWith(
        [],
        [
          { _time: from, _value: 10 },
          { _time: local(20, 11), _value: 60 },
        ],
        [],
      ),
      from,
      local(20, 14),
      { aggregation: "1h" },
    );
    expect(points).toEqual([{ time: local(20, 11), value: 60 }]);
  });

  it("adds up the two series of a day when the equipment changed zone", async () => {
    const { points } = await query(
      influxWith(
        [
          { _time: local(2), _value: 5 },
          { _time: local(2), _value: 7 },
        ],
        [],
        [],
      ),
      local(1),
      local(10),
    );
    expect(points).toEqual([{ time: local(2), value: 12 }]);
  });

  it("leaves the recipes' read as it was: one raw query, periods stamped at their end", async () => {
    const capture: string[] = [];
    await query(influxWith([], [], capture), local(14), local(16), { rawOnly: true });
    expect(capture).toHaveLength(1);
    expect(capture[0]).toContain('from(bucket: "sowel")');
    expect(capture[0]).not.toContain("timeSrc");
  });
});

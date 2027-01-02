import { houseTimezone } from "../core/timezone.js";
import type { Logger } from "../core/logger.js";
import type { InfluxClient } from "../core/influx-client.js";
import type { HistoryPoint, HistoryQueryResult } from "../shared/types.js";

type Resolution = "raw" | "1h" | "1d";

/** Categories where values are cumulative totals (sum per period, not mean). */
const CUMULATIVE_CATEGORIES = new Set(["rain", "energy"]);

const HOUR_MS = 3_600_000;

/** Rain, the one cumulative category that does not have energy's dedicated buckets. */
function isRainLike(category?: string): boolean {
  return CUMULATIVE_CATEGORIES.has(category ?? "") && category !== "energy";
}

/**
 * Escape a caller-controlled string for the inside of a Flux string literal:
 * a backslash or quote would alter the literal, `${` starts an interpolation.
 */
export function fluxStr(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\$\{/g, "\\${");
}

/** Spec 186 — the first failed rain-hourly read warns, later ones log at debug. */
let rainHourlyFailureWarned = false;

/**
 * The house's time zone, so a rain day is cut at local midnight like the energy
 * views (spec 119). Same source and fallback as the energy routes.
 */
export function getServerTz(): string {
  return houseTimezone();
}

/**
 * How `aggregateWindow` cuts the sums of a period: days at the house's midnight,
 * hours on the clock hours the downsampled points already have. No zone for the
 * hours: the day the clock goes back, InfluxDB would put the two passes of the
 * repeated hour in one window.
 */
function sumWindow(resolution: Resolution, tz: string): string {
  const cut = resolution === "1h" ? "" : `, location: timezone.location(name: "${tz}")`;
  const every = resolution === "1h" ? "1h" : "1d";
  return `aggregateWindow(every: ${every}, fn: sum, createEmpty: false, timeSrc: "_start"${cut})`;
}

/**
 * Auto-select resolution based on time range and category.
 * Default: ≤6h → raw, ≤7d → 1h, >7d → 1d
 * Power: ≤7d → raw (5min data, ~2000 points max), >7d → 1h
 */
function autoResolution(fromMs: number, toMs: number, category?: string): Resolution {
  const rangeMs = toMs - fromMs;
  const hours = rangeMs / 3_600_000;

  if (category === "power") {
    // Power data (5min intervals) — keep raw granularity up to 24h (~288 points)
    if (hours <= 24) return "raw";
    return "1h";
  }

  if (hours <= 6) return "raw";
  if (hours <= 168) return "1h"; // 7 days
  return "1d";
}

/**
 * Parse a "from" string into a Date.
 * Accepts ISO 8601 or relative like "-30m", "-24h", "-7d".
 * Exported for the recipe history wrapper (spec 211 FR2.5), which also reads
 * its `to` with it. An unparsable string yields an Invalid Date.
 */
export function parseFrom(from: string): Date {
  if (from.startsWith("-")) {
    const match = from.match(/^-(\d+)([hdm])$/);
    if (match) {
      const amount = parseInt(match[1], 10);
      const unit = match[2];
      const now = Date.now();
      const ms =
        unit === "h" ? amount * 3_600_000 : unit === "d" ? amount * 86_400_000 : amount * 60_000;
      return new Date(now - ms);
    }
  }
  return new Date(from);
}

/**
 * Resolve the bucket name based on resolution and category.
 * Energy category uses dedicated buckets (e.g. "sowel-energy-hourly").
 * Other categories use the standard downsampled buckets (e.g. "sowel-hourly").
 */
function resolveBucket(baseBucket: string, resolution: Resolution, category?: string): string {
  if (category === "energy") {
    if (resolution === "1h") return `${baseBucket}-energy-hourly`;
    if (resolution === "1d") return `${baseBucket}-energy-daily`;
    return baseBucket;
  }
  // Non-energy cumulative categories (rain) always read the hourly-mean bucket
  // and re-sum in the query. The daily bucket only stores the *mean*, which
  // collapses a day's rain total to ~total/24 (0mm on the 30d view). The
  // hourly bucket's 90-day retention covers the 30d window.
  if (CUMULATIVE_CATEGORIES.has(category ?? "")) {
    return resolution === "raw" ? baseBucket : `${baseBucket}-hourly`;
  }
  if (resolution === "1h") return `${baseBucket}-hourly`;
  if (resolution === "1d") return `${baseBucket}-daily`;
  return baseBucket;
}

/**
 * Build a Flux query for time-series data.
 * For raw resolution: queries the raw bucket with value_number field.
 * For 1h/1d: queries the pre-aggregated downsampled bucket (mean field).
 * Falls back to on-the-fly aggregation if downsampled bucket has no data.
 */
export function buildFluxQuery(params: {
  bucket: string;
  equipmentId: string;
  alias: string;
  from: Date;
  to: Date;
  resolution: Resolution;
  isDiscrete?: boolean;
  category?: string;
  isDownsampled?: boolean;
  /** IANA zone the rain windows are cut in. Defaults to the server's. */
  timezone?: string;
  /**
   * Spec 186 — rain-hourly bucket, the same hourly rain points kept a year.
   * When set, a rain query reads it together with `bucket`, so it reaches past
   * the hourly bucket's 90 days and still sees the hours not copied yet.
   */
  rainHourlyBucket?: string;
  /**
   * Spec 277: stamp the energy summed from the raw bucket like the energy
   * buckets do, at the start of its hour or local day. Off by default: recipes
   * (spec 211) read UTC periods stamped at their end, and shift them back.
   */
  startStamped?: boolean;
}): string {
  const { bucket, equipmentId, alias, from, to, resolution, isDiscrete, category, isDownsampled } =
    params;
  const tz = params.timezone ?? getServerTz();

  const fromStr = from.toISOString();
  const toStr = to.toISOString();

  // Downsampled buckets (sowel-hourly, sowel-daily, sowel-energy-*) store pre-aggregated
  // mean/min/max fields, one point per period. Filtering on value_number returns nothing
  // there. Read the mean field directly — no aggregateWindow needed since the bucket
  // already matches the resolution.
  if (isDownsampled && resolution !== "raw") {
    // Non-energy cumulative categories (rain): the resolved bucket is the
    // hourly-mean bucket (see resolveBucket). Sum the hourly means into the
    // target window so a day's total is the *sum*, not the mean (~total/24).
    // Energy uses its own pre-summed buckets and keeps the direct mean read.
    //
    // The hourly downsample task stamps each hour at its END (aggregateWindow's
    // default timeSrc "_stop"): the 13:00-14:00 rain sits at 14:00. Shift it back
    // to the hour it fell in, then cut the days at local midnight, not UTC, as
    // the energy views do (spec 119). Without both, a 00:00-01:00 shower in
    // summer landed on the previous day.
    //
    // The range is moved by the same hour (#1769): the hours that START in
    // [from, to) are stamped in [from + 1h, to + 1h). Read over [from, to), a day
    // began with the last hour of the day before and missed its own.
    const rainRange = `range(start: ${new Date(from.getTime() + HOUR_MS).toISOString()}, stop: ${new Date(to.getTime() + HOUR_MS).toISOString()})`;
    if (isRainLike(category) && params.rainHourlyBucket) {
      // Spec 186 — the rain-hourly bucket holds copies of the hourly points,
      // kept a year; the hourly bucket also has the hours not copied yet. Read
      // both and keep ONE point per hour before summing:
      // - the hourly bucket wins (`src` "0" sorts first): it is the source, a
      //   copy can only lag behind it;
      // - across series, the largest total wins. Rain is one total per clock
      //   hour (#1036), and a zone change starts a new series (zoneId is a
      //   tag): a late or backfilled hour written under today's zone, or the
      //   rest of an hour after a move, would otherwise be added to the point
      //   the old series already holds for that hour.
      return `import "timezone"

rain = (bucket, src) => from(bucket: bucket)
  |> ${rainRange}
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.equipmentId == "${fluxStr(equipmentId)}")
  |> filter(fn: (r) => r.alias == "${fluxStr(alias)}")
  |> filter(fn: (r) => r._field == "mean")
  |> set(key: "src", value: src)

union(tables: [rain(bucket: "${params.rainHourlyBucket}", src: "1"), rain(bucket: "${bucket}", src: "0")])
  |> group()
  |> map(fn: (r) => ({r with rank: -r._value}))
  |> sort(columns: ["_time", "src", "rank"])
  |> unique(column: "_time")
  |> keep(columns: ["_time", "_value"])
  |> timeShift(duration: -1h, columns: ["_time"])
  |> ${sumWindow(resolution, tz)}
  |> sort(columns: ["_time"])
  |> limit(n: 500)`;
    }
    if (isRainLike(category)) {
      return `import "timezone"
from(bucket: "${bucket}")
  |> ${rainRange}
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.equipmentId == "${fluxStr(equipmentId)}")
  |> filter(fn: (r) => r.alias == "${fluxStr(alias)}")
  |> filter(fn: (r) => r._field == "mean")
  |> timeShift(duration: -1h)
  |> ${sumWindow(resolution, tz)}
  |> sort(columns: ["_time"])
  |> limit(n: 500)`;
    }
    // The energy buckets hold sums written back under the raw field's name; the
    // others hold mean / min / max.
    const field = category === "energy" ? "value_number" : "mean";
    return `from(bucket: "${bucket}")
  |> range(start: ${fromStr}, stop: ${toStr})
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.equipmentId == "${fluxStr(equipmentId)}")
  |> filter(fn: (r) => r.alias == "${fluxStr(alias)}")
  |> filter(fn: (r) => r._field == "${field}")
  |> sort(columns: ["_time"])
  |> limit(n: 500)`;
  }

  // Raw bucket: filter by value_number, optionally aggregate on the fly
  let query = `from(bucket: "${bucket}")
  |> range(start: ${fromStr}, stop: ${toStr})
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.equipmentId == "${fluxStr(equipmentId)}")
  |> filter(fn: (r) => r.alias == "${fluxStr(alias)}")
  |> filter(fn: (r) => r._field == "value_number")`;

  if (resolution === "raw") {
    // Raw data — higher limits for discrete state and power data over long ranges
    const limit = isDiscrete ? 2000 : 2500;
    // One line whatever the category was: it is a tag, so a point renamed by an
    // update starts a new series (spec 264).
    query += `
  |> group()
  |> sort(columns: ["_time"])
  |> limit(n: ${limit})`;
  } else if (isRainLike(category)) {
    // Raw-bucket fallback for rain: raw points carry the time the rain fell, so
    // only the window labelling needs fixing — stamp each window at its start,
    // cut at local midnight (see the downsampled branch above).
    const every = resolution === "1h" ? "1h" : "1d";
    query = `import "timezone"
${query}
  |> aggregateWindow(every: ${every}, fn: sum, createEmpty: false, timeSrc: "_start", location: timezone.location(name: "${tz}"))
  |> sort(columns: ["_time"])
  |> limit(n: 500)`;
  } else if (params.startStamped) {
    query = `import "timezone"
${query}
  |> ${sumWindow(resolution, tz)}
  |> group()
  |> sort(columns: ["_time"])
  |> limit(n: 500)`;
  } else {
    // Raw-bucket fallback for aggregated resolution — sum (cumulative) or mean (continuous)
    const every = resolution === "1h" ? "1h" : "1d";
    const fn = CUMULATIVE_CATEGORIES.has(category ?? "") ? "sum" : "mean";
    query += `
  |> aggregateWindow(every: ${every}, fn: ${fn}, createEmpty: false)
  |> sort(columns: ["_time"])
  |> limit(n: 500)`;
  }

  return query;
}

/** How far before the window start we look for a discrete series' prior state
 *  (#498 carry-in). Bounded so the query stays cheap; the raw bucket only
 *  retains ~7 days anyway. */
export const DISCRETE_CARRY_IN_LOOKBACK_MS = 30 * 86_400_000;

/**
 * Flux for the last recorded value strictly before `from` — the state a
 * discrete series was in when the window opened (#498 carry-in). `range` stop
 * is exclusive, so a sample exactly at `from` is not returned here (the main
 * query already has it).
 */
export function buildLastBeforeQuery(params: {
  bucket: string;
  equipmentId: string;
  alias: string;
  from: Date;
  lookbackMs: number;
}): string {
  const { bucket, equipmentId, alias, from, lookbackMs } = params;
  const start = new Date(from.getTime() - lookbackMs).toISOString();
  const stop = from.toISOString();
  return `from(bucket: "${bucket}")
  |> range(start: ${start}, stop: ${stop})
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.equipmentId == "${fluxStr(equipmentId)}")
  |> filter(fn: (r) => r.alias == "${fluxStr(alias)}")
  |> filter(fn: (r) => r._field == "value_number")
  |> last()
  |> group()
  |> sort(columns: ["_time"])
  |> last()`;
}

/**
 * Extend a discrete (boolean/enum) series across the whole chart window so its
 * step line is continuous (#498). InfluxDB only returns points inside
 * `[from, to]`, so without this a state that changed once — or not at all —
 * inside the window is drawn from the first in-window sample and stops at the
 * last one, leaving the head and tail of the graph blank.
 *
 * - Carry-in: when the first point is after `fromIso`, prepend the last known
 *   state before the window (`priorValue`) stamped at `fromIso`.
 * - Extend: repeat the last known value at `toIso` so the line reaches the
 *   window end.
 *
 * `points` must be sorted ascending by time. Times are compared numerically to
 * be robust to RFC3339 vs `toISOString()` formatting differences. Pure — no I/O.
 */
export function applyDiscreteBoundaries(
  points: HistoryPoint[],
  fromIso: string,
  toIso: string,
  priorValue: number | null,
): HistoryPoint[] {
  const result = points.slice();
  const fromMs = Date.parse(fromIso);
  const toMs = Date.parse(toIso);

  if (priorValue !== null && (result.length === 0 || Date.parse(result[0].time) > fromMs)) {
    result.unshift({ time: fromIso, value: priorValue });
  }

  if (result.length > 0) {
    const last = result[result.length - 1];
    if (Date.parse(last.time) < toMs) {
      result.push({ time: toIso, value: last.value });
    }
  }

  return result;
}

/**
 * Build a Flux query that returns min/max alongside mean for aggregated data.
 * When querying a downsampled bucket (hourly/daily), reads pre-computed mean/min/max fields.
 * When querying the raw bucket (fallback), computes aggregation on the fly.
 * `group()` before the sort: a zone or a category that changed starts a new
 * series (both are tags), and each would be sorted on its own.
 */
export function buildAggregatedFluxQuery(params: {
  bucket: string;
  baseBucket: string;
  equipmentId: string;
  alias: string;
  from: Date;
  to: Date;
  resolution: "1h" | "1d";
}): string {
  const { bucket, baseBucket, equipmentId, alias, from, to, resolution } = params;
  const fromStr = from.toISOString();
  const toStr = to.toISOString();
  const every = resolution === "1h" ? "1h" : "1d";

  const isDownsampled = bucket !== baseBucket;

  if (isDownsampled) {
    // Query pre-aggregated downsampled bucket — fields are already mean, min, max
    return `from(bucket: "${bucket}")
  |> range(start: ${fromStr}, stop: ${toStr})
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.equipmentId == "${fluxStr(equipmentId)}")
  |> filter(fn: (r) => r.alias == "${fluxStr(alias)}")
  |> filter(fn: (r) => r._field == "mean" or r._field == "min" or r._field == "max")
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> group()
  |> sort(columns: ["_time"])
  |> limit(n: 500)`;
  }

  // Fallback: compute aggregation on the fly from raw data
  return `import "experimental"

data = from(bucket: "${bucket}")
  |> range(start: ${fromStr}, stop: ${toStr})
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.equipmentId == "${fluxStr(equipmentId)}")
  |> filter(fn: (r) => r.alias == "${fluxStr(alias)}")
  |> filter(fn: (r) => r._field == "value_number")

mean = data |> aggregateWindow(every: ${every}, fn: mean, createEmpty: false) |> set(key: "_field", value: "mean")
min = data |> aggregateWindow(every: ${every}, fn: min, createEmpty: false) |> set(key: "_field", value: "min")
max = data |> aggregateWindow(every: ${every}, fn: max, createEmpty: false) |> set(key: "_field", value: "max")

union(tables: [mean, min, max])
  |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
  |> group()
  |> sort(columns: ["_time"])
  |> limit(n: 500)`;
}

/** The hour, or the day, in which a series took over from another has a point of each: one of both. */
export function onePointPerTime(points: readonly HistoryPoint[]): HistoryPoint[] {
  const result: HistoryPoint[] = [];
  for (const point of points) {
    const last = result.at(-1);
    if (!last || Date.parse(last.time) !== Date.parse(point.time)) {
      result.push(point);
      continue;
    }
    const all = [last, point];
    result[result.length - 1] = {
      time: last.time,
      value: (last.value + point.value) / 2,
      min: Math.min(...all.map((p) => p.min ?? p.value)),
      max: Math.max(...all.map((p) => p.max ?? p.value)),
    };
  }
  return result;
}

/** Midnight, in the house's zone (the process's, spec 061), of the day before `now`. */
function startOfYesterday(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
}

/**
 * Energy per hour or per local day (spec 277), stamped at the start of its period.
 *
 * The energy buckets hold finished periods only: the last complete hour, the
 * last complete day. What they do not have yet is summed from the raw bucket,
 * from yesterday's midnight; the whole range is when they have nothing at all.
 * A period both hold is counted once, from the raw bucket: a report that came
 * late is there before the hourly task adds it up again.
 */
async function readEnergyPeriods(
  read: (flux: string) => Promise<HistoryPoint[]>,
  rawBucket: string,
  params: {
    bucket: string;
    equipmentId: string;
    alias: string;
    from: Date;
    to: Date;
    resolution: Resolution;
  },
): Promise<HistoryPoint[]> {
  // A series cut in two by a zone change (a tag) has two points at one time: added up.
  const byTime = (points: HistoryPoint[]) => {
    const sums = new Map<number, number>();
    for (const { time, value } of points) {
      const t = Date.parse(time);
      sums.set(t, (sums.get(t) ?? 0) + value);
    }
    return sums;
  };

  const sums = byTime(
    await read(buildFluxQuery({ ...params, category: "energy", isDownsampled: true })),
  );
  const rawFrom =
    sums.size === 0
      ? params.from
      : new Date(Math.max(params.from.getTime(), startOfYesterday(new Date()).getTime()));
  if (rawFrom < params.to) {
    const recent = await read(
      buildFluxQuery({
        ...params,
        bucket: rawBucket,
        from: rawFrom,
        category: "energy",
        isDownsampled: false,
        startStamped: true,
      }),
    );
    // InfluxDB stamps a first window cut by the range at the start of the range:
    // part of a period, left out as it is from the energy buckets.
    const startsPeriod = (t: number) =>
      params.resolution === "1h" ? t % HOUR_MS === 0 : new Date(t).setHours(0, 0, 0, 0) === t;
    for (const [t, value] of byTime(recent)) if (startsPeriod(t)) sums.set(t, value);
  }
  return [...sums]
    .sort(([a], [b]) => a - b)
    .map(([t, value]) => ({ time: new Date(t).toISOString(), value }));
}

/**
 * Query historical data for an equipment binding.
 */
export async function queryHistory(
  influxClient: InfluxClient,
  params: {
    equipmentId: string;
    alias: string;
    from: string;
    to?: string;
    aggregation?: "raw" | "1h" | "1d" | "auto";
    dataType?: string;
    category?: string;
    /**
     * Spec 211 FR2.8 — called when a query failed and was only logged, so the
     * points returned may be partial. The REST route does not pass it.
     */
    onError?: () => void;
    /**
     * Spec 211 FR2.5 — aggregate the raw bucket on the fly, never a
     * downsampled one (recipes read at most 7 days, the raw retention, and
     * the last period may not be downsampled yet). The REST route does not pass it.
     */
    rawOnly?: boolean;
    /**
     * Spec 231 — treat a numeric series as stepped (a shutter position): raw
     * points with the #498 carry-in and end extension, like a boolean or enum.
     * The REST route does not pass it.
     */
    stepped?: boolean;
  },
  logger: Logger,
): Promise<HistoryQueryResult> {
  const config = influxClient.getConfig();
  const client = influxClient.getClient();
  if (!config || !client) {
    return { points: [], resolution: "raw" };
  }

  const fromDate = parseFrom(params.from);
  const toDate = params.to ? new Date(params.to) : new Date();
  const isDiscrete =
    params.dataType === "boolean" || params.dataType === "enum" || params.stepped === true;

  // Boolean/enum types always use raw resolution — mean aggregation is meaningless for state data
  const resolution = isDiscrete
    ? ("raw" as Resolution)
    : params.aggregation === "auto" || !params.aggregation
      ? autoResolution(fromDate.getTime(), toDate.getTime(), params.category)
      : params.aggregation;

  const queryApi = client.getQueryApi(config.org);
  const points: HistoryPoint[] = [];

  // Resolve target bucket based on resolution (raw, hourly, or daily)
  // Energy category uses dedicated energy buckets
  const targetBucket = params.rawOnly
    ? config.bucket
    : resolveBucket(config.bucket, resolution, params.category);

  try {
    if (resolution === "raw") {
      // Simple raw query
      const flux = buildFluxQuery({
        bucket: config.bucket,
        equipmentId: params.equipmentId,
        alias: params.alias,
        from: fromDate,
        to: toDate,
        resolution: "raw",
        isDiscrete,
      });

      for await (const { values, tableMeta } of queryApi.iterateRows(flux)) {
        const o = tableMeta.toObject(values);
        const time = o._time as string | undefined;
        const value = o._value as number | undefined;
        if (time && typeof value === "number") {
          points.push({ time, value });
        }
      }

      // #498 — a discrete (boolean/enum) state series is only sampled on change,
      // so the window can open and close between two changes. Anchor the step
      // line at the window start with the last state before it, and extend the
      // last known value to the window end (or now, whichever is earlier — never
      // draw a state into the future) so the line spans the whole graph.
      if (isDiscrete) {
        let priorValue: number | null = null;
        try {
          const carryFlux = buildLastBeforeQuery({
            bucket: config.bucket,
            equipmentId: params.equipmentId,
            alias: params.alias,
            from: fromDate,
            lookbackMs: DISCRETE_CARRY_IN_LOOKBACK_MS,
          });
          for await (const { values, tableMeta } of queryApi.iterateRows(carryFlux)) {
            const o = tableMeta.toObject(values);
            const v = o._value as number | undefined;
            if (typeof v === "number") priorValue = v;
          }
        } catch (err) {
          logger.debug(
            { err, equipmentId: params.equipmentId, alias: params.alias },
            "Discrete carry-in query failed",
          );
        }
        const extendTo = new Date(Math.min(toDate.getTime(), Date.now()));
        const bounded = applyDiscreteBoundaries(
          points,
          fromDate.toISOString(),
          extendTo.toISOString(),
          priorValue,
        );
        points.length = 0;
        points.push(...bounded);
      }
    } else if (CUMULATIVE_CATEGORIES.has(params.category ?? "")) {
      // Cumulative categories (energy, rain): read the sums of the downsampled bucket.
      const baseParams = {
        bucket: targetBucket,
        equipmentId: params.equipmentId,
        alias: params.alias,
        from: fromDate,
        to: toDate,
        resolution,
        category: params.category,
        isDownsampled: targetBucket !== config.bucket,
      };
      const collect = async (flux: string, into = points) => {
        for await (const { values, tableMeta } of queryApi.iterateRows(flux)) {
          const o = tableMeta.toObject(values);
          const time = o._time as string | undefined;
          const value = o._value as number | undefined;
          if (time && typeof value === "number") {
            into.push({ time, value });
          }
        }
        return into;
      };
      const isEnergyPeriods = params.category === "energy" && baseParams.isDownsampled;

      // Spec 186 — rain also reads the rain-hourly bucket, kept a year. Should
      // that bucket be missing (its setup failed and warned at startup), read
      // the hourly bucket alone rather than nothing.
      if (isRainLike(params.category) && baseParams.isDownsampled) {
        try {
          await collect(
            buildFluxQuery({ ...baseParams, rainHourlyBucket: `${config.bucket}-rain-hourly` }),
          );
        } catch (err) {
          // Warn once: a missing bucket fails every rain read the same way.
          const log = rainHourlyFailureWarned ? logger.debug : logger.warn;
          rainHourlyFailureWarned = true;
          log.call(
            logger,
            { err, equipmentId: params.equipmentId, alias: params.alias },
            "Rain-hourly read failed, reading the hourly bucket alone",
          );
          points.length = 0;
          await collect(buildFluxQuery(baseParams));
        }
      } else if (isEnergyPeriods) {
        points.push(
          ...(await readEnergyPeriods((flux) => collect(flux, []), config.bucket, baseParams)),
        );
      } else {
        await collect(buildFluxQuery(baseParams));
      }

      // Fallback: cumulative bucket has no data → try raw bucket with on-the-fly aggregation
      // (energy has just read it)
      if (points.length === 0 && targetBucket !== config.bucket && !isEnergyPeriods) {
        logger.debug(
          { bucket: targetBucket, equipmentId: params.equipmentId, alias: params.alias },
          "No data in cumulative bucket, falling back to raw",
        );
        const fallbackFlux = buildFluxQuery({
          bucket: config.bucket,
          equipmentId: params.equipmentId,
          alias: params.alias,
          from: fromDate,
          to: toDate,
          resolution,
          category: params.category,
        });

        for await (const { values, tableMeta } of queryApi.iterateRows(fallbackFlux)) {
          const o = tableMeta.toObject(values);
          const time = o._time as string | undefined;
          const value = o._value as number | undefined;
          if (time && typeof value === "number") {
            points.push({ time, value });
          }
        }
      }
    } else {
      // Aggregated query — try downsampled bucket first, fallback to raw
      const flux = buildAggregatedFluxQuery({
        bucket: targetBucket,
        baseBucket: config.bucket,
        equipmentId: params.equipmentId,
        alias: params.alias,
        from: fromDate,
        to: toDate,
        resolution,
      });

      for await (const { values, tableMeta } of queryApi.iterateRows(flux)) {
        const o = tableMeta.toObject(values);
        const time = o._time as string | undefined;
        const mean = o.mean as number | undefined;
        const min = o.min as number | undefined;
        const max = o.max as number | undefined;
        if (time && typeof mean === "number") {
          points.push({
            time,
            value: mean,
            min: typeof min === "number" ? min : undefined,
            max: typeof max === "number" ? max : undefined,
          });
        }
      }

      // Fallback: if downsampled bucket returned no data, try raw bucket with on-the-fly aggregation
      if (points.length === 0 && targetBucket !== config.bucket) {
        logger.debug(
          { bucket: targetBucket, equipmentId: params.equipmentId, alias: params.alias },
          "No data in downsampled bucket, falling back to raw",
        );
        const fallbackFlux = buildAggregatedFluxQuery({
          bucket: config.bucket,
          baseBucket: config.bucket,
          equipmentId: params.equipmentId,
          alias: params.alias,
          from: fromDate,
          to: toDate,
          resolution,
        });

        for await (const { values, tableMeta } of queryApi.iterateRows(fallbackFlux)) {
          const o = tableMeta.toObject(values);
          const time = o._time as string | undefined;
          const mean = o.mean as number | undefined;
          const min = o.min as number | undefined;
          const max = o.max as number | undefined;
          if (time && typeof mean === "number") {
            points.push({
              time,
              value: mean,
              min: typeof min === "number" ? min : undefined,
              max: typeof max === "number" ? max : undefined,
            });
          }
        }
      }
      points.splice(0, points.length, ...onePointPerTime(points));
    }
  } catch (err) {
    logger.error(
      { err, equipmentId: params.equipmentId, alias: params.alias },
      "InfluxDB query failed",
    );
    params.onError?.();
  }

  return { points, resolution };
}

/**
 * Query sparkline data — last 24h aggregated to ~48 points (30min windows).
 * Returns only values (no timestamps, no min/max) for lightweight inline rendering.
 */
export async function querySparkline(
  influxClient: InfluxClient,
  params: { equipmentId: string; alias: string },
  logger: Logger,
): Promise<number[]> {
  const config = influxClient.getConfig();
  const client = influxClient.getClient();
  if (!config || !client) return [];

  const queryApi = client.getQueryApi(config.org);
  const values: number[] = [];

  try {
    const flux = `from(bucket: "${config.bucket}")
  |> range(start: -24h)
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.equipmentId == "${fluxStr(params.equipmentId)}")
  |> filter(fn: (r) => r.alias == "${fluxStr(params.alias)}")
  |> filter(fn: (r) => r._field == "value_number")
  |> aggregateWindow(every: 30m, fn: mean, createEmpty: false)
  |> group()
  |> sort(columns: ["_time"])
  |> limit(n: 48)`;

    // `group()`: a zone or a category that changed today starts a new series
    // (both are tags), and each would otherwise be sorted on its own.
    for await (const { values: rowValues, tableMeta } of queryApi.iterateRows(flux)) {
      const o = tableMeta.toObject(rowValues);
      const v = o._value as number | undefined;
      if (typeof v === "number") {
        values.push(v);
      }
    }
  } catch (err) {
    logger.error(
      { err, equipmentId: params.equipmentId, alias: params.alias },
      "Sparkline query failed",
    );
  }

  return values;
}

/**
 * Query zone-level sparkline — last 24h, all equipments in the zone for a given
 * category, averaged into ~48 points (30min windows).
 */
export async function queryZoneSparkline(
  influxClient: InfluxClient,
  params: { zoneId: string; category: string },
  logger: Logger,
): Promise<number[]> {
  const config = influxClient.getConfig();
  const client = influxClient.getClient();
  if (!config || !client) return [];

  const queryApi = client.getQueryApi(config.org);
  const values: number[] = [];

  try {
    const flux = `from(bucket: "${config.bucket}")
  |> range(start: -24h)
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.zoneId == "${fluxStr(params.zoneId)}")
  |> filter(fn: (r) => r.category == "${fluxStr(params.category)}")
  |> filter(fn: (r) => r._field == "value_number")
  |> filter(fn: (r) => r.alias != "setpoint")
  |> aggregateWindow(every: 30m, fn: mean, createEmpty: false)
  |> group(columns: ["_time"])
  |> mean()
  |> group()
  |> sort(columns: ["_time"])
  |> limit(n: 48)`;

    for await (const { values: rowValues, tableMeta } of queryApi.iterateRows(flux)) {
      const o = tableMeta.toObject(rowValues);
      const v = o._value as number | undefined;
      if (typeof v === "number") {
        values.push(v);
      }
    }
  } catch (err) {
    logger.error(
      { err, zoneId: params.zoneId, category: params.category },
      "Zone sparkline query failed",
    );
  }

  return values;
}

/**
 * List historized aliases for an equipment.
 * Returns aliases that have data in InfluxDB.
 */
export async function queryHistorizedAliases(
  influxClient: InfluxClient,
  equipmentId: string,
  logger: Logger,
): Promise<string[]> {
  const config = influxClient.getConfig();
  const client = influxClient.getClient();
  if (!config || !client) return [];

  const queryApi = client.getQueryApi(config.org);
  const aliases: string[] = [];

  try {
    const flux = `from(bucket: "${config.bucket}")
  |> range(start: -30d)
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.equipmentId == "${fluxStr(equipmentId)}")
  |> keep(columns: ["alias"])
  |> distinct(column: "alias")`;

    for await (const { values, tableMeta } of queryApi.iterateRows(flux)) {
      const o = tableMeta.toObject(values);
      const alias = o._value;
      if (typeof alias === "string") {
        aliases.push(alias);
      }
    }
  } catch (err) {
    logger.error({ err, equipmentId }, "Failed to query historized aliases");
  }

  return aliases;
}

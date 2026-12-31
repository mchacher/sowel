import type { Logger } from "../core/logger.js";
import { buildEnergyDailySum, ENERGY_RETENTION } from "../core/influx-client.js";
import { localDateStr } from "../shared/local-date.js";

/**
 * Puts the daily energy points back on local days (#1750).
 *
 * The daily task used to cut its days at 00:00 UTC while every reader takes a
 * point for one local day, so the first hours of a night counted on the day
 * before. Maintenance scripts also left points of their own beside the task's,
 * which counted some hours twice. The hourly bucket keeps two years: a month
 * with a misplaced or missing day is computed again from it.
 *
 * Nothing remembers that this ran. The stamps themselves tell, so an old backup
 * restored or a home moved to another time zone is put right at the next start,
 * and so is a month whose rewrite was interrupted.
 *
 * When in doubt a day is left alone: see `daysToKeep`.
 */

/** What the rebuild needs of InfluxDB. */
export interface DailyEnergyStore {
  /** The rows of a Flux query. */
  query(flux: string): Promise<Record<string, unknown>[]>;
  /** Delete the `equipment_data` points of `[start, stop)`. Rejects when refused. */
  deletePoints(bucket: string, start: Date, stop: Date): Promise<void>;
}

export interface DailyRebuildOptions {
  store: DailyEnergyStore;
  /** The raw bucket's name, the others derive from it. */
  bucket: string;
  org: string;
  /** IANA zone the days are cut in: the one this process runs in. */
  tz: string;
  logger: Logger;
  now?: Date;
}

export interface DailyRebuildResult {
  /** Months computed again, `YYYY-MM`. */
  rebuilt: string[];
  /** Days left as they are, `YYYY-MM-DD`: the hourly points do not hold all of them. */
  kept: string[];
  /** False when InfluxDB failed on the way: some days may be missing for now. */
  done: boolean;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Below this, a gap is a late minute or a rounding, not a hole. */
const NEGLIGIBLE = { wh: 100, share: 0.02 } as const;

const localMidnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const nextMidnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
const isLocalMidnight = (t: number) => localMidnight(new Date(t)).getTime() === t;
const exceeds = (wh: number, reference: number) =>
  wh > Math.max(NEGLIGIBLE.wh, NEGLIGIBLE.share * reference);
const timeOf = (row: Record<string, unknown>) => Date.parse(String(row._time));

const energyIn = (bucket: string, start: Date, stop: Date) => `from(bucket: "${bucket}")
  |> range(start: ${start.toISOString()}, stop: ${stop.toISOString()})
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.category == "energy")
  |> filter(fn: (r) => r._field == "value_number")`;

/** Between two tries when InfluxDB fails: twice as long each time, up to an hour. */
const RETRY_MS = { first: 5 * 60_000, max: HOUR_MS } as const;

/**
 * Rebuild, and again later while InfluxDB fails. A month whose
 * write failed after its delete is empty until then: not until the next start,
 * which can be weeks away while the hourly points expire.
 */
export function keepDailyEnergyOnLocalDays(
  options: DailyRebuildOptions,
  retryMs: number = RETRY_MS.first,
): void {
  void rebuildDailyEnergy(options).then(({ done }) => {
    if (done) return;
    const next = Math.min(2 * retryMs, RETRY_MS.max);
    setTimeout(() => keepDailyEnergyOnLocalDays(options, next), retryMs).unref();
  });
}

/** Never throws: a failure is logged and said in the result. */
export async function rebuildDailyEnergy(
  options: DailyRebuildOptions,
): Promise<DailyRebuildResult> {
  const { store, bucket, org, tz, logger } = options;
  const now = options.now ?? new Date();
  const hourly = `${bucket}-energy-hourly`;
  const daily = `${bucket}-energy-daily`;
  const result: DailyRebuildResult = { rebuilt: [], kept: [], done: true };

  try {
    const today = localMidnight(now);
    const start = await startOfHistory(store, hourly, now);
    if (!start || start >= today) return result;

    const hourlyDays = new Set(
      (
        await store.query(`import "timezone"

${energyIn(hourly, start, today)}
  |> group()
  |> aggregateWindow(every: 1d, fn: count, createEmpty: false, timeSrc: "_start", location: timezone.location(name: "${tz}"))
  |> keep(columns: ["_time"])`)
      ).map(timeOf),
    );
    const stamps = (
      await store.query(`${energyIn(daily, start, today)}
  |> group()
  |> keep(columns: ["_time"])
  |> unique(column: "_time")`)
    ).map(timeOf);

    // Yesterday may simply not be summed yet: the task has it within the hour.
    const yesterday = localMidnight(new Date(today.getTime() - DAY_MS / 2)).getTime();
    const taskStart = localMidnight(new Date(today.getTime() - 2 * DAY_MS)).getTime();
    const stamped = new Set(stamps);
    const wrong = [
      ...stamps.filter((t) => !hourlyDays.has(t) && !isLocalMidnight(t)),
      ...[...hourlyDays].filter((t) => t < yesterday && !stamped.has(t)),
    ];
    if (wrong.length === 0) return result;

    const months = new Map<string, { first: Date; wrongDays: Set<number> }>();
    for (const t of wrong) {
      const d = new Date(t);
      const name = localDateStr(d).slice(0, 7);
      const month = months.get(name) ?? {
        first: new Date(d.getFullYear(), d.getMonth(), 1),
        wrongDays: new Set<number>(),
      };
      month.wrongDays.add(localMidnight(d).getTime());
      months.set(name, month);
    }

    // The latest month first: the oldest is the one whose hourly points expire.
    for (const [name, { first, wrongDays }] of [...months].sort(([x], [y]) => (x < y ? 1 : -1))) {
      const from = first < start ? start : first;
      const nextMonth = new Date(first.getFullYear(), first.getMonth() + 1, 1);
      const to = nextMonth > today ? today : nextMonth;

      const keep = daysToKeep(
        await readPoints(
          store,
          hourly,
          new Date(from.getTime() - 2 * DAY_MS),
          new Date(to.getTime() + 2 * DAY_MS),
        ),
        await readPoints(store, daily, from, to),
      );
      // The task writes these whatever is there: a point kept beside would double them.
      for (const day of keep) if (day >= taskStart) keep.delete(day);
      result.kept.push(...[...keep].sort((x, y) => x - y).map((t) => localDateStr(new Date(t))));
      if ([...wrongDays].every((day) => keep.has(day))) continue;

      for (const run of runsWithout(keep, from, to)) {
        // Delete then write: the points in place may carry other tags (an old
        // import), so writing over them would leave both.
        await store.deletePoints(daily, run.from, run.to);
        await store.query(
          buildEnergyDailySum({
            energyHourly: hourly,
            energyDaily: daily,
            org,
            tz,
            start: run.from.toISOString(),
            stop: run.to.toISOString(),
          }),
        );
      }
      result.rebuilt.push(name);
    }

    if (result.kept.length > 0) {
      logger.warn(
        { days: result.kept },
        "Daily energy left as it is for some days: the hourly history has holes there",
      );
    }
    if (result.rebuilt.length === 0) return result;
    logger.info(
      { tz, months: result.rebuilt },
      "Daily energy computed again from the hourly history, on local days",
    );
  } catch (err) {
    logger.warn({ err }, "Daily energy could not be put on local days, trying again later");
    result.done = false;
  }
  return result;
}

/**
 * Where to start: the first local day the hourly bucket holds in full, when the
 * retention is already eating into it. Otherwise nothing is missing, and the day
 * before counts too: the first hours of the history can be stamped there.
 */
async function startOfHistory(
  store: DailyEnergyStore,
  hourly: string,
  now: Date,
): Promise<Date | null> {
  const oldest = new Date(now.getTime() - ENERGY_RETENTION.hourly * 1000);
  const rows = await store.query(`${energyIn(hourly, oldest, now)}
  |> first()
  |> keep(columns: ["_time"])`);
  const times = rows.map(timeOf).filter(Number.isFinite);
  if (times.length === 0) return null;
  const first = new Date(Math.min(...times));
  return first.getTime() - oldest.getTime() < 2 * DAY_MS
    ? nextMidnight(first)
    : localMidnight(new Date(first.getTime() - DAY_MS));
}

interface EnergyPoint {
  time: number;
  equipmentId: string;
  alias: string;
  wh: number;
}

async function readPoints(
  store: DailyEnergyStore,
  bucket: string,
  from: Date,
  to: Date,
): Promise<EnergyPoint[]> {
  const rows = await store.query(`${energyIn(bucket, from, to)}
  |> keep(columns: ["_time", "_value", "equipmentId", "alias"])`);
  return rows.map((row) => ({
    time: timeOf(row),
    equipmentId: String(row.equipmentId),
    alias: String(row.alias),
    wh: Number(row._value),
  }));
}

/**
 * The local days, as their midnight, whose daily points must stay: the hourly
 * ones do not hold the whole day, so computing it again could lose energy. A day
 * without any daily point has nothing to lose and is never kept.
 *
 * - A daily point worth more than the hourly points of its day, over hours that
 *   are not all there. With all the hours there, the daily point is what is
 *   wrong (one installation had the sum of all its meters on four days).
 * - A daily total without a peak / off-peak split, where the hourly points have
 *   one for a part of the day only: the screens read the split when there is one,
 *   and would show that part alone.
 *
 * A kept point stamped at 00:00 UTC still holds its UTC day, so it overlaps the
 * rebuilt day after it by the hour or two between the two midnights.
 */
export function daysToKeep(hourly: EnergyPoint[], daily: EnergyPoint[]): Set<number> {
  const keep = new Set<number>();
  const series = new Map<string, EnergyPoint[]>();
  for (const p of hourly) {
    const key = `${p.equipmentId}/${p.alias}`;
    const points = series.get(key);
    if (points) points.push(p);
    else series.set(key, [p]);
  }
  const within = (key: string, from: number, to: number) =>
    (series.get(key) ?? []).filter((p) => p.time >= from && p.time < to);
  const total = (points: EnergyPoint[]) => points.reduce((sum, p) => sum + p.wh, 0);
  const hoursOf = (points: EnergyPoint[]) =>
    new Set(points.map((p) => Math.floor(p.time / HOUR_MS)));

  /** Per day and meter, the aliases its daily points have. */
  const meters = new Map<number, Map<string, Set<string>>>();
  for (const p of daily) {
    const day = localMidnight(new Date(p.time)).getTime();
    const dayEnd = nextMidnight(new Date(p.time)).getTime();
    const ofDay = meters.get(day) ?? new Map<string, Set<string>>();
    meters.set(day, ofDay);
    ofDay.set(p.equipmentId, (ofDay.get(p.equipmentId) ?? new Set()).add(p.alias));

    // Depending on who wrote it, a point holds the 24 h from its stamp or the
    // local day it is stamped in.
    const key = `${p.equipmentId}/${p.alias}`;
    const windows = [
      { from: p.time, to: p.time + DAY_MS },
      { from: day, to: dayEnd },
    ].map(({ from, to }) => ({
      points: within(key, from, to),
      hours: Math.round((to - from) / HOUR_MS),
    }));
    const lacks = windows.every(
      ({ points, hours }) => hoursOf(points).size < hours && exceeds(p.wh - total(points), p.wh),
    );
    // Without a single hourly point, even a few Wh would be lost.
    const absent = p.wh > 0 && windows.every(({ points }) => points.length === 0);
    if (lacks || absent) keep.add(day);
  }

  for (const [day, ofDay] of meters) {
    const dayEnd = nextMidnight(new Date(day)).getTime();
    for (const [id, aliases] of ofDay) {
      if (aliases.has("energy_hp") || aliases.has("energy_hc")) continue;
      const split = hoursOf([
        ...within(`${id}/energy_hp`, day, dayEnd),
        ...within(`${id}/energy_hc`, day, dayEnd),
      ]);
      if (split.size === 0) continue;
      const energy = within(`${id}/energy`, day, dayEnd);
      const unsplit = energy.filter((p) => !split.has(Math.floor(p.time / HOUR_MS)));
      if (exceeds(total(unsplit), total(energy))) keep.add(day);
    }
  }
  return keep;
}

/** `[from, to)` cut into stretches of whole days that leave out the days to keep. */
function runsWithout(keep: Set<number>, from: Date, to: Date): { from: Date; to: Date }[] {
  const runs: { from: Date; to: Date }[] = [];
  for (let day = from; day < to; day = nextMidnight(day)) {
    if (keep.has(day.getTime())) continue;
    const last = runs.at(-1);
    if (last && last.to.getTime() === day.getTime()) last.to = nextMidnight(day);
    else runs.push({ from: day, to: nextMidnight(day) });
  }
  return runs;
}

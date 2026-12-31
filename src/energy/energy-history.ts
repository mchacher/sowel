import { houseTimezone } from "../core/timezone.js";
import type { InfluxDB } from "@influxdata/influxdb-client";
import type { EquipmentManager } from "../equipments/equipment-manager.js";
import { isSubmeterEquipment, NON_SUBMETER_TYPES } from "../equipments/metering.js";
import type { StoredBatteryFigures } from "../shared/grid-side.js";
import { GRID_BATTERY_SERIES, HOME_BATTERY_SERIES } from "../shared/home-battery-contract.js";
import type {
  BilanPeriod,
  EnergyByUsagePoint,
  EnergyPoint,
  EnergyTotals,
  Equipment,
  SubmeterSeries,
  TariffVersion,
} from "../shared/types.js";
import { childrenByParent, subtractChildren } from "./metering-nesting.js";
import {
  gridSide,
  hasBatteryFigures,
  monthlyNeedsDaily,
  monthlyPricingPoints,
  pricePoints,
  priceTotals,
  type UnpricedPoint,
} from "./pricing.js";

// The energy history as the API gives it: read from InfluxDB, one point per
// window, priced, totalled. The routes (`src/api/routes/energy.ts`) only choose
// the period and shape the answer.

export function findEnergyEquipmentId(equipmentManager: EquipmentManager): string | null {
  const equipments = equipmentManager.getAll();
  const meter = equipments.find((eq) => eq.type === "main_energy_meter");
  return meter?.id ?? null;
}

export function findProductionEquipmentId(equipmentManager: EquipmentManager): string | null {
  const equipments = equipmentManager.getAll();
  const meter = equipments.find((eq) => eq.type === "energy_production_meter");
  return meter?.id ?? null;
}

/** The meters whose series make up the home's production. */
interface ProductionSources {
  equipmentId: string;
  localProducerIds: string[];
}

/**
 * Null without a production Equipment.
 *
 * Spec 195 — what a submeter's local production produced is production
 * too, and already inside autoconso / injection. Read from every
 * submeter, whatever its flag says TODAY: unticking it must not strip
 * past production while the autoconso written at the time keeps it.
 * `production` is the integrator's alias; a meter carrying a binding of
 * that name is left out so a device series is never mistaken for it.
 */
export function findProductionSources(
  equipmentManager: EquipmentManager,
): ProductionSources | null {
  const equipmentId = findProductionEquipmentId(equipmentManager);
  if (equipmentId === null) return null;
  const localProducerIds = equipmentManager
    .getAll()
    .filter((eq) => !NON_SUBMETER_TYPES.has(eq.type))
    .filter((eq) =>
      equipmentManager.getDataBindingsWithValues(eq.id).every((b) => b.alias !== "production"),
    )
    .map((eq) => eq.id);
  return { equipmentId, localProducerIds };
}

// Spec 119 — resolution literal extended to include "1mo" for the
// yearly bucket.  The same literal is exposed on
// `EnergyHistoryResponse.resolution`; keep the two in sync.
export type Resolution = "5min" | "1h" | "1d" | "1mo";

// Spec 119 — Influx aggregateWindow `every` string per resolution.
const EVERY_BY_RESOLUTION: Record<Resolution, string> = {
  "5min": "5m",
  "1h": "1h",
  "1d": "1d",
  "1mo": "1mo",
};

/** Where the energy series are read. */
export interface EnergyDb {
  client: InfluxDB;
  org: string;
}

/** What the reads of the main meter need (spec 200: shared by /energy/history
 *  and /energy/bilan). */
export interface EnergyReadCtx extends EnergyDb {
  equipmentManager: EquipmentManager;
  equipmentId: string;
  /** Null to leave the production out: every point then has none. */
  production: ProductionSources | null;
  /** Spec 202 — the dated prices, oldest first. */
  versions: TariffVersion[];
}

/** One bucket of InfluxDB, over one range, cut into windows. */
interface EnergyWindows extends EnergyDb {
  bucket: string;
  from: Date;
  to: Date;
  resolution: Resolution;
}

/** The Wh of one series over one window. */
interface EnergySum {
  time: string;
  alias: string;
  equipmentId?: string;
  wh: number;
}

/**
 * The energy series that pass `filters` (Flux conditions on `r`), summed per
 * window. The one query of this file.
 *
 * Spec 119 — the windows are cut by `windowCut`, so they start where
 * `expectedBucketTimes()` says (week on Monday 00:00 local, month on the 1st,
 * year on Jan 1st). Empty ones are not returned: the callers zero-fill.
 */
async function energySums(windows: EnergyWindows, filters: string[]): Promise<EnergySum[]> {
  const { client, org, bucket, from, to, resolution } = windows;
  const flux = `import "timezone"
from(bucket: "${bucket}")
  |> range(start: ${from.toISOString()}, stop: ${to.toISOString()})
  |> filter(fn: (r) => r._measurement == "equipment_data")
${filters.map((f) => `  |> filter(fn: (r) => ${f})`).join("\n")}
  |> filter(fn: (r) => r.category == "energy")
  |> filter(fn: (r) => r._field == "value_number")
  |> aggregateWindow(
       every: ${EVERY_BY_RESOLUTION[resolution]},
       fn: sum,
       createEmpty: false,
       timeSrc: "_start",
       ${windowCut(resolution, from)},
     )
  |> sort(columns: ["_time"])`;

  const sums: EnergySum[] = [];
  for await (const { values, tableMeta } of client.getQueryApi(org).iterateRows(flux)) {
    const row = tableMeta.toObject(values) as {
      _time: string;
      _value: number | null;
      alias: string;
      equipmentId?: string;
    };
    if (row._value == null) continue;
    sums.push({
      // As `expectedBucketTimes()` writes it, whatever the form of InfluxDB.
      time: new Date(row._time).toISOString(),
      alias: row.alias,
      equipmentId: row.equipmentId,
      wh: row._value,
    });
  }
  return sums;
}

/** Add `wh` to what the map holds for `time`. */
function addTo(sums: Map<string, number>, time: string, wh: number): void {
  sums.set(time, (sums.get(time) ?? 0) + wh);
}

/**
 * The production per window, by its start; empty when the context has none.
 * Same bucket-fallback logic as the consumption side: when period=day
 * the primary bucket is raw (7d retention), but a backfill — or simply
 * the live downsample — may have written the data only to
 * `-energy-hourly`. Fall back to it when the primary bucket is empty.
 */
async function loadProduction(
  ctx: EnergyReadCtx,
  buckets: string[],
  from: Date,
  to: Date,
  resolution: Resolution,
): Promise<Map<string, ProductionPoint>> {
  const prodMap = new Map<string, ProductionPoint>();
  if (!ctx.production) return prodMap;
  for (const b of buckets) {
    const prodPoints = await queryProductionPoints(
      { ...ctx, bucket: b, from, to, resolution },
      ctx.production,
    );
    for (const p of prodPoints) {
      prodMap.set(p.time, p);
    }
    if (prodMap.size > 0) break;
  }
  return prodMap;
}

/**
 * The history points of [from, to) at `resolution`: consumption HP/HC,
 * production, self-consumption, injection and their € (spec 123), one per
 * expected bucket (spec 119). `buckets` are tried in order until one has data.
 * `charged` also reads what charged the home battery (spec 258).
 */
export async function loadEnergyPoints(
  ctx: EnergyReadCtx,
  buckets: string[],
  from: Date,
  to: Date,
  resolution: Resolution,
  options: { charged?: boolean } = {},
): Promise<EnergyPoint[]> {
  const windows = (bucket: string) => ({ ...ctx, bucket, from, to, resolution });
  let hpHcPoints: ConsumptionPoint[] = [];
  let hpHcBucket = buckets[0];
  let legacyPoints: ConsumptionPoint[] = [];

  for (const b of buckets) {
    hpHcBucket = b;
    ({ hpHcPoints, legacyPoints } = await queryConsumptionPoints(windows(b), ctx.equipmentId));
    if (hpHcPoints.length > 0 || legacyPoints.length > 0) break;
  }

  // Merge: HP/HC points take priority; fill gaps with legacy
  const hpHcByTime = new Map(hpHcPoints.map((p) => [p.time, p]));
  const consumptionPoints: ConsumptionPoint[] = [];
  const allConsoTimes = new Set([
    ...hpHcPoints.map((p) => p.time),
    ...legacyPoints.map((p) => p.time),
  ]);
  for (const time of allConsoTimes) {
    const hpHc = hpHcByTime.get(time);
    if (hpHc) {
      consumptionPoints.push(hpHc);
    } else {
      const legacy = legacyPoints.find((p) => p.time === time);
      if (legacy) consumptionPoints.push(legacy);
    }
  }
  consumptionPoints.sort((a, b) => a.time.localeCompare(b.time));

  // Spec 258: what charged the battery is read on demand, and only when the
  // period has a battery's figures. A house without one runs no extra query.
  const [chargedByTime, prodMap] = await Promise.all([
    options.charged && hpHcPoints.some((p) => p.battery)
      ? queryBatteryCharged(windows(hpHcBucket), ctx.equipmentManager)
      : null,
    loadProduction(ctx, buckets, from, to, resolution),
  ]);

  // Spec 119 — always return N buckets for the period.  Walk the
  // expected bucket times in local TZ and zero-fill any bucket
  // that neither consumption nor production data filled.  This
  // gives consumers (web UI, sowel-energy-display firmware) a
  // fixed-length array to iterate without gap-handling code.
  // Spec 123 — value each bucket in € at read time using the
  // current TariffPrices. Per-point cost matches the raw bucket
  // consumption (chart bar tooltips); totals' cost uses the
  // grid-side hp/hc (autoconso-subtracted) to match the summary
  // card "grid consumption" semantics.
  const consoByTime = new Map(consumptionPoints.map((p) => [p.time, p]));
  const points: UnpricedPoint[] = [];
  for (const time of expectedBucketTimes(from, to, resolution)) {
    const conso = consoByTime.get(time);
    const hp = conso?.hp ?? 0;
    const hc = conso?.hc ?? 0;
    const prodData = prodMap.get(time);
    const prod = prodData?.prod ?? 0;
    const autoconso = prodData?.autoconso ?? 0;
    const injection = prodData?.injection ?? 0;
    points.push({
      time,
      hp,
      hc,
      prod,
      autoconso,
      injection,
      ...(conso?.battery
        ? {
            battery_to_house: conso.battery.battery_to_house_hp + conso.battery.battery_to_house_hc,
            ...(chargedByTime ? { battery_charged: chargedByTime.get(time) ?? 0 } : {}),
            battery_from_grid:
              conso.battery.battery_from_grid_hp + conso.battery.battery_from_grid_hc,
            ...conso.battery,
          }
        : {}),
    });
  }

  // Spec 202 — each point at the prices in force at its start.
  return pricePoints(points, ctx.versions);
}

/**
 * The priced points of a range and the points its totals are priced on
 * (spec 202). They are the same, except for a monthly range with a price
 * change inside a month: the month crossed is then priced from its days, in
 * the points and in the totals; the other months keep their monthly point.
 */
export async function loadPricedPoints(
  ctx: EnergyReadCtx,
  buckets: string[],
  from: Date,
  to: Date,
  resolution: Resolution,
  options: { charged?: boolean } = {},
): Promise<{ points: EnergyPoint[]; pricingPoints: EnergyPoint[] }> {
  const points = await loadEnergyPoints(ctx, buckets, from, to, resolution, options);
  if (resolution !== "1mo" || !monthlyNeedsDaily(ctx.versions, from, to)) {
    return { points, pricingPoints: points };
  }
  const daily = await loadEnergyPoints(ctx, buckets, from, to, "1d");
  const priced = pricePoints(points, ctx.versions, { monthly: true, daily });
  return {
    points: priced,
    pricingPoints: monthlyPricingPoints(priced, ctx.versions, daily),
  };
}

/** The partition of the main meter's consumption by sub-meter (spec 091,
 *  173, 179): each partition meter net of the meters declared inside it, and
 *  the "other" residual. Costs are left at 0 for the caller. Extracted
 *  unchanged from GET /energy/by-usage (spec 200). */
interface UsagePartition {
  submeters: SubmeterSeries[];
  totalsByEquipment: Record<string, number>;
  otherPoints: EnergyByUsagePoint[];
  otherTotal: number;
  mainTotal: number;
}

/** Enrolled meters, split into the partition and the separate supplies. */
export function partitionEquipments(equipmentManager: EquipmentManager): {
  submeterEquipments: Equipment[];
  separateEquipments: Equipment[];
} {
  // Any equipment carrying a numeric power/energy channel, except the house
  // total / production meters (#523). Only the non-excluded types trigger a
  // binding fetch, which isSubmeterEquipment inspects for a numeric channel.
  const enrolledEquipments = equipmentManager.getAll().filter((eq) => {
    if (NON_SUBMETER_TYPES.has(eq.type)) return false;
    return isSubmeterEquipment(eq.type, equipmentManager.getDataBindingsWithValues(eq.id));
  });
  // Spec 179 — a meter fed by a separate supply measures energy the main
  // meter never carried. It leaves the partition (Σ, `other`, cost) entirely
  // and is rendered apart, raw and uncosted: its tariff is unknown here.
  return {
    submeterEquipments: enrolledEquipments.filter((eq) => !eq.separateSupply),
    separateEquipments: enrolledEquipments.filter((eq) => eq.separateSupply),
  };
}

export async function loadUsagePartition(
  db: EnergyDb,
  buckets: string[],
  submeterEquipments: Equipment[],
  mainEquipmentId: string | null,
  from: Date,
  to: Date,
  resolution: Resolution,
): Promise<UsagePartition> {
  // Spec 119 — every series in the response is N buckets long
  // (fixed per period).
  const bucketTimes = expectedBucketTimes(from, to, resolution);

  // Per-submeter series
  const submeters: SubmeterSeries[] = [];
  const totalsByEquipment: Record<string, number> = {};
  const sumPerTime = new Map<string, number>();

  const sortedSubmeters = [...submeterEquipments].sort((a, b) => a.id.localeCompare(b.id));

  // Raw measurement of every submeter first: spec 173 needs a child's series
  // in hand before its parent's can be rendered.
  const rawSeries = await loadSubmeterSeries(db, buckets, sortedSubmeters, from, to, resolution);

  // Spec 173 — a switchboard nests: a gîte clamp, and the water-heater clamp
  // fed from it. Both enrol as submeters, so without this the heater lands in
  // two slices and the residual loses it. Each parent is rendered minus its
  // direct children, which is also what makes a chain add back up.
  const nesting = childrenByParent(sortedSubmeters);
  const rendered = subtractChildren(rawSeries, nesting);

  for (let i = 0; i < sortedSubmeters.length; i++) {
    const eq = sortedSubmeters[i];
    const points = rendered.get(eq.id) ?? [];
    const total = points.reduce((acc, p) => acc + p.wh, 0);
    // Flagged on what was actually subtracted, not on the mere presence of a
    // declaration: a child that reported nothing for the period leaves its
    // parent identical to its card, and saying "net of its submeters" there
    // sends the reader looking for a difference that is not on screen.
    const rawTotal = (rawSeries.get(eq.id) ?? []).reduce((acc, p) => acc + p.wh, 0);
    totalsByEquipment[eq.id] = total;
    for (const p of points) {
      sumPerTime.set(p.time, (sumPerTime.get(p.time) ?? 0) + p.wh);
    }
    submeters.push({
      id: eq.id,
      name: eq.name,
      color: pickPaletteColor(i),
      colorIndex: i,
      points,
      cost: 0, // Spec 123 — filled below once blended rate is known.
      ...(rawTotal > total ? { netOfChildren: true } : {}),
    });
  }

  // "Other" residual = main meter consumption per time - Σ submeters per time, clamped ≥ 0.
  // Built against the canonical bucket list so the array length matches the submeters'.
  const otherPoints: EnergyByUsagePoint[] = [];
  let otherTotal = 0;
  let mainTotal = 0;

  if (mainEquipmentId) {
    const mainPoints = await firstPerWindow(buckets, bucketTimes, (bucket) =>
      queryMainConsumptionPoints({ ...db, bucket, from, to, resolution }, mainEquipmentId),
    );
    for (const { time, wh } of mainPoints) {
      mainTotal += wh;
      const subs = sumPerTime.get(time) ?? 0;
      const other = Math.max(0, wh - subs);
      otherPoints.push({ time, wh: other });
      otherTotal += other;
    }
  }

  return { submeters, totalsByEquipment, otherPoints, otherTotal, mainTotal };
}

/**
 * Spec 200 — what a Bilan period is compared with: the 7 days before (day),
 * the same month a year earlier (month), the previous year (year). Read from
 * the downsampled buckets: the comparison never needs the raw one.
 */
export function bilanReferenceRange(
  period: BilanPeriod,
  from: Date,
  baseBucket: string,
): { from: Date; to: Date; resolution: Resolution; bucket: string } {
  if (period === "day") {
    const start = new Date(from);
    start.setDate(start.getDate() - 7);
    return {
      from: start,
      to: new Date(from),
      resolution: "1d",
      bucket: `${baseBucket}-energy-hourly`,
    };
  }
  if (period === "month") {
    return {
      from: new Date(from.getFullYear() - 1, from.getMonth(), 1),
      to: new Date(from.getFullYear() - 1, from.getMonth() + 1, 1),
      resolution: "1d",
      bucket: `${baseBucket}-energy-daily`,
    };
  }
  return {
    from: new Date(from.getFullYear() - 1, 0, 1),
    to: new Date(from.getFullYear(), 0, 1),
    resolution: "1mo",
    bucket: `${baseBucket}-energy-daily`,
  };
}

/**
 * Spec 119 — server timezone used by Flux `aggregateWindow(location:)`
 * to align week / month / year buckets on the local midnight (and the
 * 1st of the local month / year), not UTC.  Reads `process.env.TZ`
 * with the docker-compose default `"Europe/Paris"` as the fallback.
 */
export function getServerTz(): string {
  return houseTimezone();
}

/**
 * Where `aggregateWindow` cuts its windows: days and months on the local
 * calendar, hours from the start of the range (a local midnight).
 *
 * Not the calendar for hours: the day the clock goes back, InfluxDB would put
 * the two passes of the repeated hour in one window and leave the other empty.
 */
function windowCut(resolution: Resolution, from: Date): string {
  if (resolution === "1d" || resolution === "1mo") {
    return `location: timezone.location(name: "${getServerTz()}")`;
  }
  // Not 0 only where the local time is off the UTC hour (India, Adelaide).
  // Whole minutes: before 1911 the local time was also off by some seconds.
  return `offset: ${Math.trunc(from.getTime() / 60_000) % 60}m`;
}

/**
 * Spec 119 — walk `[from, to)` by `resolution` steps in the server's
 * local TZ and return each bucket-start as a UTC ISO string.  Used
 * by the route handlers to produce a fixed N-points response: any
 * bucket Influx did not return a row for is zero-filled.
 *
 * For `"5min"` / `"1h"` the walk is a fixed millis bump.  For
 * `"1d"` and `"1mo"` it goes through `setDate` / `setMonth`, which
 * keep the same local time across DST switches and clamp end-of-month
 * correctly (Jan 31 + 1 month → Feb 28/29).
 */
export function expectedBucketTimes(from: Date, to: Date, resolution: Resolution): string[] {
  const times: string[] = [];
  let cursor = new Date(from);
  while (cursor < to) {
    times.push(cursor.toISOString());
    if (resolution === "5min") {
      cursor = new Date(cursor.getTime() + 5 * 60 * 1000);
    } else if (resolution === "1h") {
      cursor = new Date(cursor.getTime() + 60 * 60 * 1000);
    } else if (resolution === "1d") {
      const next = new Date(cursor);
      next.setDate(next.getDate() + 1);
      cursor = next;
    } else {
      // "1mo"
      const next = new Date(cursor);
      next.setMonth(next.getMonth() + 1);
      cursor = next;
    }
  }
  return times;
}

export function computeRange(
  period: string,
  dateStr: string,
  baseBucket: string,
): { from: Date; to: Date; resolution: Resolution; bucket: string } {
  const date = new Date(dateStr + "T00:00:00");

  switch (period) {
    case "day": {
      const from = new Date(date);
      const to = new Date(date);
      to.setDate(to.getDate() + 1);
      const ageMs = Date.now() - from.getTime();
      const isRecent = ageMs < 6 * 24 * 60 * 60 * 1000;
      return {
        from,
        to,
        resolution: "1h",
        bucket: isRecent ? baseBucket : `${baseBucket}-energy-hourly`,
      };
    }
    case "week": {
      const from = new Date(date);
      const dayOfWeek = from.getDay();
      const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
      from.setDate(from.getDate() + mondayOffset);
      const to = new Date(from);
      to.setDate(to.getDate() + 7);
      // Spec 119 — daily resolution so the response is 7 buckets,
      // not 168 hourly points.  Flux aggregates the hourly bucket up
      // to 1 day at query time.
      return { from, to, resolution: "1d", bucket: `${baseBucket}-energy-hourly` };
    }
    case "month": {
      const from = new Date(date.getFullYear(), date.getMonth(), 1);
      const to = new Date(date.getFullYear(), date.getMonth() + 1, 1);
      return { from, to, resolution: "1d", bucket: `${baseBucket}-energy-daily` };
    }
    case "year": {
      const from = new Date(date.getFullYear(), 0, 1);
      const to = new Date(date.getFullYear() + 1, 0, 1);
      // Spec 119 — monthly resolution so the response is 12 buckets,
      // not ~365 daily points.
      return { from, to, resolution: "1mo", bucket: `${baseBucket}-energy-daily` };
    }
    default: {
      const from = new Date(date);
      const to = new Date(date);
      to.setDate(to.getDate() + 1);
      return { from, to, resolution: "5min", bucket: baseBucket };
    }
  }
}

interface ConsumptionPoint {
  time: string;
  hp: number;
  hc: number;
  /** Absent for a bucket written without a home battery. */
  battery?: StoredBatteryFigures;
}

const GRID_BATTERY_ALIASES = Object.values(GRID_BATTERY_SERIES);

function isComplete(figures: Partial<StoredBatteryFigures>): figures is StoredBatteryFigures {
  return GRID_BATTERY_ALIASES.every((alias) => figures[alias] !== undefined);
}

/**
 * Consumption per window, HP and HC, with the home battery's figures (spec 258),
 * stored on the same equipment. Apart, the total a meter stores under `energy`
 * without a tariff: the fallback of the windows that have no HP/HC.
 *
 * The household writer stores its six series together, zeros included. A window
 * with only some of them never had a battery: the meter has a counter of its
 * own under one of these names, and it must not touch the bill.
 */
async function queryConsumptionPoints(
  windows: EnergyWindows,
  equipmentId: string,
): Promise<{ hpHcPoints: ConsumptionPoint[]; legacyPoints: ConsumptionPoint[] }> {
  const aliases = ["energy_hp", "energy_hc", "energy", ...GRID_BATTERY_ALIASES];
  const sums = await energySums(windows, [
    `r.equipmentId == "${equipmentId}"`,
    aliases.map((alias) => `r.alias == "${alias}"`).join(" or "),
  ]);

  const hpMap = new Map<string, number>();
  const hcMap = new Map<string, number>();
  const batteryMap = new Map<string, Partial<StoredBatteryFigures>>();
  const legacyPoints: ConsumptionPoint[] = [];
  for (const { time, alias, wh } of sums) {
    if (alias === "energy_hp") addTo(hpMap, time, wh);
    else if (alias === "energy_hc") addTo(hcMap, time, wh);
    else if (alias === "energy") {
      if (wh > 0) legacyPoints.push({ time, hp: wh, hc: 0 });
    } else {
      const figure = GRID_BATTERY_ALIASES.find((name) => name === alias);
      if (!figure) continue;
      const figures = batteryMap.get(time) ?? {};
      figures[figure] = (figures[figure] ?? 0) + wh;
      batteryMap.set(time, figures);
    }
  }

  const points: ConsumptionPoint[] = [];
  for (const time of new Set([...hpMap.keys(), ...hcMap.keys(), ...batteryMap.keys()])) {
    const hp = hpMap.get(time) ?? 0;
    const hc = hcMap.get(time) ?? 0;
    const battery = batteryMap.get(time);
    if (battery && isComplete(battery)) {
      // Kept at 0 Wh of consumption: the battery may have been charging.
      points.push({ time, hp, hc, battery });
    } else if (hp + hc > 0) {
      points.push({ time, hp, hc });
    }
  }
  points.sort((a, b) => a.time.localeCompare(b.time));
  return { hpHcPoints: points, legacyPoints };
}

/**
 * Spec 258: the Wh that charged the home battery, per window. Read by alias and
 * not by equipment id: a battery deleted or replaced keeps its past. A series
 * of that name on an equipment of another type is left out.
 */
async function queryBatteryCharged(
  windows: EnergyWindows,
  equipmentManager: EquipmentManager,
): Promise<Map<string, number>> {
  const otherIds = new Set(
    equipmentManager
      .getAll()
      .filter((eq) => eq.type !== "home_battery")
      .map((eq) => eq.id),
  );
  const charged = new Map<string, number>();
  for (const { time, equipmentId, wh } of await energySums(windows, [
    `r.alias == "${HOME_BATTERY_SERIES.charged}"`,
  ])) {
    if (!equipmentId || !otherIds.has(equipmentId)) addTo(charged, time, wh);
  }
  return charged;
}

interface ProductionPoint {
  time: string;
  prod: number;
  autoconso: number;
  injection: number;
}

/**
 * Query production energy points from InfluxDB.
 * Production Equipment stores 3 aliases: "energy" (total), "autoconso", "injection".
 * Spec 195 — each local producer (a submeter flagged `localProduction`) adds its
 * `production` alias to the total; its own `energy` is consumption and is not read.
 */
async function queryProductionPoints(
  windows: EnergyWindows,
  { equipmentId, localProducerIds }: ProductionSources,
): Promise<ProductionPoint[]> {
  const aliasFilter = `r.alias == "energy" or r.alias == "autoconso" or r.alias == "injection"`;
  const localFilter = localProducerIds
    .map((id) => ` or (r.equipmentId == "${id}" and r.alias == "production")`)
    .join("");
  const sums = await energySums(windows, [
    `(r.equipmentId == "${equipmentId}" and (${aliasFilter}))${localFilter}`,
  ]);

  const prodMap = new Map<string, number>();
  const autoMap = new Map<string, number>();
  const injMap = new Map<string, number>();
  for (const { time, alias, wh } of sums) {
    if (alias === "energy" || alias === "production") addTo(prodMap, time, wh);
    else if (alias === "autoconso") addTo(autoMap, time, wh);
    else if (alias === "injection") addTo(injMap, time, wh);
  }

  const points: ProductionPoint[] = [];
  for (const time of new Set([...prodMap.keys(), ...autoMap.keys(), ...injMap.keys()])) {
    const prod = prodMap.get(time) ?? 0;
    const autoconso = autoMap.get(time) ?? 0;
    const injection = injMap.get(time) ?? 0;
    if (prod > 0 || autoconso > 0 || injection > 0) {
      points.push({ time, prod, autoconso, injection });
    }
  }
  return points.sort((a, b) => a.time.localeCompare(b.time));
}

/** The own series of each submeter that has one: alias `energy`, without its empty windows. */
async function querySubmeterPoints(
  windows: EnergyWindows,
  equipmentIds: readonly string[],
): Promise<Map<string, Map<string, number>>> {
  const series = new Map<string, Map<string, number>>();
  for (const { time, equipmentId, wh } of await energySums(windows, [
    equipmentIds.map((id) => `r.equipmentId == "${id}"`).join(" or "),
    `r.alias == "energy"`,
  ])) {
    if (!equipmentId) continue;
    const byTime = series.get(equipmentId) ?? new Map<string, number>();
    addTo(byTime, time, wh);
    series.set(equipmentId, byTime);
  }
  for (const [id, byTime] of series) {
    for (const [time, wh] of byTime) if (!(wh > 0)) byTime.delete(time);
    if (byTime.size === 0) series.delete(id);
  }
  return series;
}

/**
 * Main-meter consumption per time bucket, summed across HP/HC + legacy
 * energy alias. Used as the "total" baseline from which submeters are
 * subtracted to compute the "Other" residual.
 */
async function queryMainConsumptionPoints(
  windows: EnergyWindows,
  equipmentId: string,
): Promise<EnergyByUsagePoint[]> {
  // Sum HP+HC at each timestamp (legacy "energy" rows are already the total).
  // De-dupe: if both HP/HC and legacy exist for the same time, prefer HP+HC.
  const hpHcByTime = new Map<string, number>();
  const legacyByTime = new Map<string, number>();
  for (const { time, alias, wh } of await energySums(windows, [
    `r.equipmentId == "${equipmentId}"`,
    `r.alias == "energy_hp" or r.alias == "energy_hc" or r.alias == "energy"`,
  ])) {
    addTo(alias === "energy" ? legacyByTime : hpHcByTime, time, wh);
  }

  const points: EnergyByUsagePoint[] = [];
  for (const time of new Set([...hpHcByTime.keys(), ...legacyByTime.keys()])) {
    const wh = hpHcByTime.get(time) ?? legacyByTime.get(time) ?? 0;
    if (wh > 0) points.push({ time, wh });
  }
  return points;
}

/** The points of the first bucket that has any, one per window, 0 when missing. */
async function firstPerWindow(
  buckets: string[],
  bucketTimes: string[],
  read: (bucket: string) => Promise<EnergyByUsagePoint[]>,
): Promise<EnergyByUsagePoint[]> {
  let points: EnergyByUsagePoint[] = [];
  for (const bucket of buckets) {
    points = await read(bucket);
    if (points.length > 0) break;
  }
  const byTime = new Map(points.map((p) => [p.time, p.wh] as const));
  return bucketTimes.map((time) => ({ time, wh: byTime.get(time) ?? 0 }));
}

/**
 * The own series of each meter, one point per window (spec 119), 0 when
 * missing. All are read together, each from the first bucket that has any of
 * its points.
 */
export async function loadSubmeterSeries(
  db: EnergyDb,
  buckets: string[],
  equipments: readonly Equipment[],
  from: Date,
  to: Date,
  resolution: Resolution,
): Promise<Map<string, EnergyByUsagePoint[]>> {
  const found = new Map<string, Map<string, number>>();
  for (const bucket of buckets) {
    const missing = equipments.map((eq) => eq.id).filter((id) => !found.has(id));
    if (missing.length === 0) break;
    const windows = { ...db, bucket, from, to, resolution };
    for (const [id, byTime] of await querySubmeterPoints(windows, missing)) found.set(id, byTime);
  }
  const times = expectedBucketTimes(from, to, resolution);
  return new Map(
    equipments.map(({ id }) => {
      const byTime = found.get(id);
      return [id, times.map((time) => ({ time, wh: byTime?.get(time) ?? 0 }))];
    }),
  );
}

/** Submeter colours sent as `color` to API clients: the palette from before
 *  spec 196, unchanged so an external client keeps drawing the same colours
 *  (spec 196 FR-E: additive, `color` kept). Each series also carries
 *  `colorIndex`, which the Sowel UI turns into the themed variable
 *  (`--series-N` in design-system/tokens.css); this hex list no longer reaches
 *  the Sowel UI except through an older server, where it is the fallback. */
export const SUBMETER_PALETTE = [
  "#60A5FA", // soft blue
  "#34D399", // emerald
  "#F87171", // soft red
  "#A78BFA", // lavender
  "#22D3EE", // cyan
  "#FB7185", // coral pink
  "#FBBF24", // soft amber
  "#818CF8", // pale indigo
];

export function pickPaletteColor(index: number): string {
  return SUBMETER_PALETTE[index % SUBMETER_PALETTE.length];
}

/**
 * The Wh totals of the points, and the grid bill priced on `pricingPoints`
 * with the version of each point's date (spec 202).
 */
export function computeTotals(
  points: EnergyPoint[],
  pricingPoints: EnergyPoint[],
  versions: TariffVersion[],
): EnergyTotals {
  let totalHp = 0;
  let totalHc = 0;
  let totalProduction = 0;
  let totalAutoconso = 0;
  let totalInjection = 0;
  // Spec 258: undefined until a point carries a battery's figures.
  let battery:
    { toHouse: number; fromGrid: number; fromGridHp: number; fromGridHc: number } | undefined;
  for (const p of points) {
    // hp and hc include autoconsumption (total household consumption split by tariff).
    // Subtract autoconso per-point to get grid-only HP/HC, distributing proportionally
    // when a point straddles a tariff boundary (both hp and hc > 0).
    const grid = gridSide(p);
    totalHp += grid.hp;
    totalHc += grid.hc;
    totalProduction += p.prod;
    totalAutoconso += p.autoconso;
    totalInjection += p.injection;
    if (hasBatteryFigures(p)) {
      battery ??= { toHouse: 0, fromGrid: 0, fromGridHp: 0, fromGridHc: 0 };
      battery.toHouse += p.battery_to_house;
      battery.fromGrid += p.battery_from_grid;
      battery.fromGridHp += p.battery_from_grid_hp;
      battery.fromGridHc += p.battery_from_grid_hc;
    }
  }
  // Spec 123 — totals cost reflects the grid-side hp/hc (post autoconso
  // subtraction) so the summary card matches what the user actually
  // pays the utility.
  const totalsCost = priceTotals(pricingPoints, versions);
  return {
    total_consumption: totalHp + totalHc,
    total_hp: totalHp,
    total_hc: totalHc,
    total_production: totalProduction,
    total_autoconso: totalAutoconso,
    total_injection: totalInjection,
    ...(battery
      ? {
          total_battery_to_house: battery.toHouse,
          total_battery_from_grid: battery.fromGrid,
          total_battery_from_grid_hp: battery.fromGridHp,
          total_battery_from_grid_hc: battery.fromGridHc,
        }
      : {}),
    cost_hp: totalsCost.cost_hp,
    cost_hc: totalsCost.cost_hc,
    cost_total: totalsCost.cost_total,
  };
}

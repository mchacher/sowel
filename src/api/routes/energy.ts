import type { FastifyInstance } from "fastify";
import { localDateStr } from "../../shared/local-date.js";
import type { Logger } from "../../core/logger.js";
import type { SettingsManager } from "../../core/settings-manager.js";
import type { EquipmentManager } from "../../equipments/equipment-manager.js";
import { SUMMER_DEFAULT, type TariffClassifier } from "../../energy/tariff-classifier.js";
import type { CapacityArbiter } from "../../energy/capacity-arbiter.js";
import type { ArbiterMetricsStore } from "../../energy/arbiter-metrics-store.js";
import type { ArbiterPublicState } from "../../shared/types.js";
import { ARBITER_METRICS_RETENTION_DAYS } from "../../energy/arbiter-metrics-store.js";
import {
  CONTRACT_SETTING_KEY,
  gridSide,
  hasBatteryFigures,
  isPriced,
  monthlyNeedsDaily,
  monthlyPricingPoints,
  normalizeContract,
  periodFee,
  priceSpans,
  resolveContract,
  pricePoints,
  pricesAt,
  priceSeries,
  priceTotals,
} from "../../energy/pricing.js";
import { TariffVersionError, type TariffVersionStore } from "../../energy/tariff-version-store.js";
import { PriceFileError } from "../../energy/price-file/price-file.js";
import type { PriceFileSync } from "../../energy/price-file/price-file-sync.js";
import { GRID_BATTERY_SERIES, HOME_BATTERY_SERIES } from "../../shared/home-battery-contract.js";
import { isSubmeterEquipment, NON_SUBMETER_TYPES } from "../../equipments/metering.js";
import { childrenByParent, subtractChildren } from "../../energy/metering-nesting.js";
import type { InfluxClient } from "../../core/influx-client.js";
import type {
  EnergyPoint,
  EnergyTotals,
  EnergyHistoryResponse,
  EnergyStatus,
  DaySchedule,
  PriceFileStatus,
  TariffContract,
  TariffPrices,
  TariffSeason,
  TariffVersion,
  TariffVersionInput,
  EnergyByUsageResponse,
  SubmeterSeries,
  EnergyByUsagePoint,
  ArbiterMetricsResponse,
  BilanPeriod,
  Equipment,
  EnergyBilanResponse,
} from "../../shared/types.js";
import type { ArbiterGainStore } from "../../energy/arbiter-gain-store.js";
import type { ArbiterGainMeter } from "../../energy/arbiter-gain-meter.js";
import { arbiterTile, computeBilan, type UsageSeries } from "../../energy/bilan.js";

import { requireAdmin } from "../../auth/auth-middleware.js";
import { nonEmptyString } from "../schemas.js";
import type { PvForecaster } from "../../energy/pv/pv-forecaster.js";
import { EMPTY_ACCURACY, queryPvAccuracy, type PvAccuracy } from "../../energy/pv/pv-accuracy.js";

/**
 * Shortest window the accuracy figure is ever computed over, in days (#907).
 * The chart may be zoomed tighter than this; the score is not.
 */
const ACCURACY_MIN_DAYS = 7;

/**
 * Drop the paired and measured hours the chart will not draw.
 *
 * The score is computed over a wider window than the zoom, and shipping those
 * extra hours would draw a 30-day history behind a one-day selection. The
 * aggregates are already computed and ride along untouched.
 */
export function trimToWindow(accuracy: PvAccuracy, days: number): PvAccuracy {
  const from = Date.now() - days * 86_400_000;
  const kept = (at: string) => {
    const ms = Date.parse(at);
    return !Number.isFinite(ms) || ms >= from;
  };
  return {
    ...accuracy,
    points: accuracy.points.filter((p) => kept(p.at)),
    measured: accuracy.measured.filter((m) => kept(m.at)),
  };
}
import { isActiveSolarProfile } from "../../energy/pv/solar-profile.js";
import { ALERT_DAYS, MIN_NORMAL_DAYS } from "../../energy/pv/pv-health.js";

/** Trailing days of the health series shipped to the card. */
const HEALTH_DISPLAY_DAYS = 120;
import { totalPeakWc } from "../../energy/pv/solar-geometry.js";

interface EnergyDeps {
  equipmentManager: EquipmentManager;
  influxClient: InfluxClient;
  settingsManager: SettingsManager;
  tariffClassifier: TariffClassifier;
  tariffVersions: TariffVersionStore; // spec 202 — the dated prices
  priceFileSync?: PriceFileSync | null; // spec 203 — absent in harnesses that do not exercise it
  capacityArbiter: CapacityArbiter | null; // spec 140 — null in some tests
  arbiterMetricsStore: ArbiterMetricsStore | null; // spec 158 — null in some tests
  arbiterGain?: { store: ArbiterGainStore; meter: ArbiterGainMeter } | null; // spec 200
  pvForecaster: PvForecaster | null; // spec 160 — null in some tests
  logger: Logger;
}

// ── Tariff body schema (#597, #482 Lot C) ──────────────────────────────
//
// Deferred from #482 as "nested and verbose", which it is; it is also entirely
// structural, so the handler is left with nothing to check. Admin gating needs
// no hook here: this PUT is absent from STANDARD_WRITE_ALLOWLIST, so the global
// fail-closed role gate refuses a non-admin in an onRequest hook, long before
// validation. The GET beside it carries its own check because that gate covers
// only mutating methods (#381).
//
// Two deliberate tightenings against the hand-rolled version, each pinned by a
// test. `days` is `integer`, where `typeof day === "number"` accepted 2.5, a
// value `getDay()` can never equal. `start`/`end` are non-empty strings, where
// `!slot.start` accepted any truthy value including `5` and `true`. Neither was
// a working input; both were silent nonsense.
//
// Spec 202 — `prices` is optional: the prices live in the tariff versions, and
// the settings page sends the schedule alone. A client that still sends them
// edits the version in force today, which is what this route always did.
const daySchedulesSchema = {
  type: "array",
  items: {
    type: "object",
    required: ["days", "slots"],
    properties: {
      days: { type: "array", items: { type: "integer", minimum: 0, maximum: 6 } },
      slots: {
        type: "array",
        items: {
          type: "object",
          required: ["start", "end", "tariff"],
          properties: {
            start: nonEmptyString,
            end: nonEmptyString,
            tariff: { enum: ["hp", "hc"] },
          },
        },
      },
    },
  },
} as const;

/** Days in each month; February allows the 29th, which exists in leap years. */
const MONTH_LENGTHS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Whether a `MM-DD` that matched the pattern names a day that exists (no 04-31). */
function isRealMonthDay(md: string): boolean {
  const [m, d] = md.split("-").map(Number);
  return d <= MONTH_LENGTHS[m - 1];
}

/** `MM-DD`, month 01-12, day 01-31 (spec 204); the handler refuses 04-31 and the like. */
const monthDaySchema = {
  type: "string",
  pattern: "^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$",
} as const;

const tariffBodySchema = {
  type: "object",
  required: ["schedules"],
  properties: {
    schedules: daySchedulesSchema,
    // Spec 204 — the summer schedule; `schedules` is then the winter one.
    summer: {
      type: "object",
      required: ["schedules"],
      properties: {
        from: monthDaySchema,
        to: monthDaySchema,
        schedules: daySchedulesSchema,
      },
    },
    prices: {
      type: "object",
      required: ["hp", "hc"],
      // Spec 202 — the range the tariff versions accept (0 to 5 € per kWh).
      properties: {
        hp: { type: "number", minimum: 0, maximum: 5 },
        hc: { type: "number", minimum: 0, maximum: 5 },
      },
    },
  },
} as const;

// ── Tariff version and contract schemas (spec 202) ─────────────────────
//
// Structure only: the ranges (a real date, prices from 0 to 5 € per kWh, a fee
// of 0 or more, a power above 0) are the store's rules, answered with a 400
// that says which one failed.
const nullableNumber = { type: ["number", "null"] } as const;
const tariffVersionBodySchema = {
  type: "object",
  required: ["prices"],
  properties: {
    startDate: { type: ["string", "null"] },
    prices: {
      type: "object",
      required: ["hp", "hc"],
      properties: { hp: { type: "number" }, hc: { type: "number" } },
    },
    fixedFeeYear: nullableNumber,
    kva: nullableNumber,
  },
} as const;

const tariffContractBodySchema = {
  type: "object",
  required: ["supplier", "contractType", "kva"],
  properties: {
    supplier: { enum: ["edf-tarif-bleu", "other"] },
    contractType: { enum: ["hphc", "base"] },
    kva: { type: ["number", "null"], exclusiveMinimum: 0 },
    // Spec 203 — optional: on unless switched off, for a supplier of the file.
    autoUpdate: { type: "boolean" },
  },
} as const;

/** Spec 203 — the start dates the user adds or sets aside. */
const priceFileDatesBodySchema = {
  type: "object",
  required: ["startDates"],
  properties: {
    startDates: { type: "array", minItems: 1, maxItems: 500, items: nonEmptyString },
  },
} as const;

/** The HTTP status of a tariff version rule that refused a write. */
function versionErrorStatus(err: TariffVersionError): number {
  if (err.code === "NotFound") return 404;
  if (err.code === "Invalid") return 400;
  return 409;
}

export function registerEnergyRoutes(app: FastifyInstance, deps: EnergyDeps): void {
  const {
    equipmentManager,
    influxClient,
    settingsManager,
    tariffClassifier,
    tariffVersions,
    priceFileSync,
    capacityArbiter,
    arbiterMetricsStore,
    arbiterGain,
    pvForecaster,
    logger: parentLogger,
  } = deps;
  const logger = parentLogger.child({ module: "energy-api" });

  // Spec 119 — surface the resolved server TZ once at boot so an
  // operator can catch a misconfigured `docker-compose.yml` (a wrong
  // TZ silently shifts every week / month / year bucket boundary by
  // ±1 day).  The TZ is reused by every Flux `aggregateWindow(location:)`
  // call across the four query helpers below.
  logger.info({ tz: getServerTz() }, "energy routes: aggregation TZ resolved");

  // ============================================================
  // GET /api/v1/energy/status
  // ============================================================
  app.get("/api/v1/energy/status", async (): Promise<EnergyStatus> => {
    const eqId = findEnergyEquipmentId(equipmentManager);
    const prodId = findProductionEquipmentId(equipmentManager);
    // Spec 123: a tariff is only "configured" (cost UI enabled) when at
    // least one price is set. Prices 0/0 leave cost valuation pointless, so
    // the UnitToggle must stay disabled. Spec 202: the prices in force today.
    const tariffConfigured = isPriced(tariffVersions.all(), localDateStr());
    return {
      available: eqId !== null,
      hasProduction: prodId !== null,
      sources: eqId ? ["legrand"] : [],
      lastDataAt: null, // TODO: query InfluxDB for latest point
      tariffConfigured,
    };
  });

  // ============================================================
  // GET /api/v1/energy/history
  // ============================================================
  app.get<{
    Querystring: { period?: string; date?: string };
  }>("/api/v1/energy/history", async (request, reply) => {
    const period = request.query.period ?? "day";
    const dateStr = request.query.date ?? localDateStr();

    if (!["day", "week", "month", "year"].includes(period)) {
      return reply.status(400).send({ error: "Invalid period. Use: day, week, month, year" });
    }

    const equipmentId = findEnergyEquipmentId(equipmentManager);
    if (!equipmentId) {
      return reply.status(404).send({ error: "No energy equipment configured" });
    }

    const productionEquipmentId = findProductionEquipmentId(equipmentManager);

    const config = influxClient.getConfig();
    const client = influxClient.getClient();
    if (!config || !client) {
      return reply.status(503).send({ error: "InfluxDB not configured" });
    }

    const { from, to, resolution, bucket } = computeRange(period, dateStr, config.bucket);

    try {
      // Query HP/HC points and legacy (total energy) points, then merge.
      // For timestamps with HP/HC data, use those. For timestamps with only
      // legacy data (pre-migration or written before tariff config), use legacy as HP.
      const buckets = [bucket];
      if (period === "day" && !bucket.includes("-energy-")) {
        buckets.push(`${config.bucket}-energy-hourly`);
      }

      const versions = tariffVersions.all();
      const { points, pricingPoints } = await loadPricedPoints(
        { client, org: config.org, equipmentManager, equipmentId, productionEquipmentId, versions },
        buckets,
        from,
        to,
        resolution,
      );

      const totals = computeTotals(points, pricingPoints, versions);

      const response: EnergyHistoryResponse = {
        period,
        from: from.toISOString(),
        to: to.toISOString(),
        resolution,
        points,
        totals,
      };

      return response;
    } catch (err) {
      logger.error({ err, period, dateStr }, "Energy history query failed");
      return reply.status(500).send({ error: "Failed to query energy data" });
    }
  });

  // ============================================================
  // GET /api/v1/energy/by-usage
  // ============================================================
  app.get<{
    Querystring: { period?: string; date?: string };
  }>("/api/v1/energy/by-usage", async (request, reply) => {
    const period = request.query.period ?? "day";
    const dateStr = request.query.date ?? localDateStr();

    if (!["day", "week", "month", "year"].includes(period)) {
      return reply.status(400).send({ error: "Invalid period. Use: day, week, month, year" });
    }

    const config = influxClient.getConfig();
    const client = influxClient.getClient();
    if (!config || !client) {
      return reply.status(503).send({ error: "InfluxDB not configured" });
    }

    const { submeterEquipments, separateEquipments } = partitionEquipments(equipmentManager);
    const mainEquipmentId = findEnergyEquipmentId(equipmentManager);

    const { from, to, resolution, bucket } = computeRange(period, dateStr, config.bucket);

    try {
      const buckets = [bucket];
      if (period === "day" && !bucket.includes("-energy-")) {
        buckets.push(`${config.bucket}-energy-hourly`);
      }

      // Spec 119 — every series in the response is N buckets long
      // (fixed per period).  Compute the canonical bucket times once
      // up front; each submeter and the "other" residual zero-fill
      // against this list.
      const bucketTimes = expectedBucketTimes(from, to, resolution);

      const { submeters, totalsByEquipment, otherPoints, otherTotal, mainTotal } =
        await loadUsagePartition(
          client,
          config.org,
          buckets,
          submeterEquipments,
          mainEquipmentId,
          from,
          to,
          resolution,
        );

      const totalSubmeters = Object.values(totalsByEquipment).reduce((a, b) => a + b, 0);
      const total = mainEquipmentId ? mainTotal : totalSubmeters;

      // Spec 202 — each series is priced point by point, at the blended
      // price of the main meter's point of the same bucket (its € by its
      // kWh). A load that only runs in off-peak hours then costs the off-peak
      // price, where the period-blended rate of spec 123 charged it the
      // period's average; the Bilan table already priced this way. Submeters
      // store only `energy`, so the HP/HC split is the main meter's.
      const costByEquipment: Record<string, number> = {};
      let otherCost = 0;
      let totalCost = 0;
      if (mainEquipmentId) {
        const { points: mainPoints } = await loadPricedPoints(
          {
            client,
            org: config.org,
            equipmentManager,
            equipmentId: mainEquipmentId,
            // The rate needs consumption only: skip the production reads.
            productionEquipmentId: null,
            versions: tariffVersions.all(),
          },
          buckets,
          from,
          to,
          resolution,
        );
        for (const eq of submeters) {
          const eqCost = priceSeries(eq.points, mainPoints);
          costByEquipment[eq.id] = eqCost;
          eq.cost = eqCost;
        }
        otherCost = priceSeries(otherPoints, mainPoints);
        totalCost = round4(mainPoints.reduce((sum, p) => sum + p.cost_total, 0));
      } else {
        // No main meter → no aggregate HP/HC available → no cost.
        for (const eq of submeters) {
          costByEquipment[eq.id] = 0;
          eq.cost = 0;
        }
      }

      // Spec 179 — the separate-supply group: raw series through the same query
      // path and the same always-N zero-fill (spec 119), but no children
      // arithmetic (spec 173 subtraction is a partition concern) and no cost
      // (spec 123's blended €/kWh is the MAIN meter's tariff — pricing another
      // supply's kilowatt-hours with it is exactly the error this flag exists
      // to stop). Colors continue the partition's palette so no two series on
      // the page collide.
      const separateSupply: SubmeterSeries[] = [];
      const sortedSeparate = [...separateEquipments].sort((a, b) => a.id.localeCompare(b.id));
      for (let i = 0; i < sortedSeparate.length; i++) {
        const eq = sortedSeparate[i];
        let rawPoints: EnergyByUsagePoint[] = [];
        for (const b of buckets) {
          rawPoints = await querySubmeterPoints(client, config.org, b, eq.id, from, to, resolution);
          if (rawPoints.length > 0) break;
        }
        const byTime = new Map(rawPoints.map((p) => [p.time, p.wh] as const));
        separateSupply.push({
          id: eq.id,
          name: eq.name,
          color: pickPaletteColor(submeters.length + i),
          colorIndex: submeters.length + i,
          points: bucketTimes.map((time) => ({ time, wh: byTime.get(time) ?? 0 })),
          cost: 0,
        });
      }

      const response: EnergyByUsageResponse = {
        period,
        from: from.toISOString(),
        to: to.toISOString(),
        resolution,
        submeters,
        ...(separateSupply.length > 0 ? { separateSupply } : {}),
        other: { points: otherPoints },
        totals: {
          byEquipment: totalsByEquipment,
          other: otherTotal,
          total,
          costByEquipment,
          otherCost,
          totalCost,
        },
      };

      return response;
    } catch (err) {
      logger.error({ err, period, dateStr }, "Energy by-usage query failed");
      return reply.status(500).send({ error: "Failed to query energy by-usage data" });
    }
  });

  // ============================================================
  // GET /api/v1/energy/bilan — spec 200
  // ============================================================
  // The Bilan page in one read: the grid bill, what self-consumed solar
  // avoided, a comparison, the cost per bucket, the cost by usage and the
  // arbiter's gain. Built on the same loaders as /energy/history and
  // /energy/by-usage, so its bill is the Consumption page's € total.
  app.get<{
    Querystring: { period?: string; date?: string };
  }>("/api/v1/energy/bilan", async (request, reply) => {
    const period = request.query.period ?? "month";
    const dateStr = request.query.date ?? localDateStr();

    if (!["day", "month", "year"].includes(period)) {
      return reply.status(400).send({ error: "Invalid period. Use: day, month, year" });
    }

    const equipmentId = findEnergyEquipmentId(equipmentManager);
    if (!equipmentId) {
      return reply.status(404).send({ error: "No energy equipment configured" });
    }
    const productionEquipmentId = findProductionEquipmentId(equipmentManager);

    const config = influxClient.getConfig();
    const client = influxClient.getClient();
    if (!config || !client) {
      return reply.status(503).send({ error: "InfluxDB not configured" });
    }

    const versions = tariffVersions.all();
    const { from, to, resolution, bucket } = computeRange(period, dateStr, config.bucket);
    // Spec 202 — the prices the method card states: those in force on the last
    // day of the period, today for a period still running.
    const pricesDay = new Date(Math.min(to.getTime() - 1, Date.now()));
    const prices: TariffPrices = pricesAt(versions, pricesDay);
    const buckets = [bucket];
    if (period === "day" && !bucket.includes("-energy-")) {
      buckets.push(`${config.bucket}-energy-hourly`);
    }
    const ctx: EnergyReadCtx = {
      client,
      org: config.org,
      equipmentManager,
      equipmentId,
      productionEquipmentId,
      versions,
    };

    try {
      const ref = bilanReferenceRange(period as BilanPeriod, from, config.bucket);
      const { submeterEquipments } = partitionEquipments(equipmentManager);
      // The reads are independent: run them together (the year view has six).
      const [rawPoints, rawReference, currentDaily, previousDaily, partition] = await Promise.all([
        loadEnergyPoints(ctx, buckets, from, to, resolution),
        loadEnergyPoints(ctx, [ref.bucket], ref.from, ref.to, ref.resolution),
        // Year: which months are complete, from the daily data of both years.
        period === "year" ? loadEnergyPoints(ctx, [bucket], from, to, "1d") : null,
        period === "year" ? loadEnergyPoints(ctx, [ref.bucket], ref.from, ref.to, "1d") : null,
        submeterEquipments.length > 0
          ? loadUsagePartition(
              client,
              config.org,
              buckets,
              submeterEquipments,
              equipmentId,
              from,
              to,
              resolution,
            )
          : null,
      ]);
      // Spec 202 — a month crossed by a price change is priced from its days,
      // which the year view has already read for the coverage.
      const monthly = resolution === "1mo";
      const points = pricePoints(rawPoints, versions, { monthly, daily: currentDaily ?? [] });
      const reference = pricePoints(rawReference, versions, {
        monthly: ref.resolution === "1mo",
        daily: previousDaily ?? [],
      });
      const pricingPoints =
        monthly && currentDaily && monthlyNeedsDaily(versions, from, to)
          ? monthlyPricingPoints(points, versions, currentDaily)
          : points;
      const totals = computeTotals(points, pricingPoints, versions);
      const coverage =
        currentDaily && previousDaily
          ? { current: currentDaily, previous: previousDaily }
          : undefined;

      const usage: UsageSeries[] = [];
      if (partition) {
        for (const s of partition.submeters) {
          usage.push({ id: s.id, name: s.name, colorIndex: s.colorIndex, points: s.points });
        }
        usage.push({ id: null, name: "other", colorIndex: null, points: partition.otherPoints });
      }

      const fromDay = localDateStr(from);
      const toDay = localDateStr(new Date(to.getTime() - 1));
      const gainRows = arbiterGain
        ? [...arbiterGain.store.range(fromDay, toDay), ...arbiterGain.meter.pending(fromDay, toDay)]
        : [];
      const arbiter = arbiterTile(
        settingsManager.get("energy.arbiter.enabled") === "true",
        arbiterGain?.meter.since() ?? null,
        gainRows,
        fromDay,
        toDay,
        (id) => equipmentManager.getById(id)?.name ?? null,
        (day) => pricesAt(versions, new Date(`${day}T12:00:00`)),
      );
      // Spec 205 — the fixed fee counts the days up to today, none on the day
      // view or for a period still to come.
      const today = localDateStr();
      const countUntil = toDay < today ? toDay : today;
      const fee =
        period === "day" || fromDay > today ? null : periodFee(versions, fromDay, countUntil);

      const response: EnergyBilanResponse = computeBilan({
        period: period as BilanPeriod,
        from,
        to,
        resolution: resolution as EnergyBilanResponse["resolution"],
        now: Date.now(),
        tariffConfigured: prices.hp > 0 || prices.hc > 0,
        prices,
        hasProduction: productionEquipmentId !== null,
        points,
        totals,
        reference,
        coverage,
        usage,
        arbiter,
        fee,
        priceSpans: priceSpans(versions, fromDay, toDay),
      });
      return response;
    } catch (err) {
      logger.error({ err, period, dateStr }, "Energy bilan query failed");
      return reply.status(500).send({ error: "Failed to query energy bilan" });
    }
  });

  // ============================================================
  // GET /api/v1/energy/arbiter — spec 140 read model (FR-10)
  // ============================================================
  // The return type is annotated on purpose: without it the fallback literal
  // below is inferred, so a field added to ArbiterPublicState (spec 165 added
  // `loads` and `dormant`, #561 added `idle`, #616 added `priority`) goes
  // missing here without tsc saying a word. The UI only survives that because
  // it returns early on `enabled: false`; any other reader mapping over
  // `state.loads` would throw.
  app.get("/api/v1/energy/arbiter", async (): Promise<ArbiterPublicState> => {
    if (!capacityArbiter) {
      return {
        enabled: false,
        state: "disabled",
        availableSurplusW: null,
        battery: null,
        productionDetected: false,
        loads: [],
        engageMarginW: 0,
        engageHoldS: 0,
        dormant: false,
        grants: [],
        pending: [],
        suspensions: [],
        idle: [],
        priority: [],
        journal: [],
        surplusSeries: [],
      };
    }
    return capacityArbiter.getPublicState();
  });

  // ============================================================
  // GET /api/v1/energy/arbiter/timeline — spec 148 (Phase B) arbitrage timeline.
  // Query: hours (window size, default 6, max 12), offset (windows back from now),
  // step (minutes per cell, default 15). Depth capped to 48h.
  // ============================================================
  app.get<{ Querystring: { hours?: string; offset?: string; step?: string } }>(
    "/api/v1/energy/arbiter/timeline",
    async (request) => {
      const empty = {
        windowStartIso: new Date().toISOString(),
        windowEndIso: new Date().toISOString(),
        stepMin: 15,
        loads: [],
        surplus: [],
        journal: [],
      };
      if (!capacityArbiter) return empty;
      const hours = Math.min(12, Math.max(1, Number(request.query.hours) || 6));
      const step = Math.min(60, Math.max(5, Number(request.query.step) || 15));
      const maxOffset = Math.floor(48 / hours); // 48h of depth
      const offset = Math.min(
        maxOffset,
        Math.max(0, Math.floor(Number(request.query.offset) || 0)),
      );
      const end = Date.now() - offset * hours * 3_600_000;
      return capacityArbiter.getTimeline(end, hours, step);
    },
  );

  // ============================================================
  // POST /api/v1/energy/arbiter/resume/:equipmentId — lift a manual
  // suspension immediately ("resume control now", FR-6). Admin only.
  // ============================================================
  app.post<{ Params: { equipmentId: string } }>(
    "/api/v1/energy/arbiter/resume/:equipmentId",
    async (request, reply) => {
      if (!request.auth || request.auth.role !== "admin") {
        return reply.code(403).send({ error: "Admin access required" });
      }
      if (!capacityArbiter) {
        return reply.code(404).send({ error: "Arbiter not available" });
      }
      const lifted = capacityArbiter.resumeEquipment(request.params.equipmentId);
      if (!lifted) {
        return reply.code(404).send({ error: "No active suspension for this equipment" });
      }
      return { resumed: true };
    },
  );

  // ============================================================
  // GET /api/v1/energy/arbiter/metrics — spec 158 daily metrics.
  // Query: from / to (YYYY-MM-DD, inclusive). Defaults to the last 30 days,
  // span clamped to the retention window rather than rejected.
  // ============================================================
  const dayPattern = "^\\d{4}-\\d{2}-\\d{2}$";
  app.get<{ Querystring: { from?: string; to?: string } }>(
    "/api/v1/energy/arbiter/metrics",
    {
      schema: {
        querystring: {
          type: "object",
          properties: {
            from: { type: "string", pattern: dayPattern },
            to: { type: "string", pattern: dayPattern },
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      const { from, to } = request.query;
      // The schema pins the shape; this catches a well-shaped impossible date.
      // A round-trip is required: Date.parse("2026-02-30") does NOT fail, it
      // rolls over to March 2 and would silently query the wrong range.
      const isDay = (v: string): boolean => {
        const [y, m, d] = v.split("-").map(Number);
        const parsed = new Date(Date.UTC(y, m - 1, d));
        return (
          parsed.getUTCFullYear() === y &&
          parsed.getUTCMonth() === m - 1 &&
          parsed.getUTCDate() === d
        );
      };
      if ((from !== undefined && !isDay(from)) || (to !== undefined && !isDay(to))) {
        return reply.code(400).send({ error: "from and to must be real YYYY-MM-DD dates" });
      }

      const toDay = to ?? localDateStr();
      let fromDay = from;
      if (fromDay === undefined) {
        const d = new Date(`${toDay}T12:00:00`);
        d.setDate(d.getDate() - 29);
        fromDay = localDateStr(d);
      }
      if (fromDay > toDay) {
        return reply.code(400).send({ error: "from must not be after to" });
      }
      // Clamp rather than reject: an over-long span is a UI convenience call,
      // not a client error, and the rows do not exist past the retention.
      // Anchored on TODAY, not on `to`: anchoring on `to` would push `from`
      // FORWARD for a far-future `to` and hide data that does exist.
      const earliest = new Date();
      earliest.setDate(earliest.getDate() - (ARBITER_METRICS_RETENTION_DAYS - 1));
      const earliestDay = localDateStr(earliest);
      if (fromDay < earliestDay) fromDay = earliestDay;
      if (fromDay > toDay) fromDay = toDay; // a to-date older than the retention

      const response: ArbiterMetricsResponse = {
        from: fromDay,
        to: toDay,
        home: [],
        loads: [],
        // Both are derived from 5-min samples and from the profiles as they
        // stand today, not as they were on the day. Flagged so no consumer
        // presents either as a measured kWh.
        estimates: ["waitingExportWh", "idleClaimableExportWh"],
      };
      if (!arbiterMetricsStore) return response;

      try {
        response.home = arbiterMetricsStore.readHome(fromDay, toDay);
        response.loads = arbiterMetricsStore.readLoads(fromDay, toDay).map((row) => ({
          ...row,
          // A deleted equipment keeps its history; the id is the honest label.
          equipmentName: equipmentManager.getById(row.equipmentId)?.name ?? row.equipmentId,
        }));
        return response;
      } catch (err) {
        logger.error({ err, from: fromDay, to: toDay }, "Arbiter metrics query failed");
        return reply.status(500).send({ error: "Failed to query arbiter metrics" });
      }
    },
  );

  // ============================================================
  // GET /api/v1/settings/energy/tariff (admin only — carries prices)
  // ============================================================
  app.get("/api/v1/settings/energy/tariff", async (request, reply) => {
    // Issue #381: the spec 131 role gate only covers mutating methods, so this
    // GET needs its own check — same as GET /api/v1/settings. Recipes read the
    // schedule (without prices) through ctx.helpers.getTariff() instead.
    if (!request.auth || request.auth.role !== "admin") {
      return reply.code(403).send({ error: "Admin access required" });
    }

    // Spec 202 — the schedule from the setting, the prices in force today
    // from the versions. An empty `schedules` still means "never saved".
    // Spec 204 — `summer` only when one is stored.
    const config = tariffClassifier.getConfig();
    return {
      schedules: config?.schedules ?? [],
      ...(config?.summer ? { summer: config.summer } : {}),
      prices: tariffVersions.current()?.prices ?? { hp: 0, hc: 0 },
    };
  });

  // ============================================================
  // PUT /api/v1/settings/energy/tariff
  // ============================================================
  app.put<{
    Body: {
      schedules: DaySchedule[];
      summer?: { from?: string; to?: string; schedules: DaySchedule[] };
      prices?: TariffPrices;
    };
  }>(
    "/api/v1/settings/energy/tariff",
    { schema: { body: tariffBodySchema } },
    async (request, reply) => {
      const { schedules, prices } = request.body;
      // Spec 204 — the body is the whole schedule: no `summer` stores a single
      // one. Missing season dates are the Enedis ones; a summer that ends
      // before it starts is refused before anything is written.
      let summer: TariffSeason | undefined;
      if (request.body.summer) {
        summer = {
          from: request.body.summer.from ?? SUMMER_DEFAULT.from,
          to: request.body.summer.to ?? SUMMER_DEFAULT.to,
          schedules: request.body.summer.schedules,
        };
        for (const [field, md] of [
          ["from", summer.from],
          ["to", summer.to],
        ] as const) {
          if (!isRealMonthDay(md)) {
            return reply.code(400).send({ error: `summer.${field} is not a real day: ${md}` });
          }
        }
        if (summer.from > summer.to) {
          return reply.code(400).send({ error: "summer.from must not be after summer.to" });
        }
        // An empty winter would read as « never saved » on the screen, whose
        // next save would then drop the summer.
        if (schedules.length === 0) {
          return reply.code(400).send({ error: "schedules must not be empty when summer is set" });
        }
      }
      // Spec 202 — prices sent here edit the version in force today (or create
      // the first one), before the setting is written: a refused price must
      // not leave a half-applied save. 0/0 with no version creates nothing.
      if (prices && (tariffVersions.current() || prices.hp > 0 || prices.hc > 0)) {
        try {
          tariffVersions.upsertCurrentPrices(prices);
        } catch (err) {
          if (err instanceof TariffVersionError) {
            return reply.code(versionErrorStatus(err)).send({ error: err.message });
          }
          throw err;
        }
      }
      // The setting keeps its shape; its prices are no longer read once the
      // first version exists.
      const kept = prices ?? tariffClassifier.getConfig()?.prices ?? { hp: 0, hc: 0 };
      settingsManager.set(
        "energy.tariff",
        JSON.stringify({ schedules, ...(summer ? { summer } : {}), prices: kept }),
      );
      logger.info("Tariff configuration updated");
      return { ok: true };
    },
  );

  // ============================================================
  // Tariff versions — spec 202. Admin only: they carry prices. The mutating
  // methods are refused to a non-admin by the global role gate; the GET needs
  // its own check, like the legacy GET above (#381).
  // ============================================================
  app.get("/api/v1/settings/energy/tariff/versions", async (request, reply) => {
    if (!request.auth || request.auth.role !== "admin") {
      return reply.code(403).send({ error: "Admin access required" });
    }
    return tariffVersions.all();
  });

  app.post<{ Body: TariffVersionInput }>(
    "/api/v1/settings/energy/tariff/versions",
    { schema: { body: tariffVersionBodySchema } },
    async (request, reply) => {
      try {
        const version: TariffVersion = tariffVersions.create(request.body, "manual");
        return reply.code(201).send(version);
      } catch (err) {
        if (err instanceof TariffVersionError) {
          return reply.code(versionErrorStatus(err)).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  app.put<{ Params: { id: string }; Body: TariffVersionInput }>(
    "/api/v1/settings/energy/tariff/versions/:id",
    { schema: { body: tariffVersionBodySchema } },
    async (request, reply) => {
      try {
        return tariffVersions.update(request.params.id, request.body);
      } catch (err) {
        if (err instanceof TariffVersionError) {
          return reply.code(versionErrorStatus(err)).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/v1/settings/energy/tariff/versions/:id",
    async (request, reply) => {
      try {
        const removed = tariffVersions.all().find((v) => v.id === request.params.id);
        tariffVersions.remove(request.params.id);
        // Spec 203 — a version that came from the price file and is deleted on
        // purpose is set aside, or the next read would propose it again.
        if (removed) priceFileSync?.dismissVersion(removed);
        return { ok: true };
      } catch (err) {
        if (err instanceof TariffVersionError) {
          return reply.code(versionErrorStatus(err)).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  // ============================================================
  // Contract — spec 202: supplier, contract type and subscribed power. What a
  // price source will match its rows on; it prices nothing by itself.
  // ============================================================
  const readContract = (): TariffContract =>
    // Rebuilt from the known values, never the stored blob as it is.
    resolveContract(
      settingsManager.get(CONTRACT_SETTING_KEY),
      tariffClassifier.getConfig(),
      tariffVersions.all(),
      (err) => logger.warn({ err }, "Invalid contract in settings, using the default"),
    );

  app.get("/api/v1/settings/energy/contract", async (request, reply) => {
    if (!request.auth || request.auth.role !== "admin") {
      return reply.code(403).send({ error: "Admin access required" });
    }
    return readContract();
  });

  app.put<{ Body: TariffContract }>(
    "/api/v1/settings/energy/contract",
    { schema: { body: tariffContractBodySchema } },
    async (request, reply) => {
      // The schema has checked the shape; the contract stored and answered is
      // rebuilt from the known values.
      const contract = normalizeContract(request.body);
      if (!contract) return reply.code(400).send({ error: "Unknown supplier or contract type" });
      settingsManager.set(CONTRACT_SETTING_KEY, JSON.stringify(contract));
      logger.info({ ...contract }, "Energy contract updated");
      // Spec 203 — another contract has other prices in the file: read it now,
      // without making the save wait for the download.
      void priceFileSync?.check();
      return contract;
    },
  );

  // ============================================================
  // Price file — spec 203. Where the daily read of the electricity price file
  // stands, and the user's answers to the prices it holds back. Admin only,
  // like the versions these routes create.
  // ============================================================
  const noPriceFile: PriceFileStatus = {
    following: false,
    lastCheckAt: null,
    lastSuccessAt: null,
    error: null,
    latestStartDate: null,
    noPriceForContract: false,
    pending: [],
    dismissedCount: 0,
  };

  app.get("/api/v1/settings/energy/price-file", async (request, reply) => {
    if (!request.auth || request.auth.role !== "admin") {
      return reply.code(403).send({ error: "Admin access required" });
    }
    return priceFileSync?.status() ?? noPriceFile;
  });

  app.post("/api/v1/settings/energy/price-file/check", async () => {
    return (await priceFileSync?.check()) ?? noPriceFile;
  });

  app.post<{ Body: { startDates: string[] } }>(
    "/api/v1/settings/energy/price-file/apply",
    { schema: { body: priceFileDatesBodySchema } },
    async (request, reply) => {
      if (!priceFileSync) return reply.code(400).send({ error: "No price is waiting" });
      try {
        const created = priceFileSync.apply(request.body.startDates);
        return { created, status: priceFileSync.status() };
      } catch (err) {
        if (err instanceof PriceFileError) return reply.code(400).send({ error: err.message });
        throw err;
      }
    },
  );

  app.post<{ Body: { startDates: string[] } }>(
    "/api/v1/settings/energy/price-file/dismiss",
    { schema: { body: priceFileDatesBodySchema } },
    async (request, reply) => {
      try {
        priceFileSync?.dismiss(request.body.startDates);
      } catch (err) {
        if (err instanceof PriceFileError) return reply.code(400).send({ error: err.message });
        throw err;
      }
      return priceFileSync?.status() ?? noPriceFile;
    },
  );

  app.post("/api/v1/settings/energy/price-file/restore-dismissed", async () => {
    priceFileSync?.restoreDismissed();
    return priceFileSync?.status() ?? noPriceFile;
  });

  // ============================================================
  // GET /api/v1/energy/pv-forecast/:equipmentId — spec 160.
  //
  // The expected-production curve, the model's provenance, and what the
  // household declared. 404 only when the equipment is unknown: an equipment
  // with no solar profile answers with an empty curve and `active: false`, so
  // the panel can say "not set up yet" rather than "something went wrong".
  // ============================================================
  app.get<{ Params: { equipmentId: string }; Querystring: { days?: string } }>(
    "/api/v1/energy/pv-forecast/:equipmentId",
    async (request, reply) => {
      const equipment = equipmentManager.getById(request.params.equipmentId);
      if (!equipment) return reply.status(404).send({ error: "Equipment not found" });

      const planes = equipment.solarProfile?.planes ?? [];
      const model = pvForecaster?.getModel(equipment.id) ?? null;

      // FR6 — what was promised against what happened. Compared at the 6-24h
      // lead by default: "how wrong was yesterday's forecast for today" is the
      // question a household actually asks, and averaging it with a four-day-old
      // one would answer neither.
      const alias = pvForecaster?.getProductionAlias(equipment.id) ?? null;
      // How far back the comparison looks. `queryPvAccuracy` clamps it to what
      // the measured series is actually retained for, so a nonsense value costs
      // nothing; anything unparseable falls back to its default.
      const parsedDays = Number.parseInt(request.query.days ?? "", 10);
      const chartDays = Number.isFinite(parsedDays) && parsedDays > 0 ? parsedDays : undefined;
      // The chart window is a zoom; the score is a statistic, and it needs a
      // sample (#907). At one day there is often not a single complete day to
      // score, and tying the two would blank the figure exactly when the
      // household zoomed in to look at it. Widening the window past the zoom
      // costs one Influx range, and the extra points are dropped below.
      const accuracyDays = Math.max(chartDays ?? ACCURACY_MIN_DAYS, ACCURACY_MIN_DAYS);
      const accuracy =
        alias && planes.length > 0
          ? trimToWindow(
              await queryPvAccuracy(
                influxClient,
                { equipmentId: equipment.id, alias, days: accuracyDays },
                logger,
              ),
              chartDays ?? ACCURACY_MIN_DAYS,
            )
          : EMPTY_ACCURACY;

      return {
        active: planes.length > 0,
        declaredPeakWc: totalPeakWc(planes),
        planes,
        curve: pvForecaster?.getCurve(equipment.id) ?? [],
        // FR5 — the age of the series behind the curve, so a stale forecast is
        // not drawn like a fresh one.
        issuedAt: pvForecaster?.getIssuedAt(equipment.id) ?? null,
        // Whether a weather plugin is publishing irradiance at all. An empty
        // curve means "still learning" only if the input exists; otherwise it
        // means the plugin is missing or too old, which the panel must say
        // instead of asking the household to keep waiting.
        weatherAvailable: pvForecaster?.hasIrradianceSeries() ?? false,
        // Spec 161 — echoed so the declaration form can show what was saved.
        since: equipment.solarProfile?.since,
        accuracy,
        model: model
          ? {
              gain: model.gain,
              shape: model.shape,
              fittedAt: model.fittedAt,
              samples: model.samples,
            }
          : null,
      };
    },
  );

  // ============================================================
  // GET /api/v1/energy/pv-health/:equipmentId — spec 162.
  //
  // Is the array still performing? One number a day, against its own recent
  // normal, plus how fast a fault would actually show at the rate this
  // installation is getting clear days.
  // ============================================================
  app.get<{ Params: { equipmentId: string } }>(
    "/api/v1/energy/pv-health/:equipmentId",
    async (request, reply) => {
      if (!pvForecaster) {
        return reply.status(503).send({ error: "PV forecaster not available" });
      }
      const equipment = equipmentManager.getById(request.params.equipmentId);
      if (!equipment) return reply.status(404).send({ error: "Equipment not found" });

      const health = pvForecaster.getHealth(equipment);
      // Display window only: the full 500-day table stays server-side for the
      // reference, but shipping it whole put ~500 dots on a 160-px chart and
      // let one anomalous historic day stretch the Y scale for good.
      const displayDays = health.days.slice(-HEALTH_DISPLAY_DAYS);
      return {
        // FR6 — with no declared array the feature is silent; the flag lets the
        // card render nothing instead of a "waiting for clear hours" promise
        // that can never come true. The same test the engine collects with:
        // planes that fail validation collect nothing, and reporting them as
        // active resurrects the eternal-waiting card this flag exists to kill.
        active: isActiveSolarProfile(equipment.solarProfile),
        // An installation with no qualifying day yet gets an empty series, never
        // a 404: nothing to show is a state of the feature, not a missing route.
        days: displayDays.map((d) => ({ day: d.day, ratio: d.ratio, hours: d.hours })),
        normal: health.normal,
        latest: health.latest,
        alert: health.alert,
        detection: health.detection,
        // #724 — while the reference is building, the card states its progress:
        // how many qualifying days it has (days.length), how many it needs, and
        // since when they count. Constants stay server-side so the UI cannot
        // drift from the rules.
        normalTarget: MIN_NORMAL_DAYS,
        sinceCutoff: health.sinceCutoff,
      };
    },
  );

  // ============================================================
  // GET /api/v1/energy/pv-health-alerts — spec 162.
  //
  // The snapshot the client's alarm banner rebuilds from. The raise event is
  // emitted exactly once and then lives in a table, so a session opened after
  // it — or after any restart — has no event to catch. Same pattern as the
  // battery alerts of spec 143.
  // ============================================================
  app.get("/api/v1/energy/pv-health-alerts", async () => {
    if (!pvForecaster) return [];
    return (
      pvForecaster
        .getStandingHealthAlerts()
        .map((a) => ({ alert: a, equipment: equipmentManager.getById(a.equipmentId) }))
        // A just-deleted equipment can hold an alert until the nightly sweep
        // reconciles it; a banner naming a raw UUID helps nobody, so those rows
        // wait for the sweep rather than being shown.
        .filter((x) => x.equipment !== null)
        .map(({ alert, equipment }) => ({
          ...alert,
          equipmentName: equipment!.name,
          zoneId: equipment!.zoneId ?? null,
          // Composed here, with the same constant the raise used, so the banner
          // a client rebuilds reads identically to the one the event produced —
          // a hardcoded copy in the UI silently diverges the day ALERT_DAYS
          // changes.
          message: `${equipment!.name}: production ${Math.round(alert.deficit * 100)} % below its usual level on the last ${ALERT_DAYS} clear days`,
        }))
    );
  });

  // ============================================================
  // POST /api/v1/energy/pv-forecast/:equipmentId/backfill — spec 161.
  //
  // Fit the model from production the installation has already recorded,
  // instead of waiting the twelve days it takes to observe enough new hours.
  // Bounded by the declared "unchanged since" date when there is one: fitted
  // across a capacity change the gain describes neither array.
  // ============================================================
  app.post<{ Params: { equipmentId: string } }>(
    "/api/v1/energy/pv-forecast/:equipmentId/backfill",
    async (request, reply) => {
      requireAdmin(request, reply);
      if (reply.sent) return;

      if (!pvForecaster) {
        return reply.status(503).send({ error: "PV forecaster not available" });
      }
      const equipment = equipmentManager.getById(request.params.equipmentId);
      if (!equipment) return reply.status(404).send({ error: "Equipment not found" });

      const report = await pvForecaster.backfill(equipment.id);

      if (!report.ok) {
        // Each of these is something different for the household to do, so they
        // are told apart rather than folded into one "cannot do that".
        const status =
          report.reason === "no-profile" ? 400 : report.reason === "influx-unavailable" ? 503 : 409;
        return reply.status(status).send({ error: report.reason, reason: report.reason });
      }

      return {
        hoursPaired: report.hoursPaired ?? 0,
        windowFrom: report.windowFrom,
        windowTo: report.windowTo,
        boundedBy: report.boundedBy,
        reason: report.reason,
        model: report.model
          ? {
              gain: report.model.gain,
              shape: report.model.shape,
              fittedAt: report.model.fittedAt,
              samples: report.model.samples,
            }
          : null,
      };
    },
  );
}

// ============================================================
// Helpers
// ============================================================

function findEnergyEquipmentId(equipmentManager: EquipmentManager): string | null {
  const equipments = equipmentManager.getAll();
  const meter = equipments.find((eq) => eq.type === "main_energy_meter");
  return meter?.id ?? null;
}

function findProductionEquipmentId(equipmentManager: EquipmentManager): string | null {
  const equipments = equipmentManager.getAll();
  const meter = equipments.find((eq) => eq.type === "energy_production_meter");
  return meter?.id ?? null;
}

// Spec 119 — resolution literal extended to include "1mo" for the
// yearly bucket.  The same literal is exposed on
// `EnergyHistoryResponse.resolution`; keep the two in sync.
type Resolution = "5min" | "1h" | "1d" | "1mo";

// Spec 119 — Influx aggregateWindow `every` string per resolution.
const EVERY_BY_RESOLUTION: Record<Resolution, string> = {
  "5min": "5m",
  "1h": "1h",
  "1d": "1d",
  "1mo": "1mo",
};

/** What one Influx read of the energy series needs (spec 200 — shared by
 *  /energy/history and /energy/bilan). */
interface EnergyReadCtx {
  client: import("@influxdata/influxdb-client").InfluxDB;
  org: string;
  equipmentManager: EquipmentManager;
  equipmentId: string;
  productionEquipmentId: string | null;
  /** Spec 202 — the dated prices, oldest first. */
  versions: TariffVersion[];
}

/**
 * The history points of [from, to) at `resolution`: consumption HP/HC,
 * production, self-consumption, injection and their € (spec 123), one per
 * expected bucket (spec 119). `buckets` are tried in order until one has data.
 * Extracted unchanged from GET /energy/history (spec 200).
 */
async function loadEnergyPoints(
  ctx: EnergyReadCtx,
  buckets: string[],
  from: Date,
  to: Date,
  resolution: Resolution,
): Promise<EnergyPoint[]> {
  let hpHcPoints: ConsumptionPoint[] = [];
  let hpHcBucket = buckets[0];
  let legacyPoints: Array<{ time: string; hp: number; hc: number }> = [];

  for (const b of buckets) {
    if (hpHcPoints.length === 0) {
      hpHcBucket = b;
      hpHcPoints = await queryEnergyHpHcPoints(
        ctx.client,
        ctx.org,
        b,
        ctx.equipmentId,
        from,
        to,
        resolution,
      );
    }
    if (legacyPoints.length === 0) {
      legacyPoints = await queryEnergyLegacyPoints(
        ctx.client,
        ctx.org,
        b,
        ctx.equipmentId,
        from,
        to,
        resolution,
      );
    }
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

  // Spec 258: what charged the battery, only when the period has a battery's
  // figures. A house without one runs no extra query.
  const chargedByTime = hpHcPoints.some((p) => p.battery)
    ? await queryBatteryCharged(
        ctx.client,
        ctx.org,
        hpHcBucket,
        ctx.equipmentManager,
        from,
        to,
        resolution,
      )
    : new Map<string, number>();

  // Query production data if production Equipment exists.
  // Same bucket-fallback logic as the consumption side: when period=day
  // the primary bucket is raw (7d retention), but a backfill — or simply
  // the live downsample — may have written the data only to
  // `-energy-hourly`. Fall back to it when the primary bucket is empty.
  const prodMap = new Map<string, { prod: number; autoconso: number; injection: number }>();
  if (ctx.productionEquipmentId) {
    // Spec 195 — what a submeter's local production produced is production
    // too, and already inside autoconso / injection. Read from every
    // submeter, whatever its flag says TODAY: unticking it must not strip
    // past production while the autoconso written at the time keeps it.
    // `production` is the integrator's alias; a meter carrying a binding of
    // that name is left out so a device series is never mistaken for it.
    const localProducerIds = ctx.equipmentManager
      .getAll()
      .filter((eq) => !NON_SUBMETER_TYPES.has(eq.type))
      .filter((eq) =>
        ctx.equipmentManager
          .getDataBindingsWithValues(eq.id)
          .every((b) => b.alias !== "production"),
      )
      .map((eq) => eq.id);
    for (const b of buckets) {
      const prodPoints = await queryProductionPoints(
        ctx.client,
        ctx.org,
        b,
        ctx.productionEquipmentId,
        localProducerIds,
        from,
        to,
        resolution,
      );
      for (const p of prodPoints) {
        prodMap.set(p.time, p);
      }
      if (prodMap.size > 0) break;
    }
  }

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
  const points: Parameters<typeof pricePoints>[0] = [];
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
            battery_charged: chargedByTime.get(time) ?? 0,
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
async function loadPricedPoints(
  ctx: EnergyReadCtx,
  buckets: string[],
  from: Date,
  to: Date,
  resolution: Resolution,
): Promise<{ points: EnergyPoint[]; pricingPoints: EnergyPoint[] }> {
  const points = await loadEnergyPoints(ctx, buckets, from, to, resolution);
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
function partitionEquipments(equipmentManager: EquipmentManager): {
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

async function loadUsagePartition(
  client: import("@influxdata/influxdb-client").InfluxDB,
  org: string,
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
  const rawSeries = new Map<string, EnergyByUsagePoint[]>();
  for (const eq of sortedSubmeters) {
    let rawPoints: EnergyByUsagePoint[] = [];
    for (const b of buckets) {
      rawPoints = await querySubmeterPoints(client, org, b, eq.id, from, to, resolution);
      if (rawPoints.length > 0) break;
    }
    const byTime = new Map(rawPoints.map((p) => [p.time, p.wh] as const));
    // Build the always-N series (spec 119).
    rawSeries.set(
      eq.id,
      bucketTimes.map((time) => ({ time, wh: byTime.get(time) ?? 0 })),
    );
  }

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
    let mainPoints: EnergyByUsagePoint[] = [];
    for (const b of buckets) {
      mainPoints = await queryMainConsumptionPoints(
        client,
        org,
        b,
        mainEquipmentId,
        from,
        to,
        resolution,
      );
      if (mainPoints.length > 0) break;
    }
    const mainByTime = new Map(mainPoints.map((p) => [p.time, p.wh] as const));
    for (const time of bucketTimes) {
      const wh = mainByTime.get(time) ?? 0;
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
function bilanReferenceRange(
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
function getServerTz(): string {
  return process.env.TZ ?? "Europe/Paris";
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
function expectedBucketTimes(from: Date, to: Date, resolution: Resolution): string[] {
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

function computeRange(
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

/** Spec 258: the figures the household writer adds to a bucket with a battery. */
type BatteryFigures = Required<
  Pick<
    EnergyPoint,
    | "grid_hp"
    | "grid_hc"
    | "battery_to_house_hp"
    | "battery_to_house_hc"
    | "battery_from_grid_hp"
    | "battery_from_grid_hc"
  >
>;

interface ConsumptionPoint {
  time: string;
  hp: number;
  hc: number;
  /** Absent for a bucket written without a home battery. */
  battery?: BatteryFigures;
}

const BATTERY_FIGURE_BY_ALIAS: Record<string, keyof BatteryFigures> = {
  [GRID_BATTERY_SERIES.importHp]: "grid_hp",
  [GRID_BATTERY_SERIES.importHc]: "grid_hc",
  [GRID_BATTERY_SERIES.batteryToHouseHp]: "battery_to_house_hp",
  [GRID_BATTERY_SERIES.batteryToHouseHc]: "battery_to_house_hc",
  [GRID_BATTERY_SERIES.batteryFromGridHp]: "battery_from_grid_hp",
  [GRID_BATTERY_SERIES.batteryFromGridHc]: "battery_from_grid_hc",
};

/**
 * Query energy_hp and energy_hc points from InfluxDB, merge by timestamp.
 * Spec 258: with the home battery's series, stored on the same equipment.
 *
 * Spec 119 — always passes through `aggregateWindow(every: $resolution)`
 * cut by `windowCut`, so bucket boundaries align with the server's local
 * TZ (week starts Monday 00:00 local, month on the 1st local 00:00,
 * year on Jan 1st local 00:00).  Empty buckets are NOT preserved here —
 * the route handler zero-fills them based on `expectedBucketTimes()`.
 */
async function queryEnergyHpHcPoints(
  client: import("@influxdata/influxdb-client").InfluxDB,
  org: string,
  bucket: string,
  equipmentId: string,
  from: Date,
  to: Date,
  resolution: Resolution,
): Promise<ConsumptionPoint[]> {
  const queryApi = client.getQueryApi(org);
  const every = EVERY_BY_RESOLUTION[resolution];

  // Query both energy_hp and energy_hc in a single Flux query using alias filter
  const batteryFilter = Object.keys(BATTERY_FIGURE_BY_ALIAS)
    .map((alias) => ` or r.alias == "${alias}"`)
    .join("");
  const aliasFilter = `r.alias == "energy_hp" or r.alias == "energy_hc"${batteryFilter}`;
  const flux = `import "timezone"
from(bucket: "${bucket}")
  |> range(start: ${from.toISOString()}, stop: ${to.toISOString()})
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.equipmentId == "${equipmentId}")
  |> filter(fn: (r) => ${aliasFilter})
  |> filter(fn: (r) => r.category == "energy")
  |> filter(fn: (r) => r._field == "value_number")
  |> aggregateWindow(
       every: ${every},
       fn: sum,
       createEmpty: false,
       timeSrc: "_start",
       ${windowCut(resolution, from)},
     )
  |> sort(columns: ["_time"])`;

  // Collect HP and HC values indexed by timestamp
  const hpMap = new Map<string, number>();
  const hcMap = new Map<string, number>();
  const batteryMap = new Map<string, BatteryFigures>();

  const rows = queryApi.iterateRows(flux);
  for await (const { values, tableMeta } of rows) {
    const row = tableMeta.toObject(values) as { _time: string; _value: number; alias: string };
    if (row._value == null) continue;
    // Spec 119 — normalise the timestamp so it matches the canonical
    // ".000Z" form returned by `expectedBucketTimes()` (Date.toISOString)
    // regardless of how Influx formats `_time` in its raw response.
    const time = new Date(row._time).toISOString();
    if (row.alias === "energy_hp") {
      hpMap.set(time, (hpMap.get(time) ?? 0) + row._value);
    } else if (row.alias === "energy_hc") {
      hcMap.set(time, (hcMap.get(time) ?? 0) + row._value);
    } else {
      const figure = BATTERY_FIGURE_BY_ALIAS[row.alias];
      if (!figure) continue;
      const figures = batteryMap.get(time) ?? {
        grid_hp: 0,
        grid_hc: 0,
        battery_to_house_hp: 0,
        battery_to_house_hc: 0,
        battery_from_grid_hp: 0,
        battery_from_grid_hc: 0,
      };
      figures[figure] += row._value;
      batteryMap.set(time, figures);
    }
  }

  // Merge into point array
  const allTimes = new Set([...hpMap.keys(), ...hcMap.keys(), ...batteryMap.keys()]);
  const points: ConsumptionPoint[] = [];
  for (const time of allTimes) {
    const hp = hpMap.get(time) ?? 0;
    const hc = hcMap.get(time) ?? 0;
    const battery = batteryMap.get(time);
    if (battery) {
      // Kept at 0 Wh of consumption: the battery may have been charging.
      points.push({ time, hp, hc, battery });
    } else if (hp + hc > 0) {
      points.push({ time, hp, hc });
    }
  }

  points.sort((a, b) => a.time.localeCompare(b.time));
  return points;
}

/**
 * Spec 258: the Wh that charged the home battery, per bucket. Read by alias and
 * not by equipment id: a battery deleted or replaced keeps its past. A series
 * of that name on an equipment of another type is left out.
 */
async function queryBatteryCharged(
  client: import("@influxdata/influxdb-client").InfluxDB,
  org: string,
  bucket: string,
  equipmentManager: EquipmentManager,
  from: Date,
  to: Date,
  resolution: Resolution,
): Promise<Map<string, number>> {
  const flux = `import "timezone"
from(bucket: "${bucket}")
  |> range(start: ${from.toISOString()}, stop: ${to.toISOString()})
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.alias == "${HOME_BATTERY_SERIES.charged}")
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
  const otherIds = new Set(
    equipmentManager
      .getAll()
      .filter((eq) => eq.type !== "home_battery")
      .map((eq) => eq.id),
  );
  const charged = new Map<string, number>();
  for await (const { values, tableMeta } of client.getQueryApi(org).iterateRows(flux)) {
    const row = tableMeta.toObject(values) as {
      _time: string;
      _value: number;
      equipmentId?: string;
    };
    if (row._value == null || (row.equipmentId && otherIds.has(row.equipmentId))) continue;
    const time = new Date(row._time).toISOString();
    charged.set(time, (charged.get(time) ?? 0) + row._value);
  }
  return charged;
}

/**
 * Fallback: query legacy `energy` alias (pre-HP/HC migration).
 * Returns all consumption as HP.
 */
async function queryEnergyLegacyPoints(
  client: import("@influxdata/influxdb-client").InfluxDB,
  org: string,
  bucket: string,
  equipmentId: string,
  from: Date,
  to: Date,
  resolution: Resolution,
): Promise<Array<{ time: string; hp: number; hc: number }>> {
  const queryApi = client.getQueryApi(org);
  const every = EVERY_BY_RESOLUTION[resolution];

  const flux = `import "timezone"
from(bucket: "${bucket}")
  |> range(start: ${from.toISOString()}, stop: ${to.toISOString()})
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.equipmentId == "${equipmentId}")
  |> filter(fn: (r) => r.alias == "energy")
  |> filter(fn: (r) => r.category == "energy")
  |> filter(fn: (r) => r._field == "value_number")
  |> aggregateWindow(
       every: ${every},
       fn: sum,
       createEmpty: false,
       timeSrc: "_start",
       ${windowCut(resolution, from)},
     )
  |> sort(columns: ["_time"])`;

  const points: Array<{ time: string; hp: number; hc: number }> = [];
  const rows = queryApi.iterateRows(flux);
  for await (const { values, tableMeta } of rows) {
    const row = tableMeta.toObject(values) as { _time: string; _value: number };
    if (row._value != null && row._value > 0) {
      points.push({ time: new Date(row._time).toISOString(), hp: row._value, hc: 0 });
    }
  }

  return points;
}

/**
 * Query production energy points from InfluxDB.
 * Production Equipment stores 3 aliases: "energy" (total), "autoconso", "injection".
 * Spec 195 — each local producer (a submeter flagged `localProduction`) adds its
 * `production` alias to the total; its own `energy` is consumption and is not read.
 */
async function queryProductionPoints(
  client: import("@influxdata/influxdb-client").InfluxDB,
  org: string,
  bucket: string,
  equipmentId: string,
  localProducerIds: readonly string[],
  from: Date,
  to: Date,
  resolution: Resolution,
): Promise<Array<{ time: string; prod: number; autoconso: number; injection: number }>> {
  const queryApi = client.getQueryApi(org);
  const every = EVERY_BY_RESOLUTION[resolution];

  const aliasFilter = `r.alias == "energy" or r.alias == "autoconso" or r.alias == "injection"`;
  const localFilter = localProducerIds
    .map((id) => ` or (r.equipmentId == "${id}" and r.alias == "production")`)
    .join("");
  const flux = `import "timezone"
from(bucket: "${bucket}")
  |> range(start: ${from.toISOString()}, stop: ${to.toISOString()})
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => (r.equipmentId == "${equipmentId}" and (${aliasFilter}))${localFilter})
  |> filter(fn: (r) => r.category == "energy")
  |> filter(fn: (r) => r._field == "value_number")
  |> aggregateWindow(
       every: ${every},
       fn: sum,
       createEmpty: false,
       timeSrc: "_start",
       ${windowCut(resolution, from)},
     )
  |> sort(columns: ["_time"])`;

  const prodMap = new Map<string, number>();
  const autoMap = new Map<string, number>();
  const injMap = new Map<string, number>();

  const rows = queryApi.iterateRows(flux);
  for await (const { values, tableMeta } of rows) {
    const row = tableMeta.toObject(values) as { _time: string; _value: number; alias: string };
    if (row._value == null) continue;
    const time = new Date(row._time).toISOString();
    if (row.alias === "energy" || row.alias === "production") {
      prodMap.set(time, (prodMap.get(time) ?? 0) + row._value);
    } else if (row.alias === "autoconso") {
      autoMap.set(time, (autoMap.get(time) ?? 0) + row._value);
    } else if (row.alias === "injection") {
      injMap.set(time, (injMap.get(time) ?? 0) + row._value);
    }
  }

  const allTimes = new Set([...prodMap.keys(), ...autoMap.keys(), ...injMap.keys()]);
  const points: Array<{ time: string; prod: number; autoconso: number; injection: number }> = [];
  for (const time of allTimes) {
    const prod = prodMap.get(time) ?? 0;
    const autoconso = autoMap.get(time) ?? 0;
    const injection = injMap.get(time) ?? 0;
    if (prod > 0 || autoconso > 0 || injection > 0) {
      points.push({ time, prod, autoconso, injection });
    }
  }

  points.sort((a, b) => a.time.localeCompare(b.time));
  return points;
}

/**
 * Submeter points: alias=energy attached to an `energy_meter` equipment.
 * Same shape as the main meter's legacy energy series.
 */
async function querySubmeterPoints(
  client: import("@influxdata/influxdb-client").InfluxDB,
  org: string,
  bucket: string,
  equipmentId: string,
  from: Date,
  to: Date,
  resolution: Resolution,
): Promise<EnergyByUsagePoint[]> {
  const queryApi = client.getQueryApi(org);
  const every = EVERY_BY_RESOLUTION[resolution];

  const flux = `import "timezone"
from(bucket: "${bucket}")
  |> range(start: ${from.toISOString()}, stop: ${to.toISOString()})
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.equipmentId == "${equipmentId}")
  |> filter(fn: (r) => r.alias == "energy")
  |> filter(fn: (r) => r.category == "energy")
  |> filter(fn: (r) => r._field == "value_number")
  |> aggregateWindow(
       every: ${every},
       fn: sum,
       createEmpty: false,
       timeSrc: "_start",
       ${windowCut(resolution, from)},
     )
  |> sort(columns: ["_time"])`;

  const sums = new Map<string, number>();
  const rows = queryApi.iterateRows(flux);
  for await (const { values, tableMeta } of rows) {
    const row = tableMeta.toObject(values) as { _time: string; _value: number };
    if (row._value == null) continue;
    const time = new Date(row._time).toISOString();
    sums.set(time, (sums.get(time) ?? 0) + row._value);
  }
  return [...sums.entries()]
    .filter(([, wh]) => wh > 0)
    .map(([time, wh]) => ({ time, wh }))
    .sort((a, b) => a.time.localeCompare(b.time));
}

/**
 * Main-meter consumption per time bucket, summed across HP/HC + legacy
 * energy alias. Used as the "total" baseline from which submeters are
 * subtracted to compute the "Other" residual.
 */
async function queryMainConsumptionPoints(
  client: import("@influxdata/influxdb-client").InfluxDB,
  org: string,
  bucket: string,
  equipmentId: string,
  from: Date,
  to: Date,
  resolution: Resolution,
): Promise<EnergyByUsagePoint[]> {
  const queryApi = client.getQueryApi(org);
  const every = EVERY_BY_RESOLUTION[resolution];
  const aliasFilter = `r.alias == "energy_hp" or r.alias == "energy_hc" or r.alias == "energy"`;

  const flux = `import "timezone"
from(bucket: "${bucket}")
  |> range(start: ${from.toISOString()}, stop: ${to.toISOString()})
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.equipmentId == "${equipmentId}")
  |> filter(fn: (r) => ${aliasFilter})
  |> filter(fn: (r) => r.category == "energy")
  |> filter(fn: (r) => r._field == "value_number")
  |> aggregateWindow(
       every: ${every},
       fn: sum,
       createEmpty: false,
       timeSrc: "_start",
       ${windowCut(resolution, from)},
     )
  |> sort(columns: ["_time"])`;

  // Sum HP+HC at each timestamp (legacy "energy" rows are already the total).
  // De-dupe: if both HP/HC and legacy exist for the same time, prefer HP+HC.
  const hpHcByTime = new Map<string, number>();
  const legacyByTime = new Map<string, number>();
  const rows = queryApi.iterateRows(flux);
  for await (const { values, tableMeta } of rows) {
    const row = tableMeta.toObject(values) as { _time: string; _value: number; alias: string };
    if (row._value == null) continue;
    const time = new Date(row._time).toISOString();
    if (row.alias === "energy_hp" || row.alias === "energy_hc") {
      hpHcByTime.set(time, (hpHcByTime.get(time) ?? 0) + row._value);
    } else if (row.alias === "energy") {
      legacyByTime.set(time, (legacyByTime.get(time) ?? 0) + row._value);
    }
  }

  const allTimes = new Set([...hpHcByTime.keys(), ...legacyByTime.keys()]);
  const points: EnergyByUsagePoint[] = [];
  for (const time of allTimes) {
    const wh = hpHcByTime.get(time) ?? legacyByTime.get(time) ?? 0;
    if (wh > 0) points.push({ time, wh });
  }
  points.sort((a, b) => a.time.localeCompare(b.time));
  return points;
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

/** Spec 123 — local 4-decimal rounding mirror of cost-calculator. */
function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function pickPaletteColor(index: number): string {
  return SUBMETER_PALETTE[index % SUBMETER_PALETTE.length];
}

/**
 * The Wh totals of the points, and the grid bill priced on `pricingPoints`
 * with the version of each point's date (spec 202).
 */
function computeTotals(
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
    | { toHouse: number; charged: number; fromGrid: number; fromGridHp: number; fromGridHc: number }
    | undefined;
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
      battery ??= { toHouse: 0, charged: 0, fromGrid: 0, fromGridHp: 0, fromGridHc: 0 };
      battery.toHouse += p.battery_to_house ?? 0;
      battery.charged += p.battery_charged ?? 0;
      battery.fromGrid += p.battery_from_grid ?? 0;
      battery.fromGridHp += p.battery_from_grid_hp ?? 0;
      battery.fromGridHc += p.battery_from_grid_hc ?? 0;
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
          total_battery_charged: battery.charged,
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

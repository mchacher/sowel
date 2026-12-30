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
} from "../../energy/pricing.js";
import { TariffVersionError, type TariffVersionStore } from "../../energy/tariff-version-store.js";
import { PriceFileError } from "../../energy/price-file/price-file.js";
import type { PriceFileSync } from "../../energy/price-file/price-file-sync.js";
import { round4 } from "../../energy/cost-calculator.js";
import {
  bilanReferenceRange,
  computeRange,
  computeTotals,
  type EnergyReadCtx,
  findEnergyEquipmentId,
  findProductionEquipmentId,
  findProductionSources,
  getServerTz,
  loadEnergyPoints,
  loadPricedPoints,
  loadSubmeterSeries,
  loadUsagePartition,
  partitionEquipments,
  pickPaletteColor,
} from "../../energy/energy-history.js";
import type { InfluxClient } from "../../core/influx-client.js";
import type {
  EnergyHistoryResponse,
  EnergyStatus,
  DaySchedule,
  PriceFileStatus,
  EnergyInstallation,
  TariffContract,
  TariffPrices,
  TariffSeason,
  TariffVersion,
  TariffVersionInput,
  EnergyByUsageResponse,
  SubmeterSeries,
  ArbiterMetricsResponse,
  BilanPeriod,
  EnergyBilanResponse,
} from "../../shared/types.js";
import type { ArbiterGainStore } from "../../energy/arbiter-gain-store.js";
import type { ArbiterGainMeter } from "../../energy/arbiter-gain-meter.js";
import { arbiterTile, computeBilan, type UsageSeries } from "../../energy/bilan.js";

import type { BatteryControl } from "../../energy/battery-control.js";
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
import { describeInstallation } from "../../energy/installation.js";

export { SUBMETER_PALETTE } from "../../energy/energy-history.js";

interface EnergyDeps {
  equipmentManager: EquipmentManager;
  influxClient: InfluxClient;
  settingsManager: SettingsManager;
  tariffClassifier: TariffClassifier;
  tariffVersions: TariffVersionStore; // spec 202 — the dated prices
  priceFileSync?: PriceFileSync | null; // spec 203 — absent in harnesses that do not exercise it
  capacityArbiter: CapacityArbiter | null; // spec 140 — null in some tests
  batteryControl?: BatteryControl | null; // spec 273 — absent in some tests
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
  // ±1 day).  The TZ is used by the Flux query of
  // `energy-history.ts`.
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
        {
          client,
          org: config.org,
          equipmentManager,
          equipmentId,
          production: findProductionSources(equipmentManager),
          versions,
        },
        buckets,
        from,
        to,
        resolution,
        { charged: true },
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

      const db = { client, org: config.org };
      const { submeters, totalsByEquipment, otherPoints, otherTotal, mainTotal } =
        await loadUsagePartition(
          db,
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
            ...db,
            equipmentManager,
            equipmentId: mainEquipmentId,
            // The rate needs consumption only: skip the production reads.
            production: null,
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
      const separateSeries = await loadSubmeterSeries(
        db,
        buckets,
        sortedSeparate,
        from,
        to,
        resolution,
      );
      for (let i = 0; i < sortedSeparate.length; i++) {
        const eq = sortedSeparate[i];
        separateSupply.push({
          id: eq.id,
          name: eq.name,
          color: pickPaletteColor(submeters.length + i),
          colorIndex: submeters.length + i,
          points: separateSeries.get(eq.id) ?? [],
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
      production: findProductionSources(equipmentManager),
      versions,
    };

    // Which days have data is told by the consumption. The production is read
    // too when these days also price a month (spec 202).
    const loadCoverage = (bucket: string, from: Date, to: Date) =>
      loadEnergyPoints(
        { ...ctx, production: monthlyNeedsDaily(versions, from, to) ? ctx.production : null },
        [bucket],
        from,
        to,
        "1d",
      );

    try {
      const ref = bilanReferenceRange(period as BilanPeriod, from, config.bucket);
      const { submeterEquipments } = partitionEquipments(equipmentManager);
      // The reads are independent: run them together (the year view has six).
      const [rawPoints, rawReference, currentDaily, previousDaily, partition] = await Promise.all([
        loadEnergyPoints(ctx, buckets, from, to, resolution),
        loadEnergyPoints(ctx, [ref.bucket], ref.from, ref.to, ref.resolution),
        // Year: which months are complete, from the daily data of both years.
        period === "year" ? loadCoverage(bucket, from, to) : null,
        period === "year" ? loadCoverage(ref.bucket, ref.from, ref.to) : null,
        submeterEquipments.length > 0
          ? loadUsagePartition(ctx, buckets, submeterEquipments, equipmentId, from, to, resolution)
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
        hasProduction: ctx.production !== null,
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
  // GET /api/v1/energy/battery-control — spec 273. Its settings are written
  // through PUT /settings, under `energy.batteryControl.`.
  // ============================================================
  app.get("/api/v1/energy/battery-control", async (_request, reply) => {
    if (!deps.batteryControl) return reply.status(503).send({ error: "Not available" });
    return deps.batteryControl.view();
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

  // GET /api/v1/energy/installation — spec 274. The figures an energy display
  // scales itself on, for any signed-in caller: no price, supplier or contract.
  app.get("/api/v1/energy/installation", async (): Promise<EnergyInstallation> => {
    const latitude = parseFloat(settingsManager.get("home.latitude") ?? "");
    const longitude = parseFloat(settingsManager.get("home.longitude") ?? "");
    return describeInstallation(
      readContract(),
      equipmentManager.getAll(),
      Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null,
    );
  });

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

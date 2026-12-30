import type { Logger } from "../core/logger.js";
import type { EventBus } from "../core/event-bus.js";
import type { SettingsManager } from "../core/settings-manager.js";
import type { EquipmentManager } from "../equipments/equipment-manager.js";
import type { DataCategory } from "../shared/types.js";
import { TariffClassifier } from "../energy/tariff-classifier.js";
import type { InfluxClient } from "../core/influx-client.js";
import { DEFAULT_RETENTION, Point } from "../core/influx-client.js";
import { findHomeBattery, ownsGridSeries } from "../energy/household-inputs.js";
import { resolveHistorize } from "../shared/history-defaults.js";
import { historyEnumValues } from "../shared/thermostat-contract.js";
import { GRID_BATTERY_SERIES, HOME_BATTERY_SERIES } from "../shared/home-battery-contract.js";
import { RECIPE_OUTPUT_BINDING_PREFIX } from "../equipments/recipe-outputs.js";

// ============================================================
// Write filtering
//
// Which bindings are historized now lives in shared/history-defaults.ts, so
// the UI can resolve it too (issue #707). What stays here is how often a
// historized value is actually written.
// ============================================================

/** Deadband thresholds by category — skip writes if delta is below this. */
const DEADBAND: Record<string, number> = {
  temperature: 0.2,
  temperature_outdoor: 0.2,
  temperature_device: 0.2,
  temperature_water: 0.2,
  temperature_soil: 0.2,
  temperature_other: 0.2,
  humidity: 1.0,
  humidity_outdoor: 1.0,
  humidity_soil: 1.0,
  humidity_other: 1.0,
  luminosity: 0.05, // 5% relative
  power: 5,
  energy: 0.01,
  shutter_position: 2,
  pressure: 0.5,
  voltage: 0.1,
  current: 0.05,
  battery: 1,
  battery_power: 5,
  battery_level: 1,
  // Read in hundredths of a volt: every one of them counts.
  battery_cell_voltage: 0.005,
};

/** Minimum write interval in ms (default 30s). */
const DEFAULT_MIN_WRITE_INTERVAL = 30_000;

/** What the dedup says of a sample: write it now, drop it, or write it when the min interval is up (#1382). */
type WriteVerdict = "write" | "skip" | "defer";

/** A sample held back by the min interval, written when it is up (#1382). */
interface PendingSample {
  equipmentId: string;
  alias: string;
  value: unknown;
  /** When the sample arrived, in ms: its point is stamped with it. */
  at: number;
  timer: ReturnType<typeof setTimeout>;
}

/** Maximum interval between writes in ms — forces a write even if value unchanged (default 5 min). */
const DEFAULT_MAX_WRITE_INTERVAL = 5 * 60_000;

/** How often stale energy minute buckets are swept out (ms). */
const ENERGY_FLUSH_INTERVAL_MS = 60_000;

/**
 * Spec 258: what the household writer stores on the grid meter with a battery.
 * A meter's own counter of the same name stays visible live, and is no longer
 * stored once the home has a battery: the two would add up.
 */
const RESERVED_ON_GRID_METER: ReadonlySet<string> = new Set(Object.values(GRID_BATTERY_SERIES));

/** Duration an energy bucket covers (s) — the window HP/HC is classified over. */
const ENERGY_BUCKET_WINDOW_S = 60;

interface LastWritten {
  value: unknown;
  timestamp: number;
}

/**
 * Open per-minute accumulator for one live energy-delta binding.
 * `minuteS` is the epoch-second of the minute start the deltas belong to.
 */
interface EnergyBucket {
  minuteS: number;
  wh: number;
  meta: BindingMeta;
}

// ============================================================
// HistoryWriter
// ============================================================

export class HistoryWriter {
  private logger: Logger;
  private eventBus: EventBus;
  private settingsManager: SettingsManager;
  private equipmentManager: EquipmentManager;
  private influxClient: InfluxClient;
  private tariffClassifier: TariffClassifier;
  private unsubscribe: (() => void) | null = null;

  /** Cache of historized binding IDs for fast lookup. */
  private historizedBindings: Set<string> = new Set();

  /** Binding metadata cache: bindingId → { alias, category, type, equipmentId, zoneId } */
  private bindingMeta: Map<string, BindingMeta> = new Map();

  /** Last written value per binding for deduplication. */
  private lastWritten: Map<string, LastWritten> = new Map();

  /** #1382 — the latest sample held back by the min interval, per binding. */
  private pending: Map<string, PendingSample> = new Map();

  /** Open energy accumulators (one per live energy-delta binding). */
  private energyBuckets: Map<string, EnergyBucket> = new Map();

  /**
   * main_energy_meter ids whose `energy` / `energy_hp` / `energy_hc` series
   * are owned by the SelfConsumptionWriter. One authority per series: when an
   * energy_production_meter or a home battery (spec 258) is configured, the
   * SelfConsumptionWriter writes the grid meter's household-semantic energy and
   * this writer must not touch those three aliases — two writers upserting the
   * same points on different flush triggers is a last-write-wins race.
   * Refreshed with the equipment cache, so adding/removing either at runtime
   * hands ownership over without a restart.
   */
  private gridEnergyOwnedElsewhere: Set<string> = new Set();

  /**
   * Spec 258: energy_production_meter ids whose `autoconso` / `injection` are
   * left to the SelfConsumptionWriter. A meter that reports them itself counts
   * the sun stored in the battery as used by the house.
   */
  private solarSplitOwnedElsewhere: Set<string> = new Set();

  /** Spec 258: the home battery, whose `charged` / `discharged` come from its integrator. */
  private homeBatteryId: string | null = null;

  /** Sweeper for energy buckets whose minute has elapsed without new ticks. */
  private energyFlushTimer: ReturnType<typeof setInterval> | null = null;

  /** Resolved min write interval. */
  private minWriteInterval = DEFAULT_MIN_WRITE_INTERVAL;

  /** Resolved max write interval — forces periodic writes for stable values. */
  private maxWriteInterval = DEFAULT_MAX_WRITE_INTERVAL;

  constructor(
    eventBus: EventBus,
    settingsManager: SettingsManager,
    equipmentManager: EquipmentManager,
    influxClient: InfluxClient,
    logger: Logger,
  ) {
    this.eventBus = eventBus;
    this.settingsManager = settingsManager;
    this.equipmentManager = equipmentManager;
    this.influxClient = influxClient;
    this.logger = logger.child({ module: "history-writer" });
    this.tariffClassifier = new TariffClassifier(settingsManager, logger);
  }

  /** Initialize: subscribe to events for writing history data. */
  init(): void {
    this.refreshCache();

    // Read configurable intervals
    const intervalSetting = this.settingsManager.get("history.minWriteInterval");
    if (intervalSetting) {
      const parsed = parseInt(intervalSetting, 10);
      if (!isNaN(parsed) && parsed > 0) this.minWriteInterval = parsed;
    }
    const maxSetting = this.settingsManager.get("history.maxWriteInterval");
    if (maxSetting) {
      const parsed = parseInt(maxSetting, 10);
      if (!isNaN(parsed) && parsed > 0) this.maxWriteInterval = parsed;
    }

    // Subscribe to events
    this.unsubscribe = this.eventBus.on((event) => {
      try {
        switch (event.type) {
          case "equipment.data.changed":
            this.handleEquipmentDataChanged(
              event.equipmentId,
              event.alias,
              event.value,
              event.previous,
              event.sourceTimestamp,
            );
            break;
          case "equipment.created":
          case "equipment.updated":
          case "equipment.removed":
            this.refreshCache();
            break;
        }
      } catch (err) {
        this.logger.error({ err }, "Error in history writer event handler");
      }
    });

    // Sweep energy buckets that stopped receiving ticks (device offline, or a
    // meter that only reports on change) so their minute still gets written.
    this.energyFlushTimer = setInterval(() => {
      try {
        this.flushEnergyBuckets();
      } catch (err) {
        this.logger.error({ err }, "Error flushing energy buckets");
      }
    }, ENERGY_FLUSH_INTERVAL_MS);
    this.energyFlushTimer.unref?.();

    this.logger.info(
      { historizedBindings: this.historizedBindings.size },
      "History writer initialized",
    );
  }

  /** Graceful shutdown — unsubscribes from events. InfluxDB lifecycle is managed externally. */
  destroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.energyFlushTimer) {
      clearInterval(this.energyFlushTimer);
      this.energyFlushTimer = null;
    }
    this.flushEnergyBuckets(true);
    // Held samples are written rather than lost on shutdown.
    for (const id of [...this.pending.keys()]) this.flushPending(id, true);
  }

  /** Get the count of effectively historized bindings. */
  getHistorizedCount(): number {
    return this.historizedBindings.size;
  }

  // ============================================================
  // Historize resolution
  // ============================================================

  /**
   * Resolve effective historize state for a binding.
   * Priority: explicit override → alias default → category default → OFF.
   */
  static resolveHistorize(
    historize: number | null | undefined,
    alias: string,
    category: DataCategory,
  ): boolean {
    return resolveHistorize(historize, alias, category);
  }

  // ============================================================
  // Private: cache
  // ============================================================

  private refreshCache(): void {
    this.historizedBindings.clear();
    this.bindingMeta.clear();
    this.gridEnergyOwnedElsewhere.clear();
    this.solarSplitOwnedElsewhere.clear();

    const equipments = this.equipmentManager.getAll();

    this.homeBatteryId = findHomeBattery(equipments)?.id ?? null;
    if (ownsGridSeries(equipments)) {
      const hasBattery = this.homeBatteryId !== null;
      for (const eq of equipments) {
        if (!eq.enabled) continue;
        if (eq.type === "main_energy_meter") this.gridEnergyOwnedElsewhere.add(eq.id);
        if (hasBattery && eq.type === "energy_production_meter") {
          this.solarSplitOwnedElsewhere.add(eq.id);
        }
      }
    }

    for (const eq of equipments) {
      if (!eq.enabled) continue;
      const bindings = this.equipmentManager.getDataBindingsWithValues(eq.id);
      for (const b of bindings) {
        // Virtual bindings are skipped (gate, cover), except data a recipe
        // publishes (spec 214): always historized, it has no stored flag.
        const recipeOutput = b.id.startsWith(RECIPE_OUTPUT_BINDING_PREFIX);
        if (b.id.startsWith("virtual:") && !recipeOutput) continue;
        const effectiveOn =
          recipeOutput ||
          (HistoryWriter.resolveHistorize(b.historize ?? null, b.alias, b.category) &&
            !(
              this.homeBatteryId !== null &&
              eq.type === "main_energy_meter" &&
              RESERVED_ON_GRID_METER.has(b.alias)
            ));
        if (effectiveOn) {
          this.historizedBindings.add(b.id);
        }
        this.bindingMeta.set(b.id, {
          alias: b.alias,
          category: b.category,
          type: b.type,
          equipmentId: eq.id,
          zoneId: eq.zoneId,
          enumValues: historyEnumValues(b),
        });
      }
    }

    this.logger.trace(
      { total: this.bindingMeta.size, historized: this.historizedBindings.size },
      "History cache refreshed",
    );
  }

  // ============================================================
  // Private: event handling
  // ============================================================

  private handleEquipmentDataChanged(
    equipmentId: string,
    alias: string,
    value: unknown,
    previous: unknown,
    sourceTimestamp?: number,
  ): void {
    if (!this.influxClient.isConnected()) return;
    if (value === null || value === undefined) return;

    // One authority per series: when a production meter is configured, the
    // SelfConsumptionWriter is the sole writer of the grid meter's `energy` /
    // `energy_hp` / `energy_hc` (household semantic) — for live deltas and
    // sourceTimestamp'd windows alike. Everything else (power, voltage,
    // energy_forward/reverse, sub-meters, the solar meter's own energy)
    // still flows through here.
    if (
      this.gridEnergyOwnedElsewhere.has(equipmentId) &&
      (alias === "energy" || alias === "energy_hp" || alias === "energy_hc")
    ) {
      return;
    }
    if (
      this.solarSplitOwnedElsewhere.has(equipmentId) &&
      (alias === "autoconso" || alias === "injection")
    ) {
      return;
    }
    if (
      equipmentId === this.homeBatteryId &&
      (alias === HOME_BATTERY_SERIES.charged || alias === HOME_BATTERY_SERIES.discharged)
    ) {
      return;
    }

    // Find binding by equipmentId + alias
    let bindingId: string | null = null;
    let meta: BindingMeta | null = null;
    for (const [id, m] of this.bindingMeta) {
      if (m.equipmentId === equipmentId && m.alias === alias) {
        bindingId = id;
        meta = m;
        break;
      }
    }

    if (!bindingId || !meta) return;
    if (!this.historizedBindings.has(bindingId)) return;

    // Live energy ticks are ADDITIVE deltas, not samples: each one carries the
    // Wh accumulated since the previous tick. Dropping one (deadband or
    // min-interval) silently loses that energy for good — and meters like the
    // Tuya PJ-1203A emit ~30 ticks a minute of which a single one carries the
    // 10 Wh counter jump, so the dedup was throwing away most of the energy.
    // Accumulate the whole minute and write one point aligned on the minute
    // start instead: nothing is lost and the point rate actually drops.
    if (
      sourceTimestamp === undefined &&
      meta.category === "energy" &&
      alias === "energy" &&
      typeof value === "number"
    ) {
      this.accumulateEnergyDelta(bindingId, meta, value);
      return;
    }

    // Skip deduplication for aligned historical writes (e.g. energy 30-min windows).
    // These are idempotent by design (same tags + timestamp = overwrite in InfluxDB).
    if (sourceTimestamp === undefined) {
      const verdict = this.shouldWrite(bindingId, meta, value, previous);
      if (verdict === "defer") {
        this.deferSample(bindingId, equipmentId, alias, value);
        return;
      }
      if (verdict === "skip") return;
      // Written now: anything held back is older and dropped.
      this.dropPending(bindingId);
    }

    // #1036 — a rain hour stamped before the current hour came after the hourly
    // downsample passed it. Past the raw retention, only its hourly form is kept.
    if (
      sourceTimestamp !== undefined &&
      meta.category === "rain" &&
      typeof value === "number" &&
      this.writeLateRainHour(equipmentId, alias, meta, value, sourceTimestamp) === "skip-raw"
    ) {
      return;
    }

    this.writeSample(bindingId, meta, equipmentId, alias, value, sourceTimestamp);
  }

  /** Build and write one equipment_data point, and remember it for the dedup. */
  private writeSample(
    bindingId: string,
    meta: BindingMeta,
    equipmentId: string,
    alias: string,
    value: unknown,
    sourceTimestamp?: number,
  ): void {
    const point = new Point("equipment_data")
      .tag("equipmentId", equipmentId)
      .tag("alias", alias)
      .tag("category", meta.category)
      .tag("zoneId", meta.zoneId)
      .tag("type", meta.type);

    if (meta.type === "number" && typeof value === "number") {
      point.floatField("value_number", value);
    } else if (meta.type === "boolean") {
      const n = stateToNumber("boolean", value);
      point.stringField("value_string", String(n === 1));
      point.floatField("value_number", n ?? 0);
    } else if (meta.type === "enum") {
      // Enum states keep their label in value_string; ALSO emit a numeric
      // encoding so the (numeric-only) history chart can render them as steps.
      // Without this the state is stored but never charts (#434).
      point.stringField("value_string", String(value));
      const n = enumToNumber(value, meta.enumValues);
      if (n !== null) point.floatField("value_number", n);
    } else {
      point.stringField("value_string", String(value));
    }

    // Use aligned source timestamp when provided (e.g. energy 30-min windows)
    if (sourceTimestamp !== undefined) {
      point.timestamp(sourceTimestamp);
    }

    this.influxClient.writePoint(point);

    // Write HP/HC split for energy data points
    if (meta.category === "energy" && alias === "energy" && typeof value === "number") {
      this.writeEnergyHpHc(equipmentId, meta, value, sourceTimestamp);
    }

    // Update last written
    this.lastWritten.set(bindingId, { value, timestamp: Date.now() });
  }

  // ============================================================
  // Private: samples held back by the min interval (#1382)
  // ============================================================

  /**
   * Keep the latest sample the min interval turned down. It is written when
   * the interval since the last write is up, stamped with its own arrival
   * time, unless a newer sample is written first. Without this, the last
   * value of a burst (a shutter reaching 0 % 25 s after 97 %) was lost for
   * good when nothing came after it.
   */
  private deferSample(bindingId: string, equipmentId: string, alias: string, value: unknown): void {
    const now = Date.now();
    const held = this.pending.get(bindingId);
    if (held) {
      held.value = value;
      held.at = now;
      return;
    }
    const last = this.lastWritten.get(bindingId);
    const delay = Math.max((last?.timestamp ?? now) + this.minWriteInterval - now, 0);
    const timer = setTimeout(() => this.flushPending(bindingId), delay);
    timer.unref?.();
    this.pending.set(bindingId, { equipmentId, alias, value, at: now, timer });
  }

  private dropPending(bindingId: string): void {
    const held = this.pending.get(bindingId);
    if (!held) return;
    clearTimeout(held.timer);
    this.pending.delete(bindingId);
  }

  /**
   * Write a held sample if it still says something the dedup would write.
   * `force` (shutdown): write it unless it repeats the last written value.
   */
  private flushPending(bindingId: string, force = false): void {
    const held = this.pending.get(bindingId);
    if (!held) return;
    this.dropPending(bindingId);
    try {
      if (!this.influxClient.isConnected()) return;
      const meta = this.bindingMeta.get(bindingId);
      if (!meta || !this.historizedBindings.has(bindingId)) return;
      // The interval is not checked again: a timer may fire a few ms early (libuv
      // loop time, a clock step) or a sourceTimestamp write may have moved the
      // last write. Only the deadband or an unchanged value can still drop it.
      if (force) {
        if (this.lastWritten.get(bindingId)?.value === held.value) return;
      } else if (this.shouldWrite(bindingId, meta, held.value, undefined, true) !== "write") return;
      // Stamped in seconds (the write precision): a held value that arrived in the
      // same second as the last written point replaces it, which keeps the final value.
      this.writeSample(
        bindingId,
        meta,
        held.equipmentId,
        held.alias,
        held.value,
        Math.floor(held.at / 1000),
      );
    } catch (err) {
      this.logger.error({ err, bindingId }, "Error writing a held-back history sample");
    }
  }

  /**
   * #1036 — rain follows the per-hour contract: one total per clock hour,
   * stamped at the hour start (`sourceTimestamp`). When that hour is already
   * over, the downsample has read it (or never will), so its hourly form —
   * the total as `mean`/`min`/`max`, stamped at the hour end like the
   * downsample stamps it — is written to the hourly buckets directly. The
   * current hour is left to the downsample, as before.
   *
   * Says "skip-raw" when the point is older than the raw bucket's retention,
   * where the raw write would fail.
   */
  private writeLateRainHour(
    equipmentId: string,
    alias: string,
    meta: BindingMeta,
    value: number,
    sourceTimestamp: number,
  ): "skip-raw" | "write-raw" {
    const nowS = Date.now() / 1000;
    const hourStart = Math.floor(sourceTimestamp / 3600) * 3600;
    if (hourStart >= Math.floor(nowS / 3600) * 3600) return "write-raw";

    const hourEnd = hourStart + 3600;
    const hourly = new Point("equipment_data")
      .tag("equipmentId", equipmentId)
      .tag("alias", alias)
      .tag("category", meta.category)
      .tag("zoneId", meta.zoneId)
      .tag("type", meta.type)
      .floatField("mean", value)
      .floatField("min", value)
      .floatField("max", value)
      .timestamp(hourEnd);
    this.influxClient.writeLateRainHour(hourly, hourEnd);

    // One hour of margin, as for the hourly buckets.
    return nowS - sourceTimestamp >= DEFAULT_RETENTION.raw - 3600 ? "skip-raw" : "write-raw";
  }

  /** Get the TariffClassifier instance (for API routes). */
  getTariffClassifier(): TariffClassifier {
    return this.tariffClassifier;
  }

  // ============================================================
  // Private: live energy accumulation
  // ============================================================

  /** Fold one live energy delta into its minute bucket, flushing the previous one. */
  private accumulateEnergyDelta(bindingId: string, meta: BindingMeta, value: number): void {
    const minuteS = Math.floor(Date.now() / 60_000) * 60;
    const bucket = this.energyBuckets.get(bindingId);

    if (!bucket) {
      this.energyBuckets.set(bindingId, { minuteS, wh: value, meta });
      return;
    }
    // Same minute, or a straggler for a minute we already closed over: fold it
    // into the open bucket rather than losing it. Wh is Wh — a few seconds of
    // misattribution beats a hole in the series.
    if (minuteS <= bucket.minuteS) {
      bucket.wh += value;
      bucket.meta = meta;
      return;
    }

    this.flushEnergyBucket(bindingId, bucket);
    this.energyBuckets.set(bindingId, { minuteS, wh: value, meta });
  }

  /**
   * Write out energy buckets whose minute has elapsed.
   *
   * Also the shutdown / test hook: `force` flushes the still-open minute too,
   * so a stopping engine does not drop the Wh it has already accumulated.
   */
  flushEnergyBuckets(force = false): void {
    const currentMinuteS = Math.floor(Date.now() / 60_000) * 60;
    for (const [bindingId, bucket] of this.energyBuckets) {
      if (!force && bucket.minuteS >= currentMinuteS) continue;
      this.flushEnergyBucket(bindingId, bucket);
      this.energyBuckets.delete(bindingId);
    }
  }

  /** Write one accumulated minute (energy + HP/HC split) at the aligned timestamp. */
  private flushEnergyBucket(bindingId: string, bucket: EnergyBucket): void {
    if (!this.influxClient.isConnected()) return;
    // Ownership may have moved to the SelfConsumptionWriter while this
    // bucket was open (production meter added at runtime) — dropping the
    // partial minute beats racing its writes on the same series.
    if (this.gridEnergyOwnedElsewhere.has(bucket.meta.equipmentId)) return;

    const { meta, minuteS, wh } = bucket;
    const point = new Point("equipment_data")
      .tag("equipmentId", meta.equipmentId)
      .tag("alias", meta.alias)
      .tag("category", meta.category)
      .tag("zoneId", meta.zoneId)
      .tag("type", meta.type)
      .floatField("value_number", wh)
      .timestamp(minuteS);

    this.influxClient.writePoint(point);
    this.writeEnergyHpHc(meta.equipmentId, meta, wh, minuteS, ENERGY_BUCKET_WINDOW_S);

    this.lastWritten.set(bindingId, { value: wh, timestamp: Date.now() });
    this.logger.trace(
      { equipmentId: meta.equipmentId, wh, minuteS },
      "Energy minute accumulated and written",
    );
  }

  // ============================================================
  // Private: energy HP/HC classification
  // ============================================================

  /**
   * Write energy_hp and energy_hc points based on tariff classification.
   * Called after the main `energy` point is written.
   */
  private writeEnergyHpHc(
    equipmentId: string,
    meta: BindingMeta,
    totalWh: number,
    sourceTimestamp?: number,
    windowSeconds?: number,
  ): void {
    const windowEpoch = sourceTimestamp ?? Math.floor(Date.now() / 1000);
    const split = this.tariffClassifier.classify(totalWh, windowEpoch, windowSeconds);

    for (const [alias, value] of [
      ["energy_hp", split.hp],
      ["energy_hc", split.hc],
    ] as const) {
      const hpHcPoint = new Point("equipment_data")
        .tag("equipmentId", equipmentId)
        .tag("alias", alias)
        .tag("category", meta.category)
        .tag("zoneId", meta.zoneId)
        .tag("type", meta.type);

      hpHcPoint.floatField("value_number", value);

      if (sourceTimestamp !== undefined) {
        hpHcPoint.timestamp(sourceTimestamp);
      }

      this.influxClient.writePoint(hpHcPoint);
    }

    this.logger.trace(
      { equipmentId, totalWh, hp: split.hp, hc: split.hc },
      "Energy HP/HC points written",
    );
  }

  // ============================================================
  // Private: deduplication
  // ============================================================

  private shouldWrite(
    bindingId: string,
    meta: BindingMeta,
    value: unknown,
    previous: unknown,
    /** A held sample at its flush: the intervals are settled, only the value rules apply. */
    held = false,
  ): WriteVerdict {
    const logCtx = { bindingId, category: meta.category, alias: meta.alias, value };

    // Force write on boolean/enum state transitions
    if (meta.type === "boolean" || meta.type === "enum") {
      if (value !== previous) {
        this.logger.trace({ ...logCtx, previous, reason: "state-transition" }, "History write");
        return "write";
      }
      this.logger.trace({ ...logCtx, reason: "same-value" }, "History skip");
      return "skip";
    }

    const last = this.lastWritten.get(bindingId);
    if (!last) {
      this.logger.trace({ ...logCtx, reason: "first-write" }, "History write");
      return "write";
    }

    // Minimum interval check
    const elapsed = Date.now() - last.timestamp;
    if (!held && elapsed < this.minWriteInterval) {
      // #1382 — too soon, but the value is kept: written when the interval
      // is up unless a newer one replaces it, so a final value is never lost.
      this.logger.trace({ ...logCtx, elapsedMs: elapsed, reason: "min-interval" }, "History defer");
      return "defer";
    }

    // Maximum interval — force write even if value unchanged (keeps charts fresh)
    if (!held && elapsed > this.maxWriteInterval) {
      this.logger.trace({ ...logCtx, elapsedMs: elapsed, reason: "max-interval" }, "History write");
      return "write";
    }

    // Deadband check for numeric values
    if (meta.type === "number" && typeof value === "number" && typeof last.value === "number") {
      const deadband = DEADBAND[meta.category];
      if (deadband !== undefined) {
        const delta = Math.abs(value - (last.value as number));
        // Special case: luminosity uses relative deadband (5%)
        if (meta.category === "luminosity") {
          const threshold = Math.abs(last.value as number) * deadband;
          if (delta < Math.max(threshold, 1)) {
            this.logger.trace(
              { ...logCtx, delta, threshold: Math.max(threshold, 1), reason: "deadband-lux" },
              "History skip",
            );
            return "skip";
          }
        } else {
          if (delta < deadband) {
            this.logger.trace({ ...logCtx, delta, deadband, reason: "deadband" }, "History skip");
            return "skip";
          }
        }
      }
      // No deadband configured → write on any change
      if (value !== last.value) {
        this.logger.trace({ ...logCtx, reason: "value-changed" }, "History write");
        return "write";
      }
      this.logger.trace({ ...logCtx, reason: "same-value" }, "History skip");
      return "skip";
    }

    // Default: write on any change
    if (value !== last.value) {
      this.logger.trace({ ...logCtx, reason: "value-changed" }, "History write");
      return "write";
    }
    this.logger.trace({ ...logCtx, reason: "same-value" }, "History skip");
    return "skip";
  }
}

const ENUM_ON_TOKENS = new Set(["ON", "OPEN", "OPENED", "TRUE", "ACTIVE", "YES", "1"]);
const ENUM_OFF_TOKENS = new Set(["OFF", "CLOSED", "CLOSE", "FALSE", "INACTIVE", "NO", "0"]);

/**
 * Numeric encoding for an enum state so it can be charted (#434). Binary states
 * map to intuitive on/off (ON/OPEN/... -> 1, OFF/CLOSED/... -> 0); enums with
 * more than two declared values use the value's index in that declared list
 * (tokens are ignored there to avoid index/token collisions). Returns null when
 * the value cannot be encoded (unknown value, no declared list) — the label is
 * still kept in value_string.
 */
export function enumToNumber(value: unknown, enumValues?: string[] | null): number | null {
  const s = String(value).trim();
  if (enumValues && enumValues.length > 2) {
    const i = enumValues.indexOf(s);
    return i >= 0 ? i : null;
  }
  const up = s.toUpperCase();
  if (ENUM_ON_TOKENS.has(up)) return 1;
  if (ENUM_OFF_TOKENS.has(up)) return 0;
  if (enumValues && enumValues.length) {
    const i = enumValues.indexOf(s);
    if (i >= 0) return i;
  }
  return null;
}

/** The number a state is recorded as: 1 or 0 for a boolean, `enumToNumber` for an enum. */
export function stateToNumber(
  type: "boolean" | "enum",
  value: unknown,
  enumValues?: string[] | null,
): number | null {
  if (type === "enum") return enumToNumber(value, enumValues);
  return value === true || value === "ON" || value === "true" ? 1 : 0;
}

interface BindingMeta {
  alias: string;
  category: DataCategory;
  type: string;
  equipmentId: string;
  zoneId: string;
  enumValues?: string[] | null;
}

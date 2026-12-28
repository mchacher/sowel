import type Database from "better-sqlite3";
import { Point } from "@influxdata/influxdb-client";
import type { EventBus } from "../core/event-bus.js";
import type { Logger } from "../core/logger.js";
import type { EquipmentManager } from "../equipments/equipment-manager.js";
import type { InfluxClient } from "../core/influx-client.js";
import { parseReadingTime } from "../shared/reading-freshness.js";
import { derivesEnergyFromPower, NON_SUBMETER_TYPES } from "../equipments/metering.js";

/**
 * Power-only submeter integration.
 *
 * Devices like the Legrand GEM zigbee clamps report only instantaneous
 * power (W). To historize their consumption alongside the main meter we
 * trapezoidal-integrate W between samples and write the result, in 1-minute
 * delta Wh chunks, to InfluxDB on the submeter's `equipmentId`.
 *
 * Why deltas, not cumulatives: the existing energy downsampling tasks
 * (`sowel-energy-sum-hourly`, `sowel-energy-sum-daily`) sum on
 * `category=energy`. Cumulative writes would multiply absurdly. Deltas
 * line up with how the main meter writes today.
 *
 * Stale guard: a sample older than STALE_THRESHOLD_S compared to the new
 * one means the device was offline. We do not extrapolate over that gap —
 * the new sample resets the integration baseline without crediting any
 * pending Wh.
 *
 * Negative power: zigbee clamps sometimes report a negative reading when
 * wired backwards. Per spec 091 we integrate the absolute value, log
 * once, and continue. We never emit negative Wh deltas.
 *
 * Local production (spec 195): a meter flagged `localProduction` sits
 * upstream of a generator (a solar panel behind the pool meter), so its
 * negative power is production, not a wiring fault. Its samples are split at
 * the zero crossing: the positive area stays `energy` (the by-usage slice),
 * the negative area is written as a separate `production` delta and emitted
 * for the SelfConsumptionWriter to add to the house's solar.
 */

const STALE_THRESHOLD_S = 600; // 10 minutes
/**
 * How long a steady load is carried on its last report. A Zigbee clamp may
 * report only on change, with a heartbeat of up to an hour; past that the clamp
 * is silent, and its last watts are no longer a consumption (#1621).
 */
const MAX_CARRY_MS = 65 * 60_000;
const FLUSH_INTERVAL_MS = 60_000; // 1 minute
const MIN_WRITE_WH = 0.001; // skip writing absurdly small deltas

interface IntegratorState {
  pendingWh: number;
  /** Spec 195 — production Wh awaiting flush, flagged meters only. */
  pendingProductionWh: number;
  /** Lifetime Wh integrated by Sowel for this submeter. Surfaced as
   *  computed data on the equipment so the user sees something growing. */
  cumulativeWh: number;
  lastSampleAt: number | null; // epoch seconds
  lastSampleW: number | null;
  lastWriteAt: string | null;
  warnedNegative: boolean;
}

interface StateRow {
  equipment_id: string;
  pending_wh: number;
  pending_production_wh: number;
  cumulative_wh: number;
  last_sample_at: string | null;
  last_sample_w: number | null;
  last_write_at: string | null;
}

export class PowerSubmeterIntegrator {
  private readonly logger: Logger;
  private readonly states: Map<string, IntegratorState> = new Map();
  private unsubscribe: (() => void) | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private stmts!: ReturnType<typeof this.prepareStatements>;
  private now: () => number;
  private flushIntervalMs: number;

  constructor(
    private readonly db: Database.Database,
    private readonly eventBus: EventBus,
    private readonly equipmentManager: EquipmentManager,
    private readonly influxClient: InfluxClient,
    logger: Logger,
    options: { now?: () => number; flushIntervalMs?: number } = {},
  ) {
    this.logger = logger.child({ module: "power-submeter-integrator" });
    this.now = options.now ?? (() => Date.now());
    this.flushIntervalMs = options.flushIntervalMs ?? FLUSH_INTERVAL_MS;
  }

  init(): void {
    this.stmts = this.prepareStatements();
    this.loadStateFromDb();
  }

  start(): void {
    this.unsubscribe = this.eventBus.on((event) => {
      try {
        if (event.type === "equipment.data.changed") {
          this.handleEvent(event.equipmentId, event.alias, event.value);
        } else if (
          event.type === "equipment.created" ||
          event.type === "equipment.updated" ||
          event.type === "equipment.removed"
        ) {
          // Equipment list may have changed — re-evaluate which equipments
          // qualify as power-only submeters on the next sample.
        }
      } catch (err) {
        this.logger.error({ err }, "Error in submeter integrator event handler");
      }
    });

    this.flushTimer = setInterval(() => {
      try {
        this.flushAll();
      } catch (err) {
        this.logger.error({ err }, "Error flushing submeter integrators");
      }
    }, this.flushIntervalMs);

    this.logger.info({ submeters: this.states.size }, "Power submeter integrator started");
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
  }

  /**
   * Test / shutdown helper: flush pending Wh deltas to InfluxDB now.
   *
   * Also catches up integration for any submeter equipment that hasn't
   * received an event since the last flush — many zigbee meters only
   * report on value change, so a steady load would otherwise integrate
   * to 0. We synthesize a sample at "now" using the current binding value
   * and the last known timestamp.
   */
  flushAll(): void {
    this.catchUpFromBindings();
    for (const [equipmentId, state] of this.states) {
      this.flushOne(equipmentId, state);
    }
  }

  /**
   * For every power-only submeter, look at the equipment's current `power`
   * binding value and integrate from the last sample to "now". This keeps
   * the energy counter moving when the device only reports on change, for
   * `MAX_CARRY_MS` at most after its last report.
   */
  private catchUpFromBindings(): void {
    // Any equipment except the house/production meters (#523); isPowerOnlySubmeter
    // then refines to those actually carrying a power-but-no-energy channel.
    const equipments = this.equipmentManager
      .getAll()
      .filter((e) => !NON_SUBMETER_TYPES.has(e.type));
    for (const eq of equipments) {
      if (!this.isPowerOnlySubmeter(eq.id)) continue;
      const bindings = this.equipmentManager.getDataBindingsWithValues(eq.id);
      // `power` is the reading the events follow: a half-hour average sorted
      // before it is not what has been drawn since (spec 266).
      const powerBinding =
        bindings.find((b) => b.alias === "power") ?? bindings.find((b) => b.category === "power");
      if (!powerBinding) continue;
      const value = powerBinding.value;
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      const reportedAt = parseReadingTime(powerBinding.lastUpdated);
      if (reportedAt !== null && this.now() - reportedAt > MAX_CARRY_MS) continue;
      this.handleEvent(eq.id, "power", value);
    }
  }

  // ============================================================
  // Internal
  // ============================================================

  private prepareStatements() {
    return {
      selectAll: this.db.prepare(`SELECT * FROM submeter_integrator_state`),
      upsert: this.db.prepare(
        `INSERT INTO submeter_integrator_state (equipment_id, pending_wh, pending_production_wh, cumulative_wh, last_sample_at, last_sample_w, last_write_at, updated_at)
         VALUES (@equipmentId, @pendingWh, @pendingProductionWh, @cumulativeWh, @lastSampleAt, @lastSampleW, @lastWriteAt, datetime('now'))
         ON CONFLICT(equipment_id) DO UPDATE SET
           pending_wh = excluded.pending_wh,
           pending_production_wh = excluded.pending_production_wh,
           cumulative_wh = excluded.cumulative_wh,
           last_sample_at = excluded.last_sample_at,
           last_sample_w = excluded.last_sample_w,
           last_write_at = excluded.last_write_at,
           updated_at = datetime('now')`,
      ),
    };
  }

  private loadStateFromDb(): void {
    const rows = this.stmts.selectAll.all() as StateRow[];
    for (const row of rows) {
      this.states.set(row.equipment_id, {
        pendingWh: row.pending_wh,
        pendingProductionWh: row.pending_production_wh ?? 0,
        cumulativeWh: row.cumulative_wh,
        lastSampleAt: row.last_sample_at ? Math.floor(Date.parse(row.last_sample_at) / 1000) : null,
        lastSampleW: row.last_sample_w,
        lastWriteAt: row.last_write_at,
        warnedNegative: false,
      });
    }
  }

  /**
   * Decide if an equipment is a power-only submeter (i.e. `energy_meter`
   * with a `power` data binding and no `energy` binding). Computed each
   * time because bindings are stable enough that recomputing is cheap.
   */
  private isPowerOnlySubmeter(equipmentId: string): boolean {
    const eq = this.equipmentManager.getById(equipmentId);
    if (!eq || !eq.enabled) return false;
    // A dedicated energy_meter or a metering switch (spec 129) that reports
    // power but not energy — derive its energy from power.
    return derivesEnergyFromPower(
      eq.type,
      this.equipmentManager.getDataBindingsWithValues(equipmentId),
    );
  }

  private handleEvent(equipmentId: string, alias: string, value: unknown): void {
    if (alias !== "power") return;
    if (typeof value !== "number" || !Number.isFinite(value)) return;
    if (!this.isPowerOnlySubmeter(equipmentId)) return;

    const nowS = Math.floor(this.now() / 1000);
    const state = this.states.get(equipmentId) ?? {
      pendingWh: 0,
      pendingProductionWh: 0,
      cumulativeWh: 0,
      lastSampleAt: null,
      lastSampleW: null,
      lastWriteAt: null,
      warnedNegative: false,
    };

    const currentW = value;
    // Only reached for a power-only submeter, so the declaration and the
    // supply are all that is left of `countsLocalProduction` to check.
    const eq = this.equipmentManager.getById(equipmentId);
    const localProduction = eq?.localProduction === true && eq.separateSupply !== true;
    let absW = currentW;
    if (currentW < 0 && !localProduction) {
      if (!state.warnedNegative) {
        this.logger.warn(
          { equipmentId, sampleW: currentW },
          "Negative power on submeter — integrating absolute value (clamp likely wired backwards)",
        );
        state.warnedNegative = true;
      }
      absW = -currentW;
    }

    if (state.lastSampleAt !== null && state.lastSampleW !== null) {
      const dtS = nowS - state.lastSampleAt;
      if (dtS > 0 && dtS <= STALE_THRESHOLD_S && localProduction) {
        const { consumedWh, producedWh } = splitTrapezoidWh(state.lastSampleW, currentW, dtS);
        state.pendingWh += consumedWh;
        state.cumulativeWh += consumedWh;
        state.pendingProductionWh += producedWh;
      } else if (dtS > 0 && dtS <= STALE_THRESHOLD_S) {
        const prevAbsW = Math.abs(state.lastSampleW);
        const meanW = (prevAbsW + absW) / 2;
        const deltaWh = (meanW * dtS) / 3600;
        state.pendingWh += deltaWh;
        state.cumulativeWh += deltaWh;
      } else if (dtS > STALE_THRESHOLD_S) {
        this.logger.debug({ equipmentId, dtS }, "Stale sample, skipping integration window");
      }
    }

    state.lastSampleAt = nowS;
    state.lastSampleW = currentW;
    this.states.set(equipmentId, state);
    this.persist(equipmentId, state);
  }

  private flushOne(equipmentId: string, state: IntegratorState): void {
    const hasConsumption = state.pendingWh >= MIN_WRITE_WH;
    const hasProduction = state.pendingProductionWh >= MIN_WRITE_WH;
    if (!hasConsumption && !hasProduction) return;
    if (!this.influxClient.isConnected()) return;

    const eq = this.equipmentManager.getById(equipmentId);
    if (!eq) return;

    // Align timestamp on minute boundary so points cleanly downsample.
    const minuteEpochMs = Math.floor(this.now() / 60_000) * 60_000;

    // Emitting equipment.data.changed for alias=energy lets EnergyAggregator
    // pick up this submeter and compute hour/day/month/year cumuls from
    // InfluxDB, like it does for main_energy_meter. HistoryWriter ignores
    // these events because no binding for either alias exists on the equipment.
    if (hasConsumption) {
      this.writeDelta(eq, "energy", state.pendingWh, minuteEpochMs);
      state.pendingWh = 0;
    }
    // Spec 195 — the SelfConsumptionWriter adds this to the house's solar.
    if (hasProduction) {
      this.writeDelta(eq, "production", state.pendingProductionWh, minuteEpochMs);
      state.pendingProductionWh = 0;
    }

    state.lastWriteAt = new Date(minuteEpochMs).toISOString();
    this.persist(equipmentId, state);
  }

  private writeDelta(
    eq: { id: string; zoneId: string },
    alias: "energy" | "production",
    deltaWh: number,
    minuteEpochMs: number,
  ): void {
    const point = new Point("equipment_data")
      .tag("equipmentId", eq.id)
      .tag("alias", alias)
      .tag("category", "energy")
      .tag("zoneId", eq.zoneId)
      .tag("type", "number")
      .floatField("value_number", deltaWh)
      .timestamp(Math.floor(minuteEpochMs / 1000));

    this.influxClient.writePoint(point);

    this.logger.trace(
      { equipmentId: eq.id, alias, deltaWh, time: new Date(minuteEpochMs).toISOString() },
      "Submeter delta written",
    );

    // Production is stamped with the same minute as its point, so the
    // SelfConsumptionWriter pairs it with the grid minute it belongs to rather
    // than whichever is open. Consumption keeps its unstamped event, which its
    // listeners (EnergyAggregator) only use as a trigger.
    this.eventBus.emit({
      type: "equipment.data.changed",
      equipmentId: eq.id,
      alias,
      value: deltaWh,
      previous: null,
      ...(alias === "production" && { sourceTimestamp: Math.floor(minuteEpochMs / 1000) }),
    });
  }

  private persist(equipmentId: string, state: IntegratorState): void {
    const lastSampleAtIso =
      state.lastSampleAt !== null ? new Date(state.lastSampleAt * 1000).toISOString() : null;
    this.stmts.upsert.run({
      equipmentId,
      pendingWh: state.pendingWh,
      pendingProductionWh: state.pendingProductionWh,
      cumulativeWh: state.cumulativeWh,
      lastSampleAt: lastSampleAtIso,
      lastSampleW: state.lastSampleW,
      lastWriteAt: state.lastWriteAt,
    });
  }

  /**
   * ComputedDataProvider: surface a live `energy` cumulative on the submeter
   * equipment so the user sees a growing Wh value alongside the raw `power`
   * binding. Called by EquipmentManager when serializing the equipment.
   */
  getComputedDataForEquipment(
    equipmentId: string,
  ): import("../shared/types.js").ComputedDataEntry[] {
    const state = this.states.get(equipmentId);
    if (!state) return [];
    if (!this.isPowerOnlySubmeter(equipmentId)) return [];
    const lastUpdated =
      state.lastSampleAt !== null ? new Date(state.lastSampleAt * 1000).toISOString() : null;
    return [
      {
        alias: "energy",
        value: Math.round(state.cumulativeWh * 100) / 100,
        unit: "Wh",
        category: "energy",
        lastUpdated,
      },
    ];
  }
}

/**
 * Spec 195 — split one trapezoid of power samples at its zero crossing.
 *
 * Between samples `prevW` and `currW` power is taken as linear, the same
 * assumption as the plain trapezoid. When both have one sign the whole area
 * goes to that side; when they straddle zero, the crossing sits at
 * `dt · |prev| / (|prev| + |curr|)` and each side gets its own triangle,
 * rather than the whole interval landing on whichever side the mean falls.
 */
export function splitTrapezoidWh(
  prevW: number,
  currW: number,
  dtS: number,
): { consumedWh: number; producedWh: number } {
  if (prevW >= 0 && currW >= 0)
    return { consumedWh: ((prevW + currW) / 2) * (dtS / 3600), producedWh: 0 };
  if (prevW <= 0 && currW <= 0)
    return { consumedWh: 0, producedWh: (-(prevW + currW) / 2) * (dtS / 3600) };
  const span = Math.abs(prevW) + Math.abs(currW);
  const pos = Math.max(prevW, currW);
  const neg = -Math.min(prevW, currW);
  // Triangle area on each side: peak × (its share of dt) / 2 = peak² · dt / (2 · span).
  return {
    consumedWh: ((pos * pos) / (2 * span)) * (dtS / 3600),
    producedWh: ((neg * neg) / (2 * span)) * (dtS / 3600),
  };
}

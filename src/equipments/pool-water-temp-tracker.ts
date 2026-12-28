/**
 * Pool water temperature tracker — exposes a computed `effective_water_temperature`
 * data entry on every `pool_heat_pump` equipment.
 *
 * Rationale: a pool heat pump only reads a meaningful water temperature when
 * water is actively flowing through its sensor — typically when the filtration
 * pump is running (or, as a fallback, when the heat pump itself is in any
 * non-OFF mode). When water is stagnant, the sensor reads stale air or pipe
 * temperature, which is not representative of the pool.
 *
 * The tracker therefore caches the **last active** water temperature sample
 * per equipment and exposes it as `effective_water_temperature`:
 *
 *   - filtration pump known + ON  → live water temperature, cache updated
 *   - filtration pump known + OFF → cached value (within 24h) or null
 *     A reading older than the start of the pump was taken in still water: the
 *     cached value stays until the probe speaks again.
 *   - pump unknown, mode != OFF → live water temperature
 *   - pump unknown, mode == OFF → cached value (within 24h) or null
 *   - pump unknown, mode not bound → live water temperature (no gating)
 *
 * The 24 h run from the reading itself: a probe that went silent expires too.
 *
 * What it reads comes from the equipment's own bindings: see `poolWaterSources`.
 */

import type Database from "better-sqlite3";
import type { Logger } from "../core/logger.js";
import type { EventBus } from "../core/event-bus.js";
import { findDataByCategory, pointsOf } from "../shared/binding-lookup.js";
import type { ComputedDataEntry, DataBindingWithValue, DataCategory } from "../shared/types.js";
import type { EquipmentManager } from "./equipment-manager.js";

interface PoolWaterTempRow {
  equipment_id: string;
  last_active_value: number | null;
  last_active_ts: string | null;
}

interface InMemoryState {
  equipmentId: string;
  lastActiveValue: number | null;
  lastActiveTs: number | null; // epoch ms
}

const FRESHNESS_WINDOW_MS = 24 * 60 * 60 * 1000;

export class PoolWaterTempTracker {
  private readonly db: Database.Database;
  private readonly eventBus: EventBus;
  private readonly equipmentManager: EquipmentManager;
  private readonly logger: Logger;

  private readonly state = new Map<string, InMemoryState>();
  private unsubscribe: (() => void) | null = null;
  private unsubscribeEqRemoved: (() => void) | null = null;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private readonly stmts;

  constructor(
    db: Database.Database,
    eventBus: EventBus,
    equipmentManager: EquipmentManager,
    logger: Logger,
  ) {
    this.db = db;
    this.eventBus = eventBus;
    this.equipmentManager = equipmentManager;
    this.logger = logger.child({ module: "pool-water-temp-tracker" });
    this.stmts = this.prepareStatements();
  }

  private prepareStatements() {
    return {
      upsert: this.db.prepare(
        `INSERT INTO pool_water_temp_state (equipment_id, last_active_value, last_active_ts)
         VALUES (@equipmentId, @lastActiveValue, @lastActiveTs)
         ON CONFLICT(equipment_id) DO UPDATE SET
           last_active_value = excluded.last_active_value,
           last_active_ts = excluded.last_active_ts`,
      ),
      selectAll: this.db.prepare(`SELECT * FROM pool_water_temp_state`),
      deleteOne: this.db.prepare(`DELETE FROM pool_water_temp_state WHERE equipment_id = ?`),
    };
  }

  start(): void {
    this.loadFromDb();

    this.unsubscribe = this.eventBus.on((event) => {
      if (event.type !== "equipment.data.changed") return;
      try {
        this.recompute(event.equipmentId, event.alias);
      } catch (err) {
        this.logger.error(
          { err, equipmentId: event.equipmentId },
          "pool-water-temp: handler error",
        );
      }
    });

    this.unsubscribeEqRemoved = this.eventBus.on((event) => {
      if (event.type !== "equipment.removed") return;
      this.state.delete(event.equipmentId);
      this.stmts.deleteOne.run(event.equipmentId);
    });

    // Re-evaluate every 5 minutes so the 24h cap kicks in even without an
    // incoming data event (e.g. filtration has been off for 25h, no update).
    this.intervalId = setInterval(() => this.tick(), 5 * 60_000);

    this.logger.info({ tracked: this.state.size }, "Pool water temp tracker started");
  }

  stop(): void {
    if (this.intervalId) clearInterval(this.intervalId);
    this.intervalId = null;
    this.unsubscribe?.();
    this.unsubscribeEqRemoved?.();
  }

  /**
   * ComputedDataProvider entry. Returns `effective_water_temperature` for
   * `pool_heat_pump` equipments.
   */
  getComputedDataForEquipment(equipmentId: string): ComputedDataEntry[] {
    const eq = this.equipmentManager.getById(equipmentId);
    if (!eq || eq.type !== "pool_heat_pump") return [];
    const value = this.computeEffective(equipmentId, Date.now());
    return [
      {
        alias: "effective_water_temperature",
        value,
        unit: "°C",
        category: "pool_water_temperature",
        lastUpdated: new Date().toISOString(),
      },
    ];
  }

  // ────────────────────────────────────────────────────────────────

  /**
   * Read the latest water temperature, filtration state and mode from the
   * equipment's bindings, update the active cache if appropriate, then return
   * the current `effective_water_temperature`.
   */
  private computeEffective(equipmentId: string, now: number): number | null {
    const eq = this.equipmentManager.getById(equipmentId);
    if (!eq || eq.type !== "pool_heat_pump") return null;

    const bindings = this.equipmentManager.getDataBindingsWithValues(equipmentId);
    const { water, filtration, mode } = poolWaterSources(bindings);
    const prior = this.state.get(equipmentId) ?? { lastActiveValue: null, lastActiveTs: null };
    const { effective, next } = evaluateEffectiveWaterTemperature({
      water: numberOf(water?.value),
      waterAt: timeOf(water?.lastUpdated),
      filtration: filtration?.value,
      filtrationSince: timeOf(filtration?.lastChanged),
      mode: mode?.value,
      prior,
      now,
    });
    if (next !== prior) {
      const state = { equipmentId, ...next };
      this.state.set(equipmentId, state);
      this.persist(state);
    }
    return effective;
  }

  /**
   * Re-evaluate one equipment in response to an equipment.data.changed event,
   * and emit the resulting `effective_water_temperature` so the UI can refresh.
   */
  private recompute(equipmentId: string, alias: string): void {
    const eq = this.equipmentManager.getById(equipmentId);
    if (!eq || eq.type !== "pool_heat_pump") return;
    const sources = poolWaterSources(this.equipmentManager.getDataBindingsWithValues(equipmentId));
    if (!Object.values(sources).some((source) => source?.alias === alias)) return;
    const value = this.computeEffective(equipmentId, Date.now());
    this.eventBus.emit({
      type: "equipment.data.changed",
      equipmentId,
      alias: "effective_water_temperature",
      value,
      previous: null,
    });
  }

  /**
   * Periodic tick: re-emit `effective_water_temperature` for every tracked
   * equipment so the UI reflects the 24h cap rolling over even without
   * incoming sensor data.
   */
  private tick(): void {
    const now = Date.now();
    for (const equipmentId of this.state.keys()) {
      const eq = this.equipmentManager.getById(equipmentId);
      if (!eq || eq.type !== "pool_heat_pump") continue;
      const value = this.computeEffective(equipmentId, now);
      this.eventBus.emit({
        type: "equipment.data.changed",
        equipmentId,
        alias: "effective_water_temperature",
        value,
        previous: null,
      });
    }
  }

  private persist(s: InMemoryState): void {
    this.stmts.upsert.run({
      equipmentId: s.equipmentId,
      lastActiveValue: s.lastActiveValue,
      lastActiveTs: s.lastActiveTs ? new Date(s.lastActiveTs).toISOString() : null,
    });
  }

  private loadFromDb(): void {
    const rows = this.stmts.selectAll.all() as PoolWaterTempRow[];
    for (const r of rows) {
      this.state.set(r.equipment_id, {
        equipmentId: r.equipment_id,
        lastActiveValue: r.last_active_value,
        lastActiveTs: r.last_active_ts ? new Date(r.last_active_ts).getTime() : null,
      });
    }
  }
}

// ────────────────────────────────────────────────────────────────
// Pure helpers (exported for unit testing)
// ────────────────────────────────────────────────────────────────

type Reading = Pick<
  DataBindingWithValue,
  "alias" | "category" | "deviceId" | "value" | "lastUpdated" | "lastChanged"
>;

/**
 * The readings the rule needs, by category, then by alias.
 *
 * The filtration pump is the reading named `filtration_state`, else the only
 * on/off reading of another device than the heat pump: the form binds the relay
 * under its usual name, `state` (#1642). Among several relays none is chosen,
 * and the mode decides. A reading without a device is a recipe's, not a relay.
 */
export function poolWaterSources(bindings: readonly Reading[]) {
  const water = findDataByCategory(
    bindings,
    ["pool_water_temperature", "temperature_water"],
    ["temperature"],
  );
  const relays = pointsOf<DataCategory, Reading>(bindings, { categories: ["on_off_state"] }).filter(
    (b) => b.deviceId !== "" && b.deviceId !== water?.deviceId,
  );
  return {
    water,
    filtration:
      findDataByCategory(bindings, [], ["filtration_state"]) ??
      (relays.length === 1 ? relays[0] : undefined),
    mode: findDataByCategory(bindings, ["appliance_state"], ["mode"]),
  };
}

export function numberOf(value: unknown): number | null {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

const timeOf = (date: string | null | undefined): number | null => {
  const time = date ? Date.parse(date) : NaN;
  return Number.isNaN(time) ? null : time;
};

/**
 * Decide whether the heat pump's water sensor reading is "active" — i.e. water
 * is flowing past the sensor and the temperature can be trusted.
 *
 * Priority: the filtration pump if known; then mode if bound; otherwise default
 * to active (the user has not provided any gating signal).
 */
export function decideActive(filtration: unknown, mode: unknown): boolean {
  if (filtration !== undefined) {
    if (typeof filtration === "boolean") return filtration;
    if (typeof filtration === "number") return filtration !== 0;
    if (typeof filtration === "string") {
      const u = filtration.toUpperCase();
      return u === "ON" || u === "TRUE" || u === "1";
    }
    return false;
  }
  if (mode !== undefined) {
    if (typeof mode === "string") return mode.toUpperCase() !== "OFF";
    if (typeof mode === "number") return mode !== 0;
    return true;
  }
  return true;
}

/**
 * The rule itself: given the inputs and prior state,
 * return the new state and the effective value to expose.
 */
export function evaluateEffectiveWaterTemperature(args: {
  water: number | null;
  /** When the probe last spoke; null when unknown, taken as now. */
  waterAt?: number | null;
  filtration: unknown;
  /** Since when the filtration pump is in its present state. */
  filtrationSince?: number | null;
  mode: unknown;
  prior: { lastActiveValue: number | null; lastActiveTs: number | null };
  now: number;
}): {
  effective: number | null;
  next: { lastActiveValue: number | null; lastActiveTs: number | null };
} {
  const { water, filtration, mode, prior, now } = args;
  // The probe's clock and Sowel's may differ: a reading is never in the future.
  const at = Math.min(args.waterAt ?? now, now);
  const inFlowingWater = decideActive(filtration, mode) && at >= (args.filtrationSince ?? at);
  const next =
    water !== null && inFlowingWater ? { lastActiveValue: water, lastActiveTs: at } : prior;
  const fresh = next.lastActiveTs !== null && now - next.lastActiveTs < FRESHNESS_WINDOW_MS;
  return { effective: fresh ? next.lastActiveValue : null, next };
}

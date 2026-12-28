/**
 * Spec 258: the one verdict on the home battery's power, for every reader.
 *
 * It checks the battery against the other meters at each report of the battery
 * and of the grid meter, and gives the verdict to the equipment manager, which
 * puts it on the battery's power binding. The arbiter, the stored energy, the
 * API and the screens then read it with `readHomeBattery`. It needs neither the
 * arbiter nor a timer, and reads nothing in a house without a battery.
 */
import type { EventBus } from "../core/event-bus.js";
import type { Logger } from "../core/logger.js";
import type { SettingsManager } from "../core/settings-manager.js";
import type { EquipmentManager } from "../equipments/equipment-manager.js";
import { countsLocalProduction } from "../equipments/metering.js";
import {
  HOME_BATTERY_OFFLINE_GRACE_MS,
  HOME_BATTERY_POWER_CATEGORY,
  readHomeBattery,
} from "../shared/home-battery-contract.js";
import {
  BUDGET_LEARNING_MS,
  classifyPowerReading,
  livePowerBindingOf,
  parseReadingTime,
} from "../shared/reading-freshness.js";
import type { DataBindingWithValue, EngineEvent, Equipment } from "../shared/types.js";
import { BatteryPlausibility, isImpossibleBatteryPower } from "./battery-plausibility.js";
import { findArbiterMeter, findHomeBattery } from "./household-inputs.js";

const ARBITER_SETTINGS = "energy.arbiter.";
/** Past this a grid reading judges nothing, unless `staleAfterS` says otherwise. */
const GRID_STALE_S = 300;
/** Past this a load's last draw no longer says that it runs. */
const LOAD_FRESH_MS = 120_000;

interface SolarMeter {
  equipment: Equipment;
  /** Panels behind a submeter (spec 195), which shows them as a negative draw. */
  behindSubmeter: boolean;
}

export class HomeBatteryWatch {
  private readonly logger: Logger;
  private battery: { id: string; inverted: boolean; alias: string | null } | null = null;
  private plausibility = new BatteryPlausibility();
  /** Which of the battery's readings come from an offline device. */
  private offline = "";
  private gridMeter: { id: string; alias: string } | null = null;
  private grid: { watts: number; at: number } | null = null;
  private solarMeters: SolarMeter[] = [];
  /** The flexible loads: what their power is called, and their last draw. */
  private loads = new Map<string, { alias: string; watts: number; at: number }>();
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly eventBus: EventBus,
    private readonly settings: SettingsManager,
    private readonly equipments: EquipmentManager,
    logger: Logger,
  ) {
    this.logger = logger.child({ module: "home-battery-watch" });
  }

  /** Before the readers of the verdict: they then read it at the same report. */
  start(): void {
    this.resolve();
    this.unsubscribe = this.eventBus.on((event) => {
      try {
        this.onEvent(event);
      } catch (err) {
        this.logger.error({ err }, "Error in home battery watch event handler");
      }
    });
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private onEvent(event: EngineEvent): void {
    if (event.type === "equipment.created" || event.type === "equipment.updated") {
      if (this.battery || event.equipment.type === "home_battery") this.resolve();
      return;
    }
    if (!this.battery) return;
    if (event.type === "equipment.data.changed") {
      const { equipmentId, alias, value } = event;
      if (equipmentId === this.gridMeter?.id && alias === this.gridMeter.alias) {
        if (typeof value !== "number" || !Number.isFinite(value)) return;
        this.grid = { watts: value, at: Date.now() };
        this.check();
      } else if (equipmentId === this.battery.id && alias === this.battery.alias) {
        this.check();
      } else {
        const load = this.loads.get(equipmentId);
        if (alias !== load?.alias || typeof value !== "number" || !Number.isFinite(value)) return;
        load.watts = value;
        load.at = Date.now();
      }
    } else if (event.type === "device.status_changed") {
      const offline = offlineReadings(this.equipments.getDataBindingsWithValues(this.battery.id));
      if (offline === this.offline) return;
      this.offline = offline;
      this.announce(this.battery.id);
    } else if (event.type === "equipment.removed") {
      this.resolve();
    } else if (event.type === "settings.changed") {
      if (event.keys.some((k) => k.startsWith(ARBITER_SETTINGS))) this.resolve();
    }
  }

  /** The battery and the meters that judge it. Another battery, or another direction: no verdict. */
  private resolve(): void {
    const all = this.equipments.getAll();
    const found = findHomeBattery(all);
    const inverted = found?.invertDirection === true;
    if (found?.id !== this.battery?.id || inverted !== (this.battery?.inverted ?? false)) {
      this.plausibility = new BatteryPlausibility();
      this.equipments.setContradictedHomeBattery(null);
    }
    if (!found) {
      this.battery = null;
      return;
    }
    const bindings = this.equipments.getDataBindingsWithValues(found.id);
    const power = bindings.find((b) => b.category === HOME_BATTERY_POWER_CATEGORY);
    this.battery = { id: found.id, inverted, alias: power?.alias ?? null };
    this.offline = offlineReadings(bindings);

    const meter = findArbiterMeter(this.equipments, this.settings);
    if (meter?.id !== this.gridMeter?.id) this.grid = null;
    this.gridMeter = meter && {
      id: meter.id,
      alias: this.powerOf(meter.id)?.alias ?? "power",
    };
    this.solarMeters = all.flatMap((equipment): SolarMeter[] => {
      if (!equipment.enabled) return [];
      if (equipment.type === "energy_production_meter")
        return [{ equipment, behindSubmeter: false }];
      return equipment.localProduction &&
        countsLocalProduction(equipment, this.equipments.getDataBindingsWithValues(equipment.id))
        ? [{ equipment, behindSubmeter: true }]
        : [];
    });
    const known = this.loads;
    this.loads = new Map(
      all.flatMap(({ id, energyProfile }) => {
        const alias = energyProfile && this.powerOf(id)?.alias;
        return alias ? [[id, { watts: 0, at: 0, ...known.get(id), alias }] as const] : [];
      }),
    );
  }

  private check(): void {
    if (!this.battery) return;
    const { id } = this.battery;
    const now = Date.now();
    const { powerW, reportedAt, changedAt, fresh, contradicted } = readHomeBattery(
      { dataBindings: this.equipments.getDataBindingsWithValues(id) },
      now,
      HOME_BATTERY_OFFLINE_GRACE_MS,
    );
    const staleAfterS = Number(this.settings.get(`${ARBITER_SETTINGS}staleAfterS`) ?? NaN);
    const gridStaleMs = (Number.isFinite(staleAfterS) ? staleAfterS : GRID_STALE_S) * 1000;
    const { grid } = this;
    // A refused power is judged too: that is how it is trusted again.
    if (
      !(fresh || contradicted) ||
      powerW === null ||
      reportedAt === null ||
      !grid ||
      now - grid.at > gridStaleMs
    ) {
      this.plausibility.pause();
      return;
    }
    const solar = this.solarReading(now);
    const readings = {
      batteryW: powerW,
      gridW: grid.watts,
      solarW: solar?.watts ?? null,
      loadW: this.largestDraw(now),
      unchangedMs: changedAt === null ? null : now - changedAt,
    };
    const changed = this.plausibility.update(isImpossibleBatteryPower(readings), {
      now,
      oldestReportAt: Math.min(reportedAt, grid.at, solar?.reportedAt ?? Infinity),
      changedAt,
    });
    if (!changed) return;
    const { refused } = this.plausibility;
    const context = { equipmentId: id, ...readings };
    if (refused) {
      this.logger.warn(context, "Home battery power contradicts the other meters, ignored");
    } else {
      this.logger.info(context, "Home battery power agrees with the other meters again");
    }
    this.equipments.setContradictedHomeBattery(refused ? id : null);
    this.announce(id);
  }

  private announce(equipmentId: string): void {
    this.eventBus.emit({ type: "equipment.home_battery.changed", equipmentId });
  }

  private powerOf(id: string): DataBindingWithValue | undefined {
    return livePowerBindingOf(this.equipments.getDataBindingsWithValues(id));
  }

  /**
   * The sun as the meters read it now, or null when one of them does not: silent,
   * or stuck on one value for an hour, as when a battery and its panels go through
   * the same maker's cloud.
   */
  private solarReading(now: number): { watts: number; reportedAt: number } | null {
    let watts = 0;
    let oldest = Infinity;
    for (const { equipment, behindSubmeter } of this.solarMeters) {
      const power = this.powerOf(equipment.id);
      const reportedAt = parseReadingTime(power?.lastUpdated);
      const verdict = classifyPowerReading({
        status: "online", // an offline meter is given its freshness budget
        value: power?.value,
        lastUpdated: power?.lastUpdated,
        lastChanged: power?.lastChanged,
        equipmentType: equipment.type,
        budgetMs: power?.freshnessBudgetMs ?? BUDGET_LEARNING_MS,
        now,
      });
      if (verdict !== "current" || reportedAt === null) return null;
      const value = power?.value as number;
      watts += behindSubmeter ? Math.max(0, -value) : value;
      oldest = Math.min(oldest, reportedAt);
    }
    return oldest === Infinity ? null : { watts, reportedAt: oldest };
  }

  /** One load only: two flexible loads may share a meter. */
  private largestDraw(now: number): number {
    let max = 0;
    for (const { watts, at } of this.loads.values()) {
      if (now - at <= LOAD_FRESH_MS) max = Math.max(max, watts);
    }
    return max;
  }
}

function offlineReadings(bindings: readonly DataBindingWithValue[]): string {
  return bindings
    .filter((b) => b.deviceOffline)
    .map((b) => b.id)
    .join();
}

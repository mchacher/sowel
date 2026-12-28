/**
 * Spec 258: the one verdict on the home battery's power, for every reader.
 *
 * It checks the battery against the other meters at each report of the battery
 * and of the grid meter, and gives the verdict to the equipment manager, which
 * puts it on the battery's power binding. The arbiter, the stored energy, the
 * API and the screens then read it with `readHomeBattery`. It needs neither the
 * arbiter nor a timer, and reads nothing in a house without a battery.
 *
 * A power counts until it is proved false. With panels that cannot be read there
 * is no proof, only a doubt, which stops the arbiter alone: a load it starts by
 * mistake empties the battery, while energy left out is lost for good.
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
import {
  BatteryPlausibility,
  isFrozenBatteryPower,
  isImpossibleBatteryPower,
  NIGHT_SOLAR_W,
} from "./battery-plausibility.js";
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
  private battery: { id: string; alias: string | null } | null = null;
  /** What the verdict is about: the battery's power and the meters that judge it. */
  private judged = "";
  private proof = new BatteryPlausibility();
  private doubt = new BatteryPlausibility();
  /** Which of the battery's readings come from an offline device. */
  private offline = "";
  private gridMeter: { id: string; alias: string | null } | null = null;
  private solarMeters: SolarMeter[] = [];
  private flexibleLoads: string[] = [];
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
      const reports = (of: { id: string; alias: string | null } | null) =>
        event.equipmentId === of?.id && event.alias === of.alias;
      if (reports(this.battery) || reports(this.gridMeter)) this.check();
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

  /** The battery and the meters that judge it. */
  private resolve(): void {
    const all = this.equipments.getAll();
    const found = findHomeBattery(all);
    if (!found) {
      this.battery = null;
      this.judge("");
      return;
    }
    const bindings = this.equipments.getDataBindingsWithValues(found.id);
    const power = bindings.find((b) => b.category === HOME_BATTERY_POWER_CATEGORY);
    this.battery = { id: found.id, alias: power?.alias ?? null };
    this.offline = offlineReadings(bindings);
    const meter = findArbiterMeter(this.equipments, this.settings);
    this.gridMeter = meter && { id: meter.id, alias: this.powerOf(meter.id)?.alias ?? null };
    this.solarMeters = all.flatMap((equipment): SolarMeter[] => {
      if (!equipment.enabled) return [];
      if (equipment.type === "energy_production_meter")
        return [{ equipment, behindSubmeter: false }];
      return equipment.localProduction &&
        countsLocalProduction(equipment, this.equipments.getDataBindingsWithValues(equipment.id))
        ? [{ equipment, behindSubmeter: true }]
        : [];
    });
    this.flexibleLoads = all.filter((e) => e.energyProfile).map((e) => e.id);
    const meters = [meter?.id, ...this.solarMeters.map((m) => m.equipment.id)];
    this.judge(
      [
        found.id,
        found.invertDirection,
        power?.id,
        power?.deviceDataId,
        ...meters.map((id) => id && `${id}:${this.powerOf(id)?.deviceDataId}`),
      ].join("|"),
    );
  }

  /** A verdict on another power, or given by other meters, says nothing of this one. */
  private judge(judged: string): void {
    if (judged === this.judged) return;
    this.judged = judged;
    const { refused } = this.proof;
    this.proof = new BatteryPlausibility();
    this.doubt = new BatteryPlausibility();
    this.equipments.setHomeBatteryVerdict(this.battery?.id ?? "", {});
    if (refused && this.battery) this.announce(this.battery.id);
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
    const grid = this.gridMeter && this.drawOf(this.gridMeter.id);
    // A refused power is judged too: that is how it is trusted again. A silent grid
    // meter judges nothing: the verdict stands until it is heard again.
    if (
      !(fresh || contradicted) ||
      powerW === null ||
      reportedAt === null ||
      !grid ||
      now - grid.at > gridStaleMs
    ) {
      this.proof.pause();
      this.doubt.pause();
      return;
    }
    const solar = this.solarReading(now);
    const unreadPanels = solar.watts === null && this.solarMeters.length > 0;
    const wasRefused = this.proof.refused;
    // Given while a meter of the panels was already stuck, a proof is worth nothing.
    if ((this.proof.refusedAt ?? 0) > solar.stuckSince) {
      this.proof = new BatteryPlausibility();
    }
    const readings = {
      batteryW: powerW,
      gridW: grid.watts,
      solarW: solar.watts,
      // By day it judges nothing, and each load costs a read.
      loadW: (solar.watts ?? 0) < NIGHT_SOLAR_W ? this.largestDraw(now) : 0,
      unchangedMs: changedAt === null ? null : now - changedAt,
    };
    const at = {
      now,
      oldestReportAt: Math.min(reportedAt, grid.at, solar.reportedAt),
      changedAt,
    };
    const impossible = !unreadPanels && isImpossibleBatteryPower(readings);
    this.proof.update(impossible, at);
    const doubtChanged = this.doubt.update(
      unreadPanels ? isFrozenBatteryPower(readings) : impossible,
      at,
    );
    const proofChanged = this.proof.refused !== wasRefused;
    if (!proofChanged && !doubtChanged) return;
    const verdict = { contradicted: this.proof.refused, suspect: this.doubt.refused };
    const context = { equipmentId: id, ...readings };
    if (verdict.contradicted) {
      this.logger.warn(context, "Home battery power contradicts the other meters, ignored");
    } else if (verdict.suspect) {
      this.logger.warn(context, "Home battery power frozen, panels unread: arbiter paused");
    } else {
      this.logger.info(context, "Home battery power agrees with the other meters again");
    }
    this.equipments.setHomeBatteryVerdict(id, verdict);
    if (proofChanged) this.announce(id);
  }

  private announce(equipmentId: string): void {
    this.eventBus.emit({ type: "equipment.home_battery.changed", equipmentId });
  }

  private powerOf(id: string): DataBindingWithValue | undefined {
    return livePowerBindingOf(this.equipments.getDataBindingsWithValues(id));
  }

  private drawOf(id: string): { watts: number; at: number } | null {
    const power = this.powerOf(id);
    const at = parseReadingTime(power?.lastUpdated);
    const watts = power?.value;
    if (typeof watts !== "number" || !Number.isFinite(watts) || at === null) return null;
    return { watts, at };
  }

  /**
   * The sun as the meters read it now. No watts when one of them does not: silent,
   * or stuck on one value for an hour, as when a battery and its panels go through
   * the same maker's cloud. None either without a production meter. A few constant
   * watts are an inverter's standby at night, a reading like 0 W.
   */
  private solarReading(now: number): {
    watts: number | null;
    reportedAt: number;
    stuckSince: number;
  } {
    let watts = 0;
    let oldest = Infinity;
    let stuckSince = Infinity;
    let allRead = this.solarMeters.length > 0;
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
      const value = power?.value as number;
      const stuck = verdict === "frozen" && Math.abs(value) >= NIGHT_SOLAR_W;
      if (stuck) stuckSince = Math.min(stuckSince, parseReadingTime(power?.lastChanged) ?? now);
      if (stuck || !["current", "frozen"].includes(verdict) || reportedAt === null) {
        allRead = false;
        continue;
      }
      watts += behindSubmeter ? Math.max(0, -value) : value;
      oldest = Math.min(oldest, reportedAt);
    }
    return allRead
      ? { watts, reportedAt: oldest, stuckSince }
      : { watts: null, reportedAt: Infinity, stuckSince };
  }

  /** One load only: two flexible loads may share a meter. */
  private largestDraw(now: number): number {
    let max = 0;
    for (const id of this.flexibleLoads) {
      const draw = this.drawOf(id);
      if (draw && now - draw.at <= LOAD_FRESH_MS) max = Math.max(max, draw.watts);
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

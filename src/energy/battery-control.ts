/**
 * Spec 273: Sowel gives the home battery its power, when its owner asks for it.
 *
 * It reads the grid meter and the battery, lets `SetpointPlanner` decide, and
 * sends. An order is worth 60 s for the plugin, so silence is always safe: in
 * doubt, this module asks for rest once and says nothing more.
 *
 * The delicate part is to count each watt once. The battery follows a setpoint
 * after 2 to 9 s, and the two meters report at different times: a balance made
 * of a grid reading older than the battery's last move would ask the same watts
 * twice. So a balance counts only once the battery holds what it was asked and
 * the grid was read after that.
 */
import type { EventBus } from "../core/event-bus.js";
import type { Logger } from "../core/logger.js";
import type { SettingsManager } from "../core/settings-manager.js";
import type { BatterySetpointSender, EquipmentManager } from "../equipments/equipment-manager.js";
import {
  HOME_BATTERY_CELL_CATEGORY,
  HOME_BATTERY_LEVEL_CATEGORY,
  HOME_BATTERY_POWER_CATEGORY,
  HOME_BATTERY_SETPOINT_CATEGORY,
  homeBatteryCells,
  readHomeBattery,
} from "../shared/home-battery-contract.js";
import { livePowerBindingOf, parseReadingTime } from "../shared/reading-freshness.js";
import type { EngineEvent, SettingInfo } from "../shared/types.js";
import { CellGuard } from "./battery-cells.js";
import { FullCharge, fullChargeDueAt, LEAST_CHARGE_W } from "./battery-full-charge.js";
import {
  DEAD_BAND_W,
  fullChargeLimits,
  MARGIN_W,
  powerLimits,
  SetpointPlanner,
  type PowerLimits,
  type SetpointReason,
} from "./battery-setpoint.js";
import { findArbiterMeter, findHomeBattery } from "./household-inputs.js";
import type { TariffClassifier } from "./tariff-classifier.js";

export const BATTERY_CONTROL_SETTINGS = "energy.batteryControl.";
export const DEFAULT_MIN_LEVEL = 10;
/** Spec 275: the lowest cell (V) of an iron phosphate battery that is nearly empty. */
export const DEFAULT_MIN_CELL_VOLTAGE = 3.1;
/** Under the month after which a battery starts one by itself. */
export const DEFAULT_FULL_CHARGE_DAYS = 14;
const FULL_CHARGE_CHOICES = "7|14|30|never";
/** Without off-peak hours, a full charge starts at 02:00 and has four hours. */
const NIGHT_HOURS = { from: 2, to: 6 };
/** Its dates, written by Sowel alone: the settings route refuses it. */
export const FULL_CHARGE_STATE_SETTING = `${BATTERY_CONTROL_SETTINGS}fullCharge`;
const MIN_CELL_VOLTAGE = { min: 2.9, max: 3.3 };
/** What enters a battery asked to rest, and for how long, before it is said. */
const SELF_CHARGE_W = 50;
export const SELF_CHARGE_MS = 60_000;

/** Also the least time between two setpoints: a battery drops one that comes sooner. */
export const TICK_MS = 2_000;
/** An order is worth 60 s for the plugin. */
export const RENEW_MS = 20_000;
/** Stricter than the budgets of spec 175, which suit loads that run for minutes. */
export const SILENT_MS = 60_000;
/** A battery that never reaches its setpoint (full, empty, restless) is taken as it is after this. */
const FOLLOW_MAX_MS = 12_000;
/**
 * A grid reading is dated when it arrives: some meters send it seconds late. Read
 * too soon after a charge moved, it would have the same watts asked twice, and the
 * charge swing for ever. A discharge rises slowly enough to do without.
 */
const CHARGE_SETTLE_MS = 5_000;
/** How long a setpoint takes to show, a lost one written again included. */
const READBACK_MS = 15_000;
/** Between what was asked and what is read back: a maker's rounding, an empty battery's trickle. */
const READBACK_W = 50;
export const OVERRIDE_WINDOW_MS = 10 * 60_000;
export const YIELD_MS = 5 * 60_000;
const MAX_OVERRIDES = 2;
export const ALARM_AFTER_MS = 10 * 60_000;
/** It must work this long before an incident is over: each new try starts well. */
export const HEALTHY_MS = 60_000;
/** After a refusal. The last delay stays. */
const RETRY_MS = [2_000, 5_000, 10_000, RENEW_MS];
/** A plugin that never answers: by then its order is worth nothing. */
const LOST_MS = 60_000;
/** Given since the last level read (Wh): beyond, the minimum level can no longer be kept. */
export const LEVEL_LOST_WH = 100;
/** A clock set back by less than this changes nothing here. */
const CLOCK_SLACK_MS = 1_000;
/** One failed write is a lost packet, not a state to show. */
const REFUSED_AFTER = 2;

const ALARM_ID = "battery-control";

export type BatteryControlFault =
  | "meter-silent"
  | "battery-silent"
  | "level-silent"
  | "contradicted"
  | "other-controller"
  | "refused";
/** `self-charge`: asked to rest, it takes from the grid by itself. It protects its cells: no fault. */
export type BatteryControlReason = SetpointReason | "self-charge" | BatteryControlFault;
/** What the house lacks. `reversed`: the plugin's sign was turned by hand, its setpoint may be too. */
export type BatteryControlMissing = "battery" | "order" | "level" | "meter" | "reversed";

export interface BatteryControlState {
  enabled: boolean;
  available: boolean;
  missing: BatteryControlMissing | null;
  /** Null while the option is off or something is missing. */
  reason: BatteryControlReason | null;
  /** What Sowel asks now, null when it asks nothing. */
  setpointW: number | null;
  limits: PowerLimits | null;
}

/** What `GET /energy/battery-control` gives: the state, and what the settings card needs. */
export interface BatteryControlView extends BatteryControlState {
  batteryId: string | null;
  settings: {
    maxDischargeW: number | null;
    maxChargeW: number | null;
    minLevel: number;
    /** V. Applied only when the battery gives its cells. */
    minCellVoltage: number;
    discharge: "always" | "peak";
    /** Days between two full charges, null for never. */
    fullChargeDays: number | null;
  };
  /** ISO dates. `dueAt` is null when it is due at once, or never. */
  fullCharge: {
    lastAt: string | null;
    dueAt: string | null;
    /** The last one was given up before 100 %. */
    missed: boolean;
  };
  /** The lowest and highest cell (V), null when the battery does not give them. */
  cells: { minV: number; maxV: number } | null;
  /** What the battery accepts (W, both positive), null without one. */
  accepts: { dischargeW: number; chargeW: number } | null;
  /** The tariff has peak and off-peak hours. */
  offPeakHours: boolean;
}

/** Below this a maximum would forbid every start. */
const MIN_POWER_W = 50;
const MAX_MIN_LEVEL = 90;

const WORDS: Record<BatteryControlFault, string> = {
  "meter-silent": "the grid meter gives no reading, or too rarely",
  "battery-silent": "the battery gives no reading, or too rarely",
  "level-silent": "the battery no longer gives its level",
  contradicted: "the battery's power contradicts the other meters",
  "other-controller": "something else commands the battery",
  refused: "the battery refuses its orders or does not answer",
};
const isFault = (reason: BatteryControlReason | null): reason is BatteryControlFault =>
  reason !== null && reason in WORDS;

interface House {
  batteryId: string;
  meterId: string;
  limits: { min?: number; max?: number };
  /** False for a battery declared before its plugin took orders. */
  bound: boolean;
  /** Its equipment has a cell's voltage. */
  cells: boolean;
}

interface Reading {
  watts: number;
  at: number;
}

/**
 * Whether a source reports often enough. One that comes back after a silence is
 * believed at its second reading: a meter that speaks every 65 s would otherwise
 * stop and start the battery for ever.
 */
class Pace {
  private last: number | null = null;
  private steady = true;

  isLive(at: number, now: number): boolean {
    if (at !== this.last) {
      this.steady = this.last === null || at - this.last <= SILENT_MS;
      this.last = at;
    }
    return this.steady && now - at <= SILENT_MS;
  }
}

/** What was asked of one battery, and how far it got. */
interface Asked {
  batteryId: string;
  watts: number;
  /** When the battery accepted it, or refused it. */
  at: number;
  accepted: boolean;
  /** The battery holds it since: a later grid reading makes a right balance. */
  followedAt: number | null;
}

export class BatteryControl {
  private readonly logger: Logger;
  private planner = new SetpointPlanner();
  private timer: ReturnType<typeof setInterval> | null = null;
  private unsubscribe: (() => void) | null = null;

  private ids: { batteryId: string | null; meterId: string | null } | null = null;
  private asked: Asked | null = null;
  private sending: { since: number } | null = null;
  private failures = 0;
  private notBefore = 0;

  private lastRunAt = 0;
  private pace = { grid: new Pace(), battery: new Pace() };
  /** Given since the level last came. */
  private readonly guard = new CellGuard();
  private readonly fullCharge: FullCharge;
  /** What the grid may give before the setpoint is lowered. */
  private importW = MARGIN_W;
  /** Since when it charges although it was asked to rest or to give. */
  private selfSince: number | null = null;
  private sinceLevel = { at: null as number | null, wh: 0 };
  private lastBattery: Reading | null = null;
  private lastGridAt = 0;
  /** What the battery may rightly say it holds, with the time each value was replaced. */
  private known: { watts: number; until: number }[] = [];
  /** Since when a value read back can be judged. */
  private knownSince = 0;
  private overrides: number[] = [];
  private yieldedUntil: number | null = null;

  private failed = false;
  private state: BatteryControlState = off(false, null);
  private faultSince: number | null = null;
  private healthySince: number | null = null;
  private alarmZone: string | null | undefined;

  constructor(
    private readonly eventBus: EventBus,
    private readonly settings: SettingsManager,
    private readonly equipments: EquipmentManager,
    private readonly tariff: TariffClassifier,
    private readonly send: BatterySetpointSender,
    private readonly subscribedKva: () => number | null,
    logger: Logger,
  ) {
    this.logger = logger.child({ module: "battery-control" });
    this.fullCharge = new FullCharge(settings.get(FULL_CHARGE_STATE_SETTING), (raw) =>
      settings.set(FULL_CHARGE_STATE_SETTING, raw),
    );
  }

  start(): void {
    this.unsubscribe = this.eventBus.on((event) => this.onEvent(event));
    this.timer = setInterval(() => this.run(), TICK_MS);
    this.timer.unref?.();
    this.run();
  }

  /** The battery's plugin puts it at rest: it stops right after, before all the others. */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  getState(): BatteryControlState {
    return this.state;
  }

  view(): BatteryControlView {
    const house = this.house();
    const found = typeof house !== "string";
    const enabled = this.setting("enabled") === "true";
    const missing = found ? null : house;
    const { lastAt, missedAt } = this.fullCharge.state;
    const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString());
    // Off, nothing runs that would keep the state up to date.
    const state = enabled ? { ...this.state, enabled } : off(false, missing);
    return {
      ...state,
      available: found,
      missing,
      batteryId: this.ids?.batteryId ?? null,
      settings: {
        maxDischargeW: this.number("maxDischargeW"),
        maxChargeW: this.number("maxChargeW"),
        minLevel: this.number("minLevel") ?? DEFAULT_MIN_LEVEL,
        minCellVoltage: this.minCellVoltage(),
        discharge: this.setting("discharge") === "peak" ? "peak" : "always",
        fullChargeDays: this.fullChargeDays(),
      },
      fullCharge: {
        lastAt: iso(lastAt),
        dueAt: iso(fullChargeDueAt(this.fullCharge.state, this.fullChargeDays())),
        missed: missedAt !== null,
      },
      cells: found ? this.cells(house) : null,
      accepts: found ? accepted(house) : null,
      offPeakHours: this.hasOffPeakHours(),
    };
  }

  /** The limits of one of its settings, by its full key: `PUT /settings` applies them. */
  settingInfo(key: string): SettingInfo | undefined {
    if (!key.startsWith(BATTERY_CONTROL_SETTINGS)) return undefined;
    const house = this.house();
    const accepts = typeof house === "string" ? null : accepted(house);
    const power = (most: number | undefined): SettingInfo => ({
      min: Math.min(MIN_POWER_W, most ?? MIN_POWER_W),
      max: most,
    });
    switch (key.slice(BATTERY_CONTROL_SETTINGS.length)) {
      case "enabled":
        return { pattern: accepts ? "true|false" : "false" };
      case "maxDischargeW":
        return power(accepts?.dischargeW);
      case "maxChargeW":
        return power(accepts?.chargeW);
      case "minLevel":
        return { min: 0, max: MAX_MIN_LEVEL };
      case "minCellVoltage":
        return MIN_CELL_VOLTAGE;
      case "discharge":
        return { pattern: "always|peak" };
      case "fullChargeDays":
        return { pattern: FULL_CHARGE_CHOICES };
      default:
        return undefined;
    }
  }

  /**
   * The first time it runs: the battery gets its order if it was declared before
   * its plugin took any, and its ceilings of today become the owner's. They can
   * be raised without notice in the maker's app; Sowel's then hold.
   */
  private settle(house: House): void {
    if (!house.bound) this.equipments.bindBatterySetpoint(house.batteryId);
    if (!house.cells) this.equipments.bindBatteryCells(house.batteryId);
    const { dischargeW, chargeW } = accepted(house);
    const first = Object.entries({ maxDischargeW: dischargeW, maxChargeW: chargeW }).filter(
      ([key, most]) => this.number(key) === null && most > 0,
    );
    for (const [key, most] of first) {
      this.settings.set(BATTERY_CONTROL_SETTINGS + key, String(most));
    }
  }

  private onEvent(event: EngineEvent): void {
    switch (event.type) {
      case "equipment.created":
      case "equipment.updated":
      case "equipment.removed":
        this.ids = null;
        return;
      case "settings.changed":
        this.ids = null;
        // The switch and the limits act at once, not at the next tick.
        if (event.keys.some((key) => key.startsWith(BATTERY_CONTROL_SETTINGS))) this.run();
        return;
      case "equipment.data.changed":
        // A load that stops must not wait for the next tick.
        if (this.state.reason !== null && event.equipmentId === this.ids?.meterId) this.run();
    }
  }

  private run(): void {
    try {
      this.evaluate(Date.now());
      this.failed = false;
    } catch (err) {
      if (!this.failed) this.logger.error({ err }, "Battery control failed");
      this.failed = true;
      // Nothing is sent any more: the plugin puts the battery at rest within 60 s.
      this.show({ ...off(true, null), reason: "refused" }, Date.now());
    }
  }

  private evaluate(now: number): void {
    if (now < this.lastRunAt - CLOCK_SLACK_MS) this.clockSetBack(now);
    const elapsedMs = Math.min(now - this.lastRunAt, SILENT_MS);
    this.lastRunAt = now;
    const enabled = this.setting("enabled") === "true";
    if (!enabled && !this.asked && !this.state.enabled) return;
    const house = this.house();
    const missing = typeof house === "string" ? house : null;
    if (this.asked && (typeof house === "string" || house.batteryId !== this.asked.batteryId)) {
      this.leave();
    }
    if (!enabled || typeof house === "string") {
      this.leave();
      this.pace = { grid: new Pace(), battery: new Pace() };
      this.show(off(enabled, missing), now);
      return;
    }
    this.settle(house);
    const limits = powerLimits(
      { maxDischargeW: this.number("maxDischargeW"), maxChargeW: this.number("maxChargeW") },
      house.limits,
    );
    const reason = this.regulate(house, limits, now, elapsedMs);
    const setpointW = isFault(reason) && reason !== "refused" ? null : (this.asked?.watts ?? null);
    this.show({ enabled, available: true, missing, reason, setpointW, limits }, now);
  }

  /** Every time kept here would be in the future, and block what waits for it. */
  private clockSetBack(now: number): void {
    this.logger.warn({}, "The clock was set back: battery control starts afresh");
    this.planner.forget();
    this.pace = { grid: new Pace(), battery: new Pace() };
    this.guard.restart();
    this.fullCharge.restart();
    this.selfSince = null;
    this.lastBattery = null;
    this.lastGridAt = 0;
    this.notBefore = 0;
    this.known = [];
    this.overrides = [];
    if (this.yieldedUntil !== null) this.yieldedUntil = now + YIELD_MS;
    if (this.sending) this.sending.since = now;
    if (this.asked) Object.assign(this.asked, { at: now, accepted: false, followedAt: null });
    if (this.faultSince !== null) this.faultSince = now;
    if (this.healthySince !== null) this.healthySince = now;
  }

  private regulate(
    house: House,
    limits: PowerLimits,
    now: number,
    elapsedMs: number,
  ): BatteryControlReason {
    const equipment = {
      dataBindings: this.equipments.getDataBindingsWithValues(house.batteryId),
    };
    const { powerW, level, reportedAt, contradicted } = readHomeBattery(equipment, now, SILENT_MS);
    const grid = this.gridReading(house.meterId);
    // Dated ahead of now, a reading comes from before the clock was set back.
    const isLive = (at: number | null, pace: Pace) =>
      at !== null && at <= now + CLOCK_SLACK_MS && pace.isLive(at, now);
    const batteryLive = isLive(reportedAt, this.pace.battery);
    const gridLive = isLive(grid?.at ?? null, this.pace.grid);
    const levelLost = this.isLevelLost(equipment.dataBindings, powerW ?? 0, elapsedMs);

    let fault: BatteryControlFault | null = null;
    if (powerW === null || level === null || !batteryLive) {
      fault = "battery-silent";
    } else if (contradicted) fault = "contradicted";
    else if (!gridLive) fault = "meter-silent";
    else if (this.isOverridden(equipment.dataBindings, now)) fault = "other-controller";
    if (fault) {
      this.planner.forget();
      this.fullCharge.restart();
      this.rest(house.batteryId, now);
      return fault;
    }

    this.follow({ watts: powerW!, at: reportedAt! }, now);
    const buying = this.isFullyCharging(powerW!, levelLost ? null : level, limits, now)
      ? fullChargeLimits(this.subscribedKva(), limits)
      : null;
    this.importW = buying?.gridW ?? MARGIN_W;
    this.observe(grid!, powerW!);
    const chargesItself = this.isChargingItself(powerW!, now);
    if (chargesItself && this.asked && this.asked.watts < 0) this.guard.stop(level);
    const cells = homeBatteryCells(equipment.dataBindings);
    const cellsW = this.guard.next(
      cells && { ...cells, powerW: powerW!, thresholdV: this.minCellVoltage() },
      level,
    );
    const { setpointW, reason } = this.planner.next({
      now,
      currentW: this.asked?.watts ?? 0,
      limits: buying?.limits ?? limits,
      level: level!,
      minLevel: this.number("minLevel") ?? DEFAULT_MIN_LEVEL,
      cellsW,
      gridW: buying?.gridW,
      offPeak: levelLost || (this.setting("discharge") === "peak" && this.isOffPeak(now)),
    });
    this.ask(house.batteryId, setpointW, now);
    if (this.isRefused(now)) return "refused";
    if (chargesItself) return "self-charge";
    // It may still charge: that is what brings back the level of some batteries.
    return levelLost && reason === "peak-only" ? "level-silent" : reason;
  }

  private isFullyCharging(
    powerW: number,
    level: number | null,
    { maxW }: PowerLimits,
    now: number,
  ): boolean {
    const { asked } = this;
    const buys = this.state.reason === "full-charge";
    // A new setpoint on its way says nothing: each one would start the wait afresh.
    if (!buys || asked?.accepted) this.fullCharge.watch(now, buys ? asked!.watts : 0, powerW);
    return this.fullCharge.isCharging({
      now,
      level,
      days: maxW >= LEAST_CHARGE_W ? this.fullChargeDays() : null,
      isCheap: this.hasOffPeakHours()
        ? (at) => this.isOffPeak(at)
        : (at) => {
            const hour = new Date(at).getHours();
            return hour >= NIGHT_HOURS.from && hour < NIGHT_HOURS.to;
          },
    });
  }

  /**
   * Nearly empty, a battery takes from the grid up to its maker's own minimum,
   * whatever it is asked. It must be said: the owner sees an import nobody wanted.
   */
  private isChargingItself(powerW: number, now: number): boolean {
    // Asked to give, only low cells tell it from another controller that charges it.
    const { accepted, watts } = this.asked ?? { accepted: false, watts: 0 };
    const own = accepted === true && (watts === 0 || (watts < 0 && this.guard.limits));
    if (!own || powerW <= SELF_CHARGE_W) this.selfSince = null;
    else this.selfSince ??= now;
    return this.selfSince !== null && now - this.selfSince >= SELF_CHARGE_MS;
  }

  /**
   * The level alone may stop coming: the last one would stand while the battery
   * empties. Counted in energy, not in time: at rest a level has no reason to move.
   */
  private isLevelLost(
    bindings: readonly { category: string; lastUpdated: string | null }[],
    powerW: number,
    elapsedMs: number,
  ): boolean {
    const level = bindings.find((b) => b.category === HOME_BATTERY_LEVEL_CATEGORY);
    const at = parseReadingTime(level?.lastUpdated);
    if (at !== this.sinceLevel.at) this.sinceLevel = { at, wh: 0 };
    this.sinceLevel.wh += (Math.max(0, -powerW) * elapsedMs) / 3_600_000;
    return this.sinceLevel.wh > LEVEL_LOST_WH;
  }

  // ── Counting each watt once ─────────────────────────────────

  /** Whether the battery now holds what it was asked. */
  private follow(battery: Reading, now: number): void {
    const previous = this.lastBattery;
    if (previous && battery.at <= previous.at) return;
    this.lastBattery = battery;
    const { asked } = this;
    if (!asked || asked.followedAt !== null || !asked.accepted) return;
    const since = battery.at - asked.at;
    const near =
      Math.abs(battery.watts - asked.watts) <= Math.max(20, Math.abs(asked.watts) * 0.04);
    if (near || since >= FOLLOW_MAX_MS) asked.followedAt = Math.min(battery.at, now);
  }

  private observe(grid: Reading, batteryW: number): void {
    if (grid.at <= this.lastGridAt) return;
    const { asked } = this;
    const settleMs = asked && asked.watts > 0 ? CHARGE_SETTLE_MS : 0;
    if (!asked || (asked.followedAt !== null && grid.at >= asked.followedAt + settleMs)) {
      this.lastGridAt = grid.at;
      this.planner.observe(grid.at, heldPower(asked, batteryW) - grid.watts);
      return;
    }
    // On its way: the battery gives at most the larger of what it showed and what
    // it was asked. If even that is too much, the load is gone: no need to wait.
    if (asked.watts === 0) return;
    const most =
      asked.watts < 0 ? Math.min(batteryW, asked.watts) : Math.max(batteryW, asked.watts);
    const balance = most - grid.watts;
    const excess = (asked.watts - (balance + this.importW)) * Math.sign(asked.watts);
    if (excess >= DEAD_BAND_W) {
      this.lastGridAt = grid.at;
      this.planner.observe(grid.at, balance);
    }
  }

  // ── Asking ──────────────────────────────────────────────────

  private ask(batteryId: string, watts: number, now: number): void {
    const { asked } = this;
    const same = asked?.accepted === true && asked.watts === watts;
    if (same && now - asked.at < RENEW_MS) return;
    // One at a time: the next tick computes a newer value anyway.
    if (this.sending && now - this.sending.since > LOST_MS) {
      this.sending = null;
      this.failures = Math.max(this.failures + 1, REFUSED_AFTER);
    }
    if (this.sending || now < this.notBefore) return;
    const next: Asked = same
      ? asked
      : { batteryId, watts, at: now, accepted: false, followedAt: null };
    if (!same) this.remember(watts, now);
    this.asked = next;
    const sending = { since: now };
    this.sending = sending;
    this.logger.debug({ equipmentId: batteryId, watts }, "Battery setpoint sent");
    this.send(batteryId, watts).then(
      () => this.answered(next, sending, null),
      (err: unknown) => this.answered(next, sending, err),
    );
  }

  private answered(asked: Asked, sending: { since: number }, err: unknown): void {
    if (this.sending !== sending) return;
    const now = Date.now();
    this.sending = null;
    asked.at = now;
    asked.accepted = err === null;
    if (err === null) {
      // What it held during the failures may be anything Sowel tried.
      if (this.failures > 0) this.knownSince = now;
      this.failures = 0;
      this.notBefore = now + TICK_MS;
      return;
    }
    // It may have been received all the same: what the battery does is unknown.
    asked.followedAt = null;
    this.notBefore = now + RETRY_MS[Math.min(this.failures, RETRY_MS.length - 1)];
    this.failures += 1;
    if (this.failures === REFUSED_AFTER) {
      this.logger.warn({ err, equipmentId: asked.batteryId }, "The battery takes no setpoint");
    }
  }

  private isRefused(now: number): boolean {
    return (
      this.failures >= REFUSED_AFTER ||
      (this.sending !== null && now - this.sending.since > READBACK_MS)
    );
  }

  /** Asked until the battery accepts it, then nothing more: its plugin ends the lease. */
  private rest(batteryId: string, now: number): void {
    if (this.asked?.watts === 0 && this.asked.accepted) return;
    this.ask(batteryId, 0, now);
  }

  /** The option went off, or the battery went: one rest, tried once. */
  private leave(): void {
    const { asked } = this;
    if (!asked) return;
    this.asked = null;
    this.planner = new SetpointPlanner();
    this.known = [];
    this.overrides = [];
    this.yieldedUntil = null;
    this.guard.forget();
    this.fullCharge.restart();
    this.selfSince = null;
    this.failures = 0;
    if (asked.watts === 0 && asked.accepted) return;
    if (!this.equipments.getById(asked.batteryId)) return;
    this.send(asked.batteryId, 0).catch((err: unknown) => {
      this.logger.warn(
        { err },
        "Could not put the battery at rest: its plugin does it within 60 s",
      );
    });
  }

  // ── Something else commands it ──────────────────────────────

  private remember(watts: number, now: number): void {
    if (this.known.length === 0) this.knownSince = now;
    const replaced = this.known.at(-1);
    if (replaced) replaced.until = now;
    this.known = this.known.filter((k) => now - k.until <= READBACK_MS || k === replaced);
    this.known.push({ watts, until: Infinity });
  }

  /**
   * It holds a power Sowel did not ask. The first time, Sowel asks again; the
   * second within ten minutes, it lets go for five: two controllers taking the
   * battery back in turn would make its power jump for ever.
   */
  private isOverridden(
    bindings: readonly { category: string; value: unknown; lastUpdated: string | null }[],
    now: number,
  ): boolean {
    if (this.yieldedUntil !== null) {
      if (now < this.yieldedUntil) return true;
      // Tried again from nothing: what the battery holds now is somebody else's.
      this.yieldedUntil = null;
      this.known = [];
      this.asked = null;
    }
    const held = bindings.find((b) => b.category === HOME_BATTERY_SETPOINT_CATEGORY);
    const at = parseReadingTime(held?.lastUpdated);
    const { asked } = this;
    if (!asked?.accepted || typeof held?.value !== "number" || at === null) return false;
    const watts = held.value;
    const settled = at - this.knownSince >= READBACK_MS;
    const ours = this.known.some(
      (k) => at - k.until <= READBACK_MS && Math.abs(k.watts - watts) <= READBACK_W,
    );
    if (!settled || ours) return false;

    this.overrides = [...this.overrides.filter((t) => now - t < OVERRIDE_WINDOW_MS), now];
    this.logger.warn(
      { equipmentId: asked.batteryId, asked: asked.watts, held: watts },
      "The battery holds a power Sowel did not ask",
    );
    asked.accepted = false; // Asked again, and given the time to show.
    this.knownSince = now;
    if (this.overrides.length < MAX_OVERRIDES) return false;
    this.yieldedUntil = now + YIELD_MS;
    return true;
  }

  // ── The house ───────────────────────────────────────────────

  private house(): House | BatteryControlMissing {
    this.ids ??= {
      batteryId: findHomeBattery(this.equipments.getAll())?.id ?? null,
      meterId: findArbiterMeter(this.equipments, this.settings)?.id ?? null,
    };
    const { batteryId, meterId } = this.ids;
    const battery = batteryId === null ? null : this.equipments.getById(batteryId);
    if (!battery) return "battery";
    const order = this.equipments.batterySetpointOrder(battery.id);
    if (!order) return "order";
    const bindings = this.equipments.getDataBindingsWithValues(battery.id);
    if (!bindings.some((b) => b.category === "battery_level")) return "level";
    if (meterId === null) return "meter";
    // A meter mounted the other way round says nothing of the battery's own signs.
    const power = bindings.find((b) => b.category === HOME_BATTERY_POWER_CATEGORY);
    if (battery.invertDirection && power?.deviceId === order.deviceId) return "reversed";
    const { min, max, bound } = order;
    const cells = bindings.some((b) => b.category === HOME_BATTERY_CELL_CATEGORY);
    return { batteryId: battery.id, meterId, limits: { min, max }, bound, cells };
  }

  private cells({ batteryId }: House): BatteryControlView["cells"] {
    const found = homeBatteryCells(this.equipments.getDataBindingsWithValues(batteryId));
    return found && { minV: found.minV, maxV: found.maxV };
  }

  private gridReading(meterId: string): Reading | null {
    const power = livePowerBindingOf(this.equipments.getDataBindingsWithValues(meterId));
    const at = parseReadingTime(power?.lastUpdated);
    const watts = power?.value;
    if (typeof watts !== "number" || !Number.isFinite(watts) || at === null) return null;
    return { watts, at };
  }

  /** Without peak and off-peak hours, every hour is a peak one. */
  private isOffPeak(now: number): boolean {
    return this.tariff.classify(1, Math.floor(now / 1000), 60).hc > 0;
  }

  private hasOffPeakHours(): boolean {
    const config = this.tariff.getConfig();
    const schedules = [...(config?.schedules ?? []), ...(config?.summer?.schedules ?? [])];
    return schedules.some((day) => day.slots.some((slot) => slot.tariff === "hc"));
  }

  private setting(key: string): string | undefined {
    return this.settings.get(BATTERY_CONTROL_SETTINGS + key);
  }

  private minCellVoltage(): number {
    return this.number("minCellVoltage") ?? DEFAULT_MIN_CELL_VOLTAGE;
  }

  private fullChargeDays(): number | null {
    if (this.setting("fullChargeDays") === "never") return null;
    const days = this.number("fullChargeDays");
    return days !== null && days >= 1 ? days : DEFAULT_FULL_CHARGE_DAYS;
  }

  private number(key: string): number | null {
    const raw = this.setting(key)?.trim();
    const value = raw === undefined || raw === "" ? NaN : Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  // ── What is shown ───────────────────────────────────────────

  private show(state: BatteryControlState, now: number): void {
    const before = this.state;
    this.state = state;
    if (before.reason !== state.reason || before.enabled !== state.enabled) {
      this.logger.info(
        { enabled: state.enabled, missing: state.missing, reason: state.reason },
        "Battery control changed",
      );
      this.eventBus.emit({ type: "energy.battery_control.changed", reason: state.reason });
    }
    this.watchFault(state.reason, now);
  }

  private watchFault(reason: BatteryControlReason | null, now: number): void {
    if (isFault(reason)) {
      this.healthySince = null;
      this.faultSince ??= now;
      if (this.alarmZone !== undefined || now - this.faultSince < ALARM_AFTER_MS) return;
      const { batteryId } = this.ids ?? {};
      this.alarmZone = (batteryId && this.equipments.getById(batteryId)?.zoneId) || null;
      this.eventBus.emit({
        type: "system.alarm.raised",
        alarmId: ALARM_ID,
        level: "warning",
        source: ALARM_ID,
        message: `Sowel no longer runs the home battery: ${WORDS[reason]}`,
        messageKey: "alarms.batteryControl",
        zoneId: this.alarmZone,
      });
      return;
    }
    if (this.faultSince === null) return;
    this.healthySince ??= now;
    // Given back after five minutes, the battery works until the other one comes again.
    const contested = this.overrides.some((t) => now - t < OVERRIDE_WINDOW_MS);
    if (reason !== null && (contested || now - this.healthySince < HEALTHY_MS)) return;
    this.faultSince = null;
    this.healthySince = null;
    if (this.alarmZone === undefined) return;
    this.eventBus.emit({
      type: "system.alarm.resolved",
      alarmId: ALARM_ID,
      source: ALARM_ID,
      message:
        reason === null
          ? "Sowel no longer has to run the home battery"
          : "Sowel runs the home battery again",
      zoneId: this.alarmZone,
    });
    this.alarmZone = undefined;
  }
}

function accepted({ limits }: House): { dischargeW: number; chargeW: number } {
  const { minW, maxW } = powerLimits({ maxDischargeW: null, maxChargeW: null }, limits);
  return { dischargeW: 0 - minW, chargeW: maxW };
}

/**
 * The power that answers the setpoint. A reading a little off, or stronger than
 * asked (a load on the battery's backup socket), would leave the same error on
 * the grid for ever: what was asked is what the grid sees. A weaker one is a
 * battery that is full, empty or limited, and it is the truth.
 */
function heldPower(asked: Asked | null, batteryW: number): number {
  if (!asked || asked.watts === 0) return batteryW;
  const reached = batteryW * Math.sign(asked.watts) >= Math.abs(asked.watts) * 0.9;
  return reached ? asked.watts : batteryW;
}

function off(enabled: boolean, missing: BatteryControlMissing | null): BatteryControlState {
  return {
    enabled,
    available: missing === null,
    missing,
    reason: null,
    setpointW: null,
    limits: null,
  };
}

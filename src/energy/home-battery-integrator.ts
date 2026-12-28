import { Point } from "../core/influx-client.js";
import type { EventBus } from "../core/event-bus.js";
import type { InfluxClient } from "../core/influx-client.js";
import type { Logger } from "../core/logger.js";
import type { EquipmentManager } from "../equipments/equipment-manager.js";
import {
  HOME_BATTERY_OFFLINE_GRACE_MS,
  HOME_BATTERY_POWER_CATEGORY,
  HOME_BATTERY_SERIES,
  homeBatteryWatts,
  isHomeBatteryReadingFresh,
  readHomeBattery,
} from "../shared/home-battery-contract.js";
import { BUDGET_LEARNING_MS } from "../shared/reading-freshness.js";
import { findHomeBattery } from "./household-inputs.js";
import { splitTrapezoidWh } from "./power-submeter-integrator.js";

const MINUTE_MS = 60_000;
/** How often ended minutes are looked for. */
export const TICK_MS = 10_000;
/**
 * How long a minute waits for the reading that follows it. Past that, the last
 * reading is held to its end.
 */
export const WAIT_FOR_READING_MS = 30_000;
/**
 * With a battery, whoever pairs a minute with its delta closes it this long
 * after its end. More than the wait and one tick, so the delta counts in its
 * own minute.
 */
export const BATTERY_CLOSE_DELAY_S = 60;
/** No tick for this long, or time gone back as much: the clock was set or the machine slept. */
const CLOCK_JUMP_MS = 30 * MINUTE_MS;

/** The battery being integrated, and what its power binding says of itself. */
interface TrackedBattery {
  id: string;
  zoneId: string;
  /** Whether its meter reads the other way round. */
  inverted: boolean;
  alias: string | null;
  budgetMs: number;
  /** Its last reading was refused: said once, until a good one comes. */
  refused: boolean;
  /** The other meters contradict its power: nothing is counted. */
  contradicted: boolean;
}

/** One minute: energy in and out (Wh), and how much of it was measured. */
interface MinuteEnergy {
  charged: number;
  discharged: number;
  coveredMs: number;
}

/** Up to where the power is integrated, and the watts at that moment. */
interface Baseline {
  atMs: number;
  watts: number;
  /** When the battery last spoke: a held reading does not get younger. */
  reportedAtMs: number;
}

/**
 * Spec 258: the energy in and out of the home battery, from its power.
 *
 * The only author of `charged` and `discharged`. Power is taken as linear
 * between two readings, cut at each minute and at each change of sign, so a
 * minute holds exactly its own energy. A battery that reports on change only
 * has its last reading held to the end of the minute.
 *
 * A silent battery (`isHomeBatteryReadingFresh`) is held until its freshness
 * budget runs out, then nothing is invented: its minutes have no point. Offline,
 * that budget is two minutes at most, as in the surplus arbiter. A power that the
 * other meters contradict counts as no reading at all.
 *
 * The state is in memory only: a restart loses less than a minute.
 */
export class HomeBatteryIntegrator {
  private readonly logger: Logger;
  private battery: TrackedBattery | null = null;
  private baseline: Baseline | null = null;
  /** When the clock was last read, to notice that it jumped. */
  private lastClockMs = 0;
  /** Minutes not published yet, by start (epoch ms). */
  private readonly minutes = new Map<number, MinuteEnergy>();
  private unsubscribe: (() => void) | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly eventBus: EventBus,
    private readonly equipmentManager: EquipmentManager,
    private readonly influxClient: InfluxClient,
    logger: Logger,
  ) {
    this.logger = logger.child({ module: "home-battery-integrator" });
  }

  start(): void {
    this.lastClockMs = Date.now();
    this.refreshBattery();
    this.unsubscribe = this.eventBus.on((event) => {
      try {
        if (event.type === "equipment.data.changed") {
          if (event.equipmentId !== this.battery?.id || event.alias !== this.battery.alias) return;
          this.onReading(event.value);
        } else if (
          event.type === "equipment.created" ||
          event.type === "equipment.updated" ||
          event.type === "equipment.removed"
        ) {
          this.refreshBattery();
        } else if (
          event.type === "equipment.home_battery.changed" &&
          event.equipmentId === this.battery?.id
        ) {
          this.refreshBattery();
        }
      } catch (err) {
        this.logger.error({ err }, "Error in home battery integrator event handler");
      }
    });
    this.timer = setInterval(() => {
      try {
        this.tick();
      } catch (err) {
        this.logger.error({ err }, "Error integrating the home battery");
      }
    }, TICK_MS);
    this.timer.unref?.();
    this.logger.info({ batteryId: this.battery?.id ?? null }, "Home battery integrator started");
  }

  /** Publishes what is pending, the open minute included. */
  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.finish();
  }

  // ── Which battery ───────────────────────────────────────────

  private refreshBattery(): void {
    const found = findHomeBattery(this.equipmentManager.getAll());
    if (found?.id !== this.battery?.id) {
      this.finish();
      this.battery = found && {
        id: found.id,
        zoneId: found.zoneId,
        inverted: found.invertDirection === true,
        alias: null,
        budgetMs: BUDGET_LEARNING_MS,
        refused: false,
        contradicted: false,
      };
    } else if (found && this.battery) {
      this.battery.zoneId = found.zoneId;
      const inverted = found.invertDirection === true;
      // The owner turned the direction: the last reading was the other way too.
      if (inverted !== this.battery.inverted && this.baseline)
        this.baseline = { ...this.baseline, watts: 0 - this.baseline.watts };
      this.battery.inverted = inverted;
    }
    this.refreshBinding();
  }

  /** Read the power binding again; start from its value when nothing is held. */
  private refreshBinding(): void {
    const battery = this.battery;
    if (!battery) return;
    const dataBindings = this.equipmentManager.getDataBindingsWithValues(battery.id);
    const now = Date.now();
    const { alias, powerW, reportedAt, offline, fresh } = readHomeBattery({ dataBindings }, now);
    const power = dataBindings.find((b) => b.category === HOME_BATTERY_POWER_CATEGORY);
    const budgetMs = power?.freshnessBudgetMs ?? BUDGET_LEARNING_MS;
    battery.alias = alias;
    battery.budgetMs = offline ? Math.min(budgetMs, HOME_BATTERY_OFFLINE_GRACE_MS) : budgetMs;
    battery.contradicted = power?.contradicted === true;
    if (battery.contradicted) this.baseline = null;
    if (this.baseline || !fresh || powerW === null) return;
    this.baseline = { atMs: now, watts: powerW, reportedAtMs: reportedAt ?? now };
  }

  // ── Integration ─────────────────────────────────────────────

  private onReading(value: unknown): void {
    const watts = homeBatteryWatts(value);
    if (watts === null) return this.refuse(value);
    if (this.battery?.contradicted) return;
    if (this.battery) this.battery.refused = false;
    const now = this.readClock();
    const from = this.baseline;
    if (from && this.isFresh(from, now)) this.integrate(from, now, watts);
    else this.hold(now);
    this.baseline = { atMs: now, watts, reportedAtMs: now };
    this.publishEnded(now);
  }

  /** As if it had not arrived: the last good reading is held, within its budget. */
  private refuse(value: unknown): void {
    if (typeof value !== "number" || !this.battery || this.battery.refused) return;
    this.battery.refused = true;
    this.logger.warn({ batteryId: this.battery.id, value }, "Home battery power refused");
  }

  /** The time now. After a jump, nobody knows what the battery did: start again. */
  private readClock(): number {
    const now = Date.now();
    if (Math.abs(now - this.lastClockMs) > CLOCK_JUMP_MS) this.baseline = null;
    this.lastClockMs = now;
    return now;
  }

  private tick(): void {
    const now = this.readClock();
    if (!this.battery) return;
    const lastEnd = Math.floor((now - WAIT_FOR_READING_MS) / MINUTE_MS) * MINUTE_MS;
    if (this.baseline && this.baseline.atMs >= lastEnd) return;
    this.refreshBinding();
    this.hold(lastEnd);
    this.publishEnded(lastEnd);
  }

  private isFresh(from: Baseline, now: number): boolean {
    return isHomeBatteryReadingFresh({
      value: from.watts,
      reportedAt: from.reportedAtMs,
      budgetMs: this.battery?.budgetMs ?? BUDGET_LEARNING_MS,
      now,
    });
  }

  /** Carry the last reading on to `toMs`, or to the end of its budget. */
  private hold(toMs: number): void {
    const from = this.baseline;
    if (!from || toMs <= from.atMs) return;
    const fresh = this.isFresh(from, toMs);
    const until = fresh ? toMs : from.reportedAtMs + (this.battery?.budgetMs ?? BUDGET_LEARNING_MS);
    if (until > from.atMs) this.integrate(from, until, from.watts);
    if (fresh) {
      this.baseline = { ...from, atMs: toMs };
    } else {
      this.baseline = null;
      this.logger.debug({ batteryId: this.battery?.id }, "Home battery silent, nothing counted");
    }
  }

  /** Add the energy from the baseline to (`toMs`, `toW`), minute by minute. */
  private integrate(from: Baseline, toMs: number, toW: number): void {
    const span = toMs - from.atMs;
    let atMs = from.atMs;
    let watts = from.watts;
    while (atMs < toMs) {
      const minute = Math.floor(atMs / MINUTE_MS) * MINUTE_MS;
      const endMs = Math.min(toMs, minute + MINUTE_MS);
      const endW = from.watts + ((toW - from.watts) * (endMs - from.atMs)) / span;
      const { consumedWh, producedWh } = splitTrapezoidWh(watts, endW, (endMs - atMs) / 1000);
      const acc = this.minutes.get(minute) ?? { charged: 0, discharged: 0, coveredMs: 0 };
      acc.charged += consumedWh;
      acc.discharged += producedWh;
      acc.coveredMs += endMs - atMs;
      this.minutes.set(minute, acc);
      atMs = endMs;
      watts = endW;
    }
  }

  // ── Output ──────────────────────────────────────────────────

  /** Close the current battery: hold it to now and publish everything. */
  private finish(): void {
    if (!this.battery) return;
    this.hold(this.readClock());
    this.publishEnded(Number.MAX_SAFE_INTEGER);
    this.baseline = null;
  }

  /**
   * Publish the minutes over at `untilMs`, the moment up to which the power is
   * integrated: none of them can receive more.
   */
  private publishEnded(untilMs: number): void {
    const battery = this.battery;
    if (!battery) return;
    for (const [minute, energy] of this.minutes) {
      if (minute + MINUTE_MS > untilMs) continue;
      this.minutes.delete(minute);
      for (const alias of [HOME_BATTERY_SERIES.charged, HOME_BATTERY_SERIES.discharged]) {
        this.publish(battery, alias, energy[alias], minute / 1000, energy.coveredMs / 1000);
      }
    }
  }

  private publish(
    battery: TrackedBattery,
    alias: string,
    wh: number,
    minuteS: number,
    coveredS: number,
  ): void {
    if (this.influxClient.isConnected()) {
      this.influxClient.writePoint(
        new Point("equipment_data")
          .tag("equipmentId", battery.id)
          .tag("alias", alias)
          .tag("category", "energy")
          .tag("zoneId", battery.zoneId)
          .tag("type", "number")
          .floatField("value_number", wh)
          .timestamp(minuteS),
      );
    }
    this.eventBus.emit({
      type: "equipment.data.changed",
      equipmentId: battery.id,
      alias,
      value: wh,
      previous: null,
      sourceTimestamp: minuteS,
      derived: true,
      coveredS,
    });
  }
}

import { Point } from "../core/influx-client.js";
import type { EventBus } from "../core/event-bus.js";
import type { InfluxClient } from "../core/influx-client.js";
import type { Logger } from "../core/logger.js";
import type { EquipmentManager } from "../equipments/equipment-manager.js";
import {
  HOME_BATTERY_POWER_CATEGORY,
  HOME_BATTERY_SERIES,
  isHomeBatteryReadingFresh,
} from "../shared/home-battery-contract.js";
import { BUDGET_LEARNING_MS, parseReadingTime } from "../shared/reading-freshness.js";
import { findHomeBattery } from "./household-inputs.js";
import { splitTrapezoidWh } from "./power-submeter-integrator.js";

const MINUTE_MS = 60_000;
/** How often ended minutes are looked for. */
const TICK_MS = 10_000;
/**
 * How long a minute waits for the reading that follows it. Past that, the last
 * reading is held to its end. Shorter than the 60 s the household writer gives
 * a minute before closing it, so a delta always counts in its own minute.
 */
const WAIT_FOR_READING_MS = 30_000;

/** The battery being integrated, and what its power binding says of itself. */
interface TrackedBattery {
  id: string;
  zoneId: string;
  alias: string | null;
  budgetMs: number;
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
 * budget runs out, then nothing is invented: its minutes have no point.
 *
 * The state is in memory only: a restart loses less than a minute.
 */
export class HomeBatteryIntegrator {
  private readonly logger: Logger;
  private battery: TrackedBattery | null = null;
  private baseline: Baseline | null = null;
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
        alias: null,
        budgetMs: BUDGET_LEARNING_MS,
      };
    } else if (found && this.battery) {
      this.battery.zoneId = found.zoneId;
    }
    this.refreshBinding();
  }

  /** Read the power binding again; start from its value when nothing is held. */
  private refreshBinding(): void {
    const battery = this.battery;
    if (!battery) return;
    const binding = this.equipmentManager
      .getDataBindingsWithValues(battery.id)
      .find((b) => b.category === HOME_BATTERY_POWER_CATEGORY);
    battery.alias = binding?.alias ?? null;
    battery.budgetMs = binding?.freshnessBudgetMs ?? BUDGET_LEARNING_MS;
    if (this.baseline || !binding) return;
    const now = Date.now();
    const reportedAt = parseReadingTime(binding.lastUpdated);
    const { value } = binding;
    if (
      typeof value === "number" &&
      isHomeBatteryReadingFresh({
        value,
        reportedAt,
        budgetMs: battery.budgetMs,
        now,
        offline: this.isOffline(battery.id),
      })
    ) {
      this.baseline = { atMs: now, watts: value, reportedAtMs: reportedAt ?? now };
    }
  }

  private isOffline(id: string): boolean {
    return this.equipmentManager.getByIdWithDetails(id)?.status === "offline";
  }

  // ── Integration ─────────────────────────────────────────────

  private onReading(value: unknown): void {
    if (typeof value !== "number" || !Number.isFinite(value)) return;
    const now = Date.now();
    const from = this.baseline;
    if (from && this.isFresh(from, now)) this.integrate(from, now, value);
    else this.hold(now);
    this.baseline = { atMs: now, watts: value, reportedAtMs: now };
    this.publishEnded(now);
  }

  private tick(): void {
    if (!this.battery) return;
    const now = Date.now();
    const lastEnd = Math.floor((now - WAIT_FOR_READING_MS) / MINUTE_MS) * MINUTE_MS;
    if (this.baseline && this.baseline.atMs >= lastEnd) return;
    this.refreshBinding();
    if (this.baseline && this.isOffline(this.battery.id)) this.baseline = null;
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
    if (!from) return;
    const fresh = this.isFresh(from, toMs);
    const until = fresh ? toMs : from.reportedAtMs + (this.battery?.budgetMs ?? BUDGET_LEARNING_MS);
    if (until > from.atMs) this.integrate(from, until, from.watts);
    if (!fresh) {
      this.baseline = null;
      this.logger.debug({ batteryId: this.battery?.id }, "Home battery silent, nothing counted");
    } else if (toMs > from.atMs) {
      this.baseline = { ...from, atMs: toMs };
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
    this.hold(Date.now());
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

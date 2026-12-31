import { Point } from "@influxdata/influxdb-client";
import type { EventBus } from "../core/event-bus.js";
import type { InfluxClient } from "../core/influx-client.js";
import type { Logger } from "../core/logger.js";
import type { DeviceManager } from "../devices/device-manager.js";
import type { EquipmentManager } from "../equipments/equipment-manager.js";
import {
  HOME_BATTERY_LEVEL_CATEGORY,
  HOME_BATTERY_POWER_CATEGORY,
  homeBatteryActivity,
  homeBatteryWatts,
  isHomeBatteryDevice,
} from "../shared/home-battery-contract.js";
import { parseReadingTime } from "../shared/reading-freshness.js";
import { findHomeBattery } from "./household-inputs.js";

export const BATTERY_MEASUREMENT = "battery_report";
/** A meter on the battery's cable may speak every second. */
export const MIN_INTERVAL_MS = 5_000;
/** At rest, with nothing that moves. */
export const REST_INTERVAL_MS = 5 * 60_000;
/** Without its bucket, how long before it is asked for again. */
export const BUCKET_RETRY_MS = 60_000;
/** Older than the device's last report by this much, a reading was not in it. */
const OLD_MS = 60_000;

type Fields = Record<string, number | boolean | string>;

/**
 * Spec 275, FR1: what a home battery says, one point per report, kept a year.
 *
 * All its readings are in the same point: a cell's voltage means something only
 * next to the power of the same instant. It takes the readings of the battery's
 * device, bound to the equipment or not, so that a battery declared before its
 * plugin gave its cells is recorded too. Nothing in Sowel reads these points to
 * decide.
 */
export class BatteryRecorder {
  private readonly logger: Logger;
  private unsubscribe: (() => void) | null = null;
  private batteryId: string | null = null;
  private queued = false;
  private last: { at: number; moving: string } | null = null;
  /** The bucket seen to exist, and since when another try waits. */
  private bucket: string | null = null;
  private triedAt = -Infinity;

  constructor(
    private readonly eventBus: EventBus,
    private readonly equipments: EquipmentManager,
    private readonly devices: DeviceManager,
    private readonly influx: InfluxClient,
    /** What Sowel asks of the battery now (W), null when it asks nothing. */
    private readonly askedW: () => number | null,
    logger: Logger,
  ) {
    this.logger = logger.child({ module: "battery-recorder" });
  }

  start(): void {
    this.batteryId = this.find();
    this.unsubscribe = this.eventBus.on((event) => {
      switch (event.type) {
        case "equipment.created":
        case "equipment.updated":
        case "equipment.removed":
          this.batteryId = this.find();
          return;
        case "equipment.data.changed":
          if (event.equipmentId === this.batteryId) this.queue();
      }
    });
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private find(): string | null {
    return findHomeBattery(this.equipments.getAll())?.id ?? null;
  }

  /** A report changes its readings one by one: the point waits until they are all there. */
  private queue(): void {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      try {
        this.record(Date.now());
      } catch (err) {
        this.logger.error({ err }, "Could not record the battery's report");
      }
    });
  }

  private record(now: number): void {
    const { batteryId, last } = this;
    if (!batteryId || !this.unsubscribe || !this.influx.isConnected()) return;
    // A clock set back must not stop the recording until it catches up.
    const sinceMs = last && now >= last.at ? now - last.at : Infinity;
    if (sinceMs < MIN_INTERVAL_MS) return;
    const { fields, moving, powerW } = this.read(batteryId);
    if (powerW === null) return;
    const atRest = homeBatteryActivity(powerW) === "idle" && moving === last?.moving;
    if (atRest && sinceMs < REST_INTERVAL_MS) return;
    if (!this.hasBucket(now)) return;

    const point = new Point(BATTERY_MEASUREMENT)
      .tag("equipmentId", batteryId)
      .timestamp(new Date(now));
    for (const [name, value] of Object.entries(fields)) {
      if (typeof value === "number") point.floatField(name, value);
      else if (typeof value === "boolean") point.booleanField(name, value);
      else point.stringField(name, value);
    }
    this.influx.writeBatteryPoint(point);
    this.last = { at: now, moving };
  }

  private read(batteryId: string): { fields: Fields; moving: string; powerW: number | null } {
    const bindings = this.equipments.getDataBindingsWithValues(batteryId);
    const fields: Fields = {};
    const still = new Set<string>();
    for (const deviceId of new Set(bindings.map((b) => b.deviceId))) {
      const data = this.devices.getDeviceData(deviceId);
      if (!isHomeBatteryDevice(data)) continue;
      const times = data.map((d) => parseReadingTime(d.lastUpdated));
      const latest = Math.max(...times.map((at) => at ?? 0));
      for (const [i, { key, type, category, value }] of data.entries()) {
        // Some units leave their cells out for up to an hour: an old voltage
        // beside today's power would be a false curve.
        if (latest - (times[i] ?? latest) > OLD_MS) continue;
        // A free text may name the owner or the device: a state only.
        const kept =
          (typeof value === "number" && Number.isFinite(value)) ||
          typeof value === "boolean" ||
          (typeof value === "string" && type === "enum");
        if (!kept) continue;
        fields[key] = value as number | boolean | string;
        // The radio moves all the time, and says nothing of the battery.
        if (category === "rssi") still.add(key);
      }
    }
    // As Sowel reads them: the meter the owner added, and the sign they turned.
    const own = (category: string) => bindings.find((b) => b.category === category)?.value;
    const powerW = homeBatteryWatts(own(HOME_BATTERY_POWER_CATEGORY));
    if (powerW !== null) fields.battery_power = powerW;
    const level = own(HOME_BATTERY_LEVEL_CATEGORY);
    if (typeof level === "number" && Number.isFinite(level)) fields.battery_level = level;
    const asked = this.askedW();
    if (asked !== null) fields.asked_w = asked;
    const moving = JSON.stringify(Object.entries(fields).filter(([key]) => !still.has(key)));
    return { fields, moving, powerW };
  }

  /** The bucket exists only in a home with a battery: made on its first report. */
  private hasBucket(now: number): boolean {
    const { bucket } = this.influx.getConfig() ?? {};
    if (!bucket) return false;
    if (this.bucket === bucket) return true;
    if (Math.abs(now - this.triedAt) < BUCKET_RETRY_MS) return false;
    this.triedAt = now;
    void this.influx.ensureBatteryBucket().then((ready) => {
      if (ready) this.bucket = bucket;
    });
    return false;
  }
}

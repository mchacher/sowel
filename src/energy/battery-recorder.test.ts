import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Point } from "@influxdata/influxdb-client";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import {
  BATTERY_MEASUREMENT,
  BatteryRecorder,
  BUCKET_RETRY_MS,
  REST_INTERVAL_MS,
} from "./battery-recorder.js";

const logger = createLogger("silent").logger;
const DAY = Date.parse("2026-12-30T20:00:00Z");

/** A battery whose cells are not bound to its equipment, as before its plugin gave them. */
function house(o: { battery?: boolean } = {}) {
  const bus = new EventBus(logger);
  const data = [
    { key: "battery_power", type: "number", category: "battery_power", value: -600 as unknown },
    { key: "battery_level", type: "number", category: "battery_level", value: 40 },
    { key: "cell_voltage_min", type: "number", category: "battery_cell_voltage", value: 3.21 },
    { key: "calibrating", type: "boolean", category: "generic", value: false },
    { key: "level_limit", type: "enum", category: "generic", value: "none" },
    { key: "serial", type: "text", category: "generic", value: "SECRET" },
    { key: "pack_current", type: "number", category: "generic", value: null },
    { key: "rssi", type: "number", category: "rssi", value: -60 },
  ];
  /** Left out of the reports since, by key. */
  const silent = new Map<string, string>();
  const set = (key: string, value: unknown) => {
    data.find((d) => d.key === key)!.value = value;
  };
  let batteries = o.battery === false ? [] : [{ id: "bat", type: "home_battery", enabled: true }];
  const equipments = {
    getAll: () => batteries,
    getDataBindingsWithValues: () =>
      data.slice(0, 2).map((d) => ({ ...d, alias: d.key, deviceId: "dev" })),
  };
  const points: { name: string; tags: object; fields: Record<string, string>; at: Date }[] = [];
  const influx = {
    connected: true,
    isConnected: () => influx.connected,
    getConfig: () => ({ bucket: "sowel" }),
    ensureBatteryBucket: vi.fn(async () => true),
    writeBatteryPoint: (p: Point) => {
      const { name, tags, fields, time } = p as unknown as Record<string, never>;
      points.push({ name, tags, fields, at: time });
    },
  };
  let asked: number | null = -600;
  const recorder = new BatteryRecorder(
    bus,
    equipments as never,
    {
      getDeviceData: () =>
        data.map((d) => ({
          ...d,
          lastUpdated: silent.get(d.key) ?? new Date(Date.now()).toISOString(),
        })),
    } as never,
    influx as never,
    () => asked,
    logger,
  );
  recorder.start();
  /** One report: as many events as readings. */
  const report = async (afterMs = 10_000) => {
    vi.setSystemTime(Date.now() + afterMs);
    for (const { key, value } of data) {
      bus.emit({
        type: "equipment.data.changed",
        equipmentId: "bat",
        alias: key,
        value,
        previous: value,
      } as never);
    }
    await vi.advanceTimersByTimeAsync(0);
  };
  return {
    bus,
    set,
    silence: (key: string) => silent.set(key, new Date(Date.now()).toISOString()),
    points,
    influx,
    report,
    recorder,
    setAsked: (w: number | null) => (asked = w),
    addBattery: () => {
      batteries = [{ id: "bat", type: "home_battery", enabled: true }];
      bus.emit({ type: "equipment.created", equipment: batteries[0] } as never);
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(DAY);
});
afterEach(() => vi.useRealTimers());

describe("BatteryRecorder (spec 275, FR1)", () => {
  it("one point per report, with every reading of the device and what Sowel asks", async () => {
    const h = house();
    await h.report(); // Makes the bucket.
    await h.report();
    expect(h.points).toHaveLength(1);
    expect(h.points[0]).toMatchObject({ name: BATTERY_MEASUREMENT, tags: { equipmentId: "bat" } });
    expect(h.points[0].fields).toEqual({
      battery_power: "-600",
      battery_level: "40",
      cell_voltage_min: "3.21",
      calibrating: "F",
      level_limit: '"none"',
      rssi: "-60",
      asked_w: "-600",
    });
    await h.report();
    expect(h.points).toHaveLength(2);
    expect(h.influx.ensureBatteryBucket).toHaveBeenCalledOnce();
  });

  it("at rest: when a value moves, else every 5 minutes; the radio does not count", async () => {
    const h = house();
    h.set("battery_power", 0);
    h.setAsked(0);
    await h.report();
    await h.report();
    expect(h.points).toHaveLength(1);
    for (let i = 0; i < 5; i++) {
      h.set("rssi", -61 - i);
      await h.report();
    }
    expect(h.points).toHaveLength(1);
    h.set("cell_voltage_min", 3.22);
    await h.report();
    expect(h.points).toHaveLength(2);
    await h.report(REST_INTERVAL_MS);
    expect(h.points).toHaveLength(3);
  });

  it("a meter that speaks every second makes a point every 5 s", async () => {
    const h = house();
    await h.report();
    for (let i = 0; i < 20; i++) await h.report(1_000);
    expect(h.points).toHaveLength(4);
  });

  it("without a battery, not even a bucket; one declared later is recorded", async () => {
    const h = house({ battery: false });
    await h.report();
    await h.report();
    expect(h.influx.ensureBatteryBucket).not.toHaveBeenCalled();
    h.addBattery();
    await h.report();
    await h.report();
    expect(h.points).toHaveLength(1);
  });

  it("InfluxDB away at the start: asked again later, nothing thrown", async () => {
    const h = house();
    h.influx.ensureBatteryBucket.mockResolvedValueOnce(false);
    for (let i = 0; i < 5; i++) await h.report();
    expect(h.influx.ensureBatteryBucket).toHaveBeenCalledOnce();
    await h.report(BUCKET_RETRY_MS);
    await h.report();
    expect(h.points).toHaveLength(1);
    h.influx.connected = false;
    await h.report();
    expect(h.points).toHaveLength(1);
  });

  it("no power, no point; stopped, nothing more", async () => {
    const h = house();
    await h.report();
    h.set("battery_power", null);
    await h.report();
    h.set("battery_power", -600);
    h.recorder.stop();
    await h.report();
    expect(h.points).toEqual([]);
  });

  it("cells left out of the reports are not written again beside a new power", async () => {
    const h = house();
    await h.report();
    h.silence("cell_voltage_min");
    await h.report(60_000);
    expect(h.points.at(-1)!.fields).toHaveProperty("cell_voltage_min");
    await h.report();
    expect(h.points.at(-1)!.fields).not.toHaveProperty("cell_voltage_min");
    expect(h.points.at(-1)!.fields).toHaveProperty("battery_power");
  });

  it("a clock set back does not stop it", async () => {
    const h = house();
    await h.report();
    await h.report();
    await h.report(-3 * 3_600_000);
    expect(h.points).toHaveLength(2);
  });
});

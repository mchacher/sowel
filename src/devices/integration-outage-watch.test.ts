import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import Database from "better-sqlite3";
import { DeviceManager } from "./device-manager.js";
import { IntegrationOutageWatch, OUTAGE_GRACE_MS } from "./integration-outage-watch.js";
import type { IntegrationRegistry } from "../integrations/integration-registry.js";
import { ActiveAlarmTracker } from "../core/active-alarms.js";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import { applyMigrations } from "../test-helpers/migrations.js";

const logger = createLogger("silent").logger;

describe("IntegrationOutageWatch", () => {
  let db: Database.Database;
  let bus: EventBus;
  let devices: DeviceManager;
  let watch: IntegrationOutageWatch;
  let status: string | null;

  const statusOf = (source: string) =>
    devices.getAll().find((d) => d.sourceDeviceId === source)?.status;
  const outage = () => vi.advanceTimersByTime(OUTAGE_GRACE_MS + 60_000);

  beforeEach(() => {
    vi.useFakeTimers();
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    applyMigrations(db);
    bus = new EventBus(logger);
    devices = new DeviceManager(db, bus, logger);
    for (const name of ["pir", "plug"]) {
      devices.upsertFromDiscovery("z2m", "z2m", {
        friendlyName: name,
        data: [{ key: "power", type: "number", category: "power" }],
        orders: [],
      });
      devices.updateDeviceData("z2m", name, { power: 1 });
    }
    status = "connected";
    const registry = {
      getById: () => (status === null ? undefined : { getStatus: () => status }),
    } as unknown as IntegrationRegistry;
    watch = new IntegrationOutageWatch(devices, registry, new ActiveAlarmTracker(bus), logger);
  });

  afterEach(() => {
    watch.stop();
    db.close();
    vi.useRealTimers();
  });

  it("sets devices offline when the integration stays down, or is gone", () => {
    for (const down of ["disconnected", "error", null]) {
      status = down;
      outage();
      expect(statusOf("plug")).toBe("offline");
      status = "connected";
      vi.advanceTimersByTime(60_000);
      expect(statusOf("plug")).toBe("online");
    }
  });

  it("ignores a restart or a short cut", () => {
    status = "disconnected";
    vi.advanceTimersByTime(OUTAGE_GRACE_MS - 60_000);
    status = "connected";
    vi.advanceTimersByTime(60_000);
    status = "disconnected";
    vi.advanceTimersByTime(OUTAGE_GRACE_MS - 60_000);
    expect(statusOf("plug")).toBe("online");
  });

  it("treats a failing poll as an outage, though the status says connected", () => {
    bus.emit({
      type: "system.alarm.raised",
      alarmId: "poll-fail:z2m",
      level: "error",
      source: "z2m",
      message: "x",
    });
    outage();
    expect(statusOf("plug")).toBe("offline");
  });

  it("does not bring back a device the plugin declared offline meanwhile", () => {
    status = "disconnected";
    outage();
    devices.updateDeviceStatus("z2m", "plug", "offline");
    status = "connected";
    vi.advanceTimersByTime(60_000);
    expect(statusOf("plug")).toBe("offline");
    expect(statusOf("pir")).toBe("online");
  });

  it("does not flap a device that reports while the status is wrong", () => {
    status = "disconnected";
    outage();
    devices.updateDeviceData("z2m", "plug", { power: 2 });
    outage();
    expect(statusOf("plug")).toBe("online");
  });
});

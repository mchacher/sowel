/**
 * Spec 261 — a camera's steps and saved positions leave once, and only when
 * they are asked: the real EquipmentManager, order confirmation tracker,
 * integration registry and activity feed, on SQLite.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Database from "better-sqlite3";
import { ActivityBuffer } from "../activity/activity-buffer.js";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import { DeviceManager } from "../devices/device-manager.js";
import { IntegrationRegistry } from "../integrations/integration-registry.js";
import { createMigratedTestDb } from "../test-helpers/migrations.js";
import { ZoneManager } from "../zones/zone-manager.js";
import { EquipmentManager } from "./equipment-manager.js";
import { OrderConfirmationTracker } from "./order-confirmation-tracker.js";

const logger = createLogger("silent").logger;
const PLUGIN = "cameras";

/** [alias, category, value] of each press; `monitoring` is a state, to compare with. */
const PRESSES = [
  ["move", "move_camera", "left"],
  ["go", "go_to_camera_preset", "1"],
  ["save", "save_camera_preset", "Gate"],
  ["forget", "delete_camera_preset", "1"],
] as const;

let db: Database.Database;
let bus: EventBus;
let devices: DeviceManager;
let equipments: EquipmentManager;
let tracker: OrderConfirmationTracker;
let activity: ActivityBuffer;
let cameraId: string;
/** What reached the plugin. */
let received: [string, unknown][];
let plugin: { connected: boolean; failures: number };

beforeEach(() => {
  vi.useFakeTimers();
  db = createMigratedTestDb();
  bus = new EventBus(logger);
  devices = new DeviceManager(db, bus, logger);
  received = [];
  plugin = { connected: true, failures: 0 };
  const registry = new IntegrationRegistry(logger);
  registry.register({
    id: PLUGIN,
    getStatus: () => (plugin.connected ? "connected" : "disconnected"),
    executeOrder: async (_device: unknown, key: string, value: unknown) => {
      received.push([key, value]);
      if (plugin.failures > 0) {
        plugin.failures--;
        throw new Error("timeout");
      }
    },
  } as never);
  equipments = new EquipmentManager(db, bus, registry, devices, logger);
  tracker = new OrderConfirmationTracker(bus, equipments, devices, registry, logger);
  tracker.init();
  const zones = new ZoneManager(db, bus, logger);
  activity = new ActivityBuffer(
    bus,
    equipments,
    {} as never,
    zones,
    { getSunlightData: () => ({ sunrise: null, sunset: null, isDaylight: null }) } as never,
    logger,
  );
  activity.start();

  db.prepare(
    `INSERT INTO devices (id, mqtt_base_topic, mqtt_name, name, source, status, integration_id, source_device_id)
     VALUES ('cam', 'cam', 'cam', 'cam', ?, 'online', ?, 'cam')`,
  ).run(PLUGIN, PLUGIN);
  cameraId = equipments.create({
    name: "Garden",
    type: "camera",
    zoneId: zones.create({ name: "Garden" }).id,
  } as never).id;
  const bindOrder = (key: string, type: string, category: string) => {
    db.prepare(
      "INSERT INTO device_orders (id, device_id, key, type, category) VALUES (?, 'cam', ?, ?, ?)",
    ).run(key, key, type, category);
    equipments.addOrderBinding(cameraId, key, key);
  };
  for (const [alias, category] of PRESSES) {
    bindOrder(alias, category === "move_camera" ? "enum" : "text", category);
  }
  bindOrder("monitoring", "boolean", "set_camera_monitoring");
  const bindData = (key: string, type: string, category: string, value: string) => {
    db.prepare(
      "INSERT INTO device_data (id, device_id, key, type, category, value) VALUES (?, 'cam', ?, ?, ?, ?)",
    ).run(`${key}-data`, key, type, category, value);
    equipments.addDataBinding(cameraId, `${key}-data`, key);
  };
  bindData("monitoring", "boolean", "camera_monitoring", "false");
  // A camera that says where it looks, under the name of the order: the order
  // could be followed, and must not be.
  bindData("go", "number", "generic", "2");
});

afterEach(() => {
  tracker.destroy();
  db.close();
  vi.useRealTimers();
});

/** Sends an order as the page does, retries included; true when it got through. */
async function send(alias: string, value: unknown): Promise<boolean> {
  const sent = equipments.executeOrder(cameraId, alias, value).then(
    (r) => r.success,
    () => false,
  );
  await vi.advanceTimersByTimeAsync(5_000);
  return sent;
}

async function connect(): Promise<void> {
  plugin.connected = true;
  bus.emit({ type: "system.integration.connected", integrationId: PLUGIN });
  await vi.advanceTimersByTimeAsync(5_000);
}

async function setOnline(status: "online" | "offline"): Promise<void> {
  devices.updateDeviceStatus(PLUGIN, "cam", status);
  await vi.advanceTimersByTimeAsync(5_000);
}

describe("a camera's steps and saved positions (spec 261)", () => {
  it.each(PRESSES)("tries `%s` once, and monitoring twice", async (alias, _category, value) => {
    plugin.failures = 1;
    expect(await send(alias, value)).toBe(false);
    expect(received).toEqual([[alias, value]]);

    plugin.failures = 1;
    expect(await send("monitoring", true)).toBe(true);
    expect(received.slice(1)).toEqual([
      ["monitoring", true],
      ["monitoring", true],
    ]);
  });

  it("sends none of them when the integration comes back, only monitoring", async () => {
    plugin.connected = false;
    for (const [alias, , value] of PRESSES) expect(await send(alias, value)).toBe(false);
    expect(await send("monitoring", true)).toBe(false);
    expect(received).toEqual([]);

    await connect();
    expect(received).toEqual([["monitoring", true]]);
  });

  it("sends none of them again when the camera comes back, only monitoring", async () => {
    await setOnline("offline");
    for (const [alias, , value] of PRESSES) await send(alias, value);
    await send("monitoring", true);
    received = [];
    await vi.advanceTimersByTimeAsync(10 * 60_000);

    await setOnline("online");
    expect(received).toEqual([["monitoring", true]]);
  });

  it("raises no alarm: nothing says that the camera moved", async () => {
    const alarms = vi.fn();
    bus.onType("system.alarm.raised", alarms);
    for (const [alias, , value] of PRESSES) await send(alias, value);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(alarms).not.toHaveBeenCalled();
  });

  it("leaves no line in the feed for a step, one for each use of a position", async () => {
    for (const [alias, , value] of PRESSES) await send(alias, value);
    expect(activity.getItems().map((i) => i.message)).toMatchObject([
      { params: { equipmentName: "Garden", momentary: "delete_camera_preset" } },
      { params: { equipmentName: "Garden", momentary: "save_camera_preset" } },
      { params: { equipmentName: "Garden", momentary: "go_to_camera_preset" } },
    ]);
  });
});

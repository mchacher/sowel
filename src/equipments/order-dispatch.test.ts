/**
 * Issues #1699 and #1700: what is sent to an integration, how many times, and
 * how long Sowel waits for it. The real EquipmentManager, order confirmation
 * tracker, integration registry and plugin wrapper, on SQLite.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Database from "better-sqlite3";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import { DeviceManager } from "../devices/device-manager.js";
import { IntegrationRegistry, ORDER_TIMEOUT_MS } from "../integrations/integration-registry.js";
import type { IntegrationPlugin } from "../integrations/integration-registry.js";
import { wrapPluginMethods } from "../plugins/scoped-deps.js";
import type { EngineEvent } from "../shared/types.js";
import { createMigratedTestDb } from "../test-helpers/migrations.js";
import { ZoneManager } from "../zones/zone-manager.js";
import { EquipmentManager, ZONE_ORDER_PACE_MS } from "./equipment-manager.js";
import { OrderConfirmationTracker } from "./order-confirmation-tracker.js";

const logger = createLogger("silent").logger;

let db: Database.Database;
let bus: EventBus;
let equipments: EquipmentManager;
let registry: IntegrationRegistry;
let tracker: OrderConfirmationTracker;
let zoneId: string;
let events: EngineEvent[];
/** What reached the plugins: device, value, and when, in ms from the start. */
let received: { device: string; value: unknown; at: number }[];
let start: number;
let connected: Record<string, boolean>;

beforeEach(() => {
  vi.useFakeTimers();
  start = Date.now();
  db = createMigratedTestDb();
  bus = new EventBus(logger);
  events = [];
  bus.on((e) => events.push(e));
  received = [];
  connected = {};
  registry = new IntegrationRegistry(logger);
  const devices = new DeviceManager(db, bus, logger);
  equipments = new EquipmentManager(db, bus, registry, devices, logger);
  tracker = new OrderConfirmationTracker(bus, equipments, devices, registry, logger);
  tracker.init();
  zoneId = new ZoneManager(db, bus, logger).create({ name: "Garden" }).id;
});

afterEach(() => {
  tracker.destroy();
  db.close();
  vi.useRealTimers();
});

/** A plugin that answers as `answer` says, wrapped as the loader does. */
function plugin(id: string, answer: (device: string) => Promise<void>): void {
  connected[id] = true;
  const raw = {
    id,
    getStatus: () => (connected[id] ? "connected" : "disconnected"),
    isConfigured: () => true,
    getSettingsSchema: () => [],
    start: async () => {},
    stop: async () => {},
    executeOrder: (device: { name: string }, _key: string, value: unknown) => {
      received.push({ device: device.name, value, at: Date.now() - start });
      return answer(device.name);
    },
  } as unknown as IntegrationPlugin;
  registry.register(wrapPluginMethods(raw, id, logger));
}

const answers = async (): Promise<void> => {};
const never = (): Promise<void> => new Promise(() => {});
const refuses = async (): Promise<void> => {
  throw new Error("no acknowledgement");
};
const after = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** An equipment with one order, `command`, on one device of the integration. */
function equipment(
  name: string,
  integrationId: string,
  order: { type: string; category: string; dataType?: string; enumValues?: string[] },
): string {
  db.prepare(
    `INSERT INTO devices (id, mqtt_base_topic, mqtt_name, name, source, status, integration_id, source_device_id)
     VALUES (?, ?, ?, ?, ?, 'online', ?, ?)`,
  ).run(name, name, name, name, integrationId, integrationId, name);
  db.prepare(
    "INSERT INTO device_orders (id, device_id, key, type, category, enum_values) VALUES (?, ?, 'command', ?, ?, ?)",
  ).run(
    `${name}-order`,
    name,
    order.dataType ?? "enum",
    order.category,
    order.enumValues ? JSON.stringify(order.enumValues) : null,
  );
  const { id } = equipments.create({ name, type: order.type, zoneId } as never);
  equipments.addOrderBinding(id, `${name}-order`, "command");
  return id;
}

const shutter = (name: string, integrationId: string): string =>
  equipment(name, integrationId, {
    type: "shutter",
    category: "shutter_move",
    enumValues: ["OPEN", "CLOSE", "STOP"],
  });

const orderEvents = (): string[] =>
  events.map((e) => e.type).filter((t) => /^equipment\.order\.(executed|failed)$/.test(t));

/** The device then the integration come back: the two moments an order may be replayed. */
async function comeBack(integrationId: string, deviceId: string): Promise<void> {
  connected[integrationId] = true;
  bus.emit({ type: "system.integration.connected", integrationId });
  bus.emit({ type: "device.status_changed", deviceId, deviceName: deviceId, status: "online" });
  await vi.advanceTimersByTimeAsync(5_000);
}

describe("a gate impulse leaves once (#1699)", () => {
  /** [category of the relay, its type, its enum, the value ordered]. */
  const IMPULSES = [
    ["gate_trigger", "enum", ["OPEN", "CLOSE", "STOP", "PULSE"], "PULSE"],
    ["gate_trigger", "enum", ["TOGGLE"], null],
    ["gate_trigger", "enum", ["TOGGLE"], "OPEN"],
    ["gate_trigger", "enum", ["OPEN"], null],
    ["gate_trigger", "boolean", undefined, "OPEN"],
    ["gate_trigger", "boolean", undefined, null],
    ["gate_trigger", "boolean", undefined, true],
    ["toggle_power", "enum", ["ON", "OFF"], "ON"],
    ["toggle_power", "boolean", undefined, true],
    ["generic", "text", undefined, "ON"],
  ] as const;

  it.each(IMPULSES)("%s (%s %j), ordered %j, refused by its plugin", async (...impulse) => {
    const [category, dataType, enumValues, value] = impulse;
    plugin("relay", refuses);
    const gate = equipment("Gate", "relay", {
      type: "gate",
      category,
      dataType,
      ...(enumValues && { enumValues: [...enumValues] }),
    });

    const sent = equipments.executeOrder(gate, "command", value);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(await sent).toEqual({ success: false, error: "no acknowledgement" });
    await comeBack("relay", "Gate");
    expect(received).toHaveLength(1);
    expect(orderEvents()).toEqual(["equipment.order.failed"]);
  });

  it.each(["OPEN", "CLOSE", "STOP"])("%s is still tried a second time", async (value) => {
    let refusals = 1;
    plugin("relay", () => (refusals-- > 0 ? refuses() : answers()));
    const gate = equipment("Gate", "relay", {
      type: "gate",
      category: "gate_trigger",
      enumValues: ["OPEN", "CLOSE", "STOP"],
    });

    const sent = equipments.executeOrder(gate, "command", value);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(await sent).toEqual({ success: true });
    expect(received.map((r) => [r.value, r.at])).toEqual([
      [value, 0],
      [value, 2_000],
    ]);
  });
});

describe("an integration that never answers (#1700)", () => {
  it("ends the order as failed, tells the user, and does not send it again", async () => {
    plugin("cloud", never);
    const id = shutter("Kitchen", "cloud");

    const sent = equipments.executeOrder(id, "command", "CLOSE");
    await vi.advanceTimersByTimeAsync(ORDER_TIMEOUT_MS - 1);
    expect(orderEvents()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);

    expect(await sent).toEqual({
      success: false,
      error: expect.stringContaining("may still have been carried out"),
      noAnswer: true,
    });
    expect(orderEvents()).toEqual(["equipment.order.failed"]);
    expect(events).toContainEqual(
      expect.objectContaining({ type: "system.alarm.raised", alarmId: "order-fail:cloud" }),
    );
    await vi.advanceTimersByTimeAsync(ORDER_TIMEOUT_MS);
    expect(received).toHaveLength(1);
  });

  it.each([true, false])(
    "never sends a gate impulse again, integration still connected: %s",
    async (stillConnected) => {
      plugin("cloud", never);
      const gate = equipment("Gate", "cloud", {
        type: "gate",
        category: "gate_trigger",
        dataType: "boolean",
      });

      const sent = equipments.executeOrder(gate, "command", null);
      connected.cloud = stillConnected;
      await vi.advanceTimersByTimeAsync(ORDER_TIMEOUT_MS);
      expect((await sent).success).toBe(false);
      await comeBack("cloud", "Gate");

      expect(received).toHaveLength(1);
      expect(orderEvents()).toEqual(["equipment.order.failed"]);
    },
  );

  it("does not send it again when the integration went down meanwhile", async () => {
    plugin("cloud", never);
    const id = shutter("Kitchen", "cloud");

    const sent = equipments.executeOrder(id, "command", "CLOSE");
    connected.cloud = false;
    await vi.advanceTimersByTimeAsync(ORDER_TIMEOUT_MS);
    expect((await sent).success).toBe(false);
    await comeBack("cloud", "Kitchen");

    expect(received).toHaveLength(1);
  });

  it("leaves no older order to be sent again after it", async () => {
    let silent = false;
    plugin("cloud", () => (silent ? never() : answers()));
    const id = equipment("Lamp", "cloud", { type: "light_onoff", category: "toggle_power" });
    db.prepare(
      "INSERT INTO device_data (id, device_id, key, type, category, value) VALUES ('d', 'Lamp', 'command', 'enum', 'on_off_state', '\"OFF\"')",
    ).run();
    equipments.addDataBinding(id, "d", "command");
    db.prepare("UPDATE devices SET status = 'offline' WHERE id = 'Lamp'").run();

    await equipments.executeOrder(id, "command", "ON");
    silent = true;
    const second = equipments.executeOrder(id, "command", "OFF");
    await vi.advanceTimersByTimeAsync(ORDER_TIMEOUT_MS);
    expect((await second).success).toBe(false);
    await comeBack("cloud", "Lamp");

    expect(received.map((r) => r.value)).toEqual(["ON", "OFF"]);
  });

  // A rejection nobody handles would also fail this run (vitest reports it).
  it.each(["answer", "error"])("a late %s changes nothing", async (late) => {
    plugin("cloud", async () => {
      await after(ORDER_TIMEOUT_MS + 10_000);
      if (late === "error") throw new Error("too late");
    });
    const id = shutter("Kitchen", "cloud");

    const sent = equipments.executeOrder(id, "command", "CLOSE");
    await vi.advanceTimersByTimeAsync(ORDER_TIMEOUT_MS);
    expect((await sent).success).toBe(false);
    const before = events.length;
    await vi.advanceTimersByTimeAsync(20_000);

    expect(events).toHaveLength(before);
    expect(received).toHaveLength(1);
  });

  it("leaves no timer behind an order that was answered", async () => {
    plugin("mqtt", answers);
    const before = vi.getTimerCount();
    await registry.dispatchOrder("mqtt", { name: "Kitchen" } as never, "command", "CLOSE");
    expect(vi.getTimerCount()).toBe(before);
  });
});

describe("a zone order over several integrations (#1700)", () => {
  const closeAll = (): Promise<{ executed: number; errors: number }> =>
    equipments.executeZoneOrder([zoneId], "allShuttersClose");

  it("reaches the others at once when one never answers, and counts it as an error", async () => {
    plugin("cloud", never);
    plugin("mqtt", answers);
    shutter("A cloud", "cloud");
    shutter("B wired", "mqtt");
    shutter("C wired", "mqtt");

    const result = closeAll();
    await vi.advanceTimersByTimeAsync(0);
    expect(received.map((r) => r.device).sort()).toEqual(["A cloud", "B wired", "C wired"]);

    await vi.advanceTimersByTimeAsync(ORDER_TIMEOUT_MS);
    expect(await result).toEqual({ executed: 2, errors: 1 });
    expect(orderEvents().sort()).toEqual([
      "equipment.order.executed",
      "equipment.order.executed",
      "equipment.order.failed",
    ]);
  });

  it("still sends one at a time within an integration, in the same order", async () => {
    plugin("radio", () => after(3_000));
    shutter("A", "radio");
    shutter("B", "radio");
    shutter("C", "radio");

    const result = closeAll();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await result).toEqual({ executed: 3, errors: 0 });
    expect(received.map((r) => [r.device, r.at])).toEqual([
      ["A", 0],
      ["B", 3_000],
      ["C", 6_000],
    ]);
  });

  it("a silent device holds the next one of its own integration for a bounded time", async () => {
    plugin("cloud", (device) => (device === "A" ? never() : answers()));
    shutter("A", "cloud");
    shutter("B", "cloud");
    shutter("C", "cloud");

    const result = closeAll();
    await vi.advanceTimersByTimeAsync(ORDER_TIMEOUT_MS);

    expect(await result).toEqual({ executed: 2, errors: 1 });
    expect(received.map((r) => [r.device, r.at])).toEqual([
      ["A", 0],
      ["B", ZONE_ORDER_PACE_MS],
      ["C", ZONE_ORDER_PACE_MS],
    ]);
  });
});

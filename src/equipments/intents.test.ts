import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import { SettingsManager } from "../core/settings-manager.js";
import { DeviceManager } from "../devices/device-manager.js";
import type { EquipmentIntent, EquipmentType, OrderSource } from "../shared/types.js";
import { applyMigrations } from "../test-helpers/migrations.js";
import { ZoneManager } from "../zones/zone-manager.js";
import { EquipmentManager } from "./equipment-manager.js";
import { GATE_IMPULSE_LOCK_MS, IntentService } from "./intents.js";

// The service on the real EquipmentManager and database: what is checked is
// what reaches the integration, after inversion and wire values.
const logger = createLogger("silent").logger;
const source: OrderSource = { kind: "manual", userId: "u" };

interface Order {
  key: string;
  alias?: string;
  type?: string;
  category?: string;
  enumValues?: string[];
  min?: number;
  max?: number;
}
interface Data {
  key: string;
  alias?: string;
  type?: string;
  category: string;
  value: unknown;
}

const MOVE = { type: "enum", enumValues: ["OPEN", "CLOSE", "STOP"] };
const COVER: Order[] = [
  { key: "state", category: "shutter_move", ...MOVE },
  { key: "position", type: "number", category: "set_shutter_position" },
];
const IMPULSE_GATE: { orders: Order[]; data: Data[] } = {
  orders: [{ key: "command", type: "enum", category: "gate_trigger", enumValues: ["TOGGLE"] }],
  data: [{ key: "contact", category: "contact_door", value: true }],
};

describe("IntentService on the real EquipmentManager", () => {
  let db: Database.Database;
  let bus: EventBus;
  let settings: SettingsManager;
  let manager: EquipmentManager;
  let zoneId: string;
  let service: IntentService;
  let now: number;
  let sent: Record<string, unknown>[];
  /** What the integration does with an order; replaced to make it fail. */
  let dispatch: (key: string) => Promise<void>;
  let integrationStatus: string;

  const newService = () =>
    new IntentService({
      equipmentManager: manager,
      eventBus: bus,
      settings,
      logger,
      now: () => now,
    });

  beforeEach(() => {
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    applyMigrations(db);
    bus = new EventBus(logger);
    settings = new SettingsManager(db);
    sent = [];
    dispatch = async () => {};
    integrationStatus = "connected";
    const integration = { id: "z", getStatus: () => integrationStatus, getPollingInfo: () => null };
    const registry = {
      getById: () => integration,
      dispatchOrder: async (_id: string, _device: unknown, key: string, value: unknown) => {
        await dispatch(key);
        sent.push({ [key]: value });
      },
    };
    const devices = new DeviceManager(db, bus, logger);
    manager = new EquipmentManager(db, bus, registry as never, devices, logger);
    zoneId = new ZoneManager(db, bus, logger).create({ name: "Zone" }).id;
    now = 1_000_000;
    service = newService();
  });
  afterEach(() => {
    db.close();
    vi.useRealTimers();
  });

  function equip(type: EquipmentType, orders: Order[], data: Data[] = []): string {
    const { id } = manager.create({ name: type, type, zoneId });
    const device = crypto.randomUUID();
    db.prepare(
      `INSERT INTO devices (id, mqtt_base_topic, mqtt_name, name, source, status, integration_id, source_device_id)
       VALUES (?, ?, ?, ?, 'zigbee2mqtt', 'online', 'z', ?)`,
    ).run(device, device, device, device, device);
    for (const o of orders) {
      const order = crypto.randomUUID();
      db.prepare(
        `INSERT INTO device_orders (id, device_id, key, type, category, enum_values, min_value, max_value)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        order,
        device,
        o.key,
        o.type ?? "boolean",
        o.category ?? null,
        o.enumValues ? JSON.stringify(o.enumValues) : null,
        o.min ?? null,
        o.max ?? null,
      );
      manager.addOrderBinding(id, order, o.alias ?? o.key);
    }
    for (const d of data) {
      const point = crypto.randomUUID();
      db.prepare(
        `INSERT INTO device_data (id, device_id, key, type, category, value, last_updated)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`,
      ).run(point, device, d.key, d.type ?? "boolean", d.category, JSON.stringify(d.value));
      manager.addDataBinding(id, point, d.alias ?? d.key);
    }
    return id;
  }
  const setContact = (closed: boolean) =>
    db.prepare("UPDATE device_data SET value = ? WHERE key = 'contact'").run(String(closed));
  const run = (id: string, intent: EquipmentIntent, value?: number | string) =>
    service.execute(id, intent, value, source);

  // Every value an equipment type can be asked, and what its device receives.
  const relay = (category?: string): Order[] => [
    { key: "state", type: "enum", category, enumValues: ["ON", "OFF"] },
  ];
  it.each<[EquipmentType, Order[], [EquipmentIntent, (number | string)?], object[]]>([
    ["light_onoff", relay("toggle_power"), ["turn_on"], [{ state: "ON" }]],
    ["light_onoff", relay("toggle_power"), ["turn_off"], [{ state: "OFF" }]],
    ["light_onoff", relay("toggle_power"), ["toggle"], [{ state: "ON" }]],
    ["switch", relay("toggle_power"), ["turn_on"], [{ state: "ON" }]],
    ["water_heater", relay("toggle_power"), ["turn_off"], [{ state: "OFF" }]],
    ["water_valve", relay("toggle_power"), ["turn_on"], [{ state: "ON" }]],
    ["pool_pump", relay(), ["turn_on"], [{ state: "ON" }]],
    ["ev_charger", relay("toggle_power"), ["turn_off"], [{ state: "OFF" }]],
    [
      "media_player",
      [{ key: "power", category: "toggle_power" }],
      ["turn_off"],
      [{ power: false }],
    ],
    ["thermostat", [{ key: "power", category: "toggle_power" }], ["turn_on"], [{ power: true }]],
    [
      "light_dimmable",
      [{ key: "brightness", type: "number", category: "set_brightness", min: 0, max: 254 }],
      ["set_brightness", 100],
      [{ brightness: 254 }],
    ],
    [
      "thermostat",
      [{ key: "setpoint", type: "number", category: "set_setpoint", min: 16, max: 30 }],
      ["set_setpoint", 20.5],
      [{ setpoint: 20.5 }],
    ],
    [
      "thermostat",
      [
        {
          key: "operationMode",
          type: "enum",
          category: "set_operation_mode",
          enumValues: ["heat", "cool"],
        },
      ],
      ["set_mode", "cool"],
      [{ operationMode: "cool" }],
    ],
    [
      "pool_heat_pump",
      [{ key: "setpoint", type: "number", category: "set_pool_temperature_setpoint" }],
      ["set_setpoint", 27],
      [{ setpoint: 27 }],
    ],
    ["heater", relay("toggle_power"), ["set_mode", "eco"], [{ state: "ON" }]],
    ["heater", relay("toggle_power"), ["set_mode", "comfort"], [{ state: "OFF" }]],
    ["shutter", COVER, ["open"], [{ state: "OPEN" }]],
    ["shutter", COVER, ["stop"], [{ state: "STOP" }]],
    ["shutter", COVER, ["set_position", 30], [{ position: 30 }]],
    ["door", COVER, ["close"], [{ state: "CLOSE" }]],
    ["awning", COVER, ["open"], [{ state: "CLOSE" }]],
    ["awning", COVER, ["close"], [{ state: "OPEN" }]],
    ["pool_cover", [{ key: "state", ...MOVE }], ["open"], [{ state: "OPEN" }]],
    [
      "pool_cover",
      [{ key: "position", type: "number" }],
      ["set_position", 100],
      [{ position: 100 }],
    ],
    [
      "gate",
      [{ key: "command", category: "gate_trigger", ...MOVE }],
      ["close"],
      [{ command: "CLOSE" }],
    ],
  ])("%s %j %j reaches the device as %j", async (type, orders, [intent, value], wire) => {
    const id = equip(type, orders);
    expect(await run(id, intent, value)).toMatchObject({ result: "sent" });
    expect(sent).toEqual(wire);
  });

  it("a VMC breaks one winding before it makes the other (spec 153)", async () => {
    const id = equip("vmc", [
      { key: "l1", alias: "low" },
      { key: "l2", alias: "high" },
    ]);
    expect(await run(id, "set_mode", "v2")).toEqual({
      result: "sent",
      orders: [{ alias: "speed", value: "v2" }],
    });
    expect(sent).toEqual([{ l1: false }, { l2: true }]);
  });

  it("an inverted motor is inverted once, position included (spec 154)", async () => {
    const id = equip("shutter", COVER);
    manager.update(id, { invertDirection: true });
    await run(id, "open");
    await run(id, "set_position", 30);
    expect(sent).toEqual([{ state: "CLOSE" }, { position: 70 }]);
  });

  // An intent and the zone order that says the same thing must stay one grammar.
  const TWO_CHANNELS: Order[] = [
    { key: "l1", category: "toggle_power", enumValues: ["ON", "OFF"] },
    { key: "l2", category: "toggle_power", enumValues: ["ON", "OFF"] },
  ];
  it.each<[string, EquipmentType, Order[], EquipmentIntent, (number | string)?]>([
    ["allLightsOn", "light_onoff", TWO_CHANNELS, "turn_on"],
    ["allLightsOff", "light_onoff", TWO_CHANNELS, "turn_off"],
    ["allShuttersOpen", "shutter", COVER, "open"],
    ["allShuttersClose", "shutter", COVER, "close"],
    ["allShuttersStop", "shutter", COVER, "stop"],
    ["allAwningsExtend", "awning", COVER, "open"],
    ["allAwningsRetract", "awning", COVER, "close"],
    ["allAwningsStop", "awning", COVER, "stop"],
    ["allWindowsOpen", "window", COVER, "open"],
    ["allWindowsClose", "window", COVER, "close"],
    ["allWindowsStop", "window", COVER, "stop"],
    [
      "allThermostatsPowerOn",
      "thermostat",
      [{ key: "power", category: "toggle_power" }],
      "turn_on",
    ],
    [
      "allThermostatsPowerOff",
      "thermostat",
      [{ key: "power", category: "toggle_power" }],
      "turn_off",
    ],
    [
      "allThermostatsSetpoint",
      "thermostat",
      [{ key: "setpoint", type: "number", category: "set_setpoint" }],
      "set_setpoint",
      21,
    ],
    ["allHeatersMode", "heater", relay("toggle_power"), "set_mode", "eco"],
  ])("zone order %s and the intent send the same thing", async (key, type, orders, intent, v) => {
    const id = equip(type, orders);
    await manager.executeZoneOrder([zoneId], key, v);
    const byZone = sent.splice(0);
    expect(byZone.length).toBeGreaterThan(0);
    expect((await run(id, intent, v)).result).toBe("sent");
    expect(sent).toEqual(byZone);
  });

  it("one badly declared equipment does not take the read API down", () => {
    const eq = manager.getByIdWithDetails(equip("switch", relay("toggle_power")))!;
    expect(service.capabilities(eq)).toHaveLength(3);
    expect(service.capabilities({ ...eq, orderBindings: null as never })).toEqual([]);
  });

  describe("answers", () => {
    it("sent carries every order that went out", async () => {
      expect(await run(equip("light_onoff", TWO_CHANNELS), "turn_off")).toEqual({
        result: "sent",
        orders: [
          { alias: "l1", value: "OFF" },
          { alias: "l2", value: "OFF" },
        ],
      });
    });

    it("refused: nothing goes out, and the reason is logged", async () => {
      const id = equip("shutter", COVER);
      expect(await run(id, "turn_on")).toEqual({ result: "refused", reason: "unsupported" });
      expect(await run(id, "set_position")).toEqual({ result: "refused", reason: "invalid_value" });
      expect(await run(id, "set_position", 101)).toMatchObject({ reason: "invalid_value" });
      expect(await run(id, "open", 50)).toMatchObject({ reason: "invalid_value" });
      manager.update(id, { enabled: false });
      expect(await run(id, "open")).toEqual({ result: "refused", reason: "disabled" });
      expect(sent).toEqual([]);
    });

    it("an unknown equipment throws a 404", async () => {
      await expect(run("nope", "turn_on")).rejects.toMatchObject({ status: 404 });
    });

    it("failed: a dead channel does not stop the other", async () => {
      vi.useFakeTimers();
      dispatch = async (key) => {
        if (key === "l1") throw new Error("down");
      };
      const out = run(equip("light_onoff", TWO_CHANNELS), "turn_off");
      await vi.runAllTimersAsync();
      expect(await out).toEqual({
        result: "failed",
        reason: "unreachable",
        orders: [
          { alias: "l1", value: "OFF" },
          { alias: "l2", value: "OFF" },
        ],
      });
      expect(sent).toEqual([{ l2: "OFF" }]);
    });

    it("failed: invalid_order when the core itself rejects the order", async () => {
      const id = equip("light_onoff", relay("toggle_power"));
      const { EquipmentError } = await import("./equipment-manager.js");
      const spy = vi.spyOn(manager, "executeOrder");
      spy.mockRejectedValueOnce(new EquipmentError("bad", 400));
      expect(await run(id, "turn_on")).toMatchObject({ result: "failed", reason: "invalid_order" });
      spy.mockRejectedValueOnce(new EquipmentError("down", 503));
      expect(await run(id, "turn_on")).toMatchObject({ result: "failed", reason: "unreachable" });
    });
  });

  describe("gate driven by one impulse", () => {
    const LOCKED = { result: "refused", reason: "impulse_lock" };
    let gate: string;
    beforeEach(() => {
      gate = equip("gate", IMPULSE_GATE.orders, IMPULSE_GATE.data);
    });
    /** The gate reached its end: the sensor reports, which ends « moving ». */
    const settle = (closed: boolean) => {
      setContact(closed);
      manager["pendingToggles"].clear();
    };

    it("one impulse toward the requested state, noop when it is there", async () => {
      expect(await run(gate, "close")).toEqual({ result: "noop" });
      expect(await run(gate, "open")).toEqual({
        result: "sent",
        orders: [{ alias: "command", value: null }],
      });
      expect(sent).toEqual([{ command: "TOGGLE" }]);
      // moving: the state is unknown until the sensor speaks
      expect(await run(gate, "close")).toEqual({ result: "refused", reason: "state_unknown" });
    });

    it("two intents at once: one impulse", async () => {
      const results = await Promise.all([run(gate, "open"), run(gate, "open")]);
      expect(results.map((r) => r.result).sort()).toEqual(["refused", "sent"]);
      expect(sent).toHaveLength(1);
    });

    it("locks for 60 s, whoever sent the impulse", async () => {
      await manager.executeOrder(gate, "command", null, {
        kind: "recipe",
        instanceId: "i",
        recipeName: "r",
      });
      settle(false);
      expect(await run(gate, "close")).toEqual(LOCKED);
      expect(await run(gate, "open")).toEqual({ result: "noop" });
      now += GATE_IMPULSE_LOCK_MS - 1;
      expect(await run(gate, "close")).toEqual(LOCKED);
      now += 1;
      expect((await run(gate, "close")).result).toBe("sent");
    });

    it("locks when the impulse fails: a lost ack may have moved the gate", async () => {
      vi.useFakeTimers();
      dispatch = async () => {
        throw new Error("no ack");
      };
      const out = run(gate, "open");
      await vi.runAllTimersAsync();
      expect(await out).toMatchObject({ result: "failed", reason: "unreachable" });
      expect(await run(gate, "open")).toEqual(LOCKED);
    });

    it("the lock outlives a restart, a failing database and a clock set back", async () => {
      await run(gate, "open");
      settle(false);
      service = newService();
      expect(await run(gate, "close")).toEqual(LOCKED);
      now -= 3_600_000;
      expect((await run(gate, "close")).result).toBe("sent");

      settle(true);
      now += GATE_IMPULSE_LOCK_MS;
      vi.spyOn(settings, "set").mockImplementation(() => {
        throw new Error("disk full");
      });
      expect((await run(gate, "open")).result).toBe("sent");
      settle(false);
      expect(await run(gate, "close")).toEqual(LOCKED);
    });

    it("a second trigger locks too", async () => {
      const id = equip(
        "gate",
        [...IMPULSE_GATE.orders, { key: "R2", alias: "command_2", category: "gate_trigger" }],
        IMPULSE_GATE.data,
      );
      await manager.executeOrder(id, "command_2", null, source);
      expect(await run(id, "open")).toEqual(LOCKED);
    });

    it("no impulse on a state nothing backs any more", async () => {
      const UNKNOWN = { result: "refused", reason: "state_unknown" };
      integrationStatus = "error";
      expect(await run(gate, "open")).toEqual(UNKNOWN);
      integrationStatus = "connected";
      db.prepare("UPDATE devices SET status = 'offline'").run();
      expect(await run(gate, "open")).toEqual(UNKNOWN);
      const reed = equip("gate", IMPULSE_GATE.orders, [
        { key: "RS1", type: "number", category: "generic", value: null },
      ]);
      expect(await run(reed, "open")).toEqual(UNKNOWN);
      expect(await run(reed, "close")).toEqual(UNKNOWN);
      expect(sent).toEqual([]);
    });

    it("leaves no setting behind when the gate is deleted", async () => {
      await run(gate, "open");
      expect(settings.getByPrefix("gate.impulse_lock.")).not.toEqual({});
      manager.delete(gate);
      expect(settings.getByPrefix("gate.impulse_lock.")).toEqual({});
    });

    it("open is refused while a confirmation is required, close is not (spec 146)", async () => {
      manager.update(gate, { requireConfirmation: true });
      expect(await run(gate, "open")).toEqual({
        result: "refused",
        reason: "confirmation_required",
      });
      settle(false);
      expect((await run(gate, "close")).result).toBe("sent");
    });

    it("an explicit-values gate has no lock", async () => {
      const id = equip("gate", [{ key: "command", category: "gate_trigger", ...MOVE }]);
      expect((await run(id, "open")).result).toBe("sent");
      expect((await run(id, "stop")).result).toBe("sent");
    });
  });
});

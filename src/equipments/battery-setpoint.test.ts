/** Spec 273: the power asked of the home battery, on the real manager and registry. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Database from "better-sqlite3";
import Fastify from "fastify";
import { installValidationErrorHandler, validationAjvOptions } from "../api/error-handler.js";
import { registerEquipmentRoutes } from "../api/routes/equipments.js";
import { BatteryControl } from "../energy/battery-control.js";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import { DeviceManager } from "../devices/device-manager.js";
import { IntegrationRegistry } from "../integrations/integration-registry.js";
import type { IntegrationPlugin } from "../integrations/integration-registry.js";
import { isTimedCommandEligible } from "../shared/timed-command.js";
import type { EngineEvent } from "../shared/types.js";
import { createMigratedTestDb } from "../test-helpers/migrations.js";
import { ZoneManager } from "../zones/zone-manager.js";
import { EquipmentManager, RESERVED_ORDER } from "./equipment-manager.js";
import type { BatterySetpointSender } from "./equipment-manager.js";

const logger = createLogger("silent").logger;
const ORDER = {
  key: "battery_setpoint",
  type: "number" as const,
  category: "set_battery_power" as const,
  unit: "W",
  min: -900,
  max: 2400,
};

let db: Database.Database;
let equipments: EquipmentManager;
let send: BatterySetpointSender;
let devices: DeviceManager;
let registry: IntegrationRegistry;
let events: EngineEvent[];
let sent: { key: string; value: unknown }[];
let answer: () => Promise<void>;
let status: string;
let zoneId: string;

const discover = (order: Partial<typeof ORDER> | null = {}, cells: string[] = []): void => {
  devices.upsertFromDiscovery("maker", "maker", {
    friendlyName: "Battery",
    ieeeAddress: "sn1",
    data: [
      { key: "battery_power", type: "number", category: "battery_power", unit: "W" },
      { key: "battery_level", type: "number", category: "battery_level", unit: "%" },
      { key: "battery_setpoint", type: "number", category: "battery_setpoint", unit: "W" },
      ...cells.map((key) => ({ key, type: "number", category: "battery_cell_voltage" })),
    ],
    orders: [
      ...(order ? [{ ...ORDER, ...order }] : []),
      { key: "led", type: "boolean", category: "toggle_power" },
    ],
  } as never);
};
const battery = (): string =>
  equipments.createWithAutoBindings({
    name: "Battery",
    type: "home_battery",
    zoneId,
    deviceIds: devices.getAll().map((d) => d.id),
  } as never).id;
const plugin = (id: string): IntegrationPlugin =>
  ({
    id,
    getStatus: () => status,
    isConfigured: () => true,
    getSettingsSchema: () => [],
    start: async () => {},
    stop: async () => {},
    executeOrder: (_device: unknown, key: string, value: unknown) => {
      sent.push({ key, value });
      return answer();
    },
  }) as unknown as IntegrationPlugin;

beforeEach(() => {
  db = createMigratedTestDb();
  const bus = new EventBus(logger);
  events = [];
  sent = [];
  status = "connected";
  answer = async () => {};
  registry = new IntegrationRegistry(logger);
  registry.register(plugin("maker"));
  devices = new DeviceManager(db, bus, logger);
  equipments = new EquipmentManager(db, bus, registry, devices, logger);
  send = equipments.takeBatterySetpointSender();
  zoneId = new ZoneManager(db, bus, logger).create({ name: "Garage" }).id;
  bus.on((e) => events.push(e));
});
afterEach(() => db.close());

describe("the binding", () => {
  it("takes the setpoint and its reading, and no other command of the battery", () => {
    discover();
    const eq = equipments.getByIdWithDetails(battery())!;
    expect(eq.orderBindings).toMatchObject([
      { alias: "battery_setpoint", category: "set_battery_power", min: -900, max: 2400 },
    ]);
    expect(eq.dataBindings.map((b) => b.alias).sort()).toEqual([
      "battery_level",
      "battery_power",
      "battery_setpoint",
    ]);
  });
});

describe("a battery declared before its plugin gave its cells (spec 275)", () => {
  const cellsOf = (id: string) =>
    equipments
      .getByIdWithDetails(id)!
      .dataBindings.filter((b) => b.category === "battery_cell_voltage")
      .map((b) => b.alias)
      .sort();

  it("gets them once, and keeps what the owner left out", () => {
    discover();
    const id = battery();
    equipments.bindBatteryCells(id); // Nothing to bind yet.
    expect(cellsOf(id)).toEqual([]);
    discover({}, ["cell_voltage_min", "cell_voltage_max"]);
    equipments.bindBatteryCells(id);
    equipments.bindBatteryCells(id);
    expect(cellsOf(id)).toEqual(["cell_voltage_max", "cell_voltage_min"]);
    const highest = equipments
      .getByIdWithDetails(id)!
      .dataBindings.find((b) => b.alias === "cell_voltage_max")!;
    equipments.removeDataBinding(id, highest.id);
    equipments.bindBatteryCells(id);
    expect(cellsOf(id)).toEqual(["cell_voltage_min"]);
  });

  it("a new battery takes them at once", () => {
    discover({}, ["cell_voltage_min", "cell_voltage_max"]);
    expect(cellsOf(battery())).toEqual(["cell_voltage_max", "cell_voltage_min"]);
  });
});

describe("a battery declared before its plugin took orders", () => {
  it("is offered the order, and gets it with its reading when Sowel runs it", async () => {
    discover(null);
    const id = battery();
    const reading = equipments
      .getByIdWithDetails(id)!
      .dataBindings.find((b) => b.alias === ORDER.key)!;
    equipments.removeDataBinding(id, reading.id);
    expect(equipments.batterySetpointOrder(id)).toBeNull();
    equipments.bindBatterySetpoint(id); // Nothing to bind yet.

    discover();
    expect(equipments.batterySetpointOrder(id)).toMatchObject({
      bound: false,
      min: -900,
      max: 2400,
    });
    await expect(send(id, -100)).rejects.toThrow("takes no power setpoint");

    equipments.bindBatterySetpoint(id);
    equipments.bindBatterySetpoint(id);
    const eq = equipments.getByIdWithDetails(id)!;
    expect(eq.orderBindings.map((b) => b.alias)).toEqual(["battery_setpoint"]);
    expect(eq.dataBindings.filter((b) => b.category === "battery_setpoint")).toHaveLength(1);
    expect(equipments.batterySetpointOrder(id)).toMatchObject({
      bound: true,
      min: -900,
      max: 2400,
    });
    await send(id, -100);
    expect(sent).toEqual([{ key: "battery_setpoint", value: -100 }]);
  });
});

describe("the regulation on the real manager", () => {
  const run = (id: string) => {
    const store: Record<string, string> = { "energy.batteryControl.enabled": "true" };
    const settings = {
      get: (key: string) => store[key],
      set: (key: string, value: string) => void (store[key] = value),
    } as never;
    const bus = new EventBus(logger);
    const meter = devices.getAll().find((d) => d.name === "Grid")!;
    equipments.createWithAutoBindings({
      name: "Grid",
      type: "main_energy_meter",
      zoneId,
      deviceIds: [meter.id],
    } as never);
    const tariffs = { getConfig: () => null, classify: () => ({ hp: 1, hc: 0 }) } as never;
    const control = new BatteryControl(
      bus,
      settings,
      equipments,
      tariffs,
      send,
      () => null,
      logger,
    );
    control.start();
    control.stop();
    return { control, store, bound: equipments.batterySetpointOrder(id)?.bound };
  };
  const old = () => {
    discover(null);
    devices.upsertFromDiscovery("maker", "maker", {
      friendlyName: "Grid",
      ieeeAddress: "grid",
      data: [{ key: "power", type: "number", category: "power", unit: "W" }],
      orders: [],
    } as never);
    const id = equipments.createWithAutoBindings({
      name: "Battery",
      type: "home_battery",
      zoneId,
      deviceIds: [devices.getAll().find((d) => d.name === "Battery")!.id],
    } as never).id;
    discover();
    return id;
  };

  it("binds the order the first time, and keeps the ceilings of the day", () => {
    const { store, bound } = run(old());
    expect(bound).toBe(true);
    expect(store).toMatchObject({
      "energy.batteryControl.maxDischargeW": "900",
      "energy.batteryControl.maxChargeW": "2400",
    });
  });

  it("a battery in measures only cannot be run, and nothing is stored", () => {
    const id = old();
    equipments.setDeviceMeasuresOnly(devices.getAll().find((d) => d.name === "Battery")!.id, true);
    const { control, store } = run(id);
    expect(control.view()).toMatchObject({ available: false, missing: "order" });
    expect(Object.keys(store)).toEqual(["energy.batteryControl.enabled"]);
    expect(sent).toEqual([]);
  });
});

describe("the setpoint sender", () => {
  it.each([
    [-300, -300],
    [299.6, 300],
    [0, 0],
    [-0.2, 0],
    [-5000, -900],
    [5000, 2400],
  ])("%s W asked: %s W sent", async (watts, value) => {
    discover();
    await send(battery(), watts);
    expect(sent).toEqual([{ key: "battery_setpoint", value }]);
    expect(Object.is(sent[0].value, -0)).toBe(false);
  });

  it("follows the ceilings the battery gives, and never forbids rest", async () => {
    discover();
    const id = battery();
    discover({ min: -450, max: 800 });
    await send(id, -900);
    discover({ min: 100, max: 800 });
    await send(id, -900);
    expect(sent.map((s) => s.value)).toEqual([-450, 0]);
  });

  it("leaves no trace: no event, whether it is taken or refused", async () => {
    discover();
    const id = battery();
    events.length = 0;
    await send(id, -300);
    answer = async () => {
      throw new Error("something else commands the battery");
    };
    await expect(send(id, -300)).rejects.toThrow(/something else/);
    expect(sent).toHaveLength(2); // Once each: no second attempt.
    expect(events).toEqual([]);
  });

  it("is refused without a number, a connection, the order or an equipment in service", async () => {
    discover();
    const id = battery();
    await expect(send(id, NaN)).rejects.toMatchObject({ status: 400 });
    await expect(send("none", 0)).rejects.toMatchObject({ status: 404 });
    status = "disconnected";
    await expect(send(id, 0)).rejects.toMatchObject({ status: 503 });
    status = "connected";
    equipments.update(id, { enabled: false });
    await expect(send(id, 0)).rejects.toMatchObject({ status: 400 });
    expect(sent).toEqual([]);
  });

  it("a battery that takes no setpoint", async () => {
    discover(null);
    const id = battery();
    await expect(send(id, 0)).rejects.toMatchObject({ status: 400 });
    expect(equipments.batteryIntegrationId()).toBeNull();
  });
});

describe("anyone else", () => {
  it.each([undefined, { kind: "manual" }, { kind: "recipe" }, { kind: "mode" }])(
    "%j is refused, and nothing is sent",
    async (source) => {
      discover();
      const id = battery();
      events.length = 0;
      await expect(
        equipments.executeOrder(id, "battery_setpoint", -300, source as never),
      ).rejects.toMatchObject({ status: 403, message: RESERVED_ORDER });
      expect(sent).toEqual([]);
      expect(events).toEqual([]);
    },
  );

  it("a renamed order is refused too, and a timed command is not offered", async () => {
    discover();
    const id = battery();
    db.prepare("UPDATE order_bindings SET alias = 'power' WHERE equipment_id = ?").run(id);
    await expect(equipments.executeOrder(id, "power", 0)).rejects.toMatchObject({ status: 403 });
    expect(() => equipments.validateOrderValue(id, "power", 0)).toThrow(RESERVED_ORDER);
    expect(isTimedCommandEligible(equipments.getByIdWithDetails(id)!, "power")).toBe(false);
  });
});

describe("the ways around", () => {
  it("the sender is handed out once: a recipe that holds the manager gets none", () => {
    expect(() => equipments.takeBatterySetpointSender()).toThrow(/already taken/);
    expect("sendBatterySetpoint" in equipments).toBe(false);
  });

  // A number order of a pool cover is read as its position, whatever the device says.
  it("bound to a pool cover, the order stays reserved", async () => {
    discover();
    const orderId = devices.getAll().flatMap((d) => devices.getDeviceOrders(d.id));
    const setpoint = orderId.find((o) => o.key === "battery_setpoint")!;
    const cover = equipments.create({ name: "Cover", type: "pool_cover", zoneId } as never).id;
    equipments.addOrderBinding(cover, setpoint.id, "position");
    expect(equipments.getByIdWithDetails(cover)!.orderBindings).toMatchObject([
      { alias: "position", category: "set_battery_power" },
    ]);
    await expect(equipments.executeOrder(cover, "position", 80)).rejects.toMatchObject({
      status: 403,
    });
    expect(() => equipments.validateOrderValue(cover, "position", 80)).toThrow(RESERVED_ORDER);
    expect(sent).toEqual([]);
  });

  it("a battery turned into a pool cover keeps it reserved", async () => {
    discover();
    const id = battery();
    equipments.update(id, { type: "pool_cover" });
    for (const { alias } of equipments.getByIdWithDetails(id)!.orderBindings) {
      await expect(equipments.executeOrder(id, alias, -300)).rejects.toMatchObject({ status: 403 });
    }
    expect(sent).toEqual([]);
  });

  it("the API answers 403 with the reason", async () => {
    discover();
    const id = battery();
    const app = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(app);
    registerEquipmentRoutes(app, { equipmentManager: equipments, logger } as never);
    const res = await app.inject({
      method: "POST",
      url: `/api/v1/equipments/${id}/orders/battery_setpoint`,
      payload: { value: -300 },
    });
    expect([res.statusCode, res.json()]).toEqual([403, { error: RESERVED_ORDER }]);
    expect(sent).toEqual([]);
    await app.close();
  });
});

describe("at shutdown", () => {
  it("the integration of the battery stops first", async () => {
    discover();
    battery();
    const stopped: string[] = [];
    const both = new IntegrationRegistry(logger);
    for (const id of ["slow", "maker", "other"]) {
      both.register({ ...plugin(id), stop: vi.fn(async () => void stopped.push(id)) });
    }
    await both.stopAll(equipments.batteryIntegrationId());
    expect(stopped).toEqual(["maker", "slow", "other"]);
    stopped.length = 0;
    await both.stopAll(null);
    expect(stopped).toEqual(["slow", "maker", "other"]);
  });
});

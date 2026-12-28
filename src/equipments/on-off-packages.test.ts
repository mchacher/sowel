import Database from "better-sqlite3";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import { DeviceManager, type DiscoveredDevice } from "../devices/device-manager.js";
import type { PackageManager } from "../packages/package-manager.js";
import { isAnyLightOn, turnOffLights } from "../recipes/engine/light-helpers.js";
import type { RecipeContext } from "../recipes/engine/recipe.js";
import { RecipeManager } from "../recipes/engine/recipe-manager.js";
import { RecipeLoader } from "../recipes/recipe-loader.js";
import type { EquipmentType } from "../shared/types.js";
import { applyMigrations } from "../test-helpers/migrations.js";
import { ZoneAggregator } from "../zones/zone-aggregator.js";
import { ZoneManager } from "../zones/zone-manager.js";
import type { SunlightManager } from "../zones/sunlight-manager.js";
import { EquipmentManager } from "./equipment-manager.js";
import { supportedIntents } from "./intent-handlers.js";

// Specs 264 and 271: a user updates Sowel and none of the packages, or the packages
// first, or restores an older backup: the house must be the same. Everything
// here goes through the real managers and a real database.

const logger = createLogger("silent").logger;

type Point = [key: string, category: string, type: string];
interface Shape {
  data: Point[];
  orders: Point[];
}

/** A relay's order, by the package that declares its reading so. */
const toggleOf = (onOff: string) => (onOff === "on_off_state" ? "toggle_power" : "light_toggle");

/** What the published plugins declare. `onOff` is where the former name was. */
const relay = (onOff: string): Shape => ({
  data: [["state", onOff, "enum"]],
  orders: [["state", toggleOf(onOff), "enum"]],
});
const plug = (onOff: string): Shape => ({
  data: [
    ["state", onOff, "enum"],
    ["power", "power", "number"],
    ["energy", "energy", "number"],
  ],
  orders: [["state", toggleOf(onOff), "enum"]],
});
const airConditioner = (onOff: string): Shape => ({
  data: [
    ["power", onOff, "boolean"],
    ["targetTemperature", "setpoint", "number"],
    ["insideTemperature", "temperature", "number"],
  ],
  orders: [
    ["power", "toggle_power", "boolean"],
    ["targetTemperature", "set_setpoint", "number"],
  ],
});
const tv = (onOff: string): Shape => ({
  data: [
    ["power", onOff, "boolean"],
    ["volume", "media_volume", "number"],
    ["mute", "media_mute", "boolean"],
  ],
  orders: [
    ["power", "toggle_power", "boolean"],
    ["mute", "toggle_mute", "boolean"],
  ],
});
const washer = (onOff: string): Shape => ({
  data: [
    ["power", onOff, "boolean"],
    ["state", "appliance_state", "enum"],
  ],
  orders: [],
});

let db: Database.Database;
let bus: EventBus;
let devices: DeviceManager;
let equipments: EquipmentManager;
let zones: ZoneManager;
let aggregator: ZoneAggregator;
/** What reached the integration: `device.key=value`. */
let sent: string[];

beforeEach(() => {
  sent = [];
  db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  applyMigrations(db);
  bus = new EventBus(logger);
  devices = new DeviceManager(db, bus, logger);
  zones = new ZoneManager(db, bus, logger);
  equipments = new EquipmentManager(
    db,
    bus,
    {
      getById: () => ({ getStatus: () => "connected" }),
      dispatchOrder: async (_: string, device: { name: string }, key: string, value: unknown) => {
        sent.push(`${device.name}.${key}=${value}`);
      },
    } as never,
    devices,
    logger,
  );
  aggregator = new ZoneAggregator(zones, equipments, bus, logger);
});
afterEach(() => db.close());

/** The plugin announces a device, as at each start. */
function announce(name: string, { data, orders }: Shape): string {
  devices.upsertFromDiscovery(
    "test",
    "test" as never,
    {
      ieeeAddress: name,
      friendlyName: name,
      data: data.map(([key, category, type]) => ({ key, category, type })),
      orders: orders.map(([key, category, type]) => ({ key, category, type })),
    } as unknown as DiscoveredDevice,
  );
  return devices.getAll().find((d) => d.name === name)!.id;
}

function build(name: string, type: EquipmentType, ...shapes: Shape[]) {
  return equipments.createWithAutoBindings({
    name,
    type,
    zoneId: zones.create({ name: `Zone ${name}` }).id,
    deviceIds: shapes.map((shape, i) => announce(`${name} ${i}`, shape)),
  });
}
const readings = (id: string) =>
  equipments
    .getByIdWithDetails(id)!
    .dataBindings.map((b) => `${b.alias}: ${b.category}`)
    .sort();

const commands = (id: string) =>
  equipments
    .getByIdWithDetails(id)!
    .orderBindings.map((b) => `${b.alias}: ${b.category}`)
    .sort();

const former = "light_state";
const CASES: [string, EquipmentType, (onOff: string) => Shape[], string, string[]][] = [
  ["a lamp", "light_onoff", (n) => [relay(n)], former, ["state: on_off_state"]],
  [
    "a plug",
    "switch",
    (n) => [plug(n)],
    former,
    ["energy: energy", "power: power", "state: on_off_state"],
  ],
  ["a valve", "water_valve", (n) => [relay(n)], former, ["state: on_off_state"]],
  ["a water heater", "water_heater", (n) => [relay(n)], former, ["state: on_off_state"]],
  ["a charger behind a relay", "ev_charger", (n) => [relay(n)], former, ["state: on_off_state"]],
  [
    "an air conditioner",
    "thermostat",
    (n) => [airConditioner(n)],
    "power",
    ["setpoint: setpoint", "state: on_off_state", "temperature: temperature"],
  ],
  [
    "a TV",
    "media_player",
    (n) => [tv(n)],
    "power",
    ["mute: media_mute", "state: on_off_state", "volume: media_volume"],
  ],
  [
    "a TV on a metering plug",
    "media_player",
    (n) => [plug(n === "power" ? former : n), tv(n)],
    "power",
    [
      "energy: energy",
      "mute: media_mute",
      "power: power",
      "state: on_off_state",
      "volume: media_volume",
    ],
  ],
  // What SmartThings publishes for a dryer or a dishwasher.
  [
    "a machine with nothing but its on/off",
    "appliance",
    (n) => [{ data: [["power", n, "boolean"]], orders: [] }],
    "power",
    ["on: on_off_state"],
  ],
  [
    "a washer on a metering plug",
    "washing_machine",
    (n) => [plug(n === "power" ? former : n), washer(n)],
    "power",
    ["energy: energy", "on: on_off_state", "power: power", "state: appliance_state"],
  ],
];

describe("a plugin not updated yet (spec 264)", () => {
  it.each(CASES)("%s is the same as with an updated one", (_, type, shapes, old, expected) => {
    const before = build("Old", type, ...shapes(old)).id;
    const after = build("New", type, ...shapes("on_off_state")).id;
    expect(readings(before)).toEqual(expected);
    expect(readings(after)).toEqual(expected);
    expect(commands(before)).toEqual(commands(after));
  });

  it("a pump, bound to a relay of any plugin, has the one on/off order", () => {
    expect(commands(build("Pump", "pool_pump", relay(former)).id)).toEqual(["state: toggle_power"]);
  });

  it("all the lamps of a room switch, one by one or by the zone", async () => {
    const lamp = build("Lamp", "light_onoff", relay(former));
    await equipments.executeOrder(lamp.id, "state", "ON");
    await equipments.executeZoneOrder([lamp.zoneId], "allLightsOff");
    expect(sent).toEqual(["Lamp 0.state=ON", "Lamp 0.state=OFF"]);
  });

  it("updated after Sowel, then rolled back, changes nothing on the equipment", () => {
    const eq = build("Lamp", "light_onoff", relay(former));
    const before = equipments.getByIdWithDetails(eq.id)!.dataBindings;
    announce("Lamp 0", relay("on_off_state"));
    expect(equipments.getByIdWithDetails(eq.id)!.dataBindings).toEqual(before);
    announce("Lamp 0", relay(former));
    expect(equipments.getByIdWithDetails(eq.id)!.dataBindings).toEqual(before);
  });

  it("a room counts its lamps that are on, and not its pump", () => {
    const lamp = build("Lamp", "light_onoff", relay(former));
    build("Pump", "pool_pump", relay(former));
    for (const name of ["Lamp 0", "Pump 0"]) {
      devices.updateDeviceData("test", name, { state: "ON" });
    }
    aggregator.computeAll();
    const room = aggregator.getByZoneId(lamp.zoneId)!;
    expect([room.lightsOn, room.lightsTotal]).toEqual([1, 1]);
    const root = zones.getAll().find((z) => z.name === "Zone Pump")!;
    expect(aggregator.getByZoneId(root.id)!.lightsTotal).toBe(0);
  });
});

// The relay of a plug and the machine it feeds now have the same order: cutting
// the plug would cut a compressor's mains, or a TV's.
describe("a machine bound with the plug that meters it (spec 264)", () => {
  it.each([
    ["plug chosen first", (n: string) => [plug(n), airConditioner("power")], "PAC 1"],
    ["plug chosen last", (n: string) => [airConditioner("power"), plug(n)], "PAC 0"],
  ])("the zone switches the air conditioner, not its plug: %s", async (_, shapes, unit) => {
    for (const name of [former, "on_off_state"]) {
      sent.length = 0;
      const pac = build("PAC", "thermostat", ...shapes(name));
      await equipments.executeZoneOrder([pac.zoneId], "allThermostatsPowerOff");
      expect(sent).toEqual([`${unit}.power=false`]);
      equipments.delete(pac.id);
    }
  });

  it("also when it was bound by hand, the plug before the unit", async () => {
    const pac = equipments.create({
      name: "PAC",
      type: "thermostat",
      zoneId: zones.create({ name: "Séjour" }).id,
    });
    const order = (id: string) => devices.getByIdWithDetails(id)!.orders[0].id;
    const unit = announce("Unit", airConditioner("power"));
    equipments.addOrderBinding(pac.id, order(announce("Plug", plug(former))), "plug");
    equipments.addOrderBinding(pac.id, order(unit), "power");
    const setpoint = devices.getByIdWithDetails(unit)!.data.find((d) => d.category === "setpoint")!;
    equipments.addDataBinding(pac.id, setpoint.id, "setpoint");
    expect(commands(pac.id)).toEqual(["plug: undefined", "power: toggle_power"]);
    await equipments.executeZoneOrder([pac.zoneId], "allThermostatsPowerOff");
    expect(sent).toEqual(["Unit.power=false"]);
  });

  it("`state` is the TV's own order, whichever was chosen first", async () => {
    const eq = build("TV", "media_player", plug(former), tv("power"));
    expect(commands(eq.id)).toEqual([
      "mute: toggle_mute",
      "state: toggle_power",
      "state_2: undefined",
    ]);
    await equipments.executeOrder(eq.id, "state", true);
    expect(sent).toEqual(["TV 1.power=true"]);
    // The plug's is still there for who asks for it.
    await equipments.executeOrder(eq.id, "state_2", "OFF");
    expect(sent).toEqual(["TV 1.power=true", "TV 0.state=OFF"]);
  });

  // A SUPLA thermostat has a setpoint and nothing to switch it.
  it.each([former, "on_off_state"])(
    "a machine that has no on/off of its own is not switched by its plug (%s)",
    async (name) => {
      const setpoint: Shape = {
        data: [["target", "setpoint", "number"]],
        orders: [["target", "set_setpoint", "number"]],
      };
      const volume: Shape = { data: [["level", "media_volume", "number"]], orders: [] };
      const heating = build("Heating", "thermostat", setpoint, plug(name));
      await equipments.executeZoneOrder([heating.zoneId], "allThermostatsPowerOff");
      const soundbar = build("Soundbar", "media_player", plug(name), volume);
      for (const eq of [heating, soundbar]) {
        const details = equipments.getByIdWithDetails(eq.id)!;
        expect(details.orderBindings.map((o) => o.category)).not.toContain("toggle_power");
        expect(supportedIntents(details).map((i) => i.intent)).not.toContain("turn_off");
      }
      expect(commands(soundbar.id)).toEqual(["state_2: undefined"]);
      expect(sent).toEqual([]);
    },
  );

  it("a thermostat bound by hand to its on/off alone is still switched", async () => {
    const zoneId = zones.create({ name: "Cave" }).id;
    const pac = equipments.create({ name: "PAC", type: "thermostat", zoneId });
    const unit = devices.getByIdWithDetails(announce("Unit", airConditioner("power")))!;
    equipments.addOrderBinding(pac.id, unit.orders.find((o) => o.key === "power")!.id, "power");
    await equipments.executeZoneOrder([zoneId], "allThermostatsPowerOff");
    expect(sent).toEqual(["Unit.power=false"]);
  });

  it("a TV that is only a plug is switched by that plug", async () => {
    const eq = build("TV", "media_player", plug(former));
    expect(commands(eq.id)).toEqual(["state: toggle_power"]);
  });
});

// Spec 271: the same promise for the categories merged then.
const pointsOf = (data: Point[], orders: Point[] = []): Shape => ({ data, orders });
const MERGED: [string, EquipmentType, Shape, Shape, string[], string[]][] = [
  [
    "a pool heat pump",
    "pool_heat_pump",
    pointsOf(
      [
        ["water", "pool_water_temperature", "number"],
        ["mode", "appliance_state", "enum"],
        ["setpoint", "pool_temperature_setpoint", "number"],
      ],
      [["setpoint", "set_pool_temperature_setpoint", "number"]],
    ),
    pointsOf(
      [
        ["water", "temperature_water", "number"],
        ["mode", "operation_mode", "enum"],
        ["setpoint", "setpoint", "number"],
      ],
      [["setpoint", "set_setpoint", "number"]],
    ),
    ["mode: operation_mode", "setpoint: setpoint", "temperature: temperature_water"],
    ["setpoint: set_setpoint"],
  ],
  [
    "a car",
    "electric_vehicle",
    pointsOf(
      [
        ["soc", "ev_battery_level", "number"],
        ["autonomy", "ev_range", "number"],
      ],
      [["hvac", "ev_wake", "boolean"]],
    ),
    pointsOf(
      [
        ["soc", "battery_level", "number"],
        ["autonomy", "ev_range", "number"],
      ],
      [["hvac", "wake", "boolean"]],
    ),
    ["battery_level: battery_level", "range: ev_range"],
    ["wake: wake"],
  ],
  [
    "a charger",
    "ev_charger",
    pointsOf(
      [
        ["charge", "appliance_state", "boolean"],
        ["vehicle", "ev_vehicle_state", "enum"],
        ["session", "ev_session_energy", "number"],
      ],
      [["charge", "toggle_power", "boolean"]],
    ),
    pointsOf(
      [
        ["charge", "on_off_state", "boolean"],
        ["vehicle", "ev_vehicle_state", "enum"],
        ["session", "session_energy", "number"],
      ],
      [["charge", "toggle_power", "boolean"]],
    ),
    ["session_energy: session_energy", "state: on_off_state", "vehicle: ev_vehicle_state"],
    ["state: toggle_power"],
  ],
  [
    "a display",
    "display",
    pointsOf([["brightness", "display_brightness", "number"]], [["wake", "display_wake", "text"]]),
    pointsOf([["brightness", "display_brightness", "number"]], [["wake", "wake", "text"]]),
    ["brightness: display_brightness"],
    ["wake: wake"],
  ],
  [
    "a home battery",
    "home_battery",
    pointsOf([
      ["power", "battery_power", "number"],
      ["soc", "home_battery_level", "number"],
    ]),
    pointsOf([
      ["power", "battery_power", "number"],
      ["soc", "battery_level", "number"],
    ]),
    ["battery_level: battery_level", "battery_power: battery_power"],
    [],
  ],
  [
    "a washing machine",
    "washing_machine",
    pointsOf([
      ["machine", "appliance_state", "enum"],
      ["used", "cycle_energy", "number"],
    ]),
    pointsOf([
      ["machine", "appliance_state", "enum"],
      ["used", "session_energy", "number"],
    ]),
    ["cycle_energy: session_energy", "state: appliance_state"],
    [],
  ],
  // The same plugin before and after: Sowel itself tells the word of a door.
  ...(["door", "window"] as const).map((type): (typeof MERGED)[number] => {
    const motor = pointsOf([["state", "generic", "text"]], [["state", "shutter_move", "enum"]]);
    return [
      `a motorised ${type}`,
      type,
      motor,
      motor,
      ["state: opening_state"],
      ["state: shutter_move"],
    ];
  }),
];

describe("categories merged by spec 271", () => {
  it.each(MERGED)("%s: an older plugin gives the same", (_, type, old, now, data, orders) => {
    for (const [name, shape] of [
      ["Old", old],
      ["New", now],
    ] as const) {
      const { id } = build(name, type, shape);
      expect(readings(id)).toEqual(data);
      expect(commands(id)).toEqual(orders);
      // A house has one home battery at most.
      equipments.delete(id);
    }
  });

  it.each(MERGED)("%s: stored by 1.109.0, repaired once and for good", (_, type, old, now) => {
    const { id } = build("House", type, now);
    const bindings = () =>
      ["data_bindings", "order_bindings"].map((table) =>
        db.prepare(`SELECT * FROM ${table} ORDER BY id`).all(),
      );
    const expected = [readings(id), commands(id)];
    // What 1.109.0 left: its own names on the devices, and no override of today.
    for (const [key, category] of old.data) {
      db.prepare("UPDATE device_data SET category = ? WHERE key = ?").run(category, key);
    }
    for (const [key, category] of old.orders) {
      db.prepare("UPDATE device_orders SET category = ? WHERE key = ?").run(category, key);
    }
    db.exec("UPDATE data_bindings SET category_override = NULL");
    const before = bindings() as { id: string; alias: string }[][];
    const start = () => {
      equipments.repairFormerNames();
      equipments.repairMeasureCategories();
    };
    start();
    expect([readings(id), commands(id)]).toEqual(expected);
    // Categories only: the same bindings, under the same roles.
    const roles = (rows: { id: string; alias: string }[][]) =>
      rows.map((table) => table.map((b) => [b.id, b.alias]));
    const once = bindings() as { id: string; alias: string }[][];
    expect(roles(once)).toEqual(roles(before));
    start();
    expect(bindings()).toEqual(once);
  });

  it("keeps the meaning an owner gave a probe, under its current name", () => {
    const { id } = build(
      "Probe",
      "sensor",
      pointsOf([["temperature", "temperature_other", "number"]]),
    );
    db.exec("UPDATE data_bindings SET user_category = 'pool_water_temperature'");
    equipments.repairFormerNames();
    expect(readings(id)).toEqual(["temperature: temperature_water"]);
  });

  it("the shutters of a zone close, and the pool cover with them never", async () => {
    const shutter = pointsOf(
      [["position", "shutter_position", "number"]],
      [
        ["state", "shutter_move", "enum"],
        ["position", "set_shutter_position", "number"],
      ],
    );
    const zoneId = zones.create({ name: "Jardin" }).id;
    for (const [name, type] of [
      ["Volet", "shutter"],
      ["Couverture", "pool_cover"],
    ] as const) {
      equipments.createWithAutoBindings({
        name,
        type,
        zoneId,
        deviceIds: [announce(name, shutter)],
      });
    }
    await equipments.executeZoneOrder([zoneId], "allShuttersClose");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/^Volet\./);
  });
});

describe("repairFormerNames (spec 264)", () => {
  /** The database as an older Sowel left it. */
  function age() {
    db.exec(`UPDATE device_data SET category = 'light_state' WHERE type = 'enum' AND key = 'state' AND category = 'on_off_state';
             UPDATE device_data SET category = 'power' WHERE category = 'on_off_state';`);
    const override = db.prepare(
      `UPDATE data_bindings SET category_override = ? WHERE alias = ?
       AND equipment_id IN (SELECT id FROM equipments WHERE type = ?)`,
    );
    override.run("appliance_state", "state", "thermostat");
    override.run("generic", "on", "washing_machine");
    override.run("solar_state", "solar_state", "water_heater");
    db.exec(`UPDATE device_orders SET category = 'light_toggle' WHERE type = 'enum';
             UPDATE order_bindings SET category_override = 'pool_pump_toggle' WHERE equipment_id
               IN (SELECT id FROM equipments WHERE type = 'pool_pump');`);
  }

  it("a house stored by an older Sowel reads like a new one, at once and for good", () => {
    const house = [
      build("Lamp", "light_onoff", relay("on_off_state")),
      build("Washer", "washing_machine", plug("on_off_state"), washer("on_off_state")),
      build("TV", "media_player", tv("on_off_state")),
      build("Pump", "pool_pump", relay("on_off_state")),
    ];
    // Bound as the interface does: `state`, beside the watts of a clamp.
    const pac = equipments.create({
      name: "PAC",
      type: "thermostat",
      zoneId: zones.create({ name: "Séjour" }).id,
    });
    const unit = devices.getByIdWithDetails(announce("PAC", airConditioner("on_off_state")))!;
    equipments.addDataBinding(pac.id, unit.data.find((d) => d.key === "power")!.id, "state");
    const heater = build("Heater", "water_heater", relay("on_off_state"));
    const solar = devices.getByIdWithDetails(announce("Solar", relay("on_off_state")))!;
    equipments.addDataBinding(heater.id, solar.data[0].id, "solar_state");

    const all = [...house, pac, heater].map((e) => e.id);
    const state = (id: string) => [readings(id), commands(id)];
    const expected = all.map(state);
    expect(readings(heater.id)).toContain("solar_state: solar_state");

    age();
    expect(readings(pac.id)).toEqual(["state: appliance_state"]);
    expect(commands(house[0].id)).toEqual(["state: light_toggle"]);
    expect(commands(house[3].id)).toEqual(["state: pool_pump_toggle"]);
    equipments.repairFormerNames();
    expect(all.map(state)).toEqual(expected);
    const stored = () =>
      ["data_bindings", "order_bindings", "device_data", "device_orders"].map((table) =>
        db.prepare(`SELECT * FROM ${table} ORDER BY id`).all(),
      );
    const once = stored();
    equipments.repairFormerNames();
    expect(stored()).toEqual(once);
  });

  it("leaves watts, and what a machine is doing, alone", () => {
    const eq = build("Washer", "washing_machine", plug("on_off_state"), washer("on_off_state"));
    age();
    equipments.repairFormerNames();
    expect(readings(eq.id)).toEqual([
      "energy: energy",
      "on: on_off_state",
      "power: power",
      "state: appliance_state",
    ]);
  });
});

describe("a recipe package (spec 264)", () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

  /** Loads a recipe from a package on disk. */
  async function load(sowelVersion: string | undefined): Promise<RecipeManager> {
    const dir = mkdtempSync(join(tmpdir(), "sowel-recipe-"));
    dirs.push(dir);
    mkdirSync(join(dir, "dist"));
    writeFileSync(
      join(dir, "dist/index.js"),
      `export const createRecipe = () => ({
         id: "watch", name: "Watch", description: "",
         slots: [{ id: "eq", name: "", description: "", type: "equipment", required: false }],
         publishes: [{ slot: "eq", alias: "wet", type: "boolean", category: "light_state" }],
         validate() {},
         createInstance: (_params, ctx) => { globalThis.__watch = ctx; return { stop() {} }; },
       });`,
    );
    const recipes = new RecipeManager(
      db,
      bus,
      equipments,
      zones,
      aggregator,
      {} as SunlightManager,
      null,
      logger,
    );
    const packages = {
      getPackageDir: () => dir,
      getById: () => ({ enabled: true, manifest: { sowelVersion } }),
    } as unknown as PackageManager;
    await new RecipeLoader(packages, recipes, logger).loadNewlyInstalled("watch");
    return recipes;
  }

  /** The context an instance of that recipe gets. */
  async function contextOf(sowelVersion: string | undefined): Promise<RecipeContext> {
    const recipes = await load(sowelVersion);
    recipes.createInstance("watch", {});
    return (globalThis as unknown as { __watch: RecipeContext }).__watch;
  }

  it.each([
    ["for an older Sowel reads the former names", undefined, "light_state", "light_toggle"],
    ["for an older Sowel reads the former names", ">=1.108.0", "light_state", "light_toggle"],
    ["for this Sowel reads the current names", ">=1.109.0", "on_off_state", "toggle_power"],
  ])("written %s (%s)", async (_, version, category, order) => {
    const lamp = build("Lamp", "light_onoff", relay("on_off_state"));
    const ctx = await contextOf(version);
    const manager = ctx.equipmentManager;
    expect(manager.getDataBindingsWithValues(lamp.id)[0].category).toBe(category);
    expect(manager.getByIdWithDetails(lamp.id)!.dataBindings[0].category).toBe(category);
    expect(manager.getAllWithDetails()[0].dataBindings[0].category).toBe(category);
    expect(manager.getByIdWithDetails(lamp.id)!.orderBindings[0].category).toBe(order);
    expect(manager.getOrderBindingsWithDetails(lamp.id)[0].category).toBe(order);
    // The rest of Sowel never sees the former names.
    expect(readings(lamp.id)).toEqual(["state: on_off_state"]);
    expect(commands(lamp.id)).toEqual(["state: toggle_power"]);
  });

  it("written for an older Sowel publishes under the current name", async () => {
    const recipes = await load(undefined);
    expect(recipes.getRecipes().find((r) => r.id === "watch")!.publishes).toMatchObject([
      { alias: "wet", category: "on_off_state" },
    ]);
  });

  it("an older one still finds a lit lamp bound under a name of its own", async () => {
    const ctx = await contextOf(undefined);
    const lamp = equipments.create({
      name: "Lamp",
      type: "light_onoff",
      zoneId: zones.create({ name: "Bureau" }).id,
    });
    const device = devices.getByIdWithDetails(announce("Ceiling", relay(former)))!;
    equipments.addDataBinding(lamp.id, device.data[0].id, "ceiling");
    expect(isAnyLightOn([lamp.id], ctx)).toBe(false);
    devices.updateDeviceData("test", "Ceiling", { state: "ON" });
    expect(isAnyLightOn([lamp.id], ctx)).toBe(true);
    equipments.addOrderBinding(lamp.id, device.orders[0].id, "ceiling");
    expect(turnOffLights([lamp.id], ctx)).toEqual([]);
    await vi.waitFor(() => expect(sent).toEqual(["Ceiling.state=OFF"]));
  });
});

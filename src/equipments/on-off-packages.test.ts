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

// Specs 264 and 271: what the packages publish, bound, ordered and read by a
// recipe. Everything here goes through the real managers and a real database.

const logger = createLogger("silent").logger;

type Point = [key: string, category: string, type: string];
interface Shape {
  data: Point[];
  orders: Point[];
}

/** What the published plugins declare. */
const relay: Shape = {
  data: [["state", "on_off_state", "enum"]],
  orders: [["state", "toggle_power", "enum"]],
};
const plug: Shape = {
  data: [
    ["state", "on_off_state", "enum"],
    ["power", "power", "number"],
    ["energy", "energy", "number"],
  ],
  orders: [["state", "toggle_power", "enum"]],
};
const airConditioner: Shape = {
  data: [
    ["power", "on_off_state", "boolean"],
    ["targetTemperature", "setpoint", "number"],
    ["insideTemperature", "temperature", "number"],
  ],
  orders: [
    ["power", "toggle_power", "boolean"],
    ["targetTemperature", "set_setpoint", "number"],
  ],
};
const tv: Shape = {
  data: [
    ["power", "on_off_state", "boolean"],
    ["volume", "media_volume", "number"],
    ["mute", "media_mute", "boolean"],
  ],
  orders: [
    ["power", "toggle_power", "boolean"],
    ["mute", "toggle_mute", "boolean"],
  ],
};
const washer: Shape = {
  data: [
    ["power", "on_off_state", "boolean"],
    ["state", "appliance_state", "enum"],
  ],
  orders: [],
};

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

const CASES: [string, EquipmentType, Shape[], string[]][] = [
  ["a lamp", "light_onoff", [relay], ["state: on_off_state"]],
  ["a plug", "switch", [plug], ["energy: energy", "power: power", "state: on_off_state"]],
  ["a valve", "water_valve", [relay], ["state: on_off_state"]],
  ["a water heater", "water_heater", [relay], ["state: on_off_state"]],
  ["a charger behind a relay", "ev_charger", [relay], ["state: on_off_state"]],
  [
    "an air conditioner",
    "thermostat",
    [airConditioner],
    ["setpoint: setpoint", "state: on_off_state", "temperature: temperature"],
  ],
  [
    "a TV",
    "media_player",
    [tv],
    ["mute: media_mute", "state: on_off_state", "volume: media_volume"],
  ],
  [
    "a TV on a metering plug",
    "media_player",
    [plug, tv],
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
    [{ data: [["power", "on_off_state", "boolean"]], orders: [] }],
    ["on: on_off_state"],
  ],
  [
    "a washer on a metering plug",
    "washing_machine",
    [plug, washer],
    ["energy: energy", "on: on_off_state", "power: power", "state: appliance_state"],
  ],
];

describe("one on/off for every equipment (spec 264)", () => {
  it.each(CASES)("%s", (_, type, shapes, expected) => {
    expect(readings(build("New", type, ...shapes).id)).toEqual(expected);
  });

  it("a pump, bound to a relay of any plugin, has the one on/off order", () => {
    expect(commands(build("Pump", "pool_pump", relay).id)).toEqual(["state: toggle_power"]);
  });

  it("all the lamps of a room switch, one by one or by the zone", async () => {
    const lamp = build("Lamp", "light_onoff", relay);
    await equipments.executeOrder(lamp.id, "state", "ON");
    await equipments.executeZoneOrder([lamp.zoneId], "allLightsOff");
    expect(sent).toEqual(["Lamp 0.state=ON", "Lamp 0.state=OFF"]);
  });

  it("a room counts its lamps that are on, and not its pump", () => {
    const lamp = build("Lamp", "light_onoff", relay);
    build("Pump", "pool_pump", relay);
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
    ["plug chosen first", [plug, airConditioner], "PAC 1"],
    ["plug chosen last", [airConditioner, plug], "PAC 0"],
  ])("the zone switches the air conditioner, not its plug: %s", async (_, shapes, unit) => {
    const pac = build("PAC", "thermostat", ...shapes);
    await equipments.executeZoneOrder([pac.zoneId], "allThermostatsPowerOff");
    expect(sent).toEqual([`${unit}.power=false`]);
  });

  it("also when it was bound by hand, the plug before the unit", async () => {
    const pac = equipments.create({
      name: "PAC",
      type: "thermostat",
      zoneId: zones.create({ name: "Séjour" }).id,
    });
    const order = (id: string) => devices.getByIdWithDetails(id)!.orders[0].id;
    const unit = announce("Unit", airConditioner);
    equipments.addOrderBinding(pac.id, order(announce("Plug", plug)), "plug");
    equipments.addOrderBinding(pac.id, order(unit), "power");
    const setpoint = devices.getByIdWithDetails(unit)!.data.find((d) => d.category === "setpoint")!;
    equipments.addDataBinding(pac.id, setpoint.id, "setpoint");
    expect(commands(pac.id)).toEqual(["plug: undefined", "power: toggle_power"]);
    await equipments.executeZoneOrder([pac.zoneId], "allThermostatsPowerOff");
    expect(sent).toEqual(["Unit.power=false"]);
  });

  it("`state` is the TV's own order, whichever was chosen first", async () => {
    const eq = build("TV", "media_player", plug, tv);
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
  it("a machine that has no on/off of its own is not switched by its plug", async () => {
    const setpoint: Shape = {
      data: [["target", "setpoint", "number"]],
      orders: [["target", "set_setpoint", "number"]],
    };
    const volume: Shape = { data: [["level", "media_volume", "number"]], orders: [] };
    const heating = build("Heating", "thermostat", setpoint, plug);
    await equipments.executeZoneOrder([heating.zoneId], "allThermostatsPowerOff");
    const soundbar = build("Soundbar", "media_player", plug, volume);
    for (const eq of [heating, soundbar]) {
      const details = equipments.getByIdWithDetails(eq.id)!;
      expect(details.orderBindings.map((o) => o.category)).not.toContain("toggle_power");
      expect(supportedIntents(details).map((i) => i.intent)).not.toContain("turn_off");
    }
    expect(commands(soundbar.id)).toEqual(["state_2: undefined"]);
    expect(sent).toEqual([]);
  });

  it("a thermostat bound by hand to its on/off alone is still switched", async () => {
    const zoneId = zones.create({ name: "Cave" }).id;
    const pac = equipments.create({ name: "PAC", type: "thermostat", zoneId });
    const unit = devices.getByIdWithDetails(announce("Unit", airConditioner))!;
    equipments.addOrderBinding(pac.id, unit.orders.find((o) => o.key === "power")!.id, "power");
    await equipments.executeZoneOrder([zoneId], "allThermostatsPowerOff");
    expect(sent).toEqual(["Unit.power=false"]);
  });

  it("a TV that is only a plug is switched by that plug", async () => {
    const eq = build("TV", "media_player", plug);
    expect(commands(eq.id)).toEqual(["state: toggle_power"]);
  });
});

// Spec 271: the categories that no longer repeat their equipment.
const pointsOf = (data: Point[], orders: Point[] = []): Shape => ({ data, orders });
const MERGED: [string, EquipmentType, Shape, string[], string[]][] = [
  [
    "a pool heat pump",
    "pool_heat_pump",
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
    pointsOf([["brightness", "display_brightness", "number"]], [["wake", "wake", "text"]]),
    ["brightness: display_brightness"],
    ["wake: wake"],
  ],
  [
    "a home battery",
    "home_battery",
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
      ["used", "session_energy", "number"],
    ]),
    ["cycle_energy: session_energy", "state: appliance_state"],
    [],
  ],
  // The plugin says `generic`: only Sowel knows that the motor moves a door.
  ...(["door", "window"] as const).map((type): (typeof MERGED)[number] => {
    const motor = pointsOf([["state", "generic", "text"]], [["state", "shutter_move", "enum"]]);
    return [`a motorised ${type}`, type, motor, ["state: opening_state"], ["state: shutter_move"]];
  }),
];

describe("categories merged by spec 271", () => {
  it.each(MERGED)("%s", (_, type, shape, data, orders) => {
    const { id } = build("House", type, shape);
    expect(readings(id)).toEqual(data);
    expect(commands(id)).toEqual(orders);
  });

  it.each(["door", "window"] as const)(
    "a %s bound before Sowel knew its end state gets it at startup",
    (type) => {
      const motor = pointsOf([["state", "generic", "text"]], [["state", "shutter_move", "enum"]]);
      const { id } = build("House", type, motor);
      db.exec("UPDATE data_bindings SET category_override = NULL");
      expect(readings(id)).toEqual(["state: generic"]);
      equipments.repairMeasureCategories();
      expect(readings(id)).toEqual(["state: opening_state"]);
    },
  );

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

describe("a recipe package (spec 264)", () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

  /** Loads a recipe from a package on disk. */
  async function load(): Promise<RecipeManager> {
    const dir = mkdtempSync(join(tmpdir(), "sowel-recipe-"));
    dirs.push(dir);
    mkdirSync(join(dir, "dist"));
    writeFileSync(
      join(dir, "dist/index.js"),
      `export const createRecipe = () => ({
         id: "watch", name: "Watch", description: "",
         slots: [{ id: "eq", name: "", description: "", type: "equipment", required: false }],
         publishes: [{ slot: "eq", alias: "wet", type: "boolean", category: "on_off_state" }],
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
      getById: () => ({ enabled: true, manifest: {} }),
    } as unknown as PackageManager;
    await new RecipeLoader(packages, recipes, logger).loadNewlyInstalled("watch");
    return recipes;
  }

  /** The context an instance of that recipe gets. */
  async function context(): Promise<RecipeContext> {
    const recipes = await load();
    recipes.createInstance("watch", {});
    return (globalThis as unknown as { __watch: RecipeContext }).__watch;
  }

  it("reads what Sowel stores, and publishes what it declares", async () => {
    const lamp = build("Lamp", "light_onoff", relay);
    const { equipmentManager } = await context();
    expect(equipmentManager).toBe(equipments);
    const recipes = await load();
    expect(recipes.getRecipes().find((r) => r.id === "watch")!.publishes).toMatchObject([
      { alias: "wet", category: "on_off_state" },
    ]);
    expect(readings(lamp.id)).toEqual(["state: on_off_state"]);
  });

  it("finds a lit lamp bound under a name of its own", async () => {
    const ctx = await context();
    const lamp = equipments.create({
      name: "Lamp",
      type: "light_onoff",
      zoneId: zones.create({ name: "Bureau" }).id,
    });
    const device = devices.getByIdWithDetails(announce("Ceiling", relay))!;
    equipments.addDataBinding(lamp.id, device.data[0].id, "ceiling");
    expect(isAnyLightOn([lamp.id], ctx)).toBe(false);
    devices.updateDeviceData("test", "Ceiling", { state: "ON" });
    expect(isAnyLightOn([lamp.id], ctx)).toBe(true);
    equipments.addOrderBinding(lamp.id, device.orders[0].id, "ceiling");
    expect(turnOffLights([lamp.id], ctx)).toEqual([]);
    await vi.waitFor(() => expect(sent).toEqual(["Ceiling.state=OFF"]));
  });
});

import Database from "better-sqlite3";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import { DeviceManager, type DiscoveredDevice } from "../devices/device-manager.js";
import type { PackageManager } from "../packages/package-manager.js";
import { isAnyLightOn } from "../recipes/engine/light-helpers.js";
import type { RecipeContext } from "../recipes/engine/recipe.js";
import { RecipeManager } from "../recipes/engine/recipe-manager.js";
import { RecipeLoader } from "../recipes/recipe-loader.js";
import type { EquipmentType } from "../shared/types.js";
import { applyMigrations } from "../test-helpers/migrations.js";
import { ZoneAggregator } from "../zones/zone-aggregator.js";
import { ZoneManager } from "../zones/zone-manager.js";
import type { SunlightManager } from "../zones/sunlight-manager.js";
import { EquipmentManager } from "./equipment-manager.js";

// Spec 264 — a user updates Sowel and none of the packages, or the packages
// first, or restores an older backup: the house must be the same. Everything
// here goes through the real managers and a real database.

const logger = createLogger("silent").logger;

type Point = [key: string, category: string, type: string];
interface Shape {
  data: Point[];
  orders: Point[];
}

/** What the published plugins declare. `ON_OFF` is where the former name was. */
const relay = (onOff: string): Shape => ({
  data: [["state", onOff, "enum"]],
  orders: [["state", "light_toggle", "enum"]],
});
const plug = (onOff: string): Shape => ({
  data: [
    ["state", onOff, "enum"],
    ["power", "power", "number"],
    ["energy", "energy", "number"],
  ],
  orders: [["state", "toggle_power", "enum"]],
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

beforeEach(() => {
  db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  applyMigrations(db);
  bus = new EventBus(logger);
  devices = new DeviceManager(db, bus, logger);
  zones = new ZoneManager(db, bus, logger);
  equipments = new EquipmentManager(
    db,
    bus,
    { getById: () => undefined } as never,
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
    ["insideTemperature: temperature", "power: on_off_state", "targetTemperature: setpoint"],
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
    expect(readings(build("Old", type, ...shapes(old)).id)).toEqual(expected);
    expect(readings(build("New", type, ...shapes("on_off_state")).id)).toEqual(expected);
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

describe("repairOnOffCategories (spec 264)", () => {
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
  }

  it("a house stored by an older Sowel reads like a new one, at once and for good", () => {
    const house = [
      build("Lamp", "light_onoff", relay("on_off_state")),
      build("Washer", "washing_machine", plug("on_off_state"), washer("on_off_state")),
      build("TV", "media_player", tv("on_off_state")),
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
    const expected = all.map(readings);
    expect(readings(heater.id)).toContain("solar_state: solar_state");

    age();
    expect(all.map(readings)).not.toEqual(expected);
    expect(readings(pac.id)).toEqual(["state: appliance_state"]);
    equipments.repairOnOffCategories();
    expect(all.map(readings)).toEqual(expected);
    const stored = db.prepare("SELECT * FROM data_bindings ORDER BY id").all();
    equipments.repairOnOffCategories();
    expect(db.prepare("SELECT * FROM data_bindings ORDER BY id").all()).toEqual(stored);
  });

  it("leaves watts, and what a machine is doing, alone", () => {
    const eq = build("Washer", "washing_machine", plug("on_off_state"), washer("on_off_state"));
    age();
    equipments.repairOnOffCategories();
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
    ["for an older Sowel reads the former name", undefined, "light_state"],
    ["for an older Sowel reads the former name", ">=1.108.0", "light_state"],
    ["for this Sowel reads the current name", ">=1.109.0", "on_off_state"],
  ])("written %s (%s)", async (_, version, category) => {
    const lamp = build("Lamp", "light_onoff", relay("on_off_state"));
    const ctx = await contextOf(version);
    const manager = ctx.equipmentManager;
    expect(manager.getDataBindingsWithValues(lamp.id)[0].category).toBe(category);
    expect(manager.getByIdWithDetails(lamp.id)!.dataBindings[0].category).toBe(category);
    expect(manager.getAllWithDetails()[0].dataBindings[0].category).toBe(category);
    // The rest of Sowel never sees the former name.
    expect(readings(lamp.id)).toEqual(["state: on_off_state"]);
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
  });
});

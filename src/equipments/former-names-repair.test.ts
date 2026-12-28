import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BackupManager } from "../backup/backup-manager.js";
import { EventBus } from "../core/event-bus.js";
import type { InfluxClient } from "../core/influx-client.js";
import { createLogger } from "../core/logger.js";
import { DeviceManager, type DiscoveredDevice } from "../devices/device-manager.js";
import type { EquipmentType } from "../shared/types.js";
import { applyMigrations } from "../test-helpers/migrations.js";
import { ZoneManager } from "../zones/zone-manager.js";
import { EquipmentManager } from "./equipment-manager.js";

// A home on 1.109.0 or older that updates straight to this version, or restores
// a backup of that time. Its plugins are up to date: Sowel no longer reads a
// former name from them. Goes with `repairFormerNames` and `former-names.ts`.

const logger = createLogger("silent").logger;

type Version = "1.108.0" | "1.109.0";
/** `[key, type, today's category, its name in 1.109.0, and in 1.108.0]`; the same when left out. */
type Point = [key: string, type: string, now: string, v109?: string, v108?: string];
type Equipment = [name: string, type: EquipmentType, data: Point[], orders?: Point[]];

const TOGGLE: Point = ["state", "enum", "toggle_power", "toggle_power", "light_toggle"];
const RELAY: Point = ["state", "enum", "on_off_state", "on_off_state", "light_state"];
const POWER: Point = ["power", "boolean", "on_off_state", "on_off_state", "power"];

const HOUSE: Equipment[] = [
  ["Lamp", "light_onoff", [RELAY], [TOGGLE]],
  ["Valve", "water_valve", [RELAY], [["state", "enum", "toggle_power", undefined, "valve_toggle"]]],
  ["Pump", "pool_pump", [RELAY], [TOGGLE]],
  ["Plug", "switch", [RELAY, ["power", "number", "power"]], [TOGGLE]],
  ["TV", "media_player", [POWER, ["volume", "number", "media_volume"]]],
  [
    "Air conditioner",
    "thermostat",
    [POWER, ["target", "number", "setpoint"], ["inside", "number", "temperature"]],
    [
      ["power", "boolean", "toggle_power"],
      ["target", "number", "set_setpoint"],
    ],
  ],
  [
    "Washer",
    "washing_machine",
    [
      POWER,
      ["machine", "enum", "appliance_state"],
      ["used", "number", "session_energy", "cycle_energy"],
    ],
  ],
  [
    "Heat pump",
    "pool_heat_pump",
    [
      ["water", "number", "temperature_water", "pool_water_temperature"],
      ["mode", "enum", "operation_mode", "appliance_state"],
      ["setpoint", "number", "setpoint", "pool_temperature_setpoint"],
    ],
    [["setpoint", "number", "set_setpoint", "set_pool_temperature_setpoint"]],
  ],
  [
    "Car",
    "electric_vehicle",
    [
      ["soc", "number", "battery_level", "ev_battery_level"],
      ["autonomy", "number", "ev_range"],
    ],
    [["hvac", "boolean", "wake", "ev_wake"]],
  ],
  [
    "Charger",
    "ev_charger",
    [
      ["charge", "boolean", "on_off_state", "appliance_state"],
      ["vehicle", "enum", "ev_vehicle_state"],
      ["session", "number", "session_energy", "ev_session_energy"],
    ],
    [["charge", "boolean", "toggle_power"]],
  ],
  [
    "Display",
    "display",
    [["brightness", "number", "display_brightness"]],
    [["wake", "text", "wake", "display_wake"]],
  ],
  [
    "Battery",
    "home_battery",
    [
      ["power", "number", "battery_power"],
      ["soc", "number", "battery_level", "home_battery_level"],
    ],
  ],
  // The plugin says `generic`, then and now: only Sowel knows it is a door.
  ["Door", "door", [["state", "text", "generic"]], [["state", "enum", "shutter_move"]]],
  // The owner said what this probe measures: see `age`.
  ["Probe", "sensor", [["temperature", "number", "temperature_other"]]],
];

let db: Database.Database;
let devices: DeviceManager;
let equipments: EquipmentManager;
let zones: ZoneManager;

/** Sowel on a database, before its startup repairs. */
function open(database: Database.Database): void {
  db = database;
  const bus = new EventBus(logger);
  devices = new DeviceManager(db, bus, logger);
  zones = new ZoneManager(db, bus, logger);
  equipments = new EquipmentManager(db, bus, { getById: () => null } as never, devices, logger);
}

function empty(): Database.Database {
  const database = new Database(":memory:");
  database.pragma("foreign_keys = ON");
  applyMigrations(database);
  return database;
}

/** What `src/index.ts` does at each start. */
function start(): void {
  equipments.repairFormerNames();
  equipments.repairMeasureCategories();
}

/** The plugins, up to date, announce their devices. */
function announce(): void {
  const declared = (points: Point[]) =>
    points.map(([key, type, category]) => ({ key, type, category }));
  for (const [name, , data, orders = []] of HOUSE) {
    devices.upsertFromDiscovery(
      "test",
      "test" as never,
      {
        ieeeAddress: name,
        friendlyName: name,
        data: declared(data),
        orders: declared(orders),
      } as unknown as DiscoveredDevice,
    );
  }
}

const OWNERS_CHOICE = "temperature_water";

function build(): void {
  announce();
  for (const [name, type] of HOUSE) {
    equipments.createWithAutoBindings({
      name,
      type,
      zoneId: zones.create({ name: `Zone ${name}` }).id,
      deviceIds: [devices.getAll().find((d) => d.name === name)!.id],
    });
  }
  db.prepare(`UPDATE data_bindings SET user_category = ? WHERE ${of("sensor")}`).run(OWNERS_CHOICE);
}

const of = (type: EquipmentType) =>
  `equipment_id IN (SELECT id FROM equipments WHERE type = '${type}')`;

/** The database as that version left it. */
function age(version: Version): void {
  for (const [name, , data, orders = []] of HOUSE) {
    const { id } = devices.getAll().find((d) => d.name === name)!;
    for (const [table, points] of [
      ["device_data", data],
      ["device_orders", orders],
    ] as const) {
      const rename = db.prepare(`UPDATE ${table} SET category = ? WHERE device_id = ? AND key = ?`);
      for (const [key, , now, v109 = now, v108 = v109] of points) {
        rename.run(version === "1.109.0" ? v109 : v108, id, key);
      }
    }
  }
  // The overrides of 1.110.0 did not exist.
  db.exec("UPDATE data_bindings SET category_override = NULL");
  db.exec(
    `UPDATE data_bindings SET user_category = 'pool_water_temperature' WHERE ${of("sensor")}`,
  );
  if (version === "1.109.0") return;
  // Those of 1.108.0 stood in for the on/off.
  db.exec(`
    UPDATE data_bindings SET category_override = 'appliance_state' WHERE alias = 'state' AND ${of("thermostat")};
    UPDATE data_bindings SET category_override = 'generic' WHERE alias = 'on' AND ${of("washing_machine")};
    UPDATE order_bindings SET category_override = 'pool_pump_toggle' WHERE ${of("pool_pump")};
  `);
}

/** What the home is made of: every role, with its category. */
const house = () =>
  Object.fromEntries(
    equipments
      .getAllWithDetails()
      .map((e) => [
        e.name,
        [
          ...e.dataBindings.map((b) => `${b.alias}: ${b.category}`),
          ...e.orderBindings.map((b) => `> ${b.alias}: ${b.category}`),
        ].sort(),
      ]),
  );

const TABLES = ["device_data", "device_orders", "data_bindings", "order_bindings"];
const stored = () => TABLES.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY id`).all());
const roles = () =>
  ["data_bindings", "order_bindings"].map((t) =>
    db.prepare(`SELECT id, equipment_id, alias FROM ${t} ORDER BY id`).all(),
  );

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sowel-repair-"));
  open(empty());
  build();
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const backups = () =>
  new BackupManager({
    db,
    influxClient: { isConnected: () => false, getConfig: () => null } as unknown as InfluxClient,
    logger,
    dataDir: dir,
  });

describe.each(["1.108.0", "1.109.0"] as const)("repairFormerNames, from %s", (version) => {
  it("a home that skips the versions in between reads as one of today, at once and for good", () => {
    const today = house();
    const bound = roles();
    age(version);
    expect(house()).not.toEqual(today);

    // Before any plugin has announced anything.
    start();
    expect(house()).toEqual(today);
    // Categories only: the same bindings, under the same roles.
    expect(roles()).toEqual(bound);

    announce();
    expect(house()).toEqual(today);
    const once = stored();
    start();
    expect(stored()).toEqual(once);
  });

  it("so does an old backup restored on this version", async () => {
    const today = house();
    age(version);
    await backups().exportToFile("old.zip");
    db.close();

    open(empty());
    await backups().restoreFromFile("old.zip");
    // Sowel restarts on the restored database.
    open(db);
    expect(house()).not.toEqual(today);
    start();
    expect(house()).toEqual(today);
    announce();
    expect(house()).toEqual(today);
  });
});

it("changes nothing on a home of today", () => {
  start();
  const before = stored();
  equipments.repairFormerNames();
  expect(stored()).toEqual(before);
});

it("without it, updated plugins alone do not bring the names back", () => {
  const today = house();
  age("1.108.0");
  equipments.repairMeasureCategories();
  announce();
  const now = house();
  expect(Object.keys(today).filter((name) => `${now[name]}` !== `${today[name]}`)).toEqual([
    "Air conditioner",
    "Probe",
    "Pump",
    "Washer",
  ]);
});

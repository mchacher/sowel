/**
 * Spec 245 — migration 055 on a database that already holds rows. What only its
 * alias kept out of a room's average must stay out once the alias stops counting.
 */

import Database from "better-sqlite3";
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const MIGRATIONS_DIR = resolve(import.meta.dirname ?? ".", "../../migrations");
const SUBJECT = "055_measure_categories.sql";

function run(db: Database.Database, keep: (file: string) => boolean): void {
  for (const file of readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql") && keep(f))
    .sort()) {
    db.exec(readFileSync(resolve(MIGRATIONS_DIR, file), "utf-8"));
  }
}

/** [equipment type, device key, category, alias, category override before] */
type Row = [string, string, string, string, string | null];

/** The category each row is read under once migrated. */
function migrate(rows: Row[]): string[] {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  run(db, (f) => f < SUBJECT);
  db.prepare("INSERT INTO zones (id, name) VALUES ('z', 'Z')").run();
  rows.forEach(([type, key, category, alias, override], i) => {
    db.prepare(
      `INSERT INTO devices (id, mqtt_base_topic, mqtt_name, name, source, status, integration_id, source_device_id)
       VALUES (?, ?, ?, ?, 'zigbee2mqtt', 'online', 'zigbee2mqtt', ?)`,
    ).run(`d${i}`, `t${i}`, `n${i}`, `n${i}`, `n${i}`);
    db.prepare(
      "INSERT INTO device_data (id, device_id, key, type, category) VALUES (?, ?, ?, 'number', ?)",
    ).run(`dd${i}`, `d${i}`, key, category);
    db.prepare("INSERT INTO equipments (id, name, type, zone_id) VALUES (?, ?, ?, 'z')").run(
      `e${i}`,
      `E${i}`,
      type,
    );
    db.prepare(
      `INSERT INTO data_bindings (id, equipment_id, device_data_id, alias, category_override)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(`b${i}`, `e${i}`, `dd${i}`, alias, override);
  });
  db.transaction(() => run(db, (f) => f === SUBJECT))();
  const out = db
    .prepare(
      `SELECT COALESCE(b.user_category, b.category_override, dd.category)
       FROM data_bindings b JOIN device_data dd ON dd.id = b.device_data_id ORDER BY b.id`,
    )
    .pluck()
    .all() as string[];
  db.close();
  return out;
}

describe("migration 055 — what a temperature measures", () => {
  it("gives their own category to the readings that are not a room's air", () => {
    expect(
      migrate([
        ["sensor", "device_temperature", "temperature", "device_temperature", null],
        ["sensor", "soil_temperature", "temperature", "soil_temperature", null],
        ["sensor", "soil_moisture", "humidity", "soil_moisture", null],
        ["water_heater", "temperature", "temperature", "water_temperature", null],
        ["ev_charger", "temperature", "temperature", "charger_temperature", null],
        ["pool_heat_pump", "temperature", "temperature", "temperature", null],
        ["thermostat", "target", "temperature", "setpoint", null],
      ]),
    ).toEqual([
      "temperature_device",
      "temperature_soil",
      "humidity_soil",
      "temperature_water",
      "temperature_device",
      "pool_water_temperature",
      "setpoint",
    ]);
  });

  it("leaves everything else as it was", () => {
    expect(
      migrate([
        ["sensor", "room_temp", "temperature", "room_temp", null],
        ["sensor", "humidity", "humidity", "humidity", null],
        ["thermostat", "insideTemperature", "temperature", "temperature", null],
        ["weather", "temperature", "temperature_outdoor", "temperature", null],
        ["water_heater", "state", "light_state", "solar_state", "solar_state"],
      ]),
    ).toEqual(["temperature", "humidity", "temperature", "temperature_outdoor", "solar_state"]);
  });
});

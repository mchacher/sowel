/**
 * Spec 257 — migration 058 recreates `dashboard_widgets` to let the `windows`
 * and `awnings` families through its CHECK. Tested like 029: on a database that holds rows,
 * inside a transaction, with `foreign_keys = ON`.
 */

import Database from "better-sqlite3";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const MIGRATIONS_DIR = resolve(import.meta.dirname ?? ".", "../../migrations");
const SUBJECT = "058_dashboard_windows_widget.sql";

function applyMigrationsBefore(db: Database.Database, file: string): void {
  for (const f of readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .filter((f) => f < file)) {
    db.exec(readFileSync(resolve(MIGRATIONS_DIR, f), "utf-8"));
  }
}

function applyMigration(db: Database.Database, file: string): void {
  const sql = readFileSync(resolve(MIGRATIONS_DIR, file), "utf-8");
  db.transaction(() => db.exec(sql))();
}

let db: Database.Database;

describe("migration 058 — windows and awnings widget families", () => {
  beforeEach(() => {
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    applyMigrationsBefore(db, SUBJECT);

    db.prepare("INSERT INTO zones (id, name) VALUES ('z1', 'Salon')").run();
    db.prepare(
      "INSERT INTO equipments (id, name, type, zone_id) VALUES ('e1', 'Lampe', 'light', 'z1')",
    ).run();
    db.prepare(
      "INSERT INTO recipe_instances (id, recipe_id, params) VALUES ('ri1', 'delivery-gate', '{}')",
    ).run();
    db.prepare(
      `INSERT INTO dashboard_widgets (id, type, label, icon, equipment_id, family, display_order, config, created_at)
       VALUES ('w1', 'equipment', 'Ma lampe', 'light_bulb', 'e1', NULL, 3, '{"timed":true}', '2026-01-02 03:04:05')`,
    ).run();
    db.prepare(
      `INSERT INTO dashboard_widgets (id, type, zone_id, family, display_order)
       VALUES ('w2', 'zone', 'z1', 'shutters', 7)`,
    ).run();
    db.prepare(
      `INSERT INTO dashboard_widgets (id, type, recipe_instance_id, display_order)
       VALUES ('w3', 'recipe', 'ri1', 9)`,
    ).run();
  });

  afterEach(() => db.close());

  it.each(["awnings", "windows"])("refuses the %s family before it", (family) => {
    expect(() =>
      db
        .prepare(
          "INSERT INTO dashboard_widgets (id, type, zone_id, family, display_order) VALUES ('w4', 'zone', 'z1', ?, 0)",
        )
        .run(family),
    ).toThrow(/CHECK constraint failed/);
  });

  it("carries every existing row across, column for column", () => {
    const before = db.prepare("SELECT * FROM dashboard_widgets ORDER BY id").all();
    applyMigration(db, SUBJECT);
    const after = db.prepare("SELECT * FROM dashboard_widgets ORDER BY id").all();
    expect(after).toEqual(before);
  });

  it.each(["awnings", "windows"])(
    "accepts the %s family, and still rejects an unknown one",
    (family) => {
      applyMigration(db, SUBJECT);
      db.prepare(
        "INSERT INTO dashboard_widgets (id, type, zone_id, family, display_order) VALUES ('w4', 'zone', 'z1', ?, 0)",
      ).run(family);
      expect(db.prepare("SELECT family FROM dashboard_widgets WHERE id = 'w4'").get()).toEqual({
        family,
      });
      expect(() =>
        db
          .prepare(
            "INSERT INTO dashboard_widgets (id, type, zone_id, family, display_order) VALUES ('w5', 'zone', 'z1', 'curtains', 0)",
          )
          .run(),
      ).toThrow(/CHECK constraint failed/);
    },
  );

  it("keeps the three cascades alive after the recreate", () => {
    applyMigration(db, SUBJECT);
    db.prepare("DELETE FROM equipments WHERE id = 'e1'").run();
    expect(db.prepare("SELECT id FROM dashboard_widgets WHERE id = 'w1'").get()).toBeUndefined();
    db.prepare("DELETE FROM recipe_instances WHERE id = 'ri1'").run();
    expect(db.prepare("SELECT id FROM dashboard_widgets WHERE id = 'w3'").get()).toBeUndefined();
    db.prepare("DELETE FROM zones WHERE id = 'z1'").run();
    expect(db.prepare("SELECT id FROM dashboard_widgets WHERE id = 'w2'").get()).toBeUndefined();
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { homeBatteryRefusal } from "../../scripts/energy/home-battery-guard.js";
import { createMigratedTestDb } from "../test-helpers/migrations.js";

/** Spec 258: the scripts that rewrite the household series from two meters. */
const REWRITERS = [
  "aggregate-today",
  "backfill-from-legrand",
  "backfill-production",
  "backfill-range",
  "backfill-shelly-archive",
  "rebuild-daily",
  "recompute-household-energy",
];

describe("the energy repair scripts in a home with a battery", () => {
  it("refuses with a battery, enabled or not, and only then", () => {
    const db = createMigratedTestDb();
    db.prepare("INSERT INTO zones (id, name) VALUES ('z', 'Home')").run();
    const add = db.prepare(
      "INSERT INTO equipments (id, name, type, zone_id, enabled) VALUES (?, ?, ?, 'z', ?)",
    );
    add.run("g", "Grid", "main_energy_meter", 1);
    expect(homeBatteryRefusal(db)).toBeNull();
    add.run("b", "Garage battery", "home_battery", 0);
    expect(homeBatteryRefusal(db)).toContain("Garage battery");
  });

  it.each(REWRITERS)("%s asks before anything else", (name) => {
    const script = readFileSync(`scripts/energy/${name}.ts`, "utf8");
    expect(script).toMatch(/new Database\([^\n]*\n\s*refuseWithHomeBattery\(db\);/);
  });
});

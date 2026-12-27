/**
 * Spec 258: migration 060 adds the battery's power to the arbiter's surplus
 * series. Tested on a table that already holds samples.
 */

import Database from "better-sqlite3";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const MIGRATIONS_DIR = resolve(import.meta.dirname ?? ".", "../../migrations");
const SUBJECT = "060_arbiter_surplus_battery.sql";

const sqlOf = (file: string) => readFileSync(resolve(MIGRATIONS_DIR, file), "utf-8");

let db: Database.Database;

describe("migration 060: battery power on the arbiter surplus series", () => {
  beforeEach(() => {
    db = new Database(":memory:");
    for (const file of readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql") && f < SUBJECT)
      .sort()) {
      db.exec(sqlOf(file));
    }
    db.exec("INSERT INTO arbiter_surplus_log (at, available_w) VALUES (100, 800), (200, -150)");
    db.transaction(() => db.exec(sqlOf(SUBJECT)))();
  });

  afterEach(() => db.close());

  it("keeps the past samples, without a battery power", () => {
    expect(db.prepare("SELECT at, available_w, battery_w FROM arbiter_surplus_log").all()).toEqual([
      { at: 100, available_w: 800, battery_w: null },
      { at: 200, available_w: -150, battery_w: null },
    ]);
  });

  it("stores a signed battery power, and leaves it empty when it is not given", () => {
    db.exec("INSERT INTO arbiter_surplus_log (at, available_w, battery_w) VALUES (300, 0, -1200)");
    db.exec("INSERT INTO arbiter_surplus_log (at, available_w) VALUES (400, 0)");
    expect(
      db.prepare("SELECT battery_w FROM arbiter_surplus_log WHERE at >= 300 ORDER BY at").all(),
    ).toEqual([{ battery_w: -1200 }, { battery_w: null }]);
  });
});

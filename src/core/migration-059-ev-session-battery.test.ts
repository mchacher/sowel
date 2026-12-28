/**
 * Spec 258: migration 059 adds `battery_wh` to the charge sessions. Tested on a
 * database that already holds sessions: they must read as they did.
 */
import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EvSessionStore, toSession } from "../energy/ev-sessions/ev-session-store.js";

const MIGRATIONS_DIR = resolve(import.meta.dirname ?? ".", "../../migrations");
const SUBJECT = "059_ev_session_battery.sql";
const read = (file: string) => readFileSync(resolve(MIGRATIONS_DIR, file), "utf-8");

let db: Database.Database;

beforeEach(() => {
  db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  for (const f of readdirSync(MIGRATIONS_DIR).sort()) {
    if (f.endsWith(".sql") && f < SUBJECT) db.exec(read(f));
  }
  db.prepare(
    `INSERT INTO ev_charge_sessions
       (id, charger_id, charger_name, started_at, ended_at, energy_wh, est_car_wh,
        est_grid_hp_wh, est_grid_hc_wh, updated_at)
     VALUES ('s1', 'c1', 'Borne', '2026-11-02T12:00:00.000Z', '2026-11-02T14:00:00.000Z',
             5000, 4000, 1000, 2000, '2026-11-02T14:00:00.000Z')`,
  ).run();
  db.transaction(() => db.exec(read(SUBJECT)))();
});
afterEach(() => db.close());

describe("migration 059", () => {
  it("keeps the sessions already there, with no battery share", () => {
    const record = new EvSessionStore(db).get("s1")!;
    expect(record.batteryWh).toBe(0);
    const session = toSession(record, { hp: 0.2, hc: 0.1 });
    expect(session).toMatchObject({ gridHpWh: 1250, gridHcWh: 2500, solarWh: 1250 });
    expect(session).not.toHaveProperty("batteryWh");
  });

  it("stores a share, scaled to the charger's meter when read", () => {
    const store = new EvSessionStore(db);
    store.save({ ...store.get("s1")!, batteryWh: 800 });
    const session = toSession(new EvSessionStore(db).get("s1")!, { hp: 0.2, hc: 0.1 });
    expect(session.batteryWh).toBeCloseTo(1000, 9);
    expect(session.solarWh).toBeCloseTo(250, 9);
    expect(session.costEur).toBeCloseTo(0.5, 9);
  });
});

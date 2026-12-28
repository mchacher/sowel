// Spec 266 — the queries on bindings state their order, and it is the one an
// existing database already gave: same rows, same order, same plan.
import { randomInt, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import { DeviceManager } from "../devices/device-manager.js";
import { EquipmentManager } from "./equipment-manager.js";

const MIGRATIONS = fileURLToPath(new URL("../../migrations/", import.meta.url));
const ALIASES = [
  "state",
  "state_2",
  "State",
  "ON",
  "on",
  "power",
  "power1",
  "power10",
  "power2",
  "_x",
  "été",
  "K L",
  "brightness",
  "brightness_2",
  "shutter_state",
];
const shuffled = <T>(items: readonly T[]): T[] =>
  items
    .map((item) => [Math.random(), item] as const)
    .sort((a, b) => a[0] - b[0])
    .map(([, item]) => item);

/** Before 1.0, an alias could carry several device orders. */
function database(before10: boolean): Database.Database {
  const db = new Database(":memory:");
  for (const file of readdirSync(MIGRATIONS).sort()) {
    const sql = readFileSync(MIGRATIONS + file, "utf8");
    db.exec(
      before10 && file.startsWith("001")
        ? sql.replace(
            /(device_order_id TEXT NOT NULL[^;]*?)UNIQUE\(equipment_id, alias\)/,
            "$1UNIQUE(equipment_id, alias, device_order_id)",
          )
        : sql,
    );
  }
  return db;
}

function fill(db: Database.Database, before10: boolean) {
  const run = (sql: string, ...values: unknown[]) => db.prepare(sql).run(...values);
  run("INSERT INTO zones (id, name) VALUES ('z', 'z')");
  const data: string[] = [];
  const orders: string[] = [];
  for (let d = 0; d < 20; d++) {
    run(
      "INSERT INTO devices (id, name, integration_id, source_device_id) VALUES (?, ?, 'x', ?)",
      `d${d}`,
      `d${d}`,
      `s${d}`,
    );
    for (let k = 0; k < 8; k++) {
      data.push(randomUUID());
      orders.push(randomUUID());
      run(
        "INSERT INTO device_data (id, device_id, key, type, category) VALUES (?, ?, ?, 'boolean', 'generic')",
        data.at(-1),
        `d${d}`,
        `k${k}`,
      );
      run(
        "INSERT INTO device_orders (id, device_id, key, type) VALUES (?, ?, ?, 'boolean')",
        orders.at(-1),
        `d${d}`,
        `k${k}`,
      );
    }
  }
  const equipments = Array.from({ length: 30 }, () => randomUUID());
  for (const id of equipments) {
    run(
      "INSERT INTO equipments (id, name, zone_id, type) VALUES (?, ?, 'z', 'light_onoff')",
      id,
      id,
    );
    for (const alias of shuffled(ALIASES)) {
      run(
        "INSERT INTO data_bindings (id, equipment_id, device_data_id, alias) VALUES (?, ?, ?, ?)",
        randomUUID(),
        id,
        data[randomInt(data.length)],
        alias,
      );
      for (const order of shuffled(orders).slice(0, before10 ? 3 : 1)) {
        run(
          "INSERT INTO order_bindings (id, equipment_id, device_order_id, alias) VALUES (?, ?, ?, ?)",
          randomUUID(),
          id,
          order,
          alias,
        );
      }
    }
  }
  // Rows come and go: their number says nothing of their alias.
  db.exec(
    "DELETE FROM data_bindings WHERE abs(random()) % 5 = 0; DELETE FROM order_bindings WHERE abs(random()) % 5 = 0",
  );
  return { equipments, data };
}

/** The queries the manager prepares that return the bindings of something. */
function queriesOf(db: Database.Database): string[] {
  const prepared: string[] = [];
  const spied = new Proxy(db, {
    get(target, prop) {
      if (prop === "prepare") {
        return (sql: string) => {
          prepared.push(sql);
          return target.prepare(sql);
        };
      }
      const value: unknown = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const { logger } = createLogger("silent");
  const bus = new EventBus(logger);
  new EquipmentManager(
    spied,
    bus,
    {} as never,
    new DeviceManager(db, bus, logger),
    logger,
  ).destroy();
  return prepared.filter(
    (sql) =>
      /^SELECT (?!DISTINCT)(?:(?!FROM)[^])*FROM (data|order)_bindings/.test(sql) &&
      !/WHERE id = \?$/.test(sql),
  );
}

describe.each([
  { schema: "of today", before10: false, analyzed: false },
  { schema: "of today, with statistics", before10: false, analyzed: true },
  { schema: "from before 1.0", before10: true, analyzed: false },
  { schema: "from before 1.0, with statistics", before10: true, analyzed: true },
])("the order of the bindings, on a schema $schema", ({ before10, analyzed }) => {
  const db = database(before10);
  const { equipments, data } = fill(db, before10);
  if (analyzed) db.exec("ANALYZE");
  const queries = queriesOf(db);

  it("is tried on that schema", () => {
    const index = db.prepare("PRAGMA index_info(sqlite_autoindex_order_bindings_2)").all();
    expect(index).toHaveLength(before10 ? 3 : 2);
  });

  it("is stated by each of the 8 queries", () => {
    expect(queries).toHaveLength(8);
    expect(queries.filter((sql) => !/ORDER BY .*rowid$/.test(sql))).toEqual([]);
  });

  it.each(queries)("is the one SQLite gave without it: %s", (sql) => {
    const before = sql.replace(/\s*ORDER BY .*$/, "");
    const asked = /alias = \?/.test(sql)
      ? equipments.flatMap((id) => ALIASES.map((alias) => [id, alias]))
      : (/device_data_id = \?/.test(sql) ? data : equipments).map((id) => [id]);
    const rows = (text: string) => asked.map((values) => db.prepare(text).all(...values));
    const plan = (text: string) =>
      (db.prepare(`EXPLAIN QUERY PLAN ${text}`).all(...asked[0]) as { detail: string }[]).map(
        (step) => step.detail,
      );
    expect(rows(sql)).toEqual(rows(before));
    expect(rows(sql).flat().length).toBeGreaterThan(0);
    expect(plan(sql)).toEqual(plan(before));
    expect(plan(sql).join()).not.toContain("TEMP B-TREE");
  });
});

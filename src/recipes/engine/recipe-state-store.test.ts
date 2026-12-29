import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { applyMigrations } from "../../test-helpers/migrations.js";
import { createLogger } from "../../core/logger.js";
import { RecipeStateStore } from "./recipe-state-store.js";

describe("RecipeStateStore", () => {
  let db: Database.Database;
  const logger = createLogger("silent").logger;

  beforeEach(() => {
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    applyMigrations(db);
    db.prepare("INSERT INTO recipe_instances (id, recipe_id, params) VALUES (?, ?, ?)").run(
      "i1",
      "r",
      "{}",
    );
  });

  afterEach(() => db.close());

  it("keeps a value and tells it changed", async () => {
    const changed = vi.fn();
    const store = new RecipeStateStore(db, "i1", logger, changed);
    store.set("k", { a: 1 });
    await Promise.resolve();
    expect(store.get("k")).toEqual({ a: 1 });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  // #1703: the write came from a timer, so the throw ended the process.
  it("ignores and logs a write once its instance is gone", async () => {
    const changed = vi.fn();
    const warn = vi.spyOn(logger, "warn");
    const store = new RecipeStateStore(db, "i1", logger, changed);
    db.prepare("DELETE FROM recipe_instances WHERE id = 'i1'").run();

    expect(() => store.set("k", 1)).not.toThrow();
    await Promise.resolve();

    expect(store.get("k")).toBeNull();
    expect(changed).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      { instanceId: "i1", key: "k" },
      expect.stringContaining("no longer exists"),
    );
    warn.mockRestore();
  });

  it("still throws on any other failure", () => {
    const store = new RecipeStateStore(db, "i1", logger);
    db.exec("DROP TABLE recipe_state");
    expect(() => store.set("k", 1)).toThrow();
  });
});

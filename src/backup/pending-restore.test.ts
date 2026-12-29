import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import AdmZip from "adm-zip";
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, runMigrations } from "../core/database.js";
import { EventBus } from "../core/event-bus.js";
import type { InfluxClient } from "../core/influx-client.js";
import { INSTANCE_MARKER_FILE, resolveInstanceIdentity } from "../core/instance-identity.js";
import { createLogger } from "../core/logger.js";
import { SettingsManager } from "../core/settings-manager.js";
import { RecipeManager } from "../recipes/engine/recipe-manager.js";
import type { AppConfig, EngineEvent } from "../shared/types.js";
import { BackupManager } from "./backup-manager.js";
import {
  PendingRestore,
  raiseRestoreAlarm,
  runPendingRestore,
  type RestoreOutcome,
} from "./pending-restore.js";

// #1703: a restore used to run inside the live engine. A recipe instance the
// archive did not have wrote its state from a timer, the foreign key refused
// it, and the process stopped with the history and the files half restored.

const logger = createLogger("silent").logger;
const MIGRATIONS = resolve(process.cwd(), "migrations");
const OLD_POINT =
  "failure writing points to database: partial write: dropped 1 points outside retention policy of duration 168h0m0s";

describe("a restore waits for the next start (#1703)", () => {
  let dataDir: string;
  let db: Database.Database;
  let influx: Server;
  let config: AppConfig;
  /** Lines InfluxDB took, and how it answers a write. */
  let written: string[];
  let answer: { status: number; body?: string };

  beforeEach(async () => {
    dataDir = mkdtempSync(resolve(tmpdir(), "sowel-pending-restore-"));
    written = [];
    answer = { status: 204 };
    influx = createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        if (req.url?.startsWith("/api/v2/write")) {
          written.push(...body.split("\n"));
          res.statusCode = answer.status;
          res.end(answer.body);
          return;
        }
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ orgs: [{ id: "o1", name: "o" }], buckets: [] }));
      });
    });
    await new Promise<void>((done) => influx.listen(0, "127.0.0.1", done));
    config = {
      sqlite: { path: resolve(dataDir, "sowel.db") },
      dataDir,
      log: { level: "silent" },
      influx: {
        url: `http://127.0.0.1:${(influx.address() as AddressInfo).port}`,
        token: "t",
        org: "o",
        bucket: "sowel",
      },
    } as AppConfig;
    openEngineDb();
  });

  afterEach(async () => {
    if (db.open) db.close();
    influx.closeAllConnections();
    await new Promise((done) => influx.close(done));
    rmSync(dataDir, { recursive: true, force: true });
  });

  function openEngineDb(): void {
    db = openDatabase(config.sqlite.path);
    runMigrations(db, MIGRATIONS, logger);
  }

  /** The engine's own manager, as built in index.ts. */
  const manager = () =>
    new BackupManager({
      db,
      influxClient: { isConnected: () => false, getConfig: () => null } as unknown as InfluxClient,
      logger,
      dataDir,
    });

  const setting = () =>
    (db.prepare("SELECT value FROM settings WHERE key = 'k'").get() as { value: string }).value;
  const saveSetting = (value: string) => new SettingsManager(db).set("k", value);

  /** A backup of what the database holds now, with a history and a data file. */
  async function backup(change?: (zip: AdmZip) => void): Promise<Buffer> {
    const { path } = await manager().exportToFile("b.zip");
    const zip = new AdmZip(path);
    zip.addFile("influx-raw.lp", Buffer.from("m v=1 1\nm v=2 2"));
    zip.addFile("data/.influx-token", Buffer.from("restored"));
    change?.(zip);
    return zip.toBuffer();
  }

  /** The engine stops, and the next start does the restore. */
  async function restart(): Promise<RestoreOutcome | null> {
    db.close();
    const outcome = await runPendingRestore(config, MIGRATIONS);
    openEngineDb();
    return outcome;
  }

  it("checks an archive on a live engine without touching what runs", async () => {
    const recipes = new RecipeManager(
      db,
      new EventBus(logger),
      { detachRecipeOutputs: () => {} } as never,
      {} as never,
      {} as never,
      { getSunlightData: () => null } as never,
      null as never,
      logger,
      false,
    );
    const failures: unknown[] = [];
    let ticks = 0;
    recipes.registerExternal({
      id: "r",
      name: "R",
      description: "",
      slots: [],
      validate() {},
      createInstance(_params: unknown, ctx: { state: { set(k: string, v: unknown): void } }) {
        const timer = setInterval(() => {
          try {
            ctx.state.set("ticks", ++ticks);
          } catch (err) {
            failures.push(err);
          }
        }, 1);
        return { stop: () => clearInterval(timer) };
      },
    } as never);
    saveSetting("old");
    const archive = await backup();
    saveSetting("new");
    const instance = recipes.createInstance("r", {});
    try {
      const check = await manager().checkArchive(archive);
      new PendingRestore(dataDir).stage(archive);
      const before = ticks;
      await new Promise((done) => setTimeout(done, 30));

      expect(check).toEqual({ columnsSkipped: [], filesSkipped: 0 });
      expect(ticks).toBeGreaterThan(before);
      expect(failures).toEqual([]);
      expect(recipes.getInstances().map((i) => i.id)).toEqual([instance.id]);
      expect(setting()).toBe("new");
      expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
      expect(written).toEqual([]);
      expect(existsSync(resolve(dataDir, ".influx-token"))).toBe(false);
    } finally {
      recipes.stopAll();
    }
  });

  it.each([
    ["not a ZIP", () => Buffer.from("nope"), /Invalid ZIP/],
    [
      "a row whose parent is missing",
      () =>
        backup((zip) => {
          const payload = JSON.parse(zip.readAsText("sowel-backup.json"));
          payload.tables.recipe_state = [{ instance_id: "gone", key: "a", value: "1" }];
          zip.updateFile("sowel-backup.json", Buffer.from(JSON.stringify(payload)));
        }),
      /FK integrity check failed/,
    ],
    [
      "a damaged data file",
      async () => {
        const buffer = await backup((zip) => {
          zip.addFile("data/x.json", Buffer.from("AAAAAAAA"));
          zip.getEntry("data/x.json")!.header.method = 0;
        });
        buffer[buffer.indexOf("AAAAAAAA")] = 0x42;
        return buffer;
      },
      /CRC32/,
    ],
  ])("refuses %s before anything is stopped or written", async (_name, archive, message) => {
    saveSetting("current");
    const buffer = await archive();
    await expect(manager().checkArchive(buffer)).rejects.toThrow(message);
    expect(setting()).toBe("current");
    expect(new PendingRestore(dataDir).isWaiting()).toBe(false);
  });

  it("restores everything at the next start, once", async () => {
    saveSetting("old");
    const archive = await backup();
    saveSetting("new");
    const pending = new PendingRestore(dataDir);
    pending.stage(archive);
    expect(pending.status().pending).not.toBeNull();

    expect(await restart()).toMatchObject({ status: "restored", error: null });
    expect(setting()).toBe("old");
    expect(written).toEqual(["m v=1 1", "m v=2 2"]);
    expect(readFileSync(resolve(dataDir, ".influx-token"), "utf-8")).toBe("restored");
    expect(pending.status()).toMatchObject({ pending: null, last: { status: "restored" } });
    expect(existsSync(resolve(dataDir, "restore", "archive.zip"))).toBe(false);

    saveSetting("since");
    expect(await restart()).toBeNull();
    expect(setting()).toBe("since");
  });

  it("leaves another deployment's data to the takeover guardrail (#401)", async () => {
    const settingsManager = () => new SettingsManager(db);
    const identity = () =>
      resolveInstanceIdentity({
        settingsManager: settingsManager(),
        dataDir,
        takeoverConfirmed: false,
        logger,
      });
    settingsManager().set("system.instance_id", "origin");
    const archive = await backup();
    settingsManager().set("system.instance_id", "here");
    writeFileSync(resolve(dataDir, INSTANCE_MARKER_FILE), "here");
    expect(identity().takeoverPending).toBe(false);

    new PendingRestore(dataDir).stage(archive);
    await restart();
    expect(identity()).toEqual({ instanceId: "origin", takeoverPending: true });
  });

  it("says so when InfluxDB refuses some of the history", async () => {
    answer = { status: 500, body: "disk full" };
    saveSetting("old");
    new PendingRestore(dataDir).stage(await backup());
    const outcome = await restart();
    expect(outcome).toMatchObject({
      status: "partial",
      error: expect.stringContaining("history"),
    });
    expect(setting()).toBe("old");
  });

  it("does not call missing the points older than the bucket keeps", async () => {
    answer = { status: 422, body: JSON.stringify({ message: OLD_POINT }) };
    new PendingRestore(dataDir).stage(await backup());
    expect(await restart()).toMatchObject({ status: "restored" });
  });

  it("starts on the data it had when the restore fails", async () => {
    saveSetting("current");
    new PendingRestore(dataDir).stage(Buffer.from("damaged since"));
    expect(await restart()).toMatchObject({ status: "failed", error: "Invalid ZIP file" });
    expect(setting()).toBe("current");
    expect(await restart()).toBeNull();
  });

  it("keeps the archive that waited when the new one cannot be written", async () => {
    saveSetting("old");
    const pending = new PendingRestore(dataDir);
    pending.stage(await backup());
    saveSetting("new");
    expect(() => pending.stage({} as never)).toThrow();
    expect(await restart()).toMatchObject({ status: "restored" });
    expect(setting()).toBe("old");
  });

  it("removes what it wrote of an archive it cannot put in place", () => {
    // A folder in the way: the bytes are on the disk, the rename fails.
    mkdirSync(resolve(dataDir, "restore", "archive.zip"), { recursive: true });
    const pending = new PendingRestore(dataDir);
    expect(() => pending.stage(Buffer.from("zip"))).toThrow();
    expect(readdirSync(resolve(dataDir, "restore"))).toEqual(["archive.zip"]);
    expect(pending.isWaiting()).toBe(false);
  });

  describe("a start cut short", () => {
    const marker = () => resolve(dataDir, "restore", "pending.json");
    const setMarker = (fields: object) =>
      writeFileSync(
        marker(),
        JSON.stringify({ ...JSON.parse(readFileSync(marker(), "utf-8")), ...fields }),
      );

    beforeEach(async () => {
      saveSetting("old");
      const archive = await backup();
      saveSetting("new");
      new PendingRestore(dataDir).stage(archive);
    });

    it("is taken up again by the next one, however long the cut", async () => {
      setMarker({ attempts: 1, stagedAt: "2026-01-01T00:00:00Z", databaseRestored: true });
      expect(await restart()).toMatchObject({ status: "restored" });
      expect(setting()).toBe("old");
    });

    it("is given up after three, and Sowel starts", async () => {
      setMarker({ attempts: 3 });
      expect(await restart()).toMatchObject({ status: "failed", error: "Interrupted 3 times" });
      expect(setting()).toBe("new");
      expect(await restart()).toBeNull();
    });

    it("tells a restore given up halfway from one that changed nothing", async () => {
      setMarker({ attempts: 3, databaseRestored: true });
      expect(await restart()).toMatchObject({ status: "partial" });
    });

    it("drops an archive nobody restarted for within a day", async () => {
      setMarker({ stagedAt: new Date(Date.now() - 25 * 3600_000).toISOString() });
      expect(await restart()).toMatchObject({ status: "failed" });
      expect(setting()).toBe("new");
    });
  });

  it("raises an alarm for a restore that did not go to its end", () => {
    const bus = new EventBus(logger);
    const events: EngineEvent[] = [];
    bus.on((event) => events.push(event));
    const finishedAt = new Date().toISOString();
    raiseRestoreAlarm(bus, { status: "restored", finishedAt, error: null });
    raiseRestoreAlarm(bus, { status: "partial", finishedAt, error: "x" });
    raiseRestoreAlarm(bus, { status: "failed", finishedAt, error: "x" });
    expect(events.map((e) => (e.type === "system.alarm.raised" ? e.alarmId : e.type))).toEqual([
      "backup-restore-partial",
      "backup-restore-failed",
    ]);
  });

  it("is done by index.ts before the engine opens its database", () => {
    const main = readFileSync(resolve(process.cwd(), "src/index.ts"), "utf-8");
    const restore = main.indexOf("await runPendingRestore(");
    expect(restore).toBeGreaterThan(0);
    expect(restore).toBeLessThan(main.indexOf("= openDatabase("));
  });
});

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import Database from "better-sqlite3";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  existsSync,
  readdirSync,
  utimesSync,
} from "node:fs";
import { Readable, Writable } from "node:stream";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import AdmZip from "adm-zip";
import { ZipArchive } from "archiver";
import {
  ALLOWED_RESTORE_EXTENSIONS,
  escapeFieldString,
  escapeTag,
  BACKUP_TABLES,
  BACKUP_EXCLUDED_TABLES,
  BackupManager,
  BackupSizeCapExceededError,
  dataFileExtension,
} from "./backup-manager.js";
import { createLogger } from "../core/logger.js";
import {
  INSTANCE_ID_SETTING,
  INSTANCE_MARKER_FILE,
  resolveInstanceIdentity,
} from "../core/instance-identity.js";
import { SettingsManager } from "../core/settings-manager.js";
import { TariffVersionStore } from "../energy/tariff-version-store.js";
import { applyMigrations } from "../test-helpers/migrations.js";
import type { InfluxClient } from "../core/influx-client.js";

// Disk failures the export must survive, switched on per test. Off, node:fs
// is untouched.
const fsFaults = vi.hoisted(() => ({
  /** A write to the backup ZIP fails with ENOSPC. */
  failArchiveWrite: false,
  /** A write to a bucket's spool file fails with ENOSPC. */
  failSpoolWrite: false,
  /** Reading a spool file back fails with EIO. */
  failSpoolRead: false,
  /** The backup ZIP takes a while to open, as on a slow disk. */
  slowArchiveOpen: false,
}));

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const fault = (code: string) => Object.assign(new Error(code), { code });
  const isSpool = (path: unknown) => /sowel-backup-[^/]+\/influx-[a-z]+\.lp$/.test(String(path));
  return {
    ...fs,
    createWriteStream: (...args: Parameters<typeof fs.createWriteStream>) => {
      const path = String(args[0]);
      if (
        (fsFaults.failArchiveWrite && path.endsWith(".zip")) ||
        (fsFaults.failSpoolWrite && isSpool(path))
      ) {
        return new Writable({ write: (_chunk, _enc, cb) => cb(fault("ENOSPC")) });
      }
      if (fsFaults.slowArchiveOpen && path.endsWith(".zip")) {
        // Like fs.WriteStream, the file comes into being when the open ends,
        // and a destroy() waits for it.
        return new Writable({
          construct(cb) {
            setTimeout(() => {
              fs.writeFileSync(path, "");
              cb();
            }, 30);
          },
          write: (_chunk, _enc, cb) => cb(),
        });
      }
      return fs.createWriteStream(...args);
    },
    createReadStream: (...args: Parameters<typeof fs.createReadStream>) => {
      if (fsFaults.failSpoolRead && isSpool(args[0])) {
        return new Readable({
          read() {
            this.destroy(fault("EIO"));
          },
        });
      }
      return fs.createReadStream(...args);
    },
  };
});

function createTestDb(): Database.Database {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  applyMigrations(db);
  return db;
}

const logger = createLogger("silent").logger;

// Minimal influx stub — backup manager only uses isConnected/getConfig/getClient/ensureBuckets
const stubInflux = {
  isConnected: () => false,
  getConfig: () => null,
  getClient: () => null,
  ensureBuckets: async () => {},
  ensureEnergyBuckets: async () => {},
  waitUntilReady: async () => false,
} as unknown as InfluxClient;

describe("BackupManager", () => {
  let tmpDir: string;
  let db: Database.Database;
  let manager: BackupManager;

  beforeEach(() => {
    tmpDir = mkdtempSync(resolve(tmpdir(), "sowel-backup-test-"));
    db = createTestDb();
    manager = new BackupManager({
      db,
      influxClient: stubInflux,
      logger,
      dataDir: tmpDir,
    });
  });

  afterEach(() => {
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  /** Writes a backup whose mtime is `minute` minutes past a fixed date (no timer races, #1125). */
  function writeBackupAt(filename: string, minute: number): void {
    const path = resolve(tmpDir, "backups", filename);
    writeFileSync(path, "x");
    const at = new Date(Date.UTC(2026, 0, 1, 0, minute));
    utimesSync(path, at, at);
  }

  describe("listLocalBackups", () => {
    it("returns empty array when backups dir does not exist", () => {
      expect(manager.listLocalBackups()).toEqual([]);
    });

    it("returns empty array when backups dir is empty", () => {
      mkdirSync(resolve(tmpDir, "backups"));
      expect(manager.listLocalBackups()).toEqual([]);
    });

    it("ignores non-zip files", () => {
      mkdirSync(resolve(tmpDir, "backups"));
      writeFileSync(resolve(tmpDir, "backups", "notes.txt"), "hello");
      expect(manager.listLocalBackups()).toEqual([]);
    });

    it("returns zip files sorted by mtime DESC", async () => {
      mkdirSync(resolve(tmpDir, "backups"));
      // Create 3 files with different mtimes
      writeBackupAt("old.zip", 1);
      writeBackupAt("middle.zip", 2);
      writeBackupAt("new.zip", 3);

      const backups = manager.listLocalBackups();
      expect(backups).toHaveLength(3);
      expect(backups[0].filename).toBe("new.zip");
      expect(backups[1].filename).toBe("middle.zip");
      expect(backups[2].filename).toBe("old.zip");
    });
  });

  describe("rotateLocalBackups", () => {
    it("does nothing when count <= keep", async () => {
      mkdirSync(resolve(tmpDir, "backups"));
      writeBackupAt("a.zip", 1);
      writeBackupAt("b.zip", 2);

      const result = manager.rotateLocalBackups(3);
      expect(result.deleted).toEqual([]);
      expect(manager.listLocalBackups()).toHaveLength(2);
    });

    it("deletes oldest backups, keeping N newest", async () => {
      mkdirSync(resolve(tmpDir, "backups"));
      // Written newest first, so readdir order cannot be what makes it pass.
      for (const n of [5, 4, 3, 2, 1]) writeBackupAt(`${n}.zip`, n);

      const result = manager.rotateLocalBackups(3);
      expect(result.deleted).toHaveLength(2);
      expect(result.deleted).toContain("1.zip");
      expect(result.deleted).toContain("2.zip");

      const remaining = manager.listLocalBackups();
      expect(remaining).toHaveLength(3);
      expect(remaining.map((b) => b.filename).sort()).toEqual(["3.zip", "4.zip", "5.zip"]);
    });

    it("breaks equal mtimes on the file name, whatever the readdir order", () => {
      mkdirSync(resolve(tmpDir, "backups"));
      // Five names in a scrambled order: a filesystem that happens to list them
      // sorted is a 1-in-120 chance, not 1 in 6.
      for (const name of ["d.zip", "b.zip", "e.zip", "a.zip", "c.zip"]) writeBackupAt(name, 1);

      expect(manager.listLocalBackups().map((b) => b.filename)).toEqual([
        "e.zip",
        "d.zip",
        "c.zip",
        "b.zip",
        "a.zip",
      ]);
      expect(manager.rotateLocalBackups(2).deleted).toEqual(["c.zip", "b.zip", "a.zip"]);
    });

    it("returns empty deleted when no backups exist", () => {
      const result = manager.rotateLocalBackups(3);
      expect(result.deleted).toEqual([]);
    });
  });

  describe("exportToFile", () => {
    it("creates the backups directory if missing", async () => {
      const result = await manager.exportToFile("test-backup.zip");
      expect(existsSync(resolve(tmpDir, "backups"))).toBe(true);
      expect(existsSync(result.path)).toBe(true);
      expect(result.size).toBeGreaterThan(0);
    });

    it("creates a valid zip file at the expected path", async () => {
      const result = await manager.exportToFile("my-backup.zip");
      expect(result.path).toBe(resolve(tmpDir, "backups", "my-backup.zip"));
      expect(result.size).toBeGreaterThan(100); // at least the JSON structure
    });

    it("writes a readable archive whose entries carry the backup payload", async () => {
      db.prepare(`INSERT INTO settings (key, value) VALUES ('archive-probe', 'kept')`).run();
      const result = await manager.exportToFile("entries.zip");

      // Read the archive back with an independent unzip implementation rather
      // than trusting that the writer reported success. This is what guards the
      // archiver major upgrades: the API can change shape (v8 dropped the
      // `archiver(format, opts)` factory for `new ZipArchive(opts)`) while every
      // call still resolves and still produces a plausible file size.
      const zip = new AdmZip(result.path);
      const names = zip.getEntries().map((e) => e.entryName);
      expect(names).toContain("sowel-backup.json");

      const payload = JSON.parse(zip.readAsText("sowel-backup.json")) as {
        version: number;
        tables: Record<string, Array<{ key: string; value: string }>>;
      };
      expect(payload.version).toBe(2);
      expect(payload.tables.settings).toContainEqual(
        expect.objectContaining({ key: "archive-probe", value: "kept" }),
      );

      // Compression method 8 is deflate, 0 is stored. `zlib: { level: 6 }` is
      // passed to the archive constructor, and an upgrade that quietly stopped
      // forwarding that option would still produce a readable archive, just a
      // much larger one. Assert the method so the option cannot go missing
      // without a test noticing.
      const entry = zip.getEntries().find((e) => e.entryName === "sowel-backup.json");
      expect(entry?.header.method).toBe(8);
    });

    // #790 — the instance marker is the local half of the #401 guardrail.
    // Shipping it inside the archive makes both halves of the comparison come
    // from the same deployment, so the guardrail can never fire.
    it("never carries the instance marker into the archive (#790)", async () => {
      writeFileSync(
        resolve(tmpDir, INSTANCE_MARKER_FILE),
        "55c68282-8cae-4a4a-b86c-46ae9347fa46\n",
      );
      // A neighbouring data file proves the scan is still picking files up, so
      // an assertion passing because nothing was scanned at all would be caught.
      writeFileSync(resolve(tmpDir, "tokens.json"), '{"ok":true}');

      const result = await manager.exportToFile("identity.zip");
      const names = new AdmZip(result.path).getEntries().map((e) => e.entryName);

      expect(names).toContain("data/tokens.json");
      expect(names).not.toContain(`data/${INSTANCE_MARKER_FILE}`);
    });

    it("multiple exports create multiple files", async () => {
      await manager.exportToFile("a.zip");
      await manager.exportToFile("b.zip");

      const backups = manager.listLocalBackups();
      expect(backups).toHaveLength(2);
    });
  });

  describe("readLocalBackup", () => {
    it("rejects path traversal", async () => {
      expect(() => manager.readLocalBackup("../../etc/passwd")).toThrow(/Invalid filename/);
      expect(() => manager.readLocalBackup("/etc/passwd")).toThrow(/Invalid filename/);
      expect(() => manager.readLocalBackup("..\\windows")).toThrow(/Invalid filename/);
    });

    it("rejects the shapes the old blacklist let through", async () => {
      // "." and ".." carry no separator, so a check spelled as "contains / or
      // \\ or .." missed the first one entirely and the name resolved to the
      // backups directory itself.
      // "  " is deliberately absent: a file named two spaces is odd but it
      // cannot escape the directory, and refusing it would be a rule about
      // taste rather than about safety.
      for (const name of [".", "", ".."]) {
        expect(() => manager.readLocalBackup(name)).toThrow(/Invalid filename/);
      }
    });

    it("refuses a path rather than quietly reading its last segment", async () => {
      // Taking the basename would have turned this into a request for a real
      // file inside data/backups. Answering a question nobody asked is worse
      // than refusing.
      mkdirSync(resolve(tmpDir, "backups"), { recursive: true });
      writeFileSync(resolve(tmpDir, "backups", "real.zip"), "x");
      expect(() => manager.readLocalBackup("../backups/real.zip")).toThrow(/Invalid filename/);
    });

    it("rejects when file does not exist", async () => {
      mkdirSync(resolve(tmpDir, "backups"));
      expect(() => manager.readLocalBackup("missing.zip")).toThrow(/not found/);
    });

    it("rejects an invalid zip file", async () => {
      mkdirSync(resolve(tmpDir, "backups"));
      writeFileSync(resolve(tmpDir, "backups", "bad.zip"), "not a zip");
      await expect(manager.checkArchive(manager.readLocalBackup("bad.zip"))).rejects.toThrow(
        /Invalid ZIP/,
      );
    });

    it("can restore a backup that was just exported", async () => {
      // Seed some data
      db.prepare(`INSERT INTO settings (key, value) VALUES ('test', 'before-restore')`).run();
      // Export
      await manager.exportToFile("snapshot.zip");

      // Modify
      db.prepare(`UPDATE settings SET value = 'modified' WHERE key = 'test'`).run();
      const modified = db.prepare(`SELECT value FROM settings WHERE key = 'test'`).get() as {
        value: string;
      };
      expect(modified.value).toBe("modified");

      // Restore
      const result = await manager.restoreFromBuffer(manager.readLocalBackup("snapshot.zip"));
      expect(result.success).toBe(true);

      // Check data is back
      const restored = db.prepare(`SELECT value FROM settings WHERE key = 'test'`).get() as {
        value: string;
      };
      expect(restored.value).toBe("before-restore");
    });

    it("carries the arbiter gain through an export and a restore (spec 200)", async () => {
      db.prepare(
        `INSERT INTO arbiter_daily_gain (day, equipment_id, solar_wh, avoided_eur)
         VALUES ('2026-11-10', 'car', 4600, 0.8)`,
      ).run();
      await manager.exportToFile("gain.zip");
      db.prepare(`DELETE FROM arbiter_daily_gain`).run();

      const result = await manager.restoreFromBuffer(manager.readLocalBackup("gain.zip"));
      expect(result.success).toBe(true);
      expect(db.prepare(`SELECT * FROM arbiter_daily_gain`).all()).toEqual([
        {
          day: "2026-11-10",
          equipment_id: "car",
          solar_wh: 4600,
          avoided_eur: 0.8,
          solar_hp_wh: 0,
          solar_hc_wh: 0,
        },
      ]);
    });

    it("carries the tariff versions through an export and a restore (spec 202)", async () => {
      expect(BACKUP_TABLES).toContain("tariff_versions");
      db.prepare(
        `INSERT INTO tariff_versions
           (id, start_date, price_hp, price_hc, fixed_fee_year, kva, origin, created_at, updated_at)
         VALUES ('v1', NULL, 0.2081, 0.1635, 189.99, 6, 'migration', '2026-11-11', '2026-11-11'),
                ('v2', '2026-08-01', 0.2142, 0.1589, 190.81, 6, 'manual', '2026-11-11', '2026-11-11')`,
      ).run();
      await manager.exportToFile("tariff.zip");
      db.prepare(`DELETE FROM tariff_versions`).run();

      const result = await manager.restoreFromBuffer(manager.readLocalBackup("tariff.zip"));
      expect(result.success).toBe(true);
      expect(
        db.prepare(`SELECT id, start_date, price_hp FROM tariff_versions ORDER BY id`).all(),
      ).toEqual([
        { id: "v1", start_date: null, price_hp: 0.2081 },
        { id: "v2", start_date: "2026-08-01", price_hp: 0.2142 },
      ]);
    });

    it("carries the annexes through an export and a restore, and clears them before zones (spec 230)", async () => {
      expect(BACKUP_TABLES.indexOf("annexes")).toBeGreaterThan(BACKUP_TABLES.indexOf("zones"));
      db.prepare(
        `INSERT OR IGNORE INTO zones (id, name, parent_id, display_order) VALUES ('z-annex', 'Jardin', NULL, 0)`,
      ).run();
      db.prepare(
        `INSERT INTO annexes (id, name, box_name, address, token, version, parent_zone_id, zone_id, attached_at)
         VALUES ('a1', 'Garage', 'solite-b5a42c', 'http://192.168.1.42', 'swl_tok', '0.12.0', 'z-annex', NULL, '2026-12-03T00:00:00.000Z')`,
      ).run();
      await manager.exportToFile("annexes.zip");
      // An annex attached after the backup, under a zone made after it too:
      // the restore must clear both, not stop on the foreign key.
      db.prepare(
        `INSERT INTO zones (id, name, parent_id, display_order) VALUES ('z-new', 'Atelier', NULL, 0)`,
      ).run();
      db.prepare(
        `INSERT INTO annexes (id, name, box_name, address, token, version, parent_zone_id, zone_id, attached_at)
         VALUES ('a2', 'Atelier', 'solite-000000', 'http://192.168.1.43', 'swl_x', NULL, 'z-new', NULL, '2026-12-03T00:00:00.000Z')`,
      ).run();

      const result = await manager.restoreFromBuffer(manager.readLocalBackup("annexes.zip"));
      expect(result.success).toBe(true);
      expect(db.prepare(`SELECT id, token, parent_zone_id FROM annexes`).all()).toEqual([
        { id: "a1", token: "swl_tok", parent_zone_id: "z-annex" },
      ]);
    });

    it("restores a backup taken before spec 202, and the startup seed prices it again", async () => {
      db.prepare(
        `INSERT INTO tariff_versions
           (id, start_date, price_hp, price_hc, origin, created_at, updated_at)
         VALUES ('stale', NULL, 0.5, 0.4, 'manual', '2026-11-11', '2026-11-11')`,
      ).run();
      // A pre-202 backup: no `tariff_versions` table, the prices in the setting.
      const tariff = { schedules: [], prices: { hp: 0.2142, hc: 0.1589 } };
      const tables = Object.fromEntries(
        BACKUP_TABLES.filter((t) => t !== "tariff_versions").map((t) => [t, [] as unknown[]]),
      );
      tables.settings = [{ key: "energy.tariff", value: JSON.stringify(tariff) }];
      const zip = new AdmZip();
      zip.addFile(
        "sowel-backup.json",
        Buffer.from(JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), tables })),
      );

      const result = await manager.restoreFromBuffer(zip.toBuffer());
      expect(result.success).toBe(true);
      expect(db.prepare(`SELECT COUNT(*) AS n FROM tariff_versions`).get()).toEqual({ n: 0 });

      // What the next startup does.
      const store = new TariffVersionStore(db, createLogger("silent").logger);
      expect(store.seedFromSetting(tariff)).toBe(true);
      expect(store.all()).toMatchObject([
        { startDate: null, prices: { hp: 0.2142, hc: 0.1589 }, origin: "migration" },
      ]);
    });
  });

  // #1309 — a session revoked after a backup (#1305: password change, disable,
  // role change, MFA reset) must not come back when that backup is restored.
  describe("sessions are not part of a backup (#1309)", () => {
    function seedSession(id: string): void {
      db.prepare(
        `INSERT OR IGNORE INTO users (id, username, display_name, password_hash)
         VALUES ('u1', 'alice', 'Alice', 'hash')`,
      ).run();
      db.prepare(
        `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
         VALUES (?, 'u1', ?, datetime('now', '+30 days'))`,
      ).run(id, `hash-${id}`);
    }

    it("exports no refresh token", async () => {
      expect(BACKUP_TABLES).not.toContain("refresh_tokens");
      seedSession("rt1");
      const result = await manager.exportToFile("sessions.zip");

      const payload = JSON.parse(new AdmZip(result.path).readAsText("sowel-backup.json")) as {
        tables: Record<string, unknown[]>;
      };
      expect(payload.tables).not.toHaveProperty("refresh_tokens");
      expect(payload.tables.users).toHaveLength(1);
    });

    it("restores an older archive that carries refresh tokens without inserting them", async () => {
      const tables: Record<string, unknown[]> = Object.fromEntries(
        BACKUP_TABLES.map((t) => [t, [] as unknown[]]),
      );
      tables.users = [{ id: "u1", username: "alice", display_name: "Alice", password_hash: "h" }];
      tables.refresh_tokens = [
        { id: "old", user_id: "u1", token_hash: "revoked", expires_at: "2099-01-01 00:00:00" },
      ];
      const zip = new AdmZip();
      zip.addFile(
        "sowel-backup.json",
        Buffer.from(JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), tables })),
      );

      const result = await manager.restoreFromBuffer(zip.toBuffer());
      expect(result.success).toBe(true);
      expect(result.columnsSkipped).toEqual([]);
      expect(db.prepare(`SELECT COUNT(*) AS n FROM users`).get()).toEqual({ n: 1 });
      expect(db.prepare(`SELECT COUNT(*) AS n FROM refresh_tokens`).get()).toEqual({ n: 0 });
    });

    it("ends the sessions open at restore time", async () => {
      seedSession("before");
      await manager.exportToFile("sessions.zip");
      seedSession("after");

      await manager.restoreFromBuffer(manager.readLocalBackup("sessions.zip"));
      expect(db.prepare(`SELECT COUNT(*) AS n FROM refresh_tokens`).get()).toEqual({ n: 0 });
    });
  });

  describe("restoreFromBuffer — ragged tables (#939)", () => {
    function buildZip(tables: Record<string, unknown[]>): Buffer {
      const zip = new AdmZip();
      const all = Object.fromEntries(BACKUP_TABLES.map((t) => [t, tables[t] ?? []]));
      zip.addFile(
        "sowel-backup.json",
        Buffer.from(
          JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), tables: all }),
        ),
      );
      return zip.toBuffer();
    }

    it("keeps a column the first row lacks", async () => {
      await manager.restoreFromBuffer(
        buildZip({
          zones: [
            { id: "z1", name: "Salon" },
            { id: "z2", name: "Cuisine", description: "au sud", icon: "chef-hat" },
          ],
        }),
      );

      const rows = db.prepare(`SELECT id, description, icon FROM zones ORDER BY id`).all();
      expect(rows).toEqual([
        { id: "z1", description: null, icon: null },
        { id: "z2", description: "au sud", icon: "chef-hat" },
      ]);
    });

    it("gives a later row that lacks a key the column's DEFAULT, not NULL", async () => {
      await manager.restoreFromBuffer(
        buildZip({
          zones: [
            { id: "z1", name: "Salon", created_at: "2026-01-01 00:00:00" },
            { id: "z2", name: "Cuisine" },
          ],
        }),
      );

      const rows = db.prepare(`SELECT id, created_at FROM zones ORDER BY id`).all() as {
        id: string;
        created_at: string | null;
      }[];
      expect(rows[0].created_at).toBe("2026-01-01 00:00:00");
      expect(rows[1].created_at).not.toBeNull();
    });

    it("gives an explicit null on a NOT NULL column its DEFAULT", async () => {
      await manager.restoreFromBuffer(
        buildZip({ devices: [{ id: "d1", name: "Relais", source: null, status: "online" }] }),
      );

      expect(db.prepare(`SELECT source, status FROM devices`).get()).toEqual({
        source: "zigbee2mqtt",
        status: "online",
      });
    });

    it("restores a device's measures only choice, off from an older archive (spec 263)", async () => {
      await manager.restoreFromBuffer(
        buildZip({
          devices: [
            { id: "d1", name: "Plug", source_device_id: "plug", measures_only: 1 },
            { id: "d2", name: "Old", source_device_id: "old" },
          ],
        }),
      );

      expect(db.prepare(`SELECT id, measures_only FROM devices ORDER BY id`).all()).toEqual([
        { id: "d1", measures_only: 1 },
        { id: "d2", measures_only: 0 },
      ]);
    });

    it("matches keys to columns case-insensitively, as SQLite does", async () => {
      await manager.restoreFromBuffer(
        buildZip({ zones: [{ ID: "z1", Name: "Salon", Description: "x" }] }),
      );

      expect(db.prepare(`SELECT id, name, description FROM zones`).get()).toEqual({
        id: "z1",
        name: "Salon",
        description: "x",
      });
    });

    it("reports and logs a key the schema does not have, instead of failing", async () => {
      const warn = vi.fn();
      const spyLogger = {
        child: () => ({ info: vi.fn(), warn, error: vi.fn(), debug: vi.fn() }),
      } as unknown as typeof logger;
      const spied = new BackupManager({
        db,
        influxClient: stubInflux,
        logger: spyLogger,
        dataDir: tmpDir,
      });

      const result = await spied.restoreFromBuffer(
        buildZip({ zones: [{ id: "z1", name: "Salon", from_the_future: 1 }] }),
      );

      expect(result.success).toBe(true);
      expect(result.columnsSkipped).toEqual([{ table: "zones", columns: ["from_the_future"] }]);
      expect(db.prepare(`SELECT name FROM zones`).all()).toEqual([{ name: "Salon" }]);
      expect(warn).toHaveBeenCalledWith(
        { table: "zones", columns: ["from_the_future"] },
        expect.stringContaining("not restored"),
      );
    });

    it("reports nothing skipped on a clean restore", async () => {
      const result = await manager.restoreFromBuffer(
        buildZip({ zones: [{ id: "z1", name: "Salon" }] }),
      );
      expect(result.columnsSkipped).toEqual([]);
    });

    it("refuses a row that is not an object, naming table and index, and rolls back", async () => {
      db.prepare(`INSERT INTO zones (id, name) VALUES ('keep', 'Avant')`).run();

      await expect(
        manager.restoreFromBuffer(buildZip({ zones: [{ id: "z1", name: "Salon" }, "abc"] })),
      ).rejects.toThrow("Backup table zones, row 1: not an object");
      await expect(manager.restoreFromBuffer(buildZip({ zones: [null] }))).rejects.toThrow(
        "Backup table zones, row 0: not an object",
      );
      expect(db.prepare(`SELECT id FROM zones`).all()).toEqual([{ id: "keep" }]);
    });

    it("refuses a row with no column the schema knows", async () => {
      await expect(manager.restoreFromBuffer(buildZip({ zones: [{ nope: 1 }] }))).rejects.toThrow(
        "Backup table zones, row 0: no column this schema knows",
      );
    });
  });

  // ────────────────────────────────────────────────────────────────
  // SECURITY: regression guards for spec 089 C2 — restore confinement.
  // Each test crafts a malicious ZIP that, on `main` before the fix,
  // would write outside dataDir or extract banned files. Post-fix, the
  // entry is skipped/rejected and no file lands outside dataDir.
  // ────────────────────────────────────────────────────────────────
  describe("restoreFromBuffer — spec 089 C2 attack regression guards", () => {
    /** Build a minimal valid backup ZIP and add an arbitrary entry. */
    function buildMaliciousZip(maliciousEntry: {
      name: string;
      data: Buffer;
      attr?: number;
    }): Buffer {
      const zip = new AdmZip();
      // Minimal payload — tables empty, restore won't write to SQLite but
      // we still need a parseable sowel-backup.json.
      const payload = {
        version: 2,
        exportedAt: new Date().toISOString(),
        tables: Object.fromEntries(
          // empty list for every BACKUP_TABLES key — keeps validate() happy
          [
            "settings",
            "zones",
            "devices",
            "device_data",
            "device_orders",
            "equipments",
            "data_bindings",
            "order_bindings",
            "users",
            "api_tokens",
            "refresh_tokens",
            "recipe_instances",
            "recipe_state",
            "modes",
            "zone_mode_impacts",
            "calendar_profiles",
            "calendar_slots",
            "button_action_bindings",
            "mqtt_brokers",
            "mqtt_publishers",
            "mqtt_publisher_mappings",
            "chart_configs",
            "notification_publishers",
            "notification_publisher_mappings",
            "dashboard_widgets",
            "plugins",
          ].map((k) => [k, []]),
        ),
      };
      zip.addFile("sowel-backup.json", Buffer.from(JSON.stringify(payload)));
      zip.addFile(maliciousEntry.name, maliciousEntry.data);
      if (maliciousEntry.attr !== undefined) {
        const e = zip.getEntry(maliciousEntry.name);
        if (e) (e as unknown as { attr: number }).attr = maliciousEntry.attr;
      }
      return zip.toBuffer();
    }

    // C2.1 — path traversal via "data/../../" prefix
    it("refuses ZIP entry that escapes dataDir via ..", async () => {
      // Targeting an absolute path outside dataDir. Pre-fix this writes
      // there; post-fix the entry is skipped and no file lands there.
      const externalTarget = resolve(tmpDir, "..", "sowel-pwned-xyz");
      // Build relative path that resolves to externalTarget from dataDir.
      // dataDir = tmpDir → "../sowel-pwned-xyz" escapes it.
      const buf = buildMaliciousZip({
        name: "data/../sowel-pwned-xyz",
        data: Buffer.from("pwned"),
      });

      await manager.restoreFromBuffer(buf);

      // SECURITY: regression guard for spec 089 C2 (path traversal)
      expect(existsSync(externalTarget)).toBe(false);
    });

    // C2.2 — symlink entry refused
    it("refuses ZIP entry that is a symlink", async () => {
      // Build entry with Unix mode S_IFLNK (0o120000) in upper 16 bits.
      const symlinkAttr = (0o120000 << 16) >>> 0;
      const buf = buildMaliciousZip({
        name: "data/evil-link",
        data: Buffer.from("/etc/passwd"),
        attr: symlinkAttr,
      });

      await manager.restoreFromBuffer(buf);

      // SECURITY: regression guard for spec 089 C2 (symlink injection)
      expect(existsSync(resolve(tmpDir, "evil-link"))).toBe(false);
    });

    // C2.3 — banned extension (.so) refused
    it("refuses ZIP entry with a banned extension (.so)", async () => {
      const buf = buildMaliciousZip({
        name: "data/payload.so",
        data: Buffer.from("\x7fELF malicious"),
      });

      await manager.restoreFromBuffer(buf);

      // SECURITY: regression guard for spec 089 C2 (extension whitelist)
      expect(existsSync(resolve(tmpDir, "payload.so"))).toBe(false);
    });

    // C2.4 — banned extension (.node) refused
    it("refuses ZIP entry with a banned extension (.node)", async () => {
      const buf = buildMaliciousZip({
        name: "data/payload.node",
        data: Buffer.from("native module"),
      });

      await manager.restoreFromBuffer(buf);

      // SECURITY: regression guard for spec 089 C2 (extension whitelist)
      expect(existsSync(resolve(tmpDir, "payload.node"))).toBe(false);
    });

    // C2.5 — cumulative size cap exceeded throws
    it("throws BackupSizeCapExceededError when cumulative size exceeds the cap", async () => {
      // Instantiate a manager with a tiny cap so we can exercise the path
      // without actually writing 1 GB.
      const cappedManager = new BackupManager({
        db,
        influxClient: stubInflux,
        logger,
        dataDir: tmpDir,
        maxRestoreBytes: 1024, // 1 KB cap
      });
      const buf = buildMaliciousZip({
        name: "data/big.txt",
        data: Buffer.alloc(2048, 0x41), // 2 KB > cap
      });

      // SECURITY: regression guard for spec 089 C2 (zip bomb cap)
      await expect(cappedManager.restoreFromBuffer(buf)).rejects.toBeInstanceOf(
        BackupSizeCapExceededError,
      );
    });

    // C2.6 — legitimate entry with allowed extension restores normally
    it("restores a legitimate .json entry under dataDir (regression)", async () => {
      const buf = buildMaliciousZip({
        name: "data/legit.json",
        data: Buffer.from('{"ok": true}'),
      });

      await manager.restoreFromBuffer(buf);

      expect(existsSync(resolve(tmpDir, "legit.json"))).toBe(true);
      expect(readFileSync(resolve(tmpDir, "legit.json"), "utf-8")).toBe('{"ok": true}');
    });
  });

  // ── #829 — the dotfile-shaped hole in the spec 089 C2 whitelist ──
  //
  // The export derived an extension with slice(lastIndexOf(".")) and the
  // restore with extname(), which returns "" for a leading-dot basename. The
  // restore's `if (ext && ...)` guard then short-circuited and let any
  // `data/.<name>` entry through, at any depth. The `.jwt-secret` and
  // `.influx-token` entries in the whitelist could never match and were dead:
  // what actually let those files land was the hole itself.
  describe("restoreFromBuffer — dotfile entries face the whitelist (#829)", () => {
    function buildZipWith(entries: { name: string; data: Buffer }[]): Buffer {
      const zip = new AdmZip();
      const tables = Object.fromEntries(BACKUP_TABLES.map((t) => [t, [] as unknown[]]));
      zip.addFile(
        "sowel-backup.json",
        Buffer.from(JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), tables })),
      );
      for (const e of entries) zip.addFile(e.name, e.data);
      return zip.toBuffer();
    }

    it("refuses an unexpected top-level dotfile", async () => {
      await manager.restoreFromBuffer(
        buildZipWith([{ name: "data/.whatever", data: Buffer.from("x") }]),
      );
      expect(existsSync(resolve(tmpDir, ".whatever"))).toBe(false);
    });

    it("refuses one nested under a subdirectory", async () => {
      // The old extname() path returned "" whatever the depth, so nesting was
      // not even an evasion: it was the same hole.
      await manager.restoreFromBuffer(
        buildZipWith([{ name: "data/plugins/x/.whatever", data: Buffer.from("x") }]),
      );
      expect(existsSync(resolve(tmpDir, "plugins", "x", ".whatever"))).toBe(false);
    });

    it("still restores the two dotfiles the whitelist names", async () => {
      // The other half. These are real: config.ts reads data/.jwt-secret and
      // data/.influx-token, so a restore that dropped them would lose the JWT
      // signing secret and log every session out.
      await manager.restoreFromBuffer(
        buildZipWith([
          { name: "data/.jwt-secret", data: Buffer.from("s3cr3t") },
          { name: "data/.influx-token", data: Buffer.from("t0k3n") },
        ]),
      );
      expect(readFileSync(resolve(tmpDir, ".jwt-secret"), "utf-8")).toBe("s3cr3t");
      expect(readFileSync(resolve(tmpDir, ".influx-token"), "utf-8")).toBe("t0k3n");
    });

    it("still refuses a banned extension on a nested entry", async () => {
      // Deriving from the basename must not have loosened the ordinary case.
      await manager.restoreFromBuffer(
        buildZipWith([{ name: "data/plugins/x/evil.so", data: Buffer.from("x") }]),
      );
      expect(existsSync(resolve(tmpDir, "plugins", "x", "evil.so"))).toBe(false);
    });

    it("still restores a nested entry with an allowed extension", async () => {
      await manager.restoreFromBuffer(
        buildZipWith([{ name: "data/plugins/x/config.json", data: Buffer.from("{}") }]),
      );
      expect(existsSync(resolve(tmpDir, "plugins", "x", "config.json"))).toBe(true);
    });

    it("refuses an entry with no extension at all", async () => {
      // Same short-circuit, same hole: `data/plain` used to land while
      // `data/plain.sh` was refused. The whitelist now means what it says.
      const res = await manager.restoreFromBuffer(
        buildZipWith([{ name: "data/plain", data: Buffer.from("x") }]),
      );
      expect(existsSync(resolve(tmpDir, "plain"))).toBe(false);
      expect(res.filesSkipped).toBe(1);
    });

    it("counts every refusal so a partial restore is not silent", async () => {
      const res = await manager.restoreFromBuffer(
        buildZipWith([
          { name: "data/.env", data: Buffer.from("x") },
          { name: "data/evil.so", data: Buffer.from("x") },
          { name: "data/keep.json", data: Buffer.from("{}") },
        ]),
      );
      expect(res.filesRestored).toBe(1);
      expect(res.filesSkipped).toBe(2);
    });
  });

  // ── #829 review — the export must not archive what the restore refuses ──
  //
  // Spec 089 was accepted on the note that "no legitimate backup should be
  // rejected: we control the export format". Tightening the restore without
  // tightening the export made that false, and silently: Sowel's own
  // shadow-deploy script writes data/.shadow-target, which used to round-trip.
  describe("exportToFile — the export is held to the restore's whitelist", () => {
    it("leaves out a file the restore would refuse, and says which", async () => {
      writeFileSync(resolve(tmpDir, "keep.json"), "{}");
      writeFileSync(resolve(tmpDir, ".shadow-target"), "prod");
      writeFileSync(resolve(tmpDir, "sowel.db.bak.1777715864"), "stale");

      const result = await manager.exportToFile("scan.zip");
      const names = new AdmZip(result.path).getEntries().map((e) => e.entryName);

      expect(names).toContain("data/keep.json");
      expect(names).not.toContain("data/.shadow-target");
      expect(names).not.toContain("data/sowel.db.bak.1777715864");
    });

    it("round-trips everything it did archive", async () => {
      // The property that matters: whatever comes out of an export goes back
      // in. Before this, an archive could contain entries its own restore
      // dropped with nothing but a log line.
      writeFileSync(resolve(tmpDir, ".jwt-secret"), "s3cr3t");
      writeFileSync(resolve(tmpDir, "tokens.json"), "{}");
      const result = await manager.exportToFile("roundtrip.zip");
      const archive = new AdmZip(result.path);

      const res = await manager.restoreFromBuffer(archive.toBuffer());

      expect(res.filesSkipped).toBe(0);
      const archived = archive
        .getEntries()
        .filter((e) => e.entryName.startsWith("data/") && !e.isDirectory).length;
      expect(res.filesRestored).toBe(archived);
    });
  });

  // ── #790 — the restore must not hand this deployment a foreign identity ──
  //
  // The #401 guardrail compares the instance id carried in the settings table
  // (which travels inside backups by design) with the `.instance-id` marker
  // beside the database (which describes THIS deployment). Restoring the marker
  // too made both halves come from the same source, so `takeoverPending` could
  // never become true and a prod backup restored on a second machine came up
  // fully armed against the origin instance.
  describe("restoreFromBuffer — #401 guardrail survives a restore (#790)", () => {
    const ORIGIN_ID = "55c68282-8cae-4a4a-b86c-46ae9347fa46";
    const LOCAL_ID = "23972d52-8cff-43ce-b9c8-1ed459ae27d9";

    /** Archive as an instance predating #790 would have produced it. */
    function buildArchiveCarryingOriginIdentity(): Buffer {
      const zip = new AdmZip();
      const tables = Object.fromEntries(BACKUP_TABLES.map((t) => [t, [] as unknown[]]));
      tables.settings = [
        { key: INSTANCE_ID_SETTING, value: ORIGIN_ID, updated_at: "2026-08-01T00:00:00.000Z" },
      ];
      zip.addFile(
        "sowel-backup.json",
        Buffer.from(JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), tables })),
      );
      zip.addFile(`data/${INSTANCE_MARKER_FILE}`, Buffer.from(ORIGIN_ID + "\n"));
      return zip.toBuffer();
    }

    function localMarker(): string | null {
      const p = resolve(tmpDir, INSTANCE_MARKER_FILE);
      return existsSync(p) ? readFileSync(p, "utf-8").trim() : null;
    }

    it("leaves the local instance marker untouched", async () => {
      writeFileSync(resolve(tmpDir, INSTANCE_MARKER_FILE), LOCAL_ID + "\n");

      await manager.restoreFromBuffer(buildArchiveCarryingOriginIdentity());

      expect(localMarker()).toBe(LOCAL_ID);
    });

    it("arms the takeover guardrail on the next boot", async () => {
      writeFileSync(resolve(tmpDir, INSTANCE_MARKER_FILE), LOCAL_ID + "\n");

      await manager.restoreFromBuffer(buildArchiveCarryingOriginIdentity());

      // The settings table now carries the origin deployment's id — that half
      // is meant to travel. What must not travel is the marker.
      const settingsManager = new SettingsManager(db);
      expect(settingsManager.get(INSTANCE_ID_SETTING)).toBe(ORIGIN_ID);

      const identity = resolveInstanceIdentity({
        settingsManager,
        dataDir: tmpDir,
        takeoverConfirmed: false,
        logger,
      });

      expect(identity.takeoverPending).toBe(true);
      expect(identity.instanceId).toBe(ORIGIN_ID);
    });

    it("leaves the guardrail disarmed when an instance restores its own backup", async () => {
      // The common case, and the one this exclusion could plausibly break: the
      // marker is skipped, but the settings row carries this instance's own id,
      // so the two halves still agree and nothing is prompted.
      writeFileSync(resolve(tmpDir, INSTANCE_MARKER_FILE), LOCAL_ID + "\n");

      const zip = new AdmZip();
      const tables = Object.fromEntries(BACKUP_TABLES.map((t) => [t, [] as unknown[]]));
      tables.settings = [
        { key: INSTANCE_ID_SETTING, value: LOCAL_ID, updated_at: "2026-08-01T00:00:00.000Z" },
      ];
      zip.addFile(
        "sowel-backup.json",
        Buffer.from(JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), tables })),
      );
      zip.addFile(`data/${INSTANCE_MARKER_FILE}`, Buffer.from(LOCAL_ID + "\n"));

      await manager.restoreFromBuffer(zip.toBuffer());

      expect(localMarker()).toBe(LOCAL_ID);
      const identity = resolveInstanceIdentity({
        settingsManager: new SettingsManager(db),
        dataDir: tmpDir,
        takeoverConfirmed: false,
        logger,
      });
      expect(identity.takeoverPending).toBe(false);
    });

    it("does not create a marker on an instance that has none yet", async () => {
      // A restore onto a pristine data dir must leave the identity to be minted
      // on the next boot, not adopt the origin's.
      expect(localMarker()).toBeNull();

      await manager.restoreFromBuffer(buildArchiveCarryingOriginIdentity());

      expect(localMarker()).toBeNull();
    });
  });
});

/**
 * Which tables a backup carries.
 *
 * A table missing from this list is not merely left out of the export: the
 * restore clears `equipments`, foreign keys are on, and anything referencing it
 * is cascaded away. So an omission silently destroys data on restore rather than
 * merely failing to preserve it — which is how a learned PV model disappeared.
 */
describe("BACKUP_TABLES covers everything a restore would cascade away", () => {
  it("carries the PV forecast tables (spec 160/161)", () => {
    expect(BACKUP_TABLES).toContain("pv_forecast_model");
    expect(BACKUP_TABLES).toContain("pv_forecast_sample");
  });

  it("carries the PV health tables (spec 162)", () => {
    expect(BACKUP_TABLES).toContain("pv_health_day");
    // The standing alert too: lost on restore, a fault would be re-raised as
    // new and its recovery would never be announced.
    expect(BACKUP_TABLES).toContain("pv_health_alert");
  });

  it("lists every child after the parent it references", () => {
    // The list doubles as the insert order on restore; a child inserted before
    // its parent violates the foreign key.
    const order = BACKUP_TABLES.indexOf("equipments");
    expect(BACKUP_TABLES.indexOf("pv_forecast_model")).toBeGreaterThan(order);
    expect(BACKUP_TABLES.indexOf("pv_forecast_sample")).toBeGreaterThan(order);
    expect(BACKUP_TABLES.indexOf("pv_health_day")).toBeGreaterThan(order);
    expect(BACKUP_TABLES.indexOf("data_bindings")).toBeGreaterThan(order);
  });

  it("has no duplicates", () => {
    expect(new Set(BACKUP_TABLES).size).toBe(BACKUP_TABLES.length);
  });
});

describe("dataFileExtension (#829)", () => {
  it("treats a leading-dot basename as its own extension", () => {
    expect(dataFileExtension(".jwt-secret")).toBe(".jwt-secret");
    expect(dataFileExtension(".influx-token")).toBe(".influx-token");
    expect(dataFileExtension(".instance-id")).toBe(".instance-id");
  });

  it("judges a nested file by its basename", () => {
    expect(dataFileExtension("plugins/x/.whatever")).toBe(".whatever");
    expect(dataFileExtension("plugins/x/config.json")).toBe(".json");
  });

  it("behaves ordinarily otherwise", () => {
    expect(dataFileExtension("config.json")).toBe(".json");
    expect(dataFileExtension("archive.tar.gz")).toBe(".gz");
    expect(dataFileExtension("noextension")).toBe("");
  });

  it("preserves case, which the two call sites handle differently", () => {
    // The restore lowercases at its call site, as it always did; the export's
    // exclusion list is case-sensitive, as it always was. Folding case here
    // would silently change which files are left out of a backup.
    expect(dataFileExtension("FOO.LOG")).toBe(".LOG");
  });

  it("leaves no unreachable entry in the restore whitelist", () => {
    // An extension the derivation cannot produce is not a permission, it is a
    // comment that reads like one. `.jwt-secret` and `.influx-token` were
    // exactly that until this fix.
    for (const ext of ALLOWED_RESTORE_EXTENSIONS) {
      expect(dataFileExtension("file" + ext).toLowerCase()).toBe(ext);
      // Bare, with no prefix: this is the leading-dot shape the whole bug is
      // about, and without it the assertion above passes under extname() too.
      expect(dataFileExtension(ext).toLowerCase()).toBe(ext);
    }
  });
});

/**
 * Line-protocol escaping for the InfluxDB half of a backup.
 *
 * Tag values carry equipment and device names, which are whatever the household
 * typed, so this is user data reaching a format with its own escape character.
 */
describe("escapeTag", () => {
  it("escapes the characters line protocol reserves in a tag", () => {
    expect(escapeTag("a,b")).toBe("a\\,b");
    expect(escapeTag("a b")).toBe("a\\ b");
    expect(escapeTag("a=b")).toBe("a\\=b");
  });

  it("escapes the backslash, which is the escape character itself", () => {
    // The defect: a name ending in a backslash was written verbatim, so the
    // parser read the separator that followed as escaped, the tag swallowed the
    // comma, and the rest of the line was misread. Reachable from any equipment
    // or device name.
    expect(escapeTag("Prise garage\\")).toBe("Prise\\ garage\\\\");
    expect(escapeTag("a\\b")).toBe("a\\\\b");
  });

  it("escapes the backslash FIRST, so the ones it inserts are not escaped again", () => {
    // Doing it last would turn the `\,` produced for a comma into `\\,`, which
    // reads as a literal backslash followed by a separator.
    expect(escapeTag("a,b\\c")).toBe("a\\,b\\\\c");
  });

  it("leaves an ordinary name alone", () => {
    expect(escapeTag("Chauffe-eau")).toBe("Chauffe-eau");
  });
});

describe("escapeFieldString", () => {
  it("already had the order right, and keeps it", () => {
    expect(escapeFieldString('a"b')).toBe('a\\"b');
    expect(escapeFieldString("a\\b")).toBe("a\\\\b");
    expect(escapeFieldString('a\\"b')).toBe('a\\\\\\"b');
  });
});

// Spec 186 — the rain bucket takes the backup's rain points, then copies the
// restored hourly rain: a restore only reloads the page, no restart follows.
describe("restoreFromBuffer — InfluxDB connected (spec 186)", () => {
  let tmpDir: string;
  let db: Database.Database;

  beforeEach(() => {
    tmpDir = mkdtempSync(resolve(tmpdir(), "sowel-backup-influx-test-"));
    db = createTestDb();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  function zipWith(entries: Record<string, string>): Buffer {
    const zip = new AdmZip();
    const tables = Object.fromEntries(BACKUP_TABLES.map((t) => [t, []]));
    zip.addFile(
      "sowel-backup.json",
      Buffer.from(JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), tables })),
    );
    for (const [name, content] of Object.entries(entries)) zip.addFile(name, Buffer.from(content));
    return zip.toBuffer();
  }

  function restoreWith(entries: Record<string, string>) {
    const calls: string[] = [];
    const influx = {
      isConnected: () => true,
      getConfig: () => ({ url: "http://influx", org: "o", bucket: "sowel", token: "t" }),
      getClient: () => null,
      waitUntilReady: async () => true,
      ensureBuckets: async () => void calls.push("ensureBuckets"),
      ensureEnergyBuckets: async () => void calls.push("ensureEnergyBuckets"),
      ensureRainBuckets: async (opts?: { backfill?: boolean }) =>
        void calls.push(opts?.backfill === false ? "rain bucket" : "rain backfill"),
    } as unknown as InfluxClient;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(`write ${new URL(url).searchParams.get("bucket")}`);
        return new Response(null, { status: 204 });
      }),
    );
    const manager = new BackupManager({ db, influxClient: influx, logger, dataDir: tmpDir });
    return { calls, done: manager.restoreFromBuffer(zipWith(entries)) };
  }

  it("creates the rain bucket before writing and backfills it after", async () => {
    const { calls, done } = restoreWith({
      "influx-hourly.lp":
        "equipment_data,equipmentId=e,alias=rain,category=rain mean=1 1790000000000000000",
      "influx-rain-hourly.lp":
        "equipment_data,equipmentId=e,alias=rain,category=rain mean=1 1760000000000000000",
    });
    await done;
    expect(calls).toEqual([
      "ensureBuckets",
      "ensureEnergyBuckets",
      "rain bucket",
      "write sowel-hourly",
      "write sowel-rain-hourly",
      "rain backfill",
    ]);
  });

  it("does not backfill when the backup had no time series", async () => {
    const { calls, done } = restoreWith({});
    await done;
    expect(calls).not.toContain("rain backfill");
  });
});

// The pre-update backup read every bucket whole with collectRows: on a 2 GB
// host the raw bucket alone took Sowel past 1 GB and the kernel killed it in
// the middle of the backup. The export now streams, one bucket at a time.
describe("exportToFile — InfluxDB buckets are streamed", () => {
  let tmpDir: string;
  let db: Database.Database;

  beforeEach(() => {
    tmpDir = mkdtempSync(resolve(tmpdir(), "sowel-backup-stream-test-"));
    db = createTestDb();
  });

  afterEach(() => {
    fsFaults.failArchiveWrite = false;
    fsFaults.failSpoolWrite = false;
    fsFaults.failSpoolRead = false;
    fsFaults.slowArchiveOpen = false;
    vi.unstubAllEnvs();
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  type FakeRow = Record<string, unknown>;

  function point(i: number): FakeRow {
    return {
      result: "_result",
      table: 0,
      _start: "2026-10-03T00:00:00Z",
      _stop: "2026-10-10T00:00:00Z",
      _measurement: "equipment_data",
      _field: "value",
      _value: i,
      _time: new Date(Date.UTC(2026, 9, 9) + i * 1000).toISOString(),
      equipmentId: "e",
      alias: "power",
    };
  }

  /**
   * A query API whose buckets are generators: `events` records when each
   * bucket's query is first read and when it is exhausted.
   */
  function managerWith(buckets: Record<string, () => AsyncGenerator<FakeRow>>) {
    const events: string[] = [];
    const queryApi = {
      iterateRows: (flux: string) => {
        const bucket = /from\(bucket: "([^"]+)"\)/.exec(flux)![1];
        const rows = buckets[bucket] ?? async function* () {};
        return (async function* () {
          events.push(`read ${bucket}`);
          try {
            for await (const row of rows()) {
              yield { values: [], tableMeta: { toObject: () => row } };
            }
            events.push(`done ${bucket}`);
          } finally {
            events.push(`closed ${bucket}`);
          }
        })();
      },
    };
    const influx = {
      isConnected: () => true,
      getConfig: () => ({ url: "http://influx", org: "o", bucket: "sowel", token: "t" }),
      getClient: () => ({ getQueryApi: () => queryApi }),
    } as unknown as InfluxClient;
    const manager = new BackupManager({ db, influxClient: influx, logger, dataDir: tmpDir });
    return { manager, events };
  }

  async function exportZip(manager: BackupManager): Promise<AdmZip> {
    const { path } = await manager.exportToFile("stream.zip");
    return new AdmZip(path);
  }

  function lines(zip: AdmZip, name: string): string[] {
    return zip.readAsText(name).trim().split("\n");
  }

  it("writes every row of a bucket larger than one chunk, and no file for an empty one", async () => {
    const { manager } = managerWith({
      sowel: async function* () {
        for (let i = 0; i < 5000; i++) yield point(i);
      },
    });
    const zip = await exportZip(manager);

    const raw = lines(zip, "influx-raw.lp");
    expect(raw).toHaveLength(5000);
    expect(raw[0]).toBe(
      `equipment_data,equipmentId=e,alias=power value=0 ${Date.UTC(2026, 9, 9) * 1_000_000}`,
    );
    expect(raw[4999]).toMatch(/^equipment_data,equipmentId=e,alias=power value=4999 \d+$/);
    expect(zip.getEntry("influx-hourly.lp")).toBeNull();
    expect(zip.getEntry("sowel-backup.json")).not.toBeNull();
  });

  it("reads every bucket to the end even while nobody reads the archive", async () => {
    // A download stalled for longer than the client's socket timeout used to
    // cut the bucket being streamed. The queries no longer wait on the reader:
    // this bucket compresses to far more than archiver buffers, and nothing
    // reads the archive.
    const big = async function* () {
      for (let i = 0; i < 200_000; i++) yield { ...point(i), _value: Math.random() };
    };
    const { manager, events } = managerWith({ sowel: big, "sowel-hourly": big });
    const archive = new ZipArchive({ zlib: { level: 6 } });
    await manager.buildArchive(archive);

    expect(events).toContain("done sowel");
    expect(events).toContain("done sowel-hourly");
    archive.destroy();
    // Compressing 400,000 rows is real CPU work: 3 to 5 s on a CI runner, too
    // close to the default 5 s. A read that hangs still fails, later.
  }, 30_000);

  it("stops querying once the archive is destroyed, without hanging", async () => {
    // A dropped download destroys the archive (fastify does on disconnect).
    const archive = new ZipArchive({ zlib: { level: 6 } });
    const { manager, events } = managerWith({
      sowel: async function* () {
        // Before the bucket's first row: nothing listens to the archive yet.
        archive.destroy();
        await new Promise((resolveTimer) => setTimeout(resolveTimer, 20));
        yield point(1);
        yield point(2);
      },
      "sowel-hourly": async function* () {
        yield point(3);
      },
    });
    await manager.buildArchive(archive);

    expect(events).not.toContain("read sowel-hourly");
  });

  it("keeps the rows read when a query fails mid-stream, and the rest of the backup", async () => {
    writeFileSync(resolve(tmpDir, ".jwt-secret"), "s3cr3t");
    const { manager } = managerWith({
      sowel: async function* () {
        yield point(1);
        yield point(2);
        throw new Error("socket timeout");
      },
      "sowel-hourly": async function* () {
        yield point(3);
      },
    });
    const zip = await exportZip(manager);

    expect(lines(zip, "influx-raw.lp")).toHaveLength(2);
    expect(lines(zip, "influx-hourly.lp")).toHaveLength(1);
    expect(zip.getEntry("data/.jwt-secret")).not.toBeNull();
  });

  it("skips a bucket whose query is refused up front", async () => {
    const { manager } = managerWith({
      // eslint-disable-next-line require-yield -- refused before any row
      sowel: async function* () {
        throw new Error("bucket not found");
      },
      "sowel-daily": async function* () {
        yield point(1);
      },
    });
    const zip = await exportZip(manager);

    expect(zip.getEntry("influx-raw.lp")).toBeNull();
    expect(lines(zip, "influx-daily.lp")).toHaveLength(1);
  });
  it("rejects on a failed write instead of crashing the process", async () => {
    // The output is a directory: the write stream errors. This used to escape
    // as an unhandled rejection, which exits Sowel.
    mkdirSync(resolve(tmpDir, "backups", "stream.zip"), { recursive: true });
    const { manager } = managerWith({});

    await expect(manager.exportToFile("stream.zip")).rejects.toThrow();
  });

  it("leaves no truncated archive behind when the export fails", async () => {
    // A truncated ZIP counts as a backup for the rotation.
    const influx = {
      isConnected: () => true,
      getConfig: () => ({ url: "http://influx", org: "o", bucket: "sowel", token: "t" }),
      getClient: () => {
        throw new Error("boom");
      },
    } as unknown as InfluxClient;
    const manager = new BackupManager({ db, influxClient: influx, logger, dataDir: tmpDir });

    await expect(manager.exportToFile("stream.zip")).rejects.toThrow("boom");
    expect(existsSync(resolve(tmpDir, "backups", "stream.zip"))).toBe(false);
  });

  const many = (n: number) =>
    async function* () {
      for (let i = 0; i < n; i++) yield point(i);
    };

  /** File descriptors this process has open. */
  const openFds = () => readdirSync("/dev/fd").length;

  it("stops and releases its files when the archive write fails mid-export", async () => {
    // A full data/ volume during the pre-update backup. The export used to
    // reject but carry on in the background: every remaining bucket queried,
    // spooled and held open, deleted, on a disk already full.
    fsFaults.failArchiveWrite = true;
    const { manager, events } = managerWith({
      sowel: many(50_000),
      "sowel-hourly": many(10),
      "sowel-daily": many(10),
    });
    const fdsBefore = openFds();

    await expect(manager.exportToFile("stream.zip")).rejects.toThrow("ENOSPC");
    await vi.waitFor(() => expect(events).toContain("closed sowel"));
    await new Promise((resolveTimer) => setTimeout(resolveTimer, 50));

    expect(events).not.toContain("done sowel");
    expect(events).not.toContain("read sowel-hourly");
    expect(openFds()).toBeLessThanOrEqual(fdsBefore);
    expect(existsSync(resolve(tmpDir, "backups", "stream.zip"))).toBe(false);
  });

  it("fails the export when a bucket cannot be written to the temporary directory", async () => {
    // Skipping it would let the pre-update backup pass without the energy
    // history, and the update go ahead.
    fsFaults.failSpoolWrite = true;
    const { manager, events } = managerWith({ sowel: many(10), "sowel-hourly": many(10) });

    await expect(manager.exportToFile("stream.zip")).rejects.toThrow("ENOSPC");
    expect(events).not.toContain("read sowel-hourly");
    expect(existsSync(resolve(tmpDir, "backups", "stream.zip"))).toBe(false);
  });

  it("leaves no archive behind when it fails before the archive has finished opening", async () => {
    // Removed while still opening, the file was created again just after:
    // an empty ZIP left in backups/, counted by the rotation.
    fsFaults.slowArchiveOpen = true;
    fsFaults.failSpoolWrite = true;
    const { manager } = managerWith({ sowel: many(10) });

    await expect(manager.exportToFile("stream.zip")).rejects.toThrow("ENOSPC");
    // Past the open: the file must not have come back.
    await new Promise((resolveTimer) => setTimeout(resolveTimer, 100));
    expect(existsSync(resolve(tmpDir, "backups", "stream.zip"))).toBe(false);
  });

  it("fails the export, without crashing, when a spooled bucket cannot be read back", async () => {
    // archiver does not forward the errors of a stream it is given: unheard,
    // this one was an uncaught exception.
    fsFaults.failSpoolRead = true;
    const { manager } = managerWith({ sowel: many(10) });

    await expect(manager.exportToFile("stream.zip")).rejects.toThrow("EIO");
    expect(existsSync(resolve(tmpDir, "backups", "stream.zip"))).toBe(false);
  });

  it("removes the spool directories an unfinished export left behind, and only old ones", async () => {
    const spoolRoot = resolve(tmpDir, "tmp");
    mkdirSync(spoolRoot);
    vi.stubEnv("TMPDIR", spoolRoot);
    const stale = resolve(spoolRoot, "sowel-backup-spool-stale");
    const recent = resolve(spoolRoot, "sowel-backup-spool-recent");
    const unrelated = resolve(spoolRoot, "something-else");
    // A downloaded backup someone parked in /tmp: same name start, not ours.
    const download = resolve(spoolRoot, "sowel-backup-2026-10-01.zip");
    for (const dir of [stale, recent, unrelated]) mkdirSync(dir);
    writeFileSync(download, "zip");
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    for (const old of [stale, unrelated, download]) utimesSync(old, twoDaysAgo, twoDaysAgo);
    const { manager } = managerWith({ sowel: many(10) });

    await exportZip(manager);

    expect(existsSync(stale)).toBe(false);
    expect(existsSync(recent)).toBe(true);
    expect(existsSync(unrelated)).toBe(true);
    expect(existsSync(download)).toBe(true);
    // Its own spool directory is gone too.
    expect(readdirSync(spoolRoot).sort()).toEqual([
      "something-else",
      "sowel-backup-2026-10-01.zip",
      "sowel-backup-spool-recent",
    ]);
  });
});

// A restore read each line protocol entry whole — one buffer, one string, one
// array of lines — and went past 650 MB on a real instance's backup. Entries
// are now inflated and written batch by batch.
describe("restoreFromBuffer — InfluxDB entries are streamed", () => {
  let tmpDir: string;
  let db: Database.Database;

  beforeEach(() => {
    tmpDir = mkdtempSync(resolve(tmpdir(), "sowel-restore-stream-test-"));
    db = createTestDb();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  function lp(from: number, to: number): string[] {
    const out: string[] = [];
    for (let i = from; i < to; i++)
      out.push(`equipment_data,equipmentId=e,alias=power value=${i} ${i}`);
    return out;
  }

  function zipWith(entries: Record<string, string>, stored: string[] = []): Buffer {
    const zip = new AdmZip();
    const tables = Object.fromEntries(BACKUP_TABLES.map((t) => [t, []]));
    zip.addFile(
      "sowel-backup.json",
      Buffer.from(JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), tables })),
    );
    for (const [name, content] of Object.entries(entries)) {
      zip.addFile(name, Buffer.from(content));
      if (stored.includes(name)) zip.getEntry(name)!.header.method = 0;
    }
    return zip.toBuffer();
  }

  function restore(buffer: Buffer) {
    const writes: { bucket: string; body: string }[] = [];
    const influx = {
      isConnected: () => true,
      getConfig: () => ({ url: "http://influx", org: "o", bucket: "sowel", token: "t" }),
      getClient: () => null,
      waitUntilReady: async () => true,
      ensureBuckets: async () => {},
      ensureEnergyBuckets: async () => {},
      ensureRainBuckets: async () => {},
    } as unknown as InfluxClient;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: { body: string }) => {
        writes.push({ bucket: new URL(url).searchParams.get("bucket")!, body: init.body });
        return new Response(null, { status: 204 });
      }),
    );
    const manager = new BackupManager({ db, influxClient: influx, logger, dataDir: tmpDir });
    return { writes, done: manager.restoreFromBuffer(buffer) };
  }

  it("writes every line in batches of 5000, whatever the chunking", async () => {
    const lines = lp(0, 12001);
    const { writes, done } = restore(zipWith({ "influx-raw.lp": lines.join("\n") }));
    const result = await done;

    expect(writes.map((w) => w.body.split("\n").length)).toEqual([5000, 5000, 2001]);
    expect(writes.flatMap((w) => w.body.split("\n"))).toEqual(lines);
    expect(result.influxPointsRestored).toBe(12001);
  });

  it("ignores blank lines and writes nothing for an entry with no line", async () => {
    const { writes, done } = restore(
      zipWith({
        "influx-raw.lp": `\n${lp(0, 2).join("\n")}\n\n`,
        "influx-hourly.lp": "\n  \n",
      }),
    );
    const result = await done;

    expect(writes).toEqual([{ bucket: "sowel", body: lp(0, 2).join("\n") }]);
    expect(result.influxPointsRestored).toBe(2);
  });

  it("reads a stored (uncompressed) entry too", async () => {
    const { writes, done } = restore(
      zipWith({ "influx-daily.lp": lp(0, 3).join("\n") }, ["influx-daily.lp"]),
    );
    await done;

    expect(writes).toEqual([{ bucket: "sowel-daily", body: lp(0, 3).join("\n") }]);
  });

  it("refuses an entry whose crc-32 is wrong before writing any of it", async () => {
    const buffer = zipWith({ "influx-daily.lp": lp(0, 3).join("\n") }, ["influx-daily.lp"]);
    const at = buffer.indexOf("value=1 1");
    buffer.write("value=7 1", at);
    const { writes, done } = restore(buffer);

    await expect(done).rejects.toThrow("CRC32 checksum failed influx-daily.lp");
    expect(writes).toEqual([]);
  });

  /**
   * A backup as the export writes it: archiver, every entry streamed, so each
   * carries a data descriptor and a zero crc in its local header.
   */
  async function archiverZip(entries: Record<string, string[]>): Promise<Buffer> {
    const archive = new ZipArchive({ zlib: { level: 6 } });
    const chunks: Buffer[] = [];
    archive.on("data", (chunk: Buffer) => chunks.push(chunk));
    const ended = new Promise((resolveEnd) => archive.on("end", resolveEnd));
    const tables = Object.fromEntries(BACKUP_TABLES.map((t) => [t, []]));
    archive.append(JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), tables }), {
      name: "sowel-backup.json",
    });
    for (const [name, lines] of Object.entries(entries)) {
      // Odd-sized pieces, so multi-byte characters straddle chunk boundaries.
      const text = Buffer.from(lines.map((line) => `${line}\n`).join(""));
      const pieces: Buffer[] = [];
      for (let i = 0; i < text.length; i += 7777) pieces.push(text.subarray(i, i + 7777));
      archive.append(Readable.from(pieces), { name });
    }
    await archive.finalize();
    await ended;
    return Buffer.concat(chunks);
  }

  /** Overwrite one entry's central-directory field (uncompressed size or crc). */
  function patchCentralHeader(buffer: Buffer, name: string, field: "size" | "crc", value: number) {
    const offset = { crc: 16, size: 24 }[field];
    for (
      let at = buffer.indexOf("PK\x01\x02");
      at !== -1;
      at = buffer.indexOf("PK\x01\x02", at + 4)
    ) {
      const nameLength = buffer.readUInt16LE(at + 28);
      if (buffer.toString("utf-8", at + 46, at + 46 + nameLength) === name) {
        buffer.writeUInt32LE(value >>> 0, at + offset);
        return;
      }
    }
    throw new Error(`No central header for ${name}`);
  }

  it("restores a backup written by the export, multi-byte characters included", async () => {
    const lines = lp(0, 20_000).map((line, i) =>
      i % 3 === 0 ? line.replace("value=", 'label="é€😀ü",value=') : line,
    );
    const { writes, done } = restore(await archiverZip({ "influx-hourly.lp": lines }));
    const result = await done;

    expect(writes.flatMap((w) => w.body.split("\n"))).toEqual(lines);
    expect(result.influxPointsRestored).toBe(20_000);
  });

  it("refuses a deflated entry whose crc-32 is wrong before writing any of it", async () => {
    const buffer = await archiverZip({ "influx-raw.lp": lp(0, 10) });
    patchCentralHeader(buffer, "influx-raw.lp", "crc", 0x12345678);
    const { writes, done } = restore(buffer);

    await expect(done).rejects.toThrow("CRC32 checksum failed influx-raw.lp");
    expect(writes).toEqual([]);
  });

  it("refuses an entry that expands past its declared size, before writing any of it", async () => {
    // A few KB that declare 100 bytes and inflate to megabytes: getData()
    // could never expand past the declared size, the stream must not either.
    const lines = Array.from({ length: 200_000 }, () => "m v=1 1");
    const buffer = await archiverZip({ "influx-raw.lp": lines });
    patchCentralHeader(buffer, "influx-raw.lp", "size", 100);
    const { writes, done } = restore(buffer);

    await expect(done).rejects.toThrow("expands past its declared size of 100 bytes");
    expect(writes).toEqual([]);
  });

  it("keeps a line spread over many chunks whole", async () => {
    const long = `m,${"t=x,".repeat(50_000)}u=y v=1 1`;
    const { writes, done } = restore(await archiverZip({ "influx-daily.lp": [long, "m v=2 2"] }));
    await done;

    expect(writes).toEqual([{ bucket: "sowel-daily", body: `${long}\nm v=2 2` }]);
  });
});

describe("managed services in a backup (spec 238)", () => {
  const ID = "11111111-2222-4333-8444-555555555555";
  const OTHER = "11111111-2222-4333-8444-666666666666";
  let dataDir: string;
  let db: Database.Database;
  beforeEach(() => {
    dataDir = mkdtempSync(resolve(tmpdir(), "sowel-services-backup-"));
    db = createTestDb();
    const insert = db.prepare(
      `INSERT INTO managed_service_instances
         (id, service_id, name, container_name, entry, state, created_at, updated_at)
       VALUES (?, 'zigbee2mqtt', ?, ?, '{}', 'running', '', '')`,
    );
    insert.run(ID, "Maison", "z1");
    insert.run(OTHER, "Grange", "z2");
  });
  afterEach(() => {
    db.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const manager = (maxRestoreBytes?: number) => {
    const backup = new BackupManager({
      db,
      influxClient: stubInflux,
      logger,
      dataDir,
      maxRestoreBytes,
    });
    backup.attachServices({
      exportData: async (dir) => {
        mkdirSync(resolve(dir, ID));
        writeFileSync(resolve(dir, ID, "0.tar"), "network keys");
        return [
          { id: ID, name: "Maison", files: ["0.tar"], left: null },
          { id: OTHER, name: "Grange", files: [], left: "too_large" },
        ];
      },
    });
    return backup;
  };
  const exported = async () => {
    const { path } = await manager().exportToFile("b.zip");
    return new AdmZip(path);
  };

  it("carries their data, and says at the restore what it does not", async () => {
    const zip = await exported();
    expect(zip.getEntry(`services/${ID}/0.tar`)!.getData().toString()).toBe("network keys");
    const result = await manager().restoreFromBuffer(zip.toBuffer());
    expect(result.servicesWithoutData).toEqual([{ name: "Grange", reason: "too_large" }]);
    expect(readFileSync(resolve(dataDir, "service-restore", ID, "0.tar"), "utf-8")).toBe(
      "network keys",
    );
  });

  it("writes back nothing but the tar of a service it restores", async () => {
    const zip = await exported();
    const evil = "services/99999999-2222-4333-8444-555555555555/0.tar";
    for (const name of [`services/${ID}/run.sh`, `services/${ID}/../../../x.tar`, evil]) {
      zip.addFile(name, Buffer.from("x"));
    }
    await manager().restoreFromBuffer(zip.toBuffer());
    expect(readdirSync(resolve(dataDir, "service-restore"))).toEqual([ID]);
    expect(readdirSync(resolve(dataDir, "service-restore", ID))).toEqual(["0.tar"]);
  });

  it.each([undefined, 5])("remembers a restore cut short before it (cap %s)", async (cap) => {
    const zip = await exported();
    const mark = resolve(dataDir, "service-restore", `${ID}.started`);
    mkdirSync(resolve(dataDir, "service-restore"));
    writeFileSync(mark, "");
    await manager(cap)
      .restoreFromBuffer(zip.toBuffer())
      .catch(() => {});
    expect(existsSync(mark)).toBe(true);
  });

  it("stops at the size cap", async () => {
    const zip = await exported();
    await expect(manager(5).restoreFromBuffer(zip.toBuffer())).rejects.toThrow(
      BackupSizeCapExceededError,
    );
  });

  it("an archive without services leaves nothing to restore", async () => {
    const zip = await exported();
    const payload = JSON.parse(zip.getEntry("sowel-backup.json")!.getData().toString());
    payload.tables.managed_service_instances = [];
    zip.updateFile("sowel-backup.json", Buffer.from(JSON.stringify(payload)));
    await manager().restoreFromBuffer(zip.toBuffer());
    expect(existsSync(resolve(dataDir, "service-restore"))).toBe(false);
  });
});

describe("tables a restore must not lose or choke on (audit)", () => {
  let dataDir: string;
  let db: Database.Database;
  let backup: BackupManager;
  beforeEach(() => {
    dataDir = mkdtempSync(resolve(tmpdir(), "sowel-tables-backup-"));
    db = createTestDb();
    backup = new BackupManager({ db, influxClient: stubInflux, logger, dataDir });
  });
  afterEach(() => {
    db.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const seedUserWithMfa = () => {
    db.prepare(
      `INSERT INTO users (id, username, display_name, password_hash) VALUES ('u1','alice','Alice','h')`,
    ).run();
    db.prepare(`INSERT INTO user_mfa_totp (user_id, secret) VALUES ('u1', 'SECRET')`).run();
    db.prepare(
      `INSERT INTO user_mfa_backup_codes (id, user_id, code_hash) VALUES ('b1','u1','hash')`,
    ).run();
  };
  const zipOf = (tables: Record<string, unknown[]>) => {
    const zip = new AdmZip();
    zip.addFile(
      "sowel-backup.json",
      Buffer.from(JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), tables })),
    );
    return zip.toBuffer();
  };

  it("covers every migration table: exported or excluded on purpose", () => {
    const all = (
      db
        .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)
        .all() as { name: string }[]
    ).map((r) => r.name);
    const known = new Set<string>([...BACKUP_TABLES, ...Object.keys(BACKUP_EXCLUDED_TABLES)]);
    expect(all.filter((t) => !known.has(t))).toEqual([]);
    // Neither list may name a table that no longer exists.
    expect([...known].filter((t) => !all.includes(t))).toEqual([]);
    expect(BACKUP_TABLES.filter((t) => t in BACKUP_EXCLUDED_TABLES)).toEqual([]);
  });

  it("round-trips the MFA rows", async () => {
    seedUserWithMfa();
    await backup.exportToFile("mfa.zip");
    db.prepare(`DELETE FROM users`).run(); // cascades the MFA rows away
    await backup.restoreFromBuffer(backup.readLocalBackup("mfa.zip"));
    expect(db.prepare(`SELECT secret FROM user_mfa_totp WHERE user_id='u1'`).get()).toEqual({
      secret: "SECRET",
    });
    expect(db.prepare(`SELECT COUNT(*) n FROM user_mfa_backup_codes`).get()).toEqual({ n: 1 });
  });

  it("an older archive keeps the live MFA rows of a user it still has", async () => {
    seedUserWithMfa();
    const old = Object.fromEntries(
      BACKUP_TABLES.filter((t) => !["user_mfa_totp", "user_mfa_backup_codes"].includes(t)).map(
        (t) => [t, [] as unknown[]],
      ),
    );
    old.users = [{ id: "u1", username: "alice", display_name: "Alice", password_hash: "h" }];
    await backup.restoreFromBuffer(zipOf(old));
    expect(db.prepare(`SELECT COUNT(*) n FROM user_mfa_totp`).get()).toEqual({ n: 1 });
    expect(db.prepare(`SELECT COUNT(*) n FROM user_mfa_backup_codes`).get()).toEqual({ n: 1 });
  });

  it("an older archive restores despite rows of excluded tables whose parent is gone", async () => {
    seedUserWithMfa();
    db.prepare(`INSERT INTO zones (id, name) VALUES ('z1','Z')`).run();
    db.prepare(`INSERT INTO equipments (id, name, zone_id) VALUES ('e1','E','z1')`).run();
    db.prepare(
      `INSERT INTO timed_actions (equipment_id, alias, action_value, revert_value, expires_at, armed_at)
       VALUES ('e1','a','1','0',1,1)`,
    ).run();
    db.prepare(
      `INSERT INTO pool_runtime_state (equipment_id, current_state, state_since, last_reset_date)
       VALUES ('e1','ON','x','y')`,
    ).run();
    db.prepare(
      `INSERT INTO mfa_trusted_devices (id, user_id, token_hash, expires_at) VALUES ('t1','u1','h','2099-01-01')`,
    ).run();
    // Archive from before the equipment and the user existed.
    const old = Object.fromEntries(BACKUP_TABLES.map((t) => [t, [] as unknown[]]));
    delete old.user_mfa_totp;
    delete old.user_mfa_backup_codes;
    const result = await backup.restoreFromBuffer(zipOf(old));
    expect(result.success).toBe(true);
    for (const t of [
      "timed_actions",
      "pool_runtime_state",
      "mfa_trusted_devices",
      "user_mfa_totp",
    ]) {
      expect(db.prepare(`SELECT COUNT(*) n FROM ${t}`).get()).toEqual({ n: 0 });
    }
  });
});

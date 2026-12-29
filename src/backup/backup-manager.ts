import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
  statSync,
  unlinkSync,
  mkdtempSync,
  rmSync,
  renameSync,
  openSync,
  createReadStream,
  createWriteStream,
} from "node:fs";
import type { ReadStream } from "node:fs";
import { resolve, dirname, basename, sep } from "node:path";
import { tmpdir } from "node:os";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import { createInflateRaw, crc32 } from "node:zlib";
import { ZipArchive } from "archiver";
import type { Archiver } from "archiver";
import AdmZip from "adm-zip";
import type { QueryApi, Row } from "@influxdata/influxdb-client";
import type Database from "better-sqlite3";
import type { Logger } from "../core/logger.js";
import type { InfluxClient } from "../core/influx-client.js";
import { INSTANCE_MARKER_FILE } from "../core/instance-identity.js";

/** Data of the managed services, for the archive (spec 238, FR10). */
export interface ServiceDataExporter {
  /** Copy each service's data into its own folder of `dir`, named by its id. */
  exportData(dir: string): Promise<ServiceExport[]>;
}

export interface ServiceExport {
  id: string;
  name: string;
  /** Files of `<dir>/<id>/`. */
  files: string[];
  /** Why its data is not in the archive, or null when it is. */
  left: "too_large" | "not_saved" | "busy" | "no_container" | "failed" | null;
}

/** Archive folder of the services' data, and its report. */
const SERVICES_PREFIX = "services/";
const SERVICES_REPORT = "services/report.json";
/** `services/<instance id>/<n>.tar`: nothing else is written back. */
const SERVICE_ENTRY = /^services\/([0-9a-f-]{36})\/(\d{1,2}\.tar)$/;
/** Where a restore leaves it, for the services to take at the next boot. */
export const SERVICE_RESTORE_SUBDIR = "service-restore";

export interface BackupManagerDeps {
  db: Database.Database;
  influxClient: InfluxClient;
  logger: Logger;
  dataDir: string; // path to data/ directory
  /** Cap on cumulative uncompressed bytes during restore (spec 089 C2). Default 1 GB. */
  maxRestoreBytes?: number;
}

/**
 * The extension of a data file, as BOTH the export scan and the restore
 * whitelist must agree it is (#829).
 *
 * A leading-dot basename is its own extension: `.jwt-secret` is not "a file
 * named .jwt-secret with no extension", it is the secret file, and
 * `ALLOWED_RESTORE_EXTENSIONS` has always been written that way. `extname()`
 * disagrees and returns "" for that shape, which is what left a dotfile-sized
 * hole in the spec 089 C2 whitelist: the restore's `if (ext && ...)` guard
 * short-circuited on the empty string and let any `data/.<name>` entry
 * through, at any depth. The `.jwt-secret` and `.influx-token` entries in the
 * whitelist were dead code; what actually let those files land was the hole.
 *
 * Derived from the BASENAME, so a nested `plugins/x/.whatever` is judged the
 * same way a top-level `.whatever` is. Case is preserved; the restore
 * lowercases at its call site, as it always did, while the export's exclusion
 * list is case-sensitive, as it always was.
 */
export function dataFileExtension(name: string): string {
  const base = basename(name);
  const dot = base.lastIndexOf(".");
  return dot < 0 ? "" : base.slice(dot);
}

// ── Spec 089 C2: backup restore hardening ─────────────────────────────
// Extensions allowed in `data/` entries of a restore archive. Anything
// else (executables, native modules, scripts) is rejected. Every entry here
// must be producible by `dataFileExtension`, which a test asserts: an entry
// that cannot match is not a permission, it is a comment that reads like one.
export const ALLOWED_RESTORE_EXTENSIONS = new Set([
  ".json",
  ".png",
  ".jpg",
  ".jpeg",
  ".svg",
  ".webp",
  ".db",
  ".db-shm",
  ".db-wal",
  ".jwt-secret",
  ".influx-token",
  ".log",
  ".txt",
]);

const DEFAULT_MAX_RESTORE_BYTES = 1024 * 1024 * 1024; // 1 GB

/** Thrown when cumulative uncompressed entries exceed the configured cap. */
export class BackupSizeCapExceededError extends Error {
  readonly bytes: number;
  readonly cap: number;
  constructor(bytes: number, cap: number) {
    super(`Backup payload exceeds size cap (${bytes} bytes > ${cap} bytes)`);
    this.name = "BackupSizeCapExceededError";
    this.bytes = bytes;
    this.cap = cap;
  }
}

/**
 * ZIP entry detection: symlinks carry the Unix mode S_IFLNK (0o120000)
 * in the upper 16 bits of the entry's external attributes. AdmZip exposes
 * this on entry.attr.
 */
function isSymlinkEntry(entry: AdmZip.IZipEntry): boolean {
  const attr = (entry as unknown as { attr?: number }).attr ?? 0;
  const unixMode = (attr >>> 16) & 0xffff;
  return (unixMode & 0o170000) === 0o120000;
}

// Tables to export, in dependency order (parents first)
export const BACKUP_TABLES = [
  "settings",
  "zones",
  // Spec 230 — after `zones`, which `parent_zone_id` and `zone_id` reference.
  // The box's token rides with it, as an integration's credentials do.
  "annexes",
  "devices",
  "device_data",
  "device_orders",
  "equipments",
  "data_bindings",
  "order_bindings",
  "users",
  "api_tokens",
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
  // Spec 160/161 — after `equipments`, which they reference: this list is the
  // insert order on restore, and `DELETE_ORDER` reverses it so they are cleared
  // first. Omitted, the restore's `DELETE FROM equipments` cascaded into both
  // (foreign keys are ON) and silently threw away a learned array, dropping the
  // forecast back to the provisional estimate for another twelve days.
  "pv_forecast_model",
  "pv_forecast_sample",
  // Spec 162. Same reasoning as the two above, which were missing until a
  // review found the restore cascading them away through `equipments`.
  "pv_health_day",
  "pv_health_alert",
  // Spec 181 — after `equipments`, for the same reason: their gate links
  // cascade from it. Profiles before the accesses that point at them.
  "shared_access_profiles",
  "shared_access_profile_gates",
  "shared_accesses",
  "shared_access_gates",
  "shared_access_disarmed",
  "shared_access_phones",
  "shared_access_journal",
  "shared_access_tombstones",
  // Spec 200 — the arbiter gain cannot be recomputed (the journal is purged
  // after 7 days). No foreign key, so its place in the order does not matter.
  "arbiter_daily_gain",
  // Spec 202 — the dated electricity prices. No foreign key. A backup taken
  // before it has no such table: the restore leaves it empty and the next
  // startup creates the first version again from `energy.tariff`.
  "tariff_versions",
  // Spec 238 — the instances, then their links, which cascade from them. The
  // secrets ride with them, as an integration's credentials do.
  "managed_service_instances",
  "managed_service_links",
  // Added after the archive format shipped (see LATE_TABLES). After `users`,
  // which the first three reference. TOTP secrets are stored in clear in the
  // table (no encryption key), so they ride with it like API tokens do: a
  // restore that dropped them would silently remove a second factor.
  "user_mfa_totp",
  "user_mfa_backup_codes",
  "push_subscriptions",
  // No foreign keys: not rebuildable from anything else.
  "plugin_sources",
  "ev_charge_sessions",
  "ev_vehicle_daily_driving",
  "ev_vehicle_leg_state",
  "weather_temp_extremes",
] as const;

/**
 * Tables left out of a backup ON PURPOSE. Together with BACKUP_TABLES (and
 * the log/session tables below) this must cover every table the migrations
 * create: a test fails when a new migration adds one that is in neither list.
 */
export const BACKUP_EXCLUDED_TABLES: Record<string, string> = {
  refresh_tokens: "sessions: a restored token could revive a revoked session (#1309)",
  mfa_trusted_devices: "trusted browsers skip MFA: restoring one could revive a revoked device",
  timed_actions:
    "stale by nature: restored days later, an expired deadline fires its revert order (e.g. on a gate)",
  pool_runtime_state: "runtime counter of the current day, rebuilt from live states",
  pool_water_temp_state: "last live sample, rebuilt from the next reading",
  submeter_integrator_state: "integrator accumulator, restarts from the next sample",
  battery_alerts: "transient alert, raised again on the next low-battery report",
  recipe_log: "diagnostic log",
  activity_log: "diagnostic log (activity feed)",
  audit_log: "diagnostic log, kept on the instance that produced it",
  arbiter_decision_log: "diagnostic log (purged after 7 days anyway)",
  arbiter_surplus_log: "diagnostic log (purged after 7 days anyway)",
  arbiter_daily_home_metrics: "diagnostic rollup of the arbiter, not configuration",
  arbiter_daily_load_metrics: "diagnostic rollup of the arbiter, not configuration",
};

/**
 * Tables added to BACKUP_TABLES after archives were already in circulation. An
 * older archive does not carry them: the restore leaves the live rows alone
 * (wiping them would, for MFA, silently remove a second factor) and only drops
 * the ones whose parent the archive no longer has.
 */
const LATE_TABLES = new Set<string>([
  "user_mfa_totp",
  "user_mfa_backup_codes",
  "push_subscriptions",
  "plugin_sources",
  "ev_charge_sessions",
  "ev_vehicle_daily_driving",
  "ev_vehicle_leg_state",
  "weather_temp_extremes",
]);

// Sessions are not part of a backup (#1309). A refresh token restored from an
// archive taken before a revocation (#1305: password change, disable, role
// change, MFA reset) would bring the revoked session back, so the export
// leaves them out and the restore clears the table: everyone signs in again.
// Archives taken before the fix still carry the key; the restore accepts it
// and inserts nothing from it.
const SESSION_TABLES = ["refresh_tokens"] as const;

// Reverse order for deletion (children first) + tables not exported but must be cleared
const DELETE_ORDER = ["recipe_log", ...SESSION_TABLES, ...[...BACKUP_TABLES].reverse()];

// Exclude these files from data/ backup (managed separately or transient).
//
// `.instance-id` is here for a different reason than the rest (#790). It is the
// local half of the #401 restored-data guardrail: the settings table carries the
// instance id of the deployment that produced the data, and this marker carries
// the identity of THIS deployment. The guardrail fires when the two disagree, so
// a marker that travels inside the archive makes both halves come from the same
// source and `takeoverPending` structurally false. Listing it here is what keeps
// it out of new archives (`scanDataFiles`) and is the backstop on restore; the
// restore loop names it explicitly one step earlier so that an archive produced
// before this fix leaves a log line rather than being skipped in silence.
const DATA_FILES_EXCLUDE = new Set([
  "sowel.db",
  "sowel.db-wal",
  "sowel.db-shm",
  "sowel.pid",
  INSTANCE_MARKER_FILE,
  // Same reason as the marker above: `scripts/shadow-deploy.sh` writes which
  // host this shadow points at. It describes THIS deployment, so carrying it
  // into an archive would tell a restoring instance to target the machine the
  // data came from.
  ".shadow-target",
]);
const DATA_FILES_EXCLUDE_EXT = new Set([".db", ".pid", ".log"]);

// Local backups subdirectory inside dataDir
const LOCAL_BACKUPS_SUBDIR = "backups";

interface BackupPayload {
  version: 2;
  exportedAt: string;
  tables: Record<string, unknown[]>;
}

// InfluxDB bucket definitions for export/restore
interface InfluxBucketDef {
  filename: string;
  bucketSuffix: string;
  range: string;
}

const INFLUX_BUCKETS: InfluxBucketDef[] = [
  { filename: "influx-raw.lp", bucketSuffix: "", range: "-7d" },
  { filename: "influx-hourly.lp", bucketSuffix: "-hourly", range: "-90d" },
  { filename: "influx-daily.lp", bucketSuffix: "-daily", range: "-5y" },
  { filename: "influx-energy-hourly.lp", bucketSuffix: "-energy-hourly", range: "-2y" },
  { filename: "influx-energy-daily.lp", bucketSuffix: "-energy-daily", range: "-10y" },
  { filename: "influx-rain-hourly.lp", bucketSuffix: "-rain-hourly", range: "-1y" },
];

export interface LocalBackup {
  filename: string;
  size: number;
  createdAt: string;
}

export interface RestoreResult {
  success: true;
  restoredAt: string;
  influxPointsRestored: number;
  /**
   * False when some of the archive's history was not written: InfluxDB did not
   * answer, or refused a batch. Points older than their bucket keeps are not
   * counted as missing, InfluxDB drops them on purpose.
   */
  historyComplete: boolean;
  filesRestored: number;
  /** Data files that could not be written: a full disk, a refused permission. */
  filesFailed: number;
  /**
   * Data-file entries the restore refused: an unlisted extension, a symlink, a
   * path escaping the data directory. Counted rather than left to a log line
   * so a caller can say "3 entries skipped" instead of a silent partial
   * restore (#829 review).
   */
  filesSkipped: number;
  /**
   * Keys the backup carries that the running schema has no column for,
   * typically a backup from a newer Sowel. Their values are not restored;
   * reported here so the loss is not left to a log line (#939).
   */
  columnsSkipped: { table: string; columns: string[] }[];
  /** Managed services whose data is not in the archive, and why (spec 238). */
  servicesWithoutData: { name: string; reason: string }[];
}

/** What a checked archive will leave out once restored. */
export type RestoreCheck = Pick<RestoreResult, "columnsSkipped" | "filesSkipped">;

/**
 * BackupManager — central service for exporting and restoring Sowel state.
 *
 * Used by:
 * - HTTP routes (POST/GET /api/v1/backup, /api/v1/backup/local, /api/v1/backup/restore-local)
 * - the restore at startup (pending-restore.ts)
 * - UpdateManager (auto backup before self-update)
 */
export class BackupManager {
  private db: Database.Database;
  private influxClient: InfluxClient;
  private logger: Logger;
  private dataDir: string;
  private maxRestoreBytes: number;
  private services: ServiceDataExporter | null = null;

  constructor(deps: BackupManagerDeps) {
    this.db = deps.db;
    this.influxClient = deps.influxClient;
    this.logger = deps.logger.child({ module: "backup-manager" });
    this.dataDir = deps.dataDir;
    this.maxRestoreBytes = deps.maxRestoreBytes ?? DEFAULT_MAX_RESTORE_BYTES;
  }

  /** Set once the services are known; without it, a backup has none of their data. */
  attachServices(services: ServiceDataExporter): void {
    this.services = services;
  }

  // ============================================================
  // EXPORT
  // ============================================================

  /**
   * Build a ZIP archive containing the full system backup.
   * Returns the archiver stream — caller is responsible for piping or finalizing.
   *
   * NOTE: this method finalizes the archive itself once everything has been
   * appended; the caller can pipe it to a response or to a file write stream
   * BEFORE calling this method.
   */
  async buildArchive(archive: Archiver): Promise<void> {
    // 0. The services first: an update that ends meanwhile then leaves older
    // data with a newer version, which it can read, and never the reverse.
    await this.appendServices(archive);

    // 1. Collect SQLite data
    const tables: Record<string, unknown[]> = {};
    let totalRows = 0;
    for (const table of BACKUP_TABLES) {
      tables[table] = this.db.prepare(`SELECT * FROM ${table}`).all();
      totalRows += tables[table].length;
    }

    const sqlitePayload: BackupPayload = {
      version: 2,
      exportedAt: new Date().toISOString(),
      tables,
    };

    this.logger.info(
      { tables: BACKUP_TABLES.length, totalRows },
      "Backup export — SQLite data collected",
    );

    // 2. Append SQLite JSON
    archive.append(JSON.stringify(sqlitePayload, null, 2), { name: "sowel-backup.json" });

    // 3. Export InfluxDB buckets as line protocol
    const influxConfig = this.influxClient.getConfig();
    if (this.influxClient.isConnected() && influxConfig) {
      const client = this.influxClient.getClient();
      if (client) {
        const queryApi = client.getQueryApi(influxConfig.org);

        // Every bucket is copied to its own file first, so no query ever waits
        // on archiver or on whoever reads the archive. The files are unlinked
        // once opened: archiver reads them through their descriptors.
        sweepStaleSpoolDirs(this.logger);
        const spoolDir = mkdtempSync(resolve(tmpdir(), SPOOL_DIR_PREFIX));
        const sources = new Set<ReadStream>();
        // A download dropped mid-way destroys the archive: release the files
        // it will never read.
        archive.once("close", () => {
          for (const source of sources) source.destroy();
        });
        try {
          for (const bucketDef of INFLUX_BUCKETS) {
            if (archive.destroyed) {
              this.logger.warn(
                "Backup export stopped — the archive was closed before it was complete",
              );
              return;
            }
            const bucket = `${influxConfig.bucket}${bucketDef.bucketSuffix}`;
            const source = await this.spoolInfluxBucket(
              queryApi,
              bucket,
              bucketDef,
              spoolDir,
              () => archive.destroyed,
            );
            if (!source) continue;
            if (archive.destroyed) {
              source.destroy();
              continue;
            }
            sources.add(source);
            source.once("close", () => sources.delete(source));
            // archiver pipes the file without forwarding its errors: unheard,
            // a read error on it would be an uncaught exception.
            source.once("error", (err) => {
              this.logger.error(
                { err, filename: bucketDef.filename },
                "Backup export failed — could not read back an InfluxDB bucket",
              );
              archive.destroy(err);
            });
            archive.append(source, { name: bucketDef.filename });
          }
        } finally {
          rmSync(spoolDir, { recursive: true, force: true });
        }
      }
    }

    if (archive.destroyed) {
      this.logger.warn("Backup export stopped — the archive was closed before it was complete");
      return;
    }

    // 4. Append data files (tokens, JWT secret — dynamically scanned)
    const { files: dataFiles, skipped } = scanDataFiles(this.dataDir);
    if (skipped.length > 0) {
      // Named, not counted: a file left out of a backup is the kind of thing
      // an operator wants to see before they need it.
      this.logger.info(
        { skipped },
        "Backup export: data files left out, extension not in the restore whitelist",
      );
    }
    for (const filename of dataFiles) {
      const filePath = resolve(this.dataDir, filename);
      if (existsSync(filePath)) {
        try {
          archive.append(readFileSync(filePath), { name: `data/${filename}` });
        } catch (err) {
          this.logger.warn({ err, filename }, "Failed to include data file in backup");
        }
      }
    }

    this.logger.info("Backup export completed — ZIP archive ready");
  }

  /**
   * The managed services' data, one tar per path, and what was left out. A
   * service that cannot be read never fails the backup: it is named instead.
   */
  private async appendServices(archive: Archiver): Promise<void> {
    if (!this.services || archive.destroyed) return;
    const spoolDir = mkdtempSync(resolve(tmpdir(), SPOOL_DIR_PREFIX));
    try {
      const report = await this.services.exportData(spoolDir);
      if (report.length === 0) return;
      for (const service of report) {
        if (service.left) {
          this.logger.warn(
            { service: service.name, reason: service.left },
            "Backup export: data of a managed service left out",
          );
          continue;
        }
        for (const file of service.files) {
          if (archive.destroyed) return;
          const path = resolve(spoolDir, service.id, file);
          // Opened now: the file is unlinked below, before archiver reads it.
          const source = createReadStream(path, { fd: openSync(path, "r") });
          archive.once("close", () => source.destroy());
          source.once("error", (err) => {
            this.logger.error({ err, service: service.name }, "Backup export failed");
            archive.destroy(err);
          });
          archive.append(source, { name: `${SERVICES_PREFIX}${service.id}/${file}` });
        }
      }
      if (archive.destroyed) return;
      const lines = report.map(({ id, name, left }) => ({ id, name, left }));
      archive.append(JSON.stringify(lines, null, 2), { name: SERVICES_REPORT });
    } finally {
      rmSync(spoolDir, { recursive: true, force: true });
    }
  }

  /**
   * Copy one bucket to a file as line protocol, row by row, and return the
   * file opened for reading — or `null` when there is nothing to put in the
   * archive.
   *
   * The bucket is never held in memory: reading the raw bucket whole took
   * more than 1 GB on a 2 GB host and got Sowel killed by the kernel in the
   * middle of the pre-update backup. Nor is it streamed straight into the
   * archive: a reader stalling for longer than the InfluxDB client's socket
   * timeout (a slow download) would cut the bucket short, and a dropped one
   * would leave the query hanging.
   */
  private async spoolInfluxBucket(
    queryApi: QueryApi,
    bucket: string,
    bucketDef: InfluxBucketDef,
    spoolDir: string,
    cancelled: () => boolean,
  ): Promise<ReadStream | null> {
    const flux = `from(bucket: "${bucket}") |> range(start: ${bucketDef.range})`;
    const lines = lineProtocolLines(queryApi.iterateRows(flux));
    let count = 0;
    let queryError: unknown = null;
    let stopped = false;
    async function* chunks(): AsyncGenerator<string> {
      let chunk = "";
      try {
        for await (const line of lines) {
          // Leaving the loop closes the query: a cancelled export does not
          // read the rest of the bucket.
          if (cancelled()) {
            stopped = true;
            return;
          }
          count++;
          chunk += `${line}\n`;
          if (chunk.length >= LINE_PROTOCOL_CHUNK) {
            yield chunk;
            chunk = "";
          }
        }
      } catch (err) {
        // Kept apart from a failed write: what the query gave is whole lines.
        queryError = err;
      }
      if (chunk) yield chunk;
    }

    const path = resolve(spoolDir, bucketDef.filename);
    try {
      await pipeline(chunks(), createWriteStream(path));
    } catch (err) {
      // A local disk failure (full, read-only), not an InfluxDB one: skipping
      // the bucket would let the pre-update backup pass without the energy
      // history, so the whole export fails instead.
      this.logger.error(
        { err, filename: bucketDef.filename },
        "Backup export failed — could not write an InfluxDB bucket to the temporary directory",
      );
      throw err;
    }
    if (stopped) return null;

    if (queryError) {
      // A query refused up front skips the bucket, as before. Cut short
      // mid-way, it keeps what was read.
      if (count === 0) {
        this.logger.warn(
          { err: queryError, filename: bucketDef.filename },
          "Failed to export InfluxDB bucket",
        );
        return null;
      }
      this.logger.warn(
        { err: queryError, filename: bucketDef.filename, lines: count },
        "InfluxDB bucket export cut short — the file in the backup is partial",
      );
    }
    // An empty bucket gets no file, as before.
    if (count === 0) return null;

    this.logger.debug({ bucket, lines: count }, "InfluxDB bucket exported as line protocol");
    return createReadStream(path, { fd: openSync(path, "r") });
  }

  /**
   * Export the full backup to a file in `data/backups/`.
   * Used by UpdateManager (auto backup before update) and future cron backups.
   */
  async exportToFile(filename: string): Promise<{ path: string; size: number }> {
    const backupsDir = resolve(this.dataDir, LOCAL_BACKUPS_SUBDIR);
    mkdirSync(backupsDir, { recursive: true, mode: 0o700 });

    const fullPath = resolve(backupsDir, filename);

    const archive = new ZipArchive({ zlib: { level: 6 } });
    const output = createWriteStream(fullPath);

    const finished = new Promise<void>((resolvePromise, rejectPromise) => {
      output.on("close", () => resolvePromise());
      output.on("error", (err) => rejectPromise(err));
      archive.on("error", (err) => rejectPromise(err));
    });

    archive.pipe(output);
    try {
      // Awaited together: a write that fails (a full disk) rejects here
      // instead of escaping as an unhandled rejection that restarts Sowel.
      await Promise.all([
        (async () => {
          await this.buildArchive(archive);
          await archive.finalize();
        })(),
        finished,
      ]);
    } catch (err) {
      // abort() alone neither closes the archive nor releases the files it
      // was given: destroy() does both, and stops buildArchive at its next
      // check.
      archive.abort();
      archive.destroy();
      output.destroy();
      // An export that fails fast can get here while the file is still
      // opening: removed now, it would be created again just after.
      if (!output.closed) await new Promise((resolveClose) => output.once("close", resolveClose));
      // A truncated archive would count as a backup for the rotation and
      // push out a good one.
      rmSync(fullPath, { force: true });
      throw err;
    }

    const size = statSync(fullPath).size;
    this.logger.info({ filename, size }, "Backup exported to local file");
    return { path: fullPath, size };
  }

  // ============================================================
  // RESTORE
  // ============================================================

  /**
   * Read an archive to its end and throw when it cannot be restored. Nothing
   * is changed, so a running engine can do it.
   */
  async checkArchive(buffer: Buffer): Promise<RestoreCheck> {
    const zip = openZip(buffer);
    const payload = readPayload(zip);
    const columnsSkipped = this.restoreDatabase(payload, { dryRun: true });

    let bytes = 0;
    let filesSkipped = 0;
    for (const entry of zip.getEntries()) {
      const target = this.dataFileTarget(entry);
      if (target === "refused") {
        filesSkipped++;
        continue;
      }
      const isFile = target !== null || serviceEntry(entry, payload) !== null;
      if (isFile) {
        bytes += entry.header.size;
        this.enforceSizeCap(bytes);
      }
      if (isFile || INFLUX_BUCKETS.some((b) => b.filename === entry.entryName)) {
        await verifyEntryCrc(entry);
      }
    }
    return { columnsSkipped, filesSkipped };
  }

  /**
   * Write an archive over this instance's data. Only where nothing else runs:
   * a live engine would go on acting on the new data with its old state
   * (#1703). `PendingRestore.apply` calls it, before anything has started.
   *
   * `onDatabaseRestored` is called once SQLite holds the archive's data: a
   * failure after that leaves a restore done in part.
   */
  async restoreFromBuffer(buffer: Buffer, onDatabaseRestored?: () => void): Promise<RestoreResult> {
    // 1. Extract and validate SQLite payload
    const zip = openZip(buffer);
    const payload = readPayload(zip);

    // 2. Restore SQLite
    let columnsSkipped: RestoreResult["columnsSkipped"];
    try {
      columnsSkipped = this.restoreDatabase(payload, { dryRun: false });
    } catch (err) {
      this.logger.error({ err }, "SQLite restore failed");
      throw err;
    }
    const restoredTables = BACKUP_TABLES.filter((t) => t in payload.tables);
    const totalRestoredRows = restoredTables.reduce((sum, t) => sum + payload.tables[t].length, 0);
    const sessionsDropped = SESSION_TABLES.reduce(
      (sum, t) => sum + (payload.tables[t]?.length ?? 0),
      0,
    );
    this.logger.info(
      { tables: restoredTables.length, totalRows: totalRestoredRows, sessionsDropped },
      "SQLite data restored",
    );
    onDatabaseRestored?.();

    // 3. Restore InfluxDB line protocol files
    let influxPointsRestored = 0;
    const hasHistory = INFLUX_BUCKETS.some((b) => zip.getEntry(b.filename));
    let historyComplete = true;
    const influxConfig = this.influxClient.getConfig();
    // After a power cut InfluxDB may still be starting. Without an answer, the
    // writes below fail and the history is reported missing.
    if (hasHistory) await this.influxClient.waitUntilReady({ timeoutMs: 60_000 });
    if (this.influxClient.isConnected() && influxConfig) {
      // Ensure all buckets exist before writing (critical for fresh InfluxDB)
      try {
        await this.influxClient.ensureBuckets();
        await this.influxClient.ensureEnergyBuckets();
        // The rain bucket must exist to take the backup's rain points; its
        // backfill waits until the hourly ones are written too (below).
        await this.influxClient.ensureRainBuckets({ backfill: false });
      } catch (err) {
        this.logger.warn({ err }, "Failed to ensure InfluxDB buckets before restore");
      }
      for (const bucketDef of INFLUX_BUCKETS) {
        const entry = zip.getEntry(bucketDef.filename);
        if (!entry) continue;

        // Fails the restore on a corrupt entry before a single point of it is
        // written, as reading the entry whole used to.
        await verifyEntryCrc(entry);

        const bucket = `${influxConfig.bucket}${bucketDef.bucketSuffix}`;
        try {
          let lines = 0;
          for await (const batch of lineBatches(entryLines(entry), RESTORE_BATCH_LINES)) {
            const resp = await fetch(
              `${influxConfig.url}/api/v2/write?org=${encodeURIComponent(influxConfig.org)}&bucket=${encodeURIComponent(bucket)}&precision=ns`,
              {
                method: "POST",
                headers: {
                  Authorization: `Token ${influxConfig.token}`,
                  "Content-Type": "text/plain",
                },
                body: batch.join("\n"),
              },
            );
            if (!resp.ok) {
              const text = await resp.text();
              if (!isRetentionDrop(text)) {
                historyComplete = false;
                this.logger.warn(
                  { bucket, status: resp.status, body: text.slice(0, 200) },
                  "InfluxDB write batch failed",
                );
              }
            }
            lines += batch.length;
          }
          if (lines === 0) continue;
          influxPointsRestored += lines;
          this.logger.debug({ bucket, lines }, "InfluxDB bucket restored");
        } catch (err) {
          historyComplete = false;
          this.logger.warn({ err, bucket }, "Failed to restore InfluxDB bucket");
        }
      }

      if (influxPointsRestored > 0) {
        this.logger.info({ points: influxPointsRestored }, "InfluxDB data restored");
        // Copy the restored hourly rain into the rain bucket now, before the
        // hourly bucket can expire it. Never throws.
        await this.influxClient.ensureRainBuckets();
      }
    } else {
      historyComplete = !hasHistory;
      this.logger.warn("InfluxDB not connected — skipping time-series restore");
    }

    // 4. Restore data files (extract all data/* entries from ZIP)
    //    Spec 089 C2: hardened against path traversal, symlink injection,
    //    arbitrary extensions, and zip bombs.
    let filesRestored = 0;
    let filesFailed = 0;
    let filesSkipped = 0;
    let restoreBytes = 0;
    for (const entry of zip.getEntries()) {
      const target = this.dataFileTarget(entry);
      if (target === null) continue;
      if (target === "refused") {
        filesSkipped++;
        continue;
      }
      const { filename, filePath } = target;

      // Read the uncompressed buffer and enforce cumulative cap.
      // Cap exceeded is fatal — we cannot continue without risking disk fill.
      const data = entry.getData();
      restoreBytes += data.length;
      this.enforceSizeCap(restoreBytes);

      try {
        mkdirSync(dirname(filePath), { recursive: true });
        writeFileSync(filePath, data);
        filesRestored++;
        this.logger.debug({ filename }, "Data file restored");
      } catch (err) {
        filesFailed++;
        this.logger.warn({ err, filename }, "Failed to restore data file");
      }
    }

    if (filesRestored > 0) {
      this.logger.info({ filesRestored }, "Data files restored");
    }

    const servicesWithoutData = this.restoreServices(zip, payload, restoreBytes);

    this.logger.info(
      { exportedAt: payload.exportedAt, influxPointsRestored, filesRestored, filesSkipped },
      "Backup restore completed",
    );

    return {
      success: true,
      restoredAt: new Date().toISOString(),
      influxPointsRestored,
      historyComplete,
      filesRestored,
      filesFailed,
      filesSkipped,
      columnsSkipped,
      servicesWithoutData,
    };
  }

  /**
   * Where a `data/` entry of an archive is written. Null when the entry is not
   * a data file to restore, "refused" when it is one the hardening of spec 089
   * keeps out.
   */
  private dataFileTarget(
    entry: AdmZip.IZipEntry,
  ): { filename: string; filePath: string } | "refused" | null {
    if (entry.isDirectory) return null;
    if (!entry.entryName.startsWith("data/")) return null;

    // Refuse symlink entries outright.
    if (isSymlinkEntry(entry)) {
      this.logger.warn(
        { entry: entry.entryName },
        "Backup restore: symlink entry refused (spec 089 C2)",
      );
      return "refused";
    }

    const filename = entry.entryName.slice("data/".length);
    if (!filename) return null;
    if (filename === INSTANCE_MARKER_FILE) {
      // Archives produced before #790 carry the origin deployment's marker.
      // Writing it back would hand this instance the identity of the machine
      // the data came from, which is exactly what the #401 guardrail exists
      // to notice. Keep our own marker.
      this.logger.info(
        { entry: entry.entryName },
        "Backup restore: instance marker in archive ignored — this deployment keeps its own identity (#790)",
      );
      return null;
    }
    if (DATA_FILES_EXCLUDE.has(filename)) return null;

    // Path confinement: resolve + verify the result stays under dataDir.
    // Defeats `data/../../etc/passwd` and absolute-name games.
    const dataDirAbs = resolve(this.dataDir);
    const filePath = resolve(dataDirAbs, filename);
    if (filePath !== dataDirAbs && !filePath.startsWith(dataDirAbs + sep)) {
      this.logger.warn(
        { entry: entry.entryName, resolved: filePath },
        "Backup restore: path traversal refused (spec 089 C2)",
      );
      return "refused";
    }

    // Extension whitelist: reject .sh, .so, .node, etc.
    //
    // The `ext &&` short-circuit is gone with the dotfile hole it belonged
    // to (#829): a name with no dot at all skipped the whitelist by the same
    // mechanism a dotfile did, so `data/plain` landed while `data/plain.sh`
    // was refused. Now that the export is held to this same list, nothing
    // Sowel produces can be extensionless, so refusing it costs nothing and
    // makes the whitelist mean what it says.
    const ext = dataFileExtension(filename).toLowerCase();
    if (!ALLOWED_RESTORE_EXTENSIONS.has(ext)) {
      this.logger.warn(
        { entry: entry.entryName, ext },
        "Backup restore: extension not allowed (spec 089 C2)",
      );
      return "refused";
    }
    return { filename, filePath };
  }

  private enforceSizeCap(bytes: number): void {
    if (bytes <= this.maxRestoreBytes) return;
    this.logger.error(
      { bytes, cap: this.maxRestoreBytes },
      "Backup restore: cumulative size cap exceeded (spec 089 C2)",
    );
    throw new BackupSizeCapExceededError(bytes, this.maxRestoreBytes);
  }

  /**
   * Replace the content of the tables with the archive's, in one transaction,
   * and return the columns it could not place. A dry run does the same work,
   * integrity check included, then rolls it back. It is synchronous: nothing
   * else reads the database while the archive's rows are in it.
   */
  private restoreDatabase(
    payload: BackupPayload,
    { dryRun }: { dryRun: boolean },
  ): RestoreResult["columnsSkipped"] {
    const columnsSkipped: RestoreResult["columnsSkipped"] = [];
    const undo = new Error("dry run");
    const restore = this.db.transaction(() => {
      for (const table of DELETE_ORDER) {
        if (LATE_TABLES.has(table) && !(table in payload.tables)) continue;
        this.db.prepare(`DELETE FROM ${table}`).run();
      }

      for (const table of BACKUP_TABLES) {
        const rows = payload.tables[table];
        if (!rows || rows.length === 0) continue;

        const skipped = this.insertRows(table, rows);
        if (skipped.length > 0) columnsSkipped.push({ table, columns: skipped });
      }

      type FkViolation = { table: string; rowid: number; parent: string; fkid: number };
      let violations = this.db.pragma("foreign_key_check") as FkViolation[];

      // Rows of tables the archive does not carry (excluded ones, late ones)
      // may point at a parent it no longer has: drop those orphans. Rows of
      // tables the archive DID carry stay violations: that is a bad archive.
      const orphans = violations.filter((v) => !(v.table in payload.tables));
      for (const v of orphans) {
        this.db.prepare(`DELETE FROM ${v.table} WHERE rowid = ?`).run(v.rowid);
      }
      if (orphans.length > 0) {
        if (!dryRun) {
          this.logger.warn({ orphans: orphans.length }, "Dropped orphan rows after restore");
        }
        violations = this.db.pragma("foreign_key_check") as FkViolation[];
      }

      if (violations.length > 0) {
        const details = violations
          .slice(0, 10)
          .map((v) => `${v.table} row ${v.rowid} → ${v.parent}`);
        throw new Error(
          `FK integrity check failed: ${violations.length} violation(s). ${details.join("; ")}`,
        );
      }

      if (dryRun) throw undo;
    });

    // Must be outside transaction — SQLite ignores this PRAGMA inside transactions
    this.db.pragma("foreign_keys = OFF");
    try {
      restore();
    } catch (err) {
      if (err !== undo) throw err;
    } finally {
      this.db.pragma("foreign_keys = ON");
    }
    return columnsSkipped;
  }

  /** The bytes of an archive of `data/backups/`, named by its file name alone. */
  readLocalBackup(filename: string): Buffer {
    // The filename names a file in data/backups and nothing else. This used to
    // be a blacklist of "/", "\\" and "..", which is the wrong shape for the
    // job: it has to anticipate every spelling of an escape, and it accepted a
    // bare "." or an absolute Windows path. Taking the basename removes any
    // directory component whatever it looked like, and resolving then proving
    // containment is what makes the guarantee independent of that reasoning.
    const backupsDir = resolve(this.dataDir, LOCAL_BACKUPS_SUBDIR);
    // A bare filename in data/backups, and nothing else.
    //
    // This was a blacklist of "/", "\\" and "..", which is the wrong shape for
    // the job: it has to anticipate every spelling of an escape. Stating what a
    // name may be instead covers the same cases and a few the blacklist missed,
    // "." among them. The backslash is refused even though it is not a
    // separator on the platforms Sowel ships on, because a name carrying one is
    // a caller that thinks it is writing a path.
    //
    // Refusing rather than sanitising is deliberate: taking the basename would
    // turn "../../etc/passwd" into a request for "passwd" inside the backups
    // directory, answering a question nobody asked.
    if (!/^[^/\\]+$/.test(filename) || filename === "." || filename === "..") {
      throw new Error("Invalid filename");
    }
    const fullPath = resolve(backupsDir, filename);
    // And prove it, so the guarantee does not rest on the check above being
    // exactly right.
    if (basename(fullPath) !== filename || !fullPath.startsWith(resolve(backupsDir) + sep)) {
      throw new Error("Invalid filename");
    }
    if (!existsSync(fullPath)) {
      throw new Error(`Backup file not found: ${filename}`);
    }
    return readFileSync(fullPath);
  }

  /**
   * Leave the services' data where they look for it at the next boot. Nothing
   * is done in Docker here: Sowel restarts first, on the restored database.
   * The folder is there whenever the archive has services, data or not: it is
   * what says that missing containers are to be made again.
   */
  private restoreServices(
    zip: AdmZip,
    payload: BackupPayload,
    alreadyRestored: number,
  ): RestoreResult["servicesWithoutData"] {
    const final = resolve(this.dataDir, SERVICE_RESTORE_SUBDIR);
    // Written aside, then renamed: a full disk must not leave half a copy.
    const dir = `${final}.partial`;
    rmSync(dir, { recursive: true, force: true });
    const rows = (payload.tables.managed_service_instances ?? []) as Array<{
      id: string;
      name: string;
    }>;
    // A restore cut short left half filled volumes: what says so must outlive
    // its copy, or they would pass for this machine's own data.
    const marks = rows
      .map((row) => `${row.id}.started`)
      .filter((mark) => existsSync(resolve(final, mark)));
    rmSync(final, { recursive: true, force: true });
    const keepMarks = (folder: string): void => {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      for (const mark of marks) writeFileSync(resolve(folder, mark), "", { mode: 0o600 });
    };
    if (rows.length === 0) return [];
    // In place at once: this archive may still be refused below.
    if (marks.length > 0) keepMarks(final);
    keepMarks(dir);

    let bytes = alreadyRestored;
    const withData = new Set<string>();
    for (const entry of zip.getEntries()) {
      const found = serviceEntry(entry, payload);
      if (!found) continue;
      const { id, file } = found;
      // The declared size first: the entry is read whole.
      bytes += entry.header.size;
      this.enforceSizeCap(bytes);
      mkdirSync(resolve(dir, id), { recursive: true, mode: 0o700 });
      writeFileSync(resolve(dir, id, file), entry.getData(), { mode: 0o600 });
      withData.add(id);
    }

    rmSync(final, { recursive: true, force: true });
    renameSync(dir, final);

    let report: Array<{ id: string; left: string | null }> = [];
    try {
      const entry = zip.getEntry(SERVICES_REPORT);
      const parsed: unknown = entry ? JSON.parse(entry.getData().toString("utf-8")) : [];
      if (Array.isArray(parsed)) report = parsed as typeof report;
    } catch (err) {
      this.logger.warn({ err }, "Backup restore: the services report is not readable");
    }
    this.logger.info({ services: rows.length, withData: withData.size }, "Services to restore");
    return rows
      .filter((row) => !withData.has(row.id))
      .map((row) => ({
        name: row.name,
        reason: String(report.find((line) => line?.id === row.id)?.left ?? "not_in_archive"),
      }));
  }

  /**
   * Insert one table's rows, each with its own keys (#939). The first row's
   * keys used to decide for the whole table, so a column that row lacked was
   * dropped for every row, silently.
   *
   * - A key a row lacks takes the column's DEFAULT for that row only; so does
   *   an explicit null on a NOT NULL column that has a default.
   * - Keys match column names case-insensitively, as SQLite does.
   * - Keys the schema does not have (a backup from a newer Sowel, a hand-built
   *   one) are dropped, named at warn, and returned for the RestoreResult.
   * - A row that is not an object, or carries no known column, fails the
   *   restore with its table and index.
   */
  private insertRows(table: string, rows: unknown[]): string[] {
    const info = this.db.pragma(`table_info(${table})`) as {
      name: string;
      notnull: number;
      dflt_value: unknown;
    }[];
    const byLowerName = new Map(info.map((c) => [c.name.toLowerCase(), c]));
    const unknown = new Set<string>();
    const statements = new Map<string, Database.Statement>();

    rows.forEach((row, index) => {
      if (row === null || typeof row !== "object" || Array.isArray(row)) {
        throw new Error(`Backup table ${table}, row ${index}: not an object`);
      }
      const values = new Map<string, unknown>();
      for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
        const column = byLowerName.get(key.toLowerCase());
        if (!column) {
          unknown.add(key);
          continue;
        }
        if (value == null && column.notnull && column.dflt_value !== null) continue;
        values.set(column.name, value ?? null);
      }
      if (values.size === 0) {
        throw new Error(`Backup table ${table}, row ${index}: no column this schema knows`);
      }

      const columns = [...values.keys()].sort();
      const signature = columns.join(",");
      let stmt = statements.get(signature);
      if (!stmt) {
        stmt = this.db.prepare(
          `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
        );
        statements.set(signature, stmt);
      }
      stmt.run(...columns.map((c) => values.get(c)));
    });

    if (unknown.size > 0) {
      this.logger.warn(
        { table, columns: [...unknown] },
        "Backup carries columns this schema does not have, their values are not restored",
      );
    }
    return [...unknown];
  }

  // ============================================================
  // LOCAL BACKUPS (data/backups/*.zip)
  // ============================================================

  /**
   * List all local backup files in `data/backups/`, sorted by mtime DESC.
   */
  listLocalBackups(): LocalBackup[] {
    const backupsDir = resolve(this.dataDir, LOCAL_BACKUPS_SUBDIR);
    if (!existsSync(backupsDir)) return [];

    const files = readdirSync(backupsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".zip"))
      .map((entry) => {
        const fullPath = resolve(backupsDir, entry.name);
        const stat = statSync(fullPath);
        return {
          filename: entry.name,
          size: stat.size,
          createdAt: stat.mtime.toISOString(),
          mtime: stat.mtimeMs,
        };
      })
      // Newest first. Equal mtimes (coarse filesystem timestamps) fall back to a
      // plain code-unit comparison of the names: deterministic and locale-free, so
      // which file rotation deletes never depends on readdir order (#1125).
      .sort(
        (a, b) =>
          b.mtime - a.mtime || (a.filename < b.filename ? 1 : a.filename > b.filename ? -1 : 0),
      )
      .map(({ filename, size, createdAt }) => ({ filename, size, createdAt }));

    return files;
  }

  /**
   * Delete oldest local backups, keeping only the N most recent.
   * Returns the list of deleted filenames.
   */
  rotateLocalBackups(keep: number): { deleted: string[] } {
    const backups = this.listLocalBackups();
    if (backups.length <= keep) {
      return { deleted: [] };
    }

    const backupsDir = resolve(this.dataDir, LOCAL_BACKUPS_SUBDIR);
    const toDelete = backups.slice(keep);
    const deleted: string[] = [];
    for (const backup of toDelete) {
      try {
        unlinkSync(resolve(backupsDir, backup.filename));
        deleted.push(backup.filename);
      } catch (err) {
        this.logger.warn({ err, filename: backup.filename }, "Failed to delete old local backup");
      }
    }

    if (deleted.length > 0) {
      this.logger.info({ count: deleted.length, deleted }, "Old local backups rotated");
    }
    return { deleted };
  }
}

// ============================================================
// Helpers (module-private)
// ============================================================

function openZip(buffer: Buffer): AdmZip {
  try {
    return new AdmZip(buffer);
  } catch {
    throw new Error("Invalid ZIP file");
  }
}

/** The archive's SQLite payload, checked for its shape. */
function readPayload(zip: AdmZip): BackupPayload {
  const jsonEntry = zip.getEntry("sowel-backup.json");
  if (!jsonEntry) {
    throw new Error("ZIP missing sowel-backup.json");
  }

  let payload: BackupPayload;
  try {
    payload = JSON.parse(jsonEntry.getData().toString("utf-8")) as BackupPayload;
  } catch {
    throw new Error("Invalid JSON in sowel-backup.json");
  }

  if (!payload || payload.version !== 2 || !payload.tables) {
    throw new Error("Invalid backup format (expected version 2)");
  }

  // Validate table names
  for (const tableName of Object.keys(payload.tables)) {
    if (
      !(BACKUP_TABLES as readonly string[]).includes(tableName) &&
      !(SESSION_TABLES as readonly string[]).includes(tableName)
    ) {
      throw new Error(`Unknown table: ${tableName}`);
    }
    if (!Array.isArray(payload.tables[tableName])) {
      throw new Error(`Table ${tableName} must be an array`);
    }
  }
  return payload;
}

/** The service and the file name of a service's data entry, or null (spec 238). */
function serviceEntry(
  entry: AdmZip.IZipEntry,
  payload: BackupPayload,
): { id: string; file: string } | null {
  const [, id, file] = SERVICE_ENTRY.exec(entry.entryName) ?? [];
  if (!id || !file || isSymlinkEntry(entry)) return null;
  const rows = (payload.tables.managed_service_instances ?? []) as Array<{ id: string }>;
  return rows.some((row) => row.id === id) ? { id, file } : null;
}

/**
 * InfluxDB refuses a batch with a 422 when it holds points older than the
 * bucket keeps, though it wrote the others. An archive older than a week always
 * has some for the raw bucket.
 */
function isRetentionDrop(body: string): boolean {
  return /(outside|beyond) retention policy/.test(body) && !/conflict/.test(body);
}

/** Scan data/ directory for files to include in backup (tokens, secrets, etc.) */
function scanDataFiles(dataDir: string): { files: string[]; skipped: string[] } {
  if (!existsSync(dataDir)) return { files: [], skipped: [] };
  const files: string[] = [];
  const skipped: string[] = [];
  for (const entry of readdirSync(dataDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (DATA_FILES_EXCLUDE.has(entry.name)) continue;
    const ext = dataFileExtension(entry.name);
    if (DATA_FILES_EXCLUDE_EXT.has(ext)) continue;
    // The export is held to the SAME whitelist the restore applies, so an
    // archive cannot contain an entry its own restore would refuse. Spec 089
    // was accepted on the note that "no legitimate backup should be rejected",
    // and without this the scan happily archives, say, `data/.shadow-target`
    // or a stray `sowel.db.bak.1777715864`, which the restore then drops with
    // nothing but a log line (#829 review).
    if (!ALLOWED_RESTORE_EXTENSIONS.has(ext.toLowerCase())) {
      skipped.push(entry.name);
      continue;
    }
    files.push(entry.name);
  }
  return { files, skipped };
}

/** Line protocol lines written to InfluxDB per request on restore. */
const RESTORE_BATCH_LINES = 5000;

/**
 * The entry's uncompressed bytes as a stream, inflated on the fly.
 *
 * A bucket is never decompressed whole: reading the hourly bucket as one
 * buffer, then one string, then one array of lines took a restore past
 * 650 MB on a real instance. The compressed bytes are already in memory with
 * the rest of the ZIP, and are small.
 */
function entryStream(entry: AdmZip.IZipEntry): Readable {
  const compressed = Readable.from([entry.getCompressedData()]);
  if (entry.header.method === 0) return compressed.pipe(capAtDeclaredSize(entry));
  if (entry.header.method === 8) {
    const inflate = createInflateRaw();
    const capped = compressed.pipe(inflate).pipe(capAtDeclaredSize(entry));
    // pipe() does not forward errors: a corrupt deflate stream must reach
    // whoever reads the entry.
    inflate.once("error", (err) => capped.destroy(err));
    // Nor does it destroy upstream: a reader that stops early, or the size
    // cap, would leave the zlib handle to the garbage collector.
    capped.once("close", () => inflate.destroy());
    return capped;
  }
  throw new Error(`Unsupported compression method ${entry.header.method} for ${entry.entryName}`);
}

/**
 * Fails the stream once it goes past the size the entry declares.
 *
 * getData() inflated into a buffer of the declared size, so an entry could
 * never expand past it (adm-zip's fix for GHSA-rcw4-f5rp-g42v). Inflated on
 * the fly, nothing else bounds it: a few KB that declare 100 bytes and expand
 * to gigabytes of points would all reach InfluxDB.
 */
function capAtDeclaredSize(entry: AdmZip.IZipEntry): Transform {
  const declared = entry.header.size;
  let bytes = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > declared) {
        callback(
          new Error(`Entry ${entry.entryName} expands past its declared size of ${declared} bytes`),
        );
        return;
      }
      callback(null, chunk);
    },
  });
}

/** Throws the way adm-zip's getData() does when the entry's crc-32 is wrong. */
async function verifyEntryCrc(entry: AdmZip.IZipEntry): Promise<void> {
  let crc = 0;
  for await (const chunk of entryStream(entry)) crc = crc32(chunk as Buffer, crc);
  if (crc >>> 0 !== entry.header.crc >>> 0) {
    throw new Error(`CRC32 checksum failed ${entry.entryName}`);
  }
}

/** The entry's non-blank lines, read chunk by chunk. */
async function* entryLines(entry: AdmZip.IZipEntry): AsyncGenerator<string> {
  const stream = entryStream(entry);
  stream.setEncoding("utf-8");
  let rest = "";
  for await (const chunk of stream) {
    const text = chunk as string;
    // Only a chunk that ends a line is split: re-splitting the whole pending
    // line on every chunk made one very long line cost quadratic time.
    const lastNewline = text.lastIndexOf("\n");
    if (lastNewline === -1) {
      rest += text;
      continue;
    }
    const parts = (rest + text.slice(0, lastNewline)).split("\n");
    rest = text.slice(lastNewline + 1);
    for (const line of parts) if (line.trim()) yield line;
  }
  if (rest.trim()) yield rest;
}

async function* lineBatches(lines: AsyncIterable<string>, size: number): AsyncGenerator<string[]> {
  let batch: string[] = [];
  for await (const line of lines) {
    batch.push(line);
    if (batch.length === size) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length > 0) yield batch;
}

/** Prefix of the temporary directory each export spools its buckets to. */
const SPOOL_DIR_PREFIX = "sowel-backup-spool-";

/** A spool directory older than this was left by an export that never finished. */
const STALE_SPOOL_DIR_MS = 24 * 60 * 60 * 1000;

/**
 * Remove the spool directories of exports that never finished.
 *
 * An export removes its own directory as soon as its files are open, but a
 * process killed mid-export (the kernel, a crash) leaves it behind, in the
 * container's writable layer until the container is recreated. Only old ones
 * go: a directory of a few minutes may belong to an export running now.
 */
function sweepStaleSpoolDirs(logger: Logger): void {
  let names: string[];
  try {
    names = readdirSync(tmpdir());
  } catch (err) {
    logger.warn({ err }, "Backup export: could not sweep old spool directories");
    return;
  }
  const now = Date.now();
  for (const name of names) {
    if (!name.startsWith(SPOOL_DIR_PREFIX)) continue;
    const dir = resolve(tmpdir(), name);
    try {
      // Only directories: a backup ZIP someone left in /tmp is not ours.
      const stat = statSync(dir);
      if (!stat.isDirectory() || now - stat.mtimeMs < STALE_SPOOL_DIR_MS) continue;
      rmSync(dir, { recursive: true, force: true });
      logger.info({ dir }, "Backup export: removed a spool directory left by an unfinished export");
    } catch (err) {
      logger.warn({ err, dir }, "Backup export: could not remove an old spool directory");
    }
  }
}

/** Characters of line protocol handed to archiver at a time. */
const LINE_PROTOCOL_CHUNK = 64 * 1024;

async function* lineProtocolLines(rows: AsyncIterable<Row>): AsyncGenerator<string> {
  for await (const { values, tableMeta } of rows) {
    const line = rowToLineProtocol(tableMeta.toObject(values));
    if (line) yield line;
  }
}

/**
 * Convert a Flux query result row to InfluxDB line protocol.
 * Format: measurement,tag1=val1,tag2=val2 field1=value1,field2="str" timestamp_ns
 */
function rowToLineProtocol(row: Record<string, unknown>): string | null {
  const measurement = String(row["_measurement"] ?? "");
  const field = String(row["_field"] ?? "");
  const value = row["_value"];
  const time = String(row["_time"] ?? "");

  if (!measurement || !field || value === undefined || value === null || value === "" || !time)
    return null;

  // Collect tags (skip internal Flux columns)
  const skipKeys = new Set([
    "_measurement",
    "_field",
    "_value",
    "_time",
    "_start",
    "_stop",
    "result",
    "table",
    "",
  ]);
  const tags: string[] = [];
  for (const [k, v] of Object.entries(row)) {
    if (skipKeys.has(k) || v === undefined || v === null || v === "") continue;
    tags.push(`${escapeTag(k)}=${escapeTag(String(v))}`);
  }

  // Build tag set
  const tagSet = tags.length > 0 ? `,${tags.join(",")}` : "";

  // Build field value: number as-is, string quoted
  const strValue = String(value);
  const numVal = Number(value);
  const fieldValue =
    typeof value === "number" || (!isNaN(numVal) && strValue.trim() !== "")
      ? `${numVal}`
      : `"${escapeFieldString(strValue)}"`;

  // Convert ISO timestamp to nanoseconds
  const tsNs = new Date(time).getTime() * 1_000_000;

  return `${escapeTag(measurement)}${tagSet} ${escapeTag(field)}=${fieldValue} ${tsNs}`;
}

/**
 * Escape a measurement name, tag key or tag value for InfluxDB line protocol.
 *
 * The backslash goes FIRST, and its absence was a real defect rather than a
 * scanner nit. Backslash is line protocol's own escape character, so a value
 * ending in one, `Prise garage\` say, was written verbatim and the parser read
 * the following separator as escaped: the tag swallowed the comma and the rest
 * of the line was misread. `escapeFieldString` below already had the order
 * right; this one simply never handled it.
 *
 * Order matters for the same reason it does there: escaping the backslash after
 * the other characters would double-escape the ones just inserted.
 */
export function escapeTag(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/,/g, "\\,").replace(/ /g, "\\ ").replace(/=/g, "\\=");
}

export function escapeFieldString(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { openDatabase, runMigrations } from "../core/database.js";
import type { EventBus } from "../core/event-bus.js";
import { InfluxClient } from "../core/influx-client.js";
import { createLogger, type Logger } from "../core/logger.js";
import type { AppConfig } from "../shared/types.js";
import { BackupManager } from "./backup-manager.js";

// ============================================================
// A restore waits for the next start (#1703)
//
// A running engine used to restore itself: its recipes, timers and
// integrations went on over the new data, wrote the state of instances that no
// longer existed, and could stop the process midway. So it now only checks the
// archive and puts it aside here. The next start applies it before it creates
// anything else.
//
// The folder is never in a backup, which takes the files of `data/` and not its
// folders.
// ============================================================

const RESTORE_SUBDIR = "restore";

/** A start cut short (power, a stop) tries again; one that always fails gives up. */
const MAX_ATTEMPTS = 3;

/**
 * An archive nobody restarted for is dropped. The data went on changing in the
 * meantime, and a power cut weeks later must not take the house back to it.
 */
const MAX_WAIT_MS = 24 * 60 * 60 * 1000;

interface PendingMarker {
  stagedAt: string;
  attempts: number;
  /** SQLite holds the archive's data: giving up now leaves a partial restore. */
  databaseRestored: boolean;
}

export interface RestoreOutcome {
  /**
   * - `restored`: everything the archive holds is back.
   * - `partial`: the configuration is the archive's, some of the history or of
   *   the files is missing.
   * - `failed`: nothing was changed.
   */
  status: "restored" | "partial" | "failed";
  finishedAt: string;
  /** What went wrong, in English like the logs. */
  error: string | null;
}

export interface RestoreStatus {
  /** An archive is ready and waits for a restart. */
  pending: { stagedAt: string } | null;
  last: RestoreOutcome | null;
}

/** The archive put aside for the next start, and how the last restore ended. */
export class PendingRestore {
  private readonly dir: string;
  private readonly archivePath: string;
  private readonly markerPath: string;
  private readonly lastPath: string;

  constructor(dataDir: string) {
    this.dir = resolve(dataDir, RESTORE_SUBDIR);
    this.archivePath = resolve(this.dir, "archive.zip");
    this.markerPath = resolve(this.dir, "pending.json");
    this.lastPath = resolve(this.dir, "last.json");
  }

  /**
   * Put a checked archive aside. It replaces the one that waited, if any. When
   * it does not fit on the disk, it leaves nothing behind, and the one that
   * waited stays.
   */
  stage(archive: Buffer): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.archivePath}.tmp`;
    try {
      writeFileSync(tmp, archive, { mode: 0o600 });
      renameSync(tmp, this.archivePath);
    } catch (err) {
      rmSync(tmp, { force: true });
      throw err;
    }
    this.writeMarker({
      stagedAt: new Date().toISOString(),
      attempts: 0,
      databaseRestored: false,
    });
  }

  isWaiting(): boolean {
    return existsSync(this.markerPath);
  }

  status(): RestoreStatus {
    const marker = readJson<PendingMarker>(this.markerPath);
    return {
      pending: marker ? { stagedAt: marker.stagedAt } : null,
      last: readJson<RestoreOutcome>(this.lastPath),
    };
  }

  /** Restore the waiting archive. Never throws: Sowel starts either way. */
  async apply(manager: BackupManager, logger: Logger): Promise<RestoreOutcome> {
    const marker = readJson<PendingMarker>(this.markerPath);
    let outcome: Omit<RestoreOutcome, "finishedAt">;
    try {
      if (!marker) throw new Error("The waiting restore is not readable");
      if (marker.attempts >= MAX_ATTEMPTS) {
        throw new Error(`Interrupted ${MAX_ATTEMPTS} times`);
      }
      if (marker.attempts === 0 && Date.now() - Date.parse(marker.stagedAt) > MAX_WAIT_MS) {
        throw new Error("Sowel was not restarted within 24 hours");
      }
      marker.attempts++;
      this.writeMarker(marker);

      const result = await manager.restoreFromBuffer(readFileSync(this.archivePath), () => {
        marker.databaseRestored = true;
        this.writeMarker(marker);
      });
      const missing = [
        ...(result.historyComplete ? [] : ["some of the history was not written to InfluxDB"]),
        ...(result.filesFailed > 0 ? [`${result.filesFailed} file(s) could not be written`] : []),
      ];
      outcome =
        missing.length === 0
          ? { status: "restored", error: null }
          : { status: "partial", error: missing.join("; ") };
    } catch (err) {
      logger.error({ err }, "Restore failed");
      outcome = {
        status: marker?.databaseRestored ? "partial" : "failed",
        error: err instanceof Error ? err.message : String(err),
      };
    }
    return this.finish({ ...outcome, finishedAt: new Date().toISOString() }, logger);
  }

  private finish(outcome: RestoreOutcome, logger: Logger): RestoreOutcome {
    try {
      // The marker first: with it, the next start would restore again, over
      // what the house has done since.
      unlinkSync(this.markerPath);
      rmSync(this.archivePath, { force: true });
      writeFileSync(this.lastPath, JSON.stringify(outcome), { mode: 0o600 });
    } catch (err) {
      logger.error({ err }, "Could not put the finished restore away");
    }
    logger[outcome.status === "restored" ? "info" : "error"](
      { status: outcome.status, reason: outcome.error },
      "Restore finished, starting Sowel",
    );
    return outcome;
  }

  private writeMarker(marker: PendingMarker): void {
    const tmp = `${this.markerPath}.tmp`;
    writeFileSync(tmp, JSON.stringify(marker), { mode: 0o600 });
    renameSync(tmp, this.markerPath);
  }
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf-8")) as T;
  } catch {
    return null;
  }
}

/**
 * Called first at startup: does the restore that waits, if there is one, with a
 * database, an InfluxDB client and a log of its own, all closed before the
 * engine opens its own.
 */
export async function runPendingRestore(
  config: AppConfig,
  migrationsDir: string,
): Promise<RestoreOutcome | null> {
  const pending = new PendingRestore(config.dataDir);
  if (!pending.isWaiting()) return null;

  const logHandle = createLogger(config.log.level);
  const logger = logHandle.logger.child({ module: "restore" });
  logger.info("A restore is waiting: doing it before Sowel starts");

  const db = openDatabase(config.sqlite.path, logger);
  const influxClient = new InfluxClient(logger);
  try {
    // Sowel may have been updated since the archive was checked.
    runMigrations(db, migrationsDir, logger);
    influxClient.connect(config.influx);
    const manager = new BackupManager({ db, influxClient, logger, dataDir: config.dataDir });
    return await pending.apply(manager, logger);
  } finally {
    await influxClient.disconnect();
    db.close();
    await logHandle.close();
  }
}

/** Alarm ids of a restore that did not go to its end, worded by the UI. */
const RESTORE_ALARM_MESSAGES = {
  partial: "The backup was restored in part: some of the history or of the files is missing",
  failed: "The backup was not restored: Sowel runs on the data it had before",
};

export function raiseRestoreAlarm(eventBus: EventBus, outcome: RestoreOutcome): void {
  if (outcome.status === "restored") return;
  eventBus.emit({
    type: "system.alarm.raised",
    alarmId: `backup-restore-${outcome.status}`,
    level: "error",
    source: "backup",
    message: RESTORE_ALARM_MESSAGES[outcome.status],
  });
}

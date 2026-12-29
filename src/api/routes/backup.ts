import { ZipArchive } from "archiver";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { localDateStr } from "../../shared/local-date.js";
import type { Logger } from "../../core/logger.js";
import type { BackupManager } from "../../backup/backup-manager.js";
import type { PendingRestore } from "../../backup/pending-restore.js";
import { OperationInProgressError } from "../../services/operation-lock.js";
import type { UpdateManager } from "../../core/update-manager.js";
import type { AuditLogger } from "../../core/audit-logger.js";
import type { UserManager } from "../../auth/user-manager.js";
import { pathIsUnder, requireAdmin } from "../../auth/auth-middleware.js";
import { buildActor } from "../audit-context.js";

interface BackupRouteDeps {
  backupManager: BackupManager;
  pendingRestore: PendingRestore;
  updateManager: Pick<UpdateManager, "hold" | "restartsOnExit">;
  requestRestart: (reason: string) => void;
  auditLogger: AuditLogger;
  userManager: UserManager;
  logger: Logger;
}

// A local-restore request names one backup file. `minLength:1` (with
// coerceTypes:false, issue #452) reproduces the old `!filename || typeof
// filename !== "string"` check; admin gating is an onRequest hook so 403
// still precedes 400.
const restoreLocalBodySchema = {
  type: "object",
  required: ["filename"],
  properties: { filename: { type: "string", minLength: 1 } },
} as const;

export function registerBackupRoutes(app: FastifyInstance, deps: BackupRouteDeps): void {
  const { backupManager, pendingRestore, updateManager, requestRestart } = deps;
  const { auditLogger, userManager, logger: parentLogger } = deps;
  const logger = parentLogger.child({ module: "backup-routes" });

  // Every backup route is admin-only. The hook runs before body-schema
  // validation, preserving the original 403-before-400 ordering; bounded to the
  // /backup subtree so it can't over-match a sibling route.
  app.addHook("onRequest", async (request, reply) => {
    if (pathIsUnder(request, "/api/v1/backup")) {
      requireAdmin(request, reply);
    }
  });

  /**
   * Check an archive and put it aside for the next start, which restores it
   * (#1703). A refused archive leaves the engine as it was. The answer goes out
   * before the process ends.
   */
  async function restore(
    request: FastifyRequest,
    reply: FastifyReply,
    archive: Buffer,
    meta: Record<string, unknown>,
  ) {
    // Held to the end of the process when it restarts: an update or a service
    // operation started meanwhile would be cut short.
    let release: () => void;
    try {
      release = updateManager.hold("Restore");
    } catch (err) {
      if (!(err instanceof OperationInProgressError)) throw err;
      return reply.code(409).send({ error: err.message });
    }
    let restarting = false;
    let checked = false;
    try {
      const check = await backupManager.checkArchive(archive);
      checked = true;
      pendingRestore.stage(archive);
      restarting = await updateManager.restartsOnExit();
      auditLogger.log({
        ...buildActor(request, userManager),
        action: "backup.restore",
        ip: request.ip,
        meta,
      });
      logger.info({ ...meta, restarting }, "Backup checked, it is restored at the next start");
      if (restarting) requestRestart("backup restore");
      return { success: true, restartRequired: true, restarting, ...check };
    } catch (err) {
      logger.warn({ err, checked }, "Restore refused, nothing was changed");
      const message = err instanceof Error ? err.message : "Restore failed";
      return reply.code(checked ? 500 : 400).send({ error: message });
    } finally {
      if (!restarting) release();
    }
  }

  // ============================================================
  // GET /api/v1/backup — Export full system as ZIP
  // ============================================================
  app.get("/api/v1/backup", async (request, reply) => {
    const dateStr = localDateStr();
    reply
      .header("Content-Type", "application/zip")
      .header("Content-Disposition", `attachment; filename="sowel-backup-${dateStr}.zip"`);

    const archive = new ZipArchive({ zlib: { level: 6 } });

    // Build archive — append + finalize handled by BackupManager
    backupManager
      .buildArchive(archive)
      // A client that dropped the download destroyed the archive: nothing
      // left to finalize.
      .then(() => (archive.destroyed ? undefined : archive.finalize()))
      .catch((err: unknown) => {
        logger.error({ err }, "Backup export failed");
        // destroy() alone: abort() ends the archive cleanly when its queue is
        // idle, and the client then gets a 200 and a ZIP with no central
        // directory. Destroyed, the download is cut off, and the files the
        // archive was given are released.
        archive.destroy();
      });

    auditLogger.log({
      ...buildActor(request, userManager),
      action: "backup.export",
      ip: request.ip,
    });

    return reply.send(archive);
  });

  // ============================================================
  // POST /api/v1/backup — Restore from uploaded ZIP
  // ============================================================
  app.post("/api/v1/backup", async (request, reply) => {
    const data = await request.file();
    if (!data) {
      return reply.code(400).send({ error: "No file uploaded" });
    }

    const buffer = await data.toBuffer();
    return restore(request, reply, buffer, { bytes: buffer.length });
  });

  // ============================================================
  // GET /api/v1/backup/local — List local backups (data/backups/), and the
  // restore that waits or was last done
  // ============================================================
  app.get("/api/v1/backup/local", async () => {
    const backups = backupManager.listLocalBackups();
    return { backups, restore: pendingRestore.status() };
  });

  // ============================================================
  // POST /api/v1/backup/restore-local — Restore from local file
  // ============================================================
  app.post<{ Body: { filename: string } }>(
    "/api/v1/backup/restore-local",
    { schema: { body: restoreLocalBodySchema } },
    async (request, reply) => {
      const { filename } = request.body;
      let archive: Buffer;
      try {
        archive = backupManager.readLocalBackup(filename);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Restore failed";
        const isValidation =
          message.startsWith("Invalid") || message.startsWith("Backup file not found");
        return reply.code(isValidation ? 400 : 500).send({ error: message });
      }
      return restore(request, reply, archive, { filename, source: "local" });
    },
  );
}

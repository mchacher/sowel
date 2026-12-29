import Fastify from "fastify";
import multipart from "@fastify/multipart";
import type { AddressInfo } from "node:net";
import type { Archiver } from "archiver";
import { describe, it, expect, afterEach } from "vitest";
import { createLogger } from "../../core/logger.js";
import { registerBackupRoutes } from "./backup.js";
import { installValidationErrorHandler, validationAjvOptions } from "../error-handler.js";
import { OperationLock } from "../../services/operation-lock.js";
import type { UserRole } from "../../shared/types.js";

// Characterization tests for the #482 schema-validation conversion of the backup
// routes: admin gating moved to an onRequest hook (403 before the 400), and the
// local-restore body validated by schema instead of the hand-rolled filename
// check. POST /api/v1/backup (multipart upload) is intentionally left as-is.

const logger = createLogger("silent").logger;

interface BuildOpts {
  authed?: boolean;
  role?: UserRole;
  /** What `checkArchive` throws: the archive cannot be restored. */
  refusal?: string;
  comesBack?: boolean;
  busy?: string;
}

async function buildApp(opts: BuildOpts = {}) {
  const app = Fastify({ logger: false, ajv: validationAjvOptions });
  await app.register(multipart);
  installValidationErrorHandler(app);

  if (opts.authed) {
    app.addHook("onRequest", async (request) => {
      request.auth = { userId: "u1", role: opts.role ?? "admin" };
    });
  }

  const lock = new OperationLock();
  if (opts.busy) lock.acquire(opts.busy);
  const heldDuringCheck: (string | null)[] = [];
  const staged: string[] = [];
  const restarts: string[] = [];
  registerBackupRoutes(app, {
    backupManager: {
      listLocalBackups: () => [{ filename: "b1.zip" }],
      readLocalBackup: (filename: string) => {
        if (filename !== "b1.zip") throw new Error(`Backup file not found: ${filename}`);
        return Buffer.from(filename);
      },
      checkArchive: async () => {
        heldDuringCheck.push(lock.holder);
        if (opts.refusal) throw new Error(opts.refusal);
        return { columnsSkipped: [], filesSkipped: 0 };
      },
    } as never,
    pendingRestore: {
      stage: (archive: Buffer) => staged.push(archive.toString()),
      status: () => ({ pending: null, last: null }),
    } as never,
    updateManager: {
      hold: (operation) => lock.acquire(operation),
      restartsOnExit: async () => opts.comesBack ?? true,
    },
    requestRestart: (reason) => restarts.push(reason),
    auditLogger: { log: () => {} } as never,
    userManager: { getById: () => ({ username: "admin" }) } as never,
    logger,
  });
  await app.ready();
  return { app, staged, restarts, lock, heldDuringCheck };
}

describe("backup routes (schema validation, #482)", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"] | null = null;

  afterEach(async () => {
    if (app) await app.close();
    app = null;
  });

  it("403s a non-admin on GET /backup/local (admin gate)", async () => {
    const built = await buildApp({ authed: true, role: "standard" });
    app = built.app;
    const res = await app.inject({ method: "GET", url: "/api/v1/backup/local" });
    expect(res.statusCode).toBe(403);
  });

  it("lists local backups for an admin", async () => {
    const built = await buildApp({ authed: true, role: "admin" });
    app = built.app;
    const res = await app.inject({ method: "GET", url: "/api/v1/backup/local" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      backups: [{ filename: "b1.zip" }],
      restore: { pending: null, last: null },
    });
  });

  it("403s a non-admin BEFORE body validation on restore-local (precedence)", async () => {
    const built = await buildApp({ authed: true, role: "standard" });
    app = built.app;
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/backup/restore-local",
      payload: { filename: 123 },
    });
    expect(res.statusCode).toBe(403);
  });

  it("400s an admin with a missing filename, in { error } shape", async () => {
    const built = await buildApp({ authed: true, role: "admin" });
    app = built.app;
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/backup/restore-local",
      payload: {},
    });
    expect(res.statusCode).toBe(400);
    expect(typeof res.json().error).toBe("string");
  });

  const restoreLocal = (filename = "b1.zip") =>
    app!.inject({
      method: "POST",
      url: "/api/v1/backup/restore-local",
      payload: { filename },
    });

  // #1703: the running engine restores nothing itself.
  it("puts a checked backup aside, and restarts to restore it", async () => {
    const built = await buildApp({ authed: true });
    app = built.app;
    const res = await restoreLocal();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      success: true,
      restartRequired: true,
      restarting: true,
      columnsSkipped: [],
      filesSkipped: 0,
    });
    expect(built.staged).toEqual(["b1.zip"]);
    expect(built.restarts).toEqual(["backup restore"]);
    // No update or service operation can start under it, down to the restart.
    expect(built.heldDuringCheck).toEqual(["Restore"]);
    expect(built.lock.holder).toBe("Restore");
  });

  it("does the same with an uploaded archive", async () => {
    const built = await buildApp({ authed: true });
    app = built.app;
    const form = new FormData();
    form.append("file", new Blob(["uploaded"]), "b.zip");
    const res = await app.inject({ method: "POST", url: "/api/v1/backup", payload: form });
    expect(res.statusCode).toBe(200);
    expect(built.staged).toEqual(["uploaded"]);
    expect(built.restarts).toHaveLength(1);
  });

  it("asks for the restart, and keeps running, when nothing would bring Sowel back", async () => {
    const built = await buildApp({ authed: true, comesBack: false });
    app = built.app;
    const res = await restoreLocal();
    expect(res.json()).toMatchObject({ restartRequired: true, restarting: false });
    expect(built.staged).toEqual(["b1.zip"]);
    expect(built.restarts).toEqual([]);
    // Nothing is in progress any more: another backup can take its place.
    expect((await restoreLocal()).statusCode).toBe(200);
  });

  it("changes nothing for a backup it refuses", async () => {
    const built = await buildApp({ authed: true, refusal: "FK integrity check failed" });
    app = built.app;
    const res = await restoreLocal();
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "FK integrity check failed" });
    expect(built.lock.holder).toBeNull();
    expect(built.staged).toEqual([]);
    expect(built.restarts).toEqual([]);

    expect((await restoreLocal("missing.zip")).statusCode).toBe(400);
  });

  it("refuses a second restore once Sowel is restarting, and one during a Docker operation", async () => {
    const built = await buildApp({ authed: true });
    app = built.app;
    await restoreLocal();
    expect((await restoreLocal()).statusCode).toBe(409);
    expect(built.restarts).toHaveLength(1);
    await app.close();

    const busy = await buildApp({ authed: true, busy: "Sowel update" });
    app = busy.app;
    const res = await restoreLocal();
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toContain("Sowel update");
    expect(busy.staged).toEqual([]);
  });
});

describe("GET /api/v1/backup — the download", () => {
  let app: ReturnType<typeof Fastify> | null = null;

  afterEach(async () => {
    if (app) await app.close();
    app = null;
  });

  /** A real server: inject() does not show how a client sees a stream cut off. */
  async function serve(buildArchive: (archive: Archiver) => Promise<void>): Promise<string> {
    const server = Fastify({ logger: false });
    app = server;
    server.addHook("onRequest", async (request) => {
      request.auth = { userId: "u1", role: "admin" };
    });
    registerBackupRoutes(server, {
      backupManager: { buildArchive } as never,
      pendingRestore: {} as never,
      updateManager: {} as never,
      requestRestart: () => {},
      auditLogger: { log: () => {} } as never,
      userManager: { getById: () => ({ username: "admin" }) } as never,
      logger,
    });
    await server.listen({ port: 0, host: "127.0.0.1" });
    const { port } = server.server.address() as AddressInfo;
    return `http://127.0.0.1:${port}/api/v1/backup`;
  }

  /** The end-of-central-directory record a complete ZIP ends with. */
  const EOCD = Buffer.from([0x50, 0x4b, 0x05, 0x06]);

  it("sends a complete archive", async () => {
    const url = await serve(async (archive) => {
      archive.append("x".repeat(100_000), { name: "sowel-backup.json" });
    });

    const res = await fetch(url);
    const body = Buffer.from(await res.arrayBuffer());

    expect(res.status).toBe(200);
    expect(body.includes(EOCD)).toBe(true);
  });

  it("cuts the download off when the export fails, instead of ending a truncated ZIP", async () => {
    // A failed bucket spool (a full disk) used to end the archive cleanly: the
    // browser saved a ZIP with no central directory as a successful download.
    const url = await serve(async (archive) => {
      archive.append("x".repeat(100_000), { name: "sowel-backup.json" });
      await new Promise((resolveTimer) => setTimeout(resolveTimer, 50));
      throw new Error("ENOSPC");
    });

    const res = await fetch(url);

    await expect(res.arrayBuffer()).rejects.toThrow();
  });
});

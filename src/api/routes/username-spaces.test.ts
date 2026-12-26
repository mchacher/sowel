import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import type Database from "better-sqlite3";
import { OTP } from "otplib";
import { createLogger } from "../../core/logger.js";
import { createMigratedTestDb } from "../../test-helpers/migrations.js";
import { UserManager } from "../../auth/user-manager.js";
import { MfaService } from "../../auth/mfa-service.js";
import { AuthService } from "../../auth/auth-service.js";
import { AuditLogger } from "../../core/audit-logger.js";
import { registerAuthMiddleware } from "../../auth/auth-middleware.js";
import { installValidationErrorHandler, validationAjvOptions } from "../error-handler.js";
import { registerAuthRoutes } from "./auth.js";
import { registerMeRoutes } from "./me.js";
import { registerMfaRoutes } from "./mfa.js";
import { registerUserRoutes } from "./users.js";

// Issue #1580 — real database, schemas and services: spaces around the username
// are ignored at login and removed when an account is created.

const logger = createLogger("silent").logger;
const PASSWORD = "test-fixture-password";

describe("spaces around the username (#1580)", () => {
  let app: ReturnType<typeof Fastify>;
  let db: Database.Database;
  let userManager: UserManager;

  beforeEach(async () => {
    db = createMigratedTestDb();
    userManager = new UserManager(db, logger);
    const mfaService = new MfaService(db, userManager, logger);
    const authService = new AuthService(
      db,
      userManager,
      mfaService,
      { secret: "test-secret", accessTtl: 900, refreshTtl: 2592000 },
      logger,
    );
    const deps = {
      authService,
      userManager,
      mfaService,
      auditLogger: new AuditLogger(db, logger),
      logger,
    };
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(app);
    registerAuthMiddleware(app, deps);
    registerAuthRoutes(app, deps);
    registerMeRoutes(app, deps);
    registerMfaRoutes(app, deps);
    registerUserRoutes(app, deps);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    db.close();
  });

  const send = (method: "POST" | "PUT", url: string, payload: object, token?: string) =>
    app.inject({
      method,
      url: `/api/v1${url}`,
      payload,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  const account = (username: string) => ({ username, password: PASSWORD, displayName: "Someone" });
  const login = (username: string) => send("POST", "/auth/login", { username, password: PASSWORD });
  const storedNames = () => userManager.getAll().map((u) => u.username);

  it("first-run setup stores the trimmed username and logs in", async () => {
    const res = await send("POST", "/auth/setup", account("bob "));
    expect(res.statusCode).toBe(201);
    expect(res.json()).toHaveProperty("accessToken");
    expect(storedNames()).toEqual(["bob"]);
  });

  it("first-run setup refuses a username made only of spaces", async () => {
    expect((await send("POST", "/auth/setup", account("   "))).statusCode).toBe(400);
    expect(storedNames()).toEqual([]);
  });

  it("user management trims, audits the stored name, and refuses duplicates and blanks", async () => {
    const token = (await send("POST", "/auth/setup", account("alice"))).json().accessToken;

    expect((await send("POST", "/users", account("bob "), token)).statusCode).toBe(201);
    expect((await send("POST", "/users", account("alice "), token)).statusCode).toBe(409);
    expect((await send("POST", "/users", account("   "), token)).statusCode).toBe(400);
    expect(storedNames().sort()).toEqual(["alice", "bob"]);

    const audit = db.prepare("SELECT meta FROM audit_log WHERE action = 'user.create'").all() as {
      meta: string;
    }[];
    expect(audit.map((row) => JSON.parse(row.meta).username)).toEqual(["bob"]);
  });

  it("an account already stored with a space still logs in, re-authenticates and changes password", async () => {
    const old = await userManager.createUser({ ...account("alice"), role: "standard" });
    db.prepare("UPDATE users SET username = 'alice ' WHERE id = ?").run(old.id);
    // A different password proves the exact match is the account being used.
    await userManager.createUser({ ...account("alice"), password: "another-one", role: "admin" });

    const first = await login("alice ");
    expect(first.json().user.id).toBe(old.id);
    const token = first.json().accessToken;

    const totp = new OTP({ strategy: "totp" });
    const { secret } = (await send("POST", "/me/mfa/totp/setup", {}, token)).json();
    const { backupCodes } = (
      await send("POST", "/me/mfa/totp/confirm", { code: await totp.generate({ secret }) }, token)
    ).json();
    const regenerated = await send(
      "POST",
      "/me/mfa/backup-codes/regenerate",
      { password: PASSWORD, code: backupCodes[0], isBackupCode: true },
      token,
    );
    expect(regenerated.statusCode).toBe(200);

    const changed = await send(
      "PUT",
      "/me/password",
      { currentPassword: PASSWORD, newPassword: "brand-new-one" },
      token,
    );
    expect(changed.statusCode).toBe(200);
  });
});

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AuthService } from "./auth-service.js";
import { MfaService } from "./mfa-service.js";
import { UserManager } from "./user-manager.js";
import { registerMeRoutes } from "../api/routes/me.js";
import { registerAuthMiddleware } from "./auth-middleware.js";
import { resolveSubscribedTopics } from "../api/websocket.js";
import { createLogger } from "../core/logger.js";
import { createMigratedTestDb } from "../test-helpers/migrations.js";

// Spec 241 — a token scoped to "assistant" reaches equipments and intents only.
const logger = createLogger("silent").logger;

describe("assistant-scoped API token (spec 241)", () => {
  let db: Database.Database;
  let userManager: UserManager;
  let auth: AuthService;
  let app: ReturnType<typeof Fastify>;
  let userId: string;

  beforeEach(async () => {
    db = createMigratedTestDb();
    userManager = new UserManager(db, logger);
    auth = new AuthService(
      db,
      userManager,
      new MfaService(db, userManager, logger),
      { secret: "s", accessTtl: 900, refreshTtl: 2592000 },
      logger,
    );
    userId = (
      await userManager.createUser({
        username: "alice",
        displayName: "Alice",
        password: "test-fixture-password",
        role: "admin",
      })
    ).id;
    app = Fastify({ logger: false });
    registerAuthMiddleware(app, { authService: auth, userManager, logger });
    const ok = async () => ({ ok: true });
    app.get("/api/v1/equipments", ok);
    app.get("/api/v1/equipments/:id", ok);
    app.get("/api/v1/zones", ok);
    app.post("/api/v1/equipments/:id/intent", ok);
    app.post("/api/v1/equipments/:id/orders/:alias", ok);
    app.put("/api/v1/equipments/:id", ok);
    app.get("/api/v1/settings", ok);
    app.get("/api/v1/users", ok);
    registerMeRoutes(app, {
      authService: auth,
      userManager,
      auditLogger: { log: () => {} },
      mfaService: {},
      logger,
    } as never);
    app.get("/api/v1/managed-services", ok);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    db.close();
  });

  const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, token: string) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` } });

  it("stores the scope and lists it; a plain token lists null", () => {
    auth.createAssistantToken(userId, "matter");
    auth.createApiToken(userId, "plain", null);
    expect(auth.getUserApiTokens(userId).map((t) => [t.name, t.scope])).toEqual([
      ["matter", "assistant"],
      ["plain", null],
    ]);
  });

  it("lets the allowlisted routes through", async () => {
    const { token } = auth.createAssistantToken(userId, "matter");
    for (const [m, u] of [
      ["GET", "/api/v1/equipments"],
      ["GET", "/api/v1/equipments/e1"],
      ["GET", "/api/v1/zones"],
      ["POST", "/api/v1/equipments/e1/intent"],
    ] as const) {
      expect((await call(m, u, token)).statusCode, `${m} ${u}`).toBe(200);
    }
  });

  it("refuses everything else with token_scope", async () => {
    const { token } = auth.createAssistantToken(userId, "matter");
    for (const [m, u] of [
      ["POST", "/api/v1/equipments/e1/orders/state"],
      ["PUT", "/api/v1/equipments/e1"],
      ["GET", "/api/v1/settings"],
      ["GET", "/api/v1/users"],
      ["GET", "/api/v1/me/tokens"],
      ["POST", "/api/v1/me/tokens"],
      ["DELETE", "/api/v1/me/tokens/t1"],
      ["GET", "/api/v1/managed-services"],
    ] as const) {
      const res = await call(m, u, token);
      expect(res.statusCode, `${m} ${u}`).toBe(403);
      expect(res.json().code).toBe("token_scope");
    }
  });

  it("creates a scoped token through POST /me/tokens, validates the scope, and the token cannot manage tokens", async () => {
    const full = auth.createApiToken(userId, "admin-token", null).token;
    const post = (body: object) =>
      app.inject({
        method: "POST",
        url: "/api/v1/me/tokens",
        headers: { authorization: `Bearer ${full}` },
        payload: body,
      });
    expect((await post({ name: "x", scope: "root" })).statusCode).toBe(400);
    const created = await post({ name: "matter", scope: "assistant" });
    expect(created.statusCode).toBe(201);
    expect(auth.getUserApiTokens(userId).find((t) => t.name === "matter")?.scope).toBe("assistant");
    const scoped = created.json().token;
    expect((await call("GET", "/api/v1/equipments", scoped)).statusCode).toBe(200);
    expect((await call("GET", "/api/v1/me/tokens", scoped)).statusCode).toBe(403);
  });

  it("leaves a normal token unchanged", async () => {
    const { token } = auth.createApiToken(userId, "plain", null);
    expect((await call("GET", "/api/v1/settings", token)).statusCode).toBe(200);
    expect((await call("POST", "/api/v1/equipments/e1/orders/state", token)).statusCode).toBe(200);
  });

  it("applies the owner's account on top (no viewer role exists: a disabled owner is refused)", async () => {
    // `standard` may send intents (spec 239), so the role check is shown on a write outside the allowlist's reach.
    const bob = await userManager.createUser({
      username: "bob",
      displayName: "Bob",
      password: "test-fixture-password",
      role: "standard",
    });
    const { token } = auth.createAssistantToken(bob.id, "matter");
    expect((await call("POST", "/api/v1/equipments/e1/intent", token)).statusCode).toBe(200);
    // Disabled owner: the token stops working.
    db.prepare("UPDATE users SET enabled = 0 WHERE id = ?").run(bob.id);
    expect((await call("GET", "/api/v1/equipments", token)).statusCode).toBe(401);
  });

  it("keeps only the equipments topic on /ws", () => {
    expect([
      ...resolveSubscribedTopics(["equipments", "devices", "zones"], "admin", "assistant"),
    ]).toEqual(["system", "equipments"]);
    expect(resolveSubscribedTopics(["devices"], "admin").has("devices")).toBe(true);
  });

  it("migration 054 adds a nullable scope to existing tokens", () => {
    const old = new Database(":memory:");
    const dir = resolve(import.meta.dirname ?? ".", "../../migrations");
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const f of files.filter((f) => f < "054"))
      old.exec(readFileSync(resolve(dir, f), "utf-8"));
    old.exec(
      "INSERT INTO users (id, username, display_name, password_hash, role) VALUES ('u','u','U','x','admin')",
    );
    old.exec("INSERT INTO api_tokens (id, user_id, name, token_hash) VALUES ('t','u','n','h')");
    old.exec(
      readFileSync(
        resolve(
          dir,
          files.find((f) => f.startsWith("054"))!,
        ),
        "utf-8",
      ),
    );
    expect(old.prepare("SELECT scope FROM api_tokens").get()).toEqual({ scope: null });
    old.close();
  });
});

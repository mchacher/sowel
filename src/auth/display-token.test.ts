import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import type Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AuthService } from "./auth-service.js";
import { MfaService } from "./mfa-service.js";
import { UserManager } from "./user-manager.js";
import { registerMeRoutes } from "../api/routes/me.js";
import { SCOPE_ALLOWLISTS, isScopeAllowed, registerAuthMiddleware } from "./auth-middleware.js";
import { createLogger } from "../core/logger.js";
import { createMigratedTestDb } from "../test-helpers/migrations.js";

// Spec 274 — a token scoped to "display" reads what a wall display shows, nothing else.
const logger = createLogger("silent").logger;

const DISPLAY_ROUTES = [
  "/api/v1/equipments",
  "/api/v1/energy/battery-control",
  "/api/v1/energy/history",
  "/api/v1/energy/installation",
  "/api/v1/system/sunlight",
];

/** Every route the server registers, read from the route files: `GET /api/v1/…`. */
function registeredRoutes(): string[] {
  const dir = resolve(import.meta.dirname ?? ".", "../api/routes");
  const found = new Set<string>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.includes(".test."))) {
    const source = readFileSync(resolve(dir, file), "utf-8");
    for (const m of source.matchAll(
      /\bapp\.(get|post|put|patch|delete)\b(?:(?!\bapp\.)[\s\S])*?"(\/api\/v1\/[^"]*)"/g,
    )) {
      found.add(`${m[1]!.toUpperCase()} ${m[2]}`);
    }
  }
  return [...found];
}

describe("display-scoped API token (spec 274)", () => {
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
    const create = (username: string, role: "admin" | "standard") =>
      userManager.createUser({
        username,
        displayName: username,
        password: "test-fixture-password",
        role,
      });
    userId = (await create("alice", "admin")).id;
    app = Fastify({ logger: false });
    registerAuthMiddleware(app, { authService: auth, userManager, logger });
    const ok = async () => ({ ok: true });
    for (const url of DISPLAY_ROUTES) app.get(url, ok);
    app.get("/api/v1/equipments/:id", ok);
    app.post("/api/v1/equipments", ok);
    app.post("/api/v1/equipments/:id/orders/:alias", ok);
    app.post("/api/v1/equipments/:id/intent", ok);
    app.get("/api/v1/settings/energy/contract", ok);
    app.get("/api/v1/logs", ok);
    registerMeRoutes(app, {
      authService: auth,
      userManager,
      auditLogger: { log: () => {} },
      mfaService: {},
      logger,
    } as never);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    db.close();
  });

  const call = (method: "GET" | "POST" | "HEAD" | "DELETE", url: string, token: string) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` } });
  const displayToken = (owner = userId) =>
    auth.createApiToken(owner, "wall", null, "display").token;

  it("reads its routes, whatever the query", async () => {
    const token = displayToken();
    expect(token.startsWith("swa_")).toBe(true);
    for (const url of DISPLAY_ROUTES) {
      expect((await call("GET", url, token)).statusCode, url).toBe(200);
      expect((await call("GET", `${url}?type=a,b`, token)).statusCode, url).toBe(200);
    }
  });

  it("is refused everywhere else, orders and token routes included", async () => {
    const token = displayToken();
    for (const [m, u] of [
      ["GET", "/api/v1/equipments/e1"],
      ["POST", "/api/v1/equipments"],
      ["POST", "/api/v1/equipments/e1/orders/state"],
      ["POST", "/api/v1/equipments/e1/intent"],
      ["GET", "/api/v1/settings/energy/contract"],
      ["GET", "/api/v1/logs"],
      ["GET", "/api/v1/me/tokens"],
      ["POST", "/api/v1/me/tokens"],
      ["DELETE", "/api/v1/me/tokens/t1"],
      ["GET", "/%61pi/v1/logs"],
      ["GET", "/api/v1/nowhere"],
    ] as const) {
      const res = await call(m, u, token);
      expect(res.statusCode, `${m} ${u}`).toBe(403);
      expect(res.json().code, `${m} ${u}`).toBe("token_scope");
    }
  });

  it("does not open HEAD on its routes, which it has no use for", async () => {
    expect((await call("HEAD", "/api/v1/equipments", displayToken())).statusCode).toBe(403);
  });

  it("opens a few of the routes the server registers, all of them reads", () => {
    const routes = registeredRoutes();
    // The scan itself: far more routes than the list, or it proves nothing.
    expect(routes.length).toBeGreaterThan(150);
    const open = routes.filter((r) => {
      const [method, url] = r.split(" ") as [string, string];
      return isScopeAllowed("display", method, url);
    });
    expect(open.sort()).toEqual(DISPLAY_ROUTES.map((u) => `GET ${u}`).sort());
    expect([...SCOPE_ALLOWLISTS.display].every((r) => r.startsWith("GET "))).toBe(true);
  });

  it("gives nothing to an unknown scope, names inherited from Object included", () => {
    for (const scope of ["read-only", "", "constructor", "__proto__", "toString"]) {
      expect(isScopeAllowed(scope, "GET", "/api/v1/equipments"), scope).toBe(false);
    }
    expect(isScopeAllowed("display", "GET", undefined)).toBe(false);
  });

  it("is created through POST /me/tokens and listed with its scope", async () => {
    const full = auth.createApiToken(userId, "admin-token", null).token;
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/me/tokens",
      headers: { authorization: `Bearer ${full}` },
      payload: { name: "wall", scope: "display" },
    });
    expect(res.statusCode).toBe(201);
    expect(auth.getUserApiTokens(userId).find((t) => t.name === "wall")?.scope).toBe("display");
    expect((await call("GET", "/api/v1/equipments", res.json().token)).statusCode).toBe(200);
  });

  it("works for a standard owner, and stops with a disabled one", async () => {
    const bob = await userManager.createUser({
      username: "bob",
      displayName: "Bob",
      password: "test-fixture-password",
      role: "standard",
    });
    const token = displayToken(bob.id);
    expect((await call("GET", "/api/v1/energy/installation", token)).statusCode).toBe(200);
    db.prepare("UPDATE users SET enabled = 0 WHERE id = ?").run(bob.id);
    expect((await call("GET", "/api/v1/energy/installation", token)).statusCode).toBe(401);
  });

  it("is not taken for an assistant token", () => {
    expect(auth.holdsAssistantToken(displayToken())).toBe(false);
  });
});

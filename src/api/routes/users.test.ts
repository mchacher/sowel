import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { createLogger } from "../../core/logger.js";
import { registerUserRoutes } from "./users.js";
import { installValidationErrorHandler, validationAjvOptions } from "../error-handler.js";

// Input-validation characterization (issue #452 / #482) for POST /users and
// PUT /users/:id. These routes are admin-gated by an onRequest hook (runs before
// schema validation), so the test app injects an admin request.auth first.

const revoked: string[] = [];

function makeDeps(overrides: { userExists?: boolean } = {}) {
  const user = { id: "u-1", username: "bob", displayName: "Bob", role: "standard", enabled: true };
  return {
    authService: {
      revokeUserSessions: (userId: string) => {
        revoked.push(userId);
        return 1;
      },
    },
    userManager: {
      getAll: () => [user],
      getById: () => (overrides.userExists === false ? null : user),
      getByUsername: () => null,
      createUser: async () => user,
      updateUser: () => user,
    },
    mfaService: { disable: () => undefined },
    auditLogger: { log: () => undefined },
    logger: createLogger("silent").logger,
  } as unknown as Parameters<typeof registerUserRoutes>[1];
}

function buildApp(overrides: { userExists?: boolean } = {}) {
  const app = Fastify({ logger: false, ajv: validationAjvOptions });
  installValidationErrorHandler(app);
  app.addHook("onRequest", async (request) => {
    (request as unknown as { auth: unknown }).auth = { userId: "admin", role: "admin" };
  });
  registerUserRoutes(app, makeDeps(overrides));
  return app;
}

describe("POST /api/v1/users — input validation (characterization)", () => {
  let app: ReturnType<typeof Fastify>;
  beforeEach(async () => {
    app = buildApp();
    await app.ready();
  });
  afterEach(async () => await app.close());

  const post = (body: unknown) =>
    app.inject({ method: "POST", url: "/api/v1/users", payload: body });

  it("400 { error } when username, password or displayName is missing", async () => {
    for (const body of [
      { password: "secret1", displayName: "Bob" },
      { username: "bob", displayName: "Bob" },
      { username: "bob", password: "secret1" },
    ]) {
      const res = await post(body);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: expect.any(String) });
    }
  });

  it("400 when password is shorter than 6 characters", async () => {
    const res = await post({ username: "bob", password: "12345", displayName: "Bob" });
    expect(res.statusCode).toBe(400);
  });

  it("400 when role is not admin or standard", async () => {
    const res = await post({
      username: "bob",
      password: "secret1",
      displayName: "Bob",
      role: "superuser",
    });
    expect(res.statusCode).toBe(400);
  });

  it("201 for a valid body, with or without an explicit role", async () => {
    expect(
      (await post({ username: "bob", password: "secret1", displayName: "Bob" })).statusCode,
    ).toBe(201);
    expect(
      (
        await post({
          username: "bob",
          password: "secret1",
          displayName: "Bob",
          role: "admin",
        })
      ).statusCode,
    ).toBe(201);
  });
});

describe("PUT /api/v1/users/:id — input validation (characterization, #482)", () => {
  let app: ReturnType<typeof Fastify>;
  afterEach(async () => await app.close());

  const put = (body: unknown) =>
    app.inject({ method: "PUT", url: "/api/v1/users/u-1", payload: body });

  it("404s (before body validation) for an unknown id", async () => {
    app = buildApp({ userExists: false });
    await app.ready();
    // Malformed body (invalid role) against a missing user must 404, not 400.
    const res = await put({ role: "superuser" });
    expect(res.statusCode).toBe(404);
  });

  it("400 { error } when role is not admin or standard", async () => {
    app = buildApp({ userExists: true });
    await app.ready();
    const res = await put({ role: "superuser" });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: expect.any(String) });
  });

  it("400 when enabled is not a boolean", async () => {
    app = buildApp({ userExists: true });
    await app.ready();
    const res = await put({ enabled: "yes" });
    expect(res.statusCode).toBe(400);
  });

  it("200 for a valid partial update", async () => {
    app = buildApp({ userExists: true });
    await app.ready();
    const res = await put({ displayName: "Bobby" });
    expect(res.statusCode).toBe(200);
  });
});

describe("PUT /api/v1/users/:id ends the user's sessions (issue #1305)", () => {
  let app: ReturnType<typeof Fastify>;
  beforeEach(async () => {
    revoked.length = 0;
    app = buildApp();
    await app.ready();
  });
  afterEach(async () => await app.close());

  const put = (body: unknown) =>
    app.inject({ method: "PUT", url: "/api/v1/users/u-1", payload: body });

  it("on a role change", async () => {
    expect((await put({ role: "admin" })).statusCode).toBe(200);
    expect(revoked).toEqual(["u-1"]);
  });

  it("on disable", async () => {
    expect((await put({ enabled: false })).statusCode).toBe(200);
    expect(revoked).toEqual(["u-1"]);
  });

  it("not on a display-name change or a no-op role/enabled", async () => {
    await put({ displayName: "Robert" });
    await put({ role: "standard", enabled: true });
    expect(revoked).toEqual([]);
  });

  it("on an admin MFA reset (the lost-device path)", async () => {
    const res = await app.inject({ method: "DELETE", url: "/api/v1/users/u-1/mfa" });
    expect(res.statusCode).toBe(204);
    expect(revoked).toEqual(["u-1"]);
  });
});

// Issue #1308 — at least one enabled admin must remain, whatever the route.
describe("last enabled admin and self-disable guards (issue #1308)", () => {
  type U = { id: string; username: string; displayName: string; role: string; enabled: boolean };
  let app: ReturnType<typeof Fastify>;
  let users: U[];
  let updates: string[];
  let deletes: string[];
  let revoked: string[];

  function buildGuardApp(callerId: string) {
    updates = [];
    deletes = [];
    revoked = [];
    const deps = {
      authService: { revokeUserSessions: (id: string) => revoked.push(id) },
      userManager: {
        getAll: () => users,
        getById: (id: string) => users.find((u) => u.id === id) ?? null,
        getByUsername: () => null,
        updateUser: (id: string) => {
          updates.push(id);
          return users.find((u) => u.id === id);
        },
        deleteUser: (id: string) => deletes.push(id),
      },
      mfaService: { disable: () => undefined },
      auditLogger: { log: () => undefined },
      logger: createLogger("silent").logger,
    } as unknown as Parameters<typeof registerUserRoutes>[1];
    const a = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(a);
    a.addHook("onRequest", async (request) => {
      (request as unknown as { auth: unknown }).auth = { userId: callerId, role: "admin" };
    });
    registerUserRoutes(a, deps);
    return a;
  }

  const user = (id: string, role: string, enabled = true): U => ({
    id,
    username: id,
    displayName: id,
    role,
    enabled,
  });
  const put = (id: string, body: unknown) =>
    app.inject({ method: "PUT", url: `/api/v1/users/${id}`, payload: body });
  const del = (id: string) => app.inject({ method: "DELETE", url: `/api/v1/users/${id}` });

  afterEach(async () => await app.close());

  it("400 when enabled: false targets the last enabled admin", async () => {
    // The caller is a second admin, already disabled: it does not count.
    users = [user("a-1", "admin"), user("a-2", "admin", false), user("s-1", "standard")];
    app = buildGuardApp("other");
    await app.ready();
    const res = await put("a-1", { enabled: false });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "Cannot disable the last admin" });
    expect(updates).toEqual([]);
  });

  it("400 when an admin disables their own account, even with other admins left", async () => {
    users = [user("a-1", "admin"), user("a-2", "admin")];
    app = buildGuardApp("a-1");
    await app.ready();
    const res = await put("a-1", { enabled: false });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "Cannot disable your own account" });
    expect(updates).toEqual([]);
  });

  it("400 on a role change plus disable of the last enabled admin in one request", async () => {
    users = [user("a-1", "admin"), user("s-1", "standard")];
    app = buildGuardApp("other");
    await app.ready();
    const res = await put("a-1", { role: "standard", enabled: false });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "Cannot remove the last admin" });
    expect(updates).toEqual([]);
  });

  it("allows disabling an admin while another enabled admin remains", async () => {
    users = [user("a-1", "admin"), user("a-2", "admin")];
    app = buildGuardApp("a-2");
    await app.ready();
    expect((await put("a-1", { enabled: false })).statusCode).toBe(200);
    expect(updates).toEqual(["a-1"]);
  });

  it("allows an admin to touch their own account without disabling it", async () => {
    users = [user("a-1", "admin"), user("a-2", "admin")];
    app = buildGuardApp("a-1");
    await app.ready();
    expect((await put("a-1", { displayName: "Me", enabled: true })).statusCode).toBe(200);
  });

  it("a deleted user's sessions end with the account", async () => {
    users = [user("a-1", "admin"), user("u-2", "standard")];
    app = buildGuardApp("a-1");
    expect((await del("u-2")).statusCode).toBe(204);
    expect(revoked).toEqual(["u-2"]);
  });

  it("a disabled admin is not the last admin: it can be demoted or deleted", async () => {
    users = [user("a-1", "admin"), user("a-2", "admin", false)];
    app = buildGuardApp("a-1");
    await app.ready();
    expect((await put("a-2", { role: "standard" })).statusCode).toBe(200);
    expect((await del("a-2")).statusCode).toBe(204);
    expect(deletes).toEqual(["a-2"]);
  });

  it("400 when deleting the last enabled admin", async () => {
    users = [user("a-1", "admin"), user("a-2", "admin", false)];
    app = buildGuardApp("a-2");
    await app.ready();
    const res = await del("a-1");
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "Cannot delete the last admin" });
    expect(deletes).toEqual([]);
  });
});

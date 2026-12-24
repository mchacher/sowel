/**
 * Issue #1307 — a WebSocket is authenticated once, at the handshake, so it used
 * to keep the role it connected with after the account changed (#1305 only
 * covered HTTP). End to end: real database, real AuthService, real /users and
 * /me routes, and a real socket server. Revoking a user's sessions closes their
 * sockets with 1008; reconnecting gets the account as it is now.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import websocketPlugin from "@fastify/websocket";
import WebSocket from "ws";
import type Database from "better-sqlite3";
import { createLogger } from "../core/logger.js";
import { EventBus } from "../core/event-bus.js";
import { createMigratedTestDb } from "../test-helpers/migrations.js";
import { UserManager } from "../auth/user-manager.js";
import { MfaService } from "../auth/mfa-service.js";
import { AuthService } from "../auth/auth-service.js";
import { AuditLogger } from "../core/audit-logger.js";
import { registerAuthMiddleware } from "../auth/auth-middleware.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerMeRoutes } from "./routes/me.js";
import { registerUserRoutes } from "./routes/users.js";
import { registerWebSocket, WS_CLOSE_SESSION_REVOKED } from "./websocket.js";
import type { LogRingBuffer } from "../core/log-buffer.js";
import type { EngineEvent } from "../shared/types.js";

const logger = createLogger("silent").logger;
const PASSWORD = "test-fixture-password";

type Tokens = { accessToken: string; refreshToken: string };
type Frame = { type: string; [k: string]: unknown };

interface Client {
  ws: WebSocket;
  received: Frame[];
  closed: Promise<{ code: number }>;
}

let db: Database.Database;
let app: FastifyInstance;
let userManager: UserManager;
let authService: AuthService;
let eventBus: EventBus;
let port: number;
const open: WebSocket[] = [];

beforeEach(async () => {
  db = createMigratedTestDb();
  userManager = new UserManager(db, logger);
  const mfaService = new MfaService(db, userManager, logger);
  authService = new AuthService(
    db,
    userManager,
    mfaService,
    { secret: "test-secret", accessTtl: 900, refreshTtl: 2592000 },
    logger,
  );
  const auditLogger = new AuditLogger(db, logger);
  eventBus = new EventBus(logger);
  const logBuffer = { subscribe: () => () => {} } as unknown as LogRingBuffer;

  app = Fastify({ logger: false });
  await app.register(websocketPlugin);
  registerAuthMiddleware(app, { authService, userManager, logger });
  registerAuthRoutes(app, { authService, userManager, auditLogger, logger });
  registerMeRoutes(app, { authService, mfaService, userManager, auditLogger, logger });
  registerUserRoutes(app, { userManager, authService, mfaService, auditLogger, logger });
  registerWebSocket(app, { eventBus, authService, logBuffer, logger, corsOrigins: [] });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const addr = app.server.address();
  if (!addr || typeof addr === "string") throw new Error("no port");
  port = addr.port;

  for (const [username, role] of [
    ["root", "admin"],
    ["alice", "admin"],
  ] as const) {
    await userManager.createUser({ username, displayName: username, password: PASSWORD, role });
  }
});

afterEach(async () => {
  for (const ws of open.splice(0)) ws.close();
  await app.close();
  db.close();
});

async function login(username: string): Promise<Tokens> {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username, password: PASSWORD },
  });
  expect(res.statusCode).toBe(200);
  return res.json() as Tokens;
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const aliceId = () => userManager.getByUsername("alice")!.id;

/** Connect with a bearer token, subscribe to an admin-only and a shared topic. */
async function connect(token: string): Promise<Client> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, [`bearer.${token}`]);
  open.push(ws);
  const received: Frame[] = [];
  ws.on("message", (raw) => {
    const parsed = JSON.parse(String(raw)) as Frame | Frame[];
    if (Array.isArray(parsed)) received.push(...parsed);
    else received.push(parsed);
  });
  const closed = new Promise<{ code: number }>((resolve) => {
    ws.once("close", (code) => resolve({ code }));
  });
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  ws.send(JSON.stringify({ type: "subscribe", topics: ["system", "devices", "mqtt-publishers"] }));
  await new Promise((r) => setTimeout(r, 30));
  return { ws, received, closed };
}

/** Resolves with the close code, or null if the socket is still open after the delay. */
async function closeCode(client: Client, timeoutMs = 1000): Promise<number | null> {
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), timeoutMs));
  const result = await Promise.race([client.closed, timeout]);
  return result ? result.code : null;
}

const ev = (type: string, extra: Record<string, unknown> = {}): EngineEvent =>
  ({ type, ...extra }) as unknown as EngineEvent;

async function until(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe("WebSocket session revocation end to end (issue #1307)", () => {
  it("demoting a user closes their sockets, and the reconnect gets the new role", async () => {
    const root = await login("root");
    const alice = await login("alice");
    const aliceSocket = await connect(alice.accessToken);
    const rootSocket = await connect(root.accessToken);

    const res = await app.inject({
      method: "PUT",
      url: `/api/v1/users/${aliceId()}`,
      headers: bearer(root.accessToken),
      payload: { role: "standard" },
    });
    expect(res.statusCode).toBe(200);

    expect(await closeCode(aliceSocket)).toBe(WS_CLOSE_SESSION_REVOKED);
    // Only the changed user is affected.
    expect(await closeCode(rootSocket, 100)).toBeNull();

    // Same access token (still valid until it expires): the handshake reads
    // the stored role, so the admin-only topic is no longer delivered.
    const again = await connect(alice.accessToken);
    eventBus.emit(ev("mqtt-publisher.created", { publisherId: "p1" }));
    eventBus.emit(ev("device.status_changed", { deviceId: "d1" }));
    await until(() => rootSocket.received.some((f) => f.type === "device.status_changed"));
    await until(() => again.received.some((f) => f.type === "device.status_changed"));
    await new Promise((r) => setTimeout(r, 220));

    const types = again.received.map((f) => f.type);
    expect(types).toContain("device.status_changed");
    expect(types).not.toContain("mqtt-publisher.created");
    expect(rootSocket.received.map((f) => f.type)).toContain("mqtt-publisher.created");
  });

  it("disabling a user closes their sockets, and the reconnect is refused", async () => {
    const root = await login("root");
    const alice = await login("alice");
    const aliceSocket = await connect(alice.accessToken);

    await app.inject({
      method: "PUT",
      url: `/api/v1/users/${aliceId()}`,
      headers: bearer(root.accessToken),
      payload: { enabled: false },
    });

    expect(await closeCode(aliceSocket)).toBe(WS_CLOSE_SESSION_REVOKED);
    const again = await connect(alice.accessToken);
    expect(await closeCode(again)).toBe(4001);
  });

  it("closes an API-token socket too", async () => {
    const root = await login("root");
    const { token } = authService.createApiToken(aliceId(), "script", null);
    const script = await connect(token);

    await app.inject({
      method: "PUT",
      url: `/api/v1/users/${aliceId()}`,
      headers: bearer(root.accessToken),
      payload: { role: "standard" },
    });

    expect(await closeCode(script)).toBe(WS_CLOSE_SESSION_REVOKED);
  });

  it("a password change closes every socket of the account; the reissued token reconnects", async () => {
    const laptop = await login("alice");
    const phone = await login("alice");
    const laptopSocket = await connect(laptop.accessToken);
    const phoneSocket = await connect(phone.accessToken);

    const res = await app.inject({
      method: "PUT",
      url: "/api/v1/me/password",
      headers: bearer(laptop.accessToken),
      payload: { currentPassword: PASSWORD, newPassword: "a-new-password" },
    });
    expect(res.statusCode).toBe(200);
    const fresh = res.json() as Tokens;

    expect(await closeCode(laptopSocket)).toBe(WS_CLOSE_SESSION_REVOKED);
    expect(await closeCode(phoneSocket)).toBe(WS_CLOSE_SESSION_REVOKED);
    // The other device's token predates the change: refused.
    expect(await closeCode(await connect(phone.accessToken))).toBe(4001);
    // The caller's reissued token connects and stays.
    expect(await closeCode(await connect(fresh.accessToken), 100)).toBeNull();
  });

  it("an admin MFA reset closes the user's sockets", async () => {
    const root = await login("root");
    const alice = await login("alice");
    const aliceSocket = await connect(alice.accessToken);

    const res = await app.inject({
      method: "DELETE",
      url: `/api/v1/users/${aliceId()}/mfa`,
      headers: bearer(root.accessToken),
    });
    expect(res.statusCode).toBeLessThan(300);
    expect(await closeCode(aliceSocket)).toBe(WS_CLOSE_SESSION_REVOKED);
  });
});

describe("WebSocket liveness probe", () => {
  it("answers a ping with a pong to that client only", async () => {
    const root = await login("root");
    const alice = await login("alice");
    const rootSocket = await connect(root.accessToken);
    const aliceSocket = await connect(alice.accessToken);

    rootSocket.ws.send(JSON.stringify({ type: "ping" }));
    await until(() => rootSocket.received.some((f) => f.type === "pong"));

    expect(rootSocket.received.filter((f) => f.type === "pong")).toHaveLength(1);
    expect(aliceSocket.received.some((f) => f.type === "pong")).toBe(false);
  });
});

describe("WebSocket of an API token (spec 241)", () => {
  const scopedToken = (scope: "assistant" | null) => {
    const root = userManager.getByUsername("root")!;
    return authService.createApiToken(root.id, "bridge", null, scope);
  };

  it("deleting the token closes the sockets opened with it, and only those", async () => {
    const root = await login("root");
    const { token, id } = scopedToken("assistant");
    const bridge = await connect(token);
    const session = await connect(root.accessToken);

    const res = await app.inject({
      method: "DELETE",
      url: `/api/v1/me/tokens/${id}`,
      headers: bearer(root.accessToken),
    });
    expect(res.statusCode).toBe(204);

    expect(await closeCode(bridge)).toBe(WS_CLOSE_SESSION_REVOKED);
    expect(await closeCode(session, 100)).toBeNull();
  });

  it("an admin-owned assistant token receives equipment events and nothing from system", async () => {
    const { token } = scopedToken("assistant");
    const bridge = await connect(token);
    bridge.ws.send(JSON.stringify({ type: "subscribe", topics: ["equipments", "system"] }));
    await new Promise((r) => setTimeout(r, 30));

    eventBus.emit(ev("notification-publisher.updated", { channelConfig: { botToken: "secret" } }));
    eventBus.emit(ev("shared_access.opened", { who: "guest" }));
    eventBus.emit(ev("service.operation.progress", { instanceId: "i" }));
    eventBus.emit(ev("system.error", { message: "boom" }));
    eventBus.emit(ev("annex.link.changed", { annexId: "a" }));
    eventBus.emit(ev("equipment.data.changed", { equipmentId: "e1", alias: "state" }));
    await until(() => bridge.received.some((f) => f.type === "equipment.data.changed"));

    expect(bridge.received.map((f) => f.type).filter((t) => t !== "connected")).toEqual([
      "equipment.data.changed",
    ]);
  });
});

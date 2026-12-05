import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import Fastify, { type FastifyRequest } from "fastify";
import type Database from "better-sqlite3";
import { registerAnnexRoutes } from "./annexes.js";
import { installValidationErrorHandler, validationAjvOptions } from "../error-handler.js";
import { isMutationDeniedForStandard } from "../../auth/auth-middleware.js";
import { createLogger } from "../../core/logger.js";
import { EventBus } from "../../core/event-bus.js";
import { SettingsManager } from "../../core/settings-manager.js";
import { ZoneManager } from "../../zones/zone-manager.js";
import { createMigratedTestDb } from "../../test-helpers/migrations.js";
import { ROOT_ZONE_ID } from "../../shared/constants.js";
import { AnnexClient } from "../../annexes/annex-client.js";
import { AnnexManager } from "../../annexes/annex-manager.js";
import { FakeBox, type PairBehaviour } from "../../annexes/test/fake-box.js";

// Spec 230, slice A — the annexes' routes (FR2, FR4) against a fake box.

const silentLogger = createLogger("silent").logger;

let db: Database.Database;
let manager: AnnexManager;
let app: ReturnType<typeof Fastify>;
let box: FakeBox;

async function waitFor(check: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}

beforeEach(async () => {
  db = createMigratedTestDb();
  const bus = new EventBus(silentLogger);
  const zones = new ZoneManager(db, bus, silentLogger);
  zones.ensureRootZone();
  manager = new AnnexManager(db, bus, new SettingsManager(db), zones, silentLogger, {
    makeClient: (row, hooks) =>
      new AnnexClient({
        annexId: row.id,
        address: row.address,
        token: row.token,
        logger: silentLogger,
        topics: ["system"],
        timings: { reconnectMs: 150, requestTimeoutMs: 300, busyRetryMs: 50 },
        ...hooks,
      }),
  });
  manager.start();
  box = new FakeBox();
  await box.start();

  app = Fastify({ logger: false, ajv: validationAjvOptions });
  installValidationErrorHandler(app);
  // The role comes from a test header; the real auth middleware sets it from the session.
  app.addHook("onRequest", async (request: FastifyRequest) => {
    const role = request.headers["x-role"] === "standard" ? "standard" : "admin";
    (request as unknown as { auth: unknown }).auth = { userId: "u", role };
  });
  registerAnnexRoutes(app, { annexManager: manager });
  await app.ready();
});

afterEach(async () => {
  manager.stop();
  await app.close();
  await box.stop();
  db.close();
});

const attach = (body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  app.inject({ method: "POST", url: "/api/v1/annexes", payload: body, headers });

const good = () => ({
  address: box.address,
  code: box.code,
  name: "Garage",
  parentZoneId: ROOT_ZONE_ID,
});

describe("POST /api/v1/annexes", () => {
  it("201 with the annex, status connecting, then connected; no token in the answer", async () => {
    const res = await attach(good());
    expect(res.statusCode).toBe(201);
    const annex = res.json();
    expect(annex.status).toBe("connecting");
    expect(annex).not.toHaveProperty("token");
    expect(res.body).not.toContain(box.currentToken!);
    await waitFor(() => manager.getById(annex.id)?.status === "connected");
    const read = await app.inject({ method: "GET", url: `/api/v1/annexes/${annex.id}` });
    expect(read.json().status).toBe("connected");
    expect(read.body).not.toContain(box.currentToken!);
  });

  it("200 and the same annex when the same box is attached again", async () => {
    const first = (await attach(good())).json();
    box.detachFromBox();
    const again = await attach({ ...good(), name: "Other" });
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(first.id);
    expect(again.json().name).toBe("Garage");
  });

  it("stores a bare address as http:// (the other accepted forms: annex-address.test.ts)", async () => {
    const ok = await attach({ ...good(), address: box.address.replace("http://", "") });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().address).toBe(box.address);
  });

  it("400 Invalid address for https, a public IP, a public name, a path, credentials; the box is not called", async () => {
    for (const address of [
      "https://192.168.1.42",
      "http://8.8.8.8",
      "http://example.org",
      `${box.address}/api`,
      box.address.replace("http://", "http://u:p@"),
    ]) {
      const res = await attach({ ...good(), address });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: "Invalid address" });
    }
    expect(box.requests).toHaveLength(0);
  });

  it("400 for a code of 5 digits, no name, an unknown parent zone", async () => {
    expect((await attach({ ...good(), code: "12345" })).statusCode).toBe(400);
    const noName: Record<string, unknown> = { ...good() };
    delete noName.name;
    expect((await attach(noName)).statusCode).toBe(400);
    expect((await attach({ ...good(), name: "   " })).statusCode).toBe(400);
    expect((await attach({ ...good(), parentZoneId: "nope" })).statusCode).toBe(400);
    expect(box.requests).toHaveLength(0);
  });

  const refusals: [PairBehaviour, number, string][] = [
    ["invalid-code", 400, "Invalid pairing code"],
    ["setup-required", 409, "The box has no account yet"],
    ["already-attached", 409, "The box is already attached to a Sowel"],
    ["rate-limited", 429, "Too many attempts, retry in 1 minute"],
    ["forbidden-host", 502, "The box refuses this address: use its IP address"],
    ["html", 502, "No Solite box answers at "],
    ["bad-request", 502, "No Solite box answers at "],
    // Review fix 9: the box's other refusals, in words.
    ["invalid-name-or-url", 502, "The box refused Sowel's name or address"],
    ["unsupported-media", 502, "The box refused the pairing request (HTTP 415)"],
    ["too-large", 502, "The box refused the pairing request (HTTP 413)"],
  ];
  it.each(refusals)("the box answers %s: %i, never 401", async (behaviour, status, text) => {
    box.pairBehaviour = behaviour;
    const res = await attach(good());
    expect(res.statusCode).toBe(status);
    expect(res.statusCode).not.toBe(401);
    expect(res.json().error).toBe(text.endsWith(" ") ? `${text}${box.address}` : text);
    expect(manager.getAll()).toHaveLength(0);
  });

  it("the box in safe mode: 503 with what to do, never 401", async () => {
    box.safeMode = true;
    const res = await attach(good());
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toBe(
      "The box is in safe mode and refuses the pairing: update it, or restart it, then attach it",
    );
    expect(manager.getAll()).toHaveLength(0);
  });

  it("ten wrong codes, then the box's 429: Too many attempts", async () => {
    for (let i = 0; i < 10; i++) {
      const res = await attach({ ...good(), code: "000000" });
      expect(res.statusCode).toBe(400);
    }
    const res = await attach(good()); // the right code, too late
    expect(res.statusCode).toBe(429);
    expect(res.json().error).toBe("Too many attempts, retry in 1 minute");
  });

  it("no answer from the box in 5 s: 502 No answer from <address>", async () => {
    box.pairBehaviour = "silent";
    const res = await attach(good());
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toBe(`No answer from ${box.address}`);
  }, 10_000);

  it("nothing listening at the address: 502 No answer from <address>", async () => {
    const address = box.address;
    await box.stop();
    const res = await attach({ ...good(), address });
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toBe(`No answer from ${address}`);
  });

  it("sends Sowel's address from the browser's Origin when it is a plain origin", async () => {
    await attach(good(), { origin: "http://192.168.1.10:3000" });
    expect(box.pairBodies[0]).toMatchObject({ url: "http://192.168.1.10:3000" });
  });
});

describe("PUT, DELETE, reads and roles", () => {
  it("PUT with a new address restarts the link at once; a bad one is 400", async () => {
    const annex = (await attach(good())).json();
    await waitFor(() => box.connections === 1);
    const res = await app.inject({
      method: "PUT",
      url: `/api/v1/annexes/${annex.id}`,
      payload: { address: box.address.replace("127.0.0.1", "localhost"), name: "Atelier" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().name).toBe("Atelier");
    await waitFor(() => box.connections === 2);
    const bad = await app.inject({
      method: "PUT",
      url: `/api/v1/annexes/${annex.id}`,
      payload: { address: "http://example.org" },
    });
    expect(bad.statusCode).toBe(400);
  });

  it("DELETE: 204, the box detached; 404 for an unknown annex", async () => {
    const annex = (await attach(good())).json();
    const res = await app.inject({ method: "DELETE", url: `/api/v1/annexes/${annex.id}` });
    expect(res.statusCode).toBe(204);
    expect(box.attached).toBe(false);
    expect((await app.inject({ method: "GET", url: "/api/v1/annexes" })).json()).toEqual([]);
    const again = await app.inject({ method: "DELETE", url: `/api/v1/annexes/${annex.id}` });
    expect(again.statusCode).toBe(404);
  });

  it("a standard user may read, not write", async () => {
    const annex = (await attach(good())).json();
    const std = { "x-role": "standard" };
    expect(
      (await app.inject({ method: "GET", url: "/api/v1/annexes", headers: std })).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ method: "GET", url: `/api/v1/annexes/${annex.id}`, headers: std }))
        .statusCode,
    ).toBe(200);
    expect((await attach(good(), std)).statusCode).toBe(403);
    expect(
      (
        await app.inject({
          method: "PUT",
          url: `/api/v1/annexes/${annex.id}`,
          payload: { name: "X" },
          headers: std,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await app.inject({ method: "DELETE", url: `/api/v1/annexes/${annex.id}`, headers: std }))
        .statusCode,
    ).toBe(403);
    // And the global gate refuses them too, before any route runs.
    for (const method of ["POST", "PUT", "DELETE"]) {
      expect(isMutationDeniedForStandard(method, `/api/v1/annexes/${annex.id}`, "standard")).toBe(
        true,
      );
    }
  });
});

describe("GET /api/v1/annexes/discovered (slice E)", () => {
  const found = [
    {
      boxName: "solite-b5a42c",
      address: "http://192.168.1.42",
      version: "0.12.0",
      attached: false,
      boxAttached: false,
    },
  ];

  async function appWith(discovery?: { list: () => typeof found }) {
    const a = Fastify({ logger: false, ajv: validationAjvOptions });
    a.addHook("onRequest", async (request: FastifyRequest) => {
      const role = request.headers["x-role"] === "standard" ? "standard" : "admin";
      (request as unknown as { auth: unknown }).auth = { userId: "u", role };
    });
    registerAnnexRoutes(a, { annexManager: manager, discovery });
    await a.ready();
    return a;
  }

  it("answers the boxes heard, to an administrator; not taken for an annex id", async () => {
    const a = await appWith({ list: () => found });
    const res = await a.inject({ method: "GET", url: "/api/v1/annexes/discovered" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(found);
    await a.close();
  });

  it("403 to a standard user, who reads the annexes themselves", async () => {
    const list = vi.fn(() => found);
    const a = await appWith({ list });
    const std = { "x-role": "standard" };
    const res = await a.inject({ method: "GET", url: "/api/v1/annexes/discovered", headers: std });
    expect(res.statusCode).toBe(403);
    expect(list).not.toHaveBeenCalled();
    expect(
      (await a.inject({ method: "GET", url: "/api/v1/annexes", headers: std })).statusCode,
    ).toBe(200);
    await a.close();
  });

  it("an empty list without discovery", async () => {
    const a = await appWith();
    const res = await a.inject({ method: "GET", url: "/api/v1/annexes/discovered" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
    await a.close();
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import { validationAjvOptions } from "../error-handler.js";
import { isAdminOnlyEvent } from "../websocket.js";
import { ServiceError } from "../../services/service-error.js";
import { registerSetupRoutes, type SetupRoutesDeps } from "./setup.js";

const job = { integrationId: "acme", status: "running", steps: [], error: null, startedAt: "x" };

function build(role: "admin" | "standard" | null) {
  const setupRunner = {
    view: vi.fn(() => job),
    dismiss: vi.fn(),
    start: vi.fn(async () => job),
    changeExternal: vi.fn(async () => job),
  };
  const serviceWiring = {
    externals: vi.fn(() => []),
    externalValues: vi.fn(() => ({ capability: "acme-bus" })),
    mergeExternal: vi.fn(() => ({})),
  };
  const auditLogger = { log: vi.fn() };
  const app = Fastify({ ajv: validationAjvOptions as never });
  if (role) {
    app.addHook("onRequest", async (request) => {
      request.auth = { userId: "u1", role } as never;
    });
  }
  registerSetupRoutes(app, {
    setupRunner,
    serviceWiring,
    capabilities: { "acme-bus": { label: { en: "Bus", fr: "Bus" }, fields: [] } },
    auditLogger,
    userManager: { getById: () => null },
  } as unknown as SetupRoutesDeps);
  return { app, setupRunner, serviceWiring, auditLogger };
}

const SETUP = "/api/v1/integrations/acme/setup";
const ROUTES: Array<["GET" | "POST" | "PUT" | "DELETE", string, object?]> = [
  ["GET", "/api/v1/integrations/setup"],
  ["DELETE", "/api/v1/integrations/setup"],
  ["POST", SETUP, {}],
  ["GET", "/api/v1/services/capabilities"],
  ["GET", "/api/v1/services/external"],
  ["PUT", "/api/v1/services/external/k", { values: { url: "x" } }],
  ["POST", "/api/v1/services/probe", { key: "k" }],
];

describe("setup routes (spec 243)", () => {
  let built: ReturnType<typeof build>;
  afterEach(() => built.app.close());
  const call = ([method, url, payload]: (typeof ROUTES)[number]) =>
    built.app.inject({ method, url, ...(payload ? { payload } : {}) });

  it("refuses anyone who is not an admin, on every route", async () => {
    for (const role of ["standard", null] as const) {
      built = build(role);
      for (const route of ROUTES) expect((await call(route)).statusCode).toBeGreaterThan(400);
      expect(built.setupRunner.start).not.toHaveBeenCalled();
      if (role) await built.app.close();
    }
    expect(isAdminOnlyEvent({ type: "service.setup.changed", job: null })).toBe(true);
  });

  it("answers an admin", async () => {
    built = build("admin");
    const codes = [];
    for (const route of ROUTES) codes.push((await call(route)).statusCode);
    expect(codes).toEqual([200, 204, 202, 200, 200, 202, 200]);
  });

  it("starts a setup, and writes no value in the audit log", async () => {
    built = build("admin");
    const payload = {
      settings: { token: "hush" },
      sources: {
        a: { kind: "new", serviceId: "bus", inputs: { lan: true } },
        b: { kind: "external", values: { password: "hush" } },
        c: { kind: "external", key: "k" },
        d: { kind: "instance", instanceIds: ["i"] },
        e: { kind: "none" },
      },
      alsoFor: { a: ["other"] },
    };
    const res = await call(["POST", SETUP, payload]);
    expect(res.statusCode).toBe(202);
    expect(built.setupRunner.start).toHaveBeenCalledWith("acme", payload, "u1");
    expect(JSON.stringify(built.auditLogger.log.mock.calls)).not.toContain("hush");
  });

  it("refuses a malformed choice", async () => {
    built = build("admin");
    for (const choice of [{ kind: "magic" }, { kind: "new" }, { kind: "external" }, "x"]) {
      expect((await call(["POST", SETUP, { sources: { a: choice } }])).statusCode).toBe(400);
    }
    expect((await call(["POST", "/api/v1/services/probe", {}])).statusCode).toBe(400);
  });

  it("gives the code and the choices of a refusal", async () => {
    built = build("admin");
    built.setupRunner.start.mockRejectedValue(
      new ServiceError(409, "kept_data", "Kept", undefined, { kept: { bus: [] } }),
    );
    const res = await call(["POST", SETUP, {}]);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "Kept", code: "kept_data", kept: { bus: [] } });
  });
});

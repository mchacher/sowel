import { describe, it, expect, afterEach, vi } from "vitest";
import Fastify from "fastify";
import { registerServiceRoutes, type ServiceRoutesDeps } from "./services.js";
import { validationAjvOptions } from "../error-handler.js";
import { ServiceError } from "../../services/service-error.js";
import { OperationInProgressError } from "../../services/operation-lock.js";
import { isAdminOnlyEvent } from "../websocket.js";

const view = { id: "i1", serviceId: "mosquitto", name: "Broker", containerName: "sowel-mosquitto" };

function build(role: "admin" | "standard" | null) {
  const manager = {
    availability: vi.fn(async () => ({ available: true })),
    list: vi.fn(() => [view]),
    get: vi.fn(() => view),
    serialDevices: vi.fn(async () => []),
    logs: vi.fn(async () => "log"),
    logEntries: vi.fn(async () => ({ entries: [], routine: 0 })),
    revealSecrets: vi.fn(() => ({ sowel: "s3cret" })),
    install: vi.fn(async () => ({ instance: view, done: Promise.resolve() })),
    reconfigure: vi.fn(async () => ({ instance: view, done: Promise.resolve() })),
    recreate: vi.fn(async () => ({ instance: view, done: Promise.resolve() })),
    update: vi.fn(async () => ({ instance: view, done: Promise.resolve() })),
    uninstall: vi.fn(async () => ({ instance: view, done: Promise.resolve() })),
    startInstance: vi.fn(async () => view),
    stopInstance: vi.fn(async () => view),
    restartInstance: vi.fn(async () => view),
  };
  const refresh = vi.fn(async () => {});
  const wiring = { requirements: vi.fn(() => []), link: vi.fn(async () => {}) };
  const auditLogger = { log: vi.fn() };
  const app = Fastify({ ajv: validationAjvOptions as never });
  if (role) {
    app.addHook("onRequest", async (request) => {
      request.auth = { userId: "u1", role } as never;
    });
  }
  registerServiceRoutes(app, {
    serviceManager: manager,
    serviceCatalog: { refresh, list: () => [], get: () => null, isCompatible: () => true },
    serviceWiring: wiring,
    auditLogger,
    userManager: { getById: () => null },
  } as unknown as ServiceRoutesDeps);
  return { app, manager, auditLogger, refresh };
}

const B = "/api/v1/services";
const ROUTES: Array<[string, string, object?]> = [
  ["GET", `${B}/availability`],
  ["GET", `${B}/catalog`],
  ["GET", `${B}/host/serial-devices`],
  ["GET", `${B}/instances`],
  ["GET", `${B}/instances/i1`],
  ["POST", `${B}/instances`, { serviceId: "mosquitto", name: "Broker" }],
  ["PUT", `${B}/instances/i1`, { name: "Broker" }],
  ["DELETE", `${B}/instances/i1`],
  ["POST", `${B}/instances/i1/start`],
  ["POST", `${B}/instances/i1/stop`],
  ["POST", `${B}/instances/i1/restart`],
  ["POST", `${B}/instances/i1/recreate`],
  ["POST", `${B}/instances/i1/update`],
  ["GET", `${B}/instances/i1/logs`],
  ["GET", `${B}/instances/i1/log-entries`],
  ["POST", `${B}/instances/i1/secrets/reveal`],
  ["GET", "/api/v1/plugins/p/requirements"],
  ["PUT", "/api/v1/plugins/p/requirements/mqtt-broker", { instanceIds: ["i1"] }],
  ["POST", `${B}/mosquitto/manual`, {}],
];

describe("service routes", () => {
  let close: (() => Promise<unknown>) | null = null;
  afterEach(async () => {
    await close?.();
    close = null;
  });
  const start = (role: "admin" | "standard" | null) => {
    const built = build(role);
    close = () => built.app.close();
    return built;
  };

  it.each(["standard", null] as const)("answers 403 on every route to %s", async (role) => {
    const { app, manager } = start(role);
    for (const [method, url, payload] of ROUTES) {
      for (const path of [url, url.replace("services", "%73ervices")]) {
        const res = await app.inject({ method: method as "GET", url: path, payload });
        expect([method, path, res.statusCode]).toEqual([method, path, 403]);
      }
    }
    for (const call of Object.values(manager)) expect(call).not.toHaveBeenCalled();
  });

  it("lets an administrator through, and audits every change", async () => {
    const { app, auditLogger } = start("admin");
    for (const [method, url, payload] of ROUTES.slice(0, -1)) {
      const res = await app.inject({ method: method as "GET", url, payload });
      expect([url, res.statusCode < 300]).toEqual([url, true]);
    }
    expect(auditLogger.log.mock.calls.map(([e]) => e.action)).toEqual([
      "service.install",
      "service.reconfigure",
      "service.uninstall",
      "service.start",
      "service.stop",
      "service.restart",
      "service.recreate",
      "service.update",
      "service.reveal",
      "service.link",
    ]);
  });

  it("never puts a value of a requirement or a secret in the audit log", async () => {
    const { app, auditLogger } = start("admin");
    await app.inject({
      method: "PUT",
      url: `${B}/instances/i1`,
      payload: {
        requires: { "mqtt-broker": { kind: "external", values: { password: "hunter2" } } },
      },
    });
    await app.inject({ method: "POST", url: `${B}/instances/i1/secrets/reveal` });
    expect(auditLogger.log).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(auditLogger.log.mock.calls)).not.toMatch(/hunter2|s3cret/);
  });

  it("refuses a body with anything more than it knows", async () => {
    const { app, manager } = start("admin");
    for (const payload of [
      { serviceId: "mosquitto" },
      { serviceId: "mosquitto", name: "x", requires: { a: { kind: "instance" } } },
      { serviceId: "mosquitto", name: "x", inputs: { a: { b: 1 } } },
    ]) {
      const res = await app.inject({ method: "POST", url: `${B}/instances`, payload });
      expect(res.statusCode).toBe(400);
    }
    expect(manager.install).not.toHaveBeenCalled();
  });

  it("reads the log on from a line, and from nothing else than a time", async () => {
    const { app, manager } = start("admin");
    const since = "2026-12-22T15:59:11.592959244Z";
    const url = `${B}/instances/i1/log-entries`;
    expect((await app.inject({ url: `${url}?since=${since}` })).statusCode).toBe(200);
    expect(manager.logEntries).toHaveBeenLastCalledWith("i1", since);
    for (const bad of ["yesterday", "2026-99-99T99:99:99.000000000Z"]) {
      expect((await app.inject({ url: `${url}?since=${bad}` })).statusCode).toBe(400);
    }
    expect(manager.logEntries).toHaveBeenCalledTimes(1);
  });

  it("gives a refusal its status and a code", async () => {
    const { app, manager } = start("admin");
    manager.stopInstance.mockRejectedValueOnce(new ServiceError(409, "in_use", "Used by Maison"));
    const res = await app.inject({ method: "POST", url: `${B}/instances/i1/stop` });
    expect([res.statusCode, res.json()]).toEqual([
      409,
      { error: "Used by Maison", code: "in_use" },
    ]);
    manager.stopInstance.mockRejectedValueOnce(new OperationInProgressError("Sowel update"));
    const busy = await app.inject({ method: "POST", url: `${B}/instances/i1/stop` });
    expect(busy.json()).toMatchObject({ code: "busy", holder: "Sowel update" });
  });

  it("keeps the service events for administrators", () => {
    expect(isAdminOnlyEvent({ type: "service.removed", instanceId: "i1" })).toBe(true);
  });
});

it("reads the published catalogue again when the page asks for it", async () => {
  const { app, refresh } = build("admin");
  expect((await app.inject({ url: `${B}/catalog` })).statusCode).toBe(200);
  expect(refresh).not.toHaveBeenCalled();
  expect((await app.inject({ url: `${B}/catalog?refresh=true` })).statusCode).toBe(200);
  expect(refresh).toHaveBeenCalledTimes(1);
  await app.close();
});

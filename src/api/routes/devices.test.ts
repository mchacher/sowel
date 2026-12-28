import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import Fastify from "fastify";
import { createLogger } from "../../core/logger.js";
import { registerDeviceRoutes } from "./devices.js";
import { PRIVATE_VALUE } from "../../shared/private-values.js";
import { installValidationErrorHandler, validationAjvOptions } from "../error-handler.js";

// Input-validation characterization (issue #452): PUT /devices/:id required at
// least one of name/zoneId (old `name === undefined && zoneId === undefined`),
// so a body-less/empty/neither-field request stayed a 400.

function makeDeps() {
  const device = { id: "d-1", name: "x" };
  return {
    deviceManager: {
      getAllWithData: () => [],
      getByIdWithDetails: () => device,
      getById: () => device,
      update: () => device,
      delete: () => true,
    },
    batteryMonitor: undefined,
    logger: createLogger("silent").logger,
  } as unknown as Parameters<typeof registerDeviceRoutes>[1];
}

function buildApp() {
  const app = Fastify({ logger: false, ajv: validationAjvOptions });
  installValidationErrorHandler(app);
  registerDeviceRoutes(app, makeDeps());
  return app;
}

describe("device routes — input validation (characterization)", () => {
  let app: ReturnType<typeof Fastify>;
  beforeEach(async () => {
    app = buildApp();
    await app.ready();
  });
  afterEach(async () => await app.close());

  const put = (body: unknown) =>
    app.inject({ method: "PUT", url: "/api/v1/devices/d-1", payload: body });

  it("400 { error } when neither name nor zoneId is provided", async () => {
    for (const body of [{}, { foo: 1 }]) {
      const res = await put(body);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: expect.any(String) });
    }
  });

  it("400 for a body-less PUT (old `request.body ?? {}` -> {} -> 400)", async () => {
    const res = await app.inject({ method: "PUT", url: "/api/v1/devices/d-1" });
    expect(res.statusCode).toBe(400);
  });

  it("200 when at least one of name/zoneId is present (incl. null zoneId)", async () => {
    expect((await put({ name: "Renamed" })).statusCode).toBe(200);
    expect((await put({ zoneId: null })).statusCode).toBe(200);
    expect((await put({ zoneId: "z-1", extra: 1 })).statusCode).toBe(200);
  });
});

describe("private values (#1528)", () => {
  const ADDRESS = "https://relay.example.invalid/abc/live/snapshot.jpg";
  const camera = {
    id: "cam",
    name: "Garage",
    data: [
      { key: "snapshot_url", category: "camera_snapshot_url", value: ADDRESS },
      { key: "stream_url", category: "camera_stream_url", value: null },
      { key: "monitoring", category: "camera_monitoring", value: true },
    ],
    orders: [],
  };

  it("keeps the camera address on the server, in the list and in the detail", async () => {
    const app = Fastify({ logger: false });
    registerDeviceRoutes(app, {
      deviceManager: { getAllWithData: () => [camera], getByIdWithDetails: () => camera },
      logger: createLogger("silent").logger,
    } as unknown as Parameters<typeof registerDeviceRoutes>[1]);
    await app.ready();
    const [listed] = (await app.inject({ url: "/api/v1/devices" })).json();
    const detail = (await app.inject({ url: "/api/v1/devices/cam" })).json();
    await app.close();
    for (const device of [listed, detail]) {
      expect(device.data.map((d: { value: unknown }) => d.value)).toEqual([
        PRIVATE_VALUE,
        null, // still told apart from a value that is there
        true,
      ]);
    }
    expect(camera.data[0].value).toBe(ADDRESS); // the proxy reads it from here
  });
});

describe("PUT /devices/:id — measures only (spec 263)", () => {
  const setup = async (users: { id: string; name: string }[] = []) => {
    const deps = makeDeps();
    const update = vi.spyOn(deps.deviceManager, "update");
    const setDeviceMeasuresOnly = vi.fn(() => users);
    const app = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(app);
    registerDeviceRoutes(app, {
      ...deps,
      equipmentManager: { setDeviceMeasuresOnly } as never,
    });
    await app.ready();
    const put = (payload: object) =>
      app.inject({ method: "PUT", url: "/api/v1/devices/d-1", payload });
    return { put, update, setDeviceMeasuresOnly };
  };

  it("takes booleans only", async () => {
    const { put, setDeviceMeasuresOnly } = await setup();
    expect((await put({ measuresOnly: "yes" })).statusCode).toBe(400);
    expect((await put({ measuresOnly: true, removeOrderBindings: 1 })).statusCode).toBe(400);
    expect(setDeviceMeasuresOnly).not.toHaveBeenCalled();
    expect((await put({ measuresOnly: true, removeOrderBindings: true })).statusCode).toBe(200);
    expect(setDeviceMeasuresOnly).toHaveBeenCalledWith("d-1", true, true);
  });

  it("refuses a wrong name or zone before anything is written", async () => {
    const { put, update, setDeviceMeasuresOnly } = await setup();
    const change = { measuresOnly: true, removeOrderBindings: true };
    for (const wrong of [{ name: null }, { name: {} }, { zoneId: {} }]) {
      expect((await put({ ...change, ...wrong })).statusCode).toBe(400);
    }
    expect(setDeviceMeasuresOnly).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect((await put({ ...change, zoneId: null })).statusCode).toBe(200);
  });

  it("names the equipments when it is refused, and writes nothing else", async () => {
    const users = [{ id: "e1", name: "TV" }];
    const { put, update } = await setup(users);
    const res = await put({ name: "New", measuresOnly: true });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: expect.any(String), equipments: users });
    expect(update).not.toHaveBeenCalled();
  });
});

describe("GET /devices/suggest: measures only (spec 263)", () => {
  it.each([
    [undefined, "complete", ["R1"]],
    [true, "state_only", []],
  ])("measuresOnly %s: %s", async (measuresOnly, completeness, commandKeys) => {
    const deps = makeDeps();
    const gate = {
      id: "g",
      name: "Gate",
      integrationId: "x",
      measuresOnly,
      data: [{ key: "contact", category: "contact_door" }],
      orders: [{ key: "R1", category: "gate_trigger" }],
    };
    vi.spyOn(deps.deviceManager, "getAllWithData").mockReturnValue([gate] as never);
    const app = Fastify({ logger: false });
    registerDeviceRoutes(app, deps);
    const res = await app.inject({ method: "GET", url: "/api/v1/devices/suggest?type=gate" });
    expect(res.json()).toMatchObject([{ completeness, commandKeys }]);
    await app.close();
  });
});

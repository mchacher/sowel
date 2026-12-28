import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import Fastify from "fastify";
import { createLogger } from "../../core/logger.js";
import { EventBus } from "../../core/event-bus.js";
import { EquipmentError } from "../../equipments/equipment-manager.js";
import { IntentService } from "../../equipments/intents.js";
import { registerEquipmentRoutes } from "./equipments.js";
import { installValidationErrorHandler, validationAjvOptions } from "../error-handler.js";

// Spec 239 — POST /equipments/:id/intent and the `intents` read field.
const logger = createLogger("silent").logger;
const lamp = {
  id: "lamp",
  type: "light_dimmable",
  enabled: true,
  status: "online",
  orderBindings: [
    { alias: "state", type: "boolean", category: "toggle_power" },
    { alias: "brightness", type: "number", category: "set_brightness" },
  ],
  dataBindings: [{ alias: "state", category: "on_off_state", value: "ON" }],
};
const gate = {
  id: "gate",
  type: "gate",
  enabled: true,
  status: "online",
  orderBindings: [{ alias: "command", type: "enum", category: "gate_trigger", enumValues: ["T"] }],
  dataBindings: [
    { alias: "contact", key: "contact", category: "contact_door", value: false, deviceId: "d" },
    { alias: "state", key: "gate_state", category: "opening_state", value: "open", deviceId: "" },
  ],
};
const all: Record<string, typeof lamp | typeof gate> = { lamp, gate };

describe("equipment intents routes", () => {
  let app: ReturnType<typeof Fastify>;
  const executeOrder = vi.fn(async () => ({ success: true }));
  beforeEach(async () => {
    executeOrder.mockClear();
    const manager = {
      getAllWithDetails: () => Object.values(all),
      getByIdWithDetails: (id: string) => all[id] ?? null,
      getById: (id: string) => all[id] ?? null,
      getOrderBindingsWithDetails: (id: string) => all[id]?.orderBindings ?? [],
      executeOrder,
      isDeviceReachable: () => true,
    } as never;
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(app);
    registerEquipmentRoutes(app, {
      equipmentManager: manager,
      intentService: new IntentService({
        equipmentManager: manager,
        eventBus: new EventBus(logger),
        settings: { get: () => undefined, set: () => {}, delete: () => {} },
        logger,
      }),
      logger,
    });
    await app.ready();
  });
  afterEach(() => app.close());

  const post = (id: string, body: unknown) =>
    app.inject({ method: "POST", url: `/api/v1/equipments/${id}/intent`, payload: body as never });

  it("200 sent, with the orders that went out", async () => {
    const res = await post("lamp", { intent: "turn_off" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ result: "sent", orders: [{ alias: "state", value: "OFF" }] });
    expect(executeOrder).toHaveBeenCalledWith("lamp", "state", "OFF", {
      kind: "manual",
      userId: "anonymous",
    });
  });

  it("200 sent, with a value", async () => {
    const res = await post("lamp", { intent: "set_brightness", value: 100 });
    expect(res.json()).toEqual({ result: "sent", orders: [{ alias: "brightness", value: 254 }] });
  });

  it("200 noop, nothing sent", async () => {
    const res = await post("gate", { intent: "open" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ result: "noop" });
    expect(executeOrder).not.toHaveBeenCalled();
  });

  it.each([
    ["an intent the equipment does not have", { intent: "open" }, "unsupported"],
    ["a missing value", { intent: "set_brightness" }, "invalid_value"],
    ["a value out of range", { intent: "set_brightness", value: 150 }, "invalid_value"],
    ["a value of the wrong type", { intent: "set_brightness", value: "50" }, "invalid_value"],
    ["a value nobody asked for", { intent: "turn_on", value: 50 }, "invalid_value"],
  ])("200 refused: %s", async (_label, body, reason) => {
    const res = await post("lamp", body);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ result: "refused", reason });
    expect(executeOrder).not.toHaveBeenCalled();
  });

  it("200 failed when the order did not go through, never a 5xx", async () => {
    executeOrder.mockRejectedValueOnce(new EquipmentError("x", 503));
    const res = await post("lamp", { intent: "turn_on" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      result: "failed",
      reason: "unreachable",
      orders: [{ alias: "state", value: "ON" }],
    });
  });

  it.each([
    ["no body", undefined],
    ["no intent", {}],
    ["an unknown intent", { intent: "explode" }],
    ["a null value", { intent: "set_brightness", value: null }],
    ["an object value", { intent: "set_brightness", value: { state: "ON" } }],
  ])("400 on a malformed body: %s", async (_label, body) => {
    expect((await post("lamp", body)).statusCode).toBe(400);
  });

  it("404 on an unknown equipment", async () => {
    expect((await post("nope", { intent: "turn_on" })).statusCode).toBe(404);
  });

  it("GET list and GET :id carry `intents`, with the values each one takes", async () => {
    const list = (await app.inject({ method: "GET", url: "/api/v1/equipments" })).json();
    expect(list.find((e: { id: string }) => e.id === "lamp").intents).toEqual([
      { intent: "turn_on" },
      { intent: "turn_off" },
      { intent: "toggle" },
      { intent: "set_brightness", min: 0, max: 100, step: 1, unit: "%" },
    ]);
    const one = (await app.inject({ method: "GET", url: "/api/v1/equipments/gate" })).json();
    expect(one.intents).toEqual([{ intent: "open" }, { intent: "close" }]);
  });
});

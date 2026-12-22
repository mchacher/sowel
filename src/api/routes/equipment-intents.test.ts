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
  type: "light_onoff",
  enabled: true,
  status: "online",
  orderBindings: [{ alias: "state", type: "boolean", category: "light_toggle" }],
  dataBindings: [{ alias: "state", category: "light_state", value: "ON" }],
};
const sensor = { alias: "state", category: "gate_state", value: "open", deviceId: "d" };
const gate = {
  id: "gate",
  type: "gate",
  enabled: true,
  status: "online",
  orderBindings: [{ alias: "command", type: "enum", category: "gate_trigger", enumValues: ["T"] }],
  dataBindings: [
    { alias: "contact", category: "contact_door", value: true, deviceId: "d" },
    sensor,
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
    } as never;
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(app);
    registerEquipmentRoutes(app, {
      equipmentManager: manager,
      intentService: new IntentService(manager, new EventBus(logger), logger),
      logger,
    });
    await app.ready();
  });
  afterEach(() => app.close());

  const post = (id: string, body: unknown) =>
    app.inject({ method: "POST", url: `/api/v1/equipments/${id}/intent`, payload: body as never });

  it("200 sent, with the order that went out", async () => {
    const res = await post("lamp", { intent: "turn_off" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ result: "sent", alias: "state", value: "OFF" });
    expect(executeOrder).toHaveBeenCalledWith("lamp", "state", "OFF", {
      kind: "manual",
      userId: "anonymous",
    });
  });

  it("200 noop (gate already open), nothing sent", async () => {
    const res = await post("gate", { intent: "open" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ result: "noop" });
    expect(executeOrder).not.toHaveBeenCalled();
  });

  it("200 refused with a stable reason, then impulse_lock for the second press", async () => {
    expect((await post("lamp", { intent: "open" })).json()).toEqual({
      result: "refused",
      reason: "unsupported",
    });
    sensor.value = "closed";
    expect((await post("gate", { intent: "open" })).json().result).toBe("sent");
    sensor.value = "open";
    expect((await post("gate", { intent: "close" })).json()).toEqual({
      result: "refused",
      reason: "impulse_lock",
    });
    sensor.value = "open";
  });

  it("400 on an invalid body", async () => {
    expect((await post("lamp", {})).statusCode).toBe(400);
    expect((await post("lamp", { intent: "explode" })).statusCode).toBe(400);
    expect((await post("lamp", { intent: "set_position", position: 150 })).statusCode).toBe(400);
  });

  it("200 refused:invalid for set_position without a position (the schema allows it)", async () => {
    const res = await post("lamp", { intent: "set_position" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      result: "refused",
      reason: "invalid",
    });
  });

  it("404 on an unknown equipment", async () => {
    expect((await post("nope", { intent: "turn_on" })).statusCode).toBe(404);
  });

  it("GET list and GET :id carry `intents`", async () => {
    const list = (await app.inject({ method: "GET", url: "/api/v1/equipments" })).json();
    expect(list.find((e: { id: string }) => e.id === "lamp").intents).toEqual([
      "turn_on",
      "turn_off",
      "toggle",
    ]);
    const one = (await app.inject({ method: "GET", url: "/api/v1/equipments/gate" })).json();
    expect(one.intents).toEqual(["open", "close"]);
  });

  it("an EquipmentError from the manager keeps its status", async () => {
    executeOrder.mockRejectedValueOnce(new EquipmentError("x", 503));
    // the service turns a failed send into `unreachable`, never a 5xx
    expect((await post("lamp", { intent: "turn_on" })).json()).toEqual({
      result: "refused",
      reason: "unreachable",
    });
  });
});

import { describe, it, expect, vi } from "vitest";
import { createLogger } from "../core/logger.js";
import { EventBus } from "../core/event-bus.js";
import type { EquipmentIntent, EquipmentWithDetails } from "../shared/types.js";
import { GATE_IMPULSE_LOCK_MS, IntentService, decideIntent, supportedIntents } from "./intents.js";

const logger = createLogger("silent").logger;

const order = (alias: string, type: string, category?: string, enumValues?: string[]) =>
  ({ alias, type, category, enumValues }) as never;
const datum = (alias: string, category: string, value: unknown, extra = {}) =>
  ({ alias, category, value, deviceId: "d1", key: alias, ...extra }) as never;

const lightOrders = [order("state", "boolean", "light_toggle")];
const shutterOrders = [
  order("state", "enum", "shutter_move", ["OPEN", "CLOSE", "STOP"]),
  order("position", "number", "set_shutter_position"),
];
const impulseOrders = [order("command", "enum", "gate_trigger", ["TOGGLE"])];
const gateSensor = (state: unknown) => [
  datum("contact", "contact_door", true),
  datum("state", "gate_state", state),
];
const subject = (type: string, extra = {}) =>
  ({ type, requireConfirmation: false, status: "online", ...extra }) as never;

describe("supportedIntents", () => {
  it("lights and switches: on, off, toggle", () => {
    expect(supportedIntents("light_onoff", lightOrders, [])).toEqual([
      "turn_on",
      "turn_off",
      "toggle",
    ]);
    expect(supportedIntents("light_onoff", [], [])).toEqual([]);
  });
  it("shutters: open, close, stop, set_position when the orders exist", () => {
    expect(supportedIntents("shutter", shutterOrders, [])).toEqual([
      "open",
      "close",
      "stop",
      "set_position",
    ]);
    expect(supportedIntents("shutter", [shutterOrders[0]], [])).toEqual(["open", "close", "stop"]);
  });
  it("an impulse gate needs a state sensor, and never offers stop", () => {
    expect(supportedIntents("gate", impulseOrders, gateSensor("open"))).toEqual(["open", "close"]);
    expect(
      supportedIntents("gate", impulseOrders, [datum("state", "gate_state", "unknown")]),
    ).toEqual([]);
  });
  it("other types support nothing", () => {
    expect(supportedIntents("thermostat", lightOrders, [])).toEqual([]);
  });
});

describe("decideIntent — on/off never sends TOGGLE", () => {
  const decide = (intent: EquipmentIntent, state: unknown) =>
    decideIntent(
      subject("light_onoff"),
      lightOrders,
      state === undefined ? [] : [datum("state", "light_state", state)],
      intent,
      undefined,
      false,
    );
  it("turn_on and turn_off send the explicit value, whatever the state", () => {
    expect(decide("turn_on", "ON")).toEqual({ kind: "order", alias: "state", value: "ON" });
    expect(decide("turn_on", "ON")).toEqual(decide("turn_on", "ON"));
    expect(decide("turn_off", "ON")).toEqual({ kind: "order", alias: "state", value: "OFF" });
  });
  it("toggle sends the opposite; unknown counts as off", () => {
    expect(decide("toggle", true)).toMatchObject({ value: "OFF" });
    expect(decide("toggle", false)).toMatchObject({ value: "ON" });
    expect(decide("toggle", undefined)).toMatchObject({ value: "ON" });
    expect(decide("toggle", "weird")).toMatchObject({ value: "ON" });
  });
});

describe("decideIntent — covers", () => {
  const decide = (intent: EquipmentIntent, position?: number, orders = shutterOrders) =>
    decideIntent(subject("shutter"), orders, [], intent, position, false);
  it("open, close, stop", () => {
    expect(decide("open")).toEqual({ kind: "order", alias: "state", value: "OPEN" });
    expect(decide("close")).toMatchObject({ value: "CLOSE" });
    expect(decide("stop")).toMatchObject({ value: "STOP" });
  });
  it("set_position sends Sowel percent to the position order", () => {
    expect(decide("set_position", 30)).toEqual({ kind: "order", alias: "position", value: 30 });
  });
  it("set_position validates the position and the capability", () => {
    expect(decide("set_position")).toEqual({ kind: "refuse", reason: "invalid" });
    expect(decide("set_position", 101)).toEqual({ kind: "refuse", reason: "invalid" });
    expect(decide("set_position", 50, [shutterOrders[0]])).toEqual({
      kind: "refuse",
      reason: "unsupported",
    });
  });
  it("turn_on on a shutter is unsupported", () => {
    expect(decide("turn_on")).toEqual({ kind: "refuse", reason: "unsupported" });
  });
});

describe("decideIntent — gate driven by one impulse (ported from the Matter bridge policy)", () => {
  const decide = (intent: EquipmentIntent, state: unknown, extra = {}, locked = false) =>
    decideIntent(
      subject("gate", extra),
      impulseOrders,
      gateSensor(state),
      intent,
      undefined,
      locked,
    );
  it("closed + open: exactly one impulse", () => {
    expect(decide("open", "closed")).toEqual({
      kind: "order",
      alias: "command",
      value: null,
      impulse: true,
    });
  });
  it("already there: noop", () => {
    expect(decide("open", "open")).toEqual({ kind: "noop" });
    expect(decide("close", "closed")).toEqual({ kind: "noop" });
    expect(decide("close", "open")).toMatchObject({ kind: "order" });
  });
  it("unknown state or offline sensor: refused", () => {
    expect(decide("open", "unknown")).toEqual({ kind: "refuse", reason: "state_unknown" });
    expect(decide("open", "closed", { status: "offline" })).toEqual({
      kind: "refuse",
      reason: "state_unknown",
    });
  });
  it("stop and percentages are unsupported", () => {
    expect(decide("stop", "open")).toEqual({ kind: "refuse", reason: "unsupported" });
    expect(
      decideIntent(subject("gate"), impulseOrders, gateSensor("open"), "set_position", 50, false),
    ).toEqual({ kind: "refuse", reason: "unsupported" });
  });
  it("confirmation required refuses open, even on a closed gate; close still works", () => {
    expect(decide("open", "closed", { requireConfirmation: true })).toEqual({
      kind: "refuse",
      reason: "confirmation_required",
    });
    expect(decide("close", "open", { requireConfirmation: true })).toMatchObject({
      kind: "order",
    });
  });
  it("locked: refused, but noop still answers noop", () => {
    expect(decide("close", "open", {}, true)).toEqual({ kind: "refuse", reason: "impulse_lock" });
    expect(decide("close", "closed", {}, true)).toEqual({ kind: "noop" });
  });
});

describe("decideIntent — gate with explicit OPEN / CLOSE values", () => {
  const orders = [order("command", "enum", "gate_trigger", ["OPEN", "CLOSE", "STOP"])];
  it("drives it like a shutter, and honours the confirmation", () => {
    const d = (i: EquipmentIntent, extra = {}) =>
      decideIntent(subject("gate", extra), orders, [], i, undefined, false);
    expect(d("open")).toEqual({ kind: "order", alias: "command", value: "OPEN" });
    expect(d("stop")).toMatchObject({ value: "STOP" });
    expect(d("open", { requireConfirmation: true })).toEqual({
      kind: "refuse",
      reason: "confirmation_required",
    });
    expect(d("close", { requireConfirmation: true })).toMatchObject({ value: "CLOSE" });
  });
});

// ---------------------------------------------------------------- service

function harness(opts: { fail?: "result" | "throw" } = {}) {
  const bus = new EventBus(logger);
  let gateState: unknown = "closed";
  const equipments: Record<string, { type: string; orders: unknown[] }> = {
    gate: { type: "gate", orders: impulseOrders },
    lamp: { type: "light_onoff", orders: lightOrders },
  };
  const sent: Array<[string, string, unknown]> = [];
  const view = (id: string) =>
    ({
      id,
      type: equipments[id].type,
      enabled: true,
      requireConfirmation: false,
      status: "online",
      orderBindings: equipments[id].orders,
      dataBindings: id === "gate" ? gateSensor(gateState) : [datum("state", "light_state", "ON")],
    }) as unknown as EquipmentWithDetails;
  const manager = {
    getById: (id: string) => (equipments[id] ? view(id) : null),
    getByIdWithDetails: (id: string) => (equipments[id] ? view(id) : null),
    getOrderBindingsWithDetails: (id: string) => equipments[id].orders,
    executeOrder: vi.fn(async (id: string, alias: string, value: unknown, source: unknown) => {
      sent.push([id, alias, value]);
      // what the real manager does after dispatch
      bus.emit({
        type: "equipment.order.executed",
        equipmentId: id,
        orderAlias: alias,
        value,
        source: source as never,
      });
      if (opts.fail === "throw") throw new Error("integration down");
      return opts.fail === "result" ? { success: false, error: "x" } : { success: true };
    }),
  };
  let t = 1_000_000;
  const service = new IntentService(manager as never, bus, logger, () => t);
  return {
    service,
    bus,
    sent,
    manager,
    setState: (s: unknown) => (gateState = s),
    advance: (ms: number) => (t += ms),
  };
}
const src = { kind: "manual", userId: "u" } as const;

describe("IntentService", () => {
  it("sends, answers with alias and value", async () => {
    const h = harness();
    expect(await h.service.execute("lamp", "turn_on", undefined, src)).toEqual({
      result: "sent",
      alias: "state",
      value: "ON",
    });
    await h.service.execute("lamp", "turn_on", undefined, src);
    expect(h.sent.map((s) => s[2])).toEqual(["ON", "ON"]);
  });

  it("never sends TOGGLE for any lamp intent", async () => {
    const h = harness();
    for (const i of ["turn_on", "turn_off", "toggle"] as const) {
      await h.service.execute("lamp", i, undefined, src);
    }
    expect(h.sent.every((s) => s[2] !== "TOGGLE" && s[2] !== null)).toBe(true);
  });

  it("unknown equipment throws 404", async () => {
    await expect(
      harness().service.execute("nope", "turn_on", undefined, src),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("locks a gate for 60 s after an intent impulse, then releases", async () => {
    const h = harness();
    expect((await h.service.execute("gate", "open", undefined, src)).result).toBe("sent");
    h.setState("open");
    expect(await h.service.execute("gate", "close", undefined, src)).toEqual({
      result: "refused",
      reason: "impulse_lock",
    });
    expect(h.sent).toHaveLength(1);
    h.advance(GATE_IMPULSE_LOCK_MS);
    expect((await h.service.execute("gate", "close", undefined, src)).result).toBe("sent");
  });

  it("an impulse from another source (tile, recipe, API order) arms the lock too", async () => {
    const h = harness();
    h.bus.emit({
      type: "equipment.order.executed",
      equipmentId: "gate",
      orderAlias: "command",
      value: null,
      source: { kind: "recipe", instanceId: "i", recipeName: "r" },
    });
    h.setState("open");
    expect(await h.service.execute("gate", "close", undefined, src)).toEqual({
      result: "refused",
      reason: "impulse_lock",
    });
    // another alias does not arm it
    const h2 = harness();
    h2.bus.emit({
      type: "equipment.order.executed",
      equipmentId: "gate",
      orderAlias: "other",
      value: 1,
    });
    expect((await h2.service.execute("gate", "open", undefined, src)).result).toBe("sent");
  });

  it("the lock is set before the send and holds when the send fails", async () => {
    for (const fail of ["result", "throw"] as const) {
      const h = harness({ fail });
      h.manager.executeOrder.mockImplementationOnce(async () => {
        // already locked while the order is in flight
        expect(await h.service.execute("gate", "open", undefined, src)).toEqual({
          result: "refused",
          reason: "impulse_lock",
        });
        if (fail === "throw") throw new Error("down");
        return { success: false, error: "x" };
      });
      expect(await h.service.execute("gate", "open", undefined, src)).toEqual({
        result: "refused",
        reason: "unreachable",
      });
      expect(await h.service.execute("gate", "open", undefined, src)).toEqual({
        result: "refused",
        reason: "impulse_lock",
      });
    }
  });

  it("a failed light order answers unreachable", async () => {
    const h = harness({ fail: "throw" });
    expect(await h.service.execute("lamp", "turn_on", undefined, src)).toEqual({
      result: "refused",
      reason: "unreachable",
    });
  });
});

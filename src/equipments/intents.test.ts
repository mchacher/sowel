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

function harness(
  opts: { fail?: "result" | "throw"; store?: Map<string, string>; start?: number } = {},
) {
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
      bus.emit({ type: "equipment.order.started", equipmentId: id, orderAlias: alias });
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
  let t = opts.start ?? 1_000_000;
  const store = opts.store && {
    get: (k: string) => opts.store!.get(k),
    set: (k: string, v: string) => void opts.store!.set(k, v),
  };
  const service = new IntentService(manager as never, bus, logger, () => t, store);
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
      type: "equipment.order.started",
      equipmentId: "gate",
      orderAlias: "command",
      source: { kind: "recipe", instanceId: "i", recipeName: "r" },
    });
    h.setState("open");
    expect(await h.service.execute("gate", "close", undefined, src)).toEqual({
      result: "refused",
      reason: "impulse_lock",
    });
    // another alias does not arm it
    const h2 = harness();
    h2.bus.emit({ type: "equipment.order.started", equipmentId: "gate", orderAlias: "other" });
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

describe("spec 239 review fixes", () => {
  const gateSubject = (extra = {}) => subject("gate", extra);
  const decideGate = (extra: object, data: unknown[], intent: EquipmentIntent = "open") =>
    decideIntent(gateSubject(extra), impulseOrders, data as never, intent, undefined, false);

  it("a gate whose separate sensor died (degraded) is state_unknown", () => {
    const data = [
      datum("contact", "contact_door", true, { deviceName: "Sensor" }),
      datum("state", "gate_state", "closed", { deviceId: "" }),
    ];
    expect(decideGate({ status: "degraded" }, data)).toMatchObject({ kind: "order" });
    expect(
      decideGate(
        { status: "degraded", statusReason: { offlineDevices: ["Sensor"], staleBindings: [] } },
        data,
      ),
    ).toEqual({ kind: "refuse", reason: "state_unknown" });
    const stale = [datum("contact", "contact_door", true, { stale: true }), data[1]];
    expect(decideGate({ status: "degraded" }, stale)).toEqual({
      kind: "refuse",
      reason: "state_unknown",
    });
  });

  it("an offline controller with a healthy sensor does not block the impulse decision", () => {
    const data = [
      datum("contact", "contact_door", true, { deviceName: "Sensor" }),
      datum("state", "gate_state", "closed", { deviceId: "" }),
    ];
    expect(
      decideGate(
        { status: "degraded", statusReason: { offlineDevices: ["Controller"], staleBindings: [] } },
        data,
      ),
    ).toMatchObject({ kind: "order" });
  });

  it("annex equipment supports and executes no intent", () => {
    expect(supportedIntents("light_onoff", lightOrders, [], { annexId: "a1" })).toEqual([]);
    expect(
      decideIntent(
        subject("light_onoff", { annexId: "a1" }),
        lightOrders,
        [],
        "turn_on",
        undefined,
        false,
      ),
    ).toEqual({ kind: "refuse", reason: "unsupported" });
    expect(
      decideIntent(
        subject("gate", { annexId: "a1" }),
        [order("command", "enum", "gate_trigger", ["OPEN", "CLOSE"])],
        [],
        "open",
        undefined,
        false,
      ),
    ).toEqual({ kind: "refuse", reason: "unsupported" });
  });

  it("supportedIntents agrees with the decision: no open under confirmation, none when disabled", () => {
    const d = gateSensor("closed");
    expect(supportedIntents("gate", impulseOrders, d, { requireConfirmation: true })).toEqual([
      "close",
    ]);
    expect(supportedIntents("gate", impulseOrders, d, { enabled: false })).toEqual([]);
    const explicit = [order("command", "enum", "gate_trigger", ["OPEN", "CLOSE", "STOP"])];
    expect(supportedIntents("gate", explicit, [], { requireConfirmation: true })).toEqual([
      "close",
      "stop",
    ]);
  });

  it("a tile impulse still in flight (started, not executed) blocks an intent", async () => {
    const h = harness();
    h.bus.emit({ type: "equipment.order.started", equipmentId: "gate", orderAlias: "command" });
    expect(await h.service.execute("gate", "open", undefined, src)).toEqual({
      result: "refused",
      reason: "impulse_lock",
    });
  });

  it("the lock survives a restart and expires after 60 s", async () => {
    const store = new Map<string, string>();
    const h = harness({ store });
    await h.service.execute("gate", "open", undefined, src);
    h.setState("open");
    const h2 = harness({ store, start: 1_000_000 + 30_000 });
    h2.setState("open");
    expect(await h2.service.execute("gate", "close", undefined, src)).toEqual({
      result: "refused",
      reason: "impulse_lock",
    });
    const h3 = harness({ store, start: 1_000_000 + GATE_IMPULSE_LOCK_MS });
    h3.setState("open");
    expect((await h3.service.execute("gate", "close", undefined, src)).result).toBe("sent");
  });

  it("every refusal is logged", async () => {
    const info = vi.spyOn(logger, "info");
    const h = harness();
    await h.service.execute("lamp", "open", undefined, src);
    expect(info).toHaveBeenCalledWith(
      { equipmentId: "lamp", intent: "open", reason: "unsupported" },
      expect.any(String),
    );
    info.mockRestore();
  });

  it("a 400/404 from the order is invalid_order; other failures stay unreachable", async () => {
    const { EquipmentError } = await import("./equipment-manager.js");
    const h = harness();
    h.manager.executeOrder.mockRejectedValueOnce(new EquipmentError("bad", 400));
    expect(await h.service.execute("lamp", "turn_on", undefined, src)).toEqual({
      result: "refused",
      reason: "invalid_order",
    });
    h.manager.executeOrder.mockRejectedValueOnce(new EquipmentError("down", 503));
    expect(await h.service.execute("lamp", "turn_on", undefined, src)).toEqual({
      result: "refused",
      reason: "unreachable",
    });
  });

  it("dimmable and colour lights take on/off/toggle", () => {
    for (const t of ["light_dimmable", "light_color"] as const) {
      expect(supportedIntents(t, lightOrders, [])).toEqual(["turn_on", "turn_off", "toggle"]);
    }
  });

  it("a gate whose trigger is aliased `command` without a category resolves", () => {
    const o = [order("command", "enum", undefined, ["TOGGLE"])];
    expect(supportedIntents("gate", o, gateSensor("open"))).toEqual(["open", "close"]);
  });
});

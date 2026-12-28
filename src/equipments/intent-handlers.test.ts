import { describe, it, expect } from "vitest";
import type { EquipmentIntent, IntentCapability } from "../shared/types.js";
import {
  intentHandlers,
  isGateImpulse,
  parseIntentValue,
  supportedIntents,
  type IntentSubject,
} from "./intent-handlers.js";

const order = (alias: string, type: string, category?: string, extra: object = {}) =>
  ({ alias, type, category, ...extra }) as never;
const values = (...enumValues: string[]) => ({ enumValues });
const datum = (alias: string, category: string, value: unknown, extra: object = {}) =>
  ({ alias, category, value, deviceId: "d1", deviceName: "D", key: alias, ...extra }) as never;
const equipment = (
  type: string,
  orderBindings: unknown[],
  dataBindings: unknown[] = [],
  extra: object = {},
) => ({ type, enabled: true, orderBindings, dataBindings, ...extra }) as never;

const names = (eq: IntentSubject) => supportedIntents(eq).map((c) => c.intent);
const decide = (
  eq: IntentSubject,
  intent: EquipmentIntent,
  value?: number | string,
  isReachable = (_deviceId: string) => true,
) => {
  const handler = intentHandlers(eq).find((h) => h.capability.intent === intent);
  if (!handler) throw new Error(`no handler for ${intent}`);
  return handler.decide(value, isReachable);
};
const sends = (...orders: [string, unknown][]) => ({
  kind: "send",
  orders: orders.map(([alias, value]) => ({ alias, value })),
});

const ON_OFF = ["turn_on", "turn_off", "toggle"];

describe("on / off", () => {
  it.each([
    ["light_onoff", order("state", "boolean", "toggle_power")],
    ["light_dimmable", order("state", "boolean", "toggle_power")],
    ["light_color", order("state", "boolean", "toggle_power")],
    ["switch", order("state", "boolean", "toggle_power")],
    ["water_heater", order("state", "boolean", "toggle_power")],
    ["water_valve", order("state", "boolean", "toggle_power")],
    ["pool_pump", order("state", "enum", "toggle_power", values("ON", "OFF"))],
    ["ev_charger", order("state", "boolean", "toggle_power")],
    ["media_player", order("power", "boolean", "toggle_power")],
    ["thermostat", order("power", "boolean", "toggle_power")],
  ])("%s takes turn_on, turn_off and toggle", (type, o) => {
    expect(names(equipment(type, [o]))).toEqual(ON_OFF);
    expect(names(equipment(type, []))).toEqual([]);
  });

  it.each([
    ["a `state` relay: the historical strings", order("state", "boolean"), "ON", "OFF"],
    ["another boolean: booleans", order("relay", "boolean", "toggle_power"), true, false],
    ["the order's own words", order("p", "enum", "toggle_power", values("off", "on")), "on", "off"],
  ])("sends explicit values: %s", (_label, o, on, off) => {
    const eq = equipment("switch", [o]);
    const { alias } = o as { alias: string };
    expect(decide(eq, "turn_on")).toEqual(sends([alias, on]));
    expect(decide(eq, "turn_off")).toEqual(sends([alias, off]));
  });

  it("an enum with no on/off words, or a number, is no on/off", () => {
    const numeric = order("state", "enum", undefined, { enumValues: [0, 1] });
    expect(names(equipment("switch", [numeric]))).toEqual([]);
    expect(
      names(equipment("switch", [order("state", "enum", undefined, values("a", "b"))])),
    ).toEqual([]);
    expect(names(equipment("switch", [order("state", "number")]))).toEqual([]);
  });

  it.each([
    [true, "OFF"],
    [1, "OFF"],
    ["on", "OFF"],
    [false, "ON"],
    [0, "ON"],
    ["OFF", "ON"],
    [null, "ON"],
    ["?", "ON"],
  ])("toggle from %s sends %s, never TOGGLE", (state, sent) => {
    const eq = equipment(
      "light_onoff",
      [order("state", "enum", "toggle_power", values("ON", "OFF", "TOGGLE"))],
      [datum("state", "on_off_state", state)],
    );
    expect(decide(eq, "toggle")).toEqual(sends(["state", sent]));
  });

  it("a light with two channels is one light, on when any channel is (#1140)", () => {
    const light = (l1: boolean, l2: boolean) =>
      equipment(
        "light_onoff",
        [order("l1", "boolean", "toggle_power"), order("l2", "boolean", "toggle_power")],
        [datum("l1", "on_off_state", l1), datum("l2", "on_off_state", l2)],
      );
    expect(decide(light(true, true), "turn_off")).toEqual(sends(["l1", false], ["l2", false]));
    expect(decide(light(false, true), "toggle")).toEqual(sends(["l1", false], ["l2", false]));
    expect(decide(light(false, false), "toggle")).toEqual(sends(["l1", true], ["l2", true]));
  });

  it("a module that is offline, frozen on, does not hold the light on (spec 266)", () => {
    const on = (n: number, point: object) =>
      ({ ...point, deviceId: `d${n}`, deviceName: `Module ${n}` }) as never;
    const light = equipment(
      "light_onoff",
      [
        on(1, order("l1", "boolean", "toggle_power")),
        on(2, order("l2", "boolean", "toggle_power")),
      ],
      [on(1, datum("l1", "on_off_state", false)), on(2, datum("l2", "on_off_state", true))],
      { statusReason: { offlineDeviceIds: ["d2"] } },
    );
    expect(decide(light, "toggle")).toEqual(sends(["l1", true], ["l2", true]));
  });

  it("the on/off of a plug in measures only does not hold the light on (spec 266)", () => {
    const at = (deviceId: string, point: object) => ({ ...point, deviceId }) as never;
    // Its own metering plug comes first: the light is not read module by module.
    const light = equipment(
      "light_onoff",
      [
        at("plug", order("state", "boolean", "toggle_power", { ofPlug: true })),
        at("bulb", order("l2", "boolean", "toggle_power")),
      ],
      [
        at("plug", datum("state", "on_off_state", false)),
        at("bulb", datum("l2", "on_off_state", false)),
        at("meter", datum("l3", "on_off_state", true, { ofMeter: true })),
      ],
    );
    expect(decide(light, "toggle")).toEqual(sends(["state", "ON"], ["l2", true]));
  });

  it("a charger and a thermostat do not read the plug in measures only named `state` (spec 266)", () => {
    const plug = datum("state", "on_off_state", true, { ofMeter: true });
    const own = datum("state_2", "on_off_state", false);
    const charger = equipment(
      "ev_charger",
      [order("state", "boolean", "toggle_power")],
      [own, plug],
    );
    expect(decide(charger, "toggle")).toEqual(decide(charger, "turn_on"));
    const thermostat = equipment(
      "thermostat",
      [order("power", "boolean", "toggle_power")],
      [own, plug],
    );
    expect(decide(thermostat, "toggle")).toEqual(decide(thermostat, "turn_on"));
  });

  it("the solar channel is the arbiter's: never the main on/off (spec 152)", () => {
    const solar = order("solar", "boolean", "solar_toggle");
    expect(names(equipment("water_heater", [solar]))).toEqual([]);
    const both = equipment("water_heater", [solar, order("state", "boolean", "toggle_power")]);
    expect(decide(both, "turn_on")).toEqual(sends(["state", "ON"]));
  });

  it("a thermostat's vendor extra never stands for its power (spec 177)", () => {
    const eq = equipment("thermostat", [
      order("nanoe", "boolean", "toggle_power"),
      order("power", "boolean", "toggle_power"),
    ]);
    expect(decide(eq, "turn_off")).toEqual(sends(["power", false]));
  });

  it("a thermostat reads `state`, or a boolean `power`, never a wattage", () => {
    const thermostat = (...data: unknown[]) =>
      equipment("thermostat", [order("power", "boolean", "toggle_power")], data);
    const off = sends(["power", false]);
    const on = sends(["power", true]);
    expect(
      decide(
        thermostat(datum("power", "power", 0), datum("state", "on_off_state", true)),
        "toggle",
      ),
    ).toEqual(off);
    expect(decide(thermostat(datum("power", "on_off_state", true)), "toggle")).toEqual(off);
    expect(decide(thermostat(datum("power", "power", 1)), "toggle")).toEqual(on);
  });

  it("a thermostat and a TV take booleans even under the alias `state`", () => {
    for (const type of ["thermostat", "media_player"]) {
      const eq = equipment(type, [order("state", "boolean", "toggle_power")]);
      expect(decide(eq, "turn_off")).toEqual(sends(["state", false]));
    }
  });

  it("a relay read under its own key, uncategorised, still toggles off", () => {
    const eq = equipment(
      "switch",
      [order("state", "boolean", "toggle_power", { key: "pump", deviceId: "d1" })],
      [datum("pump", "generic", true)],
    );
    expect(decide(eq, "toggle")).toEqual(sends(["state", "OFF"]));
  });

  it("a TV and a charger read their own on/off", () => {
    const tv = equipment(
      "media_player",
      [order("power", "boolean", "toggle_power")],
      [datum("state", "generic", "playing"), datum("power", "on_off_state", true)],
    );
    expect(decide(tv, "toggle")).toEqual(sends(["power", false]));
    // Spec 256 — on/off is `state`, as on any equipment, and `power` the watts of a plug.
    const metered = equipment(
      "media_player",
      [order("state", "boolean", "toggle_power")],
      [datum("power", "power", 80), datum("state", "on_off_state", true)],
    );
    expect(decide(metered, "toggle")).toEqual(sends(["state", false]));
    const charger = equipment(
      "ev_charger",
      [order("state", "boolean", "toggle_power")],
      [datum("led", "on_off_state", false), datum("state", "appliance_state", true)],
    );
    expect(decide(charger, "toggle")).toEqual(sends(["state", "OFF"]));
  });
});

describe("covers", () => {
  const move = order("state", "enum", "shutter_move", values("OPEN", "CLOSE", "STOP"));
  const position = order("position", "number", "set_shutter_position");
  const ALL = ["open", "close", "stop", "set_position"];

  it.each(["shutter", "door"])("%s: open is OPEN and position 100", (type) => {
    const eq = equipment(type, [move, position]);
    expect(names(eq)).toEqual(ALL);
    expect(decide(eq, "open")).toEqual(sends(["state", "OPEN"]));
    expect(decide(eq, "close")).toEqual(sends(["state", "CLOSE"]));
    expect(decide(eq, "stop")).toEqual(sends(["state", "STOP"]));
    expect(decide(eq, "set_position", 40)).toEqual(sends(["position", 40]));
  });

  it("awning: open extends it (CLOSE on the motor), like position 100", () => {
    const eq = equipment("awning", [move, position]);
    expect(names(eq)).toEqual(ALL);
    expect(decide(eq, "open")).toEqual(sends(["state", "CLOSE"]));
    expect(decide(eq, "close")).toEqual(sends(["state", "OPEN"]));
    expect(decide(eq, "stop")).toEqual(sends(["state", "STOP"]));
    expect(decide(eq, "set_position", 100)).toEqual(sends(["position", 100]));
  });

  it("pool cover: its own categories", () => {
    const eq = equipment("pool_cover", [
      order("shutter_state", "enum", "pool_cover_move", values("OPEN", "CLOSE", "STOP")),
      order("shutter_position", "number", "pool_cover_position"),
    ]);
    expect(names(eq)).toEqual(ALL);
    expect(decide(eq, "close")).toEqual(sends(["shutter_state", "CLOSE"]));
    expect(decide(eq, "set_position", 0)).toEqual(sends(["shutter_position", 0]));
  });

  it("only what the orders can do is offered", () => {
    expect(names(equipment("shutter", [move]))).toEqual(["open", "close", "stop"]);
    expect(names(equipment("shutter", [position]))).toEqual(["set_position"]);
    const noStop = order("state", "enum", "shutter_move", values("open", "close"));
    expect(names(equipment("shutter", [noStop]))).toEqual(["open", "close"]);
    expect(decide(equipment("shutter", [noStop]), "open")).toEqual(sends(["state", "open"]));
    // no declared values: the plain words, STOP included
    expect(names(equipment("shutter", [order("shutter1_state", "enum")]))).toEqual([
      "open",
      "close",
      "stop",
    ]);
  });
});

describe("gate", () => {
  const impulse = order("command", "enum", "gate_trigger", values("TOGGLE"));
  const explicit = order("command", "enum", "gate_trigger", values("OPEN", "CLOSE", "STOP"));
  const sensed = (state: unknown, sensor: object = {}) => [
    datum("contact", "contact_door", true, { deviceName: "Sensor", ...sensor }),
    datum("state", "opening_state", state, { deviceId: "" }),
  ];

  it("explicit values drive it, whatever the state", () => {
    const eq = equipment("gate", [explicit]);
    expect(names(eq)).toEqual(["open", "close", "stop"]);
    expect(decide(eq, "open")).toEqual(sends(["command", "OPEN"]));
    expect(decide(eq, "close")).toEqual(sends(["command", "CLOSE"]));
    expect(decide(eq, "stop")).toEqual(sends(["command", "STOP"]));
  });

  it("values that say neither open nor close (an ON / OFF relay): no intent", () => {
    const relay = order("command", "enum", "toggle_power", values("ON", "OFF"));
    expect(names(equipment("gate", [relay], sensed("closed")))).toEqual([]);
  });

  it("an impulse goes out only toward the requested state", () => {
    const eq = (state: unknown) => equipment("gate", [impulse], sensed(state));
    const press = { ...sends(["command", null]), impulse: true };
    expect(names(eq("closed"))).toEqual(["open", "close"]);
    expect(decide(eq("closed"), "open")).toEqual(press);
    expect(decide(eq("open"), "close")).toEqual(press);
    expect(decide(eq("open"), "open")).toEqual({ kind: "noop" });
    expect(decide(eq("closed"), "close")).toEqual({ kind: "noop" });
    expect(decide(eq("unknown"), "open")).toEqual({ kind: "refuse", reason: "state_unknown" });
  });

  it("an impulse gate no sensor watches has no intent", () => {
    const virtual = datum("state", "opening_state", "unknown", { deviceId: "" });
    expect(names(equipment("gate", [impulse], [virtual]))).toEqual([]);
    const reed = datum("RS1", "generic", 1);
    expect(names(equipment("gate", [impulse], [virtual, reed]))).toEqual(["open", "close"]);
  });

  it("a state its sensors no longer back is unknown", () => {
    const unknown = { kind: "refuse", reason: "state_unknown" };
    const gate = (...data: unknown[]) =>
      equipment(
        "gate",
        [impulse],
        [...data, datum("state", "opening_state", "closed", { deviceId: "" })],
      );
    const contact = (value: unknown, extra = {}) => datum("contact", "contact_door", value, extra);
    expect(decide(gate(contact(true)), "open")).toMatchObject({ kind: "send" });
    // its device or integration is down; another device being down changes nothing
    expect(decide(gate(contact(true)), "open", undefined, (id) => id !== "d1")).toEqual(unknown);
    expect(decide(gate(contact(true)), "open", undefined, (id) => id === "d1")).toMatchObject({
      kind: "send",
    });
    expect(decide(gate(contact(true, { stale: true })), "open")).toEqual(unknown);
    // never reported, contact or reed
    expect(decide(gate(contact(null)), "open")).toEqual(unknown);
    expect(decide(gate(datum("RS1", "generic", null)), "close")).toEqual(unknown);
    // two leaves that disagree
    expect(decide(gate(contact(true), contact(false)), "close")).toEqual(unknown);
  });

  it("confirmation required: open is blocked and not announced, close stays (spec 146)", () => {
    for (const trigger of [impulse, explicit]) {
      const eq = equipment("gate", [trigger], sensed("open"), { requireConfirmation: true });
      expect(names(eq)).not.toContain("open");
      expect(names(eq)).toContain("close");
      const open = intentHandlers(eq).find((h) => h.capability.intent === "open");
      expect(open?.blocked).toBe("confirmation_required");
    }
  });

  it("isGateImpulse: every trigger that moves it blindly, and nothing else", () => {
    const second = order("command_2", "boolean", "gate_trigger");
    const light = order("lamp", "boolean", "toggle_power");
    const orders = [impulse, second, light];
    expect(isGateImpulse(orders, "command")).toBe(true);
    expect(isGateImpulse(orders, "command_2")).toBe(true);
    expect(isGateImpulse(orders, "lamp")).toBe(false);
    expect(isGateImpulse([explicit], "command")).toBe(false);
  });
});

describe("brightness", () => {
  const light = (scale: object) =>
    equipment("light_dimmable", [order("brightness", "number", "set_brightness", scale)]);

  it("is a percentage, sent on the order's own scale", () => {
    expect(supportedIntents(light({}))).toEqual([
      { intent: "set_brightness", min: 0, max: 100, step: 1, unit: "%" },
    ]);
    expect(decide(light({}), "set_brightness", 50)).toEqual(sends(["brightness", 127]));
    expect(decide(light({ min: 0, max: 100 }), "set_brightness", 50)).toEqual(
      sends(["brightness", 50]),
    );
    expect(decide(light({ min: 1, max: 255 }), "set_brightness", 100)).toEqual(
      sends(["brightness", 255]),
    );
  });

  it("reaches every dimmer of the light, each on its own scale", () => {
    const eq = equipment("light_dimmable", [
      order("brightness", "number", "set_brightness"),
      order("brightness_2", "number", "set_brightness", { min: 0, max: 100 }),
    ]);
    expect(decide(eq, "set_brightness", 50)).toEqual(
      sends(["brightness", 127], ["brightness_2", 50]),
    );
  });

  it("not on a light_onoff", () => {
    const eq = equipment("light_onoff", [order("brightness", "number", "set_brightness")]);
    expect(names(eq)).toEqual([]);
  });
});

describe("setpoint", () => {
  it("announces the order's range, or the default one", () => {
    const o = order("setpoint", "number", "set_setpoint", { min: 5, max: 28, step: 0.1 });
    expect(supportedIntents(equipment("thermostat", [o]))).toEqual([
      { intent: "set_setpoint", min: 5, max: 28, step: 0.1, unit: "°C" },
    ]);
    expect(
      supportedIntents(equipment("pool_heat_pump", [order("setpoint", "number", "set_setpoint")])),
    ).toEqual([{ intent: "set_setpoint", min: 10, max: 30, step: 0.5, unit: "°C" }]);
  });

  it("a thermostat's vendor extra never stands for its setpoint (spec 177)", () => {
    const eq = equipment("thermostat", [
      order("ecoTemperature", "number", "set_setpoint"),
      order("setpoint", "number", "set_setpoint"),
    ]);
    expect(decide(eq, "set_setpoint", 20)).toEqual(sends(["setpoint", 20]));
  });
});

describe("mode", () => {
  const modes = (eq: IntentSubject) =>
    supportedIntents(eq).flatMap((c) => ("values" in c ? c.values : []));

  it("thermostat: the contract's words, sent in the device's own", () => {
    const o = order("operationMode", "enum", "set_operation_mode", values("Heat", "Cool", "Turbo"));
    const eq = equipment("thermostat", [o]);
    expect(modes(eq)).toEqual(["heat", "cool"]);
    expect(decide(eq, "set_mode", "heat")).toEqual(sends(["operationMode", "Heat"]));
  });

  it("heater on a relay: comfort is OFF, eco is ON, and no turn_on", () => {
    const eq = equipment("heater", [order("state", "enum", "toggle_power", values("ON", "OFF"))]);
    expect(names(eq)).toEqual(["set_mode"]);
    expect(modes(eq)).toEqual(["comfort", "eco"]);
    expect(decide(eq, "set_mode", "eco")).toEqual(sends(["state", "ON"]));
    expect(decide(eq, "set_mode", "comfort")).toEqual(sends(["state", "OFF"]));
  });

  it("heater on a pilot wire: the modes its module accepts", () => {
    const o = order("pilot_wire_mode", "enum", "set_pilot_wire_mode", values("off", "comfort"));
    const eq = equipment("heater", [o]);
    expect(modes(eq)).toEqual(["comfort", "off"]);
    expect(decide(eq, "set_mode", "comfort")).toEqual(sends(["pilot_wire_mode", "comfort"]));
  });

  it("VMC: through the logical speed order, v2 only with a high winding (spec 153)", () => {
    const low = order("low", "boolean", "toggle_power");
    const high = order("high", "boolean", "toggle_power");
    expect(modes(equipment("vmc", [low]))).toEqual(["off", "v1"]);
    expect(modes(equipment("vmc", [low, high]))).toEqual(["off", "v1", "v2"]);
    expect(names(equipment("vmc", [low, high]))).toEqual(["set_mode"]);
    expect(decide(equipment("vmc", [low, high]), "set_mode", "v2")).toEqual(sends(["speed", "v2"]));
    expect(names(equipment("vmc", [high]))).toEqual([]);
  });
});

describe("supportedIntents", () => {
  it("none for a disabled or an annex equipment, nor for a type that only measures", () => {
    const o = [order("state", "boolean", "toggle_power")];
    expect(names(equipment("light_onoff", o, [], { enabled: false }))).toEqual([]);
    expect(names(equipment("light_onoff", o, [], { annexId: "a1" }))).toEqual([]);
    expect(names(equipment("sensor", o))).toEqual([]);
    expect(names(equipment("a_type_from_a_newer_version", o))).toEqual([]);
  });
});

describe("parseIntentValue", () => {
  const position: IntentCapability = {
    intent: "set_position",
    min: 0,
    max: 100,
    step: 1,
    unit: "%",
  };
  const setpoint: IntentCapability = {
    intent: "set_setpoint",
    min: 16,
    max: 30,
    step: 0.1,
    unit: "°C",
  };

  it.each([
    [position, 0, 0],
    [position, 100, 100],
    [position, 49.6, 50],
    [setpoint, 20.1, 20.1],
    [setpoint, 20.14, 20.1],
    [{ ...setpoint, step: 0.5 }, 20.3, 20.5],
    [{ ...setpoint, max: 29.8, step: 0.5 }, 29.8, 29.8],
    [{ intent: "set_mode", values: ["eco"] }, "eco", "eco"],
    [{ intent: "open" }, undefined, undefined],
  ] as [IntentCapability, unknown, unknown][])("%j takes %s as %s", (capability, value, parsed) => {
    expect(parseIntentValue(capability, value)).toEqual({ ok: true, value: parsed });
  });

  it.each([
    [position, undefined],
    [position, -1],
    [position, 101],
    [position, NaN],
    [position, "50"],
    [{ intent: "set_mode", values: ["eco"] }, "boost"],
    [{ intent: "set_mode", values: ["eco"] }, undefined],
    [{ intent: "open" }, 50],
  ] as [IntentCapability, unknown][])("%j refuses %s", (capability, value) => {
    expect(parseIntentValue(capability, value)).toEqual({ ok: false });
  });
});

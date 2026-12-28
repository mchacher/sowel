import { describe, it, expect } from "vitest";
import {
  isRelevantData,
  isRelevantOrder,
  resolveAlias,
  ORDER_CATEGORY_ALIASES,
} from "./bindingUtils";
import {
  coverPositionBinding,
  findDataByCategory,
  findOrderByCategory,
  namedPositionBinding,
} from "./bindingUtils";
import { computeBindingPlan, computeMissingBindings } from "./bindingUtils";
import type { DataBindingWithValue, DeviceWithDetails, OrderBindingWithDetails } from "../../types";

describe("a cover's position (#1623)", () => {
  const reading = (alias: string, category: "shutter_position" | "generic") => ({
    alias,
    category,
  });
  const former = reading("shutter1_position", "generic");
  const known = reading("shutter_position", "shutter_position");
  const named = reading("position", "generic");

  it("is found by its name when nothing has the category", () => {
    for (const find of [coverPositionBinding, namedPositionBinding]) {
      expect(find([former])).toBe(former);
      expect(find([former, known])).toBe(known);
      expect(find([former, named])).toBe(named);
      expect(find([reading("other_position", "generic")])).toBeUndefined();
    }
  });

  it("stays the one each surface picked when both exist", () => {
    expect(coverPositionBinding([named, known])).toBe(known);
    expect(namedPositionBinding([named, known])).toBe(named);
  });
});

describe("findOrderByCategory", () => {
  it("matches the first binding by category", () => {
    const bindings = [
      { alias: "state", category: "toggle_power" as const },
      { alias: "brightness", category: "set_brightness" as const },
    ];
    expect(findOrderByCategory(bindings, ["toggle_power"])).toEqual(bindings[0]);
  });

  it("matches any of several categories (covers pool_cover_move + shutter_move)", () => {
    const bindings = [{ alias: "shutter_state", category: "pool_cover_move" as const }];
    expect(findOrderByCategory(bindings, ["pool_cover_move", "shutter_move"])).toEqual(bindings[0]);
  });

  it("returns the binding regardless of its alias when category matches", () => {
    // The exact scenario from the v1.10.2 production incident: user re-bound the
    // shutter order manually so alias defaulted to the device key.
    const bindings = [{ alias: "shutter_state", category: "pool_cover_move" as const }];
    const match = findOrderByCategory(bindings, ["pool_cover_move", "shutter_move"]);
    expect(match?.alias).toBe("shutter_state");
  });

  it("falls back to aliasFallbacks when no category matches", () => {
    const bindings = [
      { alias: "state", category: undefined },
      { alias: "brightness", category: undefined },
    ];
    expect(findOrderByCategory(bindings, ["pool_cover_move"], ["state"])).toEqual(bindings[0]);
  });

  it("falls back to aliasPatterns when no category nor alias matches", () => {
    const bindings = [
      { alias: "shutter2_state", category: undefined },
      { alias: "brightness", category: undefined },
    ];
    expect(
      findOrderByCategory(bindings, ["pool_cover_move"], ["state"], [/^shutter\d*_state$/]),
    ).toEqual(bindings[0]);
  });

  it("prefers category over alias when both match", () => {
    const bindings = [
      { alias: "state", category: undefined },
      { alias: "shutter_state", category: "shutter_move" as const },
    ];
    expect(findOrderByCategory(bindings, ["shutter_move"], ["state"])).toEqual(bindings[1]);
  });

  it("returns undefined when nothing matches", () => {
    const bindings = [{ alias: "brightness", category: "set_brightness" as const }];
    expect(findOrderByCategory(bindings, ["pool_cover_move"], ["state"])).toBeUndefined();
  });

  it("returns undefined for an empty bindings array", () => {
    expect(findOrderByCategory([], ["toggle_power"], ["state"])).toBeUndefined();
  });

  it("does not match a binding whose category is undefined when only category is provided", () => {
    const bindings = [{ alias: "state", category: undefined }];
    expect(findOrderByCategory(bindings, ["toggle_power"])).toBeUndefined();
  });

  it("when multiple bindings match the category list, the first one wins (Array.find order)", () => {
    const bindings = [
      { alias: "first", category: "toggle_power" as const },
      { alias: "second", category: "toggle_power" as const },
      { alias: "third", category: "toggle_power" as const },
    ];
    expect(findOrderByCategory(bindings, ["toggle_power", "toggle_power"])).toEqual(bindings[0]);
  });
});

describe("findDataByCategory", () => {
  it("matches by data category", () => {
    const bindings = [
      { alias: "temperature", category: "temperature" as const },
      { alias: "humidity", category: "humidity" as const },
    ];
    expect(findDataByCategory(bindings, ["humidity"])).toEqual(bindings[1]);
  });

  it("falls back to alias when category is missing", () => {
    const bindings = [{ alias: "position", category: undefined }];
    expect(findDataByCategory(bindings, ["shutter_position"], ["position"])).toEqual(bindings[0]);
  });

  it("returns the right binding when alias differs from convention but category matches", () => {
    // E.g. a manually re-bound pool_cover position data.
    const bindings = [{ alias: "shutter_position", category: "shutter_position" as const }];
    const match = findDataByCategory(bindings, ["shutter_position"], ["position"]);
    expect(match?.alias).toBe("shutter_position");
  });
});

describe("weather equipment type relevance", () => {
  it("accepts the Netatmo outdoor module categories (NAModule1)", () => {
    // NAModule1 emits temperature_outdoor + humidity_outdoor; without these
    // entries the outdoor module would be hidden from the weather creation
    // flow and even a manual pick would yield 0 bindings.
    expect(isRelevantData("temperature_outdoor", "weather")).toBe(true);
    expect(isRelevantData("humidity_outdoor", "weather")).toBe(true);
  });

  it("still accepts indoor categories (base + indoor module)", () => {
    expect(isRelevantData("temperature", "weather")).toBe(true);
    expect(isRelevantData("humidity", "weather")).toBe(true);
    expect(isRelevantData("pressure", "weather")).toBe(true);
    expect(isRelevantData("noise", "weather")).toBe(true);
  });

  it("accepts wind, rain and battery", () => {
    expect(isRelevantData("wind", "weather")).toBe(true);
    expect(isRelevantData("rain", "weather")).toBe(true);
    expect(isRelevantData("battery", "weather")).toBe(true);
  });

  it("ignores unrelated categories", () => {
    expect(isRelevantData("on_off_state", "weather")).toBe(false);
    expect(isRelevantData("shutter_position", "weather")).toBe(false);
  });
});

describe("weather_forecast equipment type relevance", () => {
  it("treats Open-Meteo forecast categories as relevant", () => {
    expect(isRelevantData("weather_condition", "weather_forecast")).toBe(true);
    expect(isRelevantData("temperature_outdoor", "weather_forecast")).toBe(true);
    expect(isRelevantData("rain", "weather_forecast")).toBe(true);
    expect(isRelevantData("wind", "weather_forecast")).toBe(true);
  });

  it("ignores unrelated categories on weather_forecast", () => {
    expect(isRelevantData("on_off_state", "weather_forecast")).toBe(false);
    expect(isRelevantData("temperature", "weather_forecast")).toBe(false);
  });

  it("declares no relevant orders (Open-Meteo plugin is read-only)", () => {
    expect(isRelevantOrder("state", "weather_forecast")).toBe(false);
  });
});

describe("awning equipment type relevance", () => {
  it("treats awning the same as shutter for relevant data (shutter_position)", () => {
    expect(isRelevantData("shutter_position", "awning")).toBe(true);
    expect(isRelevantData("shutter_position", "shutter")).toBe(true);
    expect(isRelevantData("on_off_state", "awning")).toBe(false);
  });

  it("treats awning the same as shutter for relevant orders (position/state/target_position)", () => {
    expect(isRelevantOrder("position", "awning")).toBe(true);
    expect(isRelevantOrder("state", "awning")).toBe(true);
    expect(isRelevantOrder("target_position", "awning")).toBe(true);
    expect(isRelevantOrder("color", "awning")).toBe(false);
  });
});

describe("water_valve equipment type relevance", () => {
  // water_valve is key-driven (NOT candidate-based): a Zigbee valve like the
  // SONOFF SWV exposes its open/close as a boolean `toggle_power` `state` order
  // (which the candidate path, enum ON/OFF only, ignores), plus rich telemetry.
  // The legacy RELEVANT_DATA/RELEVANT_ORDERS path must cover the full surface so
  // the valve is proposed AND fully bound (state + flow + battery + irrigation).
  it("accepts the SONOFF SWV data: state (on_off_state), battery and generic (flow/irrigation/status)", () => {
    expect(isRelevantData("on_off_state", "water_valve")).toBe(true);
    expect(isRelevantData("battery", "water_valve")).toBe(true);
    // flow, irrigation_*, current_device_status are emitted as category "generic"
    expect(isRelevantData("generic", "water_valve")).toBe(true);
  });

  it("accepts the SONOFF SWV orders: open/close + irrigation params", () => {
    expect(isRelevantOrder("state", "water_valve")).toBe(true);
    expect(isRelevantOrder("irrigation_duration", "water_valve")).toBe(true);
    expect(isRelevantOrder("irrigation_interval", "water_valve")).toBe(true);
    expect(isRelevantOrder("irrigation_capacity", "water_valve")).toBe(true);
    expect(isRelevantOrder("auto_close_when_water_shortage", "water_valve")).toBe(true);
    expect(isRelevantOrder("total_number", "water_valve")).toBe(true);
  });

  it("ignores unrelated categories/orders", () => {
    expect(isRelevantData("shutter_position", "water_valve")).toBe(false);
    expect(isRelevantOrder("color", "water_valve")).toBe(false);
  });
});

describe("gate equipment type relevance (blind single-button RTS gate)", () => {
  // A Somfy RTS gate (via somfyrts2mqtt) is blind: no contact-sensor data, only
  // a `gate_trigger` order. GateControl drives the equipment through the
  // `command` alias, so every path must land on that alias for such a gate.
  it("auto-binds the gate_trigger order (legacy whitelist path)", () => {
    expect(isRelevantOrder("gate_trigger", "gate")).toBe(true);
    // R1..R4 relay gates and an already-standard `command` order still bind.
    expect(isRelevantOrder("command", "gate")).toBe(true);
    expect(isRelevantOrder("R1", "gate")).toBe(true);
  });

  it("manual binding (no category) resolves gate_trigger to the command alias", () => {
    // AddBindingModal calls resolveAlias(key, type) without a category, so the
    // fallback STANDARD_ALIASES must map gate_trigger → command.
    expect(resolveAlias("gate_trigger", "gate")).toBe("command");
    expect(resolveAlias("R1", "gate")).toBe("command");
  });

  it("auto binding (with category) also resolves to the command alias", () => {
    expect(resolveAlias("gate_trigger", "gate", { gate_trigger: "command" }, "gate_trigger")).toBe(
      "command",
    );
  });

  it("ignores unrelated orders", () => {
    expect(isRelevantOrder("position", "gate")).toBe(false);
    expect(isRelevantOrder("color", "gate")).toBe(false);
  });
});

// Issue #932 — every surface finds its power/command control by order alias.
// Each row pins the alias a type's surfaces read against the category a
// plugin declares, so a global remap cannot silently strip a control again
// (it did twice: thermostat in spec 176, media_player here).
describe("order aliases the surfaces read (issue #932)", () => {
  // Through the real global map, with device keys that differ from the
  // alias, so a change to ORDER_CATEGORY_ALIASES that strips a control fails
  // here rather than on a freshly bound device.
  it.each([
    // [equipment type, device key, order category, alias read by the surfaces]
    ["media_player", "switch", "toggle_power", "state"], // MediaPlayerPanel, widget
    ["thermostat", "onoff", "toggle_power", "power"], // ThermostatCard, EquipmentWidget, detail sheet
    ["gate", "relay_1", "toggle_power", "command"], // GateControl
    ["gate", "relay_1", "toggle_power", "command"],
    ["light_onoff", "relay_1", "toggle_power", "state"], // LightControl
    ["light_dimmable", "level", "set_brightness", "brightness"],
    ["shutter", "motor", "shutter_move", "state"],
  ])("%s: a %s order declared %s resolves to %s", (type, key, category, alias) => {
    expect(resolveAlias(key, type, ORDER_CATEGORY_ALIASES, category)).toBe(alias);
  });
});

describe("water_heater equipment type (spec 135)", () => {
  it("on/off relay state is relevant, so is optional temperature/power/energy", () => {
    expect(isRelevantData("on_off_state", "water_heater")).toBe(true);
    expect(isRelevantData("temperature", "water_heater")).toBe(true);
    expect(isRelevantData("power", "water_heater")).toBe(true);
    expect(isRelevantData("energy", "water_heater")).toBe(true);
    expect(isRelevantOrder("state", "water_heater")).toBe(true);
  });

  it("aliases a temperature reading to water_temperature (kept out of zone avg)", () => {
    // The zone aggregator only folds category=temperature bindings with alias
    // exactly "temperature" into the room average — a water heater's water
    // temperature must land on `water_temperature` instead. The per-type rule
    // applies whether or not a category map is passed (manual add path).
    expect(resolveAlias("temperature", "water_heater", undefined, "temperature")).toBe(
      "water_temperature",
    );
    // A different probe key resolves the same, driven by the category.
    expect(resolveAlias("temperature_2", "water_heater", undefined, "temperature")).toBe(
      "water_temperature",
    );
  });

  it("does not touch a temperature on other types", () => {
    expect(resolveAlias("temperature", "sensor", undefined, "temperature")).toBe("temperature");
  });
});

// Spec 133 — camera equipment. Auto-binding is a deliberate SUBSET of what
// the device may expose: snapshot/stream/monitoring auto-bind, light_mode/
// siren/detection are opt-in only (privacy/bandwidth). Order relevance is
// category-driven (isRelevantOrder's 3rd arg), not key-driven, because a
// vendor plugin's raw order key names aren't standardised.
describe("camera equipment type relevance (spec 133 default auto-binding split)", () => {
  it("auto-binds snapshot, stream and monitoring data", () => {
    expect(isRelevantData("camera_snapshot_url", "camera")).toBe(true);
    expect(isRelevantData("camera_stream_url", "camera")).toBe(true);
    expect(isRelevantData("camera_monitoring", "camera")).toBe(true);
  });

  it("does NOT auto-bind light_mode or detection data — opt-in only", () => {
    expect(isRelevantData("camera_light_mode", "camera")).toBe(false);
    expect(isRelevantData("camera_detection", "camera")).toBe(false);
  });

  it("auto-binds the set_camera_monitoring order by category, regardless of the plugin's raw key name", () => {
    expect(isRelevantOrder("any_vendor_key", "camera", "set_camera_monitoring")).toBe(true);
  });

  it("does NOT auto-bind set_camera_light_mode or trigger_camera_siren orders — opt-in only", () => {
    expect(isRelevantOrder("any_vendor_key", "camera", "set_camera_light_mode")).toBe(false);
    expect(isRelevantOrder("any_vendor_key", "camera", "trigger_camera_siren")).toBe(false);
  });

  it("auto-binds the moves and the saved positions (spec 261)", () => {
    for (const category of [
      "move_camera",
      "go_to_camera_preset",
      "save_camera_preset",
      "delete_camera_preset",
      "set_camera_detection_enabled",
    ] as const) {
      expect(isRelevantOrder("any_vendor_key", "camera", category)).toBe(true);
    }
    expect(isRelevantData("camera_presets", "camera")).toBe(true);
    expect(isRelevantData("camera_detection_enabled", "camera")).toBe(true);
  });

  it("binds move_camera on a camera only", () => {
    expect(isRelevantOrder("any_vendor_key", "light_onoff", "move_camera")).toBe(false);
  });

  it("without a category, falls back to the (empty) key whitelist — no accidental auto-bind", () => {
    expect(isRelevantOrder("monitoring", "camera")).toBe(false);
  });
});

// ============================================================
// Issue #707 — binding plan and missing bindings
// ============================================================

describe("computeBindingPlan: home battery (spec 258)", () => {
  const device = (id: string, ...points: [key: string, category: string][]) =>
    ({
      id,
      name: id,
      data: points.map(([key, category]) => ({
        id: `${id}.${key}`,
        key,
        category,
        type: "number",
      })),
      orders: [{ id: `${id}.o`, key: "limit", type: "number" }],
    }) as unknown as DeviceWithDetails;
  const plan = (...devices: DeviceWithDetails[]) =>
    computeBindingPlan(devices, "home_battery", { candidateByDevice: { clamp: "power_b" } }).map(
      (p) => [p.sourceId, p.alias],
    );
  const clamp = device("clamp", ["power_a", "power"], ["power_b", "power"], ["energy", "energy"]);

  it("reads the chosen channel of the meter, and the level of the maker's device", () => {
    const maker = device("maker", ["soc", "home_battery_level"], ["cycles", "generic"]);
    expect(plan(maker, clamp)).toEqual([
      ["maker.soc", "battery_level"],
      ["maker.cycles", "cycles"],
      ["clamp.power_b", "battery_power"],
    ]);
  });

  it("reads one power when both give one: the meter's", () => {
    const maker = device("maker", ["p", "battery_power"], ["soc", "home_battery_level"]);
    expect(plan(maker, clamp)).toEqual([
      ["maker.soc", "battery_level"],
      ["clamp.power_b", "battery_power"],
    ]);
    expect(plan(maker)).toContainEqual(["maker.p", "battery_power"]);
  });

  it("binds the contract first, over a maker's key named like it", () => {
    const maker = device("m", ["battery_power", "generic"], ["p", "battery_power"]);
    expect(plan(maker)[0]).toEqual(["m.p", "battery_power"]);
  });
});

describe("computeBindingPlan — door (spec 190)", () => {
  it("binds the door's end-state word under `state`, whatever its key", () => {
    const coop = {
      id: "coop",
      name: "Coop",
      data: [
        {
          id: "d1",
          key: "door",
          category: "generic",
          type: "enum",
          enumValues: ["OPEN", "CLOSED", "OPENING", "CLOSING", "FAULT"],
        },
      ],
      orders: [
        {
          id: "o1",
          key: "cmd",
          category: "shutter_move",
          type: "enum",
          enumValues: ["OPEN", "CLOSE", "STOP"],
        },
      ],
    } as unknown as DeviceWithDetails;
    const plan = computeBindingPlan([coop], "door");
    expect(plan.map((p) => [p.kind, p.key, p.alias])).toEqual([
      ["data", "door", "state"],
      ["order", "cmd", "state"],
    ]);
  });
});

describe("computeBindingPlan — window (spec 257)", () => {
  it("binds a window like a door: position, move, position order and its word", () => {
    const velux = {
      id: "velux",
      name: "Velux",
      data: [
        { id: "d1", key: "position", category: "shutter_position", type: "number" },
        {
          id: "d2",
          key: "status",
          category: "generic",
          type: "enum",
          enumValues: ["OPEN", "CLOSED", "OPENING", "CLOSING", "FAULT"],
        },
      ],
      orders: [
        {
          id: "o1",
          key: "move",
          category: "shutter_move",
          type: "enum",
          enumValues: ["OPEN", "CLOSE", "STOP"],
        },
        { id: "o2", key: "set_position", category: "set_shutter_position", type: "number" },
      ],
    } as unknown as DeviceWithDetails;
    const asWindow = computeBindingPlan([velux], "window").map((p) => [p.kind, p.key, p.alias]);
    const asDoor = computeBindingPlan([velux], "door").map((p) => [p.kind, p.key, p.alias]);
    expect(asWindow).toEqual(asDoor);
    expect(asWindow).toContainEqual(["data", "status", "state"]);
  });
});

describe("computeBindingPlan", () => {
  const weatherDevice = {
    id: "dev-1",
    name: "Weather Forecast",
    data: [
      { id: "d1", key: "temp_now", category: "temperature_outdoor", type: "number" },
      { id: "d2", key: "humidity_now", category: "humidity_outdoor", type: "number" },
      { id: "d3", key: "j1_temp_max", category: "temperature_outdoor", type: "number" },
    ],
    orders: [],
  } as unknown as DeviceWithDetails;

  it("plans a binding per relevant data point without writing anything", () => {
    const plan = computeBindingPlan([weatherDevice], "weather");

    expect(plan.map((p) => p.key)).toEqual(["temp_now", "humidity_now", "j1_temp_max"]);
    expect(plan.every((p) => p.kind === "data")).toBe(true);
    expect(plan[0].deviceName).toBe("Weather Forecast");
  });

  it("marks which planned bindings would be recorded in history", () => {
    const plan = computeBindingPlan([weatherDevice], "weather");
    const byKey = Object.fromEntries(plan.map((p) => [p.key, p.historized]));

    expect(byKey.temp_now).toBe(true);
    // Forecast jX_* bindings are deliberately never historized, so the owner is
    // not told that adding a 5-day forecast starts five new series.
    expect(byKey.j1_temp_max).toBe(false);
  });

  it("does not collide with aliases the equipment already uses", () => {
    // The unique constraint is (equipment_id, alias): a new key whose natural
    // alias is taken has to be offered under a free one, not fail on insert.
    const plan = computeBindingPlan([weatherDevice], "weather", {
      usedDataAliases: ["temp_now"],
    });

    expect(plan.find((p) => p.key === "temp_now")?.alias).toBe("temp_now_2");
  });
});

describe("computeMissingBindings", () => {
  const device = {
    id: "dev-1",
    name: "Weather Forecast",
    data: [
      { id: "d1", key: "temp_now", category: "temperature_outdoor", type: "number" },
      { id: "d2", key: "humidity_now", category: "humidity_outdoor", type: "number" },
    ],
    orders: [],
  } as unknown as DeviceWithDetails;

  const bound = (deviceDataId: string, alias: string) =>
    ({
      id: `b-${deviceDataId}`,
      equipmentId: "eq-1",
      deviceDataId,
      alias,
      deviceId: "dev-1",
    }) as unknown as DataBindingWithValue;

  it("returns only what the equipment is not bound to yet", () => {
    const missing = computeMissingBindings([device], "weather", [bound("d1", "temp_now")], []);

    expect(missing.map((m) => m.key)).toEqual(["humidity_now"]);
  });

  it("returns nothing when every published point is already bound", () => {
    const missing = computeMissingBindings(
      [device],
      "weather",
      [bound("d1", "temp_now"), bound("d2", "humidity_now")],
      [],
    );

    expect(missing).toEqual([]);
  });

  it("matches on the device data id, not the alias the owner chose", () => {
    // Renaming a binding must not make its own data point look unbound and get
    // offered a second time under its raw key.
    const missing = computeMissingBindings(
      [device],
      "weather",
      [bound("d1", "outside"), bound("d2", "humidity_now")],
      [],
    );

    expect(missing).toEqual([]);
  });

  it("offers a free alias when the natural one is taken by another binding", () => {
    const missing = computeMissingBindings([device], "weather", [bound("d1", "humidity_now")], []);

    expect(missing).toHaveLength(1);
    expect(missing[0].key).toBe("humidity_now");
    expect(missing[0].alias).toBe("humidity_now_2");
  });
});

describe("computeMissingBindings on a multi-channel device", () => {
  // A 2-relay Tasmota. An equipment binds ONE channel; which one is recorded
  // nowhere but in its own bindings.
  const twoRelays = {
    id: "dev-1",
    name: "Tasmota 2CH",
    data: [
      {
        id: "d1",
        key: "power1",
        category: "on_off_state",
        type: "enum",
        enumValues: ["ON", "OFF"],
      },
      {
        id: "d2",
        key: "power2",
        category: "on_off_state",
        type: "enum",
        enumValues: ["ON", "OFF"],
      },
    ],
    orders: [
      {
        id: "o1",
        key: "power1",
        category: "toggle_power",
        type: "enum",
        enumValues: ["ON", "OFF"],
      },
      {
        id: "o2",
        key: "power2",
        category: "toggle_power",
        type: "enum",
        enumValues: ["ON", "OFF"],
      },
    ],
  } as unknown as DeviceWithDetails;

  const dataBinding = (deviceDataId: string, key: string, alias: string) =>
    ({
      id: `b-${deviceDataId}`,
      equipmentId: "eq-1",
      deviceDataId,
      alias,
      deviceId: "dev-1",
      key,
    }) as unknown as DataBindingWithValue;

  const orderBinding = (deviceOrderId: string, key: string, alias: string) =>
    ({
      id: `ob-${deviceOrderId}`,
      equipmentId: "eq-1",
      deviceOrderId,
      alias,
      deviceId: "dev-1",
      key,
    }) as unknown as OrderBindingWithDetails;

  it("offers nothing when the equipment already owns its whole channel", () => {
    // Bound to channel 2. Planning with the default first candidate would offer
    // channel 1's state and command: a foreign relay on this equipment, and a
    // prompt that could never be cleared.
    const missing = computeMissingBindings(
      [twoRelays],
      "switch",
      [dataBinding("d2", "power2", "state")],
      [orderBinding("o2", "power2", "state")],
    );

    expect(missing).toEqual([]);
  });

  it("offers the rest of the owned channel, never the other one", () => {
    // Bound to channel 2's command only: its state is genuinely missing.
    const missing = computeMissingBindings(
      [twoRelays],
      "switch",
      [],
      [orderBinding("o2", "power2", "state")],
    );

    expect(missing.map((m) => m.key)).toEqual(["power2"]);
    expect(missing[0].kind).toBe("data");
  });

  it("leaves a device alone when no candidate matches what is bound", () => {
    const missing = computeMissingBindings([twoRelays], "switch", [], []);

    expect(missing).toEqual([]);
  });
});

describe("computeMissingBindings alias allocation", () => {
  it("does not let an already-bound point consume the alias a new one needs", () => {
    // The bound temperature was renamed, so "temperature" is free. If the plan
    // allocated an alias for it before filtering it out, the new sensor would
    // be offered "temperature_2" for no reason the owner can see.
    const devices = [
      {
        id: "dev-a",
        name: "Salon",
        data: [{ id: "d1", key: "temperature", category: "temperature", type: "number" }],
        orders: [],
      },
      {
        id: "dev-b",
        name: "Salon bis",
        data: [{ id: "d2", key: "temperature", category: "temperature", type: "number" }],
        orders: [],
      },
    ] as unknown as DeviceWithDetails[];

    const missing = computeMissingBindings(
      devices,
      "sensor",
      [
        {
          id: "b-1",
          equipmentId: "eq-1",
          deviceDataId: "d1",
          alias: "salon_temp",
          deviceId: "dev-a",
          key: "temperature",
        } as unknown as DataBindingWithValue,
      ],
      [],
    );

    expect(missing).toHaveLength(1);
    expect(missing[0].alias).toBe("temperature");
  });
});

describe("thermostat power aliasing (PAC on/off follow-up to #901)", () => {
  it("aliases the device's on/off reading under the shared state alias", () => {
    expect(resolveAlias("power", "thermostat", undefined, "on_off_state")).toBe("state");
  });

  it("keeps a wattage reading on the power alias (metering convention)", () => {
    expect(resolveAlias("power", "thermostat", undefined, "power")).toBe("power");
  });

  it("pins the outdoor probe to outsideTemperature whatever the plugin calls the key", () => {
    // Every thermostat surface reads alias `outsideTemperature`; without the
    // per-type override a foreign key would bind under its raw name and the
    // value would be bound, historized and invisible.
    expect(resolveAlias("outdoor_temp", "thermostat", undefined, "temperature_outdoor")).toBe(
      "outsideTemperature",
    );
  });

  it("keeps the toggle_power order on the power alias ThermostatCard drives", () => {
    // The global ORDER_CATEGORY_ALIASES maps toggle_power → state, which no
    // thermostat surface reads; the per-type override must win.
    expect(resolveAlias("power", "thermostat", undefined, "toggle_power")).toBe("power");
  });

  const panasonicLike = {
    id: "dev-pac",
    name: "PAC",
    data: [
      { id: "d1", key: "power", category: "on_off_state", type: "boolean" },
      { id: "d2", key: "targetTemperature", category: "setpoint", type: "number" },
      { id: "d3", key: "insideTemperature", category: "temperature", type: "number" },
      { id: "d4", key: "outsideTemperature", category: "temperature_outdoor", type: "number" },
      { id: "d5", key: "operationMode", category: "generic", type: "enum" },
    ],
    orders: [
      { id: "o1", key: "power", category: "toggle_power", type: "boolean" },
      { id: "o2", key: "targetTemperature", category: "set_setpoint", type: "number" },
    ],
  } as unknown as DeviceWithDetails;

  it("plans the full spec 077 surface for a cloud thermostat", () => {
    const plan = computeBindingPlan([panasonicLike], "thermostat");
    const dataAliases = Object.fromEntries(
      plan.filter((p) => p.kind === "data").map((p) => [p.key, p.alias]),
    );
    const orderAliases = Object.fromEntries(
      plan.filter((p) => p.kind === "order").map((p) => [p.key, p.alias]),
    );

    expect(dataAliases.power).toBe("state");
    expect(dataAliases.targetTemperature).toBe("setpoint");
    expect(dataAliases.insideTemperature).toBe("temperature");
    expect(dataAliases.outsideTemperature).toBe("outsideTemperature");
    expect(orderAliases.power).toBe("power");
    expect(orderAliases.targetTemperature).toBe("setpoint");
  });

  it("offers the unbound boolean as state on a submetered thermostat", () => {
    // The PAC scenario: the `power` alias is a clamp wattage on another
    // device, and the Panasonic's own boolean was left unbound. It must be
    // offered under state — not power_2, which nothing would read.
    const missing = computeMissingBindings(
      [panasonicLike],
      "thermostat",
      [
        {
          id: "b-1",
          equipmentId: "eq-1",
          deviceDataId: "dd-clamp",
          alias: "power",
          deviceId: "dev-clamp",
          key: "power",
        } as unknown as DataBindingWithValue,
        {
          id: "b-2",
          equipmentId: "eq-1",
          deviceDataId: "d2",
          alias: "setpoint",
          deviceId: "dev-pac",
          key: "targetTemperature",
        } as unknown as DataBindingWithValue,
      ],
      [],
    );

    const powerRow = missing.find((m) => m.key === "power" && m.kind === "data");
    expect(powerRow?.alias).toBe("state");
  });
});

describe("thermostat contract (spec 177) — the core is category-driven, the rest binds as extras", () => {
  // A vendor Sowel has never met. Nothing here is a Panasonic or MCZ key; the
  // core reaches its canonical aliases through the spec 077 / 177 categories
  // alone, and the vendor extras (`swing`) bind under their own key.
  const unknownVendor = {
    id: "dev-x",
    name: "Brand X",
    data: [
      { id: "d1", key: "room_temp", category: "temperature", type: "number" },
      { id: "d2", key: "target", category: "setpoint", type: "number" },
      { id: "d3", key: "on", category: "on_off_state", type: "boolean" },
      { id: "d4", key: "mode", category: "operation_mode", type: "enum" },
      { id: "d5", key: "swing", category: "generic", type: "enum" },
    ],
    orders: [
      { id: "o1", key: "on", category: "toggle_power", type: "boolean" },
      { id: "o2", key: "target", category: "set_setpoint", type: "number" },
      { id: "o3", key: "mode", category: "set_operation_mode", type: "enum" },
      { id: "o4", key: "swing", type: "enum" },
    ],
  } as unknown as DeviceWithDetails;

  it("binds an unknown vendor's core under the canonical aliases and its extras under their keys", () => {
    const plan = computeBindingPlan([unknownVendor], "thermostat");
    const data = Object.fromEntries(
      plan.filter((p) => p.kind === "data").map((p) => [p.key, p.alias]),
    );
    const orders = Object.fromEntries(
      plan.filter((p) => p.kind === "order").map((p) => [p.key, p.alias]),
    );

    expect(data).toEqual({
      room_temp: "temperature",
      target: "setpoint",
      on: "state",
      mode: "operationMode",
      swing: "swing",
    });
    // Before spec 177 the order list was the Panasonic/MCZ key list: `on`,
    // `target`, `mode` and `swing` were all dropped and the equipment had no
    // control at all.
    expect(orders).toEqual({
      on: "power",
      target: "setpoint",
      mode: "operationMode",
      swing: "swing",
    });
  });

  it("still binds the Panasonic extras, now as extras rather than as the type", () => {
    const panasonic = {
      id: "dev-pac",
      name: "PAC",
      data: [{ id: "d1", key: "targetTemperature", category: "setpoint", type: "number" }],
      orders: [
        { id: "o1", key: "targetTemperature", category: "set_setpoint", type: "number" },
        { id: "o2", key: "fanSpeed", type: "enum" },
        { id: "o3", key: "nanoe", type: "enum" },
      ],
    } as unknown as DeviceWithDetails;
    const orders = computeBindingPlan([panasonic], "thermostat")
      .filter((p) => p.kind === "order")
      .map((p) => p.alias);
    expect(orders).toEqual(["setpoint", "fanSpeed", "nanoe"]);
  });

  it("resolves the operating mode from its category on a thermostat", () => {
    expect(resolveAlias("mode", "thermostat", undefined, "operation_mode")).toBe("operationMode");
    expect(resolveAlias("mode", "thermostat", undefined, "set_operation_mode")).toBe(
      "operationMode",
    );
  });

  it("scopes the room-temperature rule to thermostats", () => {
    expect(resolveAlias("room_temp", "thermostat", undefined, "temperature")).toBe("temperature");
    expect(resolveAlias("room_temp", "sensor", undefined, "temperature")).toBe("room_temp");
  });

  it("binds every order on a thermostat and only the whitelist elsewhere", () => {
    expect(isRelevantOrder("nanoe", "thermostat")).toBe(true);
    expect(isRelevantOrder("anything_at_all", "thermostat")).toBe(true);
    expect(isRelevantOrder("nanoe", "light_onoff")).toBe(false);
  });
});

// Spec 182 — the EV charger contract: every core point binds under its
// contract alias from its CATEGORY, whatever the plugin calls the key.
describe("ev_charger auto-binding (spec 182)", () => {
  const tuyaV2 = {
    id: "dev-ev",
    name: "dé EV Charger",
    data: [
      { id: "d1", key: "charge", category: "appliance_state", type: "boolean" },
      { id: "d2", key: "vehicleState", category: "ev_vehicle_state", type: "enum" },
      { id: "d3", key: "power", category: "power", type: "number" },
      { id: "d4", key: "energy", category: "energy", type: "number" },
      { id: "d5", key: "currentSetpoint", category: "ev_charge_current", type: "number" },
      { id: "d6", key: "sessionEnergy", category: "ev_session_energy", type: "number" },
      { id: "d7", key: "current", category: "current", type: "number" },
      { id: "d8", key: "voltage", category: "voltage", type: "number" },
      { id: "d9", key: "temperature", category: "temperature_device", type: "number" },
      { id: "d10", key: "status", category: "generic", type: "enum" },
      { id: "d11", key: "lastSessionEnergy", category: "generic", type: "number" },
    ],
    orders: [
      { id: "o1", key: "charge", category: "toggle_power", type: "boolean" },
      {
        id: "o2",
        key: "current",
        category: "set_ev_charge_current",
        type: "number",
        min: 6,
        max: 16,
      },
      { id: "o3", key: "plugInAction", type: "enum" },
    ],
  } as unknown as DeviceWithDetails;

  it("binds the contract aliases from the categories, extras under their keys", () => {
    const plan = computeBindingPlan([tuyaV2], "ev_charger");
    const data = Object.fromEntries(
      plan.filter((p) => p.kind === "data").map((p) => [p.key, p.alias]),
    );
    const orders = Object.fromEntries(
      plan.filter((p) => p.kind === "order").map((p) => [p.key, p.alias]),
    );
    expect(data).toEqual({
      charge: "state",
      vehicleState: "vehicle",
      power: "power",
      energy: "energy",
      currentSetpoint: "charge_current",
      sessionEnergy: "session_energy",
      current: "current",
      voltage: "voltage",
      temperature: "charger_temperature",
      status: "status",
      lastSessionEnergy: "lastSessionEnergy",
    });
    // Start/stop and the current by category; configuration orders are opt-in.
    expect(orders).toEqual({ charge: "state", current: "charge_current" });
  });

  it("leaves a v0.1.0-style device's generic points as extras", () => {
    const v1 = {
      id: "dev-ev1",
      name: "Charger",
      data: [
        { id: "d1", key: "vehicle", category: "generic", type: "enum" },
        { id: "d2", key: "currentSetpoint", category: "generic", type: "number" },
      ],
      orders: [{ id: "o1", key: "current", type: "number" }],
    } as unknown as DeviceWithDetails;
    const plan = computeBindingPlan([v1], "ev_charger");
    expect(plan.map((p) => `${p.kind}:${p.key}→${p.alias}`)).toEqual([
      "data:vehicle→vehicle",
      "data:currentSetpoint→currentSetpoint",
    ]);
  });

  it("gives the contract point its alias even when a vendor key equal to it comes first", () => {
    const device = {
      id: "dev-ev2",
      name: "Charger",
      data: [
        { id: "d1", key: "vehicle", category: "generic", type: "text" },
        { id: "d2", key: "vehicleState", category: "ev_vehicle_state", type: "enum" },
      ],
      orders: [],
    } as unknown as DeviceWithDetails;
    const plan = computeBindingPlan([device], "ev_charger");
    const byKey = Object.fromEntries(plan.map((p) => [p.key, p.alias]));
    expect(byKey).toEqual({ vehicleState: "vehicle", vehicle: "vehicle_2" });
  });

  it("does not change the other types' aliases", () => {
    expect(resolveAlias("temperature", "water_heater", undefined, "temperature")).toBe(
      "water_temperature",
    );
    expect(resolveAlias("power", "thermostat", ORDER_CATEGORY_ALIASES, "toggle_power")).toBe(
      "power",
    );
    expect(resolveAlias("relay_1", "gate", ORDER_CATEGORY_ALIASES, "toggle_power")).toBe("command");
  });
});

// Spec 183 — the electric vehicle contract binds from categories, contract first.
describe("electric_vehicle auto-binding (spec 183)", () => {
  const renault = {
    id: "dev-car",
    name: "Rafale",
    data: [
      { id: "d0", key: "range", category: "generic", type: "number" },
      { id: "d1", key: "batteryLevel", category: "ev_battery_level", type: "number" },
      { id: "d2", key: "batteryAutonomy", category: "ev_range", type: "number" },
      { id: "d3", key: "plugStatus", category: "ev_plugged", type: "boolean" },
      { id: "d4", key: "chargingStatus", category: "ev_charging_state", type: "enum" },
      { id: "d5", key: "timestamp", category: "ev_reported_at", type: "text" },
      { id: "d6", key: "fuelAutonomy", category: "generic", type: "number" },
    ],
    orders: [
      { id: "o1", key: "lights", category: "ev_wake", type: "boolean" },
      { id: "o5", key: "readNow", category: "ev_refresh", type: "boolean" },
      { id: "o4", key: "chargeStart", category: "ev_charge_start", type: "boolean" },
      {
        id: "o2",
        key: "socTarget",
        category: "set_ev_charge_limit",
        type: "number",
        min: 50,
        max: 100,
      },
      { id: "o3", key: "horn", type: "boolean" },
    ],
  } as unknown as DeviceWithDetails;

  it("binds the contract aliases, contract first, extras under their keys", () => {
    const plan = computeBindingPlan([renault], "electric_vehicle");
    const data = Object.fromEntries(
      plan.filter((p) => p.kind === "data").map((p) => [p.key, p.alias]),
    );
    const orders = Object.fromEntries(
      plan.filter((p) => p.kind === "order").map((p) => [p.key, p.alias]),
    );
    expect(data).toEqual({
      batteryLevel: "battery_level",
      batteryAutonomy: "range",
      plugStatus: "plugged",
      chargingStatus: "charging_state",
      timestamp: "reported_at",
      range: "range_2",
      fuelAutonomy: "fuelAutonomy",
    });
    // The horn is not part of the contract: opt-in.
    expect(orders).toEqual({
      lights: "wake",
      readNow: "refresh",
      chargeStart: "charge_start",
      socTarget: "charge_limit",
    });
  });

  it("leaves the EV charger plan unchanged", () => {
    expect(resolveAlias("charge", "ev_charger", ORDER_CATEGORY_ALIASES, "toggle_power")).toBe(
      "state",
    );
  });
});

describe("heater bindings (spec 217)", () => {
  const module = {
    id: "dev-1",
    name: "Module",
    data: [
      { id: "d1", key: "state", category: "on_off_state", type: "boolean" },
      { id: "d2", key: "power", category: "power", type: "number" },
      { id: "d3", key: "order_wire", category: "pilot_wire_mode", type: "enum" },
      { id: "d4", key: "power_on_behavior", category: "generic", type: "enum" },
    ],
    orders: [
      { id: "o1", key: "state", category: "toggle_power", type: "boolean" },
      { id: "o2", key: "order_wire", category: "set_pilot_wire_mode", type: "enum" },
    ],
  } as unknown as DeviceWithDetails;
  const expected = [
    ["data", "order_wire", "pilot_wire_mode"],
    ["data", "power", "power"],
    ["order", "order_wire", "pilot_wire_mode"],
  ];

  it("plans the mode under its alias and the metering, not the state", () => {
    const plan = computeBindingPlan([module], "heater");
    expect(plan.map((p) => [p.kind, p.key, p.alias])).toEqual(expected);
  });

  it("offers the same points as missing on an existing heater", () => {
    const missing = computeMissingBindings([module], "heater", [], []);
    expect(missing.map((p) => [p.kind, p.key, p.alias])).toEqual(expected);
  });

  it("leaves a relay heater as before", () => {
    const relay = {
      ...module,
      data: module.data.filter((d) => d.key !== "order_wire"),
      orders: module.orders.filter((o) => o.key !== "order_wire"),
    } as DeviceWithDetails;
    const plan = computeBindingPlan([relay], "heater");
    expect(plan.map((p) => [p.kind, p.key, p.alias])).toEqual([
      ["data", "state", "state"],
      ["data", "power_on_behavior", "power_on_behavior"],
      ["order", "state", "state"],
    ]);
  });
});

describe("motion sensor sensitivity (spec 234)", () => {
  const pir = {
    id: "dev-1",
    name: "Tuya_PIR_07",
    data: [
      { id: "d1", key: "occupancy", category: "motion", type: "boolean" },
      { id: "d2", key: "battery", category: "battery", type: "number" },
      { id: "d3", key: "sensitivity", category: "motion_sensitivity", type: "enum" },
      { id: "d4", key: "linkquality", category: "generic", type: "number" },
    ],
    orders: [
      { id: "o1", key: "sensitivity", category: "set_motion_sensitivity", type: "enum" },
      { id: "o2", key: "keep_time", type: "enum" },
    ],
  } as unknown as DeviceWithDetails;

  it("plans the sensitivity data and order under `sensitivity`, data not historized", () => {
    const plan = computeBindingPlan([pir], "sensor");
    const sens = plan.filter((p) => p.key === "sensitivity");
    expect(sens.map((p) => [p.kind, p.alias, p.historized])).toEqual([
      ["data", "sensitivity", false],
      ["order", "sensitivity", false],
    ]);
    expect(plan.some((p) => p.key === "keep_time")).toBe(false);
  });

  it("offers them as missing on a PIR bound before the categories existed", () => {
    const bound = (deviceDataId: string, alias: string) =>
      ({
        id: `b-${deviceDataId}`,
        deviceDataId,
        alias,
        deviceId: "dev-1",
      }) as unknown as DataBindingWithValue;
    const missing = computeMissingBindings(
      [pir],
      "sensor",
      [bound("d1", "occupancy"), bound("d2", "battery")],
      [],
    );
    expect(missing.map((p) => [p.kind, p.key])).toEqual([
      ["data", "sensitivity"],
      ["order", "sensitivity"],
    ]);
  });

  it("leaves an uncategorised sensitivity order alone (older plugin)", () => {
    const old = {
      ...pir,
      data: pir.data.map((d) => (d.key === "sensitivity" ? { ...d, category: "generic" } : d)),
      orders: pir.orders.map((o) => ({ ...o, category: undefined })),
    } as DeviceWithDetails;
    const plan = computeBindingPlan([old], "sensor");
    expect(plan.some((p) => p.key === "sensitivity")).toBe(false);
  });
});

describe("computeBindingPlan — washing machine (spec 246)", () => {
  const device = (data: [string, string, string][], orders: object[] = []) =>
    ({
      id: "dev",
      name: "Machine",
      data: data.map(([key, category, type]) => ({ id: key, key, category, type })),
      orders,
    }) as unknown as DeviceWithDetails;
  const plan = (d: DeviceWithDetails, type = "washing_machine") =>
    computeBindingPlan([d], type).map((p) => `${p.kind}:${p.key}=${p.alias}`);

  it("binds the contract by category and the maker's points under their own name", () => {
    const miele = device([
      ["state", "generic", "text"],
      ["status", "appliance_state", "enum"],
      ["programPhase", "cycle_phase", "enum"],
      ["left", "cycle_remaining_time", "number"],
      ["detergent_level_1", "generic", "number"],
      ["firmware", "firmware_version", "text"],
    ]);
    for (const type of ["washing_machine", "appliance"]) {
      expect(plan(miele, type)).toEqual([
        "data:status=state",
        "data:programPhase=phase",
        "data:left=remaining_time",
        "data:state=state_2",
        "data:detergent_level_1=detergent_level_1",
      ]);
    }
  });

  it("binds what a plug measures, and nothing that could cut the machine", () => {
    const plug = device(
      [
        ["state", "on_off_state", "boolean"],
        ["power", "power", "number"],
        ["energy", "energy", "number"],
      ],
      [{ id: "o", key: "state", type: "boolean", category: "toggle_power" }],
    );
    for (const type of ["washing_machine", "appliance"]) {
      expect(plan(plug, type)).toEqual(["data:power=power", "data:energy=energy"]);
    }
  });

  it("reads the machine's on/off, not the relay of the plug beside it (spec 264)", () => {
    const own = {
      washing_machine: ["phase", "cycle_phase", "enum"],
      thermostat: ["target", "setpoint", "number"],
      media_player: ["level", "media_volume", "number"],
    };
    const plug = {
      ...device([
        ["relay", "on_off_state", "boolean"],
        ["w", "power", "number"],
      ]),
      id: "plug",
    };
    for (const [type, point] of Object.entries(own)) {
      const machine = device([["onoff", "on_off_state", "boolean"], point]);
      for (const devices of [
        [plug, machine],
        [machine, plug],
      ]) {
        const keys = computeBindingPlan(devices, type).map((p) => p.key);
        expect(keys.sort(), type).toEqual([point[0], "onoff", "w"].sort());
        // Nor is it offered later as something missing.
        const missing = computeMissingBindings(devices, type, [], []).map((p) => p.key);
        expect(missing, type).not.toContain("relay");
      }
    }
  });

  it("an air conditioner's `power` is its own, not the plug's beside it (spec 264)", () => {
    const toggle = (key: string) => ({ id: key, key, category: "toggle_power", type: "boolean" });
    const pac = {
      ...device([["target", "setpoint", "number"]], [toggle("onoff")]),
      id: "pac",
    };
    const plug = {
      ...device([["w", "power", "number"]], [toggle("relay")]),
      id: "plug",
    };
    for (const devices of [
      [plug, pac],
      [pac, plug],
    ]) {
      const orders = computeBindingPlan(devices, "thermostat").filter((p) => p.kind === "order");
      expect(orders.map((p) => `${p.key}=${p.alias}`).sort()).toEqual([
        "onoff=power",
        "relay=state",
      ]);
    }
  });

  it("does not let an on/off reading take the alias of the watts", () => {
    const washer = device([
      ["power", "on_off_state", "boolean"],
      ["state", "appliance_state", "enum"],
    ]);
    expect(plan(washer)).toEqual(["data:power=on", "data:state=state"]);
  });
});

describe("computeBindingPlan — media player (spec 256)", () => {
  const point = ([key, category, type]: string[]) => ({
    id: `${type}:${key}`,
    key,
    category,
    type,
  });
  const device = (id: string, data: string[][], orders: string[][]) =>
    ({
      id,
      name: id,
      data: data.map(point),
      orders: orders.map(point),
    }) as unknown as DeviceWithDetails;
  const tv = device(
    "tv",
    [
      ["onoff", "on_off_state", "boolean"],
      ["source", "media_input", "enum"],
      ["level", "media_volume", "number"],
      ["muted", "media_mute", "boolean"],
      ["tuner", "media_channel", "text"],
      ["model", "generic", "text"],
    ],
    [
      ["switch", "toggle_power", "boolean"],
      ["launch", "set_input", "enum"],
      ["setLevel", "set_volume", "number"],
      ["muting", "toggle_mute", "boolean"],
      ["button", "media_key", "enum"],
    ],
  );
  const plug = device(
    "plug",
    [
      ["state", "on_off_state", "boolean"],
      ["watts", "power", "number"],
    ],
    [["relay", "toggle_power", "boolean"]],
  );
  const plan = (...devices: DeviceWithDetails[]) =>
    computeBindingPlan(devices, "media_player").map((p) => `${p.kind}:${p.key}=${p.alias}`);

  it("binds every point by category", () => {
    expect(plan(tv)).toEqual([
      "data:onoff=state",
      "data:source=input_source",
      "data:level=volume",
      "data:muted=mute",
      "data:tuner=channel",
      "data:model=model",
      "order:switch=state",
      "order:launch=input_source",
      "order:setLevel=volume",
      "order:muting=mute",
      "order:button=key",
    ]);
  });

  it("binds a plug beside it like any device: its command never takes `state`", () => {
    for (const devices of [
      [plug, tv],
      [tv, plug],
    ]) {
      const bound = plan(...devices).filter((p) => /=(power|state(_2)?)$/.test(p));
      expect(bound.sort()).toEqual([
        "data:onoff=state",
        "data:watts=power",
        "order:relay=state_2",
        "order:switch=state",
      ]);
    }
  });

  it("offers the plug's command as `state_2` on a TV whose own order is `power`", () => {
    const missing = computeMissingBindings([plug, tv], "media_player", [], [
      { deviceOrderId: "boolean:switch", alias: "power", deviceId: "tv" },
    ] as never);
    expect(missing.find((p) => p.key === "relay")?.alias).toBe("state_2");
  });

  it("a TV that is only a plug is switched by that plug", () => {
    expect(plan(plug)).toEqual(["data:state=state", "data:watts=power", "order:relay=state"]);
  });

  it("offers a TV already bound only what it lacks", () => {
    const bound = <T>(ids: string[], field: string, aliases: string[]) =>
      ids.map((id, i) => ({ [field]: id, alias: aliases[i], deviceId: "tv" })) as T;
    const missing = computeMissingBindings(
      [tv],
      "media_player",
      bound(["boolean:onoff", "enum:source"], "deviceDataId", ["power", "input_source"]),
      bound(["boolean:switch", "enum:launch"], "deviceOrderId", ["power", "input_source"]),
    );
    expect(missing.map((p) => `${p.kind}:${p.alias}`)).toEqual([
      "data:volume",
      "data:mute",
      "data:channel",
      "data:model",
      "order:volume",
      "order:mute",
      "order:key",
    ]);
  });
});

describe("a device in measures only (spec 263)", () => {
  const plug = {
    id: "plug",
    name: "Plug",
    data: [
      { id: "p1", key: "state", category: "on_off_state", type: "boolean" },
      { id: "p2", key: "power", category: "power", type: "number" },
    ],
    orders: [{ id: "c1", key: "state", category: "toggle_power", type: "boolean" }],
  } as unknown as DeviceWithDetails;
  const measured = { ...plug, measuresOnly: true };
  const kinds = (plan: { kind: string; key: string }[]) => plan.map((p) => `${p.kind}:${p.key}`);

  it.each(["switch", "heater", "media_player", "energy_meter", "sensor"])(
    "plans no command for a %s",
    (type) => {
      const plan = computeBindingPlan([measured], type);
      expect(plan.filter((p) => p.kind === "order")).toEqual([]);
    },
  );

  it("still binds its readings on a type that needs a command", () => {
    expect(kinds(computeBindingPlan([measured], "switch"))).toEqual(["data:state", "data:power"]);
    const state = { deviceDataId: "p1", deviceId: "plug", key: "state", alias: "state" } as never;
    expect(kinds(computeMissingBindings([measured], "switch", [state], []))).toEqual([
      "data:power",
    ]);
  });

  it("no longer counts the command as missing, and offers it again once off", () => {
    const bound = plug.data.map(
      (d) => ({ deviceDataId: d.id, deviceId: "plug", key: d.key, alias: d.key }) as never,
    );
    expect(computeMissingBindings([measured], "switch", bound, [])).toEqual([]);
    expect(kinds(computeMissingBindings([plug], "switch", bound, []))).toEqual(["order:state"]);
    expect(computeMissingBindings([measured], "heater", bound, [])).toEqual([]);
    expect(kinds(computeMissingBindings([plug], "heater", bound, []))).toEqual(["order:state"]);
  });

  it("keeps the readings of a pilot-wire module and their names", () => {
    const module = {
      ...plug,
      orders: [{ id: "c2", key: "wire", category: "set_pilot_wire_mode", type: "enum" }],
    } as unknown as DeviceWithDetails;
    const readings = (d: DeviceWithDetails) =>
      computeBindingPlan([d], "heater").filter((p) => p.kind === "data");
    expect(readings(module).map((p) => p.key)).toEqual(["power"]);
    expect(readings({ ...module, measuresOnly: true })).toEqual(readings(module));
  });
});

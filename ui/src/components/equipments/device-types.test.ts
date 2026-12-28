import { describe, expect, it } from "vitest";
import type { DataCategory, DeviceData, DeviceOrder } from "../../types";
import { isCompatibleDevice, suggestedTypes, takenTypes } from "./device-types";

const device = (data: [string, DataCategory][], orders: [string, string][] = []) => ({
  data: data.map(([key, category]) => ({ id: key, key, category }) as DeviceData),
  orders: orders.map(([key, category]) => ({ id: key, key, category }) as unknown as DeviceOrder),
});

describe("suggestedTypes (spec 243, FR9)", () => {
  it("gives the likeliest first", () => {
    const first = (d: ReturnType<typeof device>) => suggestedTypes(d)[0];
    expect(
      first(
        device([
          ["temperature", "temperature"],
          ["humidity", "humidity"],
          ["battery", "battery"],
        ]),
      ),
    ).toBe("sensor");
    expect(first(device([["state", "on_off_state"]], [["state", "toggle_power"]]))).toBe("switch");
    expect(first(device([["position", "shutter_position"]]))).toBe("shutter");
    expect(first(device([["action", "action"]]))).toBe("button");
    expect(
      first(
        device([
          ["machine_state", "appliance_state"],
          ["power", "power"],
        ]),
      ),
    ).toBe("washing_machine");
    // Spec 256 — by category, whatever the plugin calls its keys.
    expect(first(device([["level", "media_volume"]]))).toBe("media_player");
    expect(
      first(
        device([
          ["state", "on_off_state"],
          ["brightness", "light_brightness"],
          ["color", "light_color"],
        ]),
      ),
    ).toBe("light_color");
  });

  it("knows what a relay or a setpoint belongs to (spec 271)", () => {
    const pump = (mode: DataCategory, water: DataCategory) =>
      suggestedTypes(
        device(
          [
            ["water", water],
            ["mode", mode],
            ["setpoint", "setpoint"],
          ],
          [["setpoint", "set_setpoint"]],
        ),
      );
    // #1506: today's plugin says `appliance_state`, as a washing machine does.
    expect(pump("appliance_state", "temperature_water")[0]).toBe("pool_heat_pump");
    expect(pump("operation_mode", "temperature_water")[0]).toBe("pool_heat_pump");
    const boiler = device([
      ["water", "temperature_water"],
      ["room", "temperature"],
      ["setpoint", "setpoint"],
    ]);
    expect(suggestedTypes(boiler)[0]).toBe("thermostat");
    const gate = device([["R1", "on_off_state"]], [["R1", "gate_trigger"]]);
    expect(suggestedTypes(gate)[0]).toBe("gate");
    const charger = device(
      [
        ["charge", "on_off_state"],
        ["vehicle", "ev_vehicle_state"],
        ["power", "power"],
      ],
      [["charge", "toggle_power"]],
    );
    expect(suggestedTypes(charger).slice(0, 2)).toEqual(["ev_charger", "energy_meter"]);
  });

  it("does not call a plug a colour lamp first, but still offers what fits", () => {
    const plug = device(
      [
        ["state", "on_off_state"],
        ["power", "power"],
      ],
      [["state", "toggle_power"]],
    );
    const types = suggestedTypes(plug);
    expect(types[0]).toBe("switch");
    expect(types).toContain("light_onoff");
    expect(types.indexOf("light_color")).not.toBe(0);
    expect(new Set(types).size).toBe(types.length);
  });

  it("offers a solar panel for a micro-inverter, never for a metering plug", () => {
    const readings: [string, DataCategory][] = [
      ["power", "power"],
      ["energy", "energy"],
    ];
    expect(suggestedTypes(device(readings))).toContain("solar_panel");
    expect(suggestedTypes(device(readings, [["state", "toggle_power"]]))).not.toContain(
      "solar_panel",
    );
  });

  it("offers a home battery first for a device that reports a battery's power", () => {
    const battery = device([
      ["battery_power", "battery_power"],
      ["level", "battery_level"],
    ]);
    expect(suggestedTypes(battery)[0]).toBe("home_battery");
  });

  it("offers a home battery last for a meter, and never for a level alone", () => {
    const meter: Described = device([["power", "power"]]);
    meter.data[0].type = "number";
    const types = suggestedTypes(meter);
    expect(types[0]).toBe("energy_meter");
    expect(types).toContain("home_battery");
    expect(suggestedTypes(device([["soc", "battery_level"]]))).not.toContain("home_battery");
  });

  it("proposes something for a device that says nothing", () => {
    expect(suggestedTypes(device([]))).not.toHaveLength(0);
  });

  it("keeps the rule of the equipment form", () => {
    expect(isCompatibleDevice("water_valve", device([["flow", "generic"]]))).toBe(true);
    expect(isCompatibleDevice("water_valve", device([["temperature", "temperature"]]))).toBe(false);
  });
});

describe("whose on/off it is (spec 264)", () => {
  const toggle: [string, string][] = [["power", "toggle_power"]];

  it("a device with nothing but its on/off, and no order, may be a machine", () => {
    const dryer = device([["power", "on_off_state"]]);
    expect(isCompatibleDevice("appliance", dryer)).toBe(true);
    expect(isCompatibleDevice("washing_machine", dryer)).toBe(true);
    expect(suggestedTypes(dryer)[0]).not.toBe("switch");
  });

  it("a relay is no machine", () => {
    const relay = device([["state", "on_off_state"]], [["state", "toggle_power"]]);
    expect(isCompatibleDevice("appliance", relay)).toBe(false);
  });

  it.each([
    ["thermostat", "setpoint"],
    ["media_player", "media_volume"],
  ] as const)("a %s is not guessed to be a relay as well", (type, own) => {
    const types = suggestedTypes(
      device(
        [
          ["power", "on_off_state"],
          ["x", own],
        ],
        toggle,
      ),
    );
    expect(types[0]).toBe(type);
    expect(types[1]).not.toBe("switch");
  });
});

describe("takenTypes", () => {
  it("keeps one battery per house, and frees its place once disabled", () => {
    const battery = (enabled: boolean) => [{ type: "home_battery" as const, enabled }];
    expect([...takenTypes(battery(true))]).toEqual(["home_battery"]);
    expect([...takenTypes(battery(false))]).toEqual([]);
    expect([...takenTypes([{ type: "main_energy_meter", enabled: false }])]).toEqual([
      "main_energy_meter",
    ]);
  });
});

describe("a device in measures only (spec 263)", () => {
  it("is suggested as a meter, never as what needs a command", () => {
    const plug = device(
      [
        ["state", "on_off_state"],
        ["power", "power"],
      ],
      [["state", "toggle_power"]],
    );
    const types = suggestedTypes({ ...plug, measuresOnly: true });
    expect(types[0]).toBe("energy_meter");
    for (const type of [
      "switch",
      "light_onoff",
      "light_color",
      "heater",
      "water_heater",
      "solar_panel",
    ]) {
      expect(types).not.toContain(type);
    }
  });

  it("is no thermostat once its setpoint can only be read", () => {
    const thermostat = device([["target", "setpoint"]], [["target", "set_setpoint"]]);
    expect(suggestedTypes(thermostat)).toContain("thermostat");
    expect(suggestedTypes({ ...thermostat, measuresOnly: true })).not.toContain("thermostat");
  });
});

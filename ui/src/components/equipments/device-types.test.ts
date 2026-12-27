import { describe, expect, it } from "vitest";
import type { DataCategory, DeviceData, DeviceOrder } from "../../types";
import { isCompatibleDevice, suggestedTypes } from "./device-types";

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
    expect(first(device([["state", "light_state"]], [["state", "light_toggle"]]))).toBe("switch");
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
    expect(
      first(
        device([
          ["state", "light_state"],
          ["brightness", "light_brightness"],
          ["color", "light_color"],
        ]),
      ),
    ).toBe("light_color");
  });

  it("does not call a plug a colour lamp first, but still offers what fits", () => {
    const plug = device(
      [
        ["state", "light_state"],
        ["power", "power"],
      ],
      [["state", "light_toggle"]],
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
    expect(suggestedTypes(device(readings, [["state", "light_toggle"]]))).not.toContain(
      "solar_panel",
    );
  });

  // Spec 258: turned round by the slice that opens the type.
  it("does not offer a home battery yet", () => {
    const battery = device([
      ["battery_power", "battery_power"],
      ["level", "home_battery_level"],
    ]);
    expect(isCompatibleDevice("home_battery", battery)).toBe(true);
    expect(suggestedTypes(battery)).toEqual(["sensor"]);
  });

  it("proposes something for a device that says nothing", () => {
    expect(suggestedTypes(device([]))).not.toHaveLength(0);
  });

  it("keeps the rule of the equipment form", () => {
    expect(isCompatibleDevice("water_valve", device([["flow", "generic"]]))).toBe(true);
    expect(isCompatibleDevice("water_valve", device([["temperature", "temperature"]]))).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { gateStateReading } from "./gate-state.js";
import { isPoolHeatPumpDevice } from "./pool-heat-pump.js";
import { waterFlowReading } from "./water-flow.js";

const points = (...categories: string[]) => categories.map((category) => ({ category }));

describe("isPoolHeatPumpDevice (spec 271)", () => {
  it("drives water to a setpoint, read or only ordered", () => {
    expect(isPoolHeatPumpDevice(points("temperature_water", "setpoint"), [])).toBe(true);
    expect(isPoolHeatPumpDevice(points("temperature_water"), points("set_setpoint"))).toBe(true);
  });
  it("is no thermostat that also reads its water, and no tank", () => {
    expect(isPoolHeatPumpDevice(points("temperature_water", "temperature", "setpoint"), [])).toBe(
      false,
    );
    expect(isPoolHeatPumpDevice(points("temperature_water"), points("toggle_power"))).toBe(false);
    expect(isPoolHeatPumpDevice(points("temperature", "setpoint"), [])).toBe(false);
  });
});

describe("gateStateReading (spec 271)", () => {
  const relay = { alias: "R1", category: "opening_state", deviceId: "lora", value: true };
  const computed = { alias: "state", category: "opening_state", deviceId: "", value: "closed" };
  it("is what Sowel computes, whatever the order of the bindings", () => {
    expect(gateStateReading([relay, computed])).toBe(computed);
    expect(gateStateReading([computed, relay])).toBe(computed);
  });
  it("is the device's when nothing is computed, or nothing", () => {
    expect(gateStateReading([relay])).toBe(relay);
    expect(gateStateReading([{ ...relay, category: "generic" }])).toBeUndefined();
  });
});

describe("waterFlowReading (spec 271)", () => {
  const named = { alias: "flow", category: "generic" };
  const flow = { alias: "debit", category: "water_flow" };
  it("goes by category, else by the name of a reading the plugin leaves `generic`", () => {
    expect(waterFlowReading([named, flow])).toBe(flow);
    expect(waterFlowReading([named])).toBe(named);
    expect(waterFlowReading([])).toBeUndefined();
  });
});

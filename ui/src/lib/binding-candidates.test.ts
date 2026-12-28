import { describe, it, expect } from "vitest";
import { computeBindingCandidates } from "./binding-candidates";
import type { DeviceData, DeviceOrder } from "../types";

function order(key: string, extra: Partial<DeviceOrder> = {}): DeviceOrder {
  return { id: key, deviceId: "DEV", key, type: "boolean", ...extra };
}
function data(key: string, extra: Partial<DeviceData> = {}): DeviceData {
  return {
    id: key,
    deviceId: "DEV",
    key,
    type: "number",
    category: "generic",
    value: null,
    lastUpdated: null,
    ...extra,
  };
}

// SONOFF S60ZBTPF: single on/off `state` (light_toggle) + power/energy metering.
describe("computeBindingCandidates — metering switch (spec 129)", () => {
  it("binds on/off + power/energy/voltage/current on a metering plug", () => {
    const orders = [
      order("state", { category: "light_toggle" }),
      order("max_power", { category: undefined }), // config order, ignored
    ];
    const datas = [
      data("state", { type: "boolean", category: "on_off_state", value: "ON" }),
      data("power", { category: "power", value: 42 }),
      data("energy", { category: "energy", value: 1.5 }),
      data("voltage", { category: "voltage", value: 238 }),
      data("current", { category: "current", value: 0.2 }),
      data("energy_today", { category: "generic", value: 0.3 }), // not a metering category
      data("linkquality", { category: "generic", value: 120 }),
    ];
    const result = computeBindingCandidates("switch", datas, orders);
    expect(result).toHaveLength(1);
    expect(result[0].orderKeys).toEqual(["state"]);
    expect(result[0].dataKeys.sort()).toEqual(["current", "energy", "power", "state", "voltage"]);
  });

  it("bare relay (state only) → no metering attached", () => {
    const orders = [order("state", { category: "light_toggle" })];
    const datas = [data("state", { type: "boolean", category: "on_off_state", value: "OFF" })];
    const result = computeBindingCandidates("switch", datas, orders);
    expect(result[0].dataKeys).toEqual(["state"]);
  });

  it("multi-gang (2 channels) → metering NOT auto-attached", () => {
    const orders = [
      order("state_left", { category: "light_toggle" }),
      order("state_right", { category: "light_toggle" }),
    ];
    const datas = [
      data("state_left", { type: "boolean", category: "on_off_state" }),
      data("state_right", { type: "boolean", category: "on_off_state" }),
      data("power", { category: "power", value: 10 }),
    ];
    const result = computeBindingCandidates("switch", datas, orders);
    expect(result).toHaveLength(2);
    expect(result.flatMap((c) => c.dataKeys)).not.toContain("power");
  });
});

describe("computeBindingCandidates — light_onoff accepts boolean relays", () => {
  // A Zigbee relay (Tuya WHD02) drives a light via a boolean `state`
  // (category light_toggle), not an ON/OFF enum. It must yield a candidate
  // for light_onoff (it already did for `switch`).
  it("boolean light_toggle `state` → one light_onoff candidate", () => {
    const orders = [
      order("state", { type: "boolean", category: "light_toggle" }),
      order("power_on_behavior", { type: "enum", enumValues: ["off", "previous", "on"] }),
    ];
    const datas = [data("state", { type: "boolean", category: "on_off_state", value: "OFF" })];
    const result = computeBindingCandidates("light_onoff", datas, orders);
    expect(result).toHaveLength(1);
    expect(result[0].orderKeys).toEqual(["state"]);
    expect(result[0].dataKeys).toEqual(["state"]);
  });

  it("ON/OFF enum `state` still yields a candidate (Tasmota)", () => {
    const orders = [order("state", { type: "enum", enumValues: ["ON", "OFF"] })];
    const datas = [data("state", { type: "enum", category: "on_off_state" })];
    const result = computeBindingCandidates("light_onoff", datas, orders);
    expect(result).toHaveLength(1);
  });

  it("a non-power boolean toggle is not a light candidate", () => {
    const orders = [order("child_lock", { type: "boolean", category: "toggle_lock" })];
    const result = computeBindingCandidates("light_onoff", [], orders);
    expect(result).toHaveLength(0);
  });
});

import { describe, expect, it } from "vitest";
import type { NetDeviceName } from "../test-helpers/safety-net/devices.js";
import { deviceView, equipmentView } from "../test-helpers/safety-net/view.js";
import {
  computeBindingPlan,
  computeMissingBindings,
  type PlannableDevice,
} from "./binding-plan.js";
import type { DeviceData, DeviceOrder, EquipmentType } from "./types.js";

/** A made-up device: `key: category` for each reading and order. */
const device = (
  points: Record<string, string | undefined>,
  only: { data?: string[]; orders?: string[] } = {},
): PlannableDevice => {
  const isOnOff = (key: string) => !key.includes("brightness") && !key.includes("setting");
  const rows = (kind: "data" | "orders") =>
    Object.keys(points)
      .filter((key) => only[kind]?.includes(key) ?? true)
      .map((key) => ({ id: `${kind}/${key}`, key }));
  return {
    id: "module",
    name: "Module",
    data: rows("data").map((r) => ({
      ...r,
      type: isOnOff(r.key) ? "boolean" : "number",
      category: isOnOff(r.key) ? "on_off_state" : "generic",
    })) as unknown as DeviceData[],
    orders: rows("orders").map((r) => ({
      ...r,
      type: isOnOff(r.key) ? "boolean" : "number",
      category: points[r.key],
    })) as unknown as DeviceOrder[],
  };
};

/** The orders the plan of the form takes, `alias <- key`. */
const orders = (type: EquipmentType, d: PlannableDevice, channel?: string): string[] =>
  computeBindingPlan([d], type, channel ? { candidateByDevice: { [d.id]: channel } } : {})
    .filter((p) => p.kind === "order")
    .map((p) => `${p.alias} <- ${p.key}`);

/** « New bindings available » for an equipment bound to these points. */
const offered = (
  type: EquipmentType,
  device: NetDeviceName,
  data: string[],
  orders: string[] = [],
): string[] => {
  const view = equipmentView({ name: "mine", type }, { data, orders }, "on");
  return computeMissingBindings(
    [deviceView(device)],
    type,
    view.dataBindings,
    view.orderBindings,
  ).map((p) => `${p.kind} ${p.key}`);
};

describe("the channel an equipment owns", () => {
  it("is not told by a reading every channel has", () => {
    const temperature = "temperature <- apsystemsInverter.inverter_temp (temperature_device)";
    expect(offered("solar_panel", "apsystemsInverter", [temperature])).toEqual([]);
  });

  it("is the one that has most of the keys no other has", () => {
    const own = "power <- apsystemsInverter.ch2_power (power)";
    const temperature = "temperature <- apsystemsInverter.inverter_temp (temperature_device)";
    const found = offered("solar_panel", "apsystemsInverter", [own, temperature]);
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((line) => !line.includes(" ch2_"))).toEqual([]);
  });

  it("is told by any key on a device with a single channel", () => {
    const contact = "RS1 <- loraGate.RS1 (generic)";
    expect(offered("gate", "loraGate", [contact])).toContain("order R1");
  });
});

describe("the brightness of a dimmer with several channels", () => {
  const relay = "toggle_power";

  it("goes with the channel of its name", () => {
    const board = device({
      luce_a: relay,
      luce_a_brightness: undefined,
      luce_b: relay,
      luce_b_brightness: undefined,
    });
    expect(orders("light_dimmable", board, "luce_a")).toEqual([
      "state <- luce_a",
      "brightness <- luce_a_brightness",
    ]);
    expect(orders("light_color", board, "luce_b")).toEqual([
      "state <- luce_b",
      "brightness <- luce_b_brightness",
    ]);
  });

  it("goes with the longest name", () => {
    const board = device({
      luce: relay,
      luce_brightness: undefined,
      luce_2: relay,
      luce_2_brightness: undefined,
    });
    expect(orders("light_dimmable", board, "luce")).toContain("brightness <- luce_brightness");
    expect(orders("light_dimmable", board, "luce_2")).toEqual([
      "state <- luce_2",
      "brightness <- luce_2_brightness",
    ]);
  });

  it("stays with both when nothing says whose it is", () => {
    const board = device({ state_l1: relay, state_l2: relay, brightness: "set_brightness" });
    for (const channel of ["state_l1", "state_l2"]) {
      expect(orders("light_dimmable", board, channel)).toEqual([
        `state <- ${channel}`,
        "brightness <- brightness",
      ]);
    }
  });

  it("keeps its name on a light with a single channel", () => {
    const bulb = device({ state: relay, brightness_step: undefined });
    expect(orders("light_dimmable", bulb)).toEqual([
      "state <- state",
      "brightness_step <- brightness_step",
    ]);
  });
});

describe("a heater or a valve on a relay", () => {
  it.each(["heater", "water_valve"] as const)("%s: takes the only on/off order", (type) => {
    expect(orders(type, device({ relay_x: "toggle_power", setting: undefined }))).toEqual([
      "state <- relay_x",
    ]);
  });

  it.each(["heater", "water_valve"] as const)("%s: chooses none of several", (type) => {
    expect(orders(type, device({ power1: "toggle_power", power2: "toggle_power" }))).toEqual([]);
    expect(orders(type, device({ state: "toggle_power", power2: "toggle_power" }))).toEqual([
      "state <- state",
    ]);
  });

  it("leaves a pilot-wire module as it is", () => {
    const wire = deviceView("z2mPilotWire");
    const relay = { ...wire.orders[0]!, id: "relay", key: "power1", category: "toggle_power" };
    const withRelay = { ...wire, orders: [...wire.orders, relay as DeviceOrder] };
    expect(orders("heater", withRelay)).toEqual(orders("heater", wire));
  });
});

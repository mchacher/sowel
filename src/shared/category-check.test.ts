import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkDeclaration, type DeclaredDevice, type DeclaredPoint } from "./category-check.js";

const found = (device: DeclaredDevice) =>
  checkDeclaration(device).map((f) => `${f.level} ${f.side} ${f.key}: ${f.code}`);
const data = (...points: DeclaredPoint[]) => found({ data: points });
const orders = (...points: DeclaredPoint[]) => found({ orders: points });

describe("checkDeclaration (spec 268)", () => {
  it("finds nothing in a healthy device", () => {
    expect(
      found({
        data: [
          { key: "state", type: "boolean", category: "on_off_state" },
          { key: "power", type: "number", category: "power", unit: "W" },
          { key: "energy", type: "number", category: "energy", unit: "Wh" },
          { key: "temp", type: "number", category: "temperature_device", unit: "C" },
          { key: "level", type: "number", category: "battery" },
        ],
        orders: [
          { key: "state", type: "boolean", category: "toggle_power" },
          { key: "extra", type: "enum", enumValues: ["a", "b"] },
        ],
      }),
    ).toEqual([]);
    expect(checkDeclaration({})).toEqual([]);
  });

  it("finds a category Sowel does not know, whatever its name", () => {
    expect(
      data(
        { key: "a", type: "number", category: "carbon_monoxide" },
        { key: "b", type: "number", category: "constructor" },
        { key: "c", type: "number" },
      ),
    ).toEqual([
      "error data a: unknown_category",
      "error data b: unknown_category",
      "error data c: unknown_category",
    ]);
    expect(
      orders(
        { key: "a", type: "boolean", category: "toggle_powr" },
        { key: "b", type: "boolean", category: "generic" },
      ),
    ).toEqual(["error order a: unknown_category", "notice order b: unknown_category"]);
  });

  it("finds a type that contradicts the category, or that does not exist", () => {
    expect(
      data(
        { key: "a", type: "text", category: "temperature" },
        { key: "b", type: "string", category: "temperature" },
        { key: "c", type: "string", category: "ev_reported_at" },
        { key: "d", type: "binary", category: "generic" },
        { key: "e", type: "enum", category: "on_off_state", enumValues: ["ON", "OFF"] },
        { key: "f", type: "enum", category: "on_off_state", enumValues: ["OPEN", "CLOSED"] },
      ),
    ).toEqual([
      "error data a: type",
      "error data b: type",
      "notice data c: unknown_type",
      "notice data d: unknown_type",
      "error data f: type",
    ]);
  });

  it("finds a unit Sowel does not read, more serious where it computes", () => {
    expect(
      data(
        { key: "a", type: "number", category: "power", unit: "kW" },
        { key: "b", type: "number", category: "temperature", unit: "°F" },
        { key: "c", type: "number", category: "pressure", unit: "kPa" },
        { key: "d", type: "number", category: "pressure", unit: "mbar" },
        { key: "e", type: "number", category: "energy", unit: "kWh" },
        // Shown as "450 A" on the metering screens.
        { key: "f", type: "number", category: "current", unit: "mA" },
        { key: "g", type: "number", category: "voltage", unit: "mV" },
      ),
    ).toEqual([
      "error data a: unit",
      "error data b: unit",
      "notice data c: unit",
      "error data e: unit",
      "error data f: unit",
      "notice data g: unit",
    ]);
    // An order is read in the unit of its reading.
    expect(orders({ key: "t", type: "number", category: "set_setpoint", unit: "°F" })).toEqual([
      "error order t: unit",
    ]);
  });

  it("finds the values outside a closed list", () => {
    const [finding] = checkDeclaration({
      data: [
        { key: "m", type: "enum", category: "operation_mode", enumValues: ["heat", "HEAT", "wet"] },
      ],
    });
    expect(finding).toMatchObject({ code: "value", level: "error", key: "m" });
    expect(finding.message).toContain('"HEAT", "wet"');
    expect(
      orders({ key: "k", type: "enum", category: "media_key", enumValues: ["up", "menu"] }),
    ).toEqual(["error order k: value"]);
  });

  it("finds a running total under `energy`, but not the counters Sowel knows", () => {
    const wh = { type: "number", category: "energy", unit: "Wh" };
    expect(
      data(
        { key: "energy_total", ...wh },
        { key: "energyToday", ...wh },
        { key: "energy_forward", ...wh },
        { key: "energy_reverse", ...wh },
        { key: "autoconso", ...wh },
        { key: "energy_total", type: "number", category: "generic", unit: "kWh" },
      ),
    ).toEqual(["error data energy_total: running_total", "error data energyToday: running_total"]);
  });

  it("finds a running total under `rain`, but not the three Sowel knows nor a probability", () => {
    const mm = { type: "number", category: "rain", unit: "mm" };
    expect(
      data(
        { key: "rain", ...mm },
        { key: "rain_total", ...mm },
        { key: "daily_rain", type: "number", category: "rain" },
        { key: "sum_rain_1", ...mm },
        { key: "sum_rain_24", ...mm },
        { key: "rain_today", ...mm },
        { key: "rain_prob_today", type: "number", category: "rain", unit: "%" },
      ),
    ).toEqual(["error data rain_total: running_total", "error data daily_rain: running_total"]);
  });

  it("finds a brightness in % that Sowel reads on another scale", () => {
    const level = { key: "level", type: "number", category: "light_brightness" };
    const order = { key: "level", type: "number", category: "set_brightness" };
    const range = ["error order level: range"];
    expect(orders({ ...order, unit: "%" })).toEqual(range);
    expect(found({ data: [{ ...level, unit: "%" }], orders: [order] })).toEqual(range);
    expect(orders({ ...order, unit: "%", min: 0, max: 254 })).toEqual(range);
    // Healthy: 0 to 100, 1 to 100, or no % at all.
    expect(orders({ ...order, unit: "%", min: 0, max: 100 })).toEqual([]);
    expect(orders({ ...order, unit: "%", min: 1, max: 100 })).toEqual([]);
    expect(found({ data: [level], orders: [order] })).toEqual([]);
  });

  describe("toggle_power without a reading", () => {
    const toggle = { key: "relay", type: "boolean", category: "toggle_power" };

    it("is an error when the reading is there under another category", () => {
      expect(
        found({ data: [{ key: "relay", type: "boolean", category: "generic" }], orders: [toggle] }),
      ).toEqual(["error order relay: no_state"]);
    });

    it("does not take a wattage of the same name for the state", () => {
      const watts = { key: "power", type: "number", category: "power", unit: "W" };
      const power = { ...toggle, key: "power" };
      const state = { key: "state", type: "boolean", category: "on_off_state" };
      expect(found({ data: [watts, state], orders: [power] })).toEqual([]);
      expect(found({ data: [watts], orders: [power] })).toEqual(["notice order power: no_state"]);
    });

    it("is a notice on a blind relay", () => {
      expect(orders(toggle)).toEqual(["notice order relay: no_state"]);
    });

    it("is fine with the state under another key, or a machine's state", () => {
      for (const [type, category] of [
        ["boolean", "on_off_state"],
        ["enum", "appliance_state"],
      ]) {
        expect(found({ data: [{ key: "run", type, category }], orders: [toggle] })).toEqual([]);
      }
    });
  });

  it("corrects a device's own temperature as discovery does (spec 245)", () => {
    expect(
      checkDeclaration({
        data: [{ key: "device_temperature", type: "boolean", category: "temperature" }],
      }).map((f) => f.category),
    ).toEqual(["temperature_device"]);
  });

  it("does not know the names dropped after specs 264 and 271 (#1615)", () => {
    expect(
      found({
        data: [
          { key: "state", type: "boolean", category: "light_state" },
          { key: "power", type: "boolean", category: "power" },
        ],
        orders: [{ key: "state", type: "boolean", category: "light_toggle" }],
      }),
    ).toEqual([
      "error data state: unknown_category",
      "error data power: type",
      "error order state: unknown_category",
    ]);
  });

  it("leaves the declaration as it is", () => {
    const device = Object.freeze({
      data: Object.freeze([
        Object.freeze({ key: "state", type: "boolean", category: "on_off_state", unit: "x" }),
      ]),
    });
    const before = JSON.stringify(device);
    checkDeclaration(device);
    expect(JSON.stringify(device)).toBe(before);
  });
});

/**
 * What the published plugins declare, recorded on 2026-12-28 by running their
 * own discovery code on typical devices. For zigbee2mqtt: one device for each
 * way of declaring a point, among the 4824 that Zigbee2MQTT knows.
 *
 * All 25 integrations of that day are here, with the one recipe that publishes a
 * reading, under the category names of Sowel 1.110.0. A new line below is a
 * false warning in somebody's log, or a plugin to fix.
 */
describe("the published plugins", () => {
  const plugins = JSON.parse(
    readFileSync(new URL("./__fixtures__/plugin-declarations.json", import.meta.url), "utf8"),
  ) as Record<string, { version: string; devices: Record<string, DeclaredDevice> }>;

  const known = (level: string) =>
    Object.entries(plugins).flatMap(([id, { devices }]) =>
      Object.entries(devices).flatMap(([name, device]) =>
        checkDeclaration(device)
          .filter((f) => f.level === level)
          .map((f) => `${id}, ${name}: ${f.side} ${f.key} (${f.code})`),
      ),
    );

  it("raises a warning only on these", () => {
    expect(known("error")).toEqual([
      // A lifetime counter in kWh, added up as Wh.
      "esphome, sensors: data energy (unit)",
      // A switch whose state is `generic`: Sowel does not know whether it is on.
      "esphome, switch: order relay (no_state)",
      // `contact` is not a category: the opening is never counted.
      "lora2mqtt, every key it maps: data contact (unknown_category)",
      // Properties with a usual name and another meaning. WS01 stands for three rain detectors.
      "zigbee2mqtt, eWeLink WS01: data rain (type)",
      "zigbee2mqtt, Tesla SV60_TVR: data brightness (type)",
      "zigbee2mqtt, Tesla SV60_TVR: order brightness (type)",
      "zigbee2mqtt, Tuya C3007: data pressure (type)",
      "zigbee2mqtt, SODA S8: data position (type)",
      "zigbee2mqtt, Tuya TS0601_cover_6: data illuminance (unit)",
      "zigbee2mqtt, Ensystec Ensystec-Leak-Protect-Zigbee: data power (type)",
      // A plug whose 450 mA shows as 450 A, the only one of the 4824.
      "zigbee2mqtt, AVATTO ZBS16: data current (unit)",
      "zigbee2mqtt, Wiren Board WB-MSW-ZIGBEE_v.4_official: data noise (type)",
    ]);
  });

  it("notes what is outside the contract and works", () => {
    expect(known("notice")).toEqual([
      "apsystems, micro-inverter: data signal (unit)",
      "renault, car: data reported_at (unknown_type)",
      "simulator, metered_appliance: data state (value)",
      "simulator, simulation: order sim.ghost (unknown_type)",
      "smart_life, metering plug: order child_lock (unknown_category)",
      "smart_life, air conditioner: order child_lock (unknown_category)",
      "smart_life, thermostat in °F: order temp_set (unknown_category)",
      "smart_life, local ledlux-thermostat: order child_lock (unknown_category)",
      "tuya, ev charger: data alarm (unknown_type)",
      // Their cell in mV: 353 devices of 4824.
      "zigbee2mqtt, Lidl 368308_2010: data voltage (unit)",
      "zigbee2mqtt, EFEKTA EFEKTA_PS_POW_PRO: data pressure (unit)",
      "zigbee2mqtt, Tuya C3007: data voltage (unit)",
    ]);
  });
});

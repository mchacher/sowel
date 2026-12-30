// ============================================================
// The equipment safety net: what the published plugins declare
//
// `published` takes a device from the declarations recorded for the category
// table (spec 268). The others are not recorded there: copied from a plugin's
// own discovery code, `from` says where, in the versions published on
// 2026-12-28. Former category names included (`light_state`, `light_toggle`:
// packages released before Sowel 1.109.0 still send them).
//
// Pure data, no import that runs: the interface's tests load this file too.
// ============================================================

import declarations from "../../shared/__fixtures__/plugin-declarations.json";
import type { DataType } from "../../shared/types.js";

export interface NetData {
  key: string;
  type: DataType;
  category: string;
  unit?: string;
  enumValues?: string[];
  valueOn?: string | number | boolean;
  valueOff?: string | number | boolean;
}

export interface NetOrder {
  key: string;
  type: DataType;
  category?: string;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  enumValues?: string[];
  valueOn?: string | number | boolean;
  valueOff?: string | number | boolean;
}

type Payload = Record<string, unknown>;

export interface NetDevice {
  /** The plugin, and the function that declares this device. */
  from: string;
  data: NetData[];
  orders: NetOrder[];
  /** What the device sends when it runs, is lit, open, charging… */
  on: Payload;
  /** And when it does not. */
  off: Payload;
}

type Extra = Omit<Partial<NetData & NetOrder>, "key" | "type" | "category">;

const num = (key: string, category: string, unit?: string): NetData => ({
  key,
  type: "number",
  category,
  ...(unit ? { unit } : {}),
});
/** No package published today. The core and the interface still serve this shape (spec 110). */
const BEFORE_CATEGORIES = "the first packages, whose orders had no category";

const bool = (key: string, category: string, extra: Extra = {}): NetData => ({
  key,
  type: "boolean",
  category,
  ...extra,
});
const word = (key: string, category: string, enumValues?: string[]): NetData => ({
  key,
  type: "enum",
  category,
  ...(enumValues ? { enumValues } : {}),
});
const text = (key: string, category = "generic"): NetData => ({ key, type: "text", category });
const order = (key: string, type: DataType, category?: string, extra: Extra = {}): NetOrder => ({
  key,
  type,
  ...(category ? { category } : {}),
  ...extra,
});

/** How Zigbee2MQTT writes a binary expose. */
const ON_OFF = { valueOn: "ON", valueOff: "OFF" };
const PERCENT = { min: 0, max: 100, unit: "%" };
const MOVES = ["OPEN", "CLOSE", "STOP"];

const Z2M = "zigbee2mqtt 2.13.1, src/z2m-parser.ts flattenExposes";
const LORA = "lora2mqtt 2.4.2, src/index.ts parseNode";
const TASMOTA = "tasmota 1.2.0, src/tasmota-parser.ts buildDiscoveredDevice";

const z2mState = (key = "state"): [NetData, NetOrder] => [
  bool(key, "on_off_state", ON_OFF),
  order(key, "boolean", "light_toggle", ON_OFF),
];
const [stateData, stateOrder] = z2mState();
const [l1Data, l1Order] = z2mState("state_l1");
const [l2Data, l2Order] = z2mState("state_l2");
const powerOnBehavior: [NetData, NetOrder] = [
  word("power_on_behavior", "generic", ["off", "on", "toggle", "previous"]),
  order("power_on_behavior", "enum", undefined, {
    enumValues: ["off", "on", "toggle", "previous"],
  }),
];
const tasmotaRelay = (n: number): [NetData, NetOrder] => [
  word(`power${n}`, "on_off_state", ["ON", "OFF"]),
  order(`power${n}`, "enum", "light_toggle", { enumValues: ["ON", "OFF"] }),
];
const tasmotaShutter = (name: string): { data: NetData[]; orders: NetOrder[] } => ({
  data: [num(`${name}_position`, "shutter_position", "%")],
  orders: [
    order(`${name}_state`, "enum", "shutter_move", { enumValues: MOVES }),
    order(`${name}_position`, "number", "set_shutter_position", PERCENT),
  ],
});
const forecastDays = [1, 2, 3, 4, 5];

const TRUE_FALSE = { valueOn: true, valueOff: false };
/** Before the instant at which the interface's tests open every surface. */
const HALF_AN_HOUR_AGO = new Date(2026, 11, 28, 9, 30, 0).toISOString();

/** What a plugin declares, as recorded. The record leaves out `valueOn`, `valueOff` and `step`: given here. */
function published(
  plugin: keyof typeof declarations,
  device: string,
  more: Record<string, Extra> = {},
): Pick<NetDevice, "from" | "data" | "orders"> {
  const { version, devices } = declarations[plugin];
  const declared = (devices as Record<string, Pick<NetDevice, "data" | "orders">>)[device];
  return {
    from: `${plugin} ${version}, ${device}`,
    data: declared.data,
    orders: declared.orders.map((o) => ({ ...o, ...more[o.key] })),
  };
}

export const DEVICES = {
  // ---------------------------------------------------------- Zigbee2MQTT
  /** Tuya WHD02, SONOFF MINI-ZBD: a relay, `state` and a setting beside it. */
  z2mRelay: {
    from: Z2M,
    data: [stateData, powerOnBehavior[0]],
    orders: [stateOrder, powerOnBehavior[1]],
    on: { state: "ON", power_on_behavior: "previous" },
    off: { state: "OFF", power_on_behavior: "previous" },
  },
  /** The same relay, left on: another module switches the lamp. */
  z2mRelayAlwaysOn: {
    from: Z2M,
    data: [stateData],
    orders: [stateOrder],
    on: { state: "ON" },
    off: { state: "ON" },
  },
  /** SONOFF MINI DUO: two relays in one module, only the second is on. */
  z2mTwoRelays: {
    from: Z2M,
    data: [l1Data, l2Data],
    orders: [l1Order, l2Order],
    on: { state_l1: "OFF", state_l2: "ON" },
    off: { state_l1: "OFF", state_l2: "OFF" },
  },
  z2mDimmer: {
    from: Z2M,
    data: [stateData, num("brightness", "light_brightness")],
    orders: [stateOrder, order("brightness", "number", "set_brightness", { min: 0, max: 254 })],
    on: { state: "ON", brightness: 127 },
    off: { state: "OFF", brightness: 127 },
  },
  /** A colour bulb: Zigbee2MQTT nests the colour, the plugin flattens it to `x` and `y`. */
  z2mColorBulb: {
    from: Z2M,
    data: [
      stateData,
      num("brightness", "light_brightness"),
      num("color_temp", "light_color_temp", "mired"),
      num("x", "generic"),
      num("y", "generic"),
    ],
    orders: [
      stateOrder,
      order("brightness", "number", "set_brightness", { min: 0, max: 254 }),
      order("color_temp", "number", "set_color_temp", { min: 153, max: 500, unit: "mired" }),
      order("x", "number"),
      order("y", "number"),
      order("effect", "enum", undefined, { enumValues: ["blink", "breathe", "okay"] }),
    ],
    on: { state: "ON", brightness: 254, color_temp: 370, x: 0.45, y: 0.41 },
    off: { state: "OFF", brightness: 254, color_temp: 370, x: 0.45, y: 0.41 },
  },
  /** Sunricher SR-ZG9040A: a dimmer that measures what it feeds. */
  z2mMeteringDimmer: {
    from: `${Z2M}, declareEnergyAsDelta`,
    data: [
      stateData,
      num("brightness", "light_brightness"),
      num("power", "power", "W"),
      num("energy", "energy", "Wh"),
    ],
    orders: [stateOrder, order("brightness", "number", "set_brightness", { min: 0, max: 254 })],
    on: { state: "ON", brightness: 200, power: 40 },
    off: { state: "OFF", brightness: 200, power: 0 },
  },
  /** A two-channel dimmer: only the plain `brightness` has a category. */
  z2mTwoDimmers: {
    from: Z2M,
    data: [l1Data, num("brightness_l1", "generic"), l2Data, num("brightness_l2", "generic")],
    orders: [
      l1Order,
      order("brightness_l1", "number", undefined, { min: 0, max: 254 }),
      l2Order,
      order("brightness_l2", "number", undefined, { min: 0, max: 254 }),
    ],
    on: { state_l1: "OFF", brightness_l1: 127, state_l2: "ON", brightness_l2: 254 },
    off: { state_l1: "OFF", brightness_l1: 127, state_l2: "OFF", brightness_l2: 254 },
  },
  /** SONOFF S60ZBTPF, NOUS A1Z: a metering plug with a child lock. */
  z2mPlug: {
    from: `${Z2M}, declareEnergyAsDelta`,
    data: [
      stateData,
      num("power", "power", "W"),
      num("current", "current", "A"),
      num("voltage", "voltage", "V"),
      num("energy", "energy", "Wh"),
      bool("child_lock", "generic", { valueOn: "LOCK", valueOff: "UNLOCK" }),
      powerOnBehavior[0],
      num("energy_total", "generic", "kWh"),
    ],
    orders: [
      stateOrder,
      order("child_lock", "boolean", undefined, { valueOn: "LOCK", valueOff: "UNLOCK" }),
      powerOnBehavior[1],
    ],
    on: { state: "ON", power: 60, current: 0.3, voltage: 230, child_lock: "UNLOCK" },
    off: { state: "OFF", power: 0, current: 0, voltage: 230, child_lock: "UNLOCK" },
  },
  /** The same plug, always on: its lamp is switched by itself, and the plug only meters. */
  z2mPlugAlwaysOn: {
    from: `${Z2M}, declareEnergyAsDelta`,
    data: [stateData, num("power", "power", "W"), num("energy", "energy", "Wh")],
    orders: [stateOrder],
    on: { state: "ON", power: 60 },
    off: { state: "ON", power: 0 },
  },
  z2mShutter: {
    ...published("zigbee2mqtt", "Vimar 03982"),
    on: { state: "OPEN", position: 80 },
    off: { state: "CLOSE", position: 0 },
  },
  /** A two-motor module: its suffixed keys get no cover category. */
  z2mTwoShutters: {
    from: Z2M,
    data: [
      word("state_left", "generic", MOVES),
      num("position_left", "generic", "%"),
      word("state_right", "generic", MOVES),
      num("position_right", "generic", "%"),
    ],
    orders: [
      order("state_left", "enum", undefined, { enumValues: MOVES }),
      order("position_left", "number", undefined, PERCENT),
      order("state_right", "enum", undefined, { enumValues: MOVES }),
      order("position_right", "number", undefined, PERCENT),
    ],
    on: { state_left: "OPEN", position_left: 80, state_right: "OPEN", position_right: 60 },
    off: { state_left: "CLOSE", position_left: 0, state_right: "CLOSE", position_right: 0 },
  },
  /** SONOFF SWV: a boolean setting, first by name, stands beside the valve's `state`. */
  z2mValve: {
    from: `${Z2M}; exposes of the SONOFF SWV`,
    data: [
      num("flow", "generic", "m³/h"),
      num("battery", "battery", "%"),
      stateData,
      word("current_device_status", "generic", ["normal_state", "water_shortage", "water_leakage"]),
      bool("auto_close_when_water_shortage", "generic", {
        valueOn: "ENABLE",
        valueOff: "DISABLE",
      }),
      num("total_number", "generic"),
      num("irrigation_duration", "generic", "s"),
      num("irrigation_interval", "generic", "s"),
      num("irrigation_capacity", "generic", "L"),
    ],
    orders: [
      stateOrder,
      order("auto_close_when_water_shortage", "boolean", undefined, {
        valueOn: "ENABLE",
        valueOff: "DISABLE",
      }),
      order("total_number", "number", undefined, { min: 0, max: 100 }),
      order("irrigation_duration", "number", undefined, { min: 0, max: 86400, unit: "s" }),
      order("irrigation_interval", "number", undefined, { min: 0, max: 86400, unit: "s" }),
      order("irrigation_capacity", "number", undefined, { min: 0, max: 6500, unit: "L" }),
    ],
    on: {
      state: "ON",
      flow: 0.6,
      battery: 90,
      current_device_status: "normal_state",
      auto_close_when_water_shortage: "ENABLE",
    },
    off: {
      state: "OFF",
      flow: 0,
      battery: 90,
      current_device_status: "normal_state",
      auto_close_when_water_shortage: "ENABLE",
    },
  },
  /** SONOFF SNZB-04P. `contact: false` is an open door. */
  z2mContact: {
    from: Z2M,
    data: [
      bool("contact", "contact_door", { valueOn: false, valueOff: true }),
      bool("battery_low", "generic", { valueOn: true, valueOff: false }),
      num("battery", "battery", "%"),
      num("voltage", "voltage", "mV"),
    ],
    orders: [],
    on: { contact: false, battery_low: false, battery: 88, voltage: 3000 },
    off: { contact: true, battery_low: false, battery: 88, voltage: 3000 },
  },
  z2mMotion: {
    from: Z2M,
    data: [
      bool("occupancy", "motion", { valueOn: true, valueOff: false }),
      num("illuminance", "luminosity", "lx"),
      num("battery", "battery", "%"),
      word("sensitivity", "motion_sensitivity", ["low", "medium", "high"]),
    ],
    orders: [
      order("sensitivity", "enum", "set_motion_sensitivity", {
        enumValues: ["low", "medium", "high"],
      }),
    ],
    on: { occupancy: true, illuminance: 120, battery: 90, sensitivity: "medium" },
    off: { occupancy: false, illuminance: 40, battery: 90, sensitivity: "medium" },
  },
  /** Two detectors, and what they are before their first message. */
  z2mSmoke: {
    from: Z2M,
    data: [
      bool("smoke", "smoke", { valueOn: true, valueOff: false }),
      num("battery", "battery", "%"),
    ],
    orders: [],
    on: { smoke: true, battery: 90 },
    off: { smoke: false, battery: 90 },
  },
  z2mSmokeSilent: {
    from: Z2M,
    data: [
      bool("smoke", "smoke", { valueOn: true, valueOff: false }),
      num("battery", "battery", "%"),
    ],
    orders: [],
    on: {},
    off: {},
  },
  z2mLeak: {
    from: Z2M,
    data: [
      bool("water_leak", "water_leak", { valueOn: true, valueOff: false }),
      num("battery", "battery", "%"),
    ],
    orders: [],
    on: { water_leak: true, battery: 90 },
    off: { water_leak: false, battery: 90 },
  },
  z2mLeakSilent: {
    from: Z2M,
    data: [
      bool("water_leak", "water_leak", { valueOn: true, valueOff: false }),
      num("battery", "battery", "%"),
    ],
    orders: [],
    on: {},
    off: {},
  },
  z2mContactSilent: {
    from: Z2M,
    data: [bool("contact", "contact_door", { valueOn: false, valueOff: true })],
    orders: [],
    on: {},
    off: {},
  },
  z2mMotionSilent: {
    from: Z2M,
    data: [bool("occupancy", "motion", { valueOn: true, valueOff: false })],
    orders: [],
    on: {},
    off: {},
  },
  z2mClimate: {
    from: Z2M,
    data: [
      num("temperature", "temperature", "°C"),
      num("humidity", "humidity", "%"),
      num("battery", "battery", "%"),
    ],
    orders: [],
    on: { temperature: 21.5, humidity: 48, battery: 90 },
    off: { temperature: 19, humidity: 55, battery: 90 },
  },
  z2mButton: {
    from: Z2M,
    data: [word("action", "action", ["single", "double", "long"]), num("battery", "battery", "%")],
    orders: [],
    on: { action: "single", battery: 90 },
    off: { action: "", battery: 90 },
  },
  /** NodOn SIN-4-FP-21, a pilot-wire module (src/pilot-wire.ts translates its modes). */
  z2mPilotWire: {
    from: `${Z2M}, src/pilot-wire.ts`,
    data: [
      stateData,
      word("pilot_wire_mode", "pilot_wire_mode", ["comfort", "eco", "frost_protection", "off"]),
      num("power", "power", "W"),
      num("energy", "energy", "Wh"),
      num("energy_total", "generic", "kWh"),
    ],
    orders: [
      stateOrder,
      order("pilot_wire_mode", "enum", "set_pilot_wire_mode", {
        enumValues: ["comfort", "eco", "frost_protection", "off"],
      }),
    ],
    on: { state: "ON", pilot_wire_mode: "comfort", power: 1000 },
    off: { state: "ON", pilot_wire_mode: "eco", power: 0 },
  },
  /** A radiator valve: Zigbee2MQTT names its setpoint in a way the plugin leaves generic. */
  z2mRadiatorValve: {
    from: Z2M,
    data: [
      num("occupied_heating_setpoint", "generic", "°C"),
      num("local_temperature", "generic", "°C"),
      word("system_mode", "generic", ["off", "auto", "heat"]),
      num("battery", "battery", "%"),
    ],
    orders: [
      order("occupied_heating_setpoint", "number", undefined, { min: 5, max: 30, unit: "°C" }),
      order("system_mode", "enum", undefined, { enumValues: ["off", "auto", "heat"] }),
    ],
    on: { occupied_heating_setpoint: 20, local_temperature: 19.5, system_mode: "heat" },
    off: { occupied_heating_setpoint: 7, local_temperature: 18, system_mode: "off" },
  },
  /** One channel of a Tuya PJ-1203A clamp. */
  z2mClamp: {
    ...published("zigbee2mqtt", "PJ-1203A channel"),
    on: { energy_flow: "consuming", power: 850, voltage: 231, current: 3.7, power_factor: 98 },
    off: { power: 0, voltage: 231, current: 0, power_factor: 0 },
  },

  // -------------------------------------------------------------- Tasmota
  tasmotaRelay: {
    from: TASMOTA,
    data: [tasmotaRelay(1)[0]],
    orders: [tasmotaRelay(1)[1]],
    on: { power1: "ON" },
    off: { power1: "OFF" },
  },
  /** Sonoff 4CH Pro, its fourth channel free: the first is off. */
  tasmotaFourRelays: {
    from: TASMOTA,
    data: [1, 2, 3].map((n) => tasmotaRelay(n)[0]),
    orders: [1, 2, 3].map((n) => tasmotaRelay(n)[1]),
    on: { power1: "OFF", power2: "ON", power3: "ON" },
    off: { power1: "OFF", power2: "OFF", power3: "OFF" },
  },
  tasmotaShutter: {
    from: TASMOTA,
    ...tasmotaShutter("shutter"),
    on: { shutter_position: 80 },
    off: { shutter_position: 0 },
  },
  tasmotaTwoShutters: {
    from: TASMOTA,
    data: [...tasmotaShutter("shutter1").data, ...tasmotaShutter("shutter2").data],
    orders: [...tasmotaShutter("shutter1").orders, ...tasmotaShutter("shutter2").orders],
    on: { shutter1_position: 80, shutter2_position: 30 },
    off: { shutter1_position: 0, shutter2_position: 0 },
  },

  // ----------------------------------------------------------------- LoRa
  /** A relay node whose bridge gives its key a meaning. */
  loraRelay: {
    from: `${LORA}, node with a declared category`,
    data: [word("R1", "on_off_state")],
    orders: [order("R1", "enum", "light_toggle", { enumValues: ["ON", "OFF"] })],
    on: { R1: "ON" },
    off: { R1: "OFF" },
  },
  /** The same node before its bridge gave categories: nothing says it switches a light. */
  dimmerBeforeCategories: {
    from: BEFORE_CATEGORIES,
    data: [bool("state", "generic"), num("brightness", "generic")],
    orders: [
      order("state", "boolean"),
      order("brightness", "number", undefined, { min: 0, max: 254 }),
    ],
    on: { state: true, brightness: 127 },
    off: { state: false, brightness: 127 },
  },
  coverBeforeCategories: {
    from: BEFORE_CATEGORIES,
    data: [num("shutter_position", "generic", "%")],
    orders: [
      order("shutter_state", "enum", undefined, { enumValues: ["OPEN", "CLOSE", "STOP"] }),
      order("shutter_position", "number", undefined, { min: 0, max: 100, unit: "%" }),
    ],
    on: { shutter_position: 80 },
    off: { shutter_position: 0 },
  },
  relayBeforeCategories: {
    from: BEFORE_CATEGORIES,
    data: [bool("on", "generic")],
    orders: [order("on", "boolean")],
    on: { on: true },
    off: { on: false },
  },
  loraRelayBeforeCategories: {
    from: `${LORA}, node without a category`,
    data: [word("R1", "generic")],
    orders: [order("R1", "enum", undefined, { enumValues: ["ON", "OFF"] })],
    on: { R1: "ON" },
    off: { R1: "OFF" },
  },
  /** A gate board: a latch and a reed switch. `RS1: 0` is open. */
  loraGate: {
    from: `${LORA}, node with order_category gate_trigger`,
    data: [text("R1"), num("RS1", "generic")],
    orders: [order("R1", "text", "gate_trigger")],
    on: { RS1: 0 },
    off: { RS1: 1 },
  },
  /** A coop door that says where it is. */
  loraDoor: {
    from: `${LORA}, node with order_category shutter_move`,
    data: [word("door", "generic")],
    orders: [order("door", "enum", "shutter_move", { enumValues: MOVES })],
    on: { door: "OPEN" },
    off: { door: "CLOSED" },
  },

  // -------------------------------------------------------------- Legrand
  legrandSwitch: {
    ...published("legrand_control", "NLP"),
    on: { on: true },
    off: { on: false },
  },
  legrandDimmer: {
    ...published("legrand_control", "NLF"),
    on: { on: true, brightness: 40 },
    off: { on: false, brightness: 40 },
  },
  /** Bubendorff NBR: no STOP, and its position is not the order's key. */
  legrandShutter: {
    ...published("legrand_control", "NBR"),
    on: { current_position: 100 },
    off: { current_position: 0 },
  },
  /** NLPC meter: `demand_30min`, a half-hour average, is a `power` too. */
  legrandMeter: {
    ...published("legrand_energy", "meter"),
    on: { power: 1500, demand_30min: 600 },
    off: { power: -300, demand_30min: 200 },
  },
  legrandClamp: {
    ...published("legrand_control", "NLE"),
    on: { power: 2100 },
    off: { power: 0 },
  },

  // ----------------------------------------------- SmartThings and Miele
  samsungTv: {
    ...published("smartthings", "Samsung TV"),
    on: { power: true, volume: 12, mute: false, input_source: "HDMI1", picture_mode: "Movie" },
    off: { power: false, volume: 12, mute: false, input_source: "HDMI1", picture_mode: "Movie" },
  },
  samsungWasher: {
    ...published("smartthings", "Samsung Washer"),
    on: { power: true, state: "running", job_phase: "wash", progress: 40, remaining_time: 52 },
    off: { power: false, state: "ready", job_phase: "none", progress: 0, remaining_time: 0 },
  },
  /** A dryer or a dishwasher: SmartThings gives nothing but its on/off. */
  samsungDryer: {
    ...published("smartthings", "Plug"),
    on: { power: true },
    off: { power: false },
  },
  mieleWasher: {
    ...published("miele", "washing machine"),
    on: {
      detergent_level_1: 70,
      detergent_level_2: 45,
      state: "running",
      job_phase: "rinse",
      progress: 60,
      remaining_time: 30,
      program: "Coton",
      door: "closed",
    },
    off: { state: "off", job_phase: "none", progress: 0, remaining_time: 0, door: "closed" },
  },

  // ---------------------------------------------------------- Thermostats
  panasonicAc: {
    ...published("panasonic_cc", "air conditioner"),
    on: {
      airSwingUD: "mid",
      airSwingLR: "mid",
      nanoe: "off",
      power: true,
      operationMode: "heat",
      targetTemperature: 21,
      insideTemperature: 20,
      outsideTemperature: 5,
      fanSpeed: "auto",
      ecoMode: "auto",
    },
    off: {
      airSwingUD: "mid",
      airSwingLR: "mid",
      nanoe: "off",
      power: false,
      operationMode: "heat",
      targetTemperature: 21,
      insideTemperature: 18,
      outsideTemperature: 5,
      fanSpeed: "auto",
      ecoMode: "auto",
    },
  },
  mczStove: {
    ...published("mcz_maestro", "stove"),
    on: {
      power: true,
      stoveState: "running_p3",
      insideTemperature: 19,
      targetTemperature: 20,
      profile: "comfort",
      ecoMode: false,
    },
    off: {
      power: false,
      stoveState: "off",
      insideTemperature: 17,
      targetTemperature: 20,
      profile: "comfort",
      ecoMode: false,
    },
  },
  /** Comelit WTHE001 through SUPLA: a setpoint, and nothing to switch it. */
  suplaThermostat: {
    ...published("supla_mqtt", "thermostat"),
    on: {
      is_on: true,
      temperature: 19.5,
      humidity: 50,
      temperature_setpoint: 21,
      mode: "heat",
      action: "heating",
    },
    off: {
      is_on: false,
      temperature: 19.5,
      humidity: 50,
      temperature_setpoint: 17,
      mode: "off",
      action: "off",
    },
  },
  /** A Tuya thermostat read on the local network, on/off still called `power`. */
  ledluxThermostat: {
    ...published("smart_life", "local ledlux-thermostat", {
      switch: TRUE_FALSE,
      temp_set: { step: 0.5 },
      child_lock: TRUE_FALSE,
    }),
    on: { switch: true, temp_set: 20, temp_current: 19.5, child_lock: false },
    off: { switch: false, temp_set: 20, temp_current: 18, child_lock: false },
  },

  // -------------------------------------------------- Smart Life, ESPHome
  smartLifePlug: {
    ...published("smart_life", "local metering-plug", { switch_1: TRUE_FALSE }),
    on: { switch_1: true, power: 95, current: 0.4, voltage: 230 },
    off: { switch_1: false, power: 0, current: 0, voltage: 230 },
  },
  /** An ESPHome switch: the order is a relay's, the reading is generic. */
  esphomeSwitch: {
    from: "esphome 0.2.0, src/esphome-map.ts describeEntity (Switch)",
    data: [bool("rele_pompa", "generic")],
    orders: [order("rele_pompa", "boolean", "toggle_power")],
    on: { rele_pompa: true },
    off: { rele_pompa: false },
  },
  esphomeLight: {
    from: "esphome 0.2.0, src/esphome-map.ts describeEntity (Light)",
    data: [
      bool("luce_studio", "light_state"),
      num("luce_studio_brightness", "light_brightness", "%"),
    ],
    orders: [
      order("luce_studio", "boolean", "light_toggle"),
      order("luce_studio_brightness", "number", "set_brightness", PERCENT),
    ],
    on: { luce_studio: true, luce_studio_brightness: 50 },
    off: { luce_studio: false, luce_studio_brightness: 50 },
  },

  // --------------------------------------------------------------- Energy
  shellyMeter: {
    ...published("shelly_mqtt", "channel"),
    on: { power: 640, voltage: 232, current: 2.8 },
    off: { power: 0, voltage: 232, current: 0 },
  },
  enphaseInverter: {
    ...published("enphase-envoy", "inverter"),
    on: { power: 280, dc_voltage: 34, dc_current: 8.2, ac_voltage: 236, temperature: 41 },
    off: { power: 0, dc_voltage: 0, dc_current: 0, ac_voltage: 236, temperature: 12 },
  },
  /** APsystems DS3: one inverter, two panels. */
  apsystemsInverter: {
    from: "apsystems 0.4.0, src/apsystems-parser.ts",
    data: [
      num("power", "power", "W"),
      num("energy", "energy", "Wh"),
      num("ac_voltage", "voltage", "V"),
      num("frequency", "generic", "Hz"),
      num("inverter_temp", "temperature_device", "C"),
      num("signal", "rssi", "%"),
      ...[1, 2].flatMap((n) => [
        num(`ch${n}_voltage`, "voltage", "V"),
        num(`ch${n}_current`, "current", "A"),
        num(`ch${n}_power`, "power", "W"),
        num(`ch${n}_energy`, "energy", "Wh"),
      ]),
      text("serial"),
    ],
    orders: [],
    on: {
      power: 600,
      inverter_temp: 40,
      ch1_voltage: 33,
      ch1_current: 9,
      ch1_power: 310,
      ch2_voltage: 32,
      ch2_current: 9,
      ch2_power: 290,
    },
    off: {
      power: 0,
      inverter_temp: 10,
      ch1_voltage: 0,
      ch1_current: 0,
      ch1_power: 0,
      ch2_voltage: 0,
      ch2_current: 0,
      ch2_power: 0,
    },
  },
  zendureBattery: {
    from: "zendure (spec 004), src/report.ts DATA",
    data: [
      num("battery_power", "battery_power", "W"),
      num("battery_level", "home_battery_level", "%"),
      num("temperature", "temperature_device", "°C"),
      num("pack_power", "generic", "W"),
      num("battery_setpoint", "battery_setpoint", "W"),
      num("min_level", "generic", "%"),
      bool("calibrating", "generic"),
      num("cell_voltage_min", "battery_cell_voltage", "V"),
      num("cell_voltage_max", "battery_cell_voltage", "V"),
      num("pack_voltage", "generic", "V"),
      num("rssi", "rssi", "dBm"),
    ],
    orders: [
      {
        key: "battery_setpoint",
        type: "number",
        category: "set_battery_power",
        unit: "W",
        min: -900,
        max: 2400,
      },
    ],
    on: {
      battery_power: 800,
      battery_level: 62,
      temperature: 24,
      pack_power: 790,
      battery_setpoint: 800,
      cell_voltage_min: 3.31,
      cell_voltage_max: 3.33,
      pack_voltage: 49.8,
    },
    off: {
      battery_power: -450,
      battery_level: 40,
      temperature: 24,
      pack_power: -460,
      battery_setpoint: -450,
      cell_voltage_min: 3.2,
      cell_voltage_max: 3.24,
      pack_voltage: 48.3,
    },
  },
  upsEaton: {
    ...published("nut", "ups"),
    on: {
      battery_voltage: 27.1,
      input_voltage: 231,
      output_voltage: 230,
      input_frequency: 50,
      status_flags: "OL",
      discharging: false,
      replace_battery: false,
      calibrating: false,
      alarm: false,
      status: "online",
      battery_charge: 100,
      battery_runtime: 1800,
      load: 22,
    },
    off: {
      status_flags: "OB",
      discharging: true,
      status: "on_battery",
      battery_charge: 71,
      battery_runtime: 900,
      load: 22,
    },
  },

  // -------------------------------------------------------------- Vehicle
  depowCharger: {
    ...published("tuya", "ev charger", { charge: TRUE_FALSE }),
    on: {
      sessionDuration: 3600,
      lastSessionEnergy: 12.5,
      status: "charging",
      vehicle: "charging",
      charge: true,
      power: 3700,
      current: 16,
      voltage: 230,
      temperature: 31,
      currentSetpoint: 16,
      sessionEnergy: 4.2,
    },
    off: {
      sessionDuration: 0,
      status: "plugged_in",
      vehicle: "connected",
      charge: false,
      power: 0,
      current: 0,
      voltage: 230,
      temperature: 20,
      currentSetpoint: 16,
      sessionEnergy: 0,
    },
  },
  renaultCar: {
    ...published("renault", "car"),
    on: {
      reported_at: HALF_AN_HOUR_AGO,
      fuel_range: 500,
      fuel_quantity: 40,
      battery_level: 55,
      range: 210,
      plugged: true,
      charging_state: "charging",
      charge_power: 3600,
      at_home: true,
      mileage: 12000,
      charge_limit: 80,
    },
    off: {
      reported_at: HALF_AN_HOUR_AGO,
      battery_level: 80,
      range: 300,
      plugged: false,
      charging_state: "unplugged",
      charge_power: 0,
      at_home: false,
      mileage: 12010,
      charge_limit: 80,
    },
  },

  // ------------------------------------------------------ Gates, displays
  /** A blind gate: one button, nothing that says where the gate is. */
  somfyGate: {
    ...published("somfy-rts", "gate"),
    on: {},
    off: {},
  },
  somfyShutter: {
    ...published("somfy-rts", "shutter"),
    on: { shutter_position: 100 },
    off: { shutter_position: 0 },
  },
  energyDisplay: {
    ...published("displays", "display"),
    on: {
      sleep_s: 60,
      firmware_version: "1.4.0",
      uptime: 3600,
      rssi: -60,
      language: "fr",
      brightness: 80,
    },
    off: { firmware_version: "1.4.0", uptime: 3600, rssi: -60, language: "fr", brightness: 0 },
  },
  netatmoCamera: {
    ...published("netatmo_camera", "NOC"),
    on: { snapshot_url: "http://camera/snapshot", monitoring: true, light_mode: "auto" },
    off: { snapshot_url: "http://camera/snapshot", monitoring: false, light_mode: "auto" },
  },
  /** Turns, zooms, keeps positions, and detects by itself. */
  movingCamera: {
    from: "spec 261, docs/technical/plugin-development.md: no published package declares it yet",
    data: [
      text("snapshot_url", "camera_snapshot_url"),
      bool("monitoring", "camera_monitoring"),
      { key: "presets", type: "json", category: "camera_presets" },
      bool("own_detection", "camera_detection_enabled"),
    ],
    orders: [
      order("monitoring", "boolean", "set_camera_monitoring"),
      order("ptz", "enum", "move_camera", {
        enumValues: ["up", "down", "left", "right", "zoom_in", "zoom_out"],
      }),
      order("preset_go", "text", "go_to_camera_preset"),
      order("preset_save", "text", "save_camera_preset"),
      order("preset_delete", "text", "delete_camera_preset"),
      order("own_detection", "boolean", "set_camera_detection_enabled"),
    ],
    on: {
      snapshot_url: "http://camera/snapshot",
      monitoring: true,
      presets: [
        { id: "1", name: "Gate" },
        { id: "2", name: "Garden" },
      ],
      own_detection: true,
    },
    off: { monitoring: false, own_detection: false },
  },

  // ----------------------------------------------------- Pool and weather
  poolHeatPump: {
    ...published("polytropic_master", "heat pump"),
    on: { water_temperature: 26, outdoor_temperature: 22, mode: "SMART", setpoint: 28 },
    off: { water_temperature: 24, outdoor_temperature: 22, mode: "OFF", setpoint: 28 },
  },
  netatmoIndoor: {
    ...published("netatmo_weather", "NAModule4"),
    on: { battery: 55, temperature: 20.7, humidity: 45, co2: 600 },
    off: { battery: 55, temperature: 17.2, humidity: 52, co2: 420 },
  },
  netatmoOutdoor: {
    ...published("netatmo_weather", "NAModule1"),
    on: { battery: 70, temperature: 12.4, humidity: 71 },
    off: { battery: 70, temperature: 3, humidity: 90 },
  },
  netatmoWind: {
    ...published("netatmo_weather", "NAModule2"),
    on: { battery: 60, wind_strength: 14, wind_angle: 180, gust_strength: 32, gust_angle: 190 },
    off: { battery: 60, wind_strength: 0, wind_angle: 0, gust_strength: 0, gust_angle: 0 },
  },
  openMeteo: {
    ...published("weather-forecast", "forecast"),
    on: Object.fromEntries(
      forecastDays.flatMap((n) => [
        [`j${n}_condition`, "sunny"],
        [`j${n}_temp_min`, 5 + n],
        [`j${n}_temp_max`, 15 + n],
        [`j${n}_rain_prob`, 10],
        [`j${n}_wind_gusts`, 20],
      ]),
    ),
    off: {},
  },
} as const satisfies Record<string, NetDevice>;

export type NetDeviceName = keyof typeof DEVICES;

export const netDevice = (name: NetDeviceName): NetDevice => DEVICES[name] as NetDevice;

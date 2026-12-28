// ============================================================
// The equipment safety net: what the published plugins declare
//
// Every device below is copied from a plugin's own discovery code, former
// category names included (`light_state`, `light_toggle`: packages released
// before Sowel 1.109.0 still send them). `from` says where it was read, in the
// versions published on 2026-12-28.
//
// Pure data, no import that runs: the interface's tests load this file too.
// ============================================================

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
const LEGRAND = "legrand_control 2.2.1, src/index.ts (Home + Control modules)";
const NETATMO_WEATHER = "netatmo_weather 2.4.0, src/index.ts mapModuleToDiscovered";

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
const PANASONIC_FAN = ["auto", "low", "lowMid", "mid", "highMid", "high"];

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
  z2mShutter: {
    from: Z2M,
    data: [word("state", "generic", MOVES), num("position", "shutter_position", "%")],
    orders: [
      order("state", "enum", "shutter_move", { enumValues: MOVES }),
      order("position", "number", "set_shutter_position", PERCENT),
    ],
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
    from: "zigbee2mqtt 2.13.1, src/pj1203a.ts CHANNEL_DATA",
    data: [
      num("power", "power", "W"),
      num("voltage", "voltage", "V"),
      num("current", "current", "A"),
      num("power_factor", "generic", "%"),
      num("energy_forward", "energy", "Wh"),
      num("energy_reverse", "energy", "Wh"),
      num("energy", "energy", "Wh"),
    ],
    orders: [],
    on: { power: 850, voltage: 231, current: 3.7, power_factor: 98 },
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
    from: LEGRAND,
    data: [bool("on", "on_off_state")],
    orders: [order("on", "boolean", "light_toggle")],
    on: { on: true },
    off: { on: false },
  },
  legrandDimmer: {
    from: LEGRAND,
    data: [bool("on", "on_off_state"), num("brightness", "light_brightness", "%")],
    orders: [
      order("on", "boolean", "light_toggle"),
      order("brightness", "number", "set_brightness", PERCENT),
    ],
    on: { on: true, brightness: 40 },
    off: { on: false, brightness: 40 },
  },
  /** Bubendorff NBR: no STOP, and its position is not the order's key. */
  legrandShutter: {
    from: LEGRAND,
    data: [num("current_position", "shutter_position", "%")],
    orders: [
      order("target_position", "number", "set_shutter_position", PERCENT),
      order("state", "text", "shutter_move", { enumValues: ["OPEN", "CLOSE"] }),
    ],
    on: { current_position: 100 },
    off: { current_position: 0 },
  },
  /** NLPC meter: `demand_30min`, a half-hour average, is a `power` too. */
  legrandMeter: {
    from: "legrand_energy 2.1.1, src/index.ts mapMeterToDiscovered",
    data: [
      num("power", "power", "W"),
      num("energy", "energy", "Wh"),
      num("autoconso", "energy", "Wh"),
      num("injection", "energy", "Wh"),
      num("demand_30min", "power", "W"),
    ],
    orders: [],
    on: { power: 1500, demand_30min: 600 },
    off: { power: -300, demand_30min: 200 },
  },
  legrandClamp: {
    from: LEGRAND,
    data: [num("power", "power", "W")],
    orders: [],
    on: { power: 2100 },
    off: { power: 0 },
  },

  // ----------------------------------------------- SmartThings and Miele
  samsungTv: {
    from: "smartthings 2.2.0, src/index.ts buildDiscoveredDevice (TV)",
    data: [
      bool("power", "on_off_state"),
      num("volume", "media_volume"),
      bool("mute", "media_mute"),
      word("input_source", "media_input"),
      word("picture_mode", "generic"),
    ],
    orders: [
      order("power", "boolean", "toggle_power"),
      order("mute", "boolean", "toggle_mute"),
      order("input_source", "enum", "set_input", { enumValues: [] }),
    ],
    on: { power: true, volume: 12, mute: false, input_source: "HDMI1", picture_mode: "Movie" },
    off: { power: false, volume: 12, mute: false, input_source: "HDMI1", picture_mode: "Movie" },
  },
  samsungWasher: {
    from: "smartthings 2.2.0, src/index.ts buildDiscoveredDevice (washer)",
    data: [
      bool("power", "on_off_state"),
      word("state", "appliance_state", ["ready", "running", "paused", "finished"]),
      word("job_phase", "cycle_phase", [
        "none",
        "pre_wash",
        "wash",
        "rinse",
        "drain",
        "spin",
        "anti_crease",
        "drying",
        "other",
      ]),
      num("progress", "cycle_progress", "%"),
      num("remaining_time", "cycle_remaining_time", "min"),
      text("remaining_time_str"),
      num("energy", "energy", "Wh"),
    ],
    orders: [],
    on: { power: true, state: "running", job_phase: "wash", progress: 40, remaining_time: 52 },
    off: { power: false, state: "ready", job_phase: "none", progress: 0, remaining_time: 0 },
  },
  /** A dryer or a dishwasher: SmartThings gives nothing but its on/off. */
  samsungDryer: {
    from: "smartthings 2.2.0, src/index.ts buildDiscoveredDevice (other)",
    data: [bool("power", "on_off_state")],
    orders: [],
    on: { power: true },
    off: { power: false },
  },
  mieleWasher: {
    from: "miele 0.2.1, src/index.ts DATA",
    data: [
      word("state", "appliance_state", [
        "off",
        "ready",
        "running",
        "paused",
        "finished",
        "failure",
        "interrupted",
      ]),
      word("job_phase", "cycle_phase", [
        "none",
        "pre_wash",
        "soak",
        "wash",
        "rinse",
        "rinse_hold",
        "drain",
        "spin",
        "anti_crease",
        "steam",
        "drying",
        "other",
      ]),
      num("progress", "cycle_progress", "%"),
      num("remaining_time", "cycle_remaining_time", "min"),
      num("energy", "energy", "Wh"),
      text("program"),
      num("spin_speed", "generic", "rpm"),
      word("door", "appliance_door", ["open", "closed"]),
      num("cycle_energy", "cycle_energy", "kWh"),
      num("cycle_water", "cycle_water", "L"),
    ],
    orders: [],
    on: {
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
    from: "panasonic_cc 2.3.3, src/index.ts mapDeviceToDiscovered",
    data: [
      bool("power", "on_off_state"),
      word("operationMode", "generic"),
      num("targetTemperature", "setpoint", "°C"),
      num("insideTemperature", "temperature", "°C"),
      num("outsideTemperature", "temperature_outdoor", "°C"),
      word("fanSpeed", "generic"),
      word("ecoMode", "generic"),
    ],
    orders: [
      order("power", "boolean", "toggle_power"),
      order("operationMode", "enum", undefined, {
        enumValues: ["auto", "dry", "cool", "heat", "fan"],
      }),
      order("targetTemperature", "number", "set_setpoint", { min: 16, max: 30, unit: "°C" }),
      order("fanSpeed", "enum", undefined, { enumValues: PANASONIC_FAN }),
      order("ecoMode", "enum", undefined, { enumValues: ["auto", "powerful", "quiet"] }),
    ],
    on: {
      power: true,
      operationMode: "heat",
      targetTemperature: 21,
      insideTemperature: 20,
      outsideTemperature: 5,
      fanSpeed: "auto",
      ecoMode: "auto",
    },
    off: {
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
    from: "mcz_maestro 2.2.0, src/index.ts mapFrameToDiscovered",
    data: [
      bool("power", "on_off_state"),
      word("stoveState", "generic"),
      num("insideTemperature", "temperature", "°C"),
      num("targetTemperature", "setpoint", "°C"),
      word("profile", "generic"),
      bool("ecoMode", "generic"),
      word("pelletSensor", "generic"),
      num("ignitionCount", "generic"),
      word("sparkPlug", "generic"),
    ],
    orders: [
      order("power", "boolean", "toggle_power"),
      order("targetTemperature", "number", "set_setpoint", { min: 5, max: 40, unit: "°C" }),
      order("profile", "enum", undefined, { enumValues: ["dynamic", "overnight", "comfort"] }),
      order("ecoMode", "boolean"),
      order("resetAlarm", "boolean"),
    ],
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
    from: "supla_mqtt 0.1.1, src/supla-parser.ts KNOWN_PROPS, src/supla-engine.ts ordersFor",
    data: [
      num("temperature", "temperature", "°C"),
      num("humidity", "humidity", "%"),
      num("temperature_setpoint", "setpoint", "°C"),
      text("mode"),
      text("action"),
    ],
    orders: [
      order("temperature_setpoint", "number", "set_setpoint", { min: 5, max: 30, unit: "°C" }),
      order("mode", "enum", undefined, { enumValues: ["auto", "heat", "off"] }),
    ],
    on: {
      temperature: 19.5,
      humidity: 50,
      temperature_setpoint: 21,
      mode: "heat",
      action: "heating",
    },
    off: {
      temperature: 19.5,
      humidity: 50,
      temperature_setpoint: 17,
      mode: "off",
      action: "off",
    },
  },
  /** A Tuya thermostat read on the local network, on/off still called `power`. */
  ledluxThermostat: {
    from: "smart_life 0.2.0, src/local/profiles/ledlux-thermostat.ts",
    data: [
      bool("switch", "power"),
      num("temp_set", "setpoint", "°C"),
      num("temp_current", "temperature", "°C"),
      bool("child_lock", "generic"),
    ],
    orders: [
      order("switch", "boolean", "toggle_power", { valueOn: true, valueOff: false }),
      order("temp_set", "number", "set_setpoint", { min: 5, max: 35, step: 0.5, unit: "°C" }),
      order("child_lock", "boolean", "generic", { valueOn: true, valueOff: false }),
    ],
    on: { switch: true, temp_set: 20, temp_current: 19.5, child_lock: false },
    off: { switch: false, temp_set: 20, temp_current: 18, child_lock: false },
  },

  // -------------------------------------------------- Smart Life, ESPHome
  smartLifePlug: {
    from: "smart_life 0.2.0, src/local/profiles/metering-plug.ts",
    data: [
      bool("switch_1", "light_state"),
      num("power", "power", "W"),
      num("current", "current", "A"),
      num("voltage", "voltage", "V"),
      num("energy", "energy", "Wh"),
    ],
    orders: [order("switch_1", "boolean", "toggle_power", { valueOn: true, valueOff: false })],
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
    from: "shelly_mqtt 1.4.0, src/shelly-plugin.ts CHANNEL_DATA_DEF",
    data: [
      num("power", "power", "W"),
      num("voltage", "voltage", "V"),
      num("current", "current", "A"),
      num("energy_forward", "energy", "Wh"),
      num("energy_reverse", "energy", "Wh"),
      num("energy", "energy", "Wh"),
    ],
    orders: [],
    on: { power: 640, voltage: 232, current: 2.8 },
    off: { power: 0, voltage: 232, current: 0 },
  },
  enphaseInverter: {
    from: "enphase-envoy 0.1.3, src/parsers.ts inverterDevice",
    data: [
      num("power", "power", "W"),
      num("energy", "energy", "Wh"),
      num("energy_total", "generic", "Wh"),
      num("energy_today", "generic", "Wh"),
      num("max_power", "generic", "W"),
      num("dc_voltage", "voltage", "V"),
      num("dc_current", "current", "A"),
      num("ac_voltage", "voltage", "V"),
      num("temperature", "temperature_device", "C"),
      text("serial"),
      text("last_report"),
    ],
    orders: [],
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
    from: "zendure (unreleased), src/report.ts READINGS",
    data: [
      num("battery_power", "battery_power", "W"),
      num("battery_level", "home_battery_level", "%"),
      num("temperature", "temperature_device", "°C"),
      num("pack_power", "generic", "W"),
      num("min_level", "generic", "%"),
      bool("calibrating", "generic"),
      num("rssi", "rssi", "dBm"),
    ],
    orders: [],
    on: { battery_power: 800, battery_level: 62, temperature: 24, pack_power: 790 },
    off: { battery_power: -450, battery_level: 40, temperature: 24, pack_power: -460 },
  },
  upsEaton: {
    from: "nut 0.2.0, src/nut-parser.ts NUMERIC_FIELDS",
    data: [
      word("status", "ups_status", [
        "online",
        "on_battery",
        "bypass",
        "overload",
        "low_battery",
        "offline",
      ]),
      num("battery_charge", "battery", "%"),
      num("battery_runtime", "battery_runtime", "s"),
      num("input_voltage", "voltage", "V"),
      num("load", "ups_load", "%"),
      num("real_power", "generic", "W"),
      num("ups_temperature", "temperature_device", "C"),
      text("status_flags"),
      bool("charging", "generic"),
    ],
    orders: [],
    on: { status: "online", battery_charge: 100, battery_runtime: 1800, load: 22 },
    off: { status: "on_battery", battery_charge: 71, battery_runtime: 900, load: 22 },
  },

  // -------------------------------------------------------------- Vehicle
  depowCharger: {
    from: "tuya 0.2.1, src/profiles/depow-v2.ts discovery",
    data: [
      word("status", "generic", [
        "sleep",
        "idle",
        "plugged_in",
        "charging",
        "waiting",
        "fault",
        "paused",
        "charged",
        "unknown",
      ]),
      word("vehicle", "ev_vehicle_state", ["disconnected", "connected", "charging"]),
      bool("charge", "appliance_state"),
      num("power", "power", "W"),
      num("energy", "energy", "Wh"),
      num("current", "current", "A"),
      num("voltage", "voltage", "V"),
      num("temperature", "temperature_device", "°C"),
      num("currentSetpoint", "ev_charge_current", "A"),
      num("maxCurrent", "generic", "A"),
      word("plugInAction", "generic", ["prompt", "charge", "idle"]),
      num("sessionEnergy", "ev_session_energy", "kWh"),
    ],
    orders: [
      order("charge", "boolean", "toggle_power", { valueOn: true, valueOff: false }),
      order("current", "number", "set_ev_charge_current", { min: 6, max: 32, unit: "A" }),
      order("plugInAction", "enum", undefined, { enumValues: ["prompt", "charge", "idle"] }),
    ],
    on: {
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
    from: "renault 0.3.0, src/vehicle.ts discovered",
    data: [
      num("battery_level", "ev_battery_level", "%"),
      num("range", "ev_range", "km"),
      bool("plugged", "ev_plugged"),
      word("charging_state", "ev_charging_state", [
        "unplugged",
        "idle",
        "scheduled",
        "waiting",
        "charging",
        "completed",
        "error",
      ]),
      num("charge_power", "ev_charge_power", "W"),
      bool("at_home", "ev_at_home"),
      num("mileage", "ev_mileage", "km"),
      num("charge_limit", "ev_charge_limit", "%"),
    ],
    orders: [
      order("wake", "boolean", "ev_wake"),
      order("refresh", "boolean", "ev_refresh"),
      order("charge_start", "boolean", "ev_charge_start"),
      order("charge_limit", "number", "set_ev_charge_limit", { min: 50, max: 100, unit: "%" }),
    ],
    on: {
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
    from: "somfy-rts 1.3.0, src/somfy-rts-plugin.ts discoveredRemote (gate)",
    data: [],
    orders: [order("gate_trigger", "enum", "gate_trigger", { enumValues: ["TOGGLE"] })],
    on: {},
    off: {},
  },
  somfyShutter: {
    from: "somfy-rts 1.3.0, src/somfy-rts-plugin.ts discoveredRemote (shutter)",
    ...tasmotaShutter("shutter"),
    on: { shutter_position: 100 },
    off: { shutter_position: 0 },
  },
  energyDisplay: {
    from: "displays 0.4.0, src/parse-state.ts",
    data: [
      text("firmware_version", "firmware_version"),
      num("uptime", "uptime", "s"),
      text("hostname"),
      text("ip_address"),
      num("rssi", "rssi", "dBm"),
      text("language", "language"),
      num("brightness", "display_brightness", "%"),
    ],
    orders: [
      order("language", "text", "set_language"),
      order("brightness", "number", "set_display_brightness", PERCENT),
      order("wake", "boolean", "display_wake"),
    ],
    on: { firmware_version: "1.4.0", uptime: 3600, rssi: -60, language: "fr", brightness: 80 },
    off: { firmware_version: "1.4.0", uptime: 3600, rssi: -60, language: "fr", brightness: 0 },
  },
  netatmoCamera: {
    from: "netatmo_camera 1.2.1, src/index.ts mapCameraToDiscovered (NOC, floodlight)",
    data: [
      text("snapshot_url", "camera_snapshot_url"),
      bool("monitoring", "camera_monitoring"),
      {
        ...text("detection", "camera_detection"),
        enumValues: ["human", "animal", "vehicle"],
      },
      { ...text("stream_url", "camera_stream_url"), unit: "hls" },
      word("light_mode", "camera_light_mode", ["auto", "on", "off"]),
    ],
    orders: [
      order("monitoring", "boolean", "set_camera_monitoring"),
      order("light_mode", "enum", "set_camera_light_mode", { enumValues: ["auto", "on", "off"] }),
    ],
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
    from: "polytropic_master 1.0.1, src/polytropic-plugin.ts registerDevice",
    data: [
      num("water_temperature", "pool_water_temperature", "°C"),
      num("outdoor_temperature", "temperature_outdoor", "°C"),
      word("mode", "appliance_state", ["OFF", "SMART", "BOOST", "ECO"]),
      num("setpoint", "pool_temperature_setpoint", "°C"),
    ],
    orders: [
      order("setpoint", "number", "set_pool_temperature_setpoint", {
        min: 10,
        max: 30,
        unit: "°C",
      }),
    ],
    on: { water_temperature: 26, outdoor_temperature: 22, mode: "SMART", setpoint: 28 },
    off: { water_temperature: 24, outdoor_temperature: 22, mode: "OFF", setpoint: 28 },
  },
  netatmoIndoor: {
    from: `${NETATMO_WEATHER} (NAModule4)`,
    data: [
      num("battery", "battery", "%"),
      num("temperature", "temperature", "°C"),
      num("humidity", "humidity", "%"),
      num("co2", "co2", "ppm"),
    ],
    orders: [],
    on: { battery: 55, temperature: 20.7, humidity: 45, co2: 600 },
    off: { battery: 55, temperature: 17.2, humidity: 52, co2: 420 },
  },
  netatmoOutdoor: {
    from: `${NETATMO_WEATHER} (NAModule1)`,
    data: [
      num("battery", "battery", "%"),
      num("temperature", "temperature_outdoor", "°C"),
      num("humidity", "humidity_outdoor", "%"),
    ],
    orders: [],
    on: { battery: 70, temperature: 12.4, humidity: 71 },
    off: { battery: 70, temperature: 3, humidity: 90 },
  },
  netatmoWind: {
    from: `${NETATMO_WEATHER} (NAModule2)`,
    data: [
      num("battery", "battery", "%"),
      num("wind_strength", "wind", "km/h"),
      num("wind_angle", "wind", "°"),
      num("gust_strength", "wind", "km/h"),
      num("gust_angle", "wind", "°"),
    ],
    orders: [],
    on: { battery: 60, wind_strength: 14, wind_angle: 180, gust_strength: 32, gust_angle: 190 },
    off: { battery: 60, wind_strength: 0, wind_angle: 0, gust_strength: 0, gust_angle: 0 },
  },
  openMeteo: {
    from: "weather-forecast 2.3.0, src/index.ts buildForecastDataDefs",
    data: [
      ...forecastDays.flatMap((n) => [
        word(`j${n}_condition`, "weather_condition"),
        num(`j${n}_temp_min`, "temperature_outdoor", "°C"),
        num(`j${n}_temp_max`, "temperature_outdoor", "°C"),
        num(`j${n}_rain_prob`, "rain", "%"),
        num(`j${n}_wind_gusts`, "wind", "km/h"),
      ]),
      text("model_used"),
    ],
    orders: [],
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

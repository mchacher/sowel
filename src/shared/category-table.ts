// ============================================================
// What each category means (spec 268, #1625)
//
// One entry per category, and both records are exhaustive: a category added to
// the types without its entry here does not compile. The checker
// (category-check.ts) and the reference in docs/technical/data-model/devices.md
// come from this file.
//
// Pure data, usable outside the core. The interface must not import it from a
// page of the first load: the sentences are for people who write plugins.
// ============================================================

import { CAMERA_MOVES } from "./camera-contract.js";
import { UPS_STATUS_VALUES } from "./constants.js";
import {
  APPLIANCE_DOOR_VALUES,
  APPLIANCE_STATE_VALUES,
  CYCLE_PHASE_VALUES,
} from "./cycle-machine-contract.js";
import { EV_CHARGING_STATE_VALUES } from "./electric-vehicle-contract.js";
import { EV_VEHICLE_STATE_VALUES } from "./ev-charger-contract.js";
import { PILOT_WIRE_MODES } from "./heater-contract.js";
import { MEDIA_KEYS } from "./media-player-contract.js";
import { OPERATION_MODE_VALUES } from "./thermostat-contract.js";
import type { DataCategory, DataType, OrderCategory } from "./types.js";

interface CategoryRule {
  /**
   * The types accepted, the usual one first. Empty: any type. An ON / OFF enum
   * also passes for a boolean (spec 150).
   */
  types: readonly DataType[];
  /** The closed list of values, where a contract defines one. */
  values?: readonly string[];
  /** Outside the unit or the list, Sowel still shows the value rightly or nearly so. */
  tolerant?: true;
  /** One sentence for who writes a plugin. */
  meaning: string;
}

export interface DataCategoryRule extends CategoryRule {
  /** The unit Sowel reads the number in: it never converts. */
  unit?: string;
  /** Other units that raise nothing: a spelling (`C`), or a second quantity (`%` for rain). */
  accepts?: readonly string[];
  /** What `true` says, for a boolean. */
  whenTrue?: string;
  /**
   * For a quantity that accumulates. `increment`: what was added since the
   * previous report. `hour`: the total of one clock hour, stamped with its
   * start. Sowel adds both up. `total`: the running count itself.
   */
  counts?: "increment" | "hour" | "total";
}

export interface OrderCategoryRule extends CategoryRule {
  /** The reading that says where the order led; its unit is the order's. Null: none. */
  reading: DataCategory | null;
}

const CELSIUS = { types: ["number"], unit: "°C", accepts: ["C", "℃"] } as const;
const PERCENT = { types: ["number"], unit: "%" } as const;
const ANY: readonly DataType[] = [];

export const DATA_CATEGORIES: Readonly<Record<DataCategory, DataCategoryRule>> = {
  // --- Presence, openings, alarms
  motion: {
    types: ["boolean"],
    whenTrue: "someone is there",
    meaning: "Motion or presence in a room.",
  },
  contact_door: {
    types: ["boolean"],
    whenTrue: "closed",
    meaning:
      "The contact of a door or a gate: `true` when the contact is made, so when it is closed.",
  },
  contact_window: {
    types: ["boolean"],
    whenTrue: "closed",
    meaning: "The contact of a window, in the same direction as a door's.",
  },
  water_flow: {
    types: ["number"],
    meaning: "The flow of water through a valve, in the unit the device declares (L/min, m³/h).",
  },
  water_leak: {
    types: ["boolean"],
    whenTrue: "water detected",
    meaning: "A water leak detector.",
  },
  smoke: { types: ["boolean"], whenTrue: "smoke detected", meaning: "A smoke detector." },
  motion_sensitivity: {
    types: ["enum", "text"],
    meaning: "The sensitivity set on a motion sensor, in the sensor's own values.",
  },
  // --- Actuators
  on_off_state: {
    types: ["boolean"],
    whenTrue: "on",
    meaning: "On or off, on any equipment: a lamp, a relay, a TV.",
  },
  light_brightness: {
    types: ["number"],
    unit: "%",
    meaning:
      "A light's level, on the scale that the order's `min` and `max` give, 0 to 254 when it gives none. A level in % needs an order with `min: 0` and `max: 100`.",
  },
  light_color_temp: {
    types: ["number"],
    unit: "mired",
    tolerant: true,
    meaning: "A light's color temperature.",
  },
  light_color: { types: ANY, meaning: "A light's color, in the format of the device." },
  shutter_position: {
    ...PERCENT,
    meaning:
      "How far a shutter, a door, a window or a pool cover is open: 100 is fully open, 0 is fully closed. On an awning, 100 is extended and 0 is retracted.",
  },
  lock_state: {
    types: ["boolean", "enum", "text"],
    whenTrue: "locked",
    meaning: "A lock.",
  },
  opening_state: {
    types: ["enum", "text", "boolean"],
    whenTrue: "closed",
    meaning:
      "Whether a thing that opens is open, as a word: `OPEN`, `CLOSED`, `OPENING`, `CLOSING`, `FAULT` for a door or a window. Sowel works out a gate's from its contacts and a pool cover's from its position: publish `contact_door` or `shutter_position`.",
  },
  solar_state: {
    types: ["boolean", "enum"],
    whenTrue: "on",
    meaning:
      "The state of an equipment's second on/off channel, the one kept for the solar surplus.",
  },
  action: {
    types: ["enum", "text"],
    meaning: "A press on a button or a remote, in the device's own values.",
  },
  // --- Air, water, soil, weather
  temperature: { ...CELSIUS, meaning: "The air inside a room, and nothing else." },
  temperature_outdoor: { ...CELSIUS, meaning: "The air outside, measured or forecast." },
  temperature_device: {
    ...CELSIUS,
    meaning: "The temperature of a device itself: a chip, an inverter.",
  },
  temperature_water: { ...CELSIUS, meaning: "The water of a tank, a circuit or a pool." },
  temperature_soil: { ...CELSIUS, meaning: "The soil." },
  temperature_other: { ...CELSIUS, meaning: "Any other temperature: a freezer, a closed box." },
  humidity: { ...PERCENT, meaning: "The humidity of the air inside a room, and nothing else." },
  humidity_outdoor: { ...PERCENT, meaning: "The humidity of the air outside." },
  humidity_soil: { ...PERCENT, meaning: "The moisture of the soil." },
  humidity_other: { ...PERCENT, meaning: "Any other humidity: a cellar box, a cabinet." },
  pressure: {
    types: ["number"],
    unit: "hPa",
    accepts: ["mbar"],
    tolerant: true,
    meaning: "The atmospheric pressure.",
  },
  luminosity: {
    types: ["number"],
    unit: "lx",
    accepts: ["lux"],
    meaning: "The light received by a sensor.",
  },
  co2: { types: ["number"], unit: "ppm", meaning: "Carbon dioxide in the air." },
  voc: {
    types: ["number"],
    meaning: "Volatile organic compounds, in the unit the sensor declares (ppb, µg/m³).",
  },
  noise: {
    types: ["number"],
    unit: "dB",
    accepts: ["dBA", "dB(A)"],
    tolerant: true,
    meaning: "The noise level.",
  },
  rain: {
    types: ["number"],
    unit: "mm",
    accepts: ["%"],
    counts: "hour",
    meaning:
      "The rain of one clock hour, under the key `rain`, sent with `sourceTimestamp` at the start of that hour: without it, each repeat is added again. The running totals are `sum_rain_1`, `sum_rain_24` and `rain_today`, and a forecast probability is in %.",
  },
  wind: {
    types: ["number"],
    unit: "km/h",
    accepts: ["°"],
    tolerant: true,
    meaning: "The speed of the wind or its gusts, or its direction in degrees.",
  },
  weather_condition: {
    types: ["enum", "text"],
    meaning:
      "The weather in one word: `sunny`, `partly_cloudy`, `cloudy`, `foggy`, `rainy`, `snowy`, `stormy`.",
  },
  // --- Electricity
  power: {
    types: ["number"],
    unit: "W",
    meaning:
      "The power now, positive when drawn, and when produced on a production meter. On the grid meter, positive when importing and negative when exporting. On or off is `on_off_state`.",
  },
  energy: {
    types: ["number"],
    unit: "Wh",
    counts: "increment",
    meaning:
      "The energy since the previous report, or of the period it is stamped with, with the sign of `power`: negative when the grid meter exports. A meter's total is `generic`, except under the keys `energy_forward` (imported) and `energy_reverse` (exported).",
  },
  voltage: {
    types: ["number"],
    unit: "V",
    // Hundreds of battery devices declare their cell in mV, on no metering screen.
    tolerant: true,
    meaning: "A voltage.",
  },
  current: { types: ["number"], unit: "A", meaning: "A current, measured." },
  battery: {
    ...PERCENT,
    meaning: "The battery someone replaces in a device. A low one raises an alarm.",
  },
  battery_power: {
    types: ["number"],
    unit: "W",
    meaning:
      "The power of a home battery: positive while it charges, negative while it discharges.",
  },
  battery_level: {
    ...PERCENT,
    meaning: "The charge of a battery that stores: a home's, a car's. Never `battery`.",
  },
  battery_cell_voltage: {
    types: ["number"],
    unit: "V",
    meaning:
      "The voltage of a cell inside a home battery, or of its lowest or highest one. Never `voltage`.",
  },
  battery_setpoint: {
    types: ["number"],
    unit: "W",
    meaning:
      "The power a home battery says it was asked for: positive to charge, negative to discharge, 0 at rest.",
  },
  session_energy: {
    types: ["number"],
    unit: "kWh",
    counts: "total",
    meaning: "The energy since a cycle started or a car was plugged in. Never `energy`.",
  },
  ups_status: {
    types: ["enum", "text"],
    values: UPS_STATUS_VALUES,
    meaning: "What a UPS is doing, the most serious state first when several apply.",
  },
  battery_runtime: {
    types: ["number"],
    unit: "s",
    meaning: "How long a UPS can still hold on its battery.",
  },
  ups_load: { ...PERCENT, meaning: "The load of a UPS, as a share of its nominal power." },
  // --- Heating, cooling, pool
  setpoint: { ...CELSIUS, meaning: "The target temperature: a room's, a pool's." },
  operation_mode: {
    types: ["enum", "text"],
    values: OPERATION_MODE_VALUES,
    meaning:
      "The mode of a thermostat or an air conditioner. A pool heat pump gives its maker's own words.",
  },
  pilot_wire_mode: {
    types: ["enum", "text"],
    values: PILOT_WIRE_MODES,
    meaning: "The order a heater receives on its pilot wire.",
  },
  runtime_daily: {
    types: ["number"],
    unit: "s",
    counts: "total",
    meaning: "How long a pool pump has run today. Sowel computes it.",
  },
  // --- Media players
  media_volume: {
    types: ["number"],
    meaning: "The volume, between the order's `min` and `max` (0 to 100 when it gives none).",
  },
  media_mute: { types: ["boolean"], whenTrue: "muted", meaning: "The sound is cut." },
  media_input: {
    types: ["enum", "text"],
    meaning: "The current source, with the name that `set_input` lists.",
  },
  media_channel: {
    types: ["text"],
    meaning: "The channel as a text ready to show, empty when not on live TV.",
  },
  // --- Machines that run a cycle
  appliance_state: {
    types: ["enum", "text"],
    values: APPLIANCE_STATE_VALUES,
    // Older plugins put a pool heat pump's program here: it is read as it is.
    tolerant: true,
    meaning: "What a machine is doing.",
  },
  cycle_phase: {
    types: ["enum", "text"],
    values: CYCLE_PHASE_VALUES,
    meaning: "Where the cycle is. `other`: a phase the plugin cannot name.",
  },
  cycle_progress: { ...PERCENT, meaning: "How much of the cycle is done." },
  cycle_remaining_time: { types: ["number"], unit: "min", meaning: "What is left of the cycle." },
  cycle_water: {
    types: ["number"],
    unit: "L",
    counts: "total",
    meaning: "The water used since the start of the cycle.",
  },
  appliance_door: {
    types: ["enum", "text"],
    values: APPLIANCE_DOOR_VALUES,
    meaning: "A machine's door. Never `contact_door`, which counts as an open door of the room.",
  },
  // --- Electric vehicle and its charger
  ev_vehicle_state: {
    types: ["enum", "text"],
    values: EV_VEHICLE_STATE_VALUES,
    meaning: "What a charger sees of the car.",
  },
  ev_charge_current: {
    types: ["number"],
    unit: "A",
    meaning: "The current a charger is set to. A measured current is `current`.",
  },
  ev_range: { types: ["number"], unit: "km", meaning: "How far the car can still go." },
  ev_plugged: { types: ["boolean"], whenTrue: "plugged in", meaning: "The car is plugged in." },
  ev_charging_state: {
    types: ["enum", "text"],
    values: EV_CHARGING_STATE_VALUES,
    meaning: "What the car says of its charge.",
  },
  ev_reported_at: {
    types: ["text"],
    meaning: "When the car itself last reported, as an ISO 8601 date.",
  },
  ev_at_home: { types: ["boolean"], whenTrue: "at home", meaning: "The car is at home." },
  ev_mileage: {
    types: ["number"],
    unit: "km",
    counts: "total",
    meaning: "The distance the car has covered.",
  },
  ev_charge_limit: { ...PERCENT, meaning: "The level at which the car stops its charge." },
  ev_charge_power: {
    types: ["number"],
    unit: "W",
    meaning: "The power the car says it charges at.",
  },
  // --- Cameras
  camera_snapshot_url: {
    types: ["text"],
    meaning: "The address of a still picture. Sowel keeps it private.",
  },
  camera_stream_url: {
    types: ["text"],
    meaning: "The address of the live video, its format in the unit. Sowel keeps it private.",
  },
  camera_monitoring: { types: ["boolean"], whenTrue: "watching", meaning: "The camera watches." },
  camera_light_mode: {
    types: ["enum", "text"],
    meaning: "The mode of the camera's light, in the camera's own values.",
  },
  camera_detection: {
    types: ["enum", "text"],
    meaning:
      "What was just detected, written once each time: `person`, `animal`, `vehicle`, `movement`.",
  },
  camera_detection_enabled: {
    types: ["boolean"],
    whenTrue: "it detects",
    meaning: "The camera's own detection is on. What it detects goes under `camera_detection`.",
  },
  camera_presets: {
    types: ["json"],
    meaning: "The positions saved in the camera: a list of `{ id, name }`.",
  },
  // --- Displays and devices
  firmware_version: { types: ["text"], meaning: "The version of the device's software." },
  uptime: {
    types: ["number"],
    unit: "s",
    counts: "total",
    meaning: "How long the device has been running.",
  },
  rssi: {
    types: ["number"],
    unit: "dBm",
    tolerant: true,
    meaning: "The strength of the radio signal.",
  },
  language: { types: ["text", "enum"], meaning: "The language of a display, `fr` or `en`." },
  display_brightness: { ...PERCENT, meaning: "The brightness of a display's screen." },
  generic: {
    types: ANY,
    meaning:
      "Anything else: Sowel shows it. It reads a few of them by their key, such as `battery_low` or `power_factor`: see below.",
  },
};

export const ORDER_CATEGORIES: Readonly<Record<OrderCategory, OrderCategoryRule>> = {
  toggle_power: {
    types: ["boolean", "enum"],
    reading: "on_off_state",
    meaning: "Turn on or off, on any equipment.",
  },
  // --- Lights
  set_brightness: {
    types: ["number"],
    reading: "light_brightness",
    meaning:
      "Set a light's level, between `min` and `max` (0 to 254 when none is given). In %, declare `min: 0` and `max: 100`.",
  },
  set_color_temp: {
    types: ["number"],
    reading: "light_color_temp",
    meaning: "Set a light's color temperature.",
  },
  set_color: {
    types: ANY,
    reading: "light_color",
    meaning: "Set a light's color, in the format of the device.",
  },
  // --- Shutters, gates, pool covers
  shutter_move: {
    types: ["enum", "text"],
    reading: "shutter_position",
    values: ["OPEN", "CLOSE", "STOP"],
    tolerant: true,
    meaning:
      "Move a shutter, a door or a window, or stop it: `OPEN` goes to 100, `CLOSE` to 0. An awning goes the other way: `OPEN` retracts it, to 0, and `CLOSE` extends it, to 100.",
  },
  set_shutter_position: {
    types: ["number"],
    reading: "shutter_position",
    meaning:
      "Send a shutter, a door or a window to a position: 100 is fully open, 0 is fully closed. On an awning, 100 is extended and 0 is retracted.",
  },
  wake: {
    types: ANY,
    reading: null,
    meaning: "Wake a car, or a display at the level its user last chose. No value.",
  },
  gate_trigger: {
    types: ANY,
    reading: "contact_door",
    meaning: "The impulse that opens, stops or closes a gate.",
  },
  pool_cover_move: {
    types: ["enum", "text"],
    reading: "shutter_position",
    values: ["OPEN", "CLOSE", "STOP"],
    tolerant: true,
    meaning: "Move a pool cover or stop it: `OPEN` goes to 100, `CLOSE` to 0.",
  },
  pool_cover_position: {
    types: ["number"],
    reading: "shutter_position",
    meaning: "Send a pool cover to a position: 100 is fully open, 0 is fully closed.",
  },
  // --- Heating, cooling, pool
  set_setpoint: {
    types: ["number"],
    reading: "setpoint",
    meaning: "Set the target temperature of a thermostat or a pool, with `min`, `max` and `step`.",
  },
  set_operation_mode: {
    types: ["enum", "text"],
    reading: "operation_mode",
    values: OPERATION_MODE_VALUES,
    meaning: "Set the mode of a thermostat or an air conditioner.",
  },
  set_pilot_wire_mode: {
    types: ["enum", "text"],
    reading: "pilot_wire_mode",
    values: PILOT_WIRE_MODES,
    meaning: "Give a heater its order on the pilot wire.",
  },
  solar_toggle: {
    types: ["boolean", "enum"],
    reading: "solar_state",
    meaning: "Turn on or off an equipment's second channel, the one kept for the solar surplus.",
  },
  // --- Sensors, media players
  set_motion_sensitivity: {
    types: ["enum", "text"],
    reading: "motion_sensitivity",
    meaning: "Set a motion sensor's sensitivity, in the sensor's own values.",
  },
  toggle_mute: {
    types: ["boolean", "enum"],
    reading: "media_mute",
    meaning: "Cut the sound or give it back.",
  },
  set_input: {
    types: ["enum", "text"],
    reading: "media_input",
    meaning: "Choose the source, among names a person reads.",
  },
  set_volume: {
    types: ["number"],
    reading: "media_volume",
    meaning: "Set the volume, between `min` and `max` (0 to 100 when none is given).",
  },
  media_key: {
    types: ["enum", "text"],
    reading: null,
    values: MEDIA_KEYS,
    meaning: "One press of a remote's key.",
  },
  // --- Displays
  set_language: { types: ["text", "enum"], reading: "language", meaning: "Set the language." },
  set_display_brightness: {
    types: ["number"],
    reading: "display_brightness",
    meaning: "Set the brightness of a display's screen.",
  },
  // --- Cameras
  set_camera_monitoring: {
    types: ["boolean", "enum"],
    reading: "camera_monitoring",
    meaning: "Turn the camera's watch on or off.",
  },
  set_camera_light_mode: {
    types: ["enum", "text"],
    reading: "camera_light_mode",
    meaning: "Set the mode of the camera's light, in the camera's own values.",
  },
  trigger_camera_siren: { types: ANY, reading: null, meaning: "Sound the camera's siren." },
  move_camera: {
    types: ["enum"],
    values: CAMERA_MOVES,
    reading: null,
    meaning: "Move or zoom by one small step. Declare in `enumValues` the moves the camera takes.",
  },
  go_to_camera_preset: {
    types: ["text"],
    reading: null,
    meaning: "Go to a saved position, given by its `id` in `camera_presets`.",
  },
  save_camera_preset: {
    types: ["text"],
    reading: null,
    meaning: "Save the present position under the name given.",
  },
  delete_camera_preset: {
    types: ["text"],
    reading: null,
    meaning: "Delete a saved position, given by its `id` in `camera_presets`.",
  },
  set_camera_detection_enabled: {
    types: ["boolean", "enum"],
    reading: "camera_detection_enabled",
    meaning: "Turn the camera's own detection on or off.",
  },
  // --- Electric vehicle and its charger
  set_ev_charge_current: {
    types: ["number"],
    reading: "ev_charge_current",
    meaning: "Set a charger's current, between `min` and `max`.",
  },
  set_battery_power: {
    types: ["number"],
    reading: "battery_setpoint",
    meaning:
      "Ask a home battery for a power in W, between `min` and `max`: positive to charge, negative to discharge, 0 to rest. Only Sowel's own regulation sends it. It is worth 60 s: without a new one, the plugin puts the battery at rest.",
  },
  ev_charge_start: { types: ANY, reading: null, meaning: "Start the charge. No value." },
  ev_refresh: {
    types: ANY,
    reading: null,
    meaning: "Read the car's latest report, without waking it. No value.",
  },
  set_ev_charge_limit: {
    types: ["number"],
    reading: "ev_charge_limit",
    meaning: "Set the level at which the car stops its charge.",
  },
};

import type {
  DataCategory,
  DataType,
  EnergyLoadClass,
  EquipmentFamily,
  EquipmentType,
  WidgetFamily,
} from "./types.js";

// ============================================================
// Root Zone — "Maison" is the root of the zone hierarchy
// ============================================================

/** Well-known ID for the root zone "Maison". */
export const ROOT_ZONE_ID = "00000000-0000-0000-0000-000000000001";

// ============================================================
// DataCategory inference from zigbee2mqtt expose property names
// ============================================================

/**
 * Maps z2m expose property names to DataCategory.
 * Used by category-inference.ts to determine the semantic category of a DeviceData.
 */
export const PROPERTY_TO_CATEGORY: Record<string, DataCategory> = {
  // Motion / presence
  occupancy: "motion",
  presence: "motion",

  // Temperature
  temperature: "temperature",
  device_temperature: "temperature_device",
  soil_temperature: "temperature_soil",

  // Humidity
  humidity: "humidity",
  soil_moisture: "humidity_soil",

  // Pressure
  pressure: "pressure",
  atmospheric_pressure: "pressure",

  // Luminosity
  illuminance: "luminosity",
  illuminance_lux: "luminosity",

  // Contact sensors
  contact: "contact_door", // Default to door; can be overridden per device

  // Light state
  state: "light_state", // context-dependent, refined by device type check

  // Light brightness
  brightness: "light_brightness",

  // Light color temperature
  color_temp: "light_color_temp",

  // Light color
  color: "light_color",
  color_xy: "light_color",
  color_hs: "light_color",

  // Shutter / cover
  position: "shutter_position",
  cover_position: "shutter_position",

  // Lock
  lock_state: "lock_state",
  child_lock: "lock_state",

  // Battery
  battery: "battery",
  // NOT "battery": that category's contract is a numeric percentage
  // (CATEGORY_EXPECTED_TYPE), and this is a boolean flag. Mapping it there made
  // every discovery log a contract violation, and made the device list show the
  // flag instead of a level for sensors whose numeric battery stays null.
  // `isBatteryData` matches it by key, so the low-battery monitor (spec 143) is
  // unaffected.
  battery_low: "generic",

  // Power / energy
  power: "power",
  power_on_behavior: "generic",
  energy: "energy",
  voltage: "voltage",
  current: "current",

  // Water leak
  water_leak: "water_leak",

  // Smoke
  smoke: "smoke",

  // Air quality
  co2: "co2",
  voc: "voc",

  // Noise
  noise: "noise",

  // Wind
  wind_strength: "wind",
  wind_angle: "wind",
  gust_strength: "wind",
  gust_angle: "wind",

  // Rain
  rain: "rain",
  sum_rain_1: "rain",
  sum_rain_24: "rain",

  // Button / remote action
  action: "action",

  // LoRa sensors (lora2mqtt data keys)
  BMP180_T: "temperature",
  BMP180_P: "pressure",
  SCD30_T: "temperature",
  SCD30_CO2: "co2",
  SCD30_HR: "humidity",
  vcc: "voltage",
};

// ============================================================
// Category → expected DataType contract (spec 150)
// ============================================================

/**
 * Canonical JS type each semantic DataCategory is expected to carry.
 * Used at discovery to flag a plugin declaring a contradictory type
 * (warn only — never a hard rejection). Categories with no stable type
 * contract (generic, action, media_input, weather_condition, ...) are
 * deliberately absent.
 */
export const CATEGORY_EXPECTED_TYPE: Partial<Record<DataCategory, DataType>> = {
  motion: "boolean",
  contact_door: "boolean",
  contact_window: "boolean",
  water_leak: "boolean",
  smoke: "boolean",
  light_state: "boolean",
  camera_monitoring: "boolean",
  media_mute: "boolean",
  temperature: "number",
  temperature_outdoor: "number",
  temperature_device: "number",
  temperature_water: "number",
  temperature_soil: "number",
  temperature_other: "number",
  humidity: "number",
  humidity_outdoor: "number",
  humidity_soil: "number",
  humidity_other: "number",
  pressure: "number",
  luminosity: "number",
  battery: "number",
  // Spec 156 — UPS. `ups_status` is intentionally absent: a plugin may declare
  // it `enum` (closed set) or `text`, and this map exists to flag contract
  // violations, not to force one wire type onto a categorical value.
  battery_runtime: "number",
  ups_load: "number",
  // Spec 182 — EV charger. `ev_vehicle_state` is absent for the same reason as
  // `ups_status`: a closed set a plugin may carry as `enum` or `text`.
  ev_charge_current: "number",
  ev_session_energy: "number",
  // Spec 183 — electric vehicle (`ev_charging_state` and `ev_reported_at`
  // left out: a closed set and a timestamp a plugin may carry as text).
  ev_battery_level: "number",
  ev_range: "number",
  ev_plugged: "boolean",
  ev_at_home: "boolean",
  ev_mileage: "number",
  ev_charge_limit: "number",
  ev_charge_power: "number",
  // Spec 246 — `cycle_phase` and `appliance_door` are closed sets, left out
  // for the same reason as `ups_status`.
  cycle_progress: "number",
  cycle_remaining_time: "number",
  cycle_energy: "number",
  cycle_water: "number",
  power: "number",
  energy: "number",
  voltage: "number",
  current: "number",
  co2: "number",
  voc: "number",
  noise: "number",
  rain: "number",
  wind: "number",
  uv: "number",
  solar_radiation: "number",
  setpoint: "number",
  shutter_position: "number",
  light_brightness: "number",
  media_volume: "number",
  pool_water_temperature: "number",
  pool_temperature_setpoint: "number",
  runtime_daily: "number",
  display_brightness: "number",
  rssi: "number",
  uptime: "number",
};

// ============================================================
// Z2M expose type → DataType mapping
// ============================================================

export const Z2M_TYPE_TO_DATA_TYPE: Record<string, DataType> = {
  binary: "boolean",
  numeric: "number",
  enum: "enum",
  text: "text",
  composite: "json",
  list: "json",
};

// ============================================================
// LoRa2MQTT type → DataType mapping
// ============================================================

export const LORA_TYPE_TO_DATA_TYPE: Record<string, DataType> = {
  numeric: "number",
  binary: "boolean",
  enum: "enum",
};

// ============================================================
// Z2M expose access bitmask
// ============================================================

/** Expose access: the property publishes state (readable) */
export const Z2M_ACCESS_STATE = 0b001; // 1

/** Expose access: the property accepts /set commands (writable) */
export const Z2M_ACCESS_SET = 0b010; // 2

/** Expose access: the property supports /get requests */
export const Z2M_ACCESS_GET = 0b100; // 4

// ============================================================
// Properties whose "state" category depends on device context
// ============================================================

/**
 * Properties that map to "light_state" only when the device is a light.
 * For non-light devices (switches, plugs), "state" maps to "generic".
 */
export const LIGHT_INDICATOR_PROPERTIES = new Set([
  "brightness",
  "color_temp",
  "color",
  "color_xy",
  "color_hs",
]);

// ============================================================
// Widget Family → EquipmentType mapping
// ============================================================

/** Spec 208 — the equipment families a switch may be given (`Equipment.family`). */
export const EQUIPMENT_FAMILIES: readonly EquipmentFamily[] = [
  "lighting",
  "openings",
  "climate",
  "water",
  "energy",
  "sensors",
];

export const WIDGET_FAMILY_TYPES: Record<WidgetFamily, EquipmentType[]> = {
  lights: ["light_onoff", "light_dimmable", "light_color"],
  shutters: ["shutter"],
  awnings: ["awning"],
  heating: ["thermostat", "heater"],
  sensors: ["sensor"],
  water: ["water_valve"],
  pool: ["pool_pump", "pool_cover", "pool_heat_pump"],
  // Spec 120 — Sowel-supervised displays.
  displays: ["display"],
  // Spec 153 — mechanical ventilation (VMC).
  ventilation: ["vmc"],
  // Spec 156 — power protection (UPS). Spec 182 — EV chargers.
  power: ["ups", "ev_charger"],
};

// ============================================================
// Equipment availability — streaming categories (spec 116)
// ============================================================

/**
 * Categories where the device pushes a value at regular intervals, even when
 * unchanged. Absence of update past the timeout = anomaly. Event-based
 * categories (motion, contact_door, action, light_state, shutter_position…)
 * are intentionally NOT here: a PIR not firing for 3 weeks is normal.
 *
 * `battery` and `temperature_device` are not here either (#1242). A device's
 * battery often rides along with another message (a Tuya PIR replays it from
 * the Z2M cache on each motion), so its timestamp dates the last event, not the
 * battery; and an appliance's internal temperature is published on change only.
 * Neither is ever the equipment's job: a low battery is caught by its value
 * (spec 143), a dead device by `device.status`.
 */
export const STREAMING_CATEGORIES: ReadonlySet<DataCategory> = new Set<DataCategory>([
  "power",
  "energy",
  "voltage",
  "current",
  "temperature",
  "temperature_outdoor",
  "temperature_water",
  "temperature_soil",
  "temperature_other",
  "humidity",
  "humidity_outdoor",
  "humidity_soil",
  "humidity_other",
  "pressure",
  "luminosity",
  "co2",
  "voc",
  "noise",
  // Spec 156 — a UPS plugin polls, so silence is an anomaly rather than a
  // quiet sensor. `ups_status` included on purpose: a status that stops
  // refreshing is exactly the case where it must not be trusted.
  "ups_status",
  "battery_runtime",
  "ups_load",
  "setpoint",
  "pool_water_temperature",
  "pool_temperature_setpoint",
]);

/**
 * Electrical measurement categories. Their freshness window is tight because a
 * live power read that silently freezes is the bug spec 116 was written for
 * (a Shelly Pro 3EM cut at the breaker still charting its last value). That
 * tightness is only legitimate where the reading *is* the equipment's job —
 * see METERING_EQUIPMENT_TYPES.
 */
export const ELECTRICAL_STREAMING_CATEGORIES: ReadonlySet<DataCategory> = new Set<DataCategory>([
  "power",
  "energy",
  "voltage",
  "current",
]);

/**
 * Device-data categories that make a plug a meter (bound in addition to
 * on/off). Lives here (not in equipments/metering.ts) so the shared
 * binding-candidates module can use it without importing backend layers;
 * equipments/metering.ts re-exports it for its existing importers.
 */
export const METERING_CATEGORIES: ReadonlySet<DataCategory> = new Set<DataCategory>([
  "power",
  "energy",
  "voltage",
  "current",
]);

/**
 * Equipment types whose function is electrical measurement, and for which a
 * frozen `power` / `energy` / `voltage` / `current` binding is a real fault.
 *
 * Everywhere else those categories arrive as a bonus — a metering smart plug
 * bound to a light or a switch — and their freshness says nothing about
 * whether the equipment works: the plug reports power on change, so a steady
 * load simply stops producing updates. Health for those equipments comes from
 * `device.status` and from their own state binding.
 */
export const METERING_EQUIPMENT_TYPES: ReadonlySet<string> = new Set([
  "energy_meter",
  "main_energy_meter",
  "energy_production_meter",
  "solar_panel",
]);

/**
 * Per-category freshness window. A streaming binding whose lastUpdated is
 * older than this value is flagged stale (spec 116). Categories listed in
 * STREAMING_CATEGORIES but missing here fall back to DEFAULT_STREAMING_TIMEOUT_MS.
 *
 * Ambient windows sit above one hour on purpose. Zigbee sensors report on
 * change with a `max_report_interval` conventionally set to 3600 s, so any
 * window below that guarantees a permanently "degraded" equipment for a
 * perfectly healthy sensor — the window has to exceed the longest silence the
 * device is allowed to keep, not the typical one.
 */
export const STREAMING_TIMEOUT_MS: Partial<Record<DataCategory, number>> = {
  power: 2 * 60 * 1000, // 2 min — live electrical reads (metering equipments only)
  energy: 10 * 60 * 1000, // 10 min — cumulative counter
  voltage: 5 * 60 * 1000,
  current: 5 * 60 * 1000,
  temperature: 65 * 60 * 1000, // > Zigbee's 1 h max_report_interval
  temperature_outdoor: 65 * 60 * 1000,
  temperature_water: 65 * 60 * 1000,
  temperature_soil: 65 * 60 * 1000,
  temperature_other: 65 * 60 * 1000,
  humidity: 65 * 60 * 1000,
  humidity_outdoor: 65 * 60 * 1000,
  humidity_soil: 65 * 60 * 1000,
  humidity_other: 65 * 60 * 1000,
  pressure: 65 * 60 * 1000,
  luminosity: 65 * 60 * 1000,
  co2: 65 * 60 * 1000,
  voc: 65 * 60 * 1000,
  noise: 65 * 60 * 1000,
  setpoint: 60 * 60 * 1000, // 1 h
  pool_water_temperature: 65 * 60 * 1000,
  pool_temperature_setpoint: 60 * 60 * 1000,
  // Spec 156 — UPS telemetry is not worth polling often (5 min is a sensible
  // plugin default), so the window has to survive a few missed polls.
  ups_status: 20 * 60 * 1000,
  battery_runtime: 20 * 60 * 1000,
  ups_load: 20 * 60 * 1000,
};

export const DEFAULT_STREAMING_TIMEOUT_MS = 15 * 60 * 1000;

// ============================================================
// Low battery alerts (spec 143)
// ============================================================

/** At or below this percentage, a battery is low. */
export const LOW_BATTERY_THRESHOLD_PCT = 20;

/**
 * At or above this percentage, a low battery is considered replaced. The
 * 5-point gap is a hysteresis band: cheap sensors report percentages that
 * bounce with temperature, and a bare `<= 20` / `> 20` pair would raise and
 * resolve — hence notify — several times a day around the threshold.
 */
export const LOW_BATTERY_RECOVERY_PCT = 25;

/**
 * Categories proving a device is mains-fed. Used only when the integration
 * does not declare a `powerSource`.
 *
 * `voltage` is deliberately absent: battery sensors report their own cell
 * voltage under that category (17 of the 19 battery devices on the reference
 * install), so treating it as a mains marker would exclude nearly every real
 * battery device.
 */
export const MAINS_DATA_CATEGORIES: ReadonlySet<DataCategory> = new Set<DataCategory>([
  "power",
  "energy",
  "current",
]);

/** Full re-evaluation of every battery device. */
export const BATTERY_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** Delay before the first sweep — lets plugins connect and report first. */
export const BATTERY_SWEEP_START_DELAY_MS = 30 * 1000;

/** A battery left low is re-notified at this cadence, not more often. */
export const BATTERY_REMINDER_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

// ============================================================
// UPS (spec 156)
// ============================================================

/**
 * The closed set of UPS operating states, ascending by severity.
 *
 * NUT — and every vendor protocol behind it — reports status as an *additive*
 * flag set (`OL CHRG`, `OB LB`), which cannot be rendered as one badge. A
 * plugin resolves those flags to exactly one value here, keeping the most
 * severe. Secondary flags worth showing (charging, discharging, battery needs
 * replacing, self-test result) stay `generic` bindings.
 *
 * The array order IS the severity order — callers rely on the index.
 */
export const UPS_STATUS_VALUES = [
  "online",
  "on_battery",
  "bypass",
  "overload",
  "low_battery",
  "offline",
] as const;

export type UpsStatus = (typeof UPS_STATUS_VALUES)[number];

// ============================================================
// Energy capacity arbiter (spec 140)
// ============================================================

/**
 * Default load class per equipment type (FR-1). Sowel knows its equipments,
 * so the class is derived and the user only corrects the exceptions. `null`
 * means no obvious energy semantics — the form requires an explicit choice.
 * A form default only: the stored profile always carries the resolved class.
 */
export function defaultEnergyClassFor(type: EquipmentType): EnergyLoadClass | null {
  switch (type) {
    case "water_heater":
    case "pool_pump":
    case "pool_heat_pump":
    case "water_valve":
    case "vmc":
    case "ev_charger": // Spec 182 — the archetypal deferrable load (spec 140)
      return "deferrable";
    case "thermostat":
    case "heater":
      return "comfort";
    default:
      return null;
  }
}

/**
 * Default min-on / min-off per equipment type (review decision 15). A relay
 * in front of a resistor restarts for free; a compressor does not. Editable
 * per equipment.
 */
export function defaultEnergyTimingsFor(type: EquipmentType): { minOnS: number; minOffS: number } {
  switch (type) {
    case "water_heater":
      return { minOnS: 300, minOffS: 300 };
    case "vmc":
      // A fan restarts for free; a short floor avoids relay chatter only.
      return { minOnS: 60, minOffS: 30 };
    case "ev_charger":
      // Spec 182 — an on-board charger negotiates for seconds at each start,
      // and a car toggled every few minutes is a charge nobody trusts.
      return { minOnS: 600, minOffS: 300 };
    case "pool_heat_pump":
    case "thermostat":
    case "heater":
      return { minOnS: 900, minOffS: 600 };
    default:
      return { minOnS: 900, minOffS: 300 };
  }
}

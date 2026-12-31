// ============================================================
// One contract per equipment type (spec 271)
//
// A category says what a reading or an order is. A contract says which ones an
// equipment type has, and the role of each: the name it bears there, which
// recipes, modes, charts and notifications use. A role is never renamed.
//
// The record is exhaustive: a type without its contract does not compile. What
// gets bound, under which name, and what the reference page of the docs says
// all come from here.
//
// Pure data, loaded with the first page of the interface: no sentences for
// people here.
// ============================================================

import type { DataCategory, EquipmentType, OrderCategory } from "./types.js";

/**
 * - `required`: without it (or without another required role) the equipment is no use
 * - `if-published`: bound when a device gives it
 * - `computed`: worked out by Sowel, no device gives it
 * - `by-hand`: never bound without the owner asking
 */
export type RolePresence = "required" | "if-published" | "computed" | "by-hand";

export interface ContractRole {
  role: string;
  data?: readonly DataCategory[];
  order?: readonly OrderCategory[];
  presence: RolePresence;
  /**
   * How the binding is named. By default the role's name, given when Sowel
   * binds by itself. `always`: also proposed when the owner adds a point by
   * hand. `device`: not by category, but the device's own key (the role being
   * only its usual name) or a rule of the type, like the two relays of a VMC.
   */
  naming?: "always" | "device";
  /**
   * What the equipment draws, beside its own job. Bound only from a device that
   * switches one thing, and whose consumption no other equipment has: two of them
   * would count it twice.
   */
  ownUse?: true;
}

export interface EquipmentContract {
  roles: readonly ContractRole[];
  /**
   * What the maker adds, without a category: its readings, or its orders too,
   * bound under the device's own keys.
   */
  extras?: "readings" | "all";
  /**
   * Names Sowel gives to what it works out itself on this type. With it, an
   * extra never takes one of them nor the name of a role, even free: the energy
   * totals are read and shown by name (spec 272).
   */
  reserved?: readonly string[];
  /**
   * The contract's points take their names first, so that a maker's key equal
   * to a role cannot take it from them.
   */
  first?: true;
  /**
   * A device with one of these can be this equipment. Absent where a rule says
   * it better: a channel to choose (`binding-candidates.ts`), an identity.
   */
  offeredFor?: readonly DataCategory[];
}

const role = (
  name: string,
  data: readonly DataCategory[] | null,
  order: readonly OrderCategory[] | null,
  presence: RolePresence = "if-published",
  naming?: ContractRole["naming"],
): ContractRole => ({
  role: name,
  ...(data && { data }),
  ...(order && { order }),
  presence,
  ...(naming && { naming }),
});

/** A reading that keeps the name its device gives it: a probe, a station's module. */
const reading = (name: string, ...data: DataCategory[]): ContractRole =>
  role(name, data, null, "if-published", "device");

const ON_OFF = role("state", ["on_off_state"], ["toggle_power"], "required");
const BRIGHTNESS = role("brightness", ["light_brightness"], ["set_brightness"], "required");
const METERING = [
  reading("power", "power"),
  reading("energy", "energy"),
  reading("voltage", "voltage"),
  reading("current", "current"),
];
/** The same on a type whose job is not to measure: a lamp, a pump. */
const OWN_USE = METERING.map((r): ContractRole => ({ ...r, ownUse: true }));
const VOLTAGE_CURRENT = [reading("voltage", "voltage"), reading("current", "current")];
const BATTERY = role("battery", ["battery"], null);
const POSITION = role("position", ["shutter_position"], ["set_shutter_position"]);
const COVER = [role("state", null, ["shutter_move"], "required"), POSITION, BATTERY];
const LEAF: EquipmentContract = {
  roles: [role("state", ["opening_state"], ["shutter_move"], "required"), POSITION],
};
const METER: EquipmentContract = {
  roles: METERING,
  extras: "readings",
  // The totals of `EnergyAggregator`, and the local solar of `PowerSubmeterIntegrator`.
  reserved: ["energy_hour", "energy_day", "energy_month", "energy_year", "production"],
  offeredFor: ["energy", "power"],
};
const always = (
  name: string,
  data: readonly DataCategory[] | null,
  order: readonly OrderCategory[] | null = null,
  presence: RolePresence = "if-published",
): ContractRole => role(name, data, order, presence, "always");

const CYCLE_MACHINE: EquipmentContract = {
  roles: [
    always("state", ["appliance_state"], null, "required"),
    always("on", ["on_off_state"]),
    always("phase", ["cycle_phase"]),
    always("progress", ["cycle_progress"]),
    always("remaining_time", ["cycle_remaining_time"]),
    always("cycle_energy", ["session_energy"]),
    always("cycle_water", ["cycle_water"]),
    always("door", ["appliance_door"]),
    always("power", ["power"]),
    always("energy", ["energy"]),
    ...VOLTAGE_CURRENT,
  ],
  extras: "readings",
  first: true,
  offeredFor: ["appliance_state", "cycle_phase", "power"],
};

export const EQUIPMENT_CONTRACTS: Readonly<Record<EquipmentType, EquipmentContract>> = {
  // --- Lights and plugs
  light_onoff: { roles: [ON_OFF, ...OWN_USE] },
  light_dimmable: {
    roles: [ON_OFF, BRIGHTNESS, ...OWN_USE],
  },
  light_color: {
    roles: [
      ON_OFF,
      BRIGHTNESS,
      role("color", ["light_color"], ["set_color"]),
      role("color_temp", ["light_color_temp"], ["set_color_temp"]),
      ...OWN_USE,
    ],
  },
  switch: {
    roles: [
      ON_OFF,
      role("solar_state", ["solar_state"], null, "by-hand"),
      role("solar", null, ["solar_toggle"], "by-hand"),
      ...METERING,
    ],
  },
  button: {
    roles: [role("action", ["action"], null, "required", "device"), BATTERY],
    offeredFor: ["action"],
  },

  // --- Openings
  shutter: { roles: COVER },
  awning: { roles: COVER },
  // Specs 190 and 257: the end state, the plugin's own word (OPEN / CLOSED / …).
  door: LEAF,
  window: LEAF,
  gate: {
    roles: [
      always("command", null, ["gate_trigger", "toggle_power"], "required"),
      reading("contact", "contact_door", "contact_window"),
      role("state", ["opening_state"], null, "computed"),
    ],
  },
  // Its orders keep a category of their own: "close the shutters" must never
  // move something that can close over a person.
  pool_cover: {
    roles: [
      // On the module of a cover, or on a plain shutter module.
      role("state", null, ["pool_cover_move", "shutter_move"], "required"),
      role("position", ["shutter_position"], ["pool_cover_position", "set_shutter_position"]),
      role("cover_state", ["opening_state"], null, "computed"),
    ],
  },

  // --- Sensors and weather
  sensor: {
    roles: [
      reading("occupancy", "motion"),
      role(
        "sensitivity",
        ["motion_sensitivity"],
        ["set_motion_sensitivity"],
        "if-published",
        "device",
      ),
      reading("contact", "contact_door", "contact_window"),
      reading("water_leak", "water_leak"),
      reading("smoke", "smoke"),
      // Spec 245: the probes that do not measure a room's air have their own category.
      reading(
        "temperature",
        "temperature",
        "temperature_water",
        "temperature_soil",
        "temperature_other",
      ),
      reading("humidity", "humidity", "humidity_soil", "humidity_other"),
      reading("pressure", "pressure"),
      reading("illuminance", "luminosity"),
      reading("co2", "co2"),
      reading("voc", "voc"),
      reading("noise", "noise"),
      BATTERY,
    ],
    offeredFor: [
      "temperature",
      "temperature_water",
      "temperature_soil",
      "temperature_other",
      "humidity",
      "humidity_soil",
      "humidity_other",
      "pressure",
      "luminosity",
      "co2",
      "voc",
      "noise",
      "motion",
      "contact_door",
      "contact_window",
      "water_leak",
      "smoke",
    ],
  },
  weather: {
    roles: [
      reading("temperature", "temperature", "temperature_outdoor"),
      reading("humidity", "humidity", "humidity_outdoor"),
      reading("pressure", "pressure"),
      reading("wind_strength", "wind"),
      reading("rain", "rain"),
      reading("noise", "noise"),
      reading("co2", "co2"),
      BATTERY,
    ],
    offeredFor: [
      "temperature",
      "temperature_outdoor",
      "humidity",
      "humidity_outdoor",
      "pressure",
      "wind",
      "rain",
      "noise",
    ],
  },
  // One role per day, j1 to j5: the names are the device's.
  weather_forecast: {
    roles: [
      role("j1_condition", ["weather_condition"], null, "required", "device"),
      reading("j1_temp_max", "temperature_outdoor"),
      reading("j1_rain_prob", "rain"),
      reading("j1_wind_gusts", "wind"),
    ],
  },

  // --- Heating, air and water
  // Spec 177. The on/off order is `power`, the watts too: two namespaces.
  thermostat: {
    roles: [
      role("setpoint", ["setpoint"], ["set_setpoint"], "required"),
      always("temperature", ["temperature"]),
      always("outsideTemperature", ["temperature_outdoor"]),
      always("state", ["on_off_state"]),
      always("power", null, ["toggle_power"]),
      always("operationMode", ["operation_mode"], ["set_operation_mode"]),
      reading("power", "power"),
      ...OWN_USE.filter((r) => r.role !== "power"),
      reading("humidity", "humidity"),
      BATTERY,
    ],
    extras: "all",
  },
  // Spec 217. On a relay, on is eco and off is comfort: it drives the pilot wire.
  heater: {
    roles: [
      role("state", ["on_off_state"], ["toggle_power"], "required"),
      always("pilot_wire_mode", ["pilot_wire_mode"], ["set_pilot_wire_mode"], "required"),
      // From a pilot-wire module, which feeds the radiator. A relay only drives the
      // wire: what it measures is not what the radiator draws.
      ...OWN_USE,
    ],
    extras: "readings",
    first: true,
    offeredFor: ["generic", "on_off_state", "pilot_wire_mode"],
  },
  water_heater: {
    roles: [
      ON_OFF,
      // Two relays of one tank: their own categories keep an order from reaching the wrong one.
      role("solar_state", ["solar_state"], null, "by-hand"),
      role("solar", null, ["solar_toggle"], "by-hand"),
      always("water_temperature", ["temperature", "temperature_water"]),
      ...METERING,
    ],
  },
  vmc: {
    roles: [
      role("low", ["on_off_state"], ["toggle_power"], "required", "device"),
      role("high", ["on_off_state"], ["toggle_power"], "if-published", "device"),
      role("speed", ["generic"], null, "computed"),
      ...OWN_USE,
    ],
  },
  water_valve: {
    roles: [ON_OFF, role("flow", ["water_flow"], null), BATTERY, ...OWN_USE],
    extras: "readings",
  },

  // --- Pool
  pool_pump: {
    roles: [ON_OFF, role("runtime_daily", ["runtime_daily"], null, "computed"), ...OWN_USE],
  },
  pool_heat_pump: {
    roles: [
      role("temperature", ["temperature_water"], null, "required"),
      role("setpoint", ["setpoint"], ["set_setpoint"], "required"),
      // The maker's own words: OFF, SMART, BOOST, ECO.
      reading("mode", "operation_mode"),
      reading("outdoor_temperature", "temperature_outdoor"),
      // The relay of the filtration, read only.
      role("state", ["on_off_state"], null),
      ...OWN_USE,
    ],
  },

  // --- Energy
  energy_meter: METER,
  main_energy_meter: { ...METER, offeredFor: ["energy"] },
  energy_production_meter: METER,
  solar_panel: {
    roles: [...METERING, reading("temperature", "temperature_device")],
  },
  home_battery: {
    roles: [
      always("battery_power", ["battery_power", "power"], null, "required"),
      always("battery_level", ["battery_level"]),
      // Spec 273: sent by Sowel's regulation alone.
      always("battery_setpoint", ["battery_setpoint"], ["set_battery_power"]),
      // Spec 275: the lowest one stops the discharge.
      reading("cell_voltage_min", "battery_cell_voltage"),
      reading("cell_voltage_max", "battery_cell_voltage"),
      reading("temperature", "temperature_device"),
    ],
    extras: "readings",
    first: true,
  },
  // Spec 156: read only.
  ups: {
    roles: [
      role("status", ["ups_status"], null, "required", "device"),
      BATTERY,
      reading("battery_runtime", "battery_runtime"),
      reading("load", "ups_load"),
      reading("input_voltage", "voltage"),
      reading("ups_temperature", "temperature_device"),
    ],
    extras: "readings",
    offeredFor: ["ups_status", "battery_runtime", "ups_load"],
  },

  // --- Electric vehicle
  ev_charger: {
    roles: [
      always("state", ["on_off_state"], ["toggle_power"]),
      always("vehicle", ["ev_vehicle_state"]),
      always("charge_current", ["ev_charge_current"], ["set_ev_charge_current"]),
      always("session_energy", ["session_energy"]),
      always("charger_temperature", ["temperature", "temperature_device"]),
      always("power", ["power"]),
      always("energy", ["energy"]),
      always("voltage", ["voltage"]),
      always("current", ["current"]),
    ],
    extras: "readings",
    first: true,
  },
  electric_vehicle: {
    roles: [
      always("battery_level", ["battery_level"], null, "required"),
      always("range", ["ev_range"]),
      always("plugged", ["ev_plugged"]),
      always("charging_state", ["ev_charging_state"]),
      always("reported_at", ["ev_reported_at"]),
      always("at_home", ["ev_at_home"]),
      always("mileage", ["ev_mileage"]),
      always("charge_limit", ["ev_charge_limit"], ["set_ev_charge_limit"]),
      always("charge_power", ["ev_charge_power"]),
      always("wake", null, ["wake"]),
      always("charge_start", null, ["ev_charge_start"]),
      always("refresh", null, ["ev_refresh"]),
    ],
    extras: "readings",
    first: true,
  },

  // --- Machines, screens and cameras
  washing_machine: CYCLE_MACHINE,
  appliance: CYCLE_MACHINE,
  media_player: {
    roles: [
      always("state", ["on_off_state"], ["toggle_power"]),
      always("input_source", ["media_input"], ["set_input"]),
      always("volume", ["media_volume"], ["set_volume"]),
      always("mute", ["media_mute"], ["toggle_mute"]),
      always("channel", ["media_channel"]),
      always("key", null, ["media_key"]),
      always("power", ["power"]),
      always("energy", ["energy"]),
      ...VOLTAGE_CURRENT,
    ],
    extras: "readings",
    first: true,
  },
  display: {
    roles: [
      role(
        "brightness",
        ["display_brightness"],
        ["set_display_brightness"],
        "if-published",
        "device",
      ),
      role("language", ["language"], ["set_language"], "if-published", "device"),
      role("wake", null, ["wake"], "if-published", "device"),
      reading("rssi", "rssi"),
      reading("uptime", "uptime"),
      reading("firmware_version", "firmware_version"),
    ],
    extras: "readings",
    offeredFor: ["display_brightness", "language", "rssi"],
  },
  // Spec 133: what films, records or makes noise is the owner's choice.
  camera: {
    roles: [
      reading("snapshot_url", "camera_snapshot_url"),
      reading("stream_url", "camera_stream_url"),
      role(
        "monitoring",
        ["camera_monitoring"],
        ["set_camera_monitoring"],
        "if-published",
        "device",
      ),
      role(
        "own_detection",
        ["camera_detection_enabled"],
        ["set_camera_detection_enabled"],
        "if-published",
        "device",
      ),
      reading("presets", "camera_presets"),
      role("preset_go", null, ["go_to_camera_preset"], "if-published", "device"),
      role("preset_save", null, ["save_camera_preset"], "if-published", "device"),
      role("preset_delete", null, ["delete_camera_preset"], "if-published", "device"),
      role("ptz", null, ["move_camera"], "if-published", "device"),
      role("detection", ["camera_detection"], null, "by-hand", "device"),
      role("light_mode", ["camera_light_mode"], ["set_camera_light_mode"], "by-hand", "device"),
      role("siren", null, ["trigger_camera_siren"], "by-hand", "device"),
    ],
    offeredFor: [
      "camera_snapshot_url",
      "camera_stream_url",
      "camera_monitoring",
      "camera_light_mode",
      "camera_detection",
      "camera_presets",
      "camera_detection_enabled",
    ],
  },
};

const contractOf = (type: string): EquipmentContract | undefined =>
  Object.hasOwn(EQUIPMENT_CONTRACTS, type) ? EQUIPMENT_CONTRACTS[type as EquipmentType] : undefined;

/** Whether Sowel binds the role by itself. */
const isAutomatic = (r: ContractRole): boolean =>
  r.presence === "required" || r.presence === "if-published";

/** The readings Sowel binds by itself on this type, `generic` for the maker's own. */
export function contractData(type: string): readonly DataCategory[] {
  const contract = contractOf(type);
  if (!contract) return [];
  const own = contract.roles.filter(isAutomatic).flatMap((r) => r.data ?? []);
  return contract.extras && !own.includes("generic") ? [...own, "generic"] : own;
}

/** The names an extra reading may not take on this type (`reserved`). */
export function reservedNames(type: string): readonly string[] {
  const contract = contractOf(type);
  return contract?.reserved ? [...contract.roles.map((r) => r.role), ...contract.reserved] : [];
}

/** What the equipment draws, on a type whose job is not to measure (`ownUse`). */
export function isOwnUse(type: string, category: string): boolean {
  return (contractOf(type)?.roles ?? []).some(
    (r) => r.ownUse && (r.data as readonly string[] | undefined)?.includes(category),
  );
}

/** The orders Sowel binds by itself on this type. */
export function contractOrders(type: string): readonly OrderCategory[] {
  return (contractOf(type)?.roles ?? []).filter(isAutomatic).flatMap((r) => r.order ?? []);
}

/**
 * Category to role, readings and orders alike (their names never meet). With
 * `byHand`, only the names also proposed to an owner who adds a point.
 */
export function contractNames(type: string, byHand = false): Readonly<Record<string, string>> {
  const names: Record<string, string> = {};
  for (const r of contractOf(type)?.roles ?? []) {
    if (r.naming !== "always" && (byHand || r.naming === "device" || !isAutomatic(r))) continue;
    for (const category of [...(r.data ?? []), ...(r.order ?? [])]) {
      if (category !== "generic") names[category] ??= r.role;
    }
  }
  return names;
}

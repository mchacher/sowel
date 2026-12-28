// ============================================================
// Former names of categories (specs 264 and 271)
//
// Nothing that reaches Sowel is translated any more: a plugin, a satellite box
// or a recipe that uses one of these names is not understood. They are listed
// for one reader, `EquipmentManager.repairFormerNames()`, which gives a stored
// database its current names at startup. It serves a home that updates from
// 1.109.0 or older without going through 1.110.0, and an old backup.
//
// When this file and that repair may go: once neither can happen, that is, once
// Sowel refuses to update from, and to restore a backup of, a version older
// than 1.110.0. A backup does not say which version wrote it yet, and the update
// offers the latest release to every version.
//
// A role (the alias of a binding) is never renamed: there is nothing here for it.
// ============================================================

import type { DataCategory, OrderCategory } from "./types.js";

/** Former name of a reading, whatever its equipment. */
export const FORMER_DATA_NAMES: Readonly<Record<string, DataCategory>> = {
  // 1.109.0
  light_state: "on_off_state",
  // 1.110.0
  pool_water_temperature: "temperature_water",
  pool_temperature_setpoint: "setpoint",
  home_battery_level: "battery_level",
  ev_battery_level: "battery_level",
  cycle_energy: "session_energy",
  ev_session_energy: "session_energy",
  gate_state: "opening_state",
  cover_state: "opening_state",
  // Nothing published them, nothing read them.
  uv: "generic",
  solar_radiation: "generic",
};

/** A boolean is on or off, where the name now means something else: watts, a machine's state. */
export const FORMER_ON_OFF_BOOLEANS: readonly string[] = ["power", "appliance_state"];

export const FORMER_ORDER_NAMES: Readonly<Record<string, OrderCategory>> = {
  // 1.109.0
  light_toggle: "toggle_power",
  valve_toggle: "toggle_power",
  pool_pump_toggle: "toggle_power",
  // 1.110.0
  set_pool_temperature_setpoint: "set_setpoint",
  display_wake: "wake",
  ev_wake: "wake",
};

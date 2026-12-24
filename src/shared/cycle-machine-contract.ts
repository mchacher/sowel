/**
 * Spec 246 — what a machine that runs a cycle is: a washing machine today, and
 * the `appliance` type it was modelled as before.
 *
 * Every point is identified by its CATEGORY, never by a maker's key: a plugin
 * publishes these categories and translates its own words to the closed lists
 * below. What only one maker has (its programs, its detergent tanks) stays
 * `generic`: it is shown, and nothing may rely on it.
 *
 * Pure TypeScript, no backend dependency: the UI bundles it directly.
 */

import type { DataCategory } from "./types.js";

/**
 * What the machine is doing. `finished`: the cycle ended and nobody has reset
 * the machine yet. `interrupted`: stopped before its end. `failure`: the
 * machine signals a fault, whatever else it says.
 */
export const APPLIANCE_STATE_VALUES = [
  "off",
  "ready",
  "running",
  "paused",
  "finished",
  "interrupted",
  "failure",
] as const;
export type ApplianceState = (typeof APPLIANCE_STATE_VALUES)[number];

/** Where the cycle is. `other`: a phase the plugin cannot name. */
export const CYCLE_PHASE_VALUES = [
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
] as const;
export type CyclePhase = (typeof CYCLE_PHASE_VALUES)[number];

/** `appliance_door`. Not `contact_door`: a zone would count it as an open door. */
export const APPLIANCE_DOOR_VALUES = ["open", "closed"] as const;

/** Category → contract alias, whatever the plugin calls its keys. */
export const CYCLE_MACHINE_CATEGORY_ALIASES: Readonly<Record<string, string>> = {
  appliance_state: "state",
  cycle_phase: "phase",
  cycle_progress: "progress",
  cycle_remaining_time: "remaining_time",
  cycle_energy: "cycle_energy",
  cycle_water: "cycle_water",
  appliance_door: "door",
  power: "power",
  energy: "energy",
};

/** The categories only such a machine reports. */
export const CYCLE_MACHINE_CATEGORIES = [
  "appliance_state",
  "cycle_phase",
  "cycle_progress",
  "cycle_remaining_time",
  "cycle_energy",
  "cycle_water",
  "appliance_door",
] as const satisfies readonly DataCategory[];

/** The equipment types that follow this contract. */
export function isCycleMachine(equipmentType: string): boolean {
  return equipmentType === "washing_machine" || equipmentType === "appliance";
}

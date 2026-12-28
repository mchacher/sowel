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

/** Alias of the machine's own on/off: `state` is what it is doing. */
export const CYCLE_MACHINE_ON_ALIAS = "on";

/** Category → contract alias, whatever the plugin calls its keys. */
export const CYCLE_MACHINE_CATEGORY_ALIASES: Readonly<Record<string, string>> = {
  appliance_state: "state",
  on_off_state: CYCLE_MACHINE_ON_ALIAS,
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

/**
 * What gets bound on such a machine, from the UI and from the API alike. Not a
 * plug's relay reading: the machine's on/off is its own (`isCycleMachineDevice`).
 * And no order at all, whatever the device
 * offers: nobody should cut a machine from its tile or from a mode.
 */
export const CYCLE_MACHINE_DATA_CATEGORIES: readonly DataCategory[] = [
  ...CYCLE_MACHINE_CATEGORIES,
  "on_off_state",
  "generic",
  "energy",
  "power",
];

/** The contract alias of a point, `undefined` for one the contract does not name. */
export function cycleMachineAlias(category: string): string | undefined {
  return CYCLE_MACHINE_CATEGORY_ALIASES[category];
}

/** The equipment types that follow this contract. */
export function isCycleMachine(equipmentType: string): boolean {
  return equipmentType === "washing_machine" || equipmentType === "appliance";
}

/** Whether a device reports something only such a machine does: a plug does not. */
export function isCycleMachineDevice(data: readonly { category?: string | null }[]): boolean {
  return data.some((d) =>
    (CYCLE_MACHINE_CATEGORIES as readonly string[]).includes(d.category ?? ""),
  );
}

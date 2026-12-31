// Metering-aware switch helpers (spec 129) — UI mirror of
// src/equipments/metering.ts. A `switch` with a power/energy binding is a
// metering smart plug (e.g. SONOFF S60ZBTPF): it shows live power and counts
// as a consumption submeter, while a bare relay stays a plain on/off switch.
import type { DataBindingWithValue, EquipmentWithDetails } from "../types";

/** Device-data categories bound on a switch in addition to on/off (spec 129). */
export const METERING_CATEGORIES: ReadonlySet<string> = new Set([
  "power",
  "energy",
  "voltage",
  "current",
]);

/**
 * On/off relay types kept ONLY for the card-display concern (`isMeteringSwitch`,
 * spec 129/#521). Mirror of METERING_RELAY_TYPES in src/equipments/metering.ts.
 * Since #523, submeter enrolment keys off NON_SUBMETER_TYPES below, not this list.
 */
export const METERING_RELAY_TYPES: ReadonlySet<string> = new Set([
  "switch",
  "water_heater",
  "ev_charger",
]);

/**
 * Types that carry a power/energy channel but must never count as a consumption
 * submeter (#523): the grid total and the two production surfaces. Mirror of
 * NON_SUBMETER_TYPES in src/equipments/metering.ts.
 */
export const NON_SUBMETER_TYPES: ReadonlySet<string> = new Set([
  "main_energy_meter",
  "energy_production_meter",
  "solar_panel",
  "electric_vehicle",
  // Spec 258 — storage, neither consumption nor production.
  "home_battery",
]);

/** A meaningful, NUMERIC power/energy channel (#523): a boolean on/off reading
 *  mis-categorised as `power` (a media_player, a thermostat's own switch) is a
 *  STATE, not a measurement, and must not enrol as a submeter. */
function hasMeteringBinding(eq: EquipmentWithDetails): boolean {
  return eq.dataBindings.some(
    (b) =>
      (b.category === "power" ||
        b.category === "energy" ||
        b.alias === "power" ||
        b.alias === "energy") &&
      b.type === "number",
  );
}

export function isMeteringSwitch(eq: EquipmentWithDetails): boolean {
  return METERING_RELAY_TYPES.has(eq.type) && hasMeteringBinding(eq);
}

/** Spec 255: a plug that measures what it feeds. Its tile opens a panel instead of switching it. */
export function isMeteringPlug(eq: EquipmentWithDetails): boolean {
  return eq.type === "switch" && isMeteringSwitch(eq);
}

/**
 * Spec 272: what a meter reports beyond power, energy, voltage and current. Not
 * the power factor: the live measures show it.
 */
export function meterExtras(bindings: readonly DataBindingWithValue[]): DataBindingWithValue[] {
  return bindings
    .filter(
      (b) => !METERING_CATEGORIES.has(b.category) && b.alias !== "power_factor" && b.alias !== "pf",
    )
    .sort((a, b) => a.alias.localeCompare(b.alias));
}

export function isSubmeterEquipment(eq: EquipmentWithDetails): boolean {
  if (NON_SUBMETER_TYPES.has(eq.type)) return false;
  // A declared energy_meter qualifies on type alone (card renders at 0, #527).
  return eq.type === "energy_meter" || hasMeteringBinding(eq);
}

/**
 * A submeter whose energy Sowel derives from power: watts but no cumulative
 * energy (a Legrand GEM clamp). Mirrors `derivesEnergyFromPower` in
 * src/equipments/metering.ts.
 */
export function derivesEnergyFromPower(eq: EquipmentWithDetails): boolean {
  if (!isSubmeterEquipment(eq)) return false;
  const bindings = eq.dataBindings;
  const hasPower = bindings.some((b) => b.alias === "power" || b.category === "power");
  const hasEnergy = bindings.some((b) => b.alias === "energy" || b.category === "energy");
  return hasPower && !hasEnergy;
}

/**
 * Spec 195 — does this equipment's negative power count as local production?
 * Mirrors `countsLocalProduction` in src/equipments/metering.ts: declared, on
 * the house supply, and power-derived, so Live and history agree.
 */
export function countsLocalProduction(eq: EquipmentWithDetails): boolean {
  return eq.localProduction === true && eq.separateSupply !== true && derivesEnergyFromPower(eq);
}

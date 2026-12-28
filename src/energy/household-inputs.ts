/**
 * Spec 258: who writes the grid meter's energy series.
 *
 * One predicate, read by `SelfConsumptionWriter` and `HistoryWriter`: they
 * share the grid meter's `energy` / `energy_hp` / `energy_hc`, so they must
 * agree at every moment on which of the two writes them.
 */
import type { SettingsManager } from "../core/settings-manager.js";
import type { EquipmentManager } from "../equipments/equipment-manager.js";
import type { Equipment } from "../shared/types.js";

interface EquipmentLike {
  type: string;
  enabled: boolean;
}

export { findHomeBattery } from "../shared/home-battery-rank.js";

/**
 * True when the household writer owns the grid series: the house's consumption
 * is then no longer what the grid meter reads, because of the sun or a battery.
 */
export function ownsGridSeries(equipments: readonly EquipmentLike[]): boolean {
  const has = (type: string) => equipments.some((eq) => eq.type === type && eq.enabled);
  return has("main_energy_meter") && (has("energy_production_meter") || has("home_battery"));
}

/** The grid meter that the arbiter and the check of the battery read. */
export function findArbiterMeter(
  equipments: EquipmentManager,
  settings: SettingsManager,
): Equipment | null {
  const configured = settings.get("energy.arbiter.meterEquipmentId");
  return configured
    ? equipments.getById(configured)
    : (equipments.getAll().find((e) => e.type === "main_energy_meter") ?? null);
}

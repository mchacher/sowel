/**
 * Spec 258: who writes the grid meter's energy series.
 *
 * One predicate, read by `SelfConsumptionWriter` and `HistoryWriter`: they
 * share the grid meter's `energy` / `energy_hp` / `energy_hc`, so they must
 * agree at every moment on which of the two writes them.
 */
interface EquipmentLike {
  type: string;
  enabled: boolean;
}

/** The enabled home battery, the only one a house can have. */
export function findHomeBattery<T extends EquipmentLike>(equipments: readonly T[]): T | null {
  return equipments.find((eq) => eq.type === "home_battery" && eq.enabled) ?? null;
}

/**
 * True when the household writer owns the grid series: the house's consumption
 * is then no longer what the grid meter reads, because of the sun or a battery.
 */
export function ownsGridSeries(equipments: readonly EquipmentLike[]): boolean {
  const has = (type: string) => equipments.some((eq) => eq.type === type && eq.enabled);
  return has("main_energy_meter") && (has("energy_production_meter") || has("home_battery"));
}

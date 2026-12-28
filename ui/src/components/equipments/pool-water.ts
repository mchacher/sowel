import type { EquipmentWithDetails } from "../../types";

/**
 * The water temperature of a pool heat pump, on every screen: live while the
 * water flows, else the last one measured in flowing water, and null after 24 h
 * (spec 083). The core works it out. The probe's own reading is not a fallback:
 * in still water it measures the pipe (#1642).
 */
export function poolWaterTemperature(equipment: EquipmentWithDetails): number | null {
  const value = equipment.computedData?.find(
    (c) => c.alias === "effective_water_temperature",
  )?.value;
  return typeof value === "number" ? value : null;
}

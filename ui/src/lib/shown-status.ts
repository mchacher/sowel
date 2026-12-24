import type { EquipmentStatus, EquipmentWithDetails } from "../types";

/**
 * The status to mark on a card, a tile or a panel. The engine also calls
 * "offline" an equipment with no data bound (spec 116): it is not set up, no
 * device is lost, so nothing is marked.
 */
export function shownStatus(
  equipment: Pick<EquipmentWithDetails, "status" | "dataBindings">,
): EquipmentStatus {
  return equipment.dataBindings.length === 0 ? "online" : equipment.status;
}

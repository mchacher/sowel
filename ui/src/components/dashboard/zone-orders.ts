import type { EquipmentWithDetails, OrderCategory } from "../../types";
import { findOrderByCategory } from "../equipments/bindingUtils";

/**
 * The order a zone command reaches on an equipment: by category only, on a device
 * that is still there, as `executeZoneOrder` finds it.
 */
export const zoneOrderBinding = (equipment: EquipmentWithDetails, category: OrderCategory) =>
  findOrderByCategory(
    equipment.orderBindings.filter((o) => o.missing !== "device"),
    [category],
  );

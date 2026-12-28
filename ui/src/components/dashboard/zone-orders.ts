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

/** Whether « Turn on » and « Turn off » reach a thermostat of the zone (#1642). */
export const zoneHasThermostatSwitch = (equipments: readonly EquipmentWithDetails[]): boolean =>
  equipments.some((eq) => eq.type === "thermostat" && !!zoneOrderBinding(eq, "toggle_power"));

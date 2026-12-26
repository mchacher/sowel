import type { EquipmentType, EquipmentWithDetails } from "../../types";
import { useShownOffline } from "../equipments/useShownOffline";

/**
 * #1578: what an offline tile does differently for a type, all in one list.
 * - `own-tile`: keeps its ordinary tile. A solar panel's inverter can go
 *   offline every night: its tile says « Standby ».
 * - `battery`: a sensor keeps its low battery sign, which may be the reason.
 */
export const OFFLINE_EXCEPTIONS: Partial<Record<EquipmentType, "own-tile" | "battery">> = {
  solar_panel: "own-tile",
  sensor: "battery",
};

/** Whether a dashboard tile gives way to the shared offline tile, whatever its type (#1578). */
export function useTileOffline(equipment: EquipmentWithDetails): boolean {
  const offline = useShownOffline(equipment);
  return offline && OFFLINE_EXCEPTIONS[equipment.type] !== "own-tile";
}

/** The equipment without its last values, so that nothing drawn from it shows a state. */
export function atRest(equipment: EquipmentWithDetails): EquipmentWithDetails {
  return { ...equipment, dataBindings: equipment.dataBindings.map((b) => ({ ...b, value: null })) };
}

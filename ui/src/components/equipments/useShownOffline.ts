import type { EquipmentWithDetails } from "../../types";
import { shownStatus } from "../../lib/shown-status";
import { useAnnexOrders } from "../annexes/useAnnexOrders";

const NO_ORDER = async () => {};

/** Whether to show an equipment as offline: its devices are, or its annex is unreachable (spec 230). */
export function useShownOffline(equipment: EquipmentWithDetails): boolean {
  const { down } = useAnnexOrders(equipment, NO_ORDER);
  return down || shownStatus(equipment) === "offline";
}

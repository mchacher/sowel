import type { EquipmentWithDetails } from "../../types";
import { shownStatus } from "../../lib/shown-status";
import { useAnnexOrders } from "../annexes/useAnnexOrders";

/**
 * An offline card steps back: its surface and its texts at 75 %, no shadow. What
 * still works (a button, a countdown) or warns (a low battery) keeps its strength.
 * At 75 % only `text` and `text-secondary` still read (color-roles.test.ts).
 */
export const OFFLINE_CARD = "bg-surface/75 shadow-none";
export const OFFLINE_TEXT = "opacity-75";

const NO_ORDER = async () => {};

/** Whether to show an equipment as offline: its devices are, or its annex is unreachable (spec 230). */
export function useShownOffline(equipment: EquipmentWithDetails): boolean {
  const { down } = useAnnexOrders(equipment, NO_ORDER);
  return down || shownStatus(equipment) === "offline";
}

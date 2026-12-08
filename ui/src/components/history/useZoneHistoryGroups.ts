import { useMemo } from "react";
import { useEquipments } from "../../store/useEquipments";
import { useZones } from "../../store/useZones";
import type { GroupKey } from "./room-lanes";
import { zoneHistoryGroups } from "./zone-history-groups";

/**
 * Spec 231/232/235 — the groups the pills and the History button may open.
 * The room history is not fetched until opened, so they decide from the
 * equipments and zones stores (`zoneHistoryGroups`).
 */
export function useZoneHistoryGroups(
  zoneId: string | undefined,
  historyEnabled: boolean | undefined,
): ReadonlySet<GroupKey> {
  const equipments = useEquipments((s) => s.equipments);
  const tree = useZones((s) => s.tree);
  return useMemo(
    () =>
      !historyEnabled || !zoneId
        ? new Set<GroupKey>()
        : zoneHistoryGroups(equipments, tree, zoneId),
    [equipments, tree, zoneId, historyEnabled],
  );
}

import { useMemo } from "react";
import { useEquipments } from "../../store/useEquipments";
import { resolveHistorize } from "../../lib/history-defaults";
import { groupOf, type GroupKey } from "./room-lanes";

/**
 * Spec 231/232 — the groups a zone's own equipments have a historized series
 * of. The room history is not fetched until opened, so the pills and the
 * History button decide from the equipments store.
 */
export function useZoneHistoryGroups(
  zoneId: string | undefined,
  historyEnabled: boolean | undefined,
): ReadonlySet<GroupKey> {
  const equipments = useEquipments((s) => s.equipments);
  return useMemo(() => {
    const out = new Set<GroupKey>();
    if (!historyEnabled || !zoneId) return out;
    for (const eq of equipments) {
      if (eq.zoneId !== zoneId || !eq.enabled) continue;
      for (const b of eq.dataBindings) {
        if (!resolveHistorize(b.historize ?? null, b.alias, b.category)) continue;
        const g = groupOf({ category: b.category, equipmentType: eq.type });
        if (g) out.add(g);
      }
    }
    return out;
  }, [equipments, zoneId, historyEnabled]);
}

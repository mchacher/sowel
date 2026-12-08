import { useMemo } from "react";
import { useEquipments } from "../../store/useEquipments";
import { useZones } from "../../store/useZones";
import { isSubmeterEquipment } from "../../lib/metering";
import type { ZoneWithChildren } from "../../types";
import { resolveHistorize } from "../../lib/history-defaults";
import { groupOf, type GroupKey } from "./room-lanes";

/** The zone and every zone under it, from the zone tree. */
function subtreeIds(tree: ZoneWithChildren[], zoneId: string): Set<string> {
  const out = new Set<string>([zoneId]);
  const walk = (nodes: ZoneWithChildren[], inside: boolean): void => {
    for (const n of nodes) {
      const here = inside || n.id === zoneId;
      if (here) out.add(n.id);
      walk(n.children, here);
    }
  };
  walk(tree, false);
  return out;
}

/**
 * Spec 231/232 — the groups the equipments of a zone and of its sub-zones
 * (spec 235) have a historized series of; power only on a submeter, as the
 * server selects it. The room history is not fetched until opened, so the pills and the
 * History button decide from the equipments store.
 */
export function useZoneHistoryGroups(
  zoneId: string | undefined,
  historyEnabled: boolean | undefined,
): ReadonlySet<GroupKey> {
  const equipments = useEquipments((s) => s.equipments);
  const tree = useZones((s) => s.tree);
  return useMemo(() => {
    const out = new Set<GroupKey>();
    if (!historyEnabled || !zoneId) return out;
    const zoneIds = subtreeIds(tree, zoneId);
    for (const eq of equipments) {
      if (!zoneIds.has(eq.zoneId) || !eq.enabled) continue;
      const submeter = isSubmeterEquipment(eq);
      for (const b of eq.dataBindings) {
        if (!resolveHistorize(b.historize ?? null, b.alias, b.category)) continue;
        if (b.category === "power" && !submeter) continue;
        const g = groupOf({ category: b.category, equipmentType: eq.type });
        if (g) out.add(g);
      }
    }
    return out;
  }, [equipments, tree, zoneId, historyEnabled]);
}

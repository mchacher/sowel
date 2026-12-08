import { resolveHistorize } from "../../lib/history-defaults";
import { isSubmeterEquipment } from "../../lib/metering";
import type { EquipmentWithDetails, ZoneWithChildren } from "../../types";
import { groupOf, type GroupKey } from "./room-lanes";

/** The zone and every zone under it, from the zone tree. */
export function subtreeIds(tree: ZoneWithChildren[], zoneId: string): Set<string> {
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
 * Spec 231/232/235 — the groups the equipments of a zone and of its sub-zones
 * have a historized series of, under the server's rules (power only on a
 * submeter, a temperature only under the alias `temperature`).
 */
export function zoneHistoryGroups(
  equipments: EquipmentWithDetails[],
  tree: ZoneWithChildren[],
  zoneId: string,
): Set<GroupKey> {
  const out = new Set<GroupKey>();
  const zoneIds = subtreeIds(tree, zoneId);
  for (const eq of equipments) {
    if (!zoneIds.has(eq.zoneId) || !eq.enabled) continue;
    const submeter = isSubmeterEquipment(eq);
    for (const b of eq.dataBindings) {
      if (!resolveHistorize(b.historize ?? null, b.alias, b.category)) continue;
      if (b.category === "power" && !submeter) continue;
      if (b.category === "temperature" && b.alias !== "temperature") continue;
      const g = groupOf({ category: b.category, equipmentType: eq.type });
      if (g) out.add(g);
    }
  }
  return out;
}

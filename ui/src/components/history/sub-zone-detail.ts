import type { ZoneWithChildren } from "../../types";
import type { DetailOf } from "./room-lanes";

function find(nodes: ZoneWithChildren[], id: string): ZoneWithChildren | null {
  for (const n of nodes) {
    if (n.id === id) return n;
    const hit = find(n.children, id);
    if (hit) return hit;
  }
  return null;
}

function collect(node: ZoneWithChildren, into: Set<string>): void {
  into.add(node.id);
  for (const c of node.children) collect(c, into);
}

/**
 * Spec 235 — under a zone with sub-zones, a series of a descendant zone goes
 * to the detail line of the zone's direct child it sits under; a series of the
 * zone's own equipments keeps its own line. Undefined for a zone without
 * children: one detail line per series, as before.
 */
export function subZoneDetail(zoneId: string, tree: ZoneWithChildren[]): DetailOf | undefined {
  const zone = find(tree, zoneId);
  if (!zone || zone.children.length === 0) return undefined;
  const childOf = new Map<string, { child: ZoneWithChildren; order: number }>();
  zone.children.forEach((child, order) => {
    const ids = new Set<string>();
    collect(child, ids);
    for (const id of ids) childOf.set(id, { child, order });
  });
  return (s) => {
    const hit = childOf.get(s.zoneId);
    if (!hit) return { id: `eq:${s.equipmentId}:${s.alias}`, name: s.equipmentName };
    const { child, order } = hit;
    return { id: `zone:${child.id}`, name: child.name, zoneId: child.id, order };
  };
}

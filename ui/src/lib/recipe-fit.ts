import type { RecipeInfo, RecipeInstance, ZoneWithChildren } from "../types";
import { matchesEquipmentType, type EquipmentCandidate } from "./recipe-slots";
import { flattenZonesWithPath, withoutAnnexZones, type ZoneOption } from "./zone-path";

/**
 * Which zones can take a recipe (spec 242). One rule for the « + » of the zone
 * page and for the activation panel of the recipe page, so the two never
 * disagree about what a room can do.
 */
export interface FitContext {
  equipments: readonly EquipmentCandidate[];
  instances: readonly RecipeInstance[];
  zoneTree: readonly ZoneWithChildren[];
}

/** The zone and everything below it. */
export function zoneWithDescendantIds(
  tree: readonly ZoneWithChildren[],
  zoneId: string,
): Set<string> {
  const ids = new Set<string>();
  const collect = (nodes: readonly ZoneWithChildren[], inside: boolean): void => {
    for (const n of nodes) {
      const here = inside || n.id === zoneId;
      if (here) ids.add(n.id);
      if (n.children.length > 0) collect(n.children, here);
    }
  };
  collect(tree, false);
  return ids;
}

/** The lights a recipe instance of this zone already manages. */
export function usedLightIdsIn(instances: readonly RecipeInstance[], zoneId: string): Set<string> {
  const ids = new Set<string>();
  for (const inst of instances) {
    if (inst.params.zone !== zoneId) continue;
    if (typeof inst.params.light === "string") ids.add(inst.params.light);
    if (Array.isArray(inst.params.lights)) {
      for (const id of inst.params.lights) {
        if (typeof id === "string") ids.add(id);
      }
    }
  }
  return ids;
}

/** True when every equipment the recipe requires can be found for this zone. */
export function recipeFitsZone(recipe: RecipeInfo, zoneId: string, ctx: FitContext): boolean {
  const required = recipe.slots.filter((s) => s.type === "equipment" && s.required);
  if (required.length === 0) return true;
  const inside = zoneWithDescendantIds(ctx.zoneTree, zoneId);
  const usedLights = usedLightIdsIn(ctx.instances, zoneId);
  return required.every((slot) =>
    ctx.equipments.some((eq) => {
      if (slot.constraints?.crossZone !== true) {
        const allowed =
          slot.constraints?.includeDescendants === true
            ? inside.has(eq.zoneId)
            : eq.zoneId === zoneId;
        if (!allowed) return false;
      }
      if (!slot.list && usedLights.has(eq.id)) return false;
      return slot.constraints?.equipmentType
        ? matchesEquipmentType(eq.type, slot.constraints.equipmentType)
        : true;
    }),
  );
}

/** The zones a recipe can be activated in, in tree order, a Solite box's zones left out. */
export function zonesForRecipe(recipe: RecipeInfo, ctx: FitContext): ZoneOption[] {
  return flattenZonesWithPath(withoutAnnexZones([...ctx.zoneTree])).filter((z) =>
    recipeFitsZone(recipe, z.id, ctx),
  );
}

import { useId, useMemo, useState } from "react";
import { usedLightIdsIn, slotCandidates, zoneWithDescendantIds } from "../../lib/recipe-fit";
import { isSlotHidden } from "../../lib/recipe-slots";
import { useEquipments } from "../../store/useEquipments";
import { useRecipes } from "../../store/useRecipes";
import { useZoneAggregation } from "../../store/useZoneAggregation";
import { useZones } from "../../store/useZones";
import type { EquipmentWithDetails, RecipeInfo, RecipeInstance, RecipeSlotDef } from "../../types";
import {
  defaultValueOf,
  formSections,
  isExtraGroup,
  isSlotSet,
  sameSlotValue,
  slotError,
  toPayload,
  getGroupKeys,
} from "./recipe-slot-helpers";
import { useZoneOptions } from "./useZoneOptions";

/**
 * The state of a recipe's settings form (spec 254), for a new instance or an
 * existing one: values, what is on screen, what is wrong, what changed. The
 * hosts (activation panel, room, settings window) only bring their buttons.
 */
export function useRecipeForm({
  recipe,
  zoneId,
  instance,
}: {
  recipe: RecipeInfo;
  zoneId: string;
  /** The instance being set; absent to activate a new one. */
  instance?: RecipeInstance;
}) {
  const domId = useId();
  const instances = useRecipes((s) => s.instances);
  const equipments = useEquipments((s) => s.equipments);
  const luminosity = useZoneAggregation((s) => s.data[zoneId]?.luminosity);
  const zoneTree = useZones((s) => s.tree);
  const { allZones, zoneChains } = useZoneOptions(zoneTree);

  const scope = useMemo(
    () => ({
      equipments,
      zoneIds: zoneWithDescendantIds(zoneTree, zoneId),
      usedLights: usedLightIdsIn(
        instances.filter((i) => i.id !== instance?.id),
        zoneId,
      ),
    }),
    [equipments, zoneTree, zoneId, instances, instance?.id],
  );
  const candidates = (slot: RecipeSlotDef): EquipmentWithDetails[] =>
    slotCandidates(slot, zoneId, scope);

  // What the form starts from, and what « changed » compares with. A slot the
  // instance does not have yet (a newer version of the recipe) gets its default.
  const [start] = useState<Record<string, string>>(() => {
    const values: Record<string, string> = {};
    for (const [key, val] of Object.entries(instance?.params ?? {})) {
      values[key] = Array.isArray(val) ? val.join(",") : String(val ?? "");
    }
    for (const slot of recipe.slots) {
      if (slot.id in values) continue;
      values[slot.id] = slot.id === "zone" ? zoneId : defaultValueOf(slot);
      // One solar meter in the house: nothing to choose.
      if (!instance && slot.type === "equipment" && slot.required) {
        const found = slotCandidates(slot, zoneId, scope);
        if (found.length === 1) values[slot.id] = found[0].id;
      }
    }
    return values;
  });
  const [params, setParams] = useState(start);
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        getGroupKeys(recipe.slots).filter(
          (group) =>
            !isExtraGroup(group, recipe.slots) ||
            recipe.slots.some((s) => s.group === group && !s.advanced && isSlotSet(s, start)),
        ),
      ),
  );
  /** The list slot whose page is open. */
  const [picking, setPicking] = useState<string | null>(null);

  // Slots that make no sense in this room or house.
  const slots = recipe.slots.filter((slot) => {
    if (slot.id === "zone") return false;
    if (slot.id === "luxThreshold") return luminosity !== undefined && luminosity !== null;
    if (slot.id === "buttons") return equipments.some((eq) => eq.type === "button");
    return true;
  });
  const isShown = (slot: RecipeSlotDef) => !isSlotHidden(slot, params, recipe.slots);
  const allSections = formSections(slots);
  const isOpen = (key: string) => openGroups.has(key);
  const sections = allSections.filter((s) => s.kind !== "group" || isOpen(s.key));
  const closedGroups = allSections.filter((s) => s.kind === "group" && !isOpen(s.key));
  const advanced = allSections.find((s) => s.kind === "advanced");

  // Closed when nothing in it was chosen: folding must not hide a choice.
  const [advancedOpen, setAdvancedOpen] = useState(
    () => advanced?.slots.some((s) => isSlotSet(s, start)) ?? false,
  );

  const isChanged = (slot: RecipeSlotDef) =>
    !sameSlotValue(slot, params[slot.id] ?? "", start[slot.id] ?? "");

  // Refused submits: from the first one, the fields say what is wrong with them.
  const [refusals, setRefusals] = useState(0);

  const set = (slotId: string, value: string) => setParams((p) => ({ ...p, [slotId]: value }));

  /**
   * The params to send, or null when a field refuses its value: the field then
   * says so and takes the focus. `offScreen` is the required slot nobody can
   * fill here, which only a message of the form can name.
   */
  const check = (): {
    payload: Record<string, unknown> | null;
    offScreen: RecipeSlotDef | null;
  } => {
    const shown = sections.flatMap((s) => s.slots).filter(isShown);
    const wrong = shown.filter((s) => slotError(s, params[s.id] ?? ""));
    if (wrong.length > 0) {
      setPicking(null);
      if (advanced?.slots.some((s) => wrong.includes(s))) setAdvancedOpen(true);
      setRefusals((n) => n + 1);
      return { payload: null, offScreen: null };
    }
    const missing = recipe.slots.find((s) => s.type !== "boolean" && s.required && !params[s.id]);
    if (missing) return { payload: null, offScreen: missing };
    return { payload: toPayload(recipe.slots, params), offScreen: null };
  };

  return {
    domId,
    sectionDomId: (key: string) => `${domId}-section-${key}`,
    recipe,
    params,
    set,
    candidates,
    equipments,
    allZones,
    zoneChains,
    sections,
    closedGroups,
    isShown,
    isChanged,
    openGroup: (key: string) => setOpenGroups((prev) => new Set([...prev, key])),
    /** Back to what the group is before anyone opens it. */
    removeGroup: (key: string) => {
      const inGroup = recipe.slots.filter((s) => s.group === key && !s.advanced);
      setParams((p) => ({
        ...p,
        ...Object.fromEntries(inGroup.map((s) => [s.id, defaultValueOf(s)])),
      }));
      setOpenGroups((prev) => new Set([...prev].filter((k) => k !== key)));
    },
    advancedOpen,
    setAdvancedOpen,
    picking,
    setPicking,
    refusals,
    check,
    changedCount: slots.filter((s) => isShown(s) && isChanged(s)).length,
    // A required setting added by a newer version shows its default but is not
    // stored: saving must stay possible, or it would never be.
    hasUnsavedDefault:
      !!instance &&
      slots.some((s) => s.required && !(s.id in instance.params) && params[s.id] !== ""),
  };
}

export type RecipeFormState = ReturnType<typeof useRecipeForm>;

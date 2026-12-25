import { useState, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Minus, X, Loader2 } from "lucide-react";
import { useRecipes } from "../../store/useRecipes";
import { useEquipments } from "../../store/useEquipments";
import { useZones } from "../../store/useZones";
import { useZoneAggregation } from "../../store/useZoneAggregation";
import type { RecipeInfo, RecipeInstance, RecipeSlotDef, EquipmentWithDetails } from "../../types";
import {
  recipeName,
  recipeDescription,
  recipeSlotName,
  recipeGroupLabel,
} from "../../lib/recipe-i18n";
import { isSlotHidden, matchesEquipmentType } from "../../lib/recipe-slots";
import { usedLightIdsIn, zoneWithDescendantIds } from "../../lib/recipe-fit";
import {
  groupSlots,
  isGroupRequired,
  getGroupKeys,
  groupGridClass,
  hasLimitError,
  isWideSlot,
  focusFirstInvalid,
  type SlotChunk,
} from "./recipe-slot-helpers";
import { RecipeSlotField } from "./RecipeSlotField";
import { useZoneOptions } from "./useZoneOptions";
import { apiErrorText } from "../../lib/api-error";
import { btnPrimary, btnSecondary } from "../ui/buttons";

// ============================================================
// Add recipe wizard (step 1: choose recipe, step 2: configure)
// ============================================================

export function AddRecipeForm({
  zoneId,
  recipes,
  initialRecipeId,
  onClose,
  panel,
}: {
  zoneId: string;
  recipes: RecipeInfo[];
  initialRecipeId: string;
  onClose: () => void;
  /** Inside the activation panel (spec 242), which has its own title and
   *  buttons: optional fields outside a group are folded there. */
  panel?: {
    formId: string;
    onSubmitting: (submitting: boolean) => void;
    onCreated: (instance: RecipeInstance) => void;
  };
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith("fr") ? "fr" : "en";
  const createInstance = useRecipes((s) => s.createInstance);
  const instances = useRecipes((s) => s.instances);
  const equipments = useEquipments((s) => s.equipments);
  const zoneAggregation = useZoneAggregation((s) => s.data);
  const zoneTree = useZones((s) => s.tree);
  const selectedRecipeId = initialRecipeId;
  const [params, setParams] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // Refused submits: from the first one, the fields say what is wrong with them.
  const [refusals, setRefusals] = useState(0);
  const formRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (refusals > 0) focusFirstInvalid(formRef.current);
  }, [refusals]);
  const [visibleGroups, setVisibleGroups] = useState<Set<string>>(new Set());

  const selectedRecipe = recipes.find((r) => r.id === selectedRecipeId);

  // Flatten zone tree for equipment list picker
  const { allZones, zoneChains } = useZoneOptions(zoneTree);

  // Set of {zoneId} ∪ {descendantIds(zoneId)} used by slots with constraints.includeDescendants.
  const zoneAndDescendantIds = useMemo(
    () => zoneWithDescendantIds(zoneTree, zoneId),
    [zoneTree, zoneId],
  );

  // Light IDs already managed by a recipe instance in this zone
  const usedLightIds = useMemo(() => usedLightIdsIn(instances, zoneId), [instances, zoneId]);

  /** Equipment types that are global (not zone-scoped) — always shown regardless of zone. */
  const GLOBAL_EQUIPMENT_TYPES = new Set(["weather", "weather_forecast"]);

  // Filter equipments matching slot constraints, excluding already-used lights
  const getEquipmentOptions = (slotId: string): EquipmentWithDetails[] => {
    const slot = selectedRecipe?.slots.find((s) => s.id === slotId);
    if (!slot) return [];

    const isGlobalSlot =
      slot.constraints?.equipmentType &&
      (Array.isArray(slot.constraints.equipmentType)
        ? slot.constraints.equipmentType.some((t) => GLOBAL_EQUIPMENT_TYPES.has(t))
        : GLOBAL_EQUIPMENT_TYPES.has(slot.constraints.equipmentType));
    const isCrossZone = slot.constraints?.crossZone === true;
    const includeDescendants = slot.constraints?.includeDescendants === true;

    return equipments.filter((eq) => {
      if (!isGlobalSlot && !isCrossZone) {
        const allowed = includeDescendants
          ? zoneAndDescendantIds.has(eq.zoneId)
          : eq.zoneId === zoneId;
        if (!allowed) return false;
      }
      if (slot.type === "equipment" && !slot.list && usedLightIds.has(eq.id)) return false;
      if (slot.constraints?.equipmentType) {
        return matchesEquipmentType(eq.type, slot.constraints.equipmentType);
      }
      return true;
    });
  };

  // Hide luxThreshold when zone has no lux sensor
  const shouldShowSlot = (slotId: string): boolean => {
    if (slotId === "luxThreshold") {
      const agg = zoneAggregation[zoneId];
      return agg?.luminosity !== undefined && agg?.luminosity !== null;
    }
    if (slotId === "buttons") {
      return equipments.some((eq) => eq.type === "button");
    }
    return true;
  };

  // Initialize default params when recipe is selected. Once per recipe and zone:
  // the store replaces its recipes on every refresh, which must not empty a form
  // being filled.
  const initialized = useRef("");
  useEffect(() => {
    if (!selectedRecipe) return;
    const key = `${selectedRecipeId}|${zoneId}`;
    if (initialized.current === key) return;
    initialized.current = key;
    const defaults: Record<string, string> = {};
    for (const slot of selectedRecipe.slots) {
      if (slot.id === "zone") {
        defaults[slot.id] = zoneId;
      } else if (slot.defaultValue !== undefined) {
        defaults[slot.id] = String(slot.defaultValue);
      } else {
        defaults[slot.id] = "";
      }
    }
    setParams(defaults);
    setError("");
    // Show required groups by default, hide optional ones
    const requiredGroups = new Set<string>();
    for (const gk of getGroupKeys(selectedRecipe.slots)) {
      if (isGroupRequired(gk, selectedRecipe.slots)) requiredGroups.add(gk);
    }
    setVisibleGroups(requiredGroups);
  }, [selectedRecipeId, selectedRecipe, zoneId]);

  const markSubmitting = (value: boolean) => {
    setSubmitting(value);
    panel?.onSubmitting(value);
  };

  const handleSubmit = async () => {
    if (!selectedRecipe || submitting) return;
    setError("");
    const onScreen = selectedRecipe.slots.filter((s) => s.id !== "zone" && shouldShowSlot(s.id));
    if (hasLimitError(onScreen, params, visibleGroups)) {
      setRefusals((n) => n + 1);
      return;
    }
    markSubmitting(true);

    const finalParams: Record<string, unknown> = {};
    for (const slot of selectedRecipe.slots) {
      const value = params[slot.id];
      if (slot.required && !value) {
        setError(t("recipes.slotRequired", { name: recipeSlotName(selectedRecipe, slot, lang) }));
        markSubmitting(false);
        return;
      }
      if (slot.type === "boolean") {
        finalParams[slot.id] = value === "true";
      } else if (slot.list) {
        finalParams[slot.id] = value ? value.split(",").filter(Boolean) : [];
      } else {
        finalParams[slot.id] = value;
      }
    }

    try {
      const instance = await createInstance(selectedRecipeId, finalParams);
      if (panel) panel.onCreated(instance);
      else onClose();
    } catch (err) {
      setError(apiErrorText(err, t));
      markSubmitting(false);
    }
  };

  const fields = () => {
    if (!selectedRecipe) return null;
    const filteredSlots = selectedRecipe.slots.filter(
      (slot) => slot.id !== "zone" && shouldShowSlot(slot.id),
    );
    const chunks = groupSlots(filteredSlots);
    const allGroupKeys = getGroupKeys(selectedRecipe.slots);
    const hiddenGroups = allGroupKeys.filter((gk) => !visibleGroups.has(gk));
    const field = (slot: RecipeSlotDef, grouped: boolean) => (
      <RecipeSlotField
        slot={slot}
        recipe={selectedRecipe}
        lang={lang}
        params={params}
        onChange={(v) => setParams((prev) => ({ ...prev, [slot.id]: v }))}
        equipments={equipments}
        options={slot.type === "equipment" ? getEquipmentOptions(slot.id) : []}
        zones={allZones}
        zoneChains={zoneChains}
        grouped={grouped}
        showErrors={refusals > 0}
      />
    );
    const renderChunk = (chunk: SlotChunk) => {
      // Grouped slots — render as compact inline row
      if (chunk.group) {
        if (!visibleGroups.has(chunk.group)) return null;
        const groupKey = chunk.group;
        const shown = chunk.slots.filter((s) => !isSlotHidden(s, params, selectedRecipe.slots));
        const short = shown.filter((s) => !isWideSlot(s));
        const wide = (type: RecipeSlotDef["type"]) =>
          shown
            .filter((s) => isWideSlot(s) && s.type === type)
            .map((slot) => <div key={slot.id}>{field(slot, true)}</div>);
        return (
          <div key={groupKey} className="mb-2.5 pl-2 border-l-2 border-border">
            <div className="flex items-center justify-between mb-1">
              <span className="text-small font-medium text-text-secondary">
                {recipeGroupLabel(selectedRecipe, groupKey, lang)}
              </span>
              {!isGroupRequired(groupKey, selectedRecipe.slots) && (
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...params };
                    for (const s of chunk.slots) next[s.id] = "";
                    setParams(next);
                    setVisibleGroups((prev) => {
                      const n = new Set(prev);
                      n.delete(groupKey);
                      return n;
                    });
                  }}
                  className="p-0.5 rounded-sm text-text-tertiary hover:text-error hover:bg-error/5 transition-colors duration-150"
                  title={t("common.delete")}
                >
                  <Minus size={14} strokeWidth={1.5} />
                </button>
              )}
            </div>
            <div className="space-y-2.5">
              {wide("equipment")}
              {short.length > 0 && (
                <div className={groupGridClass(short.length)}>
                  {short.map((slot) => (
                    <div key={slot.id}>{field(slot, true)}</div>
                  ))}
                </div>
              )}
              {wide("zone")}
              {wide("select")}
            </div>
          </div>
        );
      }
      // Ungrouped — render each slot individually
      return chunk.slots.map((slot) =>
        isSlotHidden(slot, params, selectedRecipe.slots) ? null : (
          <div key={slot.id} className="mb-3">
            {field(slot, false)}
          </div>
        ),
      );
    };
    // In the panel, what the recipe can do without waits under « Advanced
    // settings », unless there would be nothing else to show.
    const isAdvanced = (c: SlotChunk) => !c.group && c.slots.every((s) => !s.required);
    const folded = panel && chunks.some((c) => !isAdvanced(c)) ? chunks.filter(isAdvanced) : [];
    const foldedSlots = folded
      .flatMap((c) => c.slots)
      .filter((s) => !isSlotHidden(s, params, selectedRecipe.slots));
    return (
      <>
        {chunks.filter((c) => !folded.includes(c)).map(renderChunk)}
        {/* Add group buttons */}
        {hiddenGroups.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-2.5">
            {hiddenGroups.map((gk) => (
              <button
                key={gk}
                type="button"
                onClick={() => {
                  setVisibleGroups((prev) => new Set([...prev, gk]));
                }}
                className="flex items-center gap-1.5 text-caption text-primary hover:text-primary-hover transition-colors duration-150"
              >
                <Plus size={14} strokeWidth={1.5} />
                {recipeGroupLabel(selectedRecipe, gk, lang)}
              </button>
            ))}
          </div>
        )}
        {foldedSlots.length > 0 && (
          <details className="mb-3">
            <summary className="mb-2 text-small text-primary cursor-pointer">
              {t("recipes.house.advanced")}
              <span className="ml-2 text-caption text-text-tertiary">
                {foldedSlots.map((s) => recipeSlotName(selectedRecipe, s, lang)).join(", ")}
              </span>
            </summary>
            {folded.map(renderChunk)}
          </details>
        )}
      </>
    );
  };

  if (panel) {
    return (
      <form
        id={panel.formId}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void handleSubmit();
        }}
      >
        <div ref={formRef}>{fields()}</div>
        {error && (
          <p role="alert" className="text-caption text-error">
            {error}
          </p>
        )}
      </form>
    );
  }

  return (
    <div className="border-t border-border-light px-4 py-3 bg-border-light/20">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <span className="text-small font-medium text-text">
          {selectedRecipe ? recipeName(selectedRecipe, lang) : ""}
        </span>
        <button
          onClick={onClose}
          className="p-1 text-text-tertiary hover:text-text transition-colors duration-150"
        >
          <X size={14} strokeWidth={1.5} />
        </button>
      </div>

      {selectedRecipe && (
        <>
          <p className="text-caption text-text-tertiary mb-3">
            {recipeDescription(selectedRecipe, lang)}
          </p>

          <div ref={formRef}>{fields()}</div>

          {error && <p className="text-caption text-error mb-3">{error}</p>}

          <div className="flex gap-2">
            <button onClick={handleSubmit} disabled={submitting} className={`${btnPrimary} flex-1`}>
              {submitting && <Loader2 size={14} className="animate-spin" />}
              {t("common.create")}
            </button>
            <button onClick={onClose} className={btnSecondary}>
              {t("common.cancel")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

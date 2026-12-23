import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { recipeName } from "../../lib/recipe-i18n";
import { zonesForRecipe } from "../../lib/recipe-fit";
import { useEquipments } from "../../store/useEquipments";
import { useRecipes } from "../../store/useRecipes";
import { useZones } from "../../store/useZones";
import type { RecipeInfo } from "../../types";
import { SidePanel } from "../services/SidePanel";
import { btnPrimary, btnSecondary } from "../shared-access/ui";
import { FIELD_LABEL } from "../ui/text-roles";
import { AddRecipeForm } from "./AddRecipeForm";

/** Spec 242 — put a recipe to work in a room that can take it. */
export function ActivateRecipePanel({
  recipe,
  onClose,
}: {
  recipe: RecipeInfo;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith("fr") ? "fr" : "en";
  const navigate = useNavigate();
  const formId = useId();
  const zoneFieldId = useId();
  const recipes = useRecipes((s) => s.recipes);
  const instances = useRecipes((s) => s.instances);
  const equipments = useEquipments((s) => s.equipments);
  const zoneTree = useZones((s) => s.tree);
  const [picked, setPicked] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const zones = useMemo(
    () => zonesForRecipe(recipe, { equipments, instances, zoneTree }),
    [recipe, equipments, instances, zoneTree],
  );
  const zoneId = picked || (zones.length === 1 ? zones[0].id : "");

  return (
    <SidePanel
      icon={recipe.icon ?? "ChefHat"}
      title={recipeName(recipe, lang)}
      subtitle={t("recipes.house.activate")}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={`${btnSecondary} ml-auto`} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            form={formId}
            disabled={!zoneId || submitting}
            className={`${btnPrimary} inline-flex items-center gap-1.5`}
          >
            {submitting && <Loader2 size={14} className="animate-spin" />}
            {t("recipes.house.activateSubmit")}
          </button>
        </>
      }
    >
      {zoneTree.length === 0 ? (
        <Loader2 size={20} className="animate-spin text-text-tertiary" />
      ) : zones.length === 0 ? (
        <p className="text-small text-text-secondary">{t("recipes.house.noFit")}</p>
      ) : (
        <>
          <div className="mb-4">
            <label htmlFor={zoneFieldId} className={FIELD_LABEL}>
              {t("recipes.house.room")}
            </label>
            <select
              id={zoneFieldId}
              value={zoneId}
              onChange={(e) => setPicked(e.target.value)}
              className="w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
            >
              {!zoneId && <option value="">{t("recipes.house.chooseRoom")}</option>}
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.label}
                </option>
              ))}
            </select>
            <p className="text-caption text-text-tertiary mt-0.5">{t("recipes.house.roomHint")}</p>
          </div>
          {zoneId && (
            <AddRecipeForm
              // Another room starts from the recipe's own values.
              key={zoneId}
              zoneId={zoneId}
              recipes={recipes}
              initialRecipeId={recipe.id}
              onClose={onClose}
              panel={{
                formId,
                onSubmitting: setSubmitting,
                onCreated: (instance) =>
                  navigate(`/home/${zoneId}`, { state: { addedRecipeInstance: instance.id } }),
              }}
            />
          )}
        </>
      )}
    </SidePanel>
  );
}

import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ChefHat, X } from "lucide-react";
import { useEquipments } from "../../store/useEquipments";
import { useRecipes } from "../../store/useRecipes";
import { useZones } from "../../store/useZones";
import type { RecipeInfo } from "../../types";
import { recipeName, recipeDescription } from "../../lib/recipe-i18n";
import { recipeFitsZone } from "../../lib/recipe-fit";

// ============================================================
// Recipe picker popover — opens from the "+" button in the zone header
// ============================================================

export function RecipePickerPopover({
  recipes,
  zoneId,
  onPick,
  onClose,
}: {
  recipes: RecipeInfo[];
  zoneId: string;
  onPick: (recipeId: string) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith("fr") ? "fr" : "en";
  const equipments = useEquipments((s) => s.equipments);
  const instances = useRecipes((s) => s.instances);
  const zoneTree = useZones((s) => s.tree);

  const availableRecipes = useMemo(
    () => recipes.filter((r) => recipeFitsZone(r, zoneId, { equipments, instances, zoneTree })),
    [recipes, equipments, instances, zoneTree, zoneId],
  );

  const list =
    availableRecipes.length === 0 ? (
      <div className="px-3 py-4 text-center text-caption text-text-tertiary">
        {t("recipes.noRecipesAvailable")}
      </div>
    ) : (
      availableRecipes.map((recipe) => (
        <button
          key={recipe.id}
          onClick={() => onPick(recipe.id)}
          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-sm hover:bg-border-light/60 transition-colors duration-150 text-left"
        >
          <div className="w-7 h-7 rounded-sm bg-border-light text-text-secondary flex items-center justify-center flex-shrink-0">
            <ChefHat size={14} strokeWidth={1.5} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-small font-medium text-text leading-tight">
              {recipeName(recipe, lang)}
            </div>
            <div
              className="text-micro text-text-tertiary leading-snug mt-0.5 overflow-hidden"
              style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}
            >
              {recipeDescription(recipe, lang)}
            </div>
          </div>
        </button>
      ))
    );

  return (
    <>
      {/* Desktop side-popover: opens to the right of the "+" button */}
      <div className="hidden sm:block absolute right-0 top-full mt-1 z-20 w-[320px] max-h-[360px] overflow-y-auto bg-surface border border-border rounded-md shadow-lg p-1">
        {list}
      </div>

      {/* Mobile bottom sheet with backdrop */}
      <div className="sm:hidden">
        <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} />
        <div className="fixed inset-x-0 bottom-0 z-50 max-h-[70vh] flex flex-col bg-surface rounded-t-lg shadow-lg">
          <div className="flex justify-center pt-2 pb-1 flex-shrink-0">
            <div className="w-10 h-1 rounded-full bg-border" />
          </div>
          <div className="flex items-center justify-between px-4 pb-2 flex-shrink-0">
            <span className="text-small font-semibold text-text">{t("recipes.addRecipe")}</span>
            <button
              onClick={onClose}
              className="p-1 rounded-sm text-text-tertiary hover:text-text hover:bg-border-light/60"
            >
              <X size={14} strokeWidth={1.5} />
            </button>
          </div>
          <div
            className="flex-1 overflow-y-auto p-1 pb-[env(safe-area-inset-bottom,0px)]"
            style={{ overscrollBehavior: "contain" }}
          >
            {list}
          </div>
        </div>
      </div>
    </>
  );
}

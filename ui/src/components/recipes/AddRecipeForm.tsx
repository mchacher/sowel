import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, X } from "lucide-react";
import { apiErrorText } from "../../lib/api-error";
import { recipeDescription, recipeName, recipeSlotName } from "../../lib/recipe-i18n";
import { useRecipes } from "../../store/useRecipes";
import type { RecipeInfo, RecipeInstance } from "../../types";
import { btnPrimary, btnSecondary } from "../ui/buttons";
import { RecipeForm } from "./RecipeForm";
import { useRecipeForm } from "./useRecipeForm";

interface Props {
  zoneId: string;
  onClose: () => void;
  /** Inside the activation panel (spec 242), which has its own title and buttons. */
  panel?: {
    formId: string;
    onSubmitting: (submitting: boolean) => void;
    onCreated: (instance: RecipeInstance) => void;
  };
}

/** Puts a recipe to work in a room: its settings, then « Create ». */
export function AddRecipeForm({
  recipes,
  initialRecipeId,
  ...props
}: Props & { recipes: RecipeInfo[]; initialRecipeId: string }) {
  const recipe = recipes.find((r) => r.id === initialRecipeId);
  // Another recipe or another room starts over; a refresh of the store does not.
  return recipe ? <Form key={`${recipe.id}|${props.zoneId}`} recipe={recipe} {...props} /> : null;
}

function Form({ recipe, zoneId, onClose, panel }: Props & { recipe: RecipeInfo }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith("fr") ? "fr" : "en";
  const createInstance = useRecipes((s) => s.createInstance);
  const form = useRecipeForm({ recipe, zoneId });
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const markSubmitting = (value: boolean) => {
    setSubmitting(value);
    panel?.onSubmitting(value);
  };

  const submit = async () => {
    if (submitting) return;
    const { payload, offScreen } = form.check();
    setError(
      offScreen ? t("recipes.slotRequired", { name: recipeSlotName(recipe, offScreen, lang) }) : "",
    );
    if (!payload) return;
    markSubmitting(true);
    try {
      const instance = await createInstance(recipe.id, payload);
      if (panel) panel.onCreated(instance);
      else onClose();
    } catch (err) {
      setError(apiErrorText(err, t));
      markSubmitting(false);
    }
  };

  const alert = error && (
    <p role="alert" className="mt-3 text-small text-error">
      {error}
    </p>
  );

  if (panel) {
    return (
      <form
        id={panel.formId}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <RecipeForm form={form} lang={lang} />
        {alert}
      </form>
    );
  }

  return (
    <div className="border-t border-border-light px-4 py-3">
      <div className="flex items-center justify-between">
        <span className="text-body font-semibold text-text">{recipeName(recipe, lang)}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("common.close")}
          className="hit-44 relative p-1 text-text-tertiary hover:text-text transition-colors duration-150"
        >
          <X size={16} strokeWidth={1.5} />
        </button>
      </div>
      <p className="text-caption text-text-tertiary mb-2">{recipeDescription(recipe, lang)}</p>
      <RecipeForm form={form} lang={lang} />
      {alert}
      <div className="flex gap-2 mt-4">
        <button
          type="button"
          onClick={() => void submit()}
          disabled={submitting}
          className={`${btnPrimary} flex-1`}
        >
          {submitting && <Loader2 size={14} className="animate-spin" />}
          {t("common.create")}
        </button>
        <button type="button" onClick={onClose} className={btnSecondary}>
          {t("common.cancel")}
        </button>
      </div>
    </div>
  );
}

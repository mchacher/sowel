import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Plus } from "lucide-react";
import { recipeGroupLabel, recipeSlotName } from "../../lib/recipe-i18n";
import { btnText } from "../ui/buttons";
import {
  focusFirstInvalid,
  isExtraGroup,
  isSlotSet,
  type FormSection,
} from "./recipe-slot-helpers";
import { RecipeSlotField } from "./RecipeSlotField";
import { RecipeSlotPicker } from "./RecipeSlotPicker";
import type { RecipeFormState } from "./useRecipeForm";

/** The settings of a recipe (spec 254), to activate it or to change an instance. */
export function RecipeForm({ form, lang }: { form: RecipeFormState; lang: string }) {
  const { t } = useTranslation();
  const { recipe } = form;
  const picked = form.picking && recipe.slots.find((s) => s.id === form.picking);

  // Back from a list, on the line that opened it.
  const lastPicked = useRef<string | null>(null);
  useEffect(() => {
    if (form.picking) lastPicked.current = form.picking;
    else if (lastPicked.current) {
      document.getElementById(`${form.domId}-${lastPicked.current}`)?.focus();
      lastPicked.current = null;
    }
  }, [form.picking, form.domId]);

  // A refused submit: to the first field that says why. After the effect
  // above, which would otherwise win when a list was open.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (form.refusals > 0) focusFirstInvalid(body.current);
  }, [form.refusals]);

  const rows = (section: FormSection) => (
    <div className="divide-y divide-border-light">
      {section.slots.filter(form.isShown).map((slot) => (
        <RecipeSlotField key={slot.id} slot={slot} form={form} lang={lang} />
      ))}
    </div>
  );

  const advanced = (section: FormSection) => {
    const shown = section.slots.filter(form.isShown);
    const set = shown.filter((s) => isSlotSet(s, form.params)).length;
    const note =
      set > 0
        ? t("recipes.form.advancedSet", { count: shown.length, set })
        : shown.map((s) => recipeSlotName(recipe, s, lang)).join(", ");
    return (
      <section key={section.key} id={form.sectionDomId(section.key)} className="mt-5 scroll-mt-3">
        <button
          type="button"
          aria-expanded={form.advancedOpen}
          onClick={() => form.setAdvancedOpen(!form.advancedOpen)}
          className="w-full min-h-11 flex items-center gap-3 text-left cursor-pointer"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-body font-semibold text-primary">
              {t("recipes.house.advanced")}
            </span>
            <span className="block truncate text-caption text-text-tertiary">{note}</span>
          </span>
          <ChevronDown
            size={18}
            strokeWidth={1.5}
            aria-hidden="true"
            className={`shrink-0 text-primary transition-transform duration-150 ${form.advancedOpen ? "rotate-180" : ""}`}
          />
        </button>
        {form.advancedOpen && rows(section)}
      </section>
    );
  };

  if (picked) {
    return <RecipeSlotPicker slot={picked} form={form} lang={lang} />;
  }

  return (
    <div ref={body}>
      {form.sections
        .filter((s) => s.kind !== "advanced")
        .map((section, i) => (
          <section
            key={section.key}
            id={form.sectionDomId(section.key)}
            aria-label={
              section.kind === "group" ? recipeGroupLabel(recipe, section.key, lang) : undefined
            }
            className={`scroll-mt-3 ${i > 0 ? "mt-5" : ""}`}
          >
            {section.kind === "group" && (
              <div className="min-h-8 flex items-center justify-between gap-3">
                <h3 className="text-body font-semibold text-text">
                  {recipeGroupLabel(recipe, section.key, lang)}
                </h3>
                {isExtraGroup(section.key, recipe.slots) && (
                  <button
                    type="button"
                    className={btnText}
                    onClick={() => form.removeGroup(section.key)}
                  >
                    {t("recipes.form.removeGroup")}
                  </button>
                )}
              </div>
            )}
            {rows(section)}
          </section>
        ))}
      {form.closedGroups.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-x-5">
          {form.closedGroups.map((group) => (
            <button
              key={group.key}
              type="button"
              className={`${btnText} min-h-11 sm:min-h-9`}
              onClick={() => form.openGroup(group.key)}
            >
              <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
              {recipeGroupLabel(recipe, group.key, lang)}
            </button>
          ))}
        </div>
      )}
      {form.sections.filter((s) => s.kind === "advanced").map(advanced)}
    </div>
  );
}

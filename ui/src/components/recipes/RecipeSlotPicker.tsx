import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft } from "lucide-react";
import { recipeSlotDescription, recipeSlotName } from "../../lib/recipe-i18n";
import type { RecipeSlotDef } from "../../types";
import { btnText } from "../ui/buttons";
import { selectedIds } from "./recipe-slot-helpers";
import type { RecipeFormState } from "./useRecipeForm";

/**
 * The page of a list slot (spec 254): it takes the place of the form while one
 * ticks equipments or zones, then gives it back.
 */
export function RecipeSlotPicker({
  slot,
  form,
  lang,
}: {
  slot: RecipeSlotDef;
  form: RecipeFormState;
  lang: string;
}) {
  const { t } = useTranslation();
  const name = recipeSlotName(form.recipe, slot, lang);
  const help = recipeSlotDescription(form.recipe, slot, lang);
  const selected = selectedIds(slot, form.params[slot.id] ?? "", form.allZones);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus(), []);

  // One step back, not out of the window with everything typed in it. Caught
  // before any host's own listener, wherever the focus is.
  const { setPicking } = form;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setPicking(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [setPicking]);

  const zoneOf = new Map(form.allZones.map((z) => [z.id, z.label]));
  const order = new Map(form.allZones.map((z, i) => [z.id, i]));
  const offered = slot.type === "zone" ? [] : form.candidates(slot);
  // Ticked, but no longer offered: moved to another room, or deleted.
  const lost = selected.filter((id) => !offered.some((e) => e.id === id));
  const items: { id: string; name: string; note?: string; depth?: number }[] =
    slot.type === "zone"
      ? form.allZones.map((z) => ({ id: z.id, name: z.name, depth: z.depth }))
      : [
          ...[...offered]
            .sort((a, b) => (order.get(a.zoneId) ?? 1e6) - (order.get(b.zoneId) ?? 1e6))
            .map((e) => ({ id: e.id, name: e.name, note: zoneOf.get(e.zoneId) })),
          ...lost.map((id) => {
            const eq = form.equipments.find((e) => e.id === id);
            return {
              id,
              name: eq?.name ?? t("recipes.form.gone"),
              note: eq && zoneOf.get(eq.zoneId),
            };
          }),
        ];
  const set = (ids: string[]) => form.set(slot.id, ids.join(","));
  const allOn = items.length > 0 && items.every((i) => selected.includes(i.id));

  return (
    <div role="group" aria-label={name}>
      <div className="flex items-center justify-between gap-3 mb-1">
        <button
          ref={back}
          type="button"
          onClick={() => form.setPicking(null)}
          aria-label={t("recipes.form.backFrom", { name })}
          className="min-h-11 -ml-1 pr-2 flex items-center gap-1 min-w-0 text-lead font-semibold text-text cursor-pointer"
        >
          <ChevronLeft size={20} strokeWidth={1.5} className="shrink-0 text-primary" />
          <span className="truncate">{name}</span>
        </button>
        {items.length > 1 && (
          <button
            type="button"
            className={`${btnText} min-h-11 shrink-0`}
            onClick={() => set(allOn ? [] : items.map((i) => i.id))}
          >
            {t(allOn ? "recipes.form.uncheckAll" : "recipes.form.checkAll")}
          </button>
        )}
      </div>
      {help && <p className="text-caption text-text-tertiary mb-2">{help}</p>}
      {items.length === 0 && (
        <p className="text-small text-text-secondary">{t("recipes.form.nothing")}</p>
      )}
      <div className="divide-y divide-border-light">
        {items.map((item) => (
          <label
            key={item.id}
            className="min-h-11 flex items-center gap-3 py-1 text-body text-text cursor-pointer"
            style={item.depth ? { paddingLeft: `${item.depth * 16}px` } : undefined}
          >
            <input
              type="checkbox"
              className="w-4 h-4 shrink-0"
              checked={selected.includes(item.id)}
              onChange={() => {
                set(
                  selected.includes(item.id)
                    ? selected.filter((id) => id !== item.id)
                    : [...selected, item.id],
                );
                // Its line goes away with the tick: keep the focus in the page.
                if (lost.includes(item.id)) back.current?.focus();
              }}
            />
            <span className="min-w-0 truncate">{item.name}</span>
            {item.note && (
              <span className="ml-auto max-w-[50%] truncate text-small text-text-tertiary">
                {item.note}
              </span>
            )}
          </label>
        ))}
      </div>
    </div>
  );
}

import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { formatDuration, formatNumber } from "../../lib/format";
import {
  recipeSlotDescription,
  recipeSlotName,
  recipeSlotOptionLabel,
} from "../../lib/recipe-i18n";
import type { RecipeSlotDef } from "../../types";
import { choiceOff, choiceOn } from "../ui/buttons";
import { Switch } from "../ui/Switch";
import {
  defaultValueOf,
  durationToMinutes,
  minutesToDuration,
  sameSlotValue,
  selectedIds,
  slotError,
} from "./recipe-slot-helpers";
import type { RecipeFormState } from "./useRecipeForm";

// 16 px on a phone: Safari zooms the page on a field with smaller text.
const CONTROL =
  "min-h-11 sm:min-h-9 px-3 py-1 text-lead sm:text-body border bg-surface rounded-sm text-text placeholder:text-text-tertiary";
const NO_SPINNER =
  "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";

/**
 * One setting of a recipe (spec 254): its name and help on the left, its value
 * on the right. Every slot type is drawn here, for the activation as for the
 * settings, so a type cannot be handled in one and forgotten in the other.
 */
export function RecipeSlotField({
  slot,
  form,
  lang,
}: {
  slot: RecipeSlotDef;
  form: RecipeFormState;
  lang: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { recipe, params } = form;
  const value = params[slot.id] ?? "";
  const set = (next: string) => form.set(slot.id, next);
  const name = recipeSlotName(recipe, slot, lang);
  const help = recipeSlotDescription(recipe, slot, lang);
  const unit = slot.type === "duration" ? t("time.min") : slot.unit;
  const error = form.refusals > 0 ? slotError(slot, value) : null;
  const describedBy =
    [unit && `${id}-unit`, help && `${id}-help`, error && `${id}-error`]
      .filter(Boolean)
      .join(" ") || undefined;
  const field = {
    id,
    "aria-required": slot.required || undefined,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": describedBy,
  };
  const border = error ? "border-error" : "border-border";
  const tone = form.isChanged(slot) ? "text-primary" : "text-text";
  const label = (
    <>
      {name}
      {slot.required && (
        <span className="text-error ml-0.5" aria-hidden="true">
          *
        </span>
      )}
    </>
  );
  const notes = (
    <>
      {help && (
        <span id={`${id}-help`} className="block text-caption text-text-tertiary">
          {help}
        </span>
      )}
      {error && (
        <span id={`${id}-error`} role="alert" className="block text-caption text-error">
          {t(error.key, {
            name,
            min: formatNumber(error.values.min),
            max: formatNumber(error.values.max),
          })}
        </span>
      )}
    </>
  );

  // A list of equipments or zones is one line, which opens its own page.
  if (slot.list && slot.type !== "select") {
    const ids = selectedIds(slot, value, form.allZones);
    // What is offered, plus what is ticked but no longer offered.
    const offered = slot.type === "zone" ? form.allZones : form.candidates(slot);
    const total = new Set([...offered.map((o) => o.id), ...ids]).size;
    const only =
      ids.length === 1 &&
      (slot.type === "zone"
        ? form.allZones.find((z) => z.id === ids[0])?.label
        : form.equipments.find((e) => e.id === ids[0])?.name);
    return (
      <button
        type="button"
        id={`${form.domId}-${slot.id}`}
        aria-invalid={error ? true : undefined}
        onClick={() => form.setPicking(slot.id)}
        className="w-full min-h-14 flex items-center gap-3 py-2 text-left cursor-pointer"
      >
        <span className="min-w-0 flex-1">
          <span className={`block text-body font-medium ${tone}`}>{label}</span>
          {notes}
        </span>
        <span className="flex items-center gap-1 max-w-[50%] text-body text-text-secondary">
          <span className="truncate">
            {ids.length === 0
              ? t(slot.required ? "recipes.form.choose" : "common.none")
              : only || t("recipes.form.count", { n: ids.length, total })}
          </span>
          <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" className="shrink-0" />
        </span>
      </button>
    );
  }

  const control = (): ReactNode => {
    switch (slot.type) {
      case "boolean":
        return (
          <Switch checked={value === "true"} onChange={(on) => set(String(on))} label={name} />
        );
      case "equipment":
        return (
          <select
            {...field}
            value={value}
            onChange={(e) => set(e.target.value)}
            className={`${CONTROL} ${border} w-full`}
          >
            <option value="">{t(slot.required ? "recipes.form.choose" : "common.none")}</option>
            <EquipmentChoices slot={slot} form={form} value={value} />
          </select>
        );
      case "data-key": {
        // The keys of the equipment picked in the recipe's first single slot.
        const source = recipe.slots.find((s) => s.type === "equipment" && !s.list);
        const eq = source && form.equipments.find((e) => e.id === params[source.id]);
        const keys = (eq?.dataBindings ?? []).map((b) => b.alias);
        if (value && !keys.includes(value)) keys.unshift(value);
        return (
          <select
            {...field}
            value={value}
            onChange={(e) => set(e.target.value)}
            className={`${CONTROL} ${border} w-full`}
          >
            <option value="">{t(slot.required ? "recipes.form.choose" : "common.none")}</option>
            {keys.map((key) => (
              <option key={key} value={key}>
                {key}
              </option>
            ))}
          </select>
        );
      }
      case "select":
        return (
          <select
            {...field}
            value={value || defaultValueOf(slot)}
            onChange={(e) => set(e.target.value)}
            className={`${CONTROL} ${border} w-full`}
          >
            {!value && !defaultValueOf(slot) && (
              <option value="">{t("recipes.form.choose")}</option>
            )}
            {(slot.options ?? []).map((o) => (
              <option key={o.value} value={o.value}>
                {recipeSlotOptionLabel(recipe, slot, o.value, lang)}
              </option>
            ))}
          </select>
        );
      case "time":
        return (
          <input
            {...field}
            type="time"
            value={value}
            onChange={(e) => set(e.target.value)}
            className={`${CONTROL} ${border} w-36`}
          />
        );
      case "number":
      case "duration": {
        const isDuration = slot.type === "duration";
        return (
          <span className="relative block">
            <input
              {...field}
              type="number"
              step="any"
              inputMode="decimal"
              min={slot.constraints?.min}
              max={slot.constraints?.max}
              value={isDuration ? minutesText(value) : value}
              onChange={(e) => set(isDuration ? minutesToDuration(e.target.value) : e.target.value)}
              placeholder={
                isDuration ? minutesText(defaultValueOf(slot)) : defaultValueOf(slot) || undefined
              }
              className={`${CONTROL} ${border} ${NO_SPINNER} w-28 text-right tabular-nums`}
              // Room for the unit, « W » being the widest letter there is.
              style={unit ? { paddingRight: `calc(1.25rem + ${unit.length * 0.65}em)` } : undefined}
            />
            {unit && (
              <span
                id={`${id}-unit`}
                className="absolute inset-y-0 right-3 flex items-center text-small text-text-secondary pointer-events-none"
              >
                {unit}
              </span>
            )}
          </span>
        );
      }
    }
    return (
      <input
        {...field}
        type="text"
        value={value}
        onChange={(e) => set(e.target.value)}
        placeholder={defaultValueOf(slot) || undefined}
        className={`${CONTROL} ${border} w-full`}
      />
    );
  };

  const isChips = slot.type === "select" && slot.list === true;
  const narrow = ["boolean", "time", "number", "duration"].includes(slot.type);
  const back = resetTo(slot, value);
  return (
    <div className="py-2">
      <div className="min-h-10 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <label
            htmlFor={isChips || slot.type === "boolean" ? undefined : id}
            id={`${id}-label`}
            className={`block text-body font-medium ${tone}`}
          >
            {label}
          </label>
          {notes}
          {back !== null && (
            <button
              type="button"
              onClick={() => set(back)}
              className="hit-44 relative text-caption font-medium text-primary hover:underline underline-offset-2 cursor-pointer"
            >
              {back === ""
                ? t("recipes.form.clear")
                : t("recipes.form.reset", { value: valueText(back) })}
            </button>
          )}
        </div>
        {!isChips && <div className={narrow ? "shrink-0" : "w-1/2 shrink-0"}>{control()}</div>}
      </div>
      {isChips && (
        <div
          role="group"
          aria-labelledby={`${id}-label`}
          aria-describedby={describedBy}
          className="mt-2 flex flex-wrap gap-1.5"
        >
          {(slot.options ?? []).map((o) => {
            const chosen = value.split(",").filter(Boolean);
            const on = chosen.includes(o.value);
            return (
              <button
                key={o.value}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  set((on ? chosen.filter((v) => v !== o.value) : [...chosen, o.value]).join(","))
                }
                className={`min-h-11 sm:min-h-8 px-3 text-small font-medium rounded-sm transition-colors duration-150 cursor-pointer ${on ? choiceOn : choiceOff}`}
              >
                {recipeSlotOptionLabel(recipe, slot, o.value, lang)}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  function valueText(raw: string): string {
    if (slot.type === "select") return recipeSlotOptionLabel(recipe, slot, raw, lang);
    if (slot.type === "duration") return formatDuration(durationToMinutes(raw) * 60);
    if (slot.type !== "number") return raw;
    return `${formatNumber(Number(raw))}${unit ? ` ${unit}` : ""}`;
  }
}

/**
 * What the button under a setting goes back to: the recipe's default, or
 * nothing for an hour, which some browsers give no way to empty. Null: no button.
 */
function resetTo(slot: RecipeSlotDef, value: string): string | null {
  const initial = defaultValueOf(slot);
  if (slot.type === "boolean" || slot.list) return null;
  if (initial === "") return slot.type === "time" && value && !slot.required ? "" : null;
  return sameSlotValue(slot, value, initial) ? null : initial;
}

function minutesText(duration: string): string {
  const minutes = durationToMinutes(duration);
  return isNaN(minutes) ? "" : String(Math.round(minutes * 100) / 100);
}

/** The equipments of a dropdown, under their room when they come from several. */
function EquipmentChoices({
  slot,
  form,
  value,
}: {
  slot: RecipeSlotDef;
  form: RecipeFormState;
  value: string;
}) {
  const { t } = useTranslation();
  const candidates = form.candidates(slot);
  const rooms = form.allZones.filter((z) => candidates.some((e) => e.zoneId === z.id));
  const option = (eq: { id: string; name: string }) => (
    <option key={eq.id} value={eq.id}>
      {eq.name}
    </option>
  );
  // Set, but no longer offered: moved to another room, or deleted.
  const lost = value !== "" && !candidates.some((e) => e.id === value);
  const known = form.equipments.find((e) => e.id === value);
  const placed = new Set(rooms.map((z) => z.id));
  return (
    <>
      {lost && <option value={value}>{known?.name ?? t("recipes.form.gone")}</option>}
      {rooms.length > 1
        ? rooms.map((zone) => (
            <optgroup key={zone.id} label={zone.label}>
              {candidates.filter((e) => e.zoneId === zone.id).map(option)}
            </optgroup>
          ))
        : candidates.filter((e) => placed.has(e.zoneId)).map(option)}
      {candidates.filter((e) => !placed.has(e.zoneId)).map(option)}
    </>
  );
}

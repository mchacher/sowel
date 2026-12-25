import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { EquipmentWithDetails, RecipeInfo, RecipeSlotDef } from "../../types";
import {
  recipeSlotDescription,
  recipeSlotName,
  recipeSlotOptionLabel,
} from "../../lib/recipe-i18n";
import { formatNumber } from "../../lib/format";
import type { ZoneOption } from "../../lib/zone-path";
import { FIELD_LABEL_UNTONED } from "../ui/text-roles";
import {
  DurationInput,
  EquipmentCheckboxList,
  EquipmentListPicker,
  EquipmentOptions,
  MultiSelectChips,
  SingleEquipmentZonePicker,
  TimeInput,
  ZoneCheckboxList,
} from "./recipe-form-fields";
import { durationToMinutes, slotLimitError } from "./recipe-slot-helpers";

const CONTROL =
  "w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text placeholder:text-text-tertiary";

/**
 * One recipe setting: its label, its control, its message and its help text.
 * The activation form and the settings window both draw their fields with it,
 * inside a group (`grouped`) and outside, so a slot type cannot be handled in
 * one place and forgotten in another (#1563).
 */
export function RecipeSlotField({
  slot,
  recipe,
  lang,
  params,
  onChange,
  equipments,
  options,
  zones,
  zoneChains,
  grouped = false,
  changed = false,
  showErrors,
}: {
  slot: RecipeSlotDef;
  recipe: RecipeInfo;
  lang: string;
  params: Record<string, string>;
  onChange: (value: string) => void;
  /** Every equipment of the house. */
  equipments: EquipmentWithDetails[];
  /** The ones this slot accepts, from this zone. */
  options: EquipmentWithDetails[];
  zones: ZoneOption[];
  zoneChains: Map<string, string[]>;
  grouped?: boolean;
  /** The value differs from the saved one: the label turns blue. */
  changed?: boolean;
  /** Show what is wrong with the value (once the user tried to send). */
  showErrors: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const errorId = `${id}-error`;
  const value = params[slot.id] ?? "";
  const name = recipeSlotName(recipe, slot, lang);
  const labelClassName = `${FIELD_LABEL_UNTONED} ${changed ? "text-primary" : "text-text-secondary"}`;
  const help = recipeSlotDescription(recipe, slot, lang);
  const helpText = help && <p className="text-caption text-text-tertiary mt-0.5">{help}</p>;

  if (slot.type === "boolean") {
    return (
      <>
        <label className="flex items-center gap-2 px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text cursor-pointer hover:bg-border-light/30 transition-colors duration-150">
          <input
            type="checkbox"
            checked={value === "true"}
            onChange={(e) => onChange(e.target.checked ? "true" : "false")}
          />
          <span className={changed ? "text-primary" : undefined}>{name}</span>
        </label>
        {helpText}
      </>
    );
  }

  // Brings its own label, and offers the equipments of the whole house.
  if (grouped && slot.type === "equipment" && slot.list) {
    return (
      <EquipmentListPicker
        slot={slot}
        value={value}
        onChange={onChange}
        equipments={equipments}
        zones={zones}
        recipe={recipe}
        lang={lang}
        labelClassName={labelClassName}
      />
    );
  }

  const limitError = showErrors ? slotLimitError(slot, value) : null;

  const control = () => {
    switch (slot.type) {
      case "zone":
        if (slot.list) return <ZoneCheckboxList zones={zones} value={value} onChange={onChange} />;
        break;
      case "equipment":
        if (slot.list) {
          return (
            <EquipmentCheckboxList
              equipments={options}
              zoneChains={zoneChains}
              value={value}
              onChange={onChange}
            />
          );
        }
        if (!grouped && (slot.constraints?.crossZone || slot.constraints?.includeDescendants)) {
          return (
            <SingleEquipmentZonePicker
              value={value}
              onChange={onChange}
              equipments={options}
              zones={zones}
            />
          );
        }
        return (
          <select
            id={id}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={CONTROL}
          >
            <option value="">{t("common.select")}</option>
            <EquipmentOptions equipments={options} zoneChains={zoneChains} />
          </select>
        );
      case "data-key": {
        // The keys of the equipment picked in the recipe's first single slot.
        const source = recipe.slots.find((s) => s.type === "equipment" && !s.list);
        const equipment = source && equipments.find((e) => e.id === params[source.id]);
        return (
          <select
            id={id}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={CONTROL}
          >
            <option value="">{t("common.select")}</option>
            {(equipment?.dataBindings ?? []).map((b) => (
              <option key={b.alias} value={b.alias}>
                {b.alias}
              </option>
            ))}
          </select>
        );
      }
      case "duration":
        return (
          <DurationInput
            id={id}
            value={value}
            onChange={onChange}
            placeholder={
              slot.defaultValue ? String(durationToMinutes(String(slot.defaultValue))) : undefined
            }
          />
        );
      case "select":
        if (slot.list) {
          return (
            <MultiSelectChips
              slot={slot}
              value={value}
              onChange={onChange}
              recipe={recipe}
              lang={lang}
            />
          );
        }
        return (
          <select
            id={id}
            value={String(params[slot.id] ?? slot.defaultValue ?? "")}
            onChange={(e) => onChange(e.target.value)}
            className={CONTROL}
          >
            {(slot.options ?? []).map((o) => (
              <option key={o.value} value={o.value}>
                {recipeSlotOptionLabel(recipe, slot, o.value, lang)}
              </option>
            ))}
          </select>
        );
      case "time":
        return (
          <TimeInput
            id={id}
            value={value}
            onChange={onChange}
            placeholder={slot.defaultValue ? String(slot.defaultValue) : undefined}
          />
        );
    }
    return (
      <input
        id={id}
        type={slot.type === "number" ? "number" : "text"}
        min={slot.constraints?.min}
        max={slot.constraints?.max}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={slot.defaultValue !== undefined ? String(slot.defaultValue) : undefined}
        aria-invalid={limitError ? true : undefined}
        aria-describedby={limitError ? errorId : undefined}
        className={`${CONTROL} ${limitError ? "border-error" : ""}`}
      />
    );
  };

  return (
    <>
      <label htmlFor={id} className={labelClassName}>
        {name}
        {slot.required && <span className="text-error ml-0.5">*</span>}
      </label>
      {control()}
      {limitError && (
        <p id={errorId} className="text-caption text-error mt-0.5">
          {t(limitError.key, {
            min: formatNumber(limitError.values.min),
            max: formatNumber(limitError.values.max),
          })}
        </p>
      )}
      {helpText}
    </>
  );
}

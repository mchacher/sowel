import { useState, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { X, Timer } from "lucide-react";
import type {
  RecipeInfo,
  RecipeInstance,
  RecipeActionDef,
  EquipmentWithDetails,
  RecipeSlotDef,
} from "../../types";
import { recipeSlotName, recipeSlotOptionLabel } from "../../lib/recipe-i18n";
import { equipmentCandidates } from "../../lib/recipe-slots";
import { equipmentLabelMap, type ZoneOption } from "../../lib/zone-path";
import { durationToMinutes } from "./recipe-slot-helpers";
import { cycleOptionLabel, resolveCycle } from "./recipe-cycle";
import { formatDuration } from "../../lib/format";
import { FIELD_LABEL } from "../ui/text-roles";
import { chosen } from "../ui/buttons";

/**
 * `<option>` list of an equipment dropdown (spec 139). Integrations name every
 * sensor alike ("Température"), so a bare name does not say which room it is
 * in; the zone is appended only to the names that actually repeat in this
 * list, since a compact dropdown truncates whatever it cannot fit.
 */
export function EquipmentOptions({
  equipments,
  zoneChains,
}: {
  equipments: EquipmentWithDetails[];
  zoneChains: Map<string, string[]>;
}) {
  const labels = equipmentLabelMap(equipments, zoneChains);
  return (
    <>
      {equipments.map((eq) => (
        <option key={eq.id} value={eq.id}>
          {labels.get(eq.id) ?? eq.name}
        </option>
      ))}
    </>
  );
}

/** Multi-select renderer for a `select` slot with `list: true`: one toggle chip
 *  per option. Stores the selected option values as a comma-joined string, the
 *  same convention used by equipment-list slots (e.g. "mon,tue,thu,fri"). An
 *  empty value means "nothing selected" — recipes read that as their default. */
export function MultiSelectChips({
  slot,
  value,
  onChange,
  recipe,
  lang,
}: {
  slot: RecipeSlotDef;
  value: string;
  onChange: (value: string) => void;
  recipe: RecipeInfo;
  lang: string;
}) {
  const selected = value.split(",").filter(Boolean);
  return (
    <div className="flex flex-wrap gap-1.5">
      {(slot.options ?? []).map((o) => {
        const on = selected.includes(o.value);
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => {
              const next = on ? selected.filter((v) => v !== o.value) : [...selected, o.value];
              onChange(next.join(","));
            }}
            className={`px-3 py-1.5 text-caption font-medium rounded-sm border transition-colors duration-150 ${
              on
                ? `${chosen} border-choice-ink/40`
                : "bg-surface border-border text-text-secondary hover:border-primary"
            }`}
          >
            {recipeSlotOptionLabel(recipe, slot, o.value, lang)}
          </button>
        );
      })}
    </div>
  );
}

// ============================================================
// Mode cycle pill (for recipe actions with type "cycle")
// ============================================================

const MODE_PILL_COLORS: Record<string, { bg: string; text: string }> = {
  // Tokens only, so the pills follow the theme (spec 196). Cocoon and night
  // stay neutral until the series palette gives them a hue of their own.
  eco: {
    bg: "color-mix(in srgb, var(--color-success) 10%, transparent)",
    text: "var(--color-success)",
  },
  comfort: { bg: "var(--color-primary-light)", text: "var(--color-primary)" },
  cocoon: { bg: "var(--color-border-light)", text: "var(--color-text-secondary)" },
  night: { bg: "var(--color-border-light)", text: "var(--color-text-secondary)" },
};
const DEFAULT_PILL = { bg: "var(--color-border-light)", text: "var(--color-text-secondary)" };

export function ModeCyclePill({
  instance,
  recipe,
  action,
  lang,
  sendAction,
  className = "",
}: {
  instance: RecipeInstance;
  recipe: RecipeInfo;
  action: RecipeActionDef;
  lang: string;
  sendAction: (
    instanceId: string,
    action: string,
    payload?: Record<string, unknown>,
  ) => Promise<void>;
  /** Extra classes from the host, e.g. a larger hit area on a phone row. */
  className?: string;
}) {
  const { t } = useTranslation();
  const [sending, setSending] = useState(false);

  const cycle = resolveCycle(instance, action);
  if (!cycle) return null;

  const colors = MODE_PILL_COLORS[cycle.value] ?? DEFAULT_PILL;
  const displayLabel = cycleOptionLabel(recipe, action, cycle.current, lang, t);

  const handleClick = async () => {
    if (sending) return;
    setSending(true);
    try {
      await sendAction(instance.id, action.id, { mode: cycle.next.value });
    } catch {
      // ignore — state refreshed via WebSocket
    } finally {
      setSending(false);
    }
  };

  return (
    <button
      onClick={handleClick}
      disabled={sending}
      className={`inline-flex items-center gap-1 px-2 py-[1.5px] rounded-full text-micro leading-tight font-semibold transition-all duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-default hover:brightness-95 active:scale-95 flex-shrink-0 ${className}`}
      style={{ backgroundColor: colors.bg, color: colors.text }}
      title={t("recipes.actions.cycleTo", {
        mode: cycle.next.label,
        defaultValue: `Click to switch to ${cycle.next.label}`,
      })}
    >
      {displayLabel}
    </button>
  );
}

// ============================================================
// Countdown timer — shows remaining time before auto-off
// ============================================================

export function CountdownTimer({ expiresAt }: { expiresAt: string }) {
  const [remaining, setRemaining] = useState(() => computeRemaining(expiresAt));

  useEffect(() => {
    setRemaining(computeRemaining(expiresAt));
    const id = setInterval(() => setRemaining(computeRemaining(expiresAt)), 1000);
    return () => clearInterval(id);
  }, [expiresAt]);

  if (remaining <= 0) return null;

  return (
    <span className="flex items-center gap-1 text-micro font-medium text-active-ink tabular-nums flex-shrink-0">
      <Timer size={12} strokeWidth={1.5} />
      {formatCountdown(remaining)}
    </span>
  );
}

function computeRemaining(iso: string): number {
  return Math.max(0, Math.floor((new Date(iso).getTime() - Date.now()) / 1000));
}

function formatCountdown(s: number): string {
  return formatDuration(s);
}

// ============================================================
// Duration input — numeric field with "min" suffix
// ============================================================

export function DurationInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (durationStr: string) => void;
  placeholder?: string;
}) {
  const { t } = useTranslation();
  // Convert stored "Xm" to numeric minutes for display
  const minutes = durationToMinutes(value);
  const displayValue = !isNaN(minutes) ? String(minutes) : "";

  return (
    <div className="flex items-center gap-1.5">
      <input
        type="number"
        min={1}
        value={displayValue}
        onChange={(e) => {
          const num = e.target.value;
          if (num === "") {
            onChange("");
          } else {
            onChange(`${num}m`);
          }
        }}
        placeholder={placeholder ?? "10"}
        className="flex-1 px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text placeholder:text-text-tertiary"
      />
      <span className="text-caption text-text-tertiary font-medium">{t("time.min")}</span>
    </div>
  );
}

// ============================================================
// Time input — native time picker for HH:MM
// ============================================================

export function TimeInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (timeStr: string) => void;
  placeholder?: string;
}) {
  return (
    <input
      type="time"
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder ?? "08:00"}
      className="w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
    />
  );
}

// ============================================================
// Single equipment picker with zone-first selection — used for slots
// with constraints.crossZone or includeDescendants
// ============================================================

/**
 * Zone dropdown then equipment dropdown, for a single-equipment slot whose scope
 * is wider than the recipe's own zone (`crossZone` / `includeDescendants`).
 *
 * `equipments` arrives already filtered against the slot's constraints by the
 * caller's `getEquipmentOptions`, so this picker only ever splits that list by
 * zone.
 */
export function SingleEquipmentZonePicker({
  value,
  onChange,
  equipments,
  zones,
}: {
  value: string;
  onChange: (value: string) => void;
  equipments: EquipmentWithDetails[];
  zones: ZoneOption[];
}) {
  const { t } = useTranslation();

  const selectedEq = value ? equipments.find((e) => e.id === value) : undefined;
  const [pickerZoneId, setPickerZoneId] = useState<string>(selectedEq?.zoneId ?? "");

  // Zones that have at least one equipment to offer.
  const zonesWithOptions = useMemo(
    () => zones.filter((z) => equipmentCandidates(equipments, z.id).length > 0),
    [zones, equipments],
  );

  const pickerOptions = useMemo(
    () => equipmentCandidates(equipments, pickerZoneId),
    [pickerZoneId, equipments],
  );

  return (
    <div className="flex items-center gap-1.5">
      <select
        value={pickerZoneId}
        onChange={(e) => {
          const zid = e.target.value;
          setPickerZoneId(zid);
          const candidates = equipmentCandidates(equipments, zid);
          // A zone holding a single candidate has already made the choice —
          // opening a one-entry dropdown would only confirm it.
          if (candidates.length === 1) onChange(candidates[0].id);
          // Otherwise clear the equipment if it no longer belongs to the zone.
          else if (selectedEq && selectedEq.zoneId !== zid) onChange("");
        }}
        className="flex-1 px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
      >
        <option value="">Zone…</option>
        {zonesWithOptions.map((z) => (
          <option key={z.id} value={z.id}>
            {z.label}
          </option>
        ))}
      </select>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={!pickerZoneId}
        className="flex-1 px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text disabled:opacity-40"
      >
        <option value="">{t("common.select")}</option>
        {pickerOptions.map((eq) => (
          <option key={eq.id} value={eq.id}>
            {eq.name}
          </option>
        ))}
      </select>
    </div>
  );
}

// ============================================================
// Equipment list picker — zone + equipment + add button
// ============================================================

export function EquipmentListPicker({
  slot,
  value,
  onChange,
  equipments,
  zones,
  recipe,
  lang,
  labelClassName,
}: {
  slot: RecipeSlotDef;
  value: string;
  onChange: (value: string) => void;
  equipments: EquipmentWithDetails[];
  zones: ZoneOption[];
  recipe: RecipeInfo;
  lang: string;
  labelClassName?: string;
}) {
  const { t } = useTranslation();
  const [pickerZoneId, setPickerZoneId] = useState("");

  const selectedIds = useMemo(() => value.split(",").filter(Boolean), [value]);
  const constraint = slot.constraints?.equipmentType;

  // Zones that still have something to offer: matching and not already picked.
  const zonesWithOptions = useMemo(
    () =>
      zones.filter(
        (z) =>
          equipmentCandidates(equipments, z.id, { constraint, excludeIds: selectedIds }).length > 0,
      ),
    [zones, equipments, selectedIds, constraint],
  );

  const pickerOptions = useMemo(
    () => equipmentCandidates(equipments, pickerZoneId, { constraint, excludeIds: selectedIds }),
    [pickerZoneId, equipments, selectedIds, constraint],
  );

  const handleRemove = (eqId: string) => {
    const next = selectedIds.filter((id) => id !== eqId);
    onChange(next.join(","));
  };

  return (
    <div className="mb-1.5">
      <label className={labelClassName ?? FIELD_LABEL}>{recipeSlotName(recipe, slot, lang)}</label>

      {/* Selected items — zone then equipment, the reading order of the two
          dropdowns underneath, so a chip lines up with the row that made it. */}
      {selectedIds.map((id) => {
        const eq = equipments.find((e) => e.id === id);
        const zone = eq ? zones.find((z) => z.id === eq.zoneId) : null;
        return (
          <div
            key={id}
            className="flex items-center gap-2 px-2 py-1 mb-1 text-small border border-border bg-surface rounded-sm"
          >
            {zone && (
              <span className="min-w-0 text-micro text-text-tertiary truncate">{zone.label}</span>
            )}
            <span className="flex-1 min-w-0 text-text truncate">{eq?.name ?? id}</span>
            <button
              type="button"
              onClick={() => handleRemove(id)}
              className="p-0.5 text-text-tertiary hover:text-error transition-colors"
            >
              <X size={12} strokeWidth={1.5} />
            </button>
          </div>
        );
      })}

      {/* Add row: zone + equipment + button */}
      {zonesWithOptions.length > 0 && (
        <div className="flex items-center gap-1.5">
          <select
            value={pickerZoneId}
            onChange={(e) => {
              const zid = e.target.value;
              const candidates = equipmentCandidates(equipments, zid, {
                constraint,
                excludeIds: selectedIds,
              });
              // One candidate left in that zone: add it and drop back to the
              // zone dropdown, exactly where picking it by hand would land.
              if (candidates.length === 1) {
                onChange([...selectedIds, candidates[0].id].join(","));
                setPickerZoneId("");
              } else {
                setPickerZoneId(zid);
              }
            }}
            className="flex-1 px-2 py-1 text-small border border-border bg-surface rounded-sm text-text"
          >
            <option value="">Zone…</option>
            {zonesWithOptions.map((z) => (
              <option key={z.id} value={z.id}>
                {z.label}
              </option>
            ))}
          </select>
          <select
            value=""
            onChange={(e) => {
              const eqId = e.target.value;
              if (eqId) {
                const next = [...selectedIds, eqId];
                onChange(next.join(","));
                const remaining = pickerOptions.filter((eq) => eq.id !== eqId);
                if (remaining.length === 0) setPickerZoneId("");
              }
            }}
            disabled={!pickerZoneId}
            className="flex-1 px-2 py-1 text-small border border-border bg-surface rounded-sm text-text disabled:opacity-40"
          >
            <option value="">{t("common.select")}</option>
            {pickerOptions.map((eq) => (
              <option key={eq.id} value={eq.id}>
                {eq.name}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}

/**
 * Checkbox list of an equipment-list slot (spec 139). Real markup here, so the
 * zone rides as secondary text instead of being glued into the name — and only
 * for the names that repeat in this list.
 */
export function EquipmentCheckboxList({
  equipments,
  zoneChains,
  value,
  onChange,
}: {
  equipments: EquipmentWithDetails[];
  zoneChains: Map<string, string[]>;
  value: string;
  onChange: (value: string) => void;
}) {
  const labels = equipmentLabelMap(equipments, zoneChains);
  const selected = value.split(",").filter(Boolean);

  return (
    <div className="space-y-1">
      {equipments.map((eq) => {
        const checked = selected.includes(eq.id);
        const label = labels.get(eq.id) ?? eq.name;
        const zone = label === eq.name ? null : label.slice(eq.name.length + 3);
        return (
          <label
            key={eq.id}
            className="flex items-center gap-2 px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text cursor-pointer hover:bg-border-light/30 transition-colors duration-150"
          >
            <input
              type="checkbox"
              checked={checked}
              onChange={() =>
                onChange(
                  (checked ? selected.filter((id) => id !== eq.id) : [...selected, eq.id]).join(
                    ",",
                  ),
                )
              }
            />
            <span className="truncate">{eq.name}</span>
            {zone && <span className="ml-auto text-micro text-text-tertiary truncate">{zone}</span>}
          </label>
        );
      })}
    </div>
  );
}

/**
 * Checkbox list of a zone-list slot (spec 233): every zone of the house in tree
 * order, indented by depth, the full path as a tooltip. The value is the
 * comma-joined ids, like {@link EquipmentCheckboxList}.
 */
export function ZoneCheckboxList({
  zones,
  value,
  onChange,
}: {
  zones: ZoneOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  // A zone deleted since has no box: drop its id, or every save would send it
  // back and the user could never remove it.
  const known = new Set(zones.map((z) => z.id));
  const selected = value.split(",").filter((id) => id && known.has(id));

  return (
    <div className="space-y-1">
      {zones.map((zone) => {
        const checked = selected.includes(zone.id);
        return (
          <label
            key={zone.id}
            title={zone.path}
            className="flex items-center gap-2 px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text cursor-pointer hover:bg-border-light/30 transition-colors duration-150"
          >
            <input
              type="checkbox"
              checked={checked}
              onChange={() =>
                onChange(
                  (checked ? selected.filter((id) => id !== zone.id) : [...selected, zone.id]).join(
                    ",",
                  ),
                )
              }
            />
            <span className="truncate" style={{ paddingLeft: `${zone.depth * 16}px` }}>
              {zone.name}
            </span>
          </label>
        );
      })}
    </div>
  );
}

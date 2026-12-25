import type { ZoneOption } from "../../lib/zone-path";
import type { RecipeSlotDef } from "../../types";

/** A chunk is either a single ungrouped slot or a group of slots sharing the same group key. */
export interface SlotChunk {
  group: string | null;
  slots: RecipeSlotDef[];
}

/** Group consecutive slots by their `group` field. Ungrouped slots become individual chunks. */
export function groupSlots(slots: RecipeSlotDef[]): SlotChunk[] {
  const chunks: SlotChunk[] = [];
  for (const slot of slots) {
    const group = slot.group ?? null;
    const last = chunks[chunks.length - 1];
    if (last && last.group === group && group !== null) {
      last.slots.push(slot);
    } else {
      chunks.push({ group, slots: [slot] });
    }
  }
  return chunks;
}

/** Check if a group contains at least one required slot — such groups are always visible. */
export function isGroupRequired(group: string, allSlots: RecipeSlotDef[]): boolean {
  return allSlots.some((s) => s.group === group && s.required);
}

/** Get all unique group keys from slots. */
export function getGroupKeys(slots: RecipeSlotDef[]): string[] {
  const seen = new Set<string>();
  for (const slot of slots) {
    if (slot.group) seen.add(slot.group);
  }
  return [...seen];
}

/** Parse a duration string ("10m", "30s", "1h") to minutes. Returns NaN if invalid. */
export function durationToMinutes(value: string): number {
  if (!value) return NaN;
  const match = value.match(/^(\d+)\s*(s|m|h)$/);
  if (!match) return NaN;
  const num = parseInt(match[1], 10);
  switch (match[2]) {
    case "s":
      return num / 60;
    case "m":
      return num;
    case "h":
      return num * 60;
    default:
      return NaN;
  }
}

/**
 * What the form stores for a number of minutes. The engine only reads whole
 * numbers, so a part of a minute is written in seconds: "0.5" gives "30s".
 */
export function minutesToDuration(minutes: string): string {
  if (minutes === "") return "";
  const num = Number(minutes);
  return Number.isInteger(num) ? `${num}m` : `${Math.round(num * 60)}s`;
}

/** The message of a number out of its slot's limits, or null when it is fine. */
export function slotLimitError(
  slot: RecipeSlotDef,
  value: string,
): { key: string; values: { min?: number; max?: number } } | null {
  if (slot.type !== "number" || value.trim() === "") return null;
  const num = Number(value);
  const { min, max } = slot.constraints ?? {};
  if ((min === undefined || num >= min) && (max === undefined || num <= max)) return null;
  const key =
    min !== undefined && max !== undefined
      ? "recipes.slotBetween"
      : min !== undefined
        ? "recipes.slotAtLeast"
        : "recipes.slotAtMost";
  return { key, values: { min, max } };
}

/** What is wrong with a slot's value, as a message key, or null. */
export function slotError(
  slot: RecipeSlotDef,
  value: string,
): { key: string; values: { min?: number; max?: number } } | null {
  if (slot.required && slot.type !== "boolean" && value === "") {
    return { key: "recipes.slotRequired", values: {} };
  }
  return slotLimitError(slot, value);
}

/** Brings the first refused field into view. */
export function focusFirstInvalid(root: HTMLElement | null): void {
  root?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
}

/** A slot's default, as the form edits it. */
export function defaultValueOf(slot: RecipeSlotDef): string {
  const value = slot.defaultValue;
  if (value === undefined || value === null) return "";
  return Array.isArray(value) ? value.join(",") : String(value);
}

/** Two values of a slot that mean the same: an unticked box may be stored or not. */
export function sameSlotValue(slot: RecipeSlotDef, a: string, b: string): boolean {
  if (slot.type === "boolean") return (a === "true") === (b === "true");
  if (slot.type === "duration" && a !== "" && b !== "") {
    return durationToMinutes(a) === durationToMinutes(b);
  }
  return a === b;
}

/** The user chose something for this slot: neither empty nor its default. */
export function isSlotSet(slot: RecipeSlotDef, params: Record<string, string>): boolean {
  const value = params[slot.id] ?? "";
  return value !== "" && !sameSlotValue(slot, value, defaultValueOf(slot));
}

/**
 * An optional extra, such as a second time range: it has something only the
 * user can give. It waits behind a « + », and can be removed. A group whose
 * slots all have a default already acts, so it always shows.
 */
export function isExtraGroup(group: string, slots: RecipeSlotDef[]): boolean {
  // The advanced settings of the group are shown elsewhere (spec 254).
  const own = slots.filter((s) => s.group === group && !s.advanced);
  if (isGroupRequired(group, own)) return false;
  return own.some((s) => defaultValueOf(s) === "" && s.type !== "boolean");
}

/** The params to send: arrays and booleans back from the form's strings. */
export function toPayload(
  slots: RecipeSlotDef[],
  params: Record<string, string>,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const slot of slots) {
    const value = params[slot.id];
    if (slot.type === "boolean") payload[slot.id] = value === "true";
    else if (slot.list) payload[slot.id] = value ? value.split(",").filter(Boolean) : [];
    else payload[slot.id] = value;
  }
  return payload;
}

/** What a section of the form holds. */
export interface FormSection {
  key: string;
  kind: "general" | "group" | "advanced";
  slots: RecipeSlotDef[];
}

/**
 * The sections of the form, in the recipe's order, the advanced one last.
 *
 * A recipe that marks its slots with `advanced` decides (spec 254). For the
 * others, what is advanced is what they can do without: the optional slots out
 * of any group. Nothing is folded when nothing else would show.
 */
export function formSections(slots: RecipeSlotDef[]): FormSection[] {
  const marked = slots.some((s) => s.advanced === true);
  const isAdvanced = (s: RecipeSlotDef) =>
    marked ? s.advanced === true : !s.group && !s.required && s.type !== "zone";
  const main = slots.filter((s) => !isAdvanced(s));
  const advanced = main.length > 0 ? slots.filter(isAdvanced) : [];

  const sections: FormSection[] = [];
  for (const chunk of groupSlots(main.length > 0 ? main : slots)) {
    const last = sections[sections.length - 1];
    if (chunk.group) {
      const same = sections.find((x) => x.kind === "group" && x.key === chunk.group);
      if (same) same.slots.push(...chunk.slots);
      else sections.push({ key: chunk.group, kind: "group", slots: chunk.slots });
    } else if (last?.kind === "general") last.slots.push(...chunk.slots);
    else {
      sections.push({ key: `general-${sections.length}`, kind: "general", slots: chunk.slots });
    }
  }
  if (advanced.length > 0) sections.push({ key: "advanced", kind: "advanced", slots: advanced });
  return sections;
}

/** The ids a list slot holds. A zone deleted since is dropped: nothing could untick it. */
export function selectedIds(slot: RecipeSlotDef, value: string, zones: ZoneOption[]): string[] {
  const ids = value.split(",").filter(Boolean);
  return slot.type === "zone" ? ids.filter((id) => zones.some((z) => z.id === id)) : ids;
}

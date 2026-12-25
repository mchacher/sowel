import type { RecipeSlotDef } from "../../types";
import { isSlotHidden } from "../../lib/recipe-slots";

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

/** Check if a group has meaningful data — the first slot in the group must have a value. */
export function isGroupFilled(
  group: string,
  allSlots: RecipeSlotDef[],
  paramsRecord: Record<string, string>,
): boolean {
  const firstSlot = allSlots.find((s) => s.group === group);
  if (!firstSlot) return false;
  return (paramsRecord[firstSlot.id] ?? "") !== "";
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

/** Whether a field on screen holds a number out of its limits. */
export function hasLimitError(
  slots: RecipeSlotDef[],
  params: Record<string, string>,
  visibleGroups: ReadonlySet<string>,
): boolean {
  return slots.some(
    (s) =>
      (!s.group || visibleGroups.has(s.group)) &&
      !isSlotHidden(s, params, slots) &&
      slotLimitError(s, params[s.id] ?? "") !== null,
  );
}

/** A slot that needs the whole width of its group: a list of boxes or chips. */
export function isWideSlot(slot: RecipeSlotDef): boolean {
  return slot.list === true && ["equipment", "select", "zone"].includes(slot.type);
}

/** The columns of a group's short fields: one on a phone, up to three beyond. */
export function groupGridClass(count: number): string {
  const columns = count === 1 ? "" : count === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2";
  return `grid grid-cols-1 gap-x-1.5 gap-y-2.5 ${columns}`;
}

/** Brings the first refused field into view, out of a folded section if needed. */
export function focusFirstInvalid(root: HTMLElement | null): void {
  const field = root?.querySelector<HTMLElement>('[aria-invalid="true"]');
  field?.closest("details")?.setAttribute("open", "");
  field?.focus();
}

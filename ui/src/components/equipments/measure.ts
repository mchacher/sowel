import type { DataBindingWithValue, DataCategory, EquipmentWithDetails } from "../../types";

/**
 * The readings whose meaning the owner may correct, one row each, temperatures
 * first: those that count as the room's air, and those the owner already placed.
 * On any type, since a plug's own probe counts too once bound; not on a weather
 * station, which its zone never counts.
 */
export function measureBindings(
  equipment: Pick<EquipmentWithDetails, "type" | "dataBindings">,
): DataBindingWithValue[] {
  if (equipment.type === "weather") return [];
  const rank = (b: DataBindingWithValue) => (b.category.startsWith("temperature") ? 0 : 1);
  return equipment.dataBindings
    .filter(
      (b) =>
        b.category === "temperature" ||
        b.category === "humidity" ||
        b.defaultCategory !== undefined,
    )
    .sort((a, b) => rank(a) - rank(b));
}

/** The i18n key of what a category measures: `temperature_water` is « Eau ». */
export function measureLabelKey(category: DataCategory): string {
  const what = category.split("_")[1] ?? "room";
  return `equipments.measure.value.${what}`;
}

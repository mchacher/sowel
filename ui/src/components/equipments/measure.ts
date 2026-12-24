import type { DataBindingWithValue, DataCategory, EquipmentWithDetails } from "../../types";
import { measureChoices } from "../../lib/measure-categories";

/**
 * The types whose readings may turn out not to be the room's air (spec 245). A
 * weather station is not one: its zone never counts it.
 */
const MEASURE_TYPES: ReadonlySet<string> = new Set(["sensor", "thermostat"]);

/** What a device states for certain: nothing to ask the owner. */
const SETTLED: ReadonlySet<DataCategory> = new Set<DataCategory>([
  "temperature_outdoor",
  "temperature_device",
  "humidity_outdoor",
]);

/** The readings whose meaning the owner may correct, one row each, temperatures first. */
export function measureBindings(
  equipment: Pick<EquipmentWithDetails, "type" | "dataBindings">,
): DataBindingWithValue[] {
  if (!MEASURE_TYPES.has(equipment.type)) return [];
  const rank = (b: DataBindingWithValue) => (b.category.startsWith("temperature") ? 0 : 1);
  return equipment.dataBindings
    .filter(
      (b) =>
        measureChoices(b.category) !== null &&
        (b.defaultCategory !== undefined || !SETTLED.has(b.category)),
    )
    .sort((a, b) => rank(a) - rank(b));
}

/** The i18n key of what a category measures: `temperature_water` is « Eau ». */
export function measureLabelKey(category: DataCategory): string {
  const what = category.split("_")[1] ?? "room";
  return `equipments.measure.value.${what}`;
}

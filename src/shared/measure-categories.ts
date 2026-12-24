// ============================================================
// What a temperature or a humidity measures (spec 245)
//
// `temperature` and `humidity` mean ONE thing: the air inside a room. The zone
// averages every reading of those two categories, whatever its alias. Any other
// temperature or humidity has a category of its own, and stays out.
// ============================================================

import type { DataCategory } from "./types.js";

/** What a temperature reading may measure. The first one is the room's air. */
export const TEMPERATURE_CATEGORIES = [
  "temperature",
  "temperature_outdoor",
  "temperature_water",
  "temperature_soil",
  "temperature_device",
  "temperature_other",
] as const satisfies readonly DataCategory[];

/** What a humidity reading may measure. The first one is the room's air. */
export const HUMIDITY_CATEGORIES = [
  "humidity",
  "humidity_outdoor",
  "humidity_soil",
  "humidity_other",
] as const satisfies readonly DataCategory[];

/**
 * The categories an owner may choose between for a reading of this one, or null
 * when its meaning is not theirs to change (a power, a pool's water).
 */
export function measureChoices(category: DataCategory): readonly DataCategory[] | null {
  for (const family of [TEMPERATURE_CATEGORIES, HUMIDITY_CATEGORIES] as const) {
    if ((family as readonly DataCategory[]).includes(category)) return family;
  }
  return null;
}

/** Keys that say by themselves that the reading is not a room's air. */
const KEY_CATEGORIES: Readonly<Record<string, { from: DataCategory; to: DataCategory }>> = {
  device_temperature: { from: "temperature", to: "temperature_device" },
  soil_temperature: { from: "temperature", to: "temperature_soil" },
  soil_moisture: { from: "humidity", to: "humidity_soil" },
};

/**
 * The category a device's reading is stored under. A plugin released before
 * spec 245 still declares a chip's or the soil's temperature as `temperature`:
 * corrected here, so that updating Sowel before its plugins never adds one to a
 * room's average.
 */
export function correctMeasureCategory(key: string, category: DataCategory): DataCategory {
  const rule = Object.hasOwn(KEY_CATEGORIES, key) ? KEY_CATEGORIES[key] : undefined;
  return rule && rule.from === category ? rule.to : category;
}

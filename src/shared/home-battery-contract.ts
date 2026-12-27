/**
 * Spec 258: what a Sowel home battery is.
 *
 * The contract lives here and nowhere else: binding code, energy modules and
 * the UI import it (the spec 182 / 183 pattern). A point is identified by its
 * CATEGORY, never by a maker's key. Anything else a plugin binds (temperature,
 * cycles, mode) is an extra: visible, and nothing in the core keys off it.
 *
 * Read-only: the battery regulates itself, Sowel sends it no order. Pure
 * TypeScript, bundled by the UI.
 */

export const HOME_BATTERY_ALIASES = {
  /** Signed watts, POSITIVE WHILE CHARGING. A plugin converts its maker's sign. */
  power: "battery_power",
  /** State of charge (%), optional. */
  level: "battery_level",
} as const;

/** Not `power`: that category would make the battery a consumption submeter. */
export const HOME_BATTERY_POWER_CATEGORY = "battery_power";
/** Not `battery`: that is a cell someone replaces, watched by spec 143. */
export const HOME_BATTERY_LEVEL_CATEGORY = "home_battery_level";

/** Category → contract alias. */
export const HOME_BATTERY_CATEGORY_ALIASES: Readonly<Record<string, string>> = {
  [HOME_BATTERY_POWER_CATEGORY]: HOME_BATTERY_ALIASES.power,
  [HOME_BATTERY_LEVEL_CATEGORY]: HOME_BATTERY_ALIASES.level,
};

/** Identity: a device is a home battery when it reports a battery power. */
export function isHomeBatteryDevice(data: readonly { category?: string | null }[]): boolean {
  return data.some((d) => d.category === HOME_BATTERY_POWER_CATEGORY);
}

/** No home battery moves more (W). Beyond, a reading is a fault, not a power. */
export const HOME_BATTERY_MAX_W = 100_000;

/** The watts of a power reading, null when it cannot be one. */
export function homeBatteryWatts(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.abs(value) <= HOME_BATTERY_MAX_W ? value : null;
}

/** A report dated further ahead than this comes from a clock that was set back. */
const FUTURE_SLACK_MS = 60_000;

/**
 * Whether the battery's last power reading still stands for now.
 *
 * Past its budget (spec 175) a reading is silence, 0 W included: a plugin that
 * stops while the battery rests would otherwise read "at rest" for ever, and a
 * load started on the sun would empty the battery all night. A battery plugin
 * therefore repeats its power at rest too. An offline battery is never fresh.
 */
export function isHomeBatteryReadingFresh(reading: {
  value: unknown;
  /** Epoch ms of the last report, null when it never reported. */
  reportedAt: number | null;
  budgetMs: number;
  now: number;
  offline?: boolean;
}): boolean {
  if (reading.offline || reading.reportedAt === null) return false;
  if (homeBatteryWatts(reading.value) === null) return false;
  const ageMs = reading.now - reading.reportedAt;
  return ageMs >= -FUTURE_SLACK_MS && ageMs <= reading.budgetMs;
}

/** Stored on the battery, per minute: energy in and out (Wh, both positive). */
export const HOME_BATTERY_SERIES = { charged: "charged", discharged: "discharged" } as const;

/**
 * Stored on the grid meter in a home with a battery, per minute (Wh). They live
 * there and not on the battery so that deleting it never changes a past bill.
 */
export const GRID_BATTERY_SERIES = {
  importHp: "grid_hp",
  importHc: "grid_hc",
  batteryToHouseHp: "battery_to_house_hp",
  batteryToHouseHc: "battery_to_house_hc",
  batteryFromGridHp: "battery_from_grid_hp",
  batteryFromGridHc: "battery_from_grid_hc",
} as const;

/**
 * Spec 258: what a Sowel home battery is.
 *
 * The contract lives here and nowhere else: binding code, energy modules and
 * the UI import it (the spec 182 / 183 pattern). A point is identified by its
 * CATEGORY, never by a maker's key. Anything else a plugin binds (temperature,
 * cycles, mode) is an extra: visible, and nothing in the core keys off it.
 *
 * A battery regulates itself, or takes from Sowel the power to give or to store
 * (spec 273). Pure TypeScript, bundled by the UI.
 */

import { contractNames } from "./equipment-contracts.js";
import { BUDGET_LEARNING_MS, parseReadingTime } from "./reading-freshness.js";

export const HOME_BATTERY_ALIASES = {
  /** Signed watts, POSITIVE WHILE CHARGING. A plugin converts its maker's sign. */
  power: "battery_power",
  /** State of charge (%), optional. */
  level: "battery_level",
  /** The power asked for (W, signed as `power`), and the order that asks for it. */
  setpoint: "battery_setpoint",
} as const;

/** Not `power`: that category would make the battery a consumption submeter. */
export const HOME_BATTERY_POWER_CATEGORY = "battery_power";
/** Not `battery`: that is a cell someone replaces, watched by spec 143. */
export const HOME_BATTERY_LEVEL_CATEGORY = "battery_level";
export const HOME_BATTERY_SETPOINT_CATEGORY = "battery_setpoint";
/** Spec 275: a cell, or the lowest or highest of them (V). Not `voltage`, the mains or a device's. */
export const HOME_BATTERY_CELL_CATEGORY = "battery_cell_voltage";
export const HOME_BATTERY_SETPOINT_ORDER_CATEGORY = "set_battery_power";

/**
 * An order nobody may send or pick: Sowel's regulation sends it every few
 * seconds, and would replace at once what a person or a recipe asked for.
 */
export const isReservedOrder = (order: { category?: string | null }): boolean =>
  order.category === HOME_BATTERY_SETPOINT_ORDER_CATEGORY;

/** Category → contract alias. A `power` is that of a meter on the battery's cable. */
export const HOME_BATTERY_CATEGORY_ALIASES = contractNames("home_battery", true);

/** Identity: a device is a home battery when it reports a battery power. */
export function isHomeBatteryDevice(data: readonly { category?: string | null }[]): boolean {
  return data.some((d) => d.category === HOME_BATTERY_POWER_CATEGORY);
}

/** A reading a battery can take its power from: its own, or a meter's. */
export function isHomeBatteryPower(data: { category?: string | null; type?: string }): boolean {
  return (
    data.category === HOME_BATTERY_POWER_CATEGORY ||
    (data.category === "power" && data.type === "number")
  );
}

/**
 * What a meter says of the cable `power` is read on: that power, and the
 * device's energy counters when it has no other power. On a clamp with several
 * channels nothing tells whose counter it is, and it is left out.
 */
export function meterReadings<D extends { category?: string | null; type?: string }>(
  data: readonly D[],
  power: D,
): D[] {
  const powers = data.filter((d) => d.category === "power" && d.type === "number");
  return powers.length > 1 ? [power] : [power, ...data.filter((d) => d.category === "energy")];
}

/**
 * Among the devices of one battery, the one its power is read from, null when
 * none gives any. A meter the user added wins over the battery's own figure.
 */
export function homeBatteryPowerDevice<
  D extends { data: readonly { category?: string | null; type?: string }[] },
>(devices: readonly D[]): D | null {
  const giving = devices.filter((d) => d.data.some(isHomeBatteryPower));
  return giving.find((d) => !isHomeBatteryDevice(d.data)) ?? giving[0] ?? null;
}

/**
 * The sign of a meter depends on how it was mounted, and a plugin may read its
 * maker's the wrong way: `invertDirection` turns the power once, where the
 * equipment manager gives it out. Everything after reads + for charging.
 */
export function homeBatteryValue(
  equipment: { type: string; invertDirection?: boolean } | null,
  category: string | null | undefined,
  value: unknown,
): unknown {
  const turned =
    equipment?.type === "home_battery" &&
    equipment.invertDirection === true &&
    category === HOME_BATTERY_POWER_CATEGORY &&
    typeof value === "number";
  return turned ? 0 - value : value;
}

/** No home battery moves more (W). Beyond, a reading is a fault, not a power. */
export const HOME_BATTERY_MAX_W = 100_000;

/** The watts of a power reading, null when it cannot be one. */
export function homeBatteryWatts(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.abs(value) <= HOME_BATTERY_MAX_W ? value : null;
}

/**
 * How old the last power of an offline battery may be and still count in the
 * decisions and the stored energy. A radio or a cloud that drops for ten seconds
 * would otherwise stop every load at once. The screens say "offline" right away.
 */
export const HOME_BATTERY_OFFLINE_GRACE_MS = 120_000;

/** A report dated further ahead than this comes from a clock that was set back. */
const FUTURE_SLACK_MS = 60_000;

/**
 * Whether the battery's last power reading still stands for now.
 *
 * Past its budget (spec 175) a reading is silence, 0 W included: a plugin that
 * stops while the battery rests would otherwise read "at rest" for ever, and a
 * load started on the sun would empty the battery all night. A battery plugin
 * therefore repeats its power at rest too. An offline battery is never fresh,
 * except to a caller that gives it a grace.
 */
export function isHomeBatteryReadingFresh(reading: {
  value: unknown;
  /** Epoch ms of the last report, null when it never reported. */
  reportedAt: number | null;
  budgetMs: number;
  now: number;
  offline?: boolean;
  /** Tolerated age while offline, none by default. */
  offlineGraceMs?: number;
}): boolean {
  if (reading.reportedAt === null) return false;
  if (reading.offline && !reading.offlineGraceMs) return false;
  if (homeBatteryWatts(reading.value) === null) return false;
  const ageMs = reading.now - reading.reportedAt;
  const budgetMs = reading.offline
    ? Math.min(reading.budgetMs, reading.offlineGraceMs ?? 0)
    : reading.budgetMs;
  return ageMs >= -FUTURE_SLACK_MS && ageMs <= budgetMs;
}

/** Under this the battery is at rest: its electronics alone draw a few watts. */
const REST_W = 5;

export type HomeBatteryActivity = "charging" | "discharging" | "idle";

/** What a battery power says. */
export function homeBatteryActivity(watts: number): HomeBatteryActivity {
  if (Math.abs(watts) < REST_W) return "idle";
  return watts > 0 ? "charging" : "discharging";
}

/** What the other meters say of the battery's power, on its binding. */
export interface HomeBatteryVerdict {
  /** It is false: it counts nowhere. */
  contradicted?: boolean;
  /** It may be, without a proof: only the arbiter does without it. */
  suspect?: boolean;
}

/** What an equipment says of its battery now. */
export interface HomeBatteryReading {
  /** Alias of the power binding, null until the battery has one. */
  alias: string | null;
  /** Last reported power, signed watts, + charging. */
  powerW: number | null;
  /** Percent held to 0..100, null when the battery does not report it, or lost it alone. */
  level: number | null;
  /** Epoch ms of the last power report. */
  reportedAt: number | null;
  /** Epoch ms of the last power report that differed from the one before. */
  changedAt: number | null;
  /** The device the power is read from is offline, whatever the level's is. */
  offline: boolean;
  /** The last power is recent, and the other meters say that it is false. */
  contradicted: boolean;
  /** False once `powerW` no longer stands for now (silent, offline or contradicted). */
  fresh: boolean;
}

/**
 * Read a home battery from its bindings: one reading for the engine and the screens.
 * The arbiter alone is `cautious`: a suspect power is a false one for it.
 */
export function readHomeBattery(
  equipment: {
    status?: string;
    dataBindings: readonly ({
      alias: string;
      category: string;
      value: unknown;
      lastUpdated: string | null;
      lastChanged?: string | null;
      freshnessBudgetMs?: number;
      deviceOffline?: boolean;
    } & HomeBatteryVerdict)[];
  } | null,
  now: number,
  offlineGraceMs = 0,
  cautious = false,
): HomeBatteryReading {
  const of = (category: string) => equipment?.dataBindings.find((b) => b.category === category);
  const power = of(HOME_BATTERY_POWER_CATEGORY);
  const level = of(HOME_BATTERY_LEVEL_CATEGORY);
  const powerW = homeBatteryWatts(power?.value);
  const reportedAt = parseReadingTime(power?.lastUpdated);
  // The device that gives the power decides, not the equipment's other one.
  const offline = equipment?.status === "offline" || power?.deviceOffline === true;
  // Alone, a lost level would pass for today's. With the power, it has its age.
  const levelPct = level?.deviceOffline && !offline ? null : level?.value;
  const recent = isHomeBatteryReadingFresh({
    value: powerW,
    reportedAt,
    budgetMs: power?.freshnessBudgetMs ?? BUDGET_LEARNING_MS,
    now,
    offline,
    offlineGraceMs,
  });
  const refused = power?.contradicted || (cautious && power?.suspect);
  const contradicted = recent && refused === true;
  return {
    alias: power?.alias ?? null,
    powerW,
    level:
      typeof levelPct === "number" && Number.isFinite(levelPct)
        ? Math.max(0, Math.min(100, levelPct))
        : null,
    reportedAt,
    changedAt: parseReadingTime(power?.lastChanged),
    offline,
    contradicted,
    fresh: recent && !contradicted,
  };
}

/** No battery cell is outside (V), whatever its chemistry: a glitch, not a reading. */
const CELL_V = { min: 1, max: 5 };

/**
 * The lowest and highest cell a battery gives, null when it gives none. By their
 * category alone: a plugin may publish two extremes or every cell.
 */
export function homeBatteryCells(
  bindings: readonly {
    category: string;
    value: unknown;
    lastUpdated: string | null;
    deviceOffline?: boolean;
  }[],
): { minV: number; maxV: number; at: number } | null {
  let cells: { minV: number; maxV: number; at: number } | null = null;
  for (const b of bindings) {
    const at = parseReadingTime(b.lastUpdated);
    if (b.category !== HOME_BATTERY_CELL_CATEGORY || typeof b.value !== "number") continue;
    if (at === null || b.deviceOffline || !(b.value >= CELL_V.min && b.value <= CELL_V.max)) {
      continue;
    }
    if (!cells) cells = { minV: b.value, maxV: b.value, at };
    else {
      cells.maxV = Math.max(cells.maxV, b.value);
      if (b.value < cells.minV) Object.assign(cells, { minV: b.value, at });
    }
  }
  return cells;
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

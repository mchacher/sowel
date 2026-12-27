import type { Translate } from "../i18n/translate";
import { BUDGET_LEARNING_MS, parseReadingTime } from "../../../src/shared/reading-freshness";
import type { DataBindingWithValue, EquipmentWithDetails } from "../types";
import { EMPTY, formatPercent, formatPower } from "./format";
import { formatRelative } from "./format-relative";
import {
  HOME_BATTERY_CATEGORY_ALIASES,
  HOME_BATTERY_LEVEL_CATEGORY,
  HOME_BATTERY_POWER_CATEGORY,
  homeBatteryWatts,
  isHomeBatteryReadingFresh,
} from "./home-battery-contract";

/** The colour of the home battery's marks: icon, bar, route. Never of a word. */
export const HOME_BATTERY_COLOR = "var(--color-energy-battery)";

/** Spec 258: what the screens read from a `home_battery` equipment. */
export interface HomeBattery {
  /** Last reported power, signed watts, + charging / − discharging. */
  powerW: number | null;
  /** Percent held to 0..100, or null when the battery does not report it. */
  level: number | null;
  /** What `powerW` says; null without a reading. */
  state: "charging" | "discharging" | "idle" | null;
  /** When the power was last reported. */
  reportedAt: string | null;
  /** False once `powerW` no longer stands for now (silent or offline). */
  fresh: boolean;
}

/** Under this the battery is at rest: its electronics alone draw a few watts. */
const REST_W = 5;

export function readHomeBattery(eq: EquipmentWithDetails, now: number = Date.now()): HomeBattery {
  const of = (category: string) => eq.dataBindings.find((b) => b.category === category);
  const numeric = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const power = of(HOME_BATTERY_POWER_CATEGORY);
  const powerW = homeBatteryWatts(power?.value);
  const level = numeric(of(HOME_BATTERY_LEVEL_CATEGORY)?.value);
  return {
    powerW,
    level: level === null ? null : Math.max(0, Math.min(100, level)),
    state:
      powerW === null
        ? null
        : Math.abs(powerW) < REST_W
          ? "idle"
          : powerW > 0
            ? "charging"
            : "discharging",
    reportedAt: power?.lastUpdated ?? null,
    fresh: isHomeBatteryReadingFresh({
      value: powerW,
      reportedAt: parseReadingTime(power?.lastUpdated),
      budgetMs: power?.freshnessBudgetMs ?? BUDGET_LEARNING_MS,
      now,
      offline: eq.status === "offline",
    }),
  };
}

/** The house's battery: one enabled equipment at most (spec 258). */
export function findHomeBattery(
  equipments: readonly EquipmentWithDetails[],
): EquipmentWithDetails | undefined {
  return equipments.find((e) => e.type === "home_battery" && e.enabled);
}

/** What the maker's plugin publishes beyond the contract, by name. */
export function homeBatteryExtras(
  bindings: readonly DataBindingWithValue[],
): DataBindingWithValue[] {
  return bindings
    .filter((b) => !(b.category in HOME_BATTERY_CATEGORY_ALIASES))
    .sort((a, b) => a.alias.localeCompare(b.alias));
}

/** The battery in words, the same on every surface. */
export function homeBatteryWords(
  b: HomeBattery,
  t: Translate,
): {
  /** « En charge », « En décharge », « Au repos », or the empty marker. */
  state: string;
  /** Unsigned: the state says the direction. Null at rest. */
  power: string | null;
  level: string | null;
  /** « mesure ancienne, il y a 16 min »: the reading is then not shown. */
  outdated: string | null;
} {
  const level = b.level === null ? null : formatPercent(b.level);
  if (b.powerW === null || b.state === null || !b.fresh) {
    const age = b.powerW === null ? "" : formatRelative(b.reportedAt, t);
    return {
      state: EMPTY,
      power: null,
      level,
      outdated: age === "" ? null : `${t("reading.outdated")}, ${t("reading.ago", { age })}`,
    };
  }
  return {
    state: t(`homeBattery.${b.state}`),
    power: b.state === "idle" ? null : formatPower(Math.abs(b.powerW), { step: 5 }),
    level,
    outdated: null,
  };
}

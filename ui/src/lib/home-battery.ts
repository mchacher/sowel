import type { Translate } from "../i18n/translate";
import type { DataBindingWithValue, EquipmentWithDetails } from "../types";
import { formatPercent, formatPower } from "./format";
import { formatRelative } from "./format-relative";
import {
  HOME_BATTERY_CATEGORY_ALIASES,
  homeBatteryActivity,
  readHomeBattery as readBindings,
  type HomeBatteryActivity,
  type HomeBatteryReading,
} from "./home-battery-contract";

export { findHomeBattery } from "../../../src/shared/home-battery-rank";

/** The colour of the home battery's marks: icon, bar, route. Never of a word. */
export const HOME_BATTERY_COLOR = "var(--color-energy-battery)";

/** Spec 258: what the screens read from a `home_battery` equipment. */
export interface HomeBattery extends Omit<HomeBatteryReading, "reportedAt"> {
  /** When the power was last reported. */
  reportedAt: string | null;
  /** What `powerW` says; null without a reading. */
  state: HomeBatteryActivity | null;
}

/** Its word: at rest from 99.5 %, which reads 100 %, it is full. */
export function homeBatteryStateWord(
  state: HomeBatteryActivity,
  level: number | null,
  t: Translate,
): string {
  return t(`homeBattery.${state === "idle" && level !== null && level >= 99.5 ? "full" : state}`);
}

export function readHomeBattery(eq: EquipmentWithDetails, now: number = Date.now()): HomeBattery {
  const reading = readBindings(eq, now);
  const { powerW, reportedAt } = reading;
  return {
    ...reading,
    reportedAt: reportedAt === null ? null : new Date(reportedAt).toISOString(),
    state: powerW === null ? null : homeBatteryActivity(powerW),
  };
}

/**
 * What a picked drawing shows of the battery (spec 260), as the tile's words
 * do: the level always, the direction only while the power is current.
 */
export function homeBatteryIconState(b: HomeBattery): {
  chargePct: number | null;
  charging: boolean;
  discharging: boolean;
  /** For any other drawing, which lights up while the battery works. */
  on: boolean;
} {
  const charging = b.fresh && b.state === "charging";
  const discharging = b.fresh && b.state === "discharging";
  return { chargePct: b.level, charging, discharging, on: charging || discharging };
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
  /** « En charge », « En décharge », « Au repos », « Pleine » or « Sans mesure ». */
  state: string;
  /** Unsigned: the state says the direction. Null at rest. */
  power: string | null;
  level: string | null;
  /** « dernière mesure il y a 16 min »: the reading is then not shown. */
  outdated: string | null;
} {
  const level = b.level === null ? null : formatPercent(b.level);
  if (b.powerW === null || b.state === null || !b.fresh) {
    // The age of a contradicted reading would say that it is a good one.
    const age = b.powerW === null || b.contradicted ? "" : formatRelative(b.reportedAt, t);
    return {
      state: t(b.reportedAt === null ? "homeBattery.never" : "homeBattery.silent"),
      power: null,
      level,
      outdated: age === "" ? null : t("reading.last", { age }),
    };
  }
  return {
    state: homeBatteryStateWord(b.state, b.level, t),
    power: b.state === "idle" ? null : formatPower(Math.abs(b.powerW), { step: 5 }),
    level,
    outdated: null,
  };
}

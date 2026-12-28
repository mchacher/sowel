import type { TFunction } from "i18next";
import { PILOT_WIRE_MODES } from "../../lib/heater-contract";
import { shutterEnd, type BandState, type CursorValue, type GroupKey } from "./room-lanes";
import {
  formatNumber,
  formatPercent,
  formatPower,
  formatTemperature,
  formatWithUnit,
} from "../../lib/format";

/**
 * Spec 231/232 — how the room history words a group's value, shared by the
 * plot's scale and its name lines.
 */
export function formatGroupValue(key: GroupKey, v: number, short = false): string {
  switch (key) {
    case "temp":
      return short ? formatTemperature(v, { style: "compact" }) : formatTemperature(v);
    case "hum":
    case "shutters":
      return formatPercent(v);
    case "lux":
      return formatWithUnit(v, "lx");
    case "co2":
      return formatWithUnit(v, "ppm");
    case "power":
      return formatPower(v);
    default:
      return formatNumber(v, { maxDecimals: 1 });
  }
}

const THERMOSTAT_WORDS: ReadonlySet<string> = new Set(["heat", "cool", "auto", "dry", "fan"]);

const HEATER_WORDS: ReadonlySet<string> = new Set(PILOT_WIRE_MODES);

/** A climate state in words: a thermostat's mode, or a heater's. */
export function climateWord(t: TFunction, state: BandState): string {
  if (THERMOSTAT_WORDS.has(state)) return t(`thermostat.modes.${state}`);
  if (state === "on") return t("roomHistory.state.running");
  // A mode of the maker's own has no translation: its word as is, like the thermostat's card.
  return HEATER_WORDS.has(state) ? t(`controls.heater.${state}`) : state;
}

/** A value at the cursor (or live) as a name line shows it. Empty when unknown. */
export function cursorWord(t: TFunction, key: GroupKey, v: CursorValue): string {
  if (!v) return "–";
  if (v.kind === "noHistory") return t("roomHistory.noHistory");
  if (v.kind === "number") {
    if (key === "shutters") {
      const end = shutterEnd(v.value);
      if (end) return t(`roomHistory.state.${end}`);
    }
    return formatGroupValue(key, v.value);
  }
  const word = key === "climate" ? climateWord(t, v.state) : t(`roomHistory.state.${v.state}`);
  if (v.of > 1 && v.on > 0) {
    if (key === "climate") return t("roomHistory.someOf", { word, on: v.on, total: v.of });
    if (key === "lights") return t("roomHistory.lightsOn", { count: v.on, total: v.of });
    if (key === "openings") return t("aggregation.open", { count: v.on });
    if (key === "presence") return t("roomHistory.someOf", { word, on: v.on, total: v.of });
  }
  return word;
}

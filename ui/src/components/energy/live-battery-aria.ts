import type { Translate } from "../../i18n/translate";
import { formatPercent, formatPower } from "../../lib/format";
import type { HomeBattery } from "../../lib/home-battery";
import { BALANCE_THRESHOLD_BATTERY_W } from "./live-headline";

/** One part of a share bar in words: « 40 % depuis le réseau ». */
export interface SharePart {
  label: string;
  /** i18n key of the sentence part, with a `pct` placeholder. */
  say: string;
}

/**
 * The flow of a house with a battery, for a screen reader (spec 258): the
 * house, the grid, the production and the battery, one short sentence each.
 * The visible figures are hidden from it, so this carries all of them.
 */
export function batteryAriaLabel(
  input: {
    consumptionW: number;
    gridW: number | null;
    solarW: number | null;
    battery: HomeBattery;
    /** What feeds the house, as its bar shows it. */
    houseParts: SharePart[];
    /** Where the production goes, as its bar shows it; empty when undivided. */
    solarParts: SharePart[];
  },
  t: Translate,
): string {
  const power = (w: number) => formatPower(Math.abs(w), { step: 5 });
  const list = (parts: SharePart[]) => parts.map((p) => t(p.say, { pct: p.label })).join(", ");
  const { consumptionW, gridW, solarW, battery, houseParts, solarParts } = input;

  const sentences = [
    houseParts.length > 0
      ? t("energy.live.aria.battery.house", {
          consumption: power(consumptionW),
          shares: list(houseParts),
        })
      : t("energy.live.aria.consumption", { consumption: power(consumptionW) }),
  ];
  if (gridW !== null) {
    sentences.push(
      Math.abs(gridW) < BALANCE_THRESHOLD_BATTERY_W
        ? t("energy.live.aria.battery.gridNone")
        : t(`energy.live.aria.battery.${gridW > 0 ? "gridImport" : "gridExport"}`, {
            grid: power(gridW),
          }),
    );
  }
  if (solarW !== null) {
    sentences.push(
      solarParts.length > 0
        ? t("energy.live.aria.battery.solarSplit", {
            solar: power(solarW),
            shares: list(solarParts),
          })
        : t("energy.live.aria.battery.solar", { solar: power(solarW) }),
    );
  }
  if (battery.powerW !== null && battery.state !== null) {
    const state = t(`homeBattery.${battery.state}`).toLocaleLowerCase();
    const said = [
      battery.state === "idle" ? state : `${state}, ${power(battery.powerW)}`,
      battery.level === null
        ? null
        : t("energy.live.aria.battery.level", { level: formatPercent(battery.level) }),
    ].filter(Boolean);
    sentences.push(t("energy.live.aria.battery.battery", { state: said.join(", ") }));
  }
  return sentences.join(" ");
}

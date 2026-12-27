import type { Translate } from "../../i18n/translate";
import { formatPower } from "../../lib/format";
import { homeBatteryWords, type HomeBattery } from "../../lib/home-battery";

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
    /** Null when neither the grid nor the sun reports. */
    consumptionW: number | null;
    gridW: number | null;
    /** The verdict the headline and the diagram use. */
    direction: "import" | "export" | "none";
    solarW: number | null;
    battery: HomeBattery;
    /** What feeds the house, as its bar shows it. */
    houseParts: SharePart[];
    /** Where the production goes, as its bar shows it; empty when undivided. */
    solarParts: SharePart[];
  },
  t: Translate,
): string {
  const power = (w: number | null) => formatPower(w === null ? null : Math.abs(w), { step: 5 });
  const list = (parts: SharePart[]) => parts.map((p) => t(p.say, { pct: p.label })).join(", ");
  const { consumptionW, gridW, direction, solarW, battery, houseParts, solarParts } = input;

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
      direction === "none"
        ? t("energy.live.aria.battery.gridNone")
        : t(`energy.live.aria.battery.${direction === "import" ? "gridImport" : "gridExport"}`, {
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
  // Named even when it says nothing: its level and its silence are facts too.
  const { state, power: watts, level, outdated } = homeBatteryWords(battery, t);
  const said = [
    battery.fresh ? state.toLocaleLowerCase() : outdated,
    watts,
    level && t("energy.live.aria.battery.level", { level }),
  ].filter(Boolean);
  sentences.push(
    t("energy.live.aria.battery.battery", {
      state: said.join(", ") || t("common.noData").toLocaleLowerCase(),
    }),
  );
  return sentences.join(" ");
}

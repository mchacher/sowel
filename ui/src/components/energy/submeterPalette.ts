/**
 * Sub-meter colours (spec 091, themed by spec 196 FR-E).
 *
 * A sub-meter takes the series palette entry at its sorted index (sort by id,
 * then the meters on their own supply after the partition: a server rule, see
 * `src/energy/energy-history.ts`). The by-usage API sends that index as
 * `colorIndex`; the Live donut computes the same index from the same sort, so
 * the two surfaces paint a meter alike. The colour itself is a CSS variable
 * (`--color-series-N`, design-system/tokens.css), so it follows the theme. The
 * server's `color` field keeps the pre-196 palette for external API clients;
 * it is painted only when an older server sends no `colorIndex`.
 */
import { SERIES_VARS } from "../../lib/series-palette";

/** The themed colour of series `index` (0-based, wraps after eight). */
export function seriesColor(index: number): string {
  const n = SERIES_VARS.length;
  return SERIES_VARS[((index % n) + n) % n];
}

export const SUBMETER_PALETTE = SERIES_VARS;

/**
 * Spec 258: a home battery is violet on the same pages, so the two violet
 * entries of the series palette (4 and 8) are left out for sub-meters there.
 * Blue 7 moves up between the two teals, 3 and 5, which would touch otherwise.
 */
const WITHOUT_VIOLET = [1, 2, 3, 7, 5, 6].map((n) => SERIES_VARS[n - 1]);

export function pickSubmeterColor(sortedIndex: number, hasBattery = false): string {
  return hasBattery
    ? WITHOUT_VIOLET[sortedIndex % WITHOUT_VIOLET.length]
    : seriesColor(sortedIndex);
}

/** A by-usage series' colour: its themed palette entry when the server sent
 *  `colorIndex`, its hex otherwise (an older server). `hasBattery` as above:
 *  By usage must pass it to paint a meter as Live does (spec 258, slice E). */
export function byUsageSeriesColor(
  s: { color: string; colorIndex?: number },
  hasBattery = false,
): string {
  return typeof s.colorIndex === "number" ? pickSubmeterColor(s.colorIndex, hasBattery) : s.color;
}

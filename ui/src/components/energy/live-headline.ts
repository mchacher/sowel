/**
 * The balance line of the Live flow card (spec 197, FR-E1): import, export or
 * self-powered, and how much. Pure, so the rule is tested without React.
 *
 * It replaces the status tag (« Appoint solaire » and its siblings), which
 * named the minor source and said nothing about the grid: the reviews of
 * 2026-11-08 found « Appoint solaire » over a house drawing 96 % from the grid.
 */

import { splitHomeFlows } from "../../../../src/shared/home-flows";

/** Below this, the grid is neither importing nor exporting: meter noise. */
export const BALANCE_THRESHOLD_W = 5;

/**
 * Spec 258: a battery holds the grid around zero, not at zero. Under 50 W
 * either way the house runs on its own; at 5 W the line would flip between
 * import, export and self-powered every few seconds.
 */
export const BALANCE_THRESHOLD_BATTERY_W = 50;

/** A reading behind the figure that the staleness banner flags (spec 179). */
export interface LiveHeadlineStale {
  source: "grid" | "battery" | "solar";
  since: string | null;
  /** `frozen`: readings arrive but the value stopped moving since `since`. */
  mode?: "stale" | "offline" | "frozen";
}

export type LiveHeadlineKind = "import" | "export" | "self" | "consumption-only";

export interface LiveHeadlineInput {
  /** Signed grid power, + import / − export. Null without a main meter. */
  gridW: number | null;
  /** Solar production. Null without a production source. */
  solarW: number | null;
  /** Home battery, + charging / − discharging. Null without a battery. */
  batteryW?: number | null;
  /** Which source's reading cannot be trusted, since when, and why. */
  stale?: LiveHeadlineStale | null;
}

export interface LiveHeadline {
  kind: LiveHeadlineKind;
  /** The large figure, unsigned watts: import, export or consumption. */
  valueW: number;
  /** House consumption, the figure the sentence quotes. */
  consumptionW: number;
  /**
   * Share of the consumption the sun covers, whole percent. Null when nothing
   * is produced (« Pas de production solaire ») or there is no sentence.
   */
  solarPct: number | null;
  /** Share of the consumption the battery covers, whole percent; null when it
   *  gives nothing (spec 258). */
  batteryPct: number | null;
  /** Watts going into the battery, 0 without one. */
  chargeW: number;
  /** The stale source, when a reading behind the figure is old. */
  stale: LiveHeadlineStale | null;
}

/** A whole percentage, or null when there is nothing to say. */
function share(part: number, whole: number): number | null {
  if (whole <= 0 || part < BALANCE_THRESHOLD_W) return null;
  return Math.round((part / whole) * 100) || null;
}

export function liveHeadline({
  gridW,
  solarW,
  batteryW = null,
  stale = null,
}: LiveHeadlineInput): LiveHeadline {
  const grid = gridW ?? 0;
  const solar = Math.max(0, solarW ?? 0);
  const flows = splitHomeFlows({ grid, solar, battery: batteryW ?? 0 });
  const consumptionW = flows.house;
  const base = { consumptionW, batteryPct: null, chargeW: Math.max(0, batteryW ?? 0), stale };

  // Without a second source there is no balance to state: a home with no panels
  // and no battery imports exactly what it consumes, and « Import réseau » over
  // « Pas de production solaire » would describe an installation it does not have.
  if (gridW === null || (solarW === null && batteryW === null)) {
    return { ...base, kind: "consumption-only", valueW: consumptionW, solarPct: null };
  }

  const threshold = batteryW === null ? BALANCE_THRESHOLD_W : BALANCE_THRESHOLD_BATTERY_W;
  const batteryPct = share(flows.batteryToHouse, consumptionW);

  // Nothing bought: the sun and the battery feed the house between them. Their
  // two shares add up to 100, as in the bar under the house.
  const own = flows.solarToHouse + flows.batteryToHouse;
  const ownBatteryPct =
    batteryPct === null ? null : 100 - Math.round((flows.solarToHouse / own) * 100) || null;
  const shares = { solarPct: 100 - (ownBatteryPct ?? 0), batteryPct: ownBatteryPct };

  if (grid <= -threshold) {
    return { ...base, ...shares, kind: "export", valueW: -grid };
  }
  // Balanced only counts as self-powered while the sun or the battery actually
  // gives something: a house at 0 W at night is not « autonome ».
  if (grid < threshold && (solar >= BALANCE_THRESHOLD_W || batteryPct !== null)) {
    return { ...base, ...shares, kind: "self", valueW: consumptionW };
  }
  const solarPct =
    consumptionW > 0 && solar >= BALANCE_THRESHOLD_W
      ? Math.round((flows.solarToHouse / consumptionW) * 100)
      : null;
  return { ...base, kind: "import", valueW: Math.max(0, grid), solarPct, batteryPct };
}

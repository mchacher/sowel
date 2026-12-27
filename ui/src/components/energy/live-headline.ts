/**
 * The balance line of the Live flow card (spec 197, FR-E1): import, export or
 * self-powered, and how much. Pure, so the rule is tested without React.
 *
 * It replaces the status tag (« Appoint solaire » and its siblings), which
 * named the minor source and said nothing about the grid: the reviews of
 * 2026-11-08 found « Appoint solaire » over a house drawing 96 % from the grid.
 */

import { splitHomeFlows, type HomeFlows } from "../../../../src/shared/home-flows";

/** Below this, the grid is neither importing nor exporting: meter noise. */
export const BALANCE_THRESHOLD_W = 5;

/**
 * Spec 258: a battery holds the grid around zero, not at zero. Under 50 W
 * either way the house runs on its own; at 5 W the line would flip between
 * import, export and self-powered every few seconds.
 */
export const BALANCE_THRESHOLD_BATTERY_W = 50;

/**
 * Which way the grid flows, for the line, the diagram and the spoken sentence
 * alike. With a battery, under 50 W is its regulation, not an exchange, as long
 * as the sun and the battery are what the house runs on. When the grid gives
 * more than they do, it is the source, and shows whatever its size.
 */
export function gridDirection(
  grid: number,
  flows: HomeFlows,
  hasBattery: boolean,
): "import" | "export" | "none" {
  const own = litW(flows.solarToHouse) + litW(flows.batteryToHouse);
  const threshold = !hasBattery
    ? BALANCE_THRESHOLD_W
    : own > flows.gridToHouse
      ? BALANCE_THRESHOLD_BATTERY_W
      : 0;
  if (grid === 0 || Math.abs(grid) < threshold) return "none";
  return grid > 0 ? "import" : "export";
}

/** A flow under the noise of its meter is no flow. */
export const litW = (w: number): number => (w >= BALANCE_THRESHOLD_W ? w : 0);

/** A reading behind the figure that the staleness banner flags (spec 179). A
 *  battery's is not: once late, it is left out of the figure (spec 258). */
export interface LiveHeadlineStale {
  source: "grid" | "solar";
  since: string | null;
  /** `frozen`: readings arrive but the value stopped moving since `since`. */
  mode?: "stale" | "offline" | "frozen";
}

export type LiveHeadlineKind = "import" | "export" | "self" | "consumption-only" | "unknown";

export interface LiveHeadlineInput {
  /** Signed grid power, + import / − export. Null without a main meter. */
  gridW: number | null;
  /** Solar production. Null without a production source. */
  solarW: number | null;
  /** Home battery, + charging / − discharging: 0 when its reading cannot be
   *  trusted, null without a battery. */
  batteryW?: number | null;
  /** Spec 258: the battery's reading cannot be trusted. What the house uses is
   *  then not known, and neither is who covers it: only the grid can be told. */
  batterySilent?: boolean;
  /** Which source's reading cannot be trusted, since when, and why. */
  stale?: LiveHeadlineStale | null;
}

export interface LiveHeadline {
  kind: LiveHeadlineKind;
  /** The large figure, unsigned watts: import, export or consumption.
   *  Meaningless for `unknown`. */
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
  batterySilent = false,
  stale = null,
}: LiveHeadlineInput): LiveHeadline {
  const grid = gridW ?? 0;
  const solar = Math.max(0, solarW ?? 0);
  const flows = splitHomeFlows({ grid, solar, battery: batteryW ?? 0 });
  const consumptionW = flows.house;
  const base = { consumptionW, batteryPct: null, chargeW: Math.max(0, batteryW ?? 0), stale };

  const direction = gridDirection(grid, flows, batteryW !== null);

  if (batterySilent) {
    const kind = direction === "none" ? "unknown" : direction;
    return { ...base, kind, valueW: Math.abs(grid), solarPct: null };
  }

  // Without a second source there is no balance to state: a home with no panels
  // and no battery imports exactly what it consumes, and « Import réseau » over
  // « Pas de production solaire » would describe an installation it does not have.
  if (gridW === null || (solarW === null && batteryW === null)) {
    return { ...base, kind: "consumption-only", valueW: consumptionW, solarPct: null };
  }

  const batteryPct = share(flows.batteryToHouse, consumptionW);

  // Nothing bought: the sun and the battery feed the house between them. Their
  // two shares add up to 100, as in the bar under the house.
  const own = flows.solarToHouse + flows.batteryToHouse;
  const ownBatteryPct =
    batteryPct === null ? null : 100 - Math.round((flows.solarToHouse / own) * 100) || null;
  // With a battery, an export can come from a house that nothing feeds.
  const fed = batteryW === null || batteryPct !== null || litW(solar) > 0;
  const shares = {
    solarPct: fed ? 100 - (ownBatteryPct ?? 0) : null,
    batteryPct: ownBatteryPct,
  };

  if (direction === "export") {
    return { ...base, ...shares, kind: "export", valueW: -grid };
  }
  // Balanced only counts as self-powered while the sun or the battery actually
  // gives something: a house at 0 W at night is not « autonome ».
  if (direction === "none" && (solar >= BALANCE_THRESHOLD_W || batteryPct !== null)) {
    return { ...base, ...shares, kind: "self", valueW: consumptionW };
  }
  const solarPct =
    consumptionW > 0 && solar >= BALANCE_THRESHOLD_W
      ? Math.round((flows.solarToHouse / consumptionW) * 100)
      : null;
  return { ...base, kind: "import", valueW: Math.max(0, grid), solarPct, batteryPct };
}

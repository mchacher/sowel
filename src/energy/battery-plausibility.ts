/**
 * Spec 258: whether the battery's power can be true, next to the other meters.
 *
 * A plugin can go on repeating an old power: its maker's cloud is down, not the
 * plugin. The reading is then recent and false, and a frozen charge keeps a load
 * running on the battery all night. The meters give it away: energy that goes
 * somewhere comes from somewhere.
 */
import { FROZEN_READING_MS } from "../shared/reading-freshness.js";

/** The meters disagree by up to 5 %, and never say the same second. */
const MARGIN_W = 200;
const MARGIN_SHARE = 0.05;
/** Under this the sun is down: what a load draws comes from the grid or the battery. */
export const NIGHT_SOLAR_W = 50;
/** How long the meters must keep saying it, each with a report past this delay. */
const CONFIRM_MS = 120_000;

export interface HouseReadings {
  batteryW: number;
  gridW: number;
  /** Null in a house without a production meter. */
  solarW: number | null;
  /** The largest draw measured on a single load. */
  loadW: number;
  /** How long the battery has said this exact value, null when unknown. */
  unchangedMs: number | null;
}

/**
 * The power has not moved by a watt for an hour. A doubt, not a proof: a battery
 * at its limit, or charged from the grid, repeats one value for hours. 0 W is
 * exempt, a true rest.
 */
export function isFrozenBatteryPower(r: Pick<HouseReadings, "batteryW" | "unchangedMs">): boolean {
  return r.batteryW !== 0 && r.unchangedMs !== null && r.unchangedMs > FROZEN_READING_MS;
}

/**
 * The charge exceeds the sun and the import, or a load runs at night on nothing.
 *
 * Without a production meter, a sun that nobody measures could be what is missing:
 * the power must also be frozen.
 */
export function isImpossibleBatteryPower(r: HouseReadings): boolean {
  if (r.solarW === null && !isFrozenBatteryPower(r)) return false;
  const solarW = Math.max(0, r.solarW ?? 0);
  const supplyW = solarW + Math.max(0, r.gridW) + Math.max(0, -r.batteryW);
  const useW = Math.max(0, r.batteryW) + (solarW < NIGHT_SOLAR_W ? r.loadW : 0);
  return useW > supplyW + MARGIN_W + MARGIN_SHARE * (supplyW + useW);
}

/**
 * The verdict over time. A power is refused once it has been impossible for two
 * minutes, with every meter heard again since: a cloud seen first by one meter
 * proves nothing. It is trusted again when it is possible for as long AND has
 * changed since the refusal: a frozen value also becomes possible in full sun,
 * and would start then stop the same load all day.
 */
export class BatteryPlausibility {
  refusedAt: number | null = null;
  /** Since when the readings contradict the current verdict. */
  private against: number | null = null;

  get refused(): boolean {
    return this.refusedAt !== null;
  }

  /** Without a reading to judge: the verdict stands, nothing accumulates. */
  pause(): void {
    this.against = null;
  }

  /** Returns true when the verdict changed. */
  update(
    impossible: boolean,
    at: { now: number; oldestReportAt: number; changedAt: number | null },
  ): boolean {
    const contradicted =
      this.refusedAt === null
        ? impossible
        : !impossible && (at.changedAt === null || at.changedAt > this.refusedAt);
    if (!contradicted) {
      this.against = null;
      return false;
    }
    this.against ??= at.now;
    if (at.oldestReportAt - this.against < CONFIRM_MS) return false;
    this.refusedAt = impossible ? at.now : null;
    this.against = null;
    return true;
  }
}

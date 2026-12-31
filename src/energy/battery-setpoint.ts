/**
 * Spec 273, FR2 and FR3: the power to ask of the home battery.
 *
 * Signs: grid positive when importing, battery and setpoint positive when
 * charging. Pure: no clock, no reading, no sending. `BatteryControl` gives it
 * balances that count each watt once, and sends what it answers.
 */

/** A small import (W), so that nothing is given away to the grid. */
export const MARGIN_W = 15;
/** A start, or a larger discharge, waits until the house has called for it this long. */
export const RISE_WINDOW_MS = 20_000;
/** A smaller change is not worth a command. */
export const DEAD_BAND_W = 25;
/** Bought by the battery at most when nothing says what the house may draw (W). */
export const BLIND_CHARGE_W = 1_000;
/** Of the subscribed power, what a full charge leaves the house within. */
const HOUSE_SHARE = 0.8;
/** From rest: starting takes a battery several seconds. */
export const START_W = 50;
/** Points above the minimum level at which it discharges again. */
export const LEVEL_RESUME_PTS = 3;

export type SetpointReason =
  "following" | "peak-only" | "min-level" | "nearly-empty" | "low-voltage" | "full-charge";

export interface PowerLimits {
  /** 0 or negative. */
  minW: number;
  /** 0 or positive. */
  maxW: number;
}

export interface SetpointInput {
  now: number;
  /** The setpoint in force, 0 at rest. */
  currentW: number;
  limits: PowerLimits;
  level: number;
  minLevel: number;
  /** Off-peak, with the discharge kept for peak hours. */
  offPeak: boolean;
  /** The most it may give for its cells (spec 275), null when they limit nothing. */
  cellsW?: number | null;
  /** During a full charge (spec 275), the most the grid may give (W), this charge included. */
  gridW?: number | null;
}

/** The lower of what the owner allows and what the battery accepts. */
export function powerLimits(
  owner: { maxDischargeW: number | null; maxChargeW: number | null },
  battery: { min?: number; max?: number },
): PowerLimits {
  const lower = (own: number | null, its: number) => Math.max(0, Math.min(own ?? its, its));
  return {
    minW: 0 - lower(owner.maxDischargeW, -(battery.min ?? 0)),
    maxW: lower(owner.maxChargeW, battery.max ?? 0),
  };
}

/** The most the grid may give during a full charge, and the battery take. */
export function fullChargeLimits(
  subscribedKva: number | null,
  limits: PowerLimits,
): { gridW: number; limits: PowerLimits } {
  return subscribedKva === null
    ? { gridW: Infinity, limits: { ...limits, maxW: Math.min(limits.maxW, BLIND_CHARGE_W) } }
    : { gridW: subscribedKva * 1_000 * HOUSE_SHARE, limits };
}

export class SetpointPlanner {
  private needs: { at: number; watts: number }[] = [];
  private atMinLevel = false;

  /** `balanceW`: battery minus grid, what the sun gives beyond the house's use. */
  observe(at: number, balanceW: number): void {
    this.needs = [
      ...this.needs.filter((n) => at - n.at <= RISE_WINDOW_MS),
      { at, watts: balanceW },
    ];
  }

  /** What was called for before a silence says nothing of now. */
  forget(): void {
    this.needs = [];
  }

  next(input: SetpointInput): { setpointW: number; reason: SetpointReason } {
    const { currentW, limits, level, minLevel } = input;
    if (level <= minLevel) this.atMinLevel = true;
    else if (level >= minLevel + LEVEL_RESUME_PTS) this.atMinLevel = false;

    const gridW = input.gridW ?? null;
    const held = Math.min(limits.maxW, Math.max(limits.minW, currentW));
    let wanted = this.needs.length === 0 ? held : this.calledFor(input.now, currentW, gridW);
    let reason: SetpointReason = "following";
    // Never from the battery meanwhile: what it gave would have to be bought again.
    if (gridW !== null) {
      wanted = Math.max(0, wanted);
      reason = "full-charge";
    } else if (wanted < 0 && (this.atMinLevel || input.offPeak)) {
      wanted = 0;
      reason = this.atMinLevel ? "min-level" : "peak-only";
    }
    const cellsW = input.cellsW ?? null;
    if (cellsW !== null && wanted < -cellsW) {
      wanted = -cellsW;
      reason = cellsW === 0 ? "low-voltage" : "nearly-empty";
    }
    wanted = Math.round(Math.min(limits.maxW, Math.max(limits.minW, wanted)));

    const starts = currentW === 0 || Math.sign(currentW) !== Math.sign(wanted);
    if (Math.abs(wanted) < (starts ? START_W : DEAD_BAND_W)) wanted = 0;
    // Within the limits only: a lowered maximum is obeyed to the watt.
    else if (held === currentW && Math.abs(wanted - currentW) < DEAD_BAND_W) wanted = currentW;
    return { setpointW: wanted + 0, reason };
  }

  /**
   * Down at once, up to the smallest power of the window: 0 when both signs were
   * called for. Once it charges with the sun, it follows it both ways: what it
   * misses is lost, what it takes in excess comes back but for the losses. Not
   * from rest, or a hob that beats would start it each time, nor when it buys.
   */
  private calledFor(now: number, currentW: number, gridW: number | null): number {
    const importW = gridW ?? MARGIN_W;
    const last = this.needs.at(-1)!.watts + importW;
    if (gridW === null && currentW > 0 && last > 0) return last;
    let least = last;
    let most = last;
    for (const need of this.needs) {
      if (now - need.at > RISE_WINDOW_MS) continue;
      least = Math.min(least, need.watts + importW);
      most = Math.max(most, need.watts + importW);
    }
    return Math.max(0, least) + Math.min(0, most);
  }
}

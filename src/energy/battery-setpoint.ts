/**
 * Spec 273, FR2 and FR3: the power to ask of the home battery.
 *
 * Signs: grid positive when importing, battery and setpoint positive when
 * charging. Pure: no clock, no reading, no sending. `BatteryControl` gives it
 * balances that count each watt once, and sends what it answers.
 */

/** A small import (W), so that nothing is given away to the grid. */
export const MARGIN_W = 15;
/** A larger power waits until the house has called for it this long. */
export const RISE_WINDOW_MS = 20_000;
/** A smaller change is not worth a command. */
export const DEAD_BAND_W = 25;
/** From rest: starting takes a battery several seconds. */
export const START_W = 50;
/** Points above the minimum level at which it discharges again. */
export const LEVEL_RESUME_PTS = 3;

export type SetpointReason =
  "following" | "peak-only" | "min-level" | "nearly-empty" | "low-voltage";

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

    const held = Math.min(limits.maxW, Math.max(limits.minW, currentW));
    let wanted = this.needs.length === 0 ? held : this.calledFor(input.now);
    let reason: SetpointReason = "following";
    if (wanted < 0 && (this.atMinLevel || input.offPeak)) {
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

  /** Down at once, up to the smallest power of the window: 0 when both signs were called for. */
  private calledFor(now: number): number {
    const last = this.needs.at(-1)!;
    const recent = this.needs.filter((n) => n === last || now - n.at <= RISE_WINDOW_MS);
    const targets = recent.map((n) => n.watts + MARGIN_W);
    return Math.max(0, Math.min(...targets)) + Math.min(0, Math.max(...targets));
  }
}

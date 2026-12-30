/**
 * Spec 275, FR2: how much a battery may give, from its lowest cell.
 *
 * The level is an estimate, wrong by tens of points when the battery has not been
 * full for weeks. A cell's voltage falls for good only when it is nearly empty.
 * But it also sags each time an appliance starts, and rises again once less is
 * asked: so only a voltage that stays low counts, and the power goes down in
 * steps, never at once. Low at a small power, the cells really are empty.
 *
 * At rest the voltage rises again and proves nothing: only a charge lifts the
 * limit. Pure: no clock, no setting, no sending.
 */

/** On every reading for this long, a step. */
export const LOW_FOR_MS = 60_000;
/** Shorter when the cells are lower still, by this much (V). */
export const DEEP_BELOW_V = 0.1;
export const DEEP_FOR_MS = 15_000;
/** A smaller step would give next to nothing: rest. */
export const LEAST_W = 150;
/** Points gained since the lowest level seen: a real charge. */
export const LIFT_PTS = 10;
/** Two readings further apart say nothing of what happened between them. */
const GAP_MS = 60_000;
/** Under this the battery does not discharge: its cells are at rest. */
const DISCHARGE_W = 25;
const ROUNDING_V = 0.001;

export interface CellsInput {
  /** When the lowest cell was read, epoch ms. */
  at: number;
  /** The lowest cell (V). */
  minV: number;
  /** The battery's power, negative while it discharges. */
  powerW: number;
  /** Percent, null when it is not known. */
  level: number | null;
  thresholdV: number;
}

export class CellGuard {
  private mostW: number | null = null;
  private lowSince: number | null = null;
  private deepSince: number | null = null;
  private lastAt = 0;
  private lowestLevel: number | null = null;
  private thresholdV: number | null = null;

  forget(): void {
    this.mostW = null;
    this.lowestLevel = null;
    this.lastAt = 0;
    this.restart();
  }

  /** A clock set back: the readings start afresh, not the limit. */
  restart(): void {
    this.lastAt = 0;
    this.lowSince = null;
    this.deepSince = null;
  }

  /** The most the battery may give (W), 0 at rest, null when its cells limit nothing. */
  next(input: CellsInput): number | null {
    const { at, minV, powerW, level, thresholdV } = input;
    // The owner decided otherwise: what was seen with the other one is void.
    if (this.thresholdV !== null && this.thresholdV !== thresholdV) this.forget();
    this.thresholdV = thresholdV;
    this.lift(level);
    if (at <= this.lastAt) return this.mostW;
    if (at - this.lastAt > GAP_MS) this.restart();
    this.lastAt = at;

    const gives = powerW < -DISCHARGE_W;
    const since = (before: number | null, limitV: number) =>
      gives && minV <= limitV + ROUNDING_V ? (before ?? at) : null;
    this.lowSince = since(this.lowSince, thresholdV);
    this.deepSince = since(this.deepSince, thresholdV - DEEP_BELOW_V);
    const held = (from: number | null, forMs: number) => from !== null && at - from >= forMs;
    if (held(this.lowSince, LOW_FOR_MS) || held(this.deepSince, DEEP_FOR_MS)) {
      const half = Math.round(Math.min(-powerW, this.mostW ?? Infinity) / 2);
      this.mostW = half < LEAST_W ? 0 : half;
      this.lowestLevel ??= level;
      // What the cells say at the new power is another matter.
      this.lowSince = null;
      this.deepSince = null;
    }
    return this.mostW;
  }

  private lift(level: number | null): void {
    if (this.mostW === null || level === null) return;
    this.lowestLevel = Math.min(this.lowestLevel ?? level, level);
    if (level < Math.min(100, this.lowestLevel + LIFT_PTS)) return;
    this.mostW = null;
    this.lowestLevel = null;
  }
}

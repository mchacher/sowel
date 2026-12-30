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

/** Low on every reading for this long, a step. Longer than the beat of an oven. */
export const LOW_FOR_MS = 60_000;
/** Of a battery that speaks rarely, two readings could be two starts. */
export const LOW_READINGS = 4;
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
  thresholdV: number;
}

export class CellGuard {
  private mostW: number | null = null;
  /** Since when every reading is low, how many, and the most given meanwhile. */
  private low: { since: number; readings: number; mostW: number } | null = null;
  private lastAt = 0;
  private lowestLevel: number | null = null;
  private thresholdV: number | null = null;

  forget(): void {
    this.mostW = null;
    this.lowestLevel = null;
    this.restart();
  }

  /** Its cells were seen low, and it has not charged since. */
  get limits(): boolean {
    return this.mostW !== null;
  }

  /** Low once, then charging itself although it was asked to give: it is empty. */
  stop(level: number | null): void {
    this.mostW = 0;
    this.lowestLevel = level;
    this.low = null;
  }

  /** A clock set back: the readings start afresh, not the limit. */
  restart(): void {
    this.lastAt = 0;
    this.low = null;
  }

  /**
   * The most the battery may give (W), 0 at rest, null when its cells limit
   * nothing. Without a reading of the cells, the limit stands: a battery out of
   * reach for a moment is as empty as before.
   */
  next(cells: CellsInput | null, level: number | null): number | null {
    if (cells) this.read(cells, level);
    if (this.mostW !== null && level !== null) {
      this.lowestLevel = Math.min(this.lowestLevel ?? level, level);
      if (level >= Math.min(100, this.lowestLevel + LIFT_PTS)) this.forget();
    }
    return this.mostW;
  }

  private read({ at, minV, powerW, thresholdV }: CellsInput, level: number | null): void {
    // The owner allows more: what was seen with the other one is void.
    if (this.thresholdV !== null && thresholdV < this.thresholdV) this.forget();
    this.thresholdV = thresholdV;
    if (at <= this.lastAt) return;
    if (at - this.lastAt > GAP_MS) this.low = null;
    this.lastAt = at;

    const givesW = -powerW;
    if (givesW < DISCHARGE_W || minV > thresholdV + ROUNDING_V) {
      this.low = null;
      return;
    }
    this.low ??= { since: at, readings: 0, mostW: 0 };
    this.low.readings += 1;
    // The most of the window: the voltage of an oven that just stopped is still low.
    this.low.mostW = Math.max(this.low.mostW, givesW);
    if (at - this.low.since < LOW_FOR_MS || this.low.readings < LOW_READINGS) return;
    const half = Math.round(Math.min(this.low.mostW, this.mostW ?? Infinity) / 2);
    this.mostW = half < LEAST_W ? 0 : half;
    this.lowestLevel ??= level;
    // What the cells say at the new power is another matter.
    this.low = null;
  }
}

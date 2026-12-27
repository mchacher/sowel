/**
 * Spec 258, FR5: what the sun leaves for the loads, with a home battery.
 *
 * Signs: grid positive when importing, battery positive when charging. A
 * battery in self-consumption holds the grid meter near zero, so the grid alone
 * shows neither the surplus nor the deficit: `battery - grid` does.
 *
 * Without a battery (`batteryW` null) every figure is today's export, `-grid`.
 * Pure: the arbiter keeps its state machine.
 */

/** Which side of the battery's rank a load is on. Always "above" without one. */
export type BatterySide = "above" | "below";

export interface ArbiterBalance {
  /** Smoothed grid power, positive when importing. */
  gridW: number;
  /** Smoothed battery power, positive when charging. Null without a battery. */
  batteryW: number | null;
  /** What the sun gives beyond the house's use, wherever it goes. */
  balanceW: number;
  /** Available to a load ranked above the battery: its charge included. */
  aboveW: number;
  /** Available to a load ranked below: a real export only. */
  belowW: number;
}

/** What the grants of one pass have not taken yet, on each side of the rank. */
export interface Headroom {
  aboveW: number;
  belowW: number;
}

export function balanceOf(gridW: number, batteryW: number | null): ArbiterBalance {
  if (batteryW === null) {
    const exportW = -gridW;
    return { gridW, batteryW, balanceW: exportW, aboveW: exportW, belowW: exportW };
  }
  const balanceW = batteryW - gridW;
  return {
    gridW,
    batteryW,
    balanceW,
    aboveW: balanceW,
    // A discharge counts against everyone, a charge is not for these loads.
    belowW: Math.min(0, batteryW) - gridW,
  };
}

export function availableAt(side: BatterySide, headroom: Headroom): number {
  return side === "below" ? headroom.belowW : headroom.aboveW;
}

/**
 * A grant takes its watts from both sides, whatever its own: a load started
 * above the battery uses watts a load below would otherwise find in the export.
 */
export function takeFrom(headroom: Headroom, watts: number): void {
  headroom.aboveW -= watts;
  headroom.belowW -= watts;
}

/**
 * The part of a deficit the granted loads' tolerated import excuses. With a
 * battery it never exceeds what the grid really gives: a discharge is not an
 * import anybody accepted.
 */
export function excusedImportW(balance: ArbiterBalance, toleratedW: number): number {
  if (balance.batteryW === null) return toleratedW;
  return Math.min(toleratedW, Math.max(0, balance.gridW));
}

/**
 * The part of its tolerated import that lowers the surplus a claim waits for:
 * none with a battery, which would supply those watts all evening long.
 */
export function engageToleranceW(hasBattery: boolean, toleratedW: number): number {
  return hasBattery ? 0 : toleratedW;
}

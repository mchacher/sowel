import { hasBatteryFigures } from "../../../../src/shared/grid-side";
import type { EnergyPoint } from "../../types";

/**
 * Spec 258: a battery that follows the house never holds the grid at exactly
 * zero. Under this, a period's figure is that regulation and not something the
 * battery did: no sentence is written about it.
 */
const MIN_STATED_WH = 50;

/**
 * The 1 px edge of the parts of a bar with a battery, in the card's colour: the
 * violet and the off-peak blue are nearly as light as each other in dark.
 */
export const PART_EDGE = "var(--color-surface)";

/** A battery figure worth a sentence, or null (none, or no battery at all). */
export function statedWh(wh: number | undefined): number | null {
  return wh !== undefined && wh >= MIN_STATED_WH ? wh : null;
}

/**
 * What the house took of an import: the rest charged the battery, bought but
 * not used yet. The two meters never agree to the watt: held above zero.
 */
export function houseImport(imported: number, forBattery: number | undefined): number {
  return Math.max(0, imported - (forBattery ?? 0));
}

/**
 * The sun stored in the battery over a point: its charge less what the grid
 * gave it, held to the sun the house did not use. The meters never agree to
 * the watt: without that limit a night charge would draw some sun at 2 a.m.
 */
export function solarToBatteryWh(
  p: Pick<EnergyPoint, "prod" | "autoconso" | "battery_charged" | "battery_from_grid">,
): number {
  const stored = (p.battery_charged ?? 0) - (p.battery_from_grid ?? 0);
  return Math.max(0, Math.min(stored, p.prod - p.autoconso));
}

/**
 * The sun sent to the grid over a point. A battery can export too, and what it
 * puts on the grid was produced earlier: with its figures, the export of the
 * panels is what is left of the sun once the house and the battery are served.
 */
export function solarToGridWh(p: EnergyPoint): number {
  if (!hasBatteryFigures(p)) return p.injection;
  const left = p.prod - p.autoconso - solarToBatteryWh(p);
  // Under 1 Wh it is the residue of the subtraction.
  return left >= 1 ? left : 0;
}

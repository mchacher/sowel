import { hasBatteryFigures } from "../../../../src/shared/grid-side";
import type { EnergyPoint, EnergyTotals } from "../../types";
import { solarToBatteryWh, solarToGridWh } from "./battery-figures";

/**
 * What became of the sun over the period. With a home battery (spec 258) the
 * sun it stored is a part of its own, and the injection is that of the panels:
 * what the battery exports was produced earlier. Both are read point by point.
 */
export function sunTotals(
  points: EnergyPoint[],
  totals: EnergyTotals,
): { totals: EnergyTotals; storedWh: number } {
  if (!points.some(hasBatteryFigures)) return { totals, storedWh: 0 };
  return {
    totals: { ...totals, total_injection: points.reduce((sum, p) => sum + solarToGridWh(p), 0) },
    storedWh: points.reduce((sum, p) => sum + solarToBatteryWh(p), 0),
  };
}

/**
 * Production total shown under the chart legend.
 *
 * Equals the sum of the stacked bars (autoconso + injection) so the
 * label always matches what the user sees on screen. We deliberately do
 * NOT use `total_production` (raw inverter `energy` alias) as long as the
 * split exists: grid and solar meters drift, so per-minute clamping in
 * SelfConsumptionWriter (autoconso = max(0, solar - injection)) can leave
 * the two series out of sync once injection > solar.
 *
 * When there is no split at all — no grid meter, or a grid stream that
 * never paired with the solar one — the chart falls back to plotting the
 * raw production, and so does this total.
 *
 * Spec 258: both take the figures of `sunTotals`; the stored sun is in the bars.
 */
export function displayedProductionTotalWh(totals: EnergyTotals, storedWh = 0): number {
  const split = totals.total_autoconso + storedWh + totals.total_injection;
  return split > 0 ? split : totals.total_production;
}

/** Whether the autoconso / injection breakdown is available for the period. */
export function hasProductionSplit(totals: EnergyTotals, storedWh = 0): boolean {
  return totals.total_autoconso + storedWh + totals.total_injection > 0;
}

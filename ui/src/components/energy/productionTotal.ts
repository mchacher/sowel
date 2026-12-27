import type { EnergyPoint, EnergyTotals } from "../../types";
import { solarToBatteryWh } from "./battery-figures";

/** What the panels put in the home battery over the period (spec 258). */
export function storedSunWh(points: EnergyPoint[]): number {
  return points.reduce((sum, p) => sum + solarToBatteryWh(p), 0);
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
 * Spec 258: `storedWh` is the sun stored in a home battery, a bar part too.
 */
export function displayedProductionTotalWh(totals: EnergyTotals, storedWh = 0): number {
  const split = totals.total_autoconso + storedWh + totals.total_injection;
  return split > 0 ? split : totals.total_production;
}

/** Whether the autoconso / injection breakdown is available for the period. */
export function hasProductionSplit(totals: EnergyTotals, storedWh = 0): boolean {
  return totals.total_autoconso + storedWh + totals.total_injection > 0;
}

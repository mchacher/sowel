/**
 * What a point of the energy history took from the grid (specs 202 and 258).
 * Pure: the backend prices it, and the UI bundles the same code for its charts.
 */
import type { GRID_BATTERY_SERIES } from "./home-battery-contract.js";

/** Spec 258: the Wh stored on the grid meter with a home battery, under their stored names. */
export type StoredBatteryFigures = Record<
  (typeof GRID_BATTERY_SERIES)[keyof typeof GRID_BATTERY_SERIES],
  number
>;

/** The Wh a point carries with a home battery: all of them, or none.
 *  `battery_charged` is apart: only `/energy/history` reads it. */
export interface BatteryFigures extends StoredBatteryFigures {
  battery_to_house: number;
  battery_from_grid: number;
}

/** Does this point carry a home battery's figures (spec 258)? */
export function hasBatteryFigures<P extends { grid_hp?: number; grid_hc?: number }>(
  p: P,
): p is P & BatteryFigures {
  return p.grid_hp !== undefined && p.grid_hc !== undefined;
}

/**
 * The grid-side Wh of a point: its consumption less what solar covered,
 * taken from HP and HC in proportion (a point can straddle a tariff boundary).
 *
 * Spec 258: with a home battery the import is measured, per tariff. The point
 * can still hold minutes from before the battery was declared: their import is
 * what the energy balance leaves over the measured one, shared in proportion.
 */
export function gridSide(p: {
  hp: number;
  hc: number;
  autoconso: number;
  grid_hp?: number;
  grid_hc?: number;
}): {
  hp: number;
  hc: number;
} {
  const conso = p.hp + p.hc;
  if (hasBatteryFigures(p)) {
    const total = conso - p.autoconso - p.battery_to_house + p.battery_from_grid;
    const rest = Math.max(0, total - p.grid_hp - p.grid_hc);
    const hpShare = conso > 0 ? p.hp / conso : 0;
    return {
      hp: p.grid_hp + rest * hpShare,
      hc: p.grid_hc + (conso > 0 ? rest * (1 - hpShare) : 0),
    };
  }
  if (conso > 0 && p.autoconso > 0) {
    return {
      hp: Math.max(0, p.hp - p.autoconso * (p.hp / conso)),
      hc: Math.max(0, p.hc - p.autoconso * (p.hc / conso)),
    };
  }
  return { hp: p.hp, hc: p.hc };
}

// The figures of one Consumption bar, apart from the chart so they can be
// tested without Recharts.

import { gridSide, hasBatteryFigures } from "../../../../src/shared/grid-side";
import type { EnergyPoint } from "../../types";

/** What the points of one bar add up to, in Wh and €. */
export interface BarTotals {
  hp: number;
  hc: number;
  auto: number;
  costHp: number;
  costHc: number;
  /** Spec 258: bought from the grid, per tariff. */
  importHp: number;
  importHc: number;
  /** Spec 258: null as long as no point has a home battery's figures. */
  battery: { toHouse: number; fromGrid: number } | null;
}

export interface BarFigures {
  /** The two stacked parts of the bar, kWh: their sum is what the house used. */
  hp: number;
  hc: number;
  /** Drawn over the stack from its base: the sun, then the battery, kWh. */
  autoconso: number;
  battery: number;
  /** What the house took from the grid, per tariff, kWh. */
  gridHp: number;
  gridHc: number;
  cost_hp: number; // € (spec 123)
  cost_hc: number; // € (spec 123)
}

export function emptyBar(): BarTotals {
  return { hp: 0, hc: 0, auto: 0, costHp: 0, costHc: 0, importHp: 0, importHc: 0, battery: null };
}

/**
 * Spec 258: with a home battery in the period, the € of a bar are those of the
 * import, so the bars add up to the bill. The price of what the house used
 * would leave out a night charge, and would count an evening that the battery
 * fed for free. Without a battery the points are returned as they are.
 */
export function pricedPoints(points: EnergyPoint[]): EnergyPoint[] {
  if (!points.some(hasBatteryFigures)) return points;
  return points.map((p) => {
    if (hasBatteryFigures(p)) {
      return { ...p, cost_hp: p.cost_grid_hp ?? 0, cost_hc: p.cost_grid_hc ?? 0 };
    }
    // A point from before the battery: each tariff less the sun's part.
    const grid = gridSide(p);
    return {
      ...p,
      cost_hp: p.hp > 0 ? (p.cost_hp * grid.hp) / p.hp : 0,
      cost_hc: p.hc > 0 ? (p.cost_hc * grid.hc) / p.hc : 0,
    };
  });
}

export function addPoint(bar: BarTotals, p: EnergyPoint): void {
  const grid = gridSide(p);
  bar.hp += p.hp;
  bar.hc += p.hc;
  bar.auto += p.autoconso;
  bar.importHp += grid.hp;
  bar.importHc += grid.hc;
  bar.costHp += p.cost_hp ?? 0;
  bar.costHc += p.cost_hc ?? 0;
  if (hasBatteryFigures(p)) {
    bar.battery ??= { toHouse: 0, fromGrid: 0 };
    bar.battery.toHouse += p.battery_to_house ?? 0;
    bar.battery.fromGrid += p.battery_from_grid ?? 0;
  }
}

export function barFigures(b: BarTotals): BarFigures {
  const hp = b.hp / 1000;
  const hc = b.hc / 1000;
  const used = hp + hc;
  const autoconso = Math.min(b.auto / 1000, used);
  const cost = { cost_hp: b.costHp, cost_hc: b.costHc };
  if (!b.battery) {
    // The API totals' rule (computeTotals): the sun is taken from each tariff
    // in proportion, so that peak + off-peak + sun = the height of the bar.
    const share = used > 0 ? autoconso / used : 0;
    const gridHp = Math.max(0, hp - hp * share);
    const gridHc = Math.max(0, hc - hc * share);
    return { hp, hc, autoconso, battery: 0, gridHp, gridHc, ...cost };
  }
  // Spec 258: the import is measured per tariff. In proportion, an evening on
  // the battery would leave peak hours in the bar that nobody bought. The part
  // that charged the battery is not the house's; its tariff is not stored, and
  // a battery is charged from the grid at off-peak hours, so it is taken there
  // first.
  const battery = Math.min(b.battery.toHouse / 1000, used - autoconso);
  const fromGrid = used - autoconso - battery;
  const boughtHc = Math.max(0, b.importHc - b.battery.fromGrid);
  const boughtHp = Math.max(0, b.importHp - Math.max(0, b.battery.fromGrid - b.importHc));
  const bought = boughtHp + boughtHc;
  const hcShare = bought > 0 ? boughtHc / bought : used > 0 ? hc / used : 0;
  const gridHc = fromGrid * hcShare;
  const gridHp = fromGrid - gridHc;
  // The stack is redrawn around it: sun and battery cover its base, so they
  // belong to the lower part, and what shows above them is what was bought.
  return { hp: gridHp, hc: used - gridHp, autoconso, battery, gridHp, gridHc, ...cost };
}

// The figures of one Consumption bar, apart from the chart so they can be
// tested without Recharts.

import { gridSide, hasBatteryFigures } from "../../../../src/shared/grid-side";
import type { EnergyPoint } from "../../types";
import { houseImport } from "./battery-figures";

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
  /** Spec 258: what the battery gave, and what was bought to charge it, per
   *  tariff. Null as long as no point has a home battery's figures. */
  battery: { toHouse: number; fromGridHp: number; fromGridHc: number } | null;
}

export interface BarFigures {
  /** What the house used, per tariff, kWh: their sum is the height of the bar. */
  hp: number;
  hc: number;
  /** From the base of the bar: the sun, then the battery, kWh. */
  autoconso: number;
  battery: number;
  /** What the house took from the grid, per tariff, kWh: the import less what
   *  charged the battery. */
  houseFromGridHp: number;
  houseFromGridHc: number;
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
    bar.battery ??= { toHouse: 0, fromGridHp: 0, fromGridHc: 0 };
    bar.battery.toHouse += p.battery_to_house ?? 0;
    bar.battery.fromGridHp += p.battery_from_grid_hp ?? 0;
    bar.battery.fromGridHc += p.battery_from_grid_hc ?? 0;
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
    const houseFromGridHp = Math.max(0, hp - hp * share);
    const houseFromGridHc = Math.max(0, hc - hc * share);
    return { hp, hc, autoconso, battery: 0, houseFromGridHp, houseFromGridHc, ...cost };
  }
  // Spec 258: the import is measured per tariff. In proportion, an evening on
  // the battery would leave peak hours in the bar that nobody bought. The part
  // that charged the battery is not the house's: it leaves its own tariff.
  const battery = Math.min(b.battery.toHouse / 1000, used - autoconso);
  const fromGrid = used - autoconso - battery;
  const boughtHp = houseImport(b.importHp, b.battery.fromGridHp);
  const boughtHc = houseImport(b.importHc, b.battery.fromGridHc);
  const bought = boughtHp + boughtHc;
  const houseFromGridHc = bought > 0 ? (fromGrid * boughtHc) / bought : 0;
  const houseFromGridHp = fromGrid - houseFromGridHc;
  return { hp, hc, autoconso, battery, houseFromGridHp, houseFromGridHc, ...cost };
}

export interface StackPart {
  /** Which source it is: also its colour. */
  key: "autoconso" | "battery" | "hc" | "hp";
  /** Height, and distance from the base to its top, px. */
  height: number;
  top: number;
  /** Nothing drawn is above it: it takes the round corners. */
  last: boolean;
}

/** Under this a part is not drawn, and what is below it reaches the top. */
export const MIN_PART_PX = 0.5;

/**
 * Spec 258: the bar of a house with a battery, base first, `stackPx` tall. Each
 * part has its own place, none is drawn over another: the colour of a covered
 * one would show around the round corners.
 */
export function stackParts(d: BarFigures, stackPx: number): StackPart[] {
  const used = d.hp + d.hc;
  if (used <= 0 || stackPx <= 0) return [];
  const drawn = (
    [
      ["autoconso", d.autoconso],
      ["battery", d.battery],
      ["hc", d.houseFromGridHc],
      ["hp", d.houseFromGridHp],
    ] as const
  )
    .map(([key, kwh]) => ({ key, height: (stackPx * kwh) / used }))
    .filter((p) => p.height >= MIN_PART_PX);
  let base = 0;
  return drawn.map((p, i) => {
    const last = i === drawn.length - 1;
    // The last one closes the bar, whatever was too thin to draw.
    const height = last ? stackPx - base : p.height;
    base += height;
    return { key: p.key, height, top: base, last };
  });
}

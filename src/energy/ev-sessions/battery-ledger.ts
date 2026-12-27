/**
 * Spec 258, FR7: what the house took from the grid and from the home battery
 * over time, for the EV sessions of a home with a battery.
 *
 * Pure. Minute by minute, the grid, the sun and the battery go through
 * `splitHomeFlows`, the one place that shares energy: the import that charges
 * the battery leaves `gridToHouse`, and what the battery gives is
 * `batteryToHouse`. The tracker then serves the car last, from the grid first,
 * then the battery, then the sun.
 *
 * The battery's energy comes from `HomeBatteryIntegrator`, by minute: it stops
 * giving any once the battery's reading is no longer fresh. In such a minute
 * the battery is unknown, but not what the car drew. What neither the grid nor
 * the sun can explain came from the battery: counting it as sun would show sun
 * at night, counting it as grid would bill energy nobody bought.
 */

import { splitHomeFlows } from "../../shared/home-flows.js";
import { BUCKET_MS, DeltaLedger } from "./house-grid.js";

const minuteOf = (ms: number): number => Math.floor(ms / BUCKET_MS) * BUCKET_MS;

export interface HouseShare {
  gridWh: number;
  batteryWh: number;
}

export class BatteryLedger {
  private readonly grid = new DeltaLedger();
  private readonly solar = new DeltaLedger();
  /** Signed Wh by minute (epoch ms), positive while charging. */
  private readonly battery = new Map<number, number>();
  private sinceMs: number | null = null;

  /** The home has a battery from this moment on; null when it has none. */
  setBatterySince(atMs: number | null): void {
    this.sinceMs = atMs;
  }

  gridTick(atMs: number, signedWh: number): void {
    this.grid.tick(atMs, signedWh);
  }

  solarTick(atMs: number, wh: number): void {
    this.solar.tick(atMs, wh);
  }

  /** The battery's energy in one minute (its start), positive while charging. */
  batteryMinute(minuteMs: number, signedWh: number): void {
    const minute = minuteOf(minuteMs);
    this.battery.set(minute, (this.battery.get(minute) ?? 0) + signedWh);
  }

  /** Whether the home had a battery at some point of [fromMs, toMs). */
  concerns(fromMs: number, toMs: number): boolean {
    if (this.sinceMs !== null && this.sinceMs < toMs) return true;
    for (let b = minuteOf(fromMs); b < toMs; b += BUCKET_MS) if (this.battery.has(b)) return true;
    return false;
  }

  /**
   * What the house took over [fromMs, toMs). `drawnWh` says what the cars drew
   * over a span: it is what a minute without a battery reading is read from.
   */
  takenBetween(
    fromMs: number,
    toMs: number,
    drawnWh: (fromMs: number, toMs: number) => number,
  ): HouseShare {
    const taken: HouseShare = { gridWh: 0, batteryWh: 0 };
    for (let b = minuteOf(fromMs); b < toMs; b += BUCKET_MS) {
      const from = Math.max(fromMs, b);
      const to = Math.min(toMs, b + BUCKET_MS);
      if (to <= from) continue;
      const grid = this.grid.sumBetween(from, to).wh;
      const solar = this.solar.sumBetween(from, to).wh;
      const read = this.battery.get(b);
      let battery = 0;
      if (read !== undefined) battery = (read * (to - from)) / BUCKET_MS;
      else if (this.sinceMs !== null && this.sinceMs <= b) {
        battery = Math.min(0, grid + solar - drawnWh(from, to));
      }
      const flows = splitHomeFlows({ grid, solar, battery });
      taken.gridWh += flows.gridToHouse;
      taken.batteryWh += flows.batteryToHouse;
    }
    return taken;
  }

  prune(beforeMs: number): void {
    this.grid.prune(beforeMs);
    this.solar.prune(beforeMs);
    for (const key of this.battery.keys()) {
      if (key + BUCKET_MS <= beforeMs) this.battery.delete(key);
    }
  }
}

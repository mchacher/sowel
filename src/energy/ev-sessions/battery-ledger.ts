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
 * The battery's energy comes from `HomeBatteryIntegrator`, by minute, with how
 * much of the minute it measured: it gives none once the battery's reading is
 * no longer fresh. The battery is then unknown, but not what the car drew. What
 * neither the grid nor the sun can explain came from the battery: counting it
 * as sun would show sun at night, counting it as grid would bill energy nobody
 * bought.
 */

import { splitHomeFlows } from "../../shared/home-flows.js";
import { BUCKET_MS, DeltaLedger } from "./house-grid.js";

/** A minute measured to within this is a whole one. */
const COVER_SLACK_MS = 1000;

const minuteOf = (ms: number): number => Math.floor(ms / BUCKET_MS) * BUCKET_MS;

type DrawnWh = (fromMs: number, toMs: number) => number;

export interface HouseShare {
  gridWh: number;
  batteryWh: number;
}

/** A stretch of time during which the home had a battery. */
interface Period {
  fromMs: number;
  /** Infinity while it still has one. */
  toMs: number;
}

export class BatteryLedger {
  private readonly grid = new DeltaLedger();
  /** One per meter: each delta covers the time since that meter's previous one. */
  private readonly solar = new Map<string, DeltaLedger>();
  /** By minute (epoch ms): signed Wh, positive while charging, and the time measured. */
  private readonly battery = new Map<number, { wh: number; coveredMs: number }>();
  /** Ended ones are kept until pruned: their last windows are priced later. */
  private periods: Period[] = [];

  /** The home has a battery from this moment on. */
  batteryAdded(atMs: number): void {
    this.periods.push({ fromMs: atMs, toMs: Infinity });
  }

  batteryRemoved(atMs: number): void {
    const last = this.periods.at(-1);
    if (last?.toMs === Infinity) last.toMs = atMs;
  }

  gridTick(atMs: number, signedWh: number): void {
    this.grid.tick(atMs, signedWh);
  }

  solarTick(meterId: string, atMs: number, wh: number): void {
    const meter = this.solar.get(meterId) ?? new DeltaLedger();
    this.solar.set(meterId, meter);
    meter.tick(atMs, wh);
  }

  /**
   * The battery's energy in one minute (its start), positive while charging.
   * `coveredMs` adds up: give it once per measure.
   */
  batteryMinute(minuteMs: number, signedWh: number, coveredMs: number): void {
    const minute = minuteOf(minuteMs);
    const known = this.battery.get(minute) ?? { wh: 0, coveredMs: 0 };
    this.battery.set(minute, {
      wh: known.wh + signedWh,
      coveredMs: known.coveredMs + coveredMs,
    });
  }

  /** Whether the home had a battery at some point of [fromMs, toMs). */
  concerns(fromMs: number, toMs: number): boolean {
    if (this.periodsWithin(fromMs, toMs).length > 0) return true;
    for (let b = minuteOf(fromMs); b < toMs; b += BUCKET_MS) if (this.battery.has(b)) return true;
    return false;
  }

  /**
   * What the house took over [fromMs, toMs). `drawnWh` says what the cars drew
   * over a span: a minute the battery did not fully report is read from it.
   */
  takenBetween(fromMs: number, toMs: number, drawnWh: DrawnWh): HouseShare {
    const taken: HouseShare = { gridWh: 0, batteryWh: 0 };
    for (let b = minuteOf(fromMs); b < toMs; b += BUCKET_MS) {
      const from = Math.max(fromMs, b);
      const to = Math.min(toMs, b + BUCKET_MS);
      if (to <= from) continue;
      const known = this.battery.get(b);
      let battery = ((known?.wh ?? 0) * (to - from)) / BUCKET_MS;
      const dueMs = this.periodsWithin(b, b + BUCKET_MS).reduce(
        (ms, p) => ms + p.toMs - p.fromMs,
        0,
      );
      if (dueMs - (known?.coveredMs ?? 0) > COVER_SLACK_MS) {
        battery = Math.min(battery, this.unexplained(from, to, drawnWh));
      }
      const grid = this.grid.sumBetween(from, to).wh;
      const flows = splitHomeFlows({ grid, solar: this.solarBetween(from, to), battery });
      taken.gridWh += flows.gridToHouse;
      taken.batteryWh += flows.batteryToHouse;
    }
    return taken;
  }

  /** What the cars drew beyond the grid and the sun while there was a battery (Wh, 0 or less). */
  private unexplained(fromMs: number, toMs: number, drawnWh: DrawnWh): number {
    let wh = 0;
    for (const p of this.periodsWithin(fromMs, toMs)) {
      const brought =
        this.grid.sumBetween(p.fromMs, p.toMs).wh + this.solarBetween(p.fromMs, p.toMs);
      wh += Math.min(0, brought - drawnWh(p.fromMs, p.toMs));
    }
    return wh;
  }

  private solarBetween(fromMs: number, toMs: number): number {
    let wh = 0;
    for (const meter of this.solar.values()) wh += meter.sumBetween(fromMs, toMs).wh;
    return wh;
  }

  private periodsWithin(fromMs: number, toMs: number): Period[] {
    return this.periods
      .map((p) => ({ fromMs: Math.max(p.fromMs, fromMs), toMs: Math.min(p.toMs, toMs) }))
      .filter((p) => p.toMs > p.fromMs);
  }

  prune(beforeMs: number): void {
    this.grid.prune(beforeMs);
    for (const meter of this.solar.values()) meter.prune(beforeMs);
    for (const key of this.battery.keys()) {
      if (key + BUCKET_MS <= beforeMs) this.battery.delete(key);
    }
    this.periods = this.periods.filter((p) => p.toMs > beforeMs);
  }

  /** Buckets held (tests: the ledger must not grow without sessions). */
  get size(): number {
    let n = this.grid.size + this.battery.size + this.periods.length;
    for (const meter of this.solar.values()) n += meter.size;
    return n;
  }
}

import type { Logger } from "../core/logger.js";
import type { EventBus } from "../core/event-bus.js";
import type { EquipmentManager } from "../equipments/equipment-manager.js";
import type { InfluxClient } from "../core/influx-client.js";
import type { TariffClassifier } from "./tariff-classifier.js";
import { Point } from "../core/influx-client.js";
import { countsLocalProduction } from "../equipments/metering.js";
import { GRID_BATTERY_SERIES, HOME_BATTERY_SERIES } from "../shared/home-battery-contract.js";
import { splitHomeFlows } from "../shared/home-flows.js";
import { findHomeBattery, ownsGridSeries } from "./household-inputs.js";

/** How often a bucket left open by a silent stream is swept out (ms). */
const FLUSH_INTERVAL_MS = 60_000;

/** Tariff window of a live per-minute bucket (s). */
const LIVE_WINDOW_S = 60;

/** Tariff window of a plugin-supplied aligned historical window (s). */
const ALIGNED_WINDOW_S = 1800;

/**
 * Spec 258: with a battery, a minute closes this long after its end. The
 * battery's delta lands up to 40 s late, and must count in its own minute.
 */
export const BATTERY_CLOSE_DELAY_S = 60;

/**
 * Spec 258: how far back a minute takes the sun and the battery of the minutes
 * the grid meter skipped (a cloud meter polled every 5 or 10 minutes).
 */
const CARRY_MAX_S = 1800;

/** Battery minutes kept for an aligned window that arrives late (s). */
const BATTERY_KEEP_S = 48 * 3600;

type EnergyRole = "grid" | "solar" | "local" | "battery";

const INPUT_ALIASES: ReadonlySet<string> = new Set([
  "energy",
  "production",
  HOME_BATTERY_SERIES.charged,
  HOME_BATTERY_SERIES.discharged,
]);

/**
 * One minute of paired Grid + Solar energy, accumulated.
 *
 * The minute is both the aggregation window and the pairing window: ticks
 * that land in the same minute belong to the same physical window whatever
 * the meter's reporting cadence. `hasGrid` / `hasSolar` record which sides
 * reported: a minute with a grid tick is always written (a missing solar
 * tick means autoconso = 0, i.e. pure grid import), while a solar-only
 * minute is dropped — injection is undefined without the grid side.
 */
interface MinuteBucket {
  /** Epoch-second of the minute start these deltas belong to. */
  minuteS: number;
  gridWh: number;
  solarWh: number;
  /** Spec 195 — production of submeters with a panel wired behind them. */
  localWh: number;
  hasGrid: boolean;
  hasSolar: boolean;
  /**
   * Window length handed to the TariffClassifier, in seconds. A live stream
   * accumulates one minute; a plugin posting aligned historical windows
   * (Netatmo / Legrand, `sourceTimestamp` set) already covers 30 minutes, and
   * classifying it as one minute would mis-prorate a tariff transition.
   */
  windowS: number;
  /** The grid side is a plugin's aligned window, not a live minute. */
  aligned: boolean;
  /** Spec 258: a tick landed here while the home had a battery. */
  battery: boolean;
  /** When the last tick landed (epoch s): windows of one poll come together. */
  lastTickS: number;
}

/**
 * Self-consumption + household-energy normaliser.
 *
 * Inputs (signed energy deltas, Wh, per minute):
 *   gridΔ  = main_energy_meter `energy`        (positive = imported, negative = exported)
 *   solarΔ = energy_production_meter `energy`  (≥ 0 in normal operation)
 *          + `production` of every submeter flagged `localProduction` (spec 195:
 *            a panel wired behind the pool meter, which the production meter
 *            never sees but the grid meter does)
 *
 * Both are ADDITIVE deltas: a meter may emit one tick a minute (Shelly EM)
 * or thirty (Tuya PJ-1203A, where a single tick in the burst carries the
 * 10 Wh counter jump and the rest are 0). So a minute of ticks is summed,
 * not sampled — sampling one pair per minute is what used to pin
 * `autoconso` / `injection` to 0 on burst-reporting meters and leave the
 * Production chart empty.
 *
 * The plugin emits the raw signed grid delta on the main_energy_meter,
 * which the HistoryWriter writes to Influx and uses to classify HP/HC.
 * That representation is internally consistent (grid imports only) but
 * does not match the legacy Netatmo semantic the consumption chart was
 * designed against:
 *
 *     legacy: hp + hc = TOTAL HOUSEHOLD consumption (grid + solar)
 *             autoconso ⊂ hp + hc (the share covered by solar)
 *
 * With Shelly delivering raw counters, the household total has to be
 * recomposed from `max(0, gridΔ) + autoconsoΔ`. This writer does it, and
 * it is the SOLE writer of the grid meter's `energy` / `energy_hp` /
 * `energy_hc` series whenever an energy_production_meter is configured:
 * the HistoryWriter skips those three aliases for the main_energy_meter
 * in that case (see HistoryWriter.refreshCache). One authority per
 * series — no upsert over another writer's points, no dependency on
 * subscription order or on both writers closing their minute on the same
 * trigger.
 *
 * Outputs per accumulated minute, all timestamped at the minute start.
 * Every minute that saw a grid tick is written — a missing solar tick
 * just means autoconso = 0 (pure grid import), so the household series
 * has no holes:
 *   On the production_meter:
 *     - autoconso = max(0, solarΔ - injection)   (solar consumed in-house)
 *     - injection = max(0, -gridΔ)               (excess solar pushed to grid)
 *   On the main_energy_meter:
 *     - energy    = household                    (grid emits the signed delta)
 *     - energy_hp = TariffClassifier(household).hp
 *     - energy_hc = TariffClassifier(household).hc
 *
 * Properties:
 *   - autoconso + injection ≤ solarΔ (when the solar side reported)
 *   - household = max(0, gridΔ) + autoconso = max(0, gridΔ) + max(0, solarΔ - max(0, -gridΔ))
 *
 * Discovery: equipment ids are resolved by `type` on every relevant event,
 * so users can add/remove the meters at runtime without restarting Sowel.
 *
 * Solo Grid (no production_meter): the writer is inert and the
 * HistoryWriter writes the grid `energy` / hp / hc as before — that's the
 * right answer when there's no solar to overlay.
 *
 * With a home battery (spec 258) the battery is a third input, the shares come
 * from `splitHomeFlows`, and the writer also runs without a production meter.
 * It then adds, on the grid meter, `grid_hp` / `grid_hc` (what was bought) and
 * the battery's two shares, by tariff as well. A minute closes 60 s after its end.
 */
export class SelfConsumptionWriter {
  private readonly logger: Logger;
  private readonly eventBus: EventBus;
  private readonly equipmentManager: EquipmentManager;
  private readonly influxClient: InfluxClient;
  private readonly tariffClassifier: TariffClassifier;

  /**
   * The minutes being accumulated, by start. One at most without a battery;
   * with one, the minutes waiting for the battery's delta are here too.
   */
  private readonly open = new Map<number, MinuteBucket>();

  /** Spec 258: the enabled home battery, and whether the grid series are ours. */
  private batteryId: string | null = null;
  private ownsGrid = false;

  /** Spec 258: signed battery energy (Wh, positive charging) by minute. */
  private readonly batteryWh = new Map<number, number>();

  /** Spec 258: sun of the minutes closed without a grid tick, with a battery. */
  private carriedSolar: { minuteS: number; wh: number }[] = [];

  /**
   * Spec 195 — local production of minutes that closed without a grid tick.
   * The integrator flushes once a minute on its own clock, so its delta can
   * land in a minute the grid meter skipped. Unlike the production meter's
   * solar-only minutes, which stay dropped, it is carried into the next minute
   * that is written: the grid meter did see that energy, just not then.
   */
  private carriedLocalWh = 0;

  private unsubscribe: (() => void) | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    eventBus: EventBus,
    equipmentManager: EquipmentManager,
    influxClient: InfluxClient,
    tariffClassifier: TariffClassifier,
    logger: Logger,
  ) {
    this.eventBus = eventBus;
    this.equipmentManager = equipmentManager;
    this.influxClient = influxClient;
    this.tariffClassifier = tariffClassifier;
    this.logger = logger.child({ module: "self-consumption-writer" });
  }

  init(): void {
    this.refreshHome();
    this.unsubscribe = this.eventBus.on((event) => {
      try {
        if (
          event.type === "equipment.created" ||
          event.type === "equipment.updated" ||
          event.type === "equipment.removed"
        ) {
          this.refreshHome();
          return;
        }
        if (event.type !== "equipment.data.changed") return;
        if (!INPUT_ALIASES.has(event.alias)) return;
        if (typeof event.value !== "number") return;

        const role = this.resolveEquipmentRole(event.equipmentId, event.alias, event.derived);
        if (!role) return;
        if (role === "battery") {
          this.addBattery(
            event.alias === HOME_BATTERY_SERIES.charged ? event.value : -event.value,
            event.sourceTimestamp ?? Math.floor(Date.now() / 1000),
          );
          return;
        }

        this.accumulate(
          role,
          event.value,
          event.sourceTimestamp ?? Math.floor(Date.now() / 1000),
          event.sourceTimestamp !== undefined,
        );
      } catch (err) {
        this.logger.error({ err }, "Error in self-consumption writer event handler");
      }
    });

    // A minute only closes when a tick from the next one arrives. If the
    // stream goes quiet (device offline, integration restart) the last minute
    // would sit in memory forever — sweep it out on its own.
    this.flushTimer = setInterval(() => {
      try {
        this.flushPending();
      } catch (err) {
        this.logger.error({ err }, "Error flushing self-consumption bucket");
      }
    }, FLUSH_INTERVAL_MS);
    this.flushTimer.unref?.();

    this.logger.info({}, "Self-consumption writer initialized");
  }

  destroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    this.flushPending(true);
  }

  /**
   * Write out the accumulated minute once it has elapsed.
   *
   * Also the shutdown / test hook: `force` flushes the still-open minute.
   */
  flushPending(force = false): void {
    const nowS = Math.floor(Date.now() / 1000);
    const currentMinuteS = Math.floor(nowS / 60) * 60;
    this.closeWhere(
      (b) => force || (this.batteryId ? isSettled(b, nowS) : b.minuteS < currentMinuteS),
    );
  }

  /** Write and forget the open minutes that `closes` picks, oldest first. */
  private closeWhere(closes: (bucket: MinuteBucket) => boolean): void {
    const closed = [...this.open.values()].filter(closes).sort((a, b) => a.minuteS - b.minuteS);
    for (const bucket of closed) {
      this.open.delete(bucket.minuteS);
      this.writeBucket(bucket);
    }
  }

  /**
   * Spec 258: look for the battery again. When the grid series go back to the
   * HistoryWriter, it writes the current minute: ours are the ones before.
   */
  private refreshHome(): void {
    const equipments = this.equipmentManager.getAll();
    const owns = ownsGridSeries(equipments);
    if (this.ownsGrid && !owns) {
      const currentMinuteS = Math.floor(Date.now() / 60_000) * 60;
      // Without a battery nothing is closed early: a late tick may still come.
      this.closeWhere((b) => b.battery && b.minuteS < currentMinuteS);
    }
    this.ownsGrid = owns;
    this.batteryId = findHomeBattery(equipments)?.id ?? null;
  }

  /**
   * Resolve the role of an equipmentId by querying the EquipmentManager
   * fresh each time. Cheaper than maintaining a cache that has to track
   * `equipment.created/updated/removed` and the type-change edge case.
   */
  private resolveEquipmentRole(
    equipmentId: string,
    alias: string,
    derived: boolean | undefined,
  ): EnergyRole | null {
    // Spec 258: the integrator's alone, never a counter that a plugin happens to
    // call the same. The cached id, not a lookup: a battery just removed or
    // disabled still gives its last minute.
    if (alias === HOME_BATTERY_SERIES.charged || alias === HOME_BATTERY_SERIES.discharged) {
      return derived && equipmentId === this.batteryId ? "battery" : null;
    }
    const eq = this.equipmentManager.getById(equipmentId);
    if (!eq?.enabled) return null;
    // Spec 195 — a submeter's local production is solar the production meter
    // never saw. Its `energy` is the submeter's consumption and stays out.
    // Power-derived only: that is where the integrator writes `production`,
    // so a device binding that happens to carry the name is never read here.
    if (alias === "production") {
      return countsLocalProduction(eq, this.equipmentManager.getDataBindingsWithValues(equipmentId))
        ? "local"
        : null;
    }
    if (eq.type === "main_energy_meter") return "grid";
    if (eq.type === "energy_production_meter") return "solar";
    return null;
  }

  /** Spec 258: note a battery delta in the minute it is stamped with. */
  private addBattery(signedWh: number, t: number): void {
    const minuteS = Math.floor(t / 60) * 60;
    this.batteryWh.set(minuteS, (this.batteryWh.get(minuteS) ?? 0) + signedWh);
    for (const key of this.batteryWh.keys()) {
      if (key < minuteS - BATTERY_KEEP_S) this.batteryWh.delete(key);
    }
  }

  /** Fold one tick into its minute, closing the ones it ends first. */
  private accumulate(
    role: "grid" | "solar" | "local",
    value: number,
    t: number,
    aligned: boolean,
  ): void {
    const minuteS = Math.floor(t / 60) * 60;
    const windowS = aligned ? ALIGNED_WINDOW_S : LIVE_WINDOW_S;
    const nowS = Math.floor(Date.now() / 1000);

    let bucket: MinuteBucket | undefined;
    if (this.batteryId) {
      this.closeWhere((b) => isSettled(b, nowS));
      bucket = this.open.get(minuteS);
    } else {
      this.closeWhere((b) => b.minuteS < minuteS);
      // A tick for an already-closed minute (out-of-order source timestamps)
      // folds into the open one: misattributing a few Wh across a minute
      // boundary beats dropping them.
      bucket = [...this.open.values()].at(-1);
    }
    if (!bucket) {
      bucket = {
        minuteS,
        gridWh: 0,
        solarWh: 0,
        localWh: 0,
        hasGrid: false,
        hasSolar: false,
        windowS,
        aligned: false,
        battery: false,
        lastTickS: nowS,
      };
      this.open.set(minuteS, bucket);
    }
    if (this.batteryId) bucket.battery = true;
    bucket.lastTickS = nowS;

    if (role === "local") {
      bucket.localWh += value;
    } else if (role === "grid") {
      bucket.gridWh += value;
      bucket.hasGrid = true;
      // HP/HC is classified on the household total, whose window is the grid
      // side's: it is the meter that says how much time this bucket covers.
      bucket.windowS = windowS;
      bucket.aligned = aligned;
    } else {
      bucket.solarWh += value;
      bucket.hasSolar = true;
      if (!bucket.hasGrid) bucket.aligned = aligned;
    }
  }

  /** Derive autoconso / injection / household from a closed minute and write them. */
  private writeBucket(bucket: MinuteBucket): void {
    // As sole writer of the grid series we must cover every minute the grid
    // reported: no solar tick simply means autoconso = 0 (pure import).
    // A solar-only minute stays undefined — injection needs the grid side —
    // so it is dropped rather than guessed.
    if (!bucket.hasGrid) {
      this.carriedLocalWh += bucket.localWh;
      // Spec 258: the next grid delta covers this minute, and the battery's
      // energy is carried to it. The sun must follow, or they no longer match.
      if (bucket.battery && !bucket.aligned && bucket.solarWh !== 0) {
        const { minuteS, solarWh: wh } = bucket;
        const recent = this.carriedSolar.filter((c) => c.minuteS >= minuteS - CARRY_MAX_S);
        this.carriedSolar = [...recent, { minuteS, wh }];
      }
      this.logger.debug(
        { minuteS: bucket.minuteS, hasSolar: bucket.hasSolar },
        "Energy minute without grid tick — no self-consumption split written",
      );
      return;
    }

    const localWh = this.carriedLocalWh + bucket.localWh;
    this.carriedLocalWh = 0;
    // Without a production meter the sun has no series to be stored in, so it
    // stays unknown, as it is without a battery.
    const solar = this.findProductionEquipment()
      ? bucket.solarWh + localWh + this.takeCarriedSolar(bucket)
      : 0;
    const flows = splitHomeFlows({ grid: bucket.gridWh, solar, battery: this.takeBattery(bucket) });

    this.writePoints({
      autoconso: flows.solarToHouse,
      injection: flows.solarToGrid + flows.batteryToGrid,
      household: flows.house,
      withBattery: bucket.battery
        ? {
            bought: Math.max(0, bucket.gridWh),
            toHouse: flows.batteryToHouse,
            fromGrid: flows.gridToBattery,
          }
        : null,
      sourceTimestamp: bucket.minuteS,
      windowS: bucket.windowS,
    });
  }

  /** Spec 258: the sun of the skipped minutes this live minute's delta covers. */
  private takeCarriedSolar(bucket: MinuteBucket): number {
    if (bucket.aligned || this.carriedSolar.length === 0) return 0;
    const carried = this.carriedSolar.filter((c) => c.minuteS >= bucket.minuteS - CARRY_MAX_S);
    this.carriedSolar = [];
    return carried.reduce((sum, c) => sum + c.wh, 0);
  }

  /**
   * Spec 258: the battery's energy over what this bucket covers. An aligned
   * window sums its own minutes. A live minute also takes the ones the grid
   * meter skipped, and each is taken once.
   */
  private takeBattery(bucket: MinuteBucket): number {
    if (!bucket.battery) return 0;
    const { minuteS, aligned } = bucket;
    const fromS = aligned ? minuteS : minuteS - CARRY_MAX_S;
    const lastS = aligned ? minuteS + ALIGNED_WINDOW_S - 60 : minuteS;
    let sum = 0;
    for (const [at, wh] of this.batteryWh) {
      if (at > lastS) continue;
      if (at >= fromS) sum += wh;
      if (!aligned) this.batteryWh.delete(at);
    }
    return sum;
  }

  private writePoints(args: {
    autoconso: number;
    injection: number;
    household: number;
    withBattery: { bought: number; toHouse: number; fromGrid: number } | null;
    sourceTimestamp: number;
    windowS: number;
  }): void {
    if (!this.influxClient.isConnected()) return;

    const prodEquipment = this.findProductionEquipment();
    const gridEquipment = this.findGridEquipment();
    if (!prodEquipment && !this.ownsGrid) return;

    const { autoconso, injection, household, withBattery, sourceTimestamp, windowS } = args;

    // Production-side aliases (autoconso, injection) — new points.
    if (prodEquipment) {
      for (const [alias, value] of [
        ["autoconso", autoconso],
        ["injection", injection],
      ] as const) {
        this.writeEquipmentDataPoint({
          equipmentId: prodEquipment.id,
          zoneId: prodEquipment.zoneId,
          alias,
          value,
          sourceTimestamp,
        });
      }
    }

    // Grid-side series — this writer is their sole author when a production
    // meter or a battery is configured (energy = total house, hp/hc =
    // TariffClassifier(household) over the bucket's real duration).
    if (gridEquipment) {
      const split = this.tariffClassifier.classify(household, sourceTimestamp, windowS);
      const series: [alias: string, value: number][] = [
        ["energy", household],
        ["energy_hp", split.hp],
        ["energy_hc", split.hc],
      ];
      if (withBattery) {
        const byTariff = (wh: number) =>
          this.tariffClassifier.classify(wh, sourceTimestamp, windowS);
        const bought = byTariff(withBattery.bought);
        const toHouse = byTariff(withBattery.toHouse);
        const fromGrid = byTariff(withBattery.fromGrid);
        series.push(
          [GRID_BATTERY_SERIES.importHp, bought.hp],
          [GRID_BATTERY_SERIES.importHc, bought.hc],
          [GRID_BATTERY_SERIES.batteryToHouseHp, toHouse.hp],
          [GRID_BATTERY_SERIES.batteryToHouseHc, toHouse.hc],
          [GRID_BATTERY_SERIES.batteryFromGridHp, fromGrid.hp],
          [GRID_BATTERY_SERIES.batteryFromGridHc, fromGrid.hc],
        );
      }
      for (const [alias, value] of series) {
        this.writeEquipmentDataPoint({
          equipmentId: gridEquipment.id,
          zoneId: gridEquipment.zoneId,
          alias,
          value,
          sourceTimestamp,
        });
      }
    }

    this.logger.trace(
      { autoconso, injection, household, sourceTimestamp },
      "Self-consumption points written",
    );
  }

  private writeEquipmentDataPoint(args: {
    equipmentId: string;
    zoneId: string;
    alias: string;
    value: number;
    sourceTimestamp: number;
  }): void {
    const point = new Point("equipment_data")
      .tag("equipmentId", args.equipmentId)
      .tag("alias", args.alias)
      .tag("category", "energy")
      .tag("zoneId", args.zoneId)
      .tag("type", "number")
      .floatField("value_number", args.value)
      .timestamp(args.sourceTimestamp);
    this.influxClient.writePoint(point);
  }

  private findProductionEquipment(): { id: string; zoneId: string } | null {
    const eq = this.equipmentManager
      .getAll()
      .find((e) => e.type === "energy_production_meter" && e.enabled);
    if (!eq) return null;
    return { id: eq.id, zoneId: eq.zoneId };
  }

  private findGridEquipment(): { id: string; zoneId: string } | null {
    const eq = this.equipmentManager
      .getAll()
      .find((e) => e.type === "main_energy_meter" && e.enabled);
    if (!eq) return null;
    return { id: eq.id, zoneId: eq.zoneId };
  }
}

/**
 * Spec 258: whether a minute can no longer receive anything, in a home with a
 * battery. An aligned window comes long after its end, its grid and its solar
 * side in one poll: it waits for a minute without a tick as well.
 */
function isSettled(bucket: MinuteBucket, nowS: number): boolean {
  const endS = bucket.minuteS + (bucket.aligned ? ALIGNED_WINDOW_S : LIVE_WINDOW_S);
  if (nowS < endS + BATTERY_CLOSE_DELAY_S) return false;
  return !bucket.aligned || nowS - bucket.lastTickS >= BATTERY_CLOSE_DELAY_S;
}

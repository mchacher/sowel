/**
 * Spec 258: a house that behaves like one, for the energy tests.
 *
 * A small physical model (sun, base load, switchable and modulating loads, a
 * battery that reacts) drives the REAL event bus, arbiter, household writer and
 * history writer. The model knows what truly happened, so a test compares it
 * with what Sowel stored and decided.
 *
 * An ideal battery hides mistakes: this one loses energy, reacts late, and
 * holds the grid around -50 to +50 W instead of zero; the meters disagree.
 *
 * Usage: `vi.useFakeTimers()`, `vi.setSystemTime(DAY)`, then
 * `new HomeEnergySim({ advance: (ms) => vi.advanceTimersByTime(ms), … })`.
 * Hours are local, counted from midnight of the simulated day.
 */

import { EventBus } from "../core/event-bus.js";
import type { InfluxClient, Point } from "../core/influx-client.js";
import type { SettingsManager } from "../core/settings-manager.js";
import { BatteryControl } from "../energy/battery-control.js";
import { CapacityArbiter } from "../energy/capacity-arbiter.js";
import { HomeBatteryWatch } from "../energy/home-battery-watch.js";
import { HomeBatteryIntegrator } from "../energy/home-battery-integrator.js";
import { SelfConsumptionWriter } from "../energy/self-consumption-writer.js";
import type { EquipmentManager } from "../equipments/equipment-manager.js";
import { HistoryWriter } from "../history/history-writer.js";
import type { HomeBatteryVerdict } from "../shared/home-battery-contract.js";
import type {
  ArbiterDecision,
  CapacityClaimHandle,
  CapacityModulation,
  EnergyLoadProfile,
  EngineEvent,
  EquipmentType,
  TariffConfig,
} from "../shared/types.js";

export const GRID = "grid";
export const SOLAR = "solar";
export const BATTERY = "battery";

export interface SimBatteryOptions {
  id?: string;
  capacityWh?: number;
  maxChargeW?: number;
  maxDischargeW?: number;
  /** One-way efficiency: 0.95 in, 0.95 out. */
  efficiency?: number;
  /** State of charge at the start, 0 to 1. */
  soc?: number;
  /** Never discharged under this state of charge. */
  reserve?: number;
  /** Seconds before the battery follows a change. */
  reactionS?: number;
  /** The grid wanders by this much around zero while the battery regulates. */
  wanderW?: number;
  /** Forced charge from the grid. */
  gridCharge?: { fromH: number; toH: number; watts: number };
  /** Windows in which the battery reports nothing. */
  silent?: { fromH: number; toH: number }[];
  /** Its device is offline while silent. */
  offlineWhenSilent?: boolean;
  /** Power and level come from two devices, and this one alone is silent. */
  silentPart?: "power" | "level";
  /**
   * Spec 273: it regulates nothing and takes a setpoint, as measured on a real
   * one on 2026-12-30. Use `stepS: 1`: it follows within seconds.
   */
  commanded?: boolean;
  /** W at a local hour its backup socket takes: read on its power, unseen by the grid. */
  backupW?: (hour: number) => number;
  /** Spec 275: it gives its lowest cell, from its true charge and its power. */
  cells?: boolean;
  /** What it says of its true charge (both 0..1): its gauge drifts. */
  gauge?: (soc: number) => number;
  /** Empty, it charges itself from the grid, whatever it is asked. */
  rescue?: { belowSoc: number; toSoc: number; watts: number };
}

/** Lowest cell of an iron phosphate pack at rest, by true charge. */
const CELL_AT_REST = [
  [0, 2.8],
  [0.05, 3.08],
  [0.1, 3.18],
  [0.2, 3.24],
  [0.5, 3.29],
  [0.95, 3.35],
  [1, 3.5],
];
/** V lost at 900 W, as measured by owners. */
const CELL_SAG_V = 0.09;

function lowestCell(soc: number, watts: number): number {
  const i = Math.max(
    1,
    CELL_AT_REST.findIndex(([s]) => s >= soc),
  );
  const [[s0, v0], [s1, v1]] = [CELL_AT_REST[i - 1], CELL_AT_REST[i]];
  const rest = v0 + ((v1 - v0) * (Math.min(1, soc) - s0)) / (s1 - s0);
  return Math.round((rest + (CELL_SAG_V * watts) / 900) * 100) / 100;
}

/** What it says it was asked is late, as on the real one (s). */
const READBACK_S = 3;
/** From rest it starts after 6 s; in motion it follows after 1 s; 900 W take 2 s. */
const START_S = 6;
const FOLLOW_S = 1;
const RAMP_W_PER_S = 450;
/** The plugin's part: an order is worth 60 s, then the battery rests. */
const LEASE_S = 60;

export interface SimLoadOptions {
  id: string;
  type?: EquipmentType;
  watts: number;
  /** What it really draws once on. `watts` by default. */
  drawsW?: number;
  /** No power reading of its own: only its on/off state. */
  unmetered?: boolean;
  profile?: Partial<EnergyLoadProfile>;
  /** Energy it asks for, then it stops claiming. Infinite by default. */
  needWh?: number;
  wants?: (hour: number) => boolean;
  /** Seconds it keeps drawing after it is told to stop. */
  inertiaS?: number;
  modulation?: CapacityModulation;
  toleratedImportW?: number;
}

export interface SimMeterOptions {
  cadenceS?: number;
  offsetS?: number;
  /** Seconds between what it measured and its arrival (the main meters only). */
  lateS?: number;
  /** What it reads for 1 W. */
  gain?: number;
  /** Reports only when the value moved. */
  onChange?: boolean;
  /** Windows in which it repeats its last power: the maker's cloud is down. */
  frozen?: { fromH: number; toH: number }[];
  /** Windows in which it reports nothing. */
  silent?: { fromH: number; toH: number }[];
}

export interface HomeEnergySimOptions {
  advance: (ms: number) => void;
  /** W at a local hour. Omit for a house without panels. */
  solarW?: (hour: number) => number;
  baseW?: (hour: number) => number;
  loads?: SimLoadOptions[];
  /** W a car draws at a local hour, by metered charger. The arbiter ignores them. */
  cars?: Record<string, (hour: number) => number>;
  battery?: SimBatteryOptions;
  /** Arbiter priority; the loads in order by default. */
  priority?: string[];
  settings?: Record<string, string>;
  tariff?: TariffConfig;
  subscribedKva?: number;
  meters?: { grid?: SimMeterOptions; solar?: SimMeterOptions; battery?: SimMeterOptions };
  /** Model step (s). Must divide the cadences. */
  stepS?: number;
}

/** True energy (Wh) of one minute or of a whole run. */
export interface TrueFlows {
  house: number;
  imported: number;
  exported: number;
  solar: number;
  charged: number;
  discharged: number;
  solarToHouse: number;
  batteryToHouse: number;
  gridToBattery: number;
  /** The cars, served last: from the grid, then the battery, then the sun. */
  carFromGrid: number;
  carFromBattery: number;
  carFromSun: number;
}

interface StoredPoint {
  equipmentId: string;
  alias: string;
  value: number;
  /** Epoch seconds. */
  at: number;
}

interface LoadState {
  opts: SimLoadOptions;
  handle: CapacityClaimHandle | null;
  granted: boolean;
  budgetW: number;
  drawW: number;
  stopAtS: number | null;
  usedWh: number;
  runs: { fromH: number; toH: number | null }[];
}

type SimEquipment = {
  id: string;
  name: string;
  type: EquipmentType;
  zoneId: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  energyProfile?: EnergyLoadProfile;
  status: "online" | "degraded" | "offline";
};

interface SimBinding {
  id: string;
  deviceId: string;
  alias: string;
  category: string;
  type: string;
  unit?: string;
  value: unknown;
  lastUpdated: string | null;
  lastChanged: string | null;
  freshnessBudgetMs: number | undefined;
  deviceOffline?: true;
  contradicted?: boolean;
  suspect?: boolean;
  historize: null;
}

/** The meters disagree by default: the grid meter is right, these two are not. */
const SOLAR_GAIN = 1.02;
const BATTERY_GAIN = 0.97;

const FLOW_KEYS = [
  "house",
  "imported",
  "exported",
  "solar",
  "charged",
  "discharged",
  "solarToHouse",
  "batteryToHouse",
  "gridToBattery",
  "carFromGrid",
  "carFromBattery",
  "carFromSun",
] as const;

const noFlows = (): TrueFlows =>
  Object.fromEntries(FLOW_KEYS.map((k) => [k, 0])) as unknown as TrueFlows;

const silentLogger = {
  child: () => silentLogger,
  info: () => {},
  warn: () => {},
  error: (ctx: unknown, msg?: string) => {
    // A handler that throws is a bug, not a log line.
    throw new Error(`${msg}: ${String((ctx as { err?: unknown })?.err)}`);
  },
  debug: () => {},
  trace: () => {},
  fatal: () => {},
} as never;

/** A clear day: `peakW` at noon, nothing before `sunrise` and after `sunset`. */
export function clearDay(peakW: number, sunrise = 6, sunset = 21): (hour: number) => number {
  return (h) => {
    const h24 = h % 24;
    if (h24 <= sunrise || h24 >= sunset) return 0;
    return peakW * Math.sin((Math.PI * (h24 - sunrise)) / (sunset - sunrise)) ** 1.4;
  };
}

/** Multiply a curve by `factor` between two hours. */
export function clouds(
  curve: (hour: number) => number,
  fromH: number,
  toH: number,
  factor = 0.1,
): (hour: number) => number {
  return (h) => curve(h) * (h >= fromH && h < toH ? factor : 1);
}

type OptionalBattery =
  "gridCharge" | "silentPart" | "commanded" | "backupW" | "cells" | "gauge" | "rescue";

export class HomeEnergySim {
  readonly bus = new EventBus(silentLogger);
  readonly journal: ArbiterDecision[] = [];
  readonly points: StoredPoint[] = [];
  readonly watch: HomeBatteryWatch;
  readonly control: BatteryControl;
  /** Every setpoint sent to the battery, with its hour. */
  readonly setpoints: { h: number; watts: number }[] = [];
  /** What the battery answers to an order. Throws to refuse. */
  answer: () => void | Promise<void> = () => {};
  /** Something else gives it a power, null to leave it to Sowel. */
  otherW: number | null = null;
  readonly arbiter: CapacityArbiter;
  readonly history: HistoryWriter;
  readonly batteryEnergy: HomeBatteryIntegrator;
  readonly household: SelfConsumptionWriter;
  readonly equipmentManager: EquipmentManager;
  readonly settings: Map<string, string>;
  readonly influx: InfluxClient;
  readonly logger = silentLogger;

  /** True flows, by minute (epoch s of its start). */
  readonly truth = new Map<number, TrueFlows>();
  /** Wh the battery gave while a granted load was drawing, by load. */
  readonly batteryWhWhileRunning = new Map<string, number>();

  private readonly equipments = new Map<string, SimEquipment>();
  private readonly bindings = new Map<string, SimBinding[]>();
  private readonly loads = new Map<string, LoadState>();
  private readonly stepS: number;
  private readonly startS: number;
  private readonly seen = new Map<string, { at: number; watts: number }[]>();
  private readonly acc = new Map<string, { wh: number; lastW: number | null }>();
  private battery: (Required<Omit<SimBatteryOptions, OptionalBattery>> & SimBatteryOptions) | null =
    null;
  private storedWh = 0;
  private wanted: { atS: number; w: number }[] = [];
  private nowS = 0;
  private lastBatteryW = 0;
  private rescuing = false;
  private said: { atS: number; watts: number }[] = [];
  private held = { watts: 0, sinceS: 0, untilS: 0 };

  constructor(private readonly opts: HomeEnergySimOptions) {
    this.stepS = opts.stepS ?? 5;
    this.startS = Math.floor(Date.now() / 1000);

    this.settings = new Map(
      Object.entries({
        "energy.arbiter.enabled": "true",
        "energy.arbiter.priority": JSON.stringify(
          opts.priority ?? (opts.loads ?? []).map((l) => l.id),
        ),
        ...(opts.tariff ? { "energy.tariff": JSON.stringify(opts.tariff) } : {}),
        ...(opts.settings ?? {}),
      }),
    );

    this.equipmentManager = {
      getById: (id: string) => this.equipments.get(id) ?? null,
      getAll: () => [...this.equipments.values()],
      getDataBindingsWithValues: (id: string) => this.bindings.get(id) ?? [],
      batterySetpointOrder: (id: string) =>
        id === this.battery?.id && this.battery.commanded
          ? {
              deviceId: id,
              bound: true,
              min: -this.battery.maxDischargeW,
              max: this.battery.maxChargeW,
            }
          : null,
      bindBatteryCells: () => {},
      setHomeBatteryVerdict: (id: string, verdict: HomeBatteryVerdict) => {
        const power = this.bindings.get(id)?.find((b) => b.category === "battery_power");
        if (power) Object.assign(power, { contradicted: false, suspect: false }, verdict);
      },
      setEnergyProfileLearned: (id: string, learned: EnergyLoadProfile["learned"]) => {
        const eq = this.equipments.get(id);
        if (eq?.energyProfile) eq.energyProfile = { ...eq.energyProfile, learned };
      },
    } as unknown as EquipmentManager;

    this.influx = {
      isConnected: () => true,
      writePoint: (p: Point) => {
        const { tags, fields, time } = p as unknown as {
          tags: Record<string, string>;
          fields: Record<string, string>;
          time?: string;
        };
        if (tags.category !== "energy") return;
        this.points.push({
          equipmentId: tags.equipmentId,
          alias: tags.alias,
          value: parseFloat(fields.value_number ?? "0"),
          at: time !== undefined ? Number(time) : Math.floor(Date.now() / 1000),
        });
      },
    } as unknown as InfluxClient;

    this.addEquipment(GRID, "main_energy_meter", [
      ["power", "power"],
      ["energy", "energy"],
    ]);
    if (opts.solarW) {
      this.addEquipment(SOLAR, "energy_production_meter", [
        ["power", "power"],
        ["energy", "energy"],
      ]);
    }
    for (const load of opts.loads ?? []) this.addLoad(load);
    for (const id of Object.keys(opts.cars ?? {})) {
      this.addEquipment(id, "ev_charger", [["power", "power"]]);
    }
    if (opts.battery) this.addBattery(opts.battery);

    const settingsManager = {
      get: (k: string) => this.settings.get(k),
      set: (k: string, v: string) => void this.settings.set(k, v),
    } as unknown as SettingsManager;

    // Same order as src/index.ts: the battery's watch, the arbiter, then the
    // history writer, the battery integrator, the household writer.
    this.watch = new HomeBatteryWatch(
      this.bus,
      settingsManager,
      this.equipmentManager,
      silentLogger,
    );
    this.arbiter = new CapacityArbiter(
      this.bus,
      settingsManager,
      this.equipmentManager,
      silentLogger,
      false,
      {
        insert: (d: ArbiterDecision) => this.journal.push(d),
        loadRecent: () => [],
        range: () => [],
        purgeOlderThan: () => 0,
      } as never,
    );
    this.history = new HistoryWriter(
      this.bus,
      settingsManager,
      this.equipmentManager,
      this.influx,
      silentLogger,
    );
    this.batteryEnergy = new HomeBatteryIntegrator(
      this.bus,
      this.equipmentManager,
      this.influx,
      silentLogger,
    );
    this.household = new SelfConsumptionWriter(
      this.bus,
      this.equipmentManager,
      this.influx,
      this.history.getTariffClassifier(),
      silentLogger,
    );
    this.control = new BatteryControl(
      this.bus,
      settingsManager,
      this.equipmentManager,
      this.history.getTariffClassifier(),
      async (_id, watts) => {
        await this.answer();
        this.setpoints.push({ h: this.hour, watts });
        const { held } = this;
        if (held.watts !== watts) this.held = { ...held, watts, sinceS: this.nowS };
        this.held.untilS = this.nowS + LEASE_S;
      },
      () => opts.subscribedKva ?? null,
      silentLogger,
    );
    this.watch.start();
    this.arbiter.start();
    this.control.start();
    this.history.init();
    this.batteryEnergy.start();
    this.household.init();
  }

  // ── Equipments ──────────────────────────────────────────────

  private addEquipment(
    id: string,
    type: EquipmentType,
    aliases: [alias: string, category: string, type?: string][],
    energyProfile?: EnergyLoadProfile,
  ): void {
    this.equipments.set(id, {
      id,
      name: id,
      type,
      zoneId: "zone",
      enabled: true,
      createdAt: "",
      updatedAt: "",
      energyProfile,
      status: "online",
    });
    this.bindings.set(
      id,
      aliases.map(([alias, category, t]) => ({
        id: `${id}:${alias}`,
        deviceId: id,
        alias,
        category,
        type: t ?? "number",
        value: null,
        lastUpdated: null,
        lastChanged: null,
        // As the engine does: only the power readings carry one.
        freshnessBudgetMs: ["power", "battery_power"].includes(category) ? 10 * 60_000 : undefined,
        historize: null,
      })),
    );
  }

  private addLoad(opts: SimLoadOptions): void {
    this.addEquipment(
      opts.id,
      opts.type ?? "switch",
      [
        ...(opts.unmetered ? [] : [["power", "power"] as [string, string]]),
        ["state", "on_off_state", "boolean"],
      ],
      {
        class: "deferrable",
        nominalPowerW: opts.watts,
        minOnS: 300,
        minOffS: 300,
        ...(opts.toleratedImportW ? { toleratedImportW: opts.toleratedImportW } : {}),
        ...(opts.inertiaS ? { releaseDelayS: opts.inertiaS } : {}),
        ...opts.profile,
      },
    );
    this.loads.set(opts.id, {
      opts,
      handle: null,
      granted: false,
      budgetW: opts.watts,
      drawW: 0,
      stopAtS: null,
      usedWh: 0,
      runs: [],
    });
  }

  /** Declare a battery, at the start or in the middle of a run. */
  addBattery(opts: SimBatteryOptions): void {
    const id = opts.id ?? BATTERY;
    this.battery = {
      id,
      capacityWh: opts.capacityWh ?? 10_000,
      maxChargeW: opts.maxChargeW ?? 3000,
      maxDischargeW: opts.maxDischargeW ?? 3000,
      efficiency: opts.efficiency ?? 0.95,
      soc: opts.soc ?? 0.3,
      reserve: opts.reserve ?? 0.1,
      reactionS: opts.reactionS ?? 5,
      wanderW: opts.wanderW ?? 50,
      silent: opts.silent ?? [],
      offlineWhenSilent: opts.offlineWhenSilent ?? false,
      silentPart: opts.silentPart,
      gridCharge: opts.gridCharge,
      commanded: opts.commanded,
      backupW: opts.backupW,
      cells: opts.cells,
      gauge: opts.gauge,
      rescue: opts.rescue,
    };
    this.rescuing = false;
    this.storedWh = this.battery.soc * this.battery.capacityWh;
    this.addEquipment(id, "home_battery", [
      ["battery_power", "battery_power"],
      ["battery_level", "battery_level"],
      ...(opts.commanded ? [["battery_setpoint", "battery_setpoint"] as [string, string]] : []),
      ...(opts.cells ? [["cell_voltage_min", "battery_cell_voltage"] as [string, string]] : []),
    ]);
    this.bus.emit({
      type: "equipment.created",
      equipment: this.equipments.get(id),
    } as never);
  }

  /** The ceilings of the battery change, as in its maker's app. */
  limitBattery(limits: { maxDischargeW?: number; maxChargeW?: number }): void {
    Object.assign(this.battery!, limits);
  }

  /** The other controller goes, and the battery keeps the power it gave it. */
  otherLeaves(): void {
    this.held = { watts: this.otherW ?? 0, sinceS: this.nowS, untilS: Infinity };
    this.otherW = null;
  }

  /** Delete the battery from Sowel and from the house. */
  removeBattery(): void {
    if (!this.battery) return;
    const id = this.battery.id;
    const name = this.equipments.get(id)?.name ?? id;
    this.battery = null;
    this.lastBatteryW = 0;
    this.equipments.delete(id);
    this.bindings.delete(id);
    this.bus.emit({ type: "equipment.removed", equipmentId: id, equipmentName: name } as never);
  }

  // ── Running ─────────────────────────────────────────────────

  get hour(): number {
    return this.nowS / 3600;
  }

  get levelPct(): number {
    return this.battery ? (100 * this.storedWh) / this.battery.capacityWh : 0;
  }

  /** What it says of its level: its gauge may drift from the truth. */
  private saidLevel(): number {
    const soc = this.levelPct / 100;
    return Math.round(100 * (this.battery!.gauge?.(soc) ?? soc));
  }

  get batteryW(): number {
    return this.lastBatteryW;
  }

  runUntil(hour: number, each?: (hour: number) => void): this {
    while (this.nowS < hour * 3600 - 1e-6) {
      this.step();
      each?.(this.hour);
    }
    return this;
  }

  /** Close every pending minute and stop the modules. */
  stop(): void {
    this.control.stop();
    // First: nothing happens in the house after the last step.
    this.batteryEnergy.stop();
    this.opts.advance(180_000);
    this.watch.stop();
    this.arbiter.stop();
    this.household.destroy();
    this.history.destroy();
  }

  private step(): void {
    const dt = this.stepS;
    const h = this.hour;

    this.updateClaims(h);
    let houseW = this.opts.baseW?.(h) ?? 300;
    for (const load of this.loads.values()) {
      this.updateLoad(load, dt);
      houseW += load.drawW;
    }
    const cars = Object.entries(this.opts.cars ?? {}).map(([id, watts]) => ({ id, w: watts(h) }));
    const carW = cars.reduce((sum, c) => sum + c.w, 0);
    houseW += carW;
    const solarW = Math.max(0, this.opts.solarW?.(h) ?? 0);
    const batteryW = this.batteryPower(solarW - houseW, h);
    const gridW = houseW + batteryW - solarW;
    this.lastBatteryW = batteryW;

    this.recordTruth(houseW, solarW, batteryW, gridW, carW, dt);

    this.nowS += dt;
    this.opts.advance(dt * 1000);
    this.report(gridW, solarW, batteryW, dt);
    if (this.due({ cadenceS: 10 })) for (const c of cars) this.publish(c.id, "power", c.w);
  }

  private updateClaims(h: number): void {
    for (const load of this.loads.values()) {
      const wants =
        (load.opts.wants?.(h) ?? true) && load.usedWh < (load.opts.needWh ?? Number.MAX_VALUE);
      if (wants && !load.handle) {
        const { id, modulation, watts } = load.opts;
        load.handle = this.arbiter.claim(`recipe-${id}`, {
          equipmentId: id,
          ...(modulation
            ? { modulation, onBudget: (w: number) => void (load.budgetW = w) }
            : { watts }),
          onGranted: () => this.switchLoad(load, true),
          onRevoked: () => this.switchLoad(load, false),
        });
        if (load.handle.status() === "denied") load.handle = null;
      } else if (!wants && load.handle) {
        load.handle.release();
        load.handle = null;
        if (load.granted) this.switchLoad(load, false);
      }
      load.handle?.reportNeed(true);
    }
  }

  private switchLoad(load: LoadState, on: boolean): void {
    load.granted = on;
    load.stopAtS = on ? null : this.nowS + (load.opts.inertiaS ?? 0);
    if (on) load.runs.push({ fromH: this.hour, toH: null });
    else {
      const run = load.runs.at(-1);
      if (run && run.toH === null) run.toH = this.hour;
    }
    this.bus.emit({
      type: "equipment.order.executed",
      equipmentId: load.opts.id,
      orderAlias: "state",
      value: on,
      source: { kind: "recipe", instanceId: `recipe-${load.opts.id}` },
    } as EngineEvent);
  }

  private updateLoad(load: LoadState, dt: number): void {
    const running = load.granted || (load.stopAtS !== null && this.nowS < load.stopAtS);
    const target = running
      ? load.opts.modulation
        ? load.budgetW
        : (load.opts.drawsW ?? load.opts.watts)
      : 0;
    // A modulating load reaches its budget in about ten seconds.
    load.drawW = load.opts.modulation
      ? load.drawW + (target - load.drawW) * Math.min(1, dt / 10)
      : target;
    if (!running && load.drawW < 1) load.drawW = 0;
    load.usedWh += (load.drawW * dt) / 3600;
  }

  /** The power of a battery that follows a setpoint: late, then along a ramp. */
  private followSetpoint(): number {
    if (this.nowS >= this.held.untilS) this.held.watts = 0;
    const wanted = this.otherW ?? this.held.watts;
    this.said.push({ atS: this.nowS, watts: wanted });
    while (this.said.length > 1 && this.said[1].atS <= this.nowS - READBACK_S) this.said.shift();
    const w = this.lastBatteryW;
    const lateS = w === 0 ? START_S : FOLLOW_S;
    if (this.otherW === null && this.nowS < this.held.sinceS + lateS) return w;
    const most = RAMP_W_PER_S * this.stepS;
    return w + Math.max(-most, Math.min(most, wanted - w));
  }

  private batteryPower(surplusW: number, h: number): number {
    const b = this.battery;
    if (!b) return 0;
    const forced = b.gridCharge && h >= b.gridCharge.fromH && h < b.gridCharge.toH;
    this.wanted.push({
      atS: this.nowS,
      w: forced
        ? b.gridCharge!.watts
        : surplusW + b.wanderW * Math.sin((2 * Math.PI * this.nowS) / 90),
    });
    while (this.wanted.length > 1 && this.wanted[1].atS <= this.nowS - b.reactionS) {
      this.wanted.shift();
    }
    const asked = b.commanded ? this.followSetpoint() : this.wanted[0].w;
    let w = Math.max(-b.maxDischargeW, Math.min(b.maxChargeW, asked));
    if (b.rescue) {
      const soc = this.storedWh / b.capacityWh;
      if (soc <= b.rescue.belowSoc) this.rescuing = true;
      else if (soc >= b.rescue.toSoc) this.rescuing = false;
      if (this.rescuing) w = b.rescue.watts;
    }
    if (w > 0 && this.storedWh >= b.capacityWh) w = 0;
    if (w < 0 && this.storedWh <= b.reserve * b.capacityWh) w = 0;
    const wh = (w * this.stepS) / 3600;
    this.storedWh += w > 0 ? wh * b.efficiency : wh / b.efficiency;
    return w;
  }

  private recordTruth(
    house: number,
    solar: number,
    battery: number,
    grid: number,
    car: number,
    dt: number,
  ) {
    const minute = Math.floor((this.startS + this.nowS) / 60) * 60;
    const f = this.truth.get(minute) ?? noFlows();
    const k = dt / 3600;
    const exported = Math.max(0, -grid);
    const solarToHouse = Math.min(solar, house);
    const discharged = Math.max(0, -battery);
    const charged = Math.max(0, battery);
    f.house += house * k;
    f.imported += Math.max(0, grid) * k;
    f.exported += exported * k;
    f.solar += solar * k;
    f.charged += charged * k;
    f.discharged += discharged * k;
    f.solarToHouse += solarToHouse * k;
    f.gridToBattery += Math.max(0, charged - Math.max(0, solar - solarToHouse - exported)) * k;
    const batteryToHouse = Math.min(discharged, house - solarToHouse);
    const carFromGrid = Math.min(car, house - solarToHouse - batteryToHouse);
    const carFromBattery = Math.min(car - carFromGrid, batteryToHouse);
    f.batteryToHouse += batteryToHouse * k;
    f.carFromGrid += carFromGrid * k;
    f.carFromBattery += carFromBattery * k;
    f.carFromSun += (car - carFromGrid - carFromBattery) * k;
    this.truth.set(minute, f);

    if (discharged > this.batteryIdleW()) {
      for (const [id, load] of this.loads) {
        if (load.drawW <= 0) continue;
        this.batteryWhWhileRunning.set(
          id,
          (this.batteryWhWhileRunning.get(id) ?? 0) + Math.min(discharged, load.drawW) * k,
        );
      }
    }
  }

  /** The wander around zero is regulation, not a discharge. */
  private batteryIdleW(): number {
    return (this.battery?.wanderW ?? 0) * 2;
  }

  private report(gridW: number, solarW: number, batteryW: number, dt: number): void {
    const m = this.opts.meters ?? {};
    this.reportMeter(GRID, gridW, dt, { gain: 1, ...m.grid });
    if (this.opts.solarW) this.reportMeter(SOLAR, solarW, dt, { gain: SOLAR_GAIN, ...m.solar });
    for (const load of this.loads.values()) {
      if (this.due({ cadenceS: 10 })) {
        // The contact opens at once; an inertial load keeps drawing behind it.
        this.publish(load.opts.id, "state", load.granted);
        this.publish(load.opts.id, "power", Math.round(load.drawW));
      }
    }
    const b = this.battery;
    if (!b) return;
    const silent = b.silent.some((s) => this.hour >= s.fromH && this.hour < s.toH);
    const [powerSilent, levelSilent] = ["level", "power"].map((o) => silent && b.silentPart !== o);
    this.setOffline(b.id, powerSilent && b.offlineWhenSilent, levelSilent && b.offlineWhenSilent);
    const meter = { gain: BATTERY_GAIN, ...m.battery };
    if (!this.due(meter)) return;
    if (powerSilent) {
      if (!levelSilent) this.publish(b.id, "battery_level", this.saidLevel());
      return;
    }
    const last = this.bindings.get(b.id)![0].value;
    const w = this.isFrozen(meter)
      ? last
      : Math.round(batteryW * meter.gain - (b.backupW?.(this.hour) ?? 0));
    if (meter.onChange && last === w) return;
    this.publish(b.id, "battery_power", w);
    if (b.commanded) this.publish(b.id, "battery_setpoint", this.said[0].watts);
    if (!levelSilent) this.publish(b.id, "battery_level", this.saidLevel());
    if (b.cells) {
      this.publish(b.id, "cell_voltage_min", lowestCell(this.storedWh / b.capacityWh, batteryW));
    }
  }

  /** The battery's devices, as the engine shows them on its bindings. */
  private setOffline(id: string, power: boolean, level: boolean): void {
    const [powerBinding, levelBinding] = this.bindings.get(id)!;
    if (powerBinding.deviceOffline === (power || undefined)) {
      if (levelBinding.deviceOffline === (level || undefined)) return;
    }
    powerBinding.deviceOffline = power || undefined;
    levelBinding.deviceOffline = level || undefined;
    this.equipments.get(id)!.status =
      power && level ? "offline" : power || level ? "degraded" : "online";
    this.bus.emit({ type: "device.status_changed", deviceId: id } as never);
  }

  private isFrozen(m: SimMeterOptions): boolean {
    return (m.frozen ?? []).some((f) => this.hour >= f.fromH && this.hour < f.toH);
  }

  private due(m: SimMeterOptions): boolean {
    const cadence = m.cadenceS ?? 5;
    return (this.nowS - (m.offsetS ?? 0)) % cadence === 0;
  }

  /** What it measured `lateS` ago. */
  private measured(id: string, watts: number, lateS: number): number {
    if (lateS === 0) return watts;
    const seen = this.seen.get(id) ?? [];
    this.seen.set(id, seen);
    seen.push({ at: this.nowS, watts });
    while (seen.length > 1 && seen[1].at <= this.nowS - lateS) seen.shift();
    return seen[0].watts;
  }

  private reportMeter(id: string, trueW: number, dt: number, m: SimMeterOptions): void {
    const watts = this.measured(id, trueW, m.lateS ?? 0);
    const acc = this.acc.get(id) ?? { wh: 0, lastW: null };
    acc.wh += (watts * (m.gain ?? 1) * dt) / 3600;
    this.acc.set(id, acc);
    if (!this.due(m)) return;
    if (m.silent?.some((w) => this.hour >= w.fromH && this.hour < w.toH)) return;
    const last = this.bindings.get(id)![0].value;
    this.publish(id, "power", this.isFrozen(m) ? last : watts * (m.gain ?? 1));
    this.publish(id, "energy", acc.wh);
    acc.wh = 0;
  }

  private publish(equipmentId: string, alias: string, value: unknown): void {
    const binding = this.bindings.get(equipmentId)?.find((b) => b.alias === alias);
    if (!binding) return;
    const previous = binding.value;
    binding.value = value;
    binding.lastUpdated = new Date().toISOString();
    if (previous !== value) binding.lastChanged = binding.lastUpdated;
    this.bus.emit({
      type: "equipment.data.changed",
      equipmentId,
      alias,
      value,
      previous,
    } as EngineEvent);
  }

  // ── What happened ───────────────────────────────────────────

  /** True flows of the run, or of the minutes a filter keeps. */
  truthTotal(keep: (minuteS: number) => boolean = () => true): TrueFlows {
    const total = noFlows();
    for (const [minute, f] of this.truth) {
      if (keep(minute)) for (const k of FLOW_KEYS) total[k] += f[k];
    }
    return total;
  }

  /**
   * The same flows as this house's meters read them, each with its own error:
   * what a right bookkeeping stores, to the Wh.
   */
  asMetered(keep: (minuteS: number) => boolean = () => true): {
    house: number;
    solarToHouse: number;
  } {
    const m = this.opts.meters ?? {};
    const t = this.truthTotal(keep);
    const solar = (m.solar?.gain ?? SOLAR_GAIN) * t.solar;
    const battery = (m.battery?.gain ?? BATTERY_GAIN) * (t.charged - t.discharged);
    return {
      house: t.imported - t.exported + solar - battery,
      solarToHouse: solar - t.exported,
    };
  }

  /** Stored Wh of a series. The last write of a minute wins, as in InfluxDB. */
  stored(equipmentId: string, alias: string): number {
    let sum = 0;
    for (const v of this.series(equipmentId, alias).values()) sum += v;
    return sum;
  }

  series(equipmentId: string, alias: string): Map<number, number> {
    const out = new Map<number, number>();
    for (const p of this.points) {
      if (p.equipmentId === equipmentId && p.alias === alias) out.set(p.at, p.value);
    }
    return out;
  }

  /** Points written more than once: two authors for one series. */
  rewrittenPoints(): string[] {
    const seen = new Set<string>();
    const twice = new Set<string>();
    for (const p of this.points) {
      const key = `${p.equipmentId}|${p.alias}|${p.at}`;
      if (seen.has(key)) twice.add(key);
      seen.add(key);
    }
    return [...twice];
  }

  /** When a load was granted, in hours. */
  runs(loadId: string): { fromH: number; toH: number | null }[] {
    return this.loads.get(loadId)?.runs ?? [];
  }

  loadDrawW(loadId: string): number {
    return this.loads.get(loadId)?.drawW ?? 0;
  }

  /** Changes a setting as the interface does. */
  set(key: string, value: string): void {
    this.settings.set(key, value);
    this.bus.emit({ type: "settings.changed", keys: [key] } as EngineEvent);
  }

  /** The journal with times relative to the start, the same in every timezone. */
  journalLines(): string[] {
    return this.journal.map((d) => {
      const s = Math.round(Date.parse(d.atIso) / 1000) - this.startS;
      const t = `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
      return [t, d.kind, d.equipmentId ?? "-", d.watts ?? "-", d.reason ?? "-"].join(" ");
    });
  }

  /** Stored energy by hour and series, for the reference recordings. */
  storedByHour(): Record<string, number[]> {
    const last = new Map<string, StoredPoint>();
    for (const p of this.points) last.set(`${p.equipmentId}|${p.alias}|${p.at}`, p);
    const out: Record<string, number[]> = {};
    for (const p of last.values()) {
      const hour = Math.floor((p.at - this.startS) / 3600);
      const row = (out[`${p.equipmentId}.${p.alias}`] ??= []);
      row[hour] = (row[hour] ?? 0) + p.value;
    }
    for (const key of Object.keys(out)) {
      out[key] = Array.from(out[key], (v) => Math.round((v ?? 0) * 1000) / 1000);
    }
    return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
  }
}

// ============================================================
// The equipment safety net: everything that listens to an equipment's events
//
// Same wiring as `src/index.ts`, with an InfluxDB that keeps what it is given.
// Two houses that end in the same state must give the same `state()`.
// ============================================================

import type { InfluxClient } from "../../core/influx-client.js";
import { createLogger } from "../../core/logger.js";
import { SettingsManager } from "../../core/settings-manager.js";
import { CapacityArbiter } from "../../energy/capacity-arbiter.js";
import { EnergyAggregator } from "../../energy/energy-aggregator.js";
import { HomeBatteryIntegrator } from "../../energy/home-battery-integrator.js";
import { HomeBatteryWatch } from "../../energy/home-battery-watch.js";
import { PowerSubmeterIntegrator } from "../../energy/power-submeter-integrator.js";
import { SelfConsumptionWriter } from "../../energy/self-consumption-writer.js";
import { EquipmentStatusTracker } from "../../equipments/equipment-status-tracker.js";
import { WeatherTempExtremesTracker } from "../../equipments/weather-temp-extremes-tracker.js";
import { HistoryWriter } from "../../history/history-writer.js";
import { ZoneAggregator } from "../../zones/zone-aggregator.js";
import type { EngineEvent } from "../../shared/types.js";
import type { House } from "./house.js";

const logger = createLogger("silent").logger;
/** SQLite's own clock, which no test holds. */
const SQL_DATE = /\d{4}-\d\d-\d\d \d\d:\d\d:\d\dZ?/g;
const UUID = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;

export class Listeners {
  private readonly written: string[] = [];
  private readonly emitted: EngineEvent[] = [];
  private readonly aggregator: ZoneAggregator;
  private readonly arbiter: CapacityArbiter;
  private readonly watch: HomeBatteryWatch;
  private readonly energy: EnergyAggregator;
  private readonly status: EquipmentStatusTracker;
  private readonly history: HistoryWriter;
  private readonly stops: (() => void)[] = [];

  private constructor(private readonly house: House) {
    const { db, bus, zones, equipments } = house;
    const settings = new SettingsManager(db);
    settings.set("energy.arbiter.enabled", "true");
    const influx = {
      isConnected: () => true,
      getClient: () => null,
      getConfig: () => null,
      writePoint: (point: { toLineProtocol(): string }) =>
        void this.written.push(String(point.toLineProtocol())),
      writeLateRainHour: async () => {},
    } as unknown as InfluxClient;

    this.aggregator = new ZoneAggregator(zones, equipments, bus, logger);
    this.arbiter = new CapacityArbiter(bus, settings, equipments, logger);
    this.watch = new HomeBatteryWatch(bus, settings, equipments, logger);
    this.energy = new EnergyAggregator(equipments, influx, bus, logger);
    this.status = new EquipmentStatusTracker(equipments, bus, logger);
    this.history = new HistoryWriter(bus, settings, equipments, influx, logger);
    const household = new SelfConsumptionWriter(
      bus,
      equipments,
      influx,
      this.history.getTariffClassifier(),
      logger,
    );
    const submeters = new PowerSubmeterIntegrator(db, bus, equipments, influx, logger);
    const battery = new HomeBatteryIntegrator(bus, equipments, influx, logger);
    const weather = new WeatherTempExtremesTracker(db, bus, equipments, logger);

    this.aggregator.computeAll();
    this.watch.start();
    this.arbiter.start();
    this.history.init();
    battery.start();
    household.init();
    submeters.init();
    submeters.start();
    weather.start();
    this.status.start();
    bus.on((event) => void this.emitted.push(event));
    this.stops.push(
      () => this.watch.stop(),
      () => this.arbiter.stop(),
      () => this.history.destroy(),
      () => battery.stop(),
      () => household.destroy(),
      () => submeters.stop(),
      () => weather.stop(),
      () => this.status.destroy(),
      () => this.energy.stop(),
      () => this.aggregator.destroy(),
    );
  }

  static async on(house: House): Promise<Listeners> {
    const listeners = new Listeners(house);
    await listeners.energy.start();
    return listeners;
  }

  stop(): void {
    for (const stop of this.stops) stop();
  }

  /** Forget what was written and emitted so far. */
  clear(): void {
    this.written.length = 0;
    this.emitted.length = 0;
  }

  /** What each one holds, and what it wrote and emitted since `clear`, without the identifiers. */
  state(): unknown {
    const { equipments, zoneId } = this.house;
    return JSON.parse(
      JSON.stringify({
        zone: this.aggregator.getByZoneId(zoneId),
        arbiter: this.arbiter.getPublicState(),
        status: [
          ...(this.status as unknown as { currentStatus: Map<string, unknown> }).currentStatus,
        ],
        historized: this.history.getHistorizedCount(),
        enrolled: [
          ...(this.energy as unknown as { energyEquipmentIds: Set<string> }).energyEquipmentIds,
        ],
        equipments: equipments.getAllWithDetails(),
        written: this.written,
        emitted: this.emitted.map((e) => e.type),
      })
        .replace(UUID, "id")
        .replace(SQL_DATE, "date"),
    );
  }
}

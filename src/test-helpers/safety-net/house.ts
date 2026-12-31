// ============================================================
// The equipment safety net: a house on the real managers and database
//
// One equipment per house. A fake integration notes what would reach the
// plugin: `device.key=value`. Not for the interface's tests, which have no
// SQLite: see `view.ts`.
// ============================================================

import Database from "better-sqlite3";
import Fastify, { type FastifyInstance } from "fastify";
import { installValidationErrorHandler, validationAjvOptions } from "../../api/error-handler.js";
import { registerEquipmentRoutes } from "../../api/routes/equipments.js";
import { EventBus } from "../../core/event-bus.js";
import type { InfluxClient } from "../../core/influx-client.js";
import { createLogger } from "../../core/logger.js";
import { SettingsManager } from "../../core/settings-manager.js";
import { DeviceManager, type DiscoveredDevice } from "../../devices/device-manager.js";
import { CapacityArbiter } from "../../energy/capacity-arbiter.js";
import { PowerSubmeterIntegrator } from "../../energy/power-submeter-integrator.js";
import { EquipmentManager } from "../../equipments/equipment-manager.js";
import { IntentService } from "../../equipments/intents.js";
import { PoolWaterTempTracker } from "../../equipments/pool-water-temp-tracker.js";
import {
  isAnyLightOn,
  setLightsBrightness,
  turnOffLights,
  turnOnLights,
} from "../../recipes/engine/light-helpers.js";
import type { RecipeContext } from "../../recipes/engine/recipe.js";
import { computeBindingCandidates } from "../../shared/binding-candidates.js";
import type {
  EquipmentIntent,
  EquipmentType,
  EquipmentWithDetails,
  OrderSource,
} from "../../shared/types.js";
import { ZoneAggregator } from "../../zones/zone-aggregator.js";
import { ZoneManager } from "../../zones/zone-manager.js";
import { applyMigrations } from "../migrations.js";
import {
  type Bindings,
  type State,
  declarationOf,
  deviceNames,
  devicesIn,
  formatLine,
  parseLine,
  payloadOf,
} from "./view.js";
import type { NetEquipment } from "./cases.js";
import type { NetDeviceName } from "./devices.js";

const logger = createLogger("silent").logger;
const BY_HAND: OrderSource = { kind: "manual", userId: "net" };

/** Migrated once: each house opens its own copy. */
const emptyDatabase = ((): (() => Database.Database) => {
  let image: Buffer | undefined;
  return () => {
    if (!image) {
      const db = new Database(":memory:");
      applyMigrations(db);
      image = db.serialize();
      db.close();
    }
    return new Database(image);
  };
})();

const written = (target: string, value: unknown) => `${target}=${JSON.stringify(value)}`;

export class House {
  readonly db: Database.Database = emptyDatabase();
  readonly bus = new EventBus(logger);
  readonly devices = new DeviceManager(this.db, this.bus, logger);
  readonly zones = new ZoneManager(this.db, this.bus, logger);
  readonly equipments: EquipmentManager;
  readonly zoneId: string;
  private readonly poolWater: PoolWaterTempTracker;
  private sent: string[] = [];

  constructor(private readonly names: readonly string[]) {
    this.db.pragma("foreign_keys = ON");
    this.equipments = new EquipmentManager(
      this.db,
      this.bus,
      {
        getById: () => ({ getStatus: () => "connected" }),
        dispatchOrder: async (_: string, device: { name: string }, key: string, value: unknown) => {
          this.sent.push(written(`${device.name}.${key}`, value));
        },
      } as never,
      this.devices,
      logger,
    );
    this.poolWater = new PoolWaterTempTracker(this.db, this.bus, this.equipments, logger);
    this.equipments.registerComputedDataProvider((id) =>
      this.poolWater.getComputedDataForEquipment(id),
    );
    this.poolWater.start();
    this.zoneId = this.zones.create({ name: "Room" }).id;
    for (const name of names) {
      const { data, orders } = declarationOf(name);
      this.devices.upsertFromDiscovery(
        "test",
        "test" as never,
        { ieeeAddress: name, friendlyName: name, data, orders } as unknown as DiscoveredDevice,
      );
    }
  }

  static of(devices: readonly NetDeviceName[]): House {
    return new House(deviceNames(devices));
  }

  close(): void {
    this.poolWater.stop();
    this.equipments.destroy();
    this.db.close();
  }

  deviceId(name: string): string {
    return this.devices.getAll().find((d) => d.name === name)!.id;
  }

  /** The devices send what they do in that state. */
  play(state: State): void {
    for (const name of this.names) {
      this.devices.updateDeviceData("test", name, payloadOf(name, state));
    }
  }

  private api(): FastifyInstance {
    const app = Fastify({ logger: false, ajv: validationAjvOptions });
    installValidationErrorHandler(app);
    registerEquipmentRoutes(app, { equipmentManager: this.equipments, logger });
    return app;
  }

  /** What the API answers: its status, and the equipment or the error. */
  async request(method: "POST" | "PUT", url: string, payload: object) {
    const response = await this.api().inject({ method, url: `/api/v1${url}`, payload });
    const body = response.json() as EquipmentWithDetails & { error?: string };
    return { status: response.statusCode, body };
  }

  /** `POST /equipments` with the devices, and what it bound. */
  async createByApi(
    name: string,
    type: EquipmentType,
    channels?: Record<string, string>,
  ): Promise<Bindings> {
    const deviceIds = this.names.map((device) => this.deviceId(device));
    const { status, body } = await this.request("POST", "/equipments", {
      name,
      type,
      zoneId: this.zoneId,
      deviceIds,
      ...(channels && { channels }),
    });
    if (status !== 201) throw new Error(body.error);
    return this.bindingsOf(body);
  }

  /** The devices, and the channel picked on those that have it, as the interface sends them. */
  choice(
    type: EquipmentType,
    pick = "",
  ): { deviceIds: string[]; channels: Record<string, string> } {
    const deviceIds = this.names.map((device) => this.deviceId(device));
    const has = (id: string) => {
      const { data, orders } = this.devices.getByIdWithDetails(id)!;
      return computeBindingCandidates(type, data, orders).some((c) => c.id === pick);
    };
    return {
      deviceIds,
      channels: Object.fromEntries(deviceIds.filter(has).map((id) => [id, pick])),
    };
  }

  /** The first channel of each device. */
  firstChannels(type: EquipmentType): Record<string, string> {
    return Object.fromEntries(
      this.names.flatMap((name) => {
        const { id, data, orders } = this.devices.getByIdWithDetails(this.deviceId(name))!;
        const [first] = computeBindingCandidates(type, data, orders);
        return first ? [[id, first.id]] : [];
      }),
    );
  }

  /** An equipment as it stands in an installation: created bare, then bound line by line. */
  install({ name, type, bindings, measuresOnly = [] }: NetEquipment): string {
    const { id } = this.equipments.create({ name, type, zoneId: this.zoneId });
    this.bind(id, bindings);
    for (const device of measuresOnly) {
      this.equipments.setDeviceMeasuresOnly(this.deviceId(device), true);
    }
    return id;
  }

  /** One request per point, as an interface before 1.109. */
  bind(id: string, bindings: Bindings): void {
    for (const [kind, lines] of Object.entries(bindings) as [keyof Bindings, string[]][]) {
      for (const text of lines) {
        const { alias, device, key } = parseLine(text);
        const points = this.devices.getByIdWithDetails(this.deviceId(device))![kind];
        const source = points.find((p) => p.key === key)!;
        if (kind === "data") this.equipments.addDataBinding(id, source.id, alias);
        else this.equipments.addOrderBinding(id, source.id, alias);
      }
    }
  }

  /** What an equipment is bound to, in the notation of the tables. */
  bindingsOf(equipment: EquipmentWithDetails): Bindings {
    const declared = (deviceId: string, kind: keyof Bindings, key: string) =>
      this.devices.getByIdWithDetails(deviceId)![kind].find((p) => p.key === key)!.category;
    return {
      data: equipment.dataBindings
        .filter((b) => b.deviceId !== "")
        .map((b) =>
          formatLine({
            alias: b.alias,
            device: b.deviceName,
            key: b.key,
            declared: declared(b.deviceId, "data", b.key),
            stored: b.category,
          }),
        )
        .sort(),
      orders: this.equipments
        .getOrderBindingsWithDetails(equipment.id)
        .map((b) =>
          formatLine({
            alias: b.alias,
            device: b.deviceName,
            key: b.key,
            declared: declared(b.deviceId, "orders", b.key),
            stored: b.category,
            hidden: b.category === undefined,
          }),
        )
        .sort(),
    };
  }

  /** What reached the plugins while `act` ran. */
  async reaching(act: () => unknown): Promise<string[]> {
    this.sent = [];
    await act();
    await new Promise((resolve) => setImmediate(resolve));
    return this.sent;
  }

  // ------------------------------------------------------------- Commands

  /** `alias=value`, as a surface sends it, then what reaches the plugin. */
  async order(id: string, command: string): Promise<string> {
    const at = command.indexOf("=");
    const [alias, value] = [command.slice(0, at), JSON.parse(command.slice(at + 1)) as unknown];
    let refusal = "";
    const reached = await this.reaching(async () => {
      const result = await this.equipments.executeOrder(id, alias, value, BY_HAND).catch(String);
      if (typeof result === "string") refusal = result;
    });
    return `${command} -> ${reached.join(" and ") || refusal || "nothing"}`;
  }

  /** Every zone order this equipment answers to. */
  async zoneOrders(): Promise<string[]> {
    const lines: string[] = [];
    const values: Record<string, unknown> = {
      allLightsBrightness: 64,
      allThermostatsSetpoint: 19,
      allHeatersMode: "eco",
    };
    for (const key of EquipmentManager.VALID_ZONE_ORDER_KEYS) {
      const reached = await this.reaching(() =>
        this.equipments.executeZoneOrder([this.zoneId], key, values[key], BY_HAND),
      );
      const named = key in values ? written(key, values[key]) : key;
      if (reached.length > 0) lines.push(`${named} -> ${reached.join(" and ")}`);
    }
    return lines;
  }

  private intentService(): IntentService {
    return new IntentService({
      equipmentManager: this.equipments,
      eventBus: this.bus,
      settings: new SettingsManager(this.db),
      logger,
    });
  }

  /** The intents the equipment accepts in its present state, with a value to try each one. */
  private acceptedIntents(id: string): [EquipmentIntent, number | string | undefined][] {
    return this.intentService()
      .capabilities(this.equipments.getByIdWithDetails(id)!)
      .flatMap((c) => {
        const values =
          "values" in c
            ? c.values
            : "min" in c
              ? [c.min + Math.round((c.max - c.min) / 4)]
              : [undefined];
        return values.map((v): [EquipmentIntent, number | string | undefined] => [c.intent, v]);
      });
  }

  /**
   * Every intent the equipment accepts, and what it sends when the equipment is
   * on and when it is off. One house per intent: a gate remembers the last one.
   */
  static async intents(equipment: NetEquipment): Promise<string[]> {
    const enter = async <T>(state: State, act: (house: House, id: string) => T | Promise<T>) => {
      const house = new House(devicesIn(equipment.bindings));
      try {
        const id = house.install(equipment);
        house.play(state);
        return await act(house, id);
      } finally {
        house.close();
      }
    };
    const lines: string[] = [];
    for (const [intent, value] of await enter("on", (house, id) => house.acceptedIntents(id))) {
      const execute = (state: State) =>
        enter(state, async (house, id) => {
          let outcome = "";
          const reached = await house.reaching(async () => {
            const result = await house.intentService().execute(id, intent, value, BY_HAND);
            outcome = result.result === "refused" ? `refused, ${result.reason}` : result.result;
          });
          return reached.join(" and ") || outcome;
        });
      const [on, off] = [await execute("on"), await execute("off")];
      const named = value === undefined ? intent : `${intent}=${value}`;
      lines.push(`${named} -> ${on === off ? on : `${on} when on, ${off} when off`}`);
    }
    return lines;
  }

  /** What a recipe obtains from the light helpers. */
  async lightHelpers(id: string): Promise<string[]> {
    const ctx = {
      equipmentManager: this.equipments,
      dispatchOrder: (equipmentId: string, alias: string, value: unknown) =>
        this.equipments.executeOrder(equipmentId, alias, value, BY_HAND),
    } as unknown as RecipeContext;
    const reached = async (act: () => string[]) => {
      let errors: string[] = [];
      const sent = await this.reaching(() => (errors = act()));
      return sent.join(" and ") || (errors.length > 0 ? "no order found" : "nothing");
    };
    this.play("off");
    const litWhenOff = isAnyLightOn([id], ctx);
    this.play("on");
    return [
      `isAnyLightOn -> ${isAnyLightOn([id], ctx)} when on, ${litWhenOff} when off`,
      `turnOnLights -> ${await reached(() => turnOnLights([id], ctx))}`,
      `turnOffLights -> ${await reached(() => turnOffLights([id], ctx))}`,
      `setLightsBrightness(64) -> ${await reached(() => setLightsBrightness([id], ctx, 64))}`,
    ];
  }

  // ------------------------------------------------------------- Readings

  /** The zone's totals this equipment changes. */
  zoneTotals(): string {
    const totals = () => {
      const aggregator = new ZoneAggregator(this.zones, this.equipments, this.bus, logger);
      aggregator.computeAll();
      return { ...aggregator.getByZoneId(this.zoneId) } as Record<string, unknown>;
    };
    return Object.entries(totals())
      .filter(([key, value]) => {
        if (key === "motionSince" || typeof value === "object") return false;
        return value !== false && value !== 0;
      })
      .map(([key, value]) => `${key} ${value}`)
      .join(", ");
  }

  /**
   * What the arbiter reads of a flexible load a recipe switched on: its draw
   * while it runs, and whether it notices that it stopped.
   */
  arbiterOnLoad(id: string): string {
    const energyProfile = {
      class: "deferrable" as const,
      nominalPowerW: 123,
      minOnS: 60,
      minOffS: 60,
    };
    this.equipments.update(id, { energyProfile });
    return this.withArbiter({ "energy.arbiter.priority": JSON.stringify([id]) }, (arbiter) => {
      const seen = () => {
        const load = arbiter.getPublicState().loads.find((l) => l.equipmentId === id);
        return load ? `${load.state} ${load.watts} W` : "not a load";
      };
      this.play("off");
      this.bus.emit({
        type: "equipment.order.executed",
        equipmentId: id,
        orderAlias: "state",
        value: "ON",
        source: { kind: "recipe", instanceId: "net" },
      } as never);
      this.play("on");
      const running = seen();
      this.play("off");
      return `${running}, then ${seen()}`;
    });
  }

  /** What the arbiter reads of a home battery. */
  arbiterOnBattery(): string {
    return this.withArbiter({}, (arbiter) => {
      const seen = () => {
        const battery = arbiter.getPublicState().battery;
        return battery ? `${battery.powerW} W at ${battery.level} %` : "no battery";
      };
      this.play("on");
      const charging = seen();
      this.play("off");
      return `${charging}, then ${seen()}`;
    });
  }

  /** The surplus the arbiter reads of the main meter: imported counts below zero. */
  arbiterOnGrid(): string {
    return this.withArbiter({}, (arbiter) => {
      this.play("on");
      return `${arbiter.getPublicState().availableSurplusW} W`;
    });
  }

  private withArbiter(settings: Record<string, string>, read: (a: CapacityArbiter) => string) {
    const manager = new SettingsManager(this.db);
    for (const [key, value] of Object.entries({ "energy.arbiter.enabled": "true", ...settings })) {
      manager.set(key, value);
    }
    const arbiter = new CapacityArbiter(this.bus, manager, this.equipments, logger);
    // Its averages count the milliseconds between two readings: on a slow
    // machine 3,700 W read for 10 ms would make 1 W.
    const realNow = Date.now;
    const now = realNow();
    Date.now = () => now;
    try {
      arbiter.start();
      return read(arbiter);
    } finally {
      arbiter.stop();
      Date.now = realNow;
    }
  }

  /**
   * The energy side of an equipment that is on: whether the breakdown lists it
   * and with which power, and what Sowel derives when that lasts for a minute.
   */
  async energy(id: string): Promise<string> {
    this.play("on");
    const feed = await this.api().inject({ url: "/api/v1/equipments?role=submeter" });
    const listed = (feed.json() as EquipmentWithDetails[]).find((e) => e.id === id);
    const power = listed?.dataBindings.find((b) => b.alias === "power")?.value;
    const wh = this.derivedEnergy(id);
    return [
      listed ? `in the breakdown at ${power} W` : "not in the breakdown",
      wh === undefined ? "no energy derived" : `${wh} Wh derived in a minute`,
    ].join(", ");
  }

  private derivedEnergy(id: string): number | undefined {
    let now = Date.now();
    const points: number[] = [];
    const influx = { isConnected: () => true, writePoint: () => points.push(1) };
    const integrator = new PowerSubmeterIntegrator(
      this.db,
      this.bus,
      this.equipments,
      influx as unknown as InfluxClient,
      logger,
      { now: () => now, flushIntervalMs: 3_600_000 },
    );
    integrator.init();
    integrator.start();
    try {
      this.play("on");
      now += 60_000;
      integrator.flushAll();
    } finally {
      integrator.stop();
    }
    const row = this.db
      .prepare("SELECT cumulative_wh AS wh FROM submeter_integrator_state WHERE equipment_id = ?")
      .get(id) as { wh: number } | undefined;
    return row && Math.round(row.wh * 10) / 10;
  }
}

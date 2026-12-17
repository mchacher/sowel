import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Endpoint, ServerNode } from "@matter/main";
import { loadMatterJs } from "../matter/matter-runtime.js";
import type { BridgedEndpoint, BridgedEndpointSpec } from "../matter/matter-endpoints.js";
import { EquipmentOrderGateway } from "../matter/equipment-gateway.js";
import type Database from "better-sqlite3";
import { createLogger, type Logger } from "../core/logger.js";
import { EventBus } from "../core/event-bus.js";
import { SettingsManager } from "../core/settings-manager.js";
import { DeviceManager } from "../devices/device-manager.js";
import { EquipmentManager } from "../equipments/equipment-manager.js";
import { EquipmentStatusTracker } from "../equipments/equipment-status-tracker.js";
import { ZoneManager } from "../zones/zone-manager.js";
import { MatterExposureStore } from "../matter/matter-exposure-store.js";
import type { EngineEvent, EquipmentType } from "../shared/types.js";
import { createMigratedTestDb } from "./migrations.js";

// ============================================================
// Spec 236 — a Sowel core wired like production, with MQTT simulated: a fake
// zigbee2mqtt integration records `{ topic, payload }` the way the real plugin
// builds them (`zigbee2mqtt/<name>/set`, `{ [key]: value }`), and a test pushes
// device data and status the way the plugin does on `zigbee2mqtt/<name>` and
// `zigbee2mqtt/<name>/availability`.
// ============================================================

export const silentLogger = createLogger("silent").logger;

export interface RecordedMessage {
  topic: string;
  payload: Record<string, unknown>;
}

export interface MatterHarness {
  db: Database.Database;
  bus: EventBus;
  events: EngineEvent[];
  zones: ZoneManager;
  devices: DeviceManager;
  equipments: EquipmentManager;
  settings: SettingsManager;
  store: MatterExposureStore;
  tracker: EquipmentStatusTracker;
  /** What the fake MQTT plugin was asked to publish, in order. */
  mqtt: RecordedMessage[];
  /** Orders the annex dispatcher received (Solite equipments). */
  annexOrders: { equipmentId: string; alias: string; value: unknown }[];
  /** Make the next dispatches to the fake plugin fail. */
  failMqtt: { on: boolean };
  zoneId: string;
  seedLight(name: string, opts?: { type?: EquipmentType; state?: boolean | null }): SeededEquipment;
  seedShutter(
    name: string,
    opts?: {
      type?: "shutter" | "awning";
      position?: number | null | "none";
      positionOrder?: boolean;
      moveValues?: string[];
    },
  ): SeededEquipment;
  seedGate(
    name: string,
    opts?: { triggerValues?: string[]; sensor?: boolean; contact?: boolean | null },
  ): SeededEquipment;
  /** `zigbee2mqtt/<device>` — what the device reports. */
  pushData(deviceName: string, payload: Record<string, unknown>): void;
  /** `zigbee2mqtt/<device>/availability`. */
  setAvailability(deviceName: string, online: boolean): void;
  /** Mark an equipment as brought by a Solite box (its orders then go to the annex dispatcher). */
  makeAnnex(equipmentId: string, annexName?: string): void;
  close(): void;
}

export interface SeededEquipment {
  equipmentId: string;
  deviceName: string;
}

export function createMatterHarness(): MatterHarness {
  const db = createMigratedTestDb();
  const bus = new EventBus(silentLogger);
  const events: EngineEvent[] = [];
  bus.on((e) => events.push(e));
  const zones = new ZoneManager(db, bus, silentLogger);
  zones.ensureRootZone();
  const zone = zones.create({ name: "Salon" });
  const devices = new DeviceManager(db, bus, silentLogger);
  const mqtt: RecordedMessage[] = [];
  const failMqtt = { on: false };

  const plugin = {
    id: "zigbee2mqtt",
    getStatus: () => "connected" as const,
    getPollingInfo: () => null,
    executeOrder: async (device: { name: string }, key: string, value: unknown) => {
      if (failMqtt.on) throw new Error("MQTT broker unreachable");
      mqtt.push({ topic: `zigbee2mqtt/${device.name}/set`, payload: { [key]: value } });
    },
  };
  const registry = {
    getById: () => plugin,
    dispatchOrder: async (_id: string, device: { name: string }, key: string, value: unknown) =>
      plugin.executeOrder(device, key, value),
  };
  const equipments = new EquipmentManager(db, bus, registry as never, devices, silentLogger);
  const annexOrders: MatterHarness["annexOrders"] = [];
  equipments.setAnnexOrderDispatcher({
    sendOrder: async (equipmentId, alias, value) => {
      annexOrders.push({ equipmentId, alias, value });
      return { ok: true };
    },
  });
  const tracker = new EquipmentStatusTracker(equipments, bus, silentLogger);
  tracker.start();
  const store = new MatterExposureStore(db, equipments, zones, bus);

  function seedDevice(
    name: string,
    data: { key: string; type: string; category: string; value?: unknown; enumValues?: string[] }[],
    orders: {
      key: string;
      type: string;
      category: string | null;
      enumValues?: string[];
      valueOn?: string;
      valueOff?: string;
    }[],
  ): { deviceId: string; dataIds: string[]; orderIds: string[] } {
    const deviceId = randomUUID();
    db.prepare(
      `INSERT INTO devices (id, mqtt_base_topic, mqtt_name, name, source, status, integration_id, source_device_id)
       VALUES (?, ?, ?, ?, 'zigbee2mqtt', 'online', 'zigbee2mqtt', ?)`,
    ).run(deviceId, `zigbee2mqtt/${name}`, name, name, name);
    const dataIds: string[] = [];
    for (const d of data) {
      const id = randomUUID();
      db.prepare(
        `INSERT INTO device_data (id, device_id, key, type, category, value, enum_values)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        deviceId,
        d.key,
        d.type,
        d.category,
        d.value === undefined ? null : JSON.stringify(d.value),
        d.enumValues ? JSON.stringify(d.enumValues) : null,
      );
      dataIds.push(id);
    }
    const orderIds: string[] = [];
    for (const o of orders) {
      const id = randomUUID();
      db.prepare(
        `INSERT INTO device_orders (id, device_id, key, type, category, enum_values, value_on, value_off)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        deviceId,
        o.key,
        o.type,
        o.category,
        o.enumValues ? JSON.stringify(o.enumValues) : null,
        o.valueOn !== undefined ? JSON.stringify(o.valueOn) : null,
        o.valueOff !== undefined ? JSON.stringify(o.valueOff) : null,
      );
      orderIds.push(id);
    }
    return { deviceId, dataIds, orderIds };
  }

  return {
    db,
    bus,
    events,
    zones,
    devices,
    equipments,
    settings: new SettingsManager(db),
    store,
    tracker,
    mqtt,
    annexOrders,
    failMqtt,
    zoneId: zone.id,

    seedLight(name, opts = {}) {
      // A zigbee2mqtt relay: boolean `state`, wire values ON / OFF.
      const { dataIds, orderIds } = seedDevice(
        name,
        [
          {
            key: "state",
            type: "boolean",
            category: "light_state",
            ...(opts.state !== null && { value: opts.state ?? false }),
          },
        ],
        [
          {
            key: "state",
            type: "boolean",
            category: "light_toggle",
            valueOn: "ON",
            valueOff: "OFF",
          },
        ],
      );
      const eq = equipments.create({ name, type: opts.type ?? "light_onoff", zoneId: zone.id });
      equipments.addDataBinding(eq.id, dataIds[0]!, "state");
      equipments.addOrderBinding(eq.id, orderIds[0]!, "state");
      tracker.recompute(); // first observation: seeds the status cache, so a later change is an event
      return { equipmentId: eq.id, deviceName: name };
    },

    seedShutter(name, opts = {}) {
      const moveValues = opts.moveValues ?? ["OPEN", "CLOSE", "STOP"];
      const hasReading = opts.position !== "none";
      const { dataIds, orderIds } = seedDevice(
        name,
        hasReading
          ? [
              {
                key: "position",
                type: "number",
                category: "shutter_position",
                ...(opts.position !== null &&
                  opts.position !== undefined && { value: opts.position }),
              },
            ]
          : [],
        [
          { key: "state", type: "enum", category: "shutter_move", enumValues: moveValues },
          ...(opts.positionOrder
            ? [{ key: "position", type: "number", category: "set_shutter_position" }]
            : []),
        ],
      );
      const eq = equipments.create({ name, type: opts.type ?? "shutter", zoneId: zone.id });
      if (hasReading) equipments.addDataBinding(eq.id, dataIds[0]!, "position");
      equipments.addOrderBinding(eq.id, orderIds[0]!, "state");
      if (opts.positionOrder) equipments.addOrderBinding(eq.id, orderIds[1]!, "position");
      tracker.recompute();
      return { equipmentId: eq.id, deviceName: name };
    },

    seedGate(name, opts = {}) {
      const withSensor = opts.sensor !== false;
      const { dataIds, orderIds } = seedDevice(
        name,
        withSensor
          ? [
              {
                key: "contact",
                type: "boolean",
                category: "contact_door",
                ...(opts.contact !== null && opts.contact !== undefined && { value: opts.contact }),
              },
            ]
          : [],
        [
          {
            key: "command",
            type: "enum",
            category: "gate_trigger",
            enumValues: opts.triggerValues ?? ["pulse"],
          },
        ],
      );
      const eq = equipments.create({ name, type: "gate", zoneId: zone.id });
      if (withSensor) equipments.addDataBinding(eq.id, dataIds[0]!, "contact");
      equipments.addOrderBinding(eq.id, orderIds[0]!, "command");
      tracker.recompute();
      return { equipmentId: eq.id, deviceName: name };
    },

    pushData(deviceName, payload) {
      devices.updateDeviceData("zigbee2mqtt", deviceName, payload);
    },

    setAvailability(deviceName, online) {
      devices.updateDeviceStatus("zigbee2mqtt", deviceName, online ? "online" : "offline");
    },

    makeAnnex(equipmentId, annexName = "Garage box") {
      const annexId = randomUUID();
      db.prepare(
        `INSERT INTO annexes (id, name, box_name, address, token, parent_zone_id, attached_at)
         VALUES (?, ?, ?, '10.0.0.9', 'secret', ?, ?)`,
      ).run(annexId, annexName, `box-${annexId.slice(0, 6)}`, zone.id, new Date().toISOString());
      db.prepare("UPDATE equipments SET annex_id = ?, annex_remote_id = ? WHERE id = ?").run(
        annexId,
        `remote-${equipmentId.slice(0, 6)}`,
        equipmentId,
      );
    },

    close() {
      tracker.destroy();
      equipments.destroy();
      db.close();
    },
  };
}

export async function waitFor(check: () => boolean, ms = 4000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}

// ------------------------------------------------------------
// A real matter.js node, for the tests of the behaviors (no controller needed:
// a command is invoked through `endpoint.act(...)`).
// ------------------------------------------------------------

export interface TestNode {
  node: ServerNode;
  aggregator: Endpoint;
  dir: string;
  /** Add a bridged endpoint wired to Sowel through the real gateway. */
  addEndpoint(
    h: MatterHarness,
    spec: Omit<BridgedEndpointSpec, "onOff" | "covering" | "reachable" | "logger"> & {
      reachable?: boolean;
      logger?: Logger;
    },
  ): Promise<BridgedEndpoint>;
  close(): Promise<void>;
}

export async function startTestNode(): Promise<TestNode> {
  const dir = mkdtempSync(join(tmpdir(), "sowel-matter-test-"));
  const matter = await loadMatterJs(silentLogger, dir);
  const { AggregatorEndpoint } = await import("@matter/main/endpoints/aggregator");
  // Loaded only now: matter.js fixes its Node.js settings the first time it is imported.
  const { createBridgedEndpoint } = await import("../matter/matter-endpoints.js");
  const node = await matter.ServerNode.create({
    id: "sowel",
    network: { port: 0 },
    commissioning: { passcode: 34970112, discriminator: 1234 },
    productDescription: { name: "Test bridge", deviceType: AggregatorEndpoint.deviceType },
    basicInformation: {
      vendorName: "Sowel",
      vendorId: matter.VendorId(0xfff1),
      nodeLabel: "Test bridge",
      productName: "Test bridge",
      productId: 0x8000,
      serialNumber: "test",
      uniqueId: "test-bridge",
    },
  });
  const aggregator = new matter.Endpoint(AggregatorEndpoint, { id: "aggregator" });
  await node.add(aggregator);
  return {
    node,
    aggregator,
    dir,
    async addEndpoint(h, spec) {
      const gateway = new EquipmentOrderGateway(h.equipments, silentLogger, h.bus);
      const bridged = createBridgedEndpoint({
        reachable: true,
        logger: silentLogger,
        ...spec,
        onOff: gateway,
        covering: gateway,
      });
      await aggregator.add(bridged.endpoint);
      return bridged;
    },
    async close() {
      await node.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/**
 * An endpoint seen without its device type: one test helper serves five kinds
 * of device, so the typed `agent.onOff` / `agent.windowCovering` are not known.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface LooseEndpoint {
  act<T>(fn: (agent: any) => T): Promise<Awaited<T>>;
  readonly state: any;
  readonly number: number;
}

export function loose(endpoint: unknown): LooseEndpoint {
  return endpoint as LooseEndpoint;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

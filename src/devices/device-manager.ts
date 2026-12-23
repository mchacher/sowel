import { randomUUID, createHash } from "node:crypto";
import { toISOUtc } from "../core/database.js";

/**
 * Generate a deterministic UUID-shaped ID from input parts.
 * Same inputs always produce the same ID.
 */
function deterministicId(...parts: string[]): string {
  const hex = createHash("sha256").update(parts.join(":")).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
import type Database from "better-sqlite3";
import type { Logger } from "../core/logger.js";
import type { EventBus } from "../core/event-bus.js";
import type {
  Device,
  DeviceData,
  DeviceOrder,
  DeviceWithDetails,
  DeviceSource,
  DataType,
  DataCategory,
  OrderCategory,
  PowerSource,
  EngineEvent,
} from "../shared/types.js";
import { CATEGORY_EXPECTED_TYPE, PROPERTY_TO_CATEGORY } from "../shared/constants.js";
import { parseWireValue } from "../shared/order-wire-value.js";
import { isCategoryTypeMismatch, normalizeValue } from "../shared/value-normalization.js";
import { ReadingCadenceTracker } from "./reading-cadence.js";
import {
  ANNEX_OWNED_STATUS,
  SOLITE_INTEGRATION_ID,
  annexIdOfDevice,
  annexNameOf,
  managedByAnnexMessage,
} from "../shared/annex-ownership.js";

/** Parse a device_data.enum_values JSON column, tolerating malformed content. */
function parseEnumValues(raw: string | null): string[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as string[]) : null;
  } catch {
    return null;
  }
}

export interface DiscoveredDevice {
  ieeeAddress?: string;
  friendlyName: string;
  manufacturer?: string;
  model?: string;
  /**
   * Spec 143 — how the device is powered, when the integration knows it
   * (Zigbee2MQTT reports `power_source`). Omitted = `unknown`.
   */
  powerSource?: PowerSource;
  data: {
    key: string;
    type: DataType;
    category: DataCategory;
    unit?: string;
    enumValues?: string[];
    /** Wire literals of a boolean reading, when the integration knows them. */
    valueOn?: string | number | boolean;
    valueOff?: string | number | boolean;
  }[];
  orders: {
    key: string;
    type: DataType;
    category?: string;
    min?: number;
    max?: number;
    /** Spec 236 — resolution of a numeric order; anything but a number > 0 is ignored. */
    step?: number;
    enumValues?: string[];
    unit?: string;
    valueOn?: string | number | boolean;
    valueOff?: string | number | boolean;
  }[];
  rawExpose?: unknown;
}

export class DeviceManager {
  private db: Database.Database;
  private logger: Logger;
  private eventBus: EventBus;

  // Prepared statements
  private stmts: ReturnType<typeof this.prepareStatements>;
  /** Warn-once dedupe for type-contract violations (spec 150), keyed
   *  `coerce:<deviceId>:<key>` (runtime value) or `decl:<deviceId>:<key>`
   *  (discovery declaration). Process-lifetime on purpose: chatty devices
   *  would otherwise flood the log on every report. */
  private typeWarnings = new Set<string>();
  /**
   * How often each device_data row actually reports (spec 175). Owned here
   * because this is where arrivals land, whatever integration produced them;
   * read by the freshness budget provider wired in `index.ts`.
   */
  readonly cadence = new ReadingCadenceTracker();

  /** Device id → integration id, for the devices set offline by {@link presumeOffline}. */
  private readonly presumedOffline = new Map<string, string>();

  constructor(db: Database.Database, eventBus: EventBus, logger: Logger) {
    this.db = db;
    this.eventBus = eventBus;
    this.logger = logger.child({ module: "device-manager" });
    this.stmts = this.prepareStatements();
    this.writeMessage = this.buildWriteMessage();
  }

  private prepareStatements() {
    return {
      findDeviceBySource: this.db.prepare<[string, string]>(
        "SELECT * FROM devices WHERE integration_id = ? AND source_device_id = ?",
      ),
      insertDevice: this.db.prepare(
        `INSERT INTO devices (id, integration_id, source_device_id, name, manufacturer, model, ieee_address, source, status, power_source, raw_expose)
         VALUES (@id, @integrationId, @sourceDeviceId, @name, @manufacturer, @model, @ieeeAddress, @source, @status, @powerSource, @rawExpose)`,
      ),
      updateDeviceDiscovery: this.db.prepare(
        `UPDATE devices SET name = @name, manufacturer = @manufacturer, model = @model,
         ieee_address = @ieeeAddress, power_source = @powerSource, raw_expose = @rawExpose,
         updated_at = datetime('now')
         WHERE id = @id`,
      ),
      updateDeviceName: this.db.prepare(
        "UPDATE devices SET name = ?, updated_at = datetime('now') WHERE id = ?",
      ),
      updateDeviceZone: this.db.prepare(
        "UPDATE devices SET zone_id = ?, updated_at = datetime('now') WHERE id = ?",
      ),
      updateDeviceStatus: this.db.prepare(
        "UPDATE devices SET status = ?, last_seen = datetime('now'), updated_at = datetime('now') WHERE id = ?",
      ),
      updateDeviceLastSeen: this.db.prepare(
        "UPDATE devices SET last_seen = datetime('now') WHERE id = ?",
      ),
      deleteDevice: this.db.prepare("DELETE FROM devices WHERE id = ?"),
      getAllDevices: this.db.prepare("SELECT * FROM devices ORDER BY name"),
      getDeviceById: this.db.prepare("SELECT * FROM devices WHERE id = ?"),
      getDeviceData: this.db.prepare("SELECT * FROM device_data WHERE device_id = ? ORDER BY key"),
      getDeviceOrders: this.db.prepare(
        "SELECT * FROM device_orders WHERE device_id = ? ORDER BY key",
      ),
      findDeviceDataByKey: this.db.prepare<[string, string]>(
        "SELECT * FROM device_data WHERE device_id = ? AND key = ?",
      ),
      findDeviceDataByDeviceAndKey: this.db.prepare<[string, string]>(
        "SELECT * FROM device_data WHERE device_id = ? AND key = ?",
      ),
      insertDeviceData: this.db.prepare(
        `INSERT INTO device_data (id, device_id, key, type, category, unit, enum_values, value_on, value_off)
         VALUES (@id, @deviceId, @key, @type, @category, @unit, @enumValues, @valueOn, @valueOff)`,
      ),
      updateDeviceDataDef: this.db.prepare(
        "UPDATE device_data SET type = ?, category = ?, unit = ?, enum_values = ?, value_on = ?, value_off = ? WHERE id = ?",
      ),
      updateDeviceDataValue: this.db.prepare(
        "UPDATE device_data SET value = ?, last_updated = datetime('now'), last_changed = CASE WHEN value IS NOT ? OR category = 'action' THEN datetime('now') ELSE last_changed END WHERE id = ?",
      ),
      deleteDeviceDataById: this.db.prepare("DELETE FROM device_data WHERE id = ?"),
      getDeviceDataIds: this.db.prepare("SELECT id, key FROM device_data WHERE device_id = ?"),
      countDataBindingsForDeviceData: this.db.prepare<[string]>(
        "SELECT COUNT(*) AS c FROM data_bindings WHERE device_data_id = ?",
      ),
      findDeviceOrderByDeviceAndKey: this.db.prepare<[string, string]>(
        "SELECT * FROM device_orders WHERE device_id = ? AND key = ?",
      ),
      insertDeviceOrder: this.db.prepare(
        `INSERT INTO device_orders (id, device_id, key, type, category, min_value, max_value, step_value, enum_values, unit, value_on, value_off)
         VALUES (@id, @deviceId, @key, @type, @category, @min, @max, @step, @enumValues, @unit, @valueOn, @valueOff)`,
      ),
      updateDeviceOrderDef: this.db.prepare(
        "UPDATE device_orders SET type = ?, category = ?, min_value = ?, max_value = ?, step_value = ?, enum_values = ?, unit = ?, value_on = ?, value_off = ? WHERE id = ?",
      ),
      deleteDeviceOrderById: this.db.prepare("DELETE FROM device_orders WHERE id = ?"),
      getDeviceOrderIds: this.db.prepare("SELECT id, key FROM device_orders WHERE device_id = ?"),
      countOrderBindingsForDeviceOrder: this.db.prepare<[string]>(
        "SELECT COUNT(*) AS c FROM order_bindings WHERE device_order_id = ?",
      ),
      countDevices: this.db.prepare("SELECT COUNT(*) as count FROM devices"),
      countByStatus: this.db.prepare(
        "SELECT status, COUNT(*) as count FROM devices GROUP BY status",
      ),
    };
  }

  /**
   * Upsert a device from integration discovery.
   * Creates the device if new, updates metadata if existing.
   * Always refreshes Data and Orders definitions.
   */
  upsertFromDiscovery(
    integrationId: string,
    source: DeviceSource,
    discovered: DiscoveredDevice,
  ): void {
    const { deviceId, created } = this.upsertCore(integrationId, source, discovered, null);

    if (created) {
      const device = this.getById(deviceId);
      if (device) {
        this.logger.info(
          {
            deviceId,
            name: discovered.friendlyName,
            manufacturer: discovered.manufacturer,
            model: discovered.model,
          },
          "Device discovered",
        );
        this.eventBus.emit({ type: "device.discovered", device });
      }
    }
  }

  /** Set once the mirror's writer was handed out (spec 230). */
  #mirrorWriterTaken = false;

  /**
   * Spec 230 — the annex mirror's writer: the only way past the owners'
   * guard. Handed out once, to the mirror built in `src/index.ts`; a second
   * call throws, so no other caller (a recipe holding this manager) gets one.
   */
  takeMirrorWriter(): DeviceMirrorWriter {
    if (this.#mirrorWriterTaken) throw new Error("DeviceManager mirror writer already taken");
    this.#mirrorWriterTaken = true;
    return {
      mirrorUpsert: (...args) => this.#mirrorUpsert(...args),
      mirrorRemove: (...args) => this.#mirrorRemove(...args),
    };
  }

  /**
   * Spec 230 — the annex mirror's entry point: the device of a box, under the
   * `solite` integration, with the box's name (which `upsertFromDiscovery`
   * would not set on an existing device). Runs inside the mirror's
   * transaction and returns the events to emit after its commit.
   */
  #mirrorUpsert(discovered: DiscoveredDevice, name: string): EngineEvent[] {
    const { deviceId, created } = this.upsertCore(
      SOLITE_INTEGRATION_ID,
      SOLITE_INTEGRATION_ID,
      discovered,
      name,
    );
    if (!created) return [];
    const device = this.getById(deviceId);
    return device ? [{ type: "device.discovered", device }] : [];
  }

  /**
   * Spec 230 — the annex mirror's entry point: a device the box no longer
   * has. Returns the event to emit after the mirror's commit.
   */
  #mirrorRemove(sourceDeviceId: string): EngineEvent[] {
    const existing = this.stmts.findDeviceBySource.get(SOLITE_INTEGRATION_ID, sourceDeviceId) as
      DeviceRow | undefined;
    if (!existing) return [];
    const dataIds = this.stmts.getDeviceDataIds.all(existing.id) as { id: string; key: string }[];
    this.stmts.deleteDevice.run(existing.id);
    for (const row of dataIds) this.cadence.forget(row.id);
    return [{ type: "device.removed", deviceId: existing.id, deviceName: existing.name }];
  }

  /**
   * The writes of a discovery, in one transaction (a savepoint when the
   * caller already holds one). `name` set: the device takes it (the annex
   * mirror); null: a new device is named by its source id and an existing one
   * keeps its name.
   */
  private upsertCore(
    integrationId: string,
    source: DeviceSource,
    discovered: DiscoveredDevice,
    name: string | null,
  ): { deviceId: string; created: boolean } {
    const existing = this.stmts.findDeviceBySource.get(integrationId, discovered.friendlyName) as
      DeviceRow | undefined;

    const deviceId = existing?.id ?? randomUUID();

    const upsert = this.db.transaction(() => {
      if (existing) {
        // Update device metadata (preserve user-edited name if it was changed)
        this.stmts.updateDeviceDiscovery.run({
          id: deviceId,
          name: name ?? existing.name, // Keep existing name
          manufacturer: discovered.manufacturer ?? null,
          model: discovered.model ?? null,
          ieeeAddress: discovered.ieeeAddress ?? null,
          // A plugin that stops declaring it (downgrade) keeps the last known
          // value rather than losing it — only an explicit declaration writes.
          powerSource: discovered.powerSource ?? existing.power_source ?? "unknown",
          rawExpose: discovered.rawExpose ? JSON.stringify(discovered.rawExpose) : null,
        });
      } else {
        // Insert new device
        this.stmts.insertDevice.run({
          id: deviceId,
          integrationId,
          sourceDeviceId: discovered.friendlyName,
          name: name ?? discovered.friendlyName, // Default name = friendly name
          manufacturer: discovered.manufacturer ?? null,
          model: discovered.model ?? null,
          ieeeAddress: discovered.ieeeAddress ?? null,
          source,
          status: "unknown",
          powerSource: discovered.powerSource ?? "unknown",
          rawExpose: discovered.rawExpose ? JSON.stringify(discovered.rawExpose) : null,
        });
      }

      // Sync Data definitions: upsert by (device_id, key) to preserve stable IDs
      const discoveredDataKeys = new Set(discovered.data.map((d) => d.key));
      for (const d of discovered.data) {
        // Spec 150 — flag declarations contradicting the category's canonical
        // type (warn only; the row is created as declared).
        const expectedType = CATEGORY_EXPECTED_TYPE[d.category];
        if (expectedType && isCategoryTypeMismatch(expectedType, d.type, d.enumValues)) {
          const warnKey = `decl:${deviceId}:${d.key}`;
          if (!this.typeWarnings.has(warnKey)) {
            this.typeWarnings.add(warnKey);
            this.logger.warn(
              { deviceId, key: d.key, category: d.category, declaredType: d.type, expectedType },
              "Declared data type contradicts category contract",
            );
          }
        }
        const existingData = this.stmts.findDeviceDataByDeviceAndKey.get(deviceId, d.key) as
          { id: string } | undefined;
        const enumJson = d.enumValues ? JSON.stringify(d.enumValues) : null;
        // JSON-encoded like the order columns, so "ON" and true round-trip
        // distinctly instead of collapsing into the same TEXT.
        const onJson = d.valueOn !== undefined ? JSON.stringify(d.valueOn) : null;
        const offJson = d.valueOff !== undefined ? JSON.stringify(d.valueOff) : null;
        if (existingData) {
          this.stmts.updateDeviceDataDef.run(
            d.type,
            d.category,
            d.unit ?? null,
            enumJson,
            onJson,
            offJson,
            existingData.id,
          );
        } else {
          this.stmts.insertDeviceData.run({
            id: deterministicId(deviceId, "data", d.key),
            deviceId,
            key: d.key,
            type: d.type,
            category: d.category,
            unit: d.unit ?? null,
            enumValues: enumJson,
            valueOn: onJson,
            valueOff: offJson,
          });
        }
      }
      // Remove stale data entries no longer exposed by the device — but keep
      // rows currently bound to an equipment, otherwise a transient or partial
      // discovery announcement (e.g. plugin reconnect mid-boot) would cascade-
      // delete equipment data bindings and leave equipments orphaned.
      const existingDataRows = this.stmts.getDeviceDataIds.all(deviceId) as {
        id: string;
        key: string;
      }[];
      for (const row of existingDataRows) {
        if (discoveredDataKeys.has(row.key)) continue;
        const bound = this.stmts.countDataBindingsForDeviceData.get(row.id) as
          { c: number } | undefined;
        if (bound && bound.c > 0) {
          this.logger.info(
            { deviceId, dataId: row.id, key: row.key },
            "Stale device data kept (bound to equipment)",
          );
          continue;
        }
        this.stmts.deleteDeviceDataById.run(row.id);
        this.cadence.forget(row.id);
      }

      // Sync Orders definitions: upsert by (device_id, key) to preserve stable IDs
      const discoveredOrderKeys = new Set(discovered.orders.map((o) => o.key));
      for (const o of discovered.orders) {
        const existingOrder = this.stmts.findDeviceOrderByDeviceAndKey.get(deviceId, o.key) as
          { id: string } | undefined;
        if (existingOrder) {
          this.stmts.updateDeviceOrderDef.run(
            o.type,
            o.category ?? null,
            o.min ?? null,
            o.max ?? null,
            positiveStep(o.step),
            o.enumValues ? JSON.stringify(o.enumValues) : null,
            o.unit ?? null,
            o.valueOn !== undefined ? JSON.stringify(o.valueOn) : null,
            o.valueOff !== undefined ? JSON.stringify(o.valueOff) : null,
            existingOrder.id,
          );
        } else {
          this.stmts.insertDeviceOrder.run({
            id: deterministicId(deviceId, "order", o.key),
            deviceId,
            key: o.key,
            type: o.type,
            category: o.category ?? null,
            min: o.min ?? null,
            max: o.max ?? null,
            step: positiveStep(o.step),
            enumValues: o.enumValues ? JSON.stringify(o.enumValues) : null,
            unit: o.unit ?? null,
            valueOn: o.valueOn !== undefined ? JSON.stringify(o.valueOn) : null,
            valueOff: o.valueOff !== undefined ? JSON.stringify(o.valueOff) : null,
          });
        }
      }
      // Remove stale order entries no longer exposed by the device — but keep
      // rows currently bound to an equipment (same rationale as for data
      // bindings above; see spec 109 for the pool-cover incident).
      const existingOrderRows = this.stmts.getDeviceOrderIds.all(deviceId) as {
        id: string;
        key: string;
      }[];
      for (const row of existingOrderRows) {
        if (discoveredOrderKeys.has(row.key)) continue;
        const bound = this.stmts.countOrderBindingsForDeviceOrder.get(row.id) as
          { c: number } | undefined;
        if (bound && bound.c > 0) {
          this.logger.info(
            { deviceId, orderId: row.id, key: row.key },
            "Stale device order kept (bound to equipment)",
          );
          continue;
        }
        this.stmts.deleteDeviceOrderById.run(row.id);
      }
    });

    upsert();
    return { deviceId, created: !existing };
  }

  /**
   * Remove a device from DB when it disappears from an integration.
   */
  markRemoved(integrationId: string, sourceDeviceId: string): void {
    const existing = this.stmts.findDeviceBySource.get(integrationId, sourceDeviceId) as
      DeviceRow | undefined;
    if (existing) {
      this.stmts.deleteDevice.run(existing.id);
      this.logger.warn(
        { deviceId: existing.id, name: sourceDeviceId },
        "Device removed — deleted from DB",
      );
      this.eventBus.emit({
        type: "device.removed",
        deviceId: existing.id,
        deviceName: existing.name,
      });
    }
  }

  /**
   * Remove all devices for an integration that are NOT in the active set.
   * Called after processing device discovery to clean up stale DB entries.
   */
  removeStaleDevices(integrationId: string, activeDeviceIds: Set<string>): void {
    const allDevices = this.db
      .prepare("SELECT id, source_device_id, name FROM devices WHERE integration_id = ?")
      .all(integrationId) as { id: string; source_device_id: string; name: string }[];

    // Safety guard: refuse to purge all devices when the active set is empty
    // but devices exist in DB — this indicates a failed or empty discovery response
    if (activeDeviceIds.size === 0 && allDevices.length > 0) {
      this.logger.warn(
        { integrationId, existingCount: allDevices.length },
        "Skipping stale device cleanup — active set is empty, likely incomplete discovery",
      );
      return;
    }

    for (const device of allDevices) {
      if (!activeDeviceIds.has(device.source_device_id)) {
        this.stmts.deleteDevice.run(device.id);
        this.logger.warn(
          { deviceId: device.id, name: device.source_device_id },
          "Stale device cleaned up — not in integration device list",
        );
        this.eventBus.emit({
          type: "device.removed",
          deviceId: device.id,
          deviceName: device.name,
        });
      }
    }
  }

  /**
   * Update device data values from an incoming data payload.
   * Emits events for each data change.
   */
  updateDeviceData(
    integrationId: string,
    sourceDeviceId: string,
    payload: Record<string, unknown>,
    /** Optional source timestamp (epoch seconds) for aligned time-series writes. */
    sourceTimestamp?: number,
  ): void {
    const device = this.stmts.findDeviceBySource.get(integrationId, sourceDeviceId) as
      DeviceRow | undefined;
    if (!device) return;

    // Issue #697 — one transaction per MESSAGE, not one per data point.
    //
    // These writes used to run in autocommit, so a Zigbee message carrying ten
    // attributes was eleven or twelve separate transactions and as many WAL
    // frames. Measured against this very code path: 10x fewer WAL bytes and
    // ~2.5x faster per message.
    //
    // Events are collected here and emitted AFTER the transaction commits,
    // which matters for more than write volume: several trackers re-read every
    // binding of an equipment (`getDataBindingsWithValues`), so emitting
    // between writes made them observe a partially applied message — key 1's
    // event firing while keys 2..N still held their previous values, once per
    // key. Emitting after the commit gives every consumer a consistent
    // snapshot. It also keeps the handlers OUT of the write transaction:
    // emitting inside it would pull the whole reactive pipeline (equipment,
    // zones, recipes, Influx, MQTT) and half a dozen handler DB writes into
    // the device write lock, and make them part of the message's atomic unit.
    const events: EngineEvent[] = [];

    this.writeMessage(device, payload, events, sourceTimestamp);

    for (const event of events) this.eventBus.emit(event);
  }

  /** Built once in the constructor: `db.transaction()` allocates wrapper
   *  functions on every call, which is ~5 % of this hot path per message. */
  private readonly writeMessage: (
    device: DeviceRow,
    payload: Record<string, unknown>,
    events: EngineEvent[],
    sourceTimestamp?: number,
  ) => void;

  private buildWriteMessage() {
    return this.db.transaction(
      (
        device: DeviceRow,
        payload: Record<string, unknown>,
        events: EngineEvent[],
        sourceTimestamp?: number,
      ) => {
        // A device sending data is online — update status and last_seen
        this.stmts.updateDeviceLastSeen.run(device.id);
        events.push({
          type: "device.heartbeat",
          deviceId: device.id,
          timestamp: new Date().toISOString(),
        });
        this.presumedOffline.delete(device.id);
        if (device.status !== "online") {
          this.stmts.updateDeviceStatus.run("online", device.id);
          events.push({
            type: "device.status_changed",
            deviceId: device.id,
            deviceName: device.name,
            status: "online",
          });
        }

        this.writePayload(device, payload, events, sourceTimestamp);
      },
    );
  }

  /** Per-key writes of one message. Runs inside the #697 transaction. */
  private writePayload(
    device: DeviceRow,
    payload: Record<string, unknown>,
    events: EngineEvent[],
    sourceTimestamp?: number,
  ): void {
    for (const [key, value] of Object.entries(payload)) {
      // Per-key guard. Everything here runs inside the message transaction, so
      // without it one unserializable attribute (a BigInt from a Modbus-style
      // plugin reaches JSON.stringify below and throws) would roll back the
      // WHOLE message — including `last_seen` and the heartbeat, which are
      // logically independent of payload validity. The device would then be
      // transmitting fine yet marked permanently offline. Skip the poison key,
      // keep the rest of the message and the liveness signal.
      try {
        this.writeDataPoint(device, key, value, events, sourceTimestamp);
      } catch (err) {
        this.logger.error({ err, deviceId: device.id, key }, "Failed to store device data point");
      }
    }
  }

  /** One key of one message. Throws only on genuinely unusable input. */
  private writeDataPoint(
    device: DeviceRow,
    key: string,
    value: unknown,
    events: EngineEvent[],
    sourceTimestamp?: number,
  ): void {
    {
      let dataRow = this.stmts.findDeviceDataByKey.get(device.id, key) as DeviceDataRow | undefined;

      // Auto-create device_data for known properties missing from exposes (e.g. Tuya battery)
      if (!dataRow) {
        const category = PROPERTY_TO_CATEGORY[key];
        if (!category) return; // Truly unknown property, skip
        const dataType: DataType =
          typeof value === "boolean" ? "boolean" : typeof value === "number" ? "number" : "text";
        const unit =
          category === "battery"
            ? "%"
            : category === "temperature"
              ? "°C"
              : category === "humidity"
                ? "%"
                : category === "pressure"
                  ? "hPa"
                  : category === "luminosity"
                    ? "lx"
                    : category === "voltage"
                      ? "V"
                      : undefined;
        const id = deterministicId(device.id, "data", key);
        this.stmts.insertDeviceData.run({
          id,
          deviceId: device.id,
          key,
          type: dataType,
          category,
          unit: unit ?? null,
          enumValues: null,
          // Auto-created from a raw payload: no expose to read the pair from.
          valueOn: null,
          valueOff: null,
        });
        this.logger.info(
          { deviceId: device.id, key, category },
          "Auto-created device_data from payload",
        );
        dataRow = this.stmts.findDeviceDataByKey.get(device.id, key) as DeviceDataRow | undefined;
        if (!dataRow) return;
      }

      // Spec 150 — single normalization point: coerce the raw plugin value to
      // the declared type before persisting and before any event leaves here,
      // so DB, event bus, WebSocket and history all see the same stable type.
      const normalized = normalizeValue(
        value,
        dataRow.type as DataType,
        parseEnumValues(dataRow.enum_values),
        parseWireValue(dataRow.value_on),
        parseWireValue(dataRow.value_off),
      );
      if (normalized.flagged) {
        const warnKey = `coerce:${device.id}:${key}`;
        if (!this.typeWarnings.has(warnKey)) {
          this.typeWarnings.add(warnKey);
          this.logger.warn(
            { deviceId: device.id, key, declaredType: dataRow.type, value },
            "Device value does not match declared type; stored raw",
          );
        }
      }
      const normalizedValue = normalized.value;

      const serialized = JSON.stringify(normalizedValue);
      const previous = dataRow.value;

      this.stmts.updateDeviceDataValue.run(serialized, serialized, dataRow.id);
      // Same instant the row's `last_updated` moves, so the observed cadence
      // describes exactly the arrivals freshness is judged against (spec 175).
      this.cadence.record(dataRow.id);

      events.push({
        type: "device.data.updated",
        deviceId: device.id,
        deviceName: device.name,
        dataId: dataRow.id,
        key,
        value: normalizedValue,
        previous: previous !== null ? JSON.parse(previous) : null,
        timestamp: new Date().toISOString(),
        ...(sourceTimestamp !== undefined && { sourceTimestamp }),
      });
    }
  }

  /**
   * Update device status.
   * "online" / "offline" → update status in DB.
   * Device data and bindings are preserved across offline/online transitions.
   */
  updateDeviceStatus(
    integrationId: string,
    sourceDeviceId: string,
    status: "online" | "offline",
  ): void {
    const device = this.stmts.findDeviceBySource.get(integrationId, sourceDeviceId) as
      DeviceRow | undefined;
    if (!device) return;
    this.presumedOffline.delete(device.id);

    if (device.status !== status) {
      this.stmts.updateDeviceStatus.run(status, device.id);
      this.logger.info(
        { deviceId: device.id, name: sourceDeviceId, status },
        "Device status changed",
      );
      this.eventBus.emit({
        type: "device.status_changed",
        deviceId: device.id,
        deviceName: device.name,
        status,
      });
    }
  }

  /** Every integration that has at least one device. */
  getIntegrationIds(): string[] {
    return this.db.prepare("SELECT DISTINCT integration_id FROM devices").pluck().all() as string[];
  }

  /**
   * The integration is down: its online devices go offline, and are remembered
   * until something is heard about them. Returns how many changed.
   */
  presumeOffline(integrationId: string): number {
    const online = this.getAll().filter(
      (d) => d.integrationId === integrationId && d.status === "online",
    );
    for (const d of online) {
      this.updateDeviceStatus(integrationId, d.sourceDeviceId, "offline");
      this.presumedOffline.set(d.id, integrationId);
    }
    return online.length;
  }

  /** The integration is back: undo {@link presumeOffline} for the devices it said nothing about. */
  restorePresumedOffline(integrationId: string): void {
    for (const [deviceId, owner] of this.presumedOffline) {
      if (owner !== integrationId) continue;
      this.presumedOffline.delete(deviceId);
      const device = this.getById(deviceId);
      if (device) this.updateDeviceStatus(integrationId, device.sourceDeviceId, "online");
    }
  }

  // ============================================================
  // CRUD operations (for API)
  // ============================================================

  getAll(): Device[] {
    const rows = this.stmts.getAllDevices.all() as DeviceRow[];
    return rows.map(rowToDevice);
  }

  getAllWithData(): DeviceWithDetails[] {
    const devices = this.getAll();
    return devices.map((device) => ({
      ...device,
      data: this.getDeviceData(device.id),
      orders: this.getDeviceOrders(device.id),
    }));
  }

  getById(id: string): Device | null {
    const row = this.stmts.getDeviceById.get(id) as DeviceRow | undefined;
    return row ? rowToDevice(row) : null;
  }

  getByIdWithDetails(id: string): DeviceWithDetails | null {
    const device = this.getById(id);
    if (!device) return null;
    return {
      ...device,
      data: this.getDeviceData(id),
      orders: this.getDeviceOrders(id),
    };
  }

  getDeviceData(deviceId: string): DeviceData[] {
    const rows = this.stmts.getDeviceData.all(deviceId) as DeviceDataRow[];
    return rows.map(rowToDeviceData);
  }

  /**
   * Read the last persisted value of a device data key, decoded according
   * to its declared `type`. Used by plugins that need to hydrate state at
   * start (e.g. the Shelly plugin loading the last cumulative counter to
   * compute the next delta).
   *
   * Returns `null` for unknown device, unknown key, null-valued key, or
   * any deserialization mismatch with the declared type.
   */
  getDeviceDataValue(
    integrationId: string,
    sourceDeviceId: string,
    key: string,
  ): string | number | boolean | null {
    const device = this.stmts.findDeviceBySource.get(integrationId, sourceDeviceId) as
      DeviceRow | undefined;
    if (!device) return null;
    const row = this.stmts.findDeviceDataByDeviceAndKey.get(device.id, key) as
      DeviceDataRow | undefined;
    if (!row || row.value === null) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.value);
    } catch {
      return null;
    }
    if (parsed === null) return null;
    switch (row.type as DataType) {
      case "number":
        return typeof parsed === "number" ? parsed : null;
      case "boolean":
        return typeof parsed === "boolean" ? parsed : null;
      default:
        return typeof parsed === "string" ? parsed : null;
    }
  }

  /**
   * Last-updated timestamp of a device data key, as ISO 8601 UTC. Used by
   * plugins to detect gaps in their own data flow without crossing into
   * Sowel-internal Influx queries (e.g. spec 088 backfill manager).
   *
   * Returns `null` for unknown device, unknown key, or no recorded value.
   */
  getDeviceDataLastUpdated(
    integrationId: string,
    sourceDeviceId: string,
    key: string,
  ): string | null {
    const device = this.stmts.findDeviceBySource.get(integrationId, sourceDeviceId) as
      DeviceRow | undefined;
    if (!device) return null;
    const row = this.stmts.findDeviceDataByDeviceAndKey.get(device.id, key) as
      DeviceDataRow | undefined;
    if (!row?.last_updated) return null;
    return toISOUtc(row.last_updated);
  }

  getDeviceOrders(deviceId: string): DeviceOrder[] {
    const rows = this.stmts.getDeviceOrders.all(deviceId) as DeviceOrderRow[];
    return rows.map(rowToDeviceOrder);
  }

  getRawExpose(id: string): unknown | null {
    const row = this.stmts.getDeviceById.get(id) as DeviceRow | undefined;
    if (!row?.raw_expose) return null;
    try {
      return JSON.parse(row.raw_expose);
    } catch {
      return null;
    }
  }

  update(id: string, updates: { name?: string; zoneId?: string | null }): Device | null {
    const existing = this.stmts.getDeviceById.get(id) as DeviceRow | undefined;
    if (!existing) return null;
    this.refuseMirrored(existing);

    if (updates.name !== undefined) {
      this.stmts.updateDeviceName.run(updates.name, id);
    }
    if (updates.zoneId !== undefined) {
      this.stmts.updateDeviceZone.run(updates.zoneId, id);
    }

    return this.getById(id);
  }

  delete(id: string): boolean {
    const row = this.stmts.getDeviceById.get(id) as DeviceRow | undefined;
    if (row) this.refuseMirrored(row);
    const existing = this.getById(id);
    // Read before the cascade removes the rows this has to forget (spec 175).
    const dataIds = this.stmts.getDeviceDataIds.all(id) as { id: string; key: string }[];
    const result = this.stmts.deleteDevice.run(id);
    if (result.changes > 0) {
      for (const row of dataIds) this.cadence.forget(row.id);
      this.logger.info({ deviceId: id }, "Device deleted");
      this.eventBus.emit({
        type: "device.removed",
        deviceId: id,
        deviceName: existing?.name ?? id,
      });
      return true;
    }
    return false;
  }

  /** Spec 230 (FR9) — throws the 409 when the device is an annex's. */
  private refuseMirrored(row: DeviceRow): void {
    const annexId = annexIdOfDevice(row.integration_id, row.source_device_id);
    if (!annexId) return;
    throw new DeviceError(managedByAnnexMessage(annexNameOf(this.db, annexId)), ANNEX_OWNED_STATUS);
  }

  getDeviceCount(): number {
    const row = this.stmts.countDevices.get() as { count: number };
    return row.count;
  }

  getStatusCounts(): Record<string, number> {
    const rows = this.stmts.countByStatus.all() as {
      status: string;
      count: number;
    }[];
    const counts: Record<string, number> = { online: 0, offline: 0, unknown: 0 };
    for (const row of rows) {
      counts[row.status] = row.count;
    }
    return counts;
  }

  logSummary(): void {
    const counts = this.getStatusCounts();
    const total = this.getDeviceCount();
    this.logger.info(
      { total, online: counts.online, offline: counts.offline, unknown: counts.unknown },
      "Device summary",
    );
  }

  /**
   * Migrate devices from one integration ID to another, filtered by device model.
   * Used when a built-in integration is externalized as a plugin.
   * Preserves device UUIDs, equipment bindings, and history.
   *
   * Uses DB data only (no API calls) — safe to call before authentication.
   * Runs in a transaction for consistency.
   *
   * @param oldIntegrationId - The current integration_id to migrate from
   * @param newIntegrationId - The new integration_id to migrate to
   * @param models - If provided, only migrate devices with these model values. If omitted, migrate ALL.
   * @returns The number of devices migrated
   */
  migrateIntegrationId(
    oldIntegrationId: string,
    newIntegrationId: string,
    models?: string[],
  ): number {
    // Spec 230 (FR9) — an annex's devices stay the annex's, and no device
    // becomes one.
    if (oldIntegrationId === SOLITE_INTEGRATION_ID || newIntegrationId === SOLITE_INTEGRATION_ID) {
      throw new DeviceError("The devices of an annex cannot change integration", 409);
    }
    const migrate = this.db.transaction(() => {
      const stmt =
        models && models.length > 0
          ? this.db.prepare(
              `UPDATE devices SET integration_id = ?, source = ?, updated_at = datetime('now')
             WHERE integration_id = ? AND model IN (${models.map(() => "?").join(", ")})`,
            )
          : this.db.prepare(
              `UPDATE devices SET integration_id = ?, source = ?, updated_at = datetime('now')
             WHERE integration_id = ?`,
            );

      const args =
        models && models.length > 0
          ? [newIntegrationId, newIntegrationId, oldIntegrationId, ...models]
          : [newIntegrationId, newIntegrationId, oldIntegrationId];

      return stmt.run(...args).changes;
    });

    return migrate();
  }
}

// ============================================================
// Errors
// ============================================================

/** A refused device change, with the HTTP status the route answers. */
export class DeviceError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "DeviceError";
    this.status = status;
  }
}

// ============================================================
// SQLite row types and mappers
// ============================================================

interface DeviceRow {
  id: string;
  integration_id: string;
  source_device_id: string;
  name: string;
  manufacturer: string | null;
  model: string | null;
  ieee_address: string | null;
  zone_id: string | null;
  source: string;
  status: string;
  power_source: string | null;
  last_seen: string | null;
  raw_expose: string | null;
  created_at: string;
  updated_at: string;
}

interface DeviceDataRow {
  id: string;
  device_id: string;
  key: string;
  type: string;
  category: string;
  value: string | null;
  unit: string | null;
  enum_values: string | null;
  value_on: string | null;
  value_off: string | null;
  last_updated: string | null;
}

interface DeviceOrderRow {
  id: string;
  device_id: string;
  key: string;
  type: string;
  category: string | null;
  min_value: number | null;
  max_value: number | null;
  step_value: number | null;
  enum_values: string | null;
  unit: string | null;
  value_on: string | null;
  value_off: string | null;
}

/** Spec 236 — a declared step is stored only when it is a finite number > 0. */
export function positiveStep(step: unknown): number | null {
  return typeof step === "number" && Number.isFinite(step) && step > 0 ? step : null;
}

function rowToDevice(row: DeviceRow): Device {
  return {
    id: row.id,
    integrationId: row.integration_id,
    sourceDeviceId: row.source_device_id,
    name: row.name,
    manufacturer: row.manufacturer ?? undefined,
    model: row.model ?? undefined,
    ieeeAddress: row.ieee_address ?? undefined,
    zoneId: row.zone_id,
    source: row.source as Device["source"],
    status: row.status as Device["status"],
    powerSource: (row.power_source as PowerSource | null) ?? "unknown",
    lastSeen: toISOUtc(row.last_seen),
    ...annexField(row),
    createdAt: toISOUtc(row.created_at),
    updatedAt: toISOUtc(row.updated_at),
  };
}

function annexField(row: DeviceRow): { annexId?: string } {
  const annexId = annexIdOfDevice(row.integration_id, row.source_device_id);
  return annexId ? { annexId } : {};
}

function rowToDeviceData(row: DeviceDataRow): DeviceData {
  let value: unknown = null;
  if (row.value !== null) {
    try {
      value = JSON.parse(row.value);
    } catch {
      value = row.value;
    }
  }
  return {
    id: row.id,
    deviceId: row.device_id,
    key: row.key,
    type: row.type as DataType,
    category: row.category as DataCategory,
    value,
    unit: row.unit ?? undefined,
    lastUpdated: toISOUtc(row.last_updated),
  };
}

function rowToDeviceOrder(row: DeviceOrderRow): DeviceOrder {
  let enumValues: string[] | undefined;
  if (row.enum_values) {
    try {
      enumValues = JSON.parse(row.enum_values);
    } catch {
      enumValues = undefined;
    }
  }
  return {
    id: row.id,
    deviceId: row.device_id,
    key: row.key,
    type: row.type as DataType,
    category: (row.category as OrderCategory) ?? undefined,
    min: row.min_value ?? undefined,
    max: row.max_value ?? undefined,
    ...(row.step_value !== null ? { step: row.step_value } : {}),
    enumValues,
    unit: row.unit ?? undefined,
    valueOn: parseWireValue(row.value_on),
    valueOff: parseWireValue(row.value_off),
  };
}

/** Spec 230 — what the annex mirror writes through (DeviceManager.takeMirrorWriter). */
export interface DeviceMirrorWriter {
  mirrorUpsert(discovered: DiscoveredDevice, name: string): EngineEvent[];
  mirrorRemove(sourceDeviceId: string): EngineEvent[];
}

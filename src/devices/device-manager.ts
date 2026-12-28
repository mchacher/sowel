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
import { isPrivateCategory } from "../shared/private-values.js";
import { CATEGORY_EXPECTED_TYPE, PROPERTY_TO_CATEGORY } from "../shared/constants.js";
import { correctMeasureCategory } from "../shared/measure-categories.js";
import { currentCategory, currentOrderCategory } from "../shared/legacy-on-off.js";
import { parseWireValue } from "../shared/order-wire-value.js";
import { isCategoryTypeMismatch, normalizeValue } from "../shared/value-normalization.js";
import { isKeyGone } from "./key-announcement.js";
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

/**
 * Spec 265 — an address that says which device this is, whatever its name: an
 * EUI-64 as Zigbee writes it, unique in the world. Integrations also put a
 * topic, a remote's name or a node number in `ieeeAddress`; none of those tells
 * a renamed device from another one, so none is used as an identity.
 */
function isStableAddress(address: string | null | undefined): address is string {
  return !!address && /^0x(?!0{16}$|f{16}$)[0-9a-f]{16}$/i.test(address);
}

export interface DiscoveredDevice {
  /**
   * Hardware address. In the form `0x` + 16 hexadecimal digits it identifies the
   * device across a rename (spec 265); in any other form it is only shown.
   */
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
  /**
   * Spec 265 — what one announcement (a list of devices, read in one go) has
   * displaced so far, to put it right when the device turns up further down the
   * list. Emptied at the end of the list, by `endAnnouncement`: nothing that must
   * outlive it is here, `devices.renamed_from` holds that.
   */
  private readonly displaced = {
    /** By address and model: the used row whose name another device just took. */
    replaced: new Map<string, { deviceId: string; sourceDeviceId: string }>(),
    /** By device id: the status a device had before it left its name, null if missing. */
    parked: new Map<string, DeviceRow["status"] | null>(),
    ending: false,
  };
  /** Spec 265 — the last `announced_at` given: always growing, whatever the clock does. */
  private lastAnnouncedAt: number;

  constructor(db: Database.Database, eventBus: EventBus, logger: Logger) {
    this.db = db;
    this.eventBus = eventBus;
    this.logger = logger.child({ module: "device-manager" });
    this.stmts = this.prepareStatements();
    this.writeMessage = this.buildWriteMessage();
    this.lastAnnouncedAt = this.db
      .prepare("SELECT COALESCE(MAX(announced_at), 0) FROM devices")
      .pluck()
      .get() as number;
    // Spec 265 — a missing device is always offline. One that is not was brought
    // back by an older version, which knows nothing of `missing_since`.
    this.db.prepare("UPDATE devices SET missing_since = NULL WHERE status <> 'offline'").run();
  }

  private prepareStatements() {
    return {
      findDeviceBySource: this.db.prepare<[string, string]>(
        "SELECT * FROM devices WHERE integration_id = ? AND source_device_id = ?",
      ),
      insertDevice: this.db.prepare(
        `INSERT INTO devices (id, integration_id, source_device_id, name, manufacturer, model, ieee_address, source, status, power_source, raw_expose, announced_at)
         VALUES (@id, @integrationId, @sourceDeviceId, @name, @manufacturer, @model, @ieeeAddress, @source, @status, @powerSource, @rawExpose, @announcedAt)`,
      ),
      // Announced again: a device that was missing is not any more, and its status
      // is as unknown as a new device's (spec 265).
      updateDeviceDiscovery: this.db.prepare(
        `UPDATE devices SET name = @name, manufacturer = @manufacturer, model = @model,
         ieee_address = @ieeeAddress, power_source = @powerSource, raw_expose = @rawExpose,
         status = CASE WHEN missing_since IS NULL THEN status ELSE 'unknown' END,
         missing_since = NULL, announced_at = @announcedAt, updated_at = datetime('now')
         WHERE id = @id`,
      ),
      findDevicesByAddress: this.db.prepare<[string, string, string]>(
        "SELECT * FROM devices WHERE integration_id = ? AND ieee_address = ? AND model = ?",
      ),
      getDevicesByIntegration: this.db.prepare<[string]>(
        "SELECT * FROM devices WHERE integration_id = ?",
      ),
      setDeviceSource: this.db.prepare(
        `UPDATE devices SET settled_source_id = COALESCE(settled_source_id, source_device_id),
         source_device_id = ?, name = ?, updated_at = datetime('now') WHERE id = ?`,
      ),
      findGoneHolders: this.db.prepare<[string, string]>(
        `SELECT * FROM devices WHERE integration_id = ? AND missing_since IS NOT NULL
          AND instr(source_device_id, ? || '#' || ieee_address) = 1`,
      ),
      settleSourceIds: this.db.prepare(
        `UPDATE devices SET settled_source_id = NULL
         WHERE integration_id = ? AND settled_source_id IS NOT NULL`,
      ),
      setDeviceMissing: this.db.prepare(
        `UPDATE devices SET status = 'offline', missing_since = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ),
      forgetSuccessors: this.db.prepare(
        "UPDATE devices SET renamed_from = NULL WHERE renamed_from = ? AND ieee_address = ?",
      ),
      setRenamedFrom: this.db.prepare("UPDATE devices SET renamed_from = ? WHERE id = ?"),
      getRenamedDevices: this.db.prepare<[string]>(
        "SELECT * FROM devices WHERE integration_id = ? AND renamed_from IS NOT NULL",
      ),
      findSuccessors: this.db.prepare<[Pick<DeviceRow, "id" | "ieee_address" | "announced_at">]>(
        `SELECT * FROM devices WHERE renamed_from = @id AND ieee_address = @ieee_address
          AND announced_at > COALESCE(@announced_at, 0) ORDER BY announced_at DESC`,
      ),
      setDeviceHeard: this.db.prepare("UPDATE devices SET status = ?, last_seen = ? WHERE id = ?"),
      isDeviceBound: this.db.prepare<[string, string]>(
        `SELECT 1 FROM data_bindings b JOIN device_data dd ON dd.id = b.device_data_id
          WHERE dd.device_id = ?
         UNION ALL
         SELECT 1 FROM order_bindings b JOIN device_orders o ON o.id = b.device_order_id
          WHERE o.device_id = ? LIMIT 1`,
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
        `INSERT INTO device_data (id, device_id, key, type, category, unit, enum_values, value_on, value_off, announcement)
         VALUES (@id, @deviceId, @key, @type, @category, @unit, @enumValues, @valueOn, @valueOff, @announcement)`,
      ),
      updateDeviceDataDef: this.db.prepare(
        "UPDATE device_data SET type = ?, category = ?, unit = ?, enum_values = ?, value_on = ?, value_off = ?, announcement = 'announced' WHERE id = ?",
      ),
      setDataAnnouncement: this.db.prepare("UPDATE device_data SET announcement = ? WHERE id = ?"),
      copyDataValue: this.db.prepare(
        `UPDATE device_data SET last_changed = CASE WHEN value IS NOT @value THEN @lastChanged ELSE last_changed END,
         value = @value, last_updated = @lastUpdated WHERE id = @id`,
      ),
      updateDeviceDataValue: this.db.prepare(
        "UPDATE device_data SET value = ?, last_updated = datetime('now'), last_changed = CASE WHEN value IS NOT ? OR category = 'action' THEN datetime('now') ELSE last_changed END WHERE id = ?",
      ),
      deleteDeviceDataById: this.db.prepare("DELETE FROM device_data WHERE id = ?"),
      getDeviceDataIds: this.db.prepare(
        "SELECT id, key, announcement FROM device_data WHERE device_id = ?",
      ),
      countDataBindingsForDeviceData: this.db.prepare<[string]>(
        "SELECT COUNT(*) AS c FROM data_bindings WHERE device_data_id = ?",
      ),
      findDeviceOrderByDeviceAndKey: this.db.prepare<[string, string]>(
        "SELECT * FROM device_orders WHERE device_id = ? AND key = ?",
      ),
      insertDeviceOrder: this.db.prepare(
        `INSERT INTO device_orders (id, device_id, key, type, category, min_value, max_value, step_value, enum_values, unit, value_on, value_off, announcement)
         VALUES (@id, @deviceId, @key, @type, @category, @min, @max, @step, @enumValues, @unit, @valueOn, @valueOff, 'announced')`,
      ),
      updateDeviceOrderDef: this.db.prepare(
        "UPDATE device_orders SET type = ?, category = ?, min_value = ?, max_value = ?, step_value = ?, enum_values = ?, unit = ?, value_on = ?, value_off = ?, announcement = 'announced' WHERE id = ?",
      ),
      setOrderAnnouncement: this.db.prepare(
        "UPDATE device_orders SET announcement = ? WHERE id = ?",
      ),
      deleteDeviceOrderById: this.db.prepare("DELETE FROM device_orders WHERE id = ?"),
      getDeviceOrderIds: this.db.prepare(
        "SELECT id, key, announcement FROM device_orders WHERE device_id = ?",
      ),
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
    const events: EngineEvent[] = [];
    this.db.transaction(() => this.announce(integrationId, source, discovered, events))();
    for (const event of events) this.eventBus.emit(event);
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
   * keeps its name. `returned`: the device was missing (spec 265).
   */
  private upsertCore(
    integrationId: string,
    source: DeviceSource,
    discovered: DiscoveredDevice,
    name: string | null,
  ): { deviceId: string; created: boolean; returned: boolean } {
    const existing = this.stmts.findDeviceBySource.get(integrationId, discovered.friendlyName) as
      DeviceRow | undefined;
    const deviceId = existing?.id ?? randomUUID();

    const announcedAt = Math.max(Date.now(), this.lastAnnouncedAt + 1);
    this.lastAnnouncedAt = announcedAt;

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
          announcedAt,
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
          announcedAt,
        });
      }

      // Sync Data definitions: upsert by (device_id, key) to preserve stable IDs
      const discoveredDataKeys = new Set(discovered.data.map((d) => d.key));
      for (const declared of discovered.data) {
        // Spec 245 — a plugin that predates it declares a chip's temperature as
        // a room's. Spec 264 — or on/off under a former name.
        const d = {
          ...declared,
          category: currentCategory(
            correctMeasureCategory(declared.key, declared.category),
            declared.type,
          ),
        };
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
            announcement: "announced",
          });
        }
      }
      // Remove stale data entries no longer exposed by the device — but keep
      // rows currently bound to an equipment, otherwise a transient or partial
      // discovery announcement (e.g. plugin reconnect mid-boot) would cascade-
      // delete equipment data bindings and leave equipments orphaned. The row
      // says so (spec 265), so that the binding does not look alive.
      const existingDataRows = this.stmts.getDeviceDataIds.all(deviceId) as KeyRow[];
      for (const row of existingDataRows) {
        if (discoveredDataKeys.has(row.key)) continue;
        const bound = this.stmts.countDataBindingsForDeviceData.get(row.id) as
          { c: number } | undefined;
        if (bound && bound.c > 0) {
          // A row from before migration 062: a key Sowel creates from a payload may
          // never have been announced, and is alive.
          const next =
            row.announcement === null && PROPERTY_TO_CATEGORY[row.key]
              ? "reports"
              : this.stillUnannounced(deviceId, row);
          if (next !== row.announcement) this.stmts.setDataAnnouncement.run(next, row.id);
          continue;
        }
        this.stmts.deleteDeviceDataById.run(row.id);
        this.cadence.forget(row.id);
      }

      // Sync Orders definitions: upsert by (device_id, key) to preserve stable IDs
      const discoveredOrderKeys = new Set(discovered.orders.map((o) => o.key));
      for (const declared of discovered.orders) {
        // Spec 264 — an older plugin's name for the on/off order.
        const o = { ...declared, category: currentOrderCategory(declared.category) };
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
      const existingOrderRows = this.stmts.getDeviceOrderIds.all(deviceId) as KeyRow[];
      for (const row of existingOrderRows) {
        if (discoveredOrderKeys.has(row.key)) continue;
        const bound = this.stmts.countOrderBindingsForDeviceOrder.get(row.id) as
          { c: number } | undefined;
        if (bound && bound.c > 0) {
          const next = this.stillUnannounced(deviceId, row);
          if (next !== row.announcement) this.stmts.setOrderAnnouncement.run(next, row.id);
          continue;
        }
        this.stmts.deleteDeviceOrderById.run(row.id);
      }
    });

    upsert();
    return { deviceId, created: !existing, returned: !!existing?.missing_since };
  }

  // ============================================================
  // Identity (spec 265)
  // ============================================================

  /**
   * One device of an announcement. The name says which row it is, unless its
   * address says better: the core sees the devices one by one, in any order.
   */
  private announce(
    integrationId: string,
    source: DeviceSource,
    discovered: DiscoveredDevice,
    events: EngineEvent[],
  ): void {
    const { ieeeAddress, model, friendlyName } = discovered;
    let holder = this.stmts.findDeviceBySource.get(integrationId, friendlyName) as
      DeviceRow | undefined;
    if (
      !isStableAddress(ieeeAddress) ||
      !model ||
      (holder && !isStableAddress(holder.ieee_address))
    ) {
      this.upsertAndTell(integrationId, source, discovered, events);
      return;
    }
    if (holder?.ieee_address === ieeeAddress) {
      const id = this.upsertAndTell(integrationId, source, discovered, events);
      this.giveBack(id, integrationId, source, events);
      return;
    }

    // The holder was a used device under its new name, still waiting to be settled.
    // Another device has that name now: it is as if it had been settled.
    if (holder) holder = this.settleHolder(holder, events);

    const replaced = this.takeReplaced(integrationId, ieeeAddress, model);
    const known = replaced ?? this.sameDeviceElsewhere(integrationId, discovered);
    const successor = holder && this.successorOf(holder);

    const newcomerIsUsed = known !== null && this.isBound(known.id);
    if (holder && !successor && !newcomerIsUsed) {
      this.replace(holder, integrationId, source, discovered, events);
      // Its own rows, unused, are from now on names it had before this one.
      const own = this.stmts.findDevicesByAddress.all(integrationId, ieeeAddress, model);
      for (const { id } of own as DeviceRow[]) {
        if (id !== holder.id && !this.isBound(id)) this.stmts.setRenamedFrom.run(holder.id, id);
      }
      return;
    }

    if (holder && successor) this.adoptSourceId(holder, successor, events);
    else if (holder) this.leaveSourceId(holder);

    const gone = newcomerIsUsed ? undefined : this.goneHolderOf(integrationId, friendlyName);
    if (gone) {
      this.replace(gone, integrationId, source, discovered, events);
      return;
    }

    const backToItsName = known?.settled_source_id === friendlyName;
    if (known && (holder || replaced || known.missing_since || backToItsName)) {
      // Its former name went to another device, or is gone: nothing to wait for.
      const newcomer = replaced ? this.announcementOf(replaced) : null;
      this.moveTo(known, friendlyName, source, discovered, events);
      if (newcomer) this.announce(integrationId, source, newcomer, events);
      return;
    }
    const deviceId = this.upsertAndTell(integrationId, source, discovered, events);
    // Only `removeStaleDevices` knows whether the former source id is gone: until
    // then both may be present, and two present devices are never merged.
    if (known) this.stmts.setRenamedFrom.run(known.id, deviceId);
  }

  /**
   * A replacement: the newcomer takes the row of the name, and serves its
   * equipments. Unless the former holder turns up further down the list, and takes
   * them back.
   */
  private replace(
    holder: DeviceRow,
    integrationId: string,
    source: DeviceSource,
    discovered: DiscoveredDevice,
    events: EngineEvent[],
  ): void {
    const { friendlyName } = discovered;
    if (this.isBound(holder.id)) {
      this.displaced.replaced.set(identityKey(integrationId, holder.ieee_address, holder.model), {
        deviceId: holder.id,
        sourceDeviceId: friendlyName,
      });
      this.endAnnouncementSoon();
    }
    this.stmts.setRenamedFrom.run(null, holder.id);
    if (holder.source_device_id !== friendlyName) {
      this.moveTo(holder, friendlyName, source, discovered, events);
    } else {
      this.upsertAndTell(integrationId, source, discovered, events);
    }
  }

  /**
   * An unused row was announced again under its own name. The used row of the same
   * device takes its place at once, when nothing is left to wait for: another device
   * took its name in this list, or it goes back to the name it had.
   */
  private giveBack(
    deviceId: string,
    integrationId: string,
    source: DeviceSource,
    events: EngineEvent[],
  ): void {
    if (this.isBound(deviceId)) return;
    const row = this.stmts.getDeviceById.get(deviceId) as DeviceRow;
    if (!row.model) return;
    const replaced = this.takeReplaced(integrationId, row.ieee_address!, row.model);
    const newcomer = replaced ? this.announcementOf(replaced) : null;
    const previous = this.stmts.getDeviceById.get(row.renamed_from) as DeviceRow | undefined;
    const used =
      replaced ??
      (previous?.settled_source_id === row.source_device_id &&
      previous.ieee_address === row.ieee_address &&
      this.isBound(previous.id)
        ? previous
        : null);
    if (used) this.adoptSourceId(used, row, events);
    if (newcomer) this.announce(integrationId, source, newcomer, events);
  }

  /** The used device `holder` stands for, now under that name. Otherwise `holder`. */
  private settleHolder(holder: DeviceRow, events: EngineEvent[]): DeviceRow {
    if (!holder.renamed_from || this.isBound(holder.id)) return holder;
    const previous = this.stmts.getDeviceById.get(holder.renamed_from) as DeviceRow | undefined;
    if (!previous || !this.isBound(previous.id)) return holder;
    if (this.successorOf(previous)?.id !== holder.id) return holder;
    this.adoptSourceId(previous, holder, events);
    return this.stmts.getDeviceById.get(previous.id) as DeviceRow;
  }

  /**
   * The used device that had this name, left it to another one and was not seen
   * since. The name is free again: whoever takes it replaces that device.
   */
  private goneHolderOf(integrationId: string, sourceDeviceId: string): DeviceRow | undefined {
    const rows = this.stmts.findGoneHolders.all(integrationId, sourceDeviceId) as DeviceRow[];
    const used = rows.filter((row) => this.isBound(row.id));
    return used.length === 1 ? used[0] : undefined;
  }

  private upsertAndTell(
    integrationId: string,
    source: DeviceSource,
    discovered: DiscoveredDevice,
    events: EngineEvent[],
  ): string {
    const { deviceId, created, returned } = this.upsertCore(
      integrationId,
      source,
      discovered,
      null,
    );
    const device = this.getById(deviceId)!;
    if (created) {
      this.logger.info(
        {
          deviceId,
          name: discovered.friendlyName,
          manufacturer: discovered.manufacturer,
          model: discovered.model,
        },
        "Device discovered",
      );
      events.push({ type: "device.discovered", device });
    } else if (returned) {
      this.logger.info({ deviceId, name: device.name }, "Missing device announced again");
      events.push(statusChanged(device));
    }
    return deviceId;
  }

  /**
   * The device already known with this address, under another source id. Null when
   * several devices answer and not exactly one of them is used. The model counts: one Zigbee meter is two Sowel
   * devices, one per channel, with one address and two models.
   */
  private sameDeviceElsewhere(
    integrationId: string,
    { ieeeAddress, model, friendlyName }: DiscoveredDevice,
  ): DeviceRow | null {
    const rows = this.stmts.findDevicesByAddress.all(
      integrationId,
      ieeeAddress!,
      model!,
    ) as DeviceRow[];
    const known = rows.filter(
      // A device still waiting to be recognised is not the one to go back to.
      (row) => row.source_device_id !== friendlyName && (!row.renamed_from || this.isBound(row.id)),
    );
    if (known.length === 1) return known[0]!;
    // A name left behind while a network is silent: the used row is the device.
    const used = known.filter((row) => this.isBound(row.id));
    return used.length === 1 ? used[0]! : null;
  }

  /** The used row another device took over earlier in this list, once. */
  private takeReplaced(integrationId: string, address: string, model: string): DeviceRow | null {
    const key = identityKey(integrationId, address, model);
    const entry = this.displaced.replaced.get(key);
    if (!entry) return null;
    this.displaced.replaced.delete(key);
    const row = this.stmts.getDeviceById.get(entry.deviceId) as DeviceRow | undefined;
    if (row?.source_device_id !== entry.sourceDeviceId) return null;
    // The newcomer replaces nobody: its own row, if it had one, is its row again.
    this.stmts.forgetSuccessors.run(row.id, row.ieee_address);
    return row;
  }

  /**
   * The row this device was announced under since, waiting to be settled. Not one
   * from before: a device that went back to its name is no longer the other.
   */
  private successorOf(row: DeviceRow): DeviceRow | undefined {
    const { id, ieee_address, announced_at } = row;
    const rows = this.stmts.findSuccessors.all({ id, ieee_address, announced_at }) as DeviceRow[];
    // Missing: it lost that name too, and has none to give.
    return rows.find((successor) => !successor.missing_since && !this.isBound(successor.id));
  }

  private isBound(deviceId: string): boolean {
    return this.stmts.isDeviceBound.get(deviceId, deviceId) !== undefined;
  }

  /**
   * Leaves the source id to another device: `<former source id>#<address>`, a name
   * no integration knows. Hence missing at once, so that no order is sent to it.
   */
  private leaveSourceId(row: DeviceRow): void {
    const base = `${row.source_device_id}#${row.ieee_address}`;
    let id = base;
    for (let n = 2; this.stmts.findDeviceBySource.get(row.integration_id, id); n++) {
      id = `${base}#${n}`;
    }
    this.stmts.setDeviceSource.run(id, row.name, row.id);
    this.displaced.parked.set(row.id, row.missing_since ? null : row.status);
    if (!row.missing_since) this.stmts.setDeviceMissing.run(new Date().toISOString(), row.id);
    this.endAnnouncementSoon();
  }

  /**
   * `row` goes on under a new source id, as announced. `heard`: the row it was
   * waiting under, which may know its status.
   */
  private moveTo(
    row: DeviceRow,
    sourceDeviceId: string,
    source: DeviceSource,
    discovered: DiscoveredDevice,
    events: EngineEvent[],
    heard?: DeviceRow,
  ): void {
    // A name nobody chose is the source id, and follows it.
    const unnamed =
      row.source_device_id === row.name ||
      row.source_device_id.startsWith(`${row.name}#${row.ieee_address}`);
    this.stmts.setDeviceSource.run(sourceDeviceId, unnamed ? sourceDeviceId : row.name, row.id);
    this.upsertCore(row.integration_id, source, discovered, null);
    // It left its name and found another one in the same list: it was never away.
    const parked = this.displaced.parked.get(row.id);
    this.displaced.parked.delete(row.id);
    if (heard && heard.status !== "unknown") {
      this.stmts.setDeviceHeard.run(heard.status, heard.last_seen, row.id);
    } else if (parked) {
      this.stmts.setDeviceHeard.run(parked, row.last_seen, row.id);
    }

    const device = this.getById(row.id)!;
    this.logger.info(
      {
        deviceId: device.id,
        name: device.name,
        from: row.source_device_id,
        to: device.sourceDeviceId,
      },
      "Device renamed in its integration, equipments kept",
    );
    events.push({ type: "device.discovered", device });
    if (device.status !== (parked ?? row.status)) events.push(statusChanged(device));
  }

  /**
   * The rows that may be a renamed device: they are, when the former source id is
   * gone from `activeDeviceIds` and the new one is there.
   */
  private settleRenames(
    integrationId: string,
    activeDeviceIds: Set<string>,
    events: EngineEvent[],
  ): void {
    for (const fresh of this.stmts.getRenamedDevices.all(integrationId) as DeviceRow[]) {
      const previous = this.stmts.getDeviceById.get(fresh.renamed_from) as DeviceRow | undefined;
      if (
        previous?.integration_id !== integrationId ||
        previous.ieee_address !== fresh.ieee_address ||
        // Both announced: two devices, whatever the address says.
        activeDeviceIds.has(previous.source_device_id) ||
        // Already given to an equipment under its new id: that choice stands.
        this.isBound(fresh.id)
      ) {
        this.stmts.setRenamedFrom.run(null, fresh.id);
      } else if (activeDeviceIds.has(fresh.source_device_id)) {
        this.adoptSourceId(previous, fresh, events);
      }
    }
    this.stmts.settleSourceIds.run(integrationId);
  }

  /** `previous` goes on under the source id `fresh` was announced with. */
  private adoptSourceId(previous: DeviceRow, fresh: DeviceRow, events: EngineEvent[]): void {
    const announced = this.announcementOf(fresh);
    const received = (this.stmts.getDeviceData.all(fresh.id) as DeviceDataRow[]).filter(
      (row) => row.last_updated !== null,
    );
    this.stmts.deleteDevice.run(fresh.id);
    events.push({ type: "device.removed", deviceId: fresh.id, deviceName: fresh.name });
    this.moveTo(
      previous,
      fresh.source_device_id,
      fresh.source as DeviceSource,
      announced,
      events,
      fresh,
    );

    // What arrived under the new name while the removal was waiting for another
    // network to answer.
    for (const row of received) {
      this.cadence.forget(row.id);
      this.copyValue(previous.id, row, events);
    }
  }

  private copyValue(deviceId: string, from: DeviceDataRow, events: EngineEvent[]): void {
    const to = this.stmts.findDeviceDataByKey.get(deviceId, from.key) as DeviceDataRow | undefined;
    if (!to) return; // never announced: created again by its next report
    this.stmts.copyDataValue.run({
      id: to.id,
      value: from.value,
      lastUpdated: from.last_updated,
      lastChanged: from.last_changed,
    });
    // A button pressed a while ago must not start anything now.
    if (to.value === from.value || from.value === null || to.category === "action") return;
    events.push({
      type: "device.data.updated",
      deviceId,
      deviceName: this.getById(deviceId)!.name,
      dataId: to.id,
      key: to.key,
      value: JSON.parse(from.value),
      previous: to.value !== null ? JSON.parse(to.value) : null,
      timestamp: new Date().toISOString(),
      ...(isPrivateCategory(to.category as DataCategory) && { private: true as const }),
    });
  }

  /** What a device last announced, read back from its rows. */
  private announcementOf(row: DeviceRow): DiscoveredDevice {
    const listed = ({ announcement }: { announcement: string | null }) =>
      announcement === "announced";
    const data = (this.stmts.getDeviceData.all(row.id) as DeviceDataRow[]).filter(listed);
    const orders = (this.stmts.getDeviceOrders.all(row.id) as DeviceOrderRow[]).filter(listed);
    return {
      friendlyName: row.source_device_id,
      ieeeAddress: row.ieee_address ?? undefined,
      manufacturer: row.manufacturer ?? undefined,
      model: row.model ?? undefined,
      // `unknown` is what an integration that says nothing leaves.
      powerSource:
        row.power_source === "unknown" ? undefined : (row.power_source as PowerSource | undefined),
      rawExpose: row.raw_expose ? (JSON.parse(row.raw_expose) as unknown) : undefined,
      data: data.map((d) => ({
        key: d.key,
        type: d.type as DataType,
        category: d.category as DataCategory,
        unit: d.unit ?? undefined,
        enumValues: parseEnumValues(d.enum_values) ?? undefined,
        valueOn: parseWireValue(d.value_on),
        valueOff: parseWireValue(d.value_off),
      })),
      orders: orders.map((o) => ({
        key: o.key,
        type: o.type as DataType,
        category: o.category ?? undefined,
        min: o.min_value ?? undefined,
        max: o.max_value ?? undefined,
        step: o.step_value ?? undefined,
        enumValues: parseEnumValues(o.enum_values) ?? undefined,
        unit: o.unit ?? undefined,
        valueOn: parseWireValue(o.value_on),
        valueOff: parseWireValue(o.value_off),
      })),
    };
  }

  /** The list of devices is over when the plugin gives the hand back. */
  private endAnnouncementSoon(): void {
    if (this.displaced.ending) return;
    this.displaced.ending = true;
    queueMicrotask(() => {
      this.displaced.ending = false;
      if (this.db.open) this.endAnnouncement();
    });
  }

  private endAnnouncement(): void {
    this.displaced.replaced.clear();
    for (const [deviceId, status] of this.displaced.parked) {
      const row = this.stmts.getDeviceById.get(deviceId) as DeviceRow | undefined;
      if (!row?.missing_since) continue;
      this.eventBus.emit({ type: "device.discovered", device: rowToDevice(row) });
      if (status) this.tellMissing(row);
    }
    this.displaced.parked.clear();
  }

  private tellMissing(row: DeviceRow): void {
    this.logger.warn(
      { deviceId: row.id, name: row.source_device_id },
      "Device gone from its integration, kept offline (equipments use it)",
    );
    const before = this.displaced.parked.get(row.id) ?? row.status;
    if (before === "offline") return;
    this.eventBus.emit(statusChanged({ ...rowToDevice(row), status: "offline" }));
  }

  /**
   * What to write on a bound key missing from an announcement: since when. Said
   * once in the log, when it has lasted (see `isKeyGone`).
   */
  private stillUnannounced(deviceId: string, row: KeyRow): string {
    if (row.announcement === null || row.announcement === "announced") {
      return new Date().toISOString();
    }
    const warnKey = `gone:${row.id}`;
    if (isKeyGone(row.announcement) && !this.typeWarnings.has(warnKey)) {
      this.typeWarnings.add(warnKey);
      this.logger.warn(
        { deviceId, key: row.key, since: row.announcement },
        "Device no longer announces a key an equipment uses, binding kept",
      );
    }
    return row.announcement;
  }

  /**
   * The integration no longer has this device. Deleting it would empty the
   * equipments that use it, so such a device stays, offline, until it is announced
   * again, no equipment uses it any more, or someone deletes it.
   */
  private retire(row: DeviceRow): void {
    if (!this.isBound(row.id)) {
      const dataIds = this.stmts.getDeviceDataIds.all(row.id) as KeyRow[];
      this.stmts.deleteDevice.run(row.id);
      for (const data of dataIds) this.cadence.forget(data.id);
      this.logger.warn(
        { deviceId: row.id, name: row.source_device_id },
        "Device gone from its integration, deleted (no equipment uses it)",
      );
      this.eventBus.emit({ type: "device.removed", deviceId: row.id, deviceName: row.name });
      return;
    }
    if (row.missing_since) return;
    this.stmts.setDeviceMissing.run(new Date().toISOString(), row.id);
    this.tellMissing(row);
  }

  /**
   * A device its integration says is gone: deleted, or kept offline when an
   * equipment uses it.
   */
  markRemoved(integrationId: string, sourceDeviceId: string): void {
    const existing = this.stmts.findDeviceBySource.get(integrationId, sourceDeviceId) as
      DeviceRow | undefined;
    if (existing) this.retire(existing);
  }

  /**
   * Settle the devices of an integration that are NOT in the active set: renamed,
   * kept offline or deleted. Called after processing device discovery.
   */
  removeStaleDevices(integrationId: string, activeDeviceIds: Set<string>): void {
    const count = this.stmts.getDevicesByIntegration.all(integrationId).length;

    // Safety guard: refuse to purge all devices when the active set is empty
    // but devices exist in DB — this indicates a failed or empty discovery response
    if (activeDeviceIds.size === 0 && count > 0) {
      this.logger.warn(
        { integrationId, existingCount: count },
        "Skipping stale device cleanup — active set is empty, likely incomplete discovery",
      );
      return;
    }

    const events: EngineEvent[] = [];
    this.db.transaction(() => this.settleRenames(integrationId, activeDeviceIds, events))();
    for (const event of events) this.eventBus.emit(event);
    for (const device of this.stmts.getDevicesByIntegration.all(integrationId) as DeviceRow[]) {
      if (!activeDeviceIds.has(device.source_device_id)) this.retire(device);
    }
    this.endAnnouncement();
  }

  /**
   * Update device data values from an incoming data payload.
   * Emits events for each data change.
   *
   * Ignored for a device its integration no longer announces (spec 265): what
   * still arrives is a message the broker kept, and nothing is alive behind it.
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
    if (!device || device.missing_since) return;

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
            : category.startsWith("temperature")
              ? "°C"
              : category.startsWith("humidity")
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
          announcement: "reports",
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
      // It reports after all: this device does not announce everything it sends.
      if (dataRow.announcement !== "announced" && dataRow.announcement !== "reports")
        this.stmts.setDataAnnouncement.run("reports", dataRow.id);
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
        ...(isPrivateCategory(dataRow.category as DataCategory) && { private: true as const }),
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
    if (!device || device.missing_since) return; // as for a value, above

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
  missing_since: string | null;
  renamed_from: string | null;
  announced_at: number | null;
  settled_source_id: string | null;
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
  last_changed: string | null;
  announcement: string | null;
}

/** A device_data or device_orders row, as the clean-up of a discovery reads it. */
interface KeyRow {
  id: string;
  key: string;
  announcement: string | null;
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
  announcement: string | null;
}

/** Spec 265 — what tells two devices apart, beside their source ids. */
function identityKey(integrationId: string, address: string | null, model: string | null): string {
  return [integrationId, address, model].join("|");
}

function statusChanged(device: Device): EngineEvent {
  return {
    type: "device.status_changed",
    deviceId: device.id,
    deviceName: device.name,
    status: device.status,
  };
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
    ...(row.missing_since ? { missingSince: row.missing_since } : {}),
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
    ...(isKeyGone(row.announcement) ? { missing: true as const } : {}),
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
    ...(isKeyGone(row.announcement) ? { missing: true as const } : {}),
  };
}

/** Spec 230 — what the annex mirror writes through (DeviceManager.takeMirrorWriter). */
export interface DeviceMirrorWriter {
  mirrorUpsert(discovered: DiscoveredDevice, name: string): EngineEvent[];
  mirrorRemove(sourceDeviceId: string): EngineEvent[];
}

// Spec 230 (FR5 to FR8, FR10) — the mirror of an annex: the box's devices,
// rooms and equipments as Sowel rows, kept equal to the box.
//
// One procedure, the reconcile, for the first connection, every reconnection
// and every change of structure:
// 1. read `/devices`, `/zones`, `/equipments`; a failed read (or zones with
//    no root) changes nothing, and the reconcile is tried again in 30 s while
//    the link stays up;
// 2. one transaction: devices, zones (parents first), equipments and their
//    bindings added, changed, removed; what the box no longer has is deleted;
// 3. after the commit, the managers' usual events, then the box's current
//    values and statuses through `DeviceManager.updateDeviceData` and
//    `updateDeviceStatus`, then the events held during the reads.
// A reconcile that finds nothing to change writes nothing and emits nothing.
//
// The annex enters Sowel at the device level: its data events go through
// `DeviceManager.updateDeviceData` as an integration's do, and everything
// above (equipment data, status, zone aggregation, history, recipes) is
// Sowel's own code, unchanged.
//
// Ids: the box's id of a zone or an equipment is kept in `annex_remote_id`,
// Sowel's id is its own. A device is keyed by `source_device_id =
// <annexId>/<the box's device id>` under the `solite` integration.

import type Database from "better-sqlite3";
import type { Statement } from "better-sqlite3";
import type { Logger } from "../core/logger.js";
import type { EventBus } from "../core/event-bus.js";
import type {
  DeviceManager,
  DeviceMirrorWriter,
  DiscoveredDevice,
} from "../devices/device-manager.js";
import { positiveStep } from "../devices/device-manager.js";
import type { ZoneMirrorWriter } from "../zones/zone-manager.js";
import {
  isKnownEquipmentType,
  type EquipmentMirrorWriter,
} from "../equipments/equipment-manager.js";
import { parseWireValue } from "../shared/order-wire-value.js";
import { normalizeValue } from "../shared/value-normalization.js";
import type {
  Annex,
  AnnexStatus,
  DataCategory,
  DataType,
  EngineEvent,
  EquipmentFamily,
  EquipmentType,
  PowerSource,
} from "../shared/types.js";
import { correctMeasureCategory } from "../shared/measure-categories.js";
import { currentCategory, currentOrderCategory } from "../shared/legacy-on-off.js";
import { SOLITE_INTEGRATION_ID } from "../shared/annex-ownership.js";
import { EQUIPMENT_FAMILIES } from "../shared/constants.js";
import type { AnnexResponse } from "./annex-client.js";

/** Wait after the last structure event before reading the box again. */
export const STRUCTURE_DEBOUNCE_MS = 2_000;
/** Wait before a failed reconcile is tried again, while the link stays up. */
export const RECONCILE_RETRY_MS = 30_000;
/** An annex unreachable this long has its devices marked offline. */
export const OFFLINE_AFTER_MS = 60_000;
/** Most events held during a reconcile; beyond, the oldest are dropped (the next reads bring the values). */
export const MAX_HELD_EVENTS = 10_000;

/**
 * The box's events that say its structure changed (FR8). `device.updated` is
 * the box's event for a device renamed (Sowel has none: its own rename emits
 * nothing); whatever it carries, the box is read again.
 */
export const STRUCTURE_EVENTS = new Set([
  "device.discovered",
  "device.updated",
  "device.removed",
  "zone.created",
  "zone.updated",
  "zone.removed",
  "equipment.created",
  "equipment.updated",
  "equipment.removed",
]);

/**
 * The house's own meters. An annex's meter of these types is mirrored as a
 * plain `energy_meter`, always: the annex's main meter is not the house's grid
 * meter, and taking the one slot Sowel has for it would make it so for the
 * self-consumption, tariff and arbiter code (spec 230, night notes).
 */
const SINGLE_METER_TYPES = new Set<EquipmentType>(["main_energy_meter", "energy_production_meter"]);

/** What Sowel mirrors as a known type when the box sends one Sowel does not know. */
export const UNKNOWN_TYPE_FALLBACK: EquipmentType = "sensor";

const POWER_SOURCES = new Set<PowerSource>(["battery", "mains", "dc", "unknown"]);
const DATA_TYPES = new Set<DataType>(["boolean", "number", "enum", "text", "json"]);

export interface MirrorTimings {
  debounceMs: number;
  retryMs: number;
  offlineAfterMs: number;
}

const DEFAULT_MIRROR_TIMINGS: MirrorTimings = {
  debounceMs: STRUCTURE_DEBOUNCE_MS,
  retryMs: RECONCILE_RETRY_MS,
  offlineAfterMs: OFFLINE_AFTER_MS,
};

/** What the mirror needs of an annex's client. */
export interface MirrorClient {
  request(method: string, path: string): Promise<AnnexResponse>;
}

export interface AnnexMirrorDeps {
  db: Database.Database;
  eventBus: EventBus;
  deviceManager: Pick<DeviceManager, "updateDeviceData" | "updateDeviceStatus">;
  /** The managers' writers, past the owners' guard (each manager's `takeMirrorWriter()`). */
  deviceWriter: DeviceMirrorWriter;
  zoneWriter: ZoneMirrorWriter;
  equipmentWriter: EquipmentMirrorWriter;
  logger: Logger;
  /** The client of an annex (the AnnexManager's). */
  getClient: (annexId: string) => MirrorClient | undefined;
  /** The annex as the API shows it, for `annex.updated` when its grafted zone is set. */
  getAnnex: (annexId: string) => Annex | null;
  /**
   * Called after each reconcile that succeeded (slice D reads what runs on
   * the box there, after the mirror's reads). Must not throw.
   */
  onReconciled?: (annexId: string) => void;
  timings?: Partial<MirrorTimings>;
}

// ── The box's JSON (Sowel's shapes; untrusted, checked field by field) ──────

interface BoxDeviceData {
  key: string;
  type: DataType;
  category: string;
  unit?: string;
  value: unknown;
}

interface BoxDeviceOrder {
  key: string;
  type: DataType;
  category?: string;
  min?: number;
  max?: number;
  step?: number;
  enumValues?: string[];
  unit?: string;
  valueOn?: string | number | boolean;
  valueOff?: string | number | boolean;
}

interface BoxDevice {
  id: string;
  name: string;
  manufacturer?: string;
  model?: string;
  ieeeAddress?: string;
  powerSource: PowerSource;
  status: string;
  data: BoxDeviceData[];
  orders: BoxDeviceOrder[];
}

interface BoxZone {
  id: string;
  name: string;
  parentId: string | null;
  icon: string | null;
  description: string | null;
  displayOrder: number;
}

interface BoxBinding {
  deviceId: string;
  key: string;
  alias: string;
  /** Spec 245 — what the box's owner says the reading measures. */
  userCategory?: string;
}

interface BoxEquipment {
  id: string;
  name: string;
  zoneId: string;
  type: string;
  icon: string | null;
  description: string | null;
  enabled: boolean;
  family: EquipmentFamily | null;
  invertDirection: boolean;
  plugInHybrid: boolean;
  dataBindings: BoxBinding[];
  orderBindings: BoxBinding[];
}

interface Snapshot {
  devices: BoxDevice[];
  zones: BoxZone[];
  root: BoxZone;
  equipments: BoxEquipment[];
}

type Json = Record<string, unknown>;

/** A `device_data` row of a mirrored device, as `applyValues` compares it. */
interface StoredDataRow {
  key: string;
  value: string | null;
  type: string;
  enum_values: string | null;
  value_on: string | null;
  value_off: string | null;
}

/** A `device_data.enum_values` column, tolerating malformed content (as the DeviceManager does). */
function parseEnumValues(raw: string | null): string[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as string[]) : null;
  } catch {
    return null;
  }
}

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.length > 0 ? v : undefined;
const optStr = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;
const wire = (v: unknown): string | number | boolean | undefined =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : undefined;

function parseDevice(raw: unknown): BoxDevice | null {
  if (!isObject(raw)) return null;
  const id = str(raw.id);
  if (!id || id.includes("/")) return null;
  const data: BoxDeviceData[] = [];
  for (const d of Array.isArray(raw.data) ? raw.data : []) {
    if (!isObject(d)) continue;
    const key = str(d.key);
    const type = d.type as DataType;
    if (!key || !DATA_TYPES.has(type) || data.some((x) => x.key === key)) continue;
    data.push({
      key,
      type,
      category: currentCategory(
        correctMeasureCategory(key, (str(d.category) ?? "generic") as DataCategory),
        type,
      ),
      unit: optStr(d.unit),
      value: d.value,
    });
  }
  const orders: BoxDeviceOrder[] = [];
  for (const o of Array.isArray(raw.orders) ? raw.orders : []) {
    if (!isObject(o)) continue;
    const key = str(o.key);
    const type = o.type as DataType;
    if (!key || !DATA_TYPES.has(type) || orders.some((x) => x.key === key)) continue;
    orders.push({
      key,
      type,
      category: currentOrderCategory(str(o.category)),
      min: num(o.min),
      max: num(o.max),
      step: num(o.step),
      enumValues: Array.isArray(o.enumValues)
        ? o.enumValues.filter((e): e is string => typeof e === "string")
        : undefined,
      unit: optStr(o.unit),
      valueOn: wire(o.valueOn),
      valueOff: wire(o.valueOff),
    });
  }
  const powerSource = raw.powerSource as PowerSource;
  return {
    id,
    name: str(raw.name) ?? id,
    manufacturer: optStr(raw.manufacturer),
    model: optStr(raw.model),
    ieeeAddress: optStr(raw.ieeeAddress),
    powerSource: POWER_SOURCES.has(powerSource) ? powerSource : "unknown",
    status: typeof raw.status === "string" ? raw.status : "unknown",
    data,
    orders,
  };
}

/** The box's zone tree (or flat list) as one flat list. */
function flattenZones(raw: unknown[], out: BoxZone[] = []): BoxZone[] {
  for (const z of raw) {
    if (!isObject(z)) continue;
    const id = str(z.id);
    if (id) {
      out.push({
        id,
        name: str(z.name) ?? id,
        parentId: str(z.parentId) ?? null,
        icon: optStr(z.icon) ?? null,
        description: optStr(z.description) ?? null,
        displayOrder: num(z.displayOrder) ?? 0,
      });
    }
    if (Array.isArray(z.children)) flattenZones(z.children, out);
  }
  return out;
}

/** Spec 258: what is left of an annex battery once it can no longer pass for a submeter. */
function withoutMetering(bindings: BoxBinding[], devices: Map<string, BoxDevice>): BoxBinding[] {
  const metering = ["power", "energy"];
  return bindings.filter((b) => {
    const declared = devices.get(b.deviceId)?.data.find((d) => d.key === b.key)?.category;
    return ![b.alias, b.userCategory ?? declared ?? ""].some((v) => metering.includes(v));
  });
}

function parseBindings(raw: unknown): BoxBinding[] {
  const out: BoxBinding[] = [];
  for (const b of Array.isArray(raw) ? raw : []) {
    if (!isObject(b)) continue;
    const deviceId = str(b.deviceId);
    const key = str(b.key);
    const alias = str(b.alias);
    // A binding that names no device (a gate's or a pool cover's derived
    // state) is skipped: Sowel derives its own (FR7).
    if (!deviceId || !key || !alias) continue;
    // `defaultCategory` is there only when the owner chose: `category` is their choice.
    const userCategory = b.defaultCategory !== undefined ? optStr(b.category) : undefined;
    out.push({ deviceId, key, alias, ...(userCategory ? { userCategory } : {}) });
  }
  return out;
}

function parseEquipment(raw: unknown): BoxEquipment | null {
  if (!isObject(raw)) return null;
  const id = str(raw.id);
  const zoneId = str(raw.zoneId);
  if (!id || !zoneId) return null;
  return {
    id,
    name: str(raw.name) ?? id,
    zoneId,
    type: str(raw.type) ?? UNKNOWN_TYPE_FALLBACK,
    icon: optStr(raw.icon) ?? null,
    description: optStr(raw.description) ?? null,
    enabled: raw.enabled !== false,
    family: EQUIPMENT_FAMILIES.includes(raw.family as EquipmentFamily)
      ? (raw.family as EquipmentFamily)
      : null,
    invertDirection: raw.invertDirection === true,
    plugInHybrid: raw.plugInHybrid === true,
    dataBindings: parseBindings(raw.dataBindings),
    orderBindings: parseBindings(raw.orderBindings),
  };
}

/** A reconcile that could not read the box; nothing was changed. */
class SnapshotError extends Error {}

interface MirrorState {
  status: AnnexStatus;
  /** A reconcile succeeded since the link came up: events are applied as they come. */
  synced: boolean;
  running: Promise<void> | null;
  /** A trigger came during the running reconcile: exactly one more follows. */
  again: boolean;
  /** Events held while not synced or during a reconcile, applied after it. */
  held: Json[];
  heldDropped: boolean;
  debounce: ReturnType<typeof setTimeout> | null;
  retry: ReturnType<typeof setTimeout> | null;
  offline: ReturnType<typeof setTimeout> | null;
  /** `<box device id>/<key>` still unknown after a reconcile: dropped, not read again for. */
  ignored: Set<string>;
  /** Devices the mirror marked offline when the link was lost (FR10), by source id. */
  markedOffline: Set<string>;
}

interface AnnexRow {
  id: string;
  name: string;
  parent_zone_id: string;
  zone_id: string | null;
}

export class AnnexMirror {
  private readonly logger: Logger;
  private readonly timings: MirrorTimings;
  private readonly states = new Map<string, MirrorState>();
  /**
   * The names of each annex's main or production meters, mirrored as plain
   * energy meters (SINGLE_METER_TYPES), from its last reconcile. The annex's
   * card says so; kept in memory, read again at every connection.
   */
  private readonly retyped = new Map<string, string[]>();
  private stopped = false;

  constructor(private readonly deps: AnnexMirrorDeps) {
    this.logger = deps.logger.child({ module: "annex-mirror" });
    this.timings = { ...DEFAULT_MIRROR_TIMINGS, ...deps.timings };
  }

  // ── What the AnnexManager tells the mirror ─────────────────

  /** A change of the link's status. */
  onStatus(annexId: string, status: AnnexStatus): void {
    try {
      if (this.stopped) return;
      const state = this.state(annexId);
      const before = state.status;
      state.status = status;
      if (status === "connected") {
        this.clearTimer(state, "offline");
        state.ignored.clear();
        void this.reconcileNow(annexId);
        return;
      }
      // Not connected: what was held belongs to a link that is gone; the next
      // connection reads the box again.
      state.synced = false;
      state.held = [];
      this.clearTimer(state, "debounce");
      this.clearTimer(state, "retry");
      if (status === "detached") {
        this.clearTimer(state, "offline");
        this.markOffline(annexId);
      } else if (status === "unreachable" && before !== "unreachable" && !state.offline) {
        state.offline = setTimeout(() => {
          state.offline = null;
          this.markOffline(annexId);
        }, this.timings.offlineAfterMs);
      }
    } catch (err) {
      this.logger.error({ err, annexId }, "Annex status not applied to the mirror");
    }
  }

  /** What the box streams. */
  onEvents(annexId: string, events: Json[]): void {
    for (const event of events) {
      try {
        this.onEvent(annexId, event);
      } catch (err) {
        this.logger.warn({ err, annexId }, "Annex event not applied");
      }
    }
  }

  /** Stops every timer; the mirror's rows stay. */
  stop(): void {
    this.stopped = true;
    for (const state of this.states.values()) this.clearAll(state);
    this.states.clear();
  }

  /** Forgets an annex (removed): its timers and held events. */
  forget(annexId: string): void {
    const state = this.states.get(annexId);
    if (state) this.clearAll(state);
    this.states.delete(annexId);
    this.retyped.delete(annexId);
  }

  /** The box's main or production meters this annex has, mirrored as energy meters (by name). */
  retypedMeters(annexId: string): string[] {
    return this.retyped.get(annexId) ?? [];
  }

  /**
   * Deletes the annex's rows: equipments, zones (the grafted zone included),
   * devices. The caller holds the transaction and emits the events after it.
   */
  deleteMirror(annexId: string): EngineEvent[] {
    const events: EngineEvent[] = [];
    const equipments = this.deps.db
      .prepare("SELECT id FROM equipments WHERE annex_id = ?")
      .all(annexId) as { id: string }[];
    for (const e of equipments) events.push(...this.deps.equipmentWriter.mirrorDelete(e.id));
    events.push(...this.deleteZones(annexId, new Set()));
    for (const src of this.mirroredDeviceSources(annexId)) {
      events.push(...this.deps.deviceWriter.mirrorRemove(src));
    }
    return events;
  }

  /**
   * The annex's name and parent zone onto its grafted zone (`PUT /annexes/:id`).
   * The caller holds the transaction and emits the events after it.
   */
  applyGraft(annexId: string): EngineEvent[] {
    const annex = this.annexRow(annexId);
    if (!annex?.zone_id) return [];
    const zone = this.deps.db
      .prepare("SELECT icon, description, annex_remote_id FROM zones WHERE id = ? AND annex_id = ?")
      .get(annex.zone_id, annexId) as
      { icon: string | null; description: string | null; annex_remote_id: string } | undefined;
    if (!zone) return [];
    return this.deps.zoneWriter.mirrorUpsert({
      id: annex.zone_id,
      annexId,
      remoteId: zone.annex_remote_id,
      name: annex.name,
      parentId: annex.parent_zone_id,
      icon: zone.icon,
      description: zone.description,
      displayOrder: null,
    }).events;
  }

  /** The box's id of a mirrored equipment (slice C sends its orders there). */
  boxEquipmentId(equipmentId: string): { annexId: string; remoteId: string } | null {
    const row = this.deps.db
      .prepare("SELECT annex_id, annex_remote_id FROM equipments WHERE id = ?")
      .get(equipmentId) as { annex_id: string | null; annex_remote_id: string | null } | undefined;
    return row?.annex_id && row.annex_remote_id
      ? { annexId: row.annex_id, remoteId: row.annex_remote_id }
      : null;
  }

  /**
   * Reads the box and applies it, after the reconcile in progress if any (a
   * trigger during one schedules exactly one more). Resolves when done.
   */
  reconcileNow(annexId: string): Promise<void> {
    const state = this.state(annexId);
    this.clearTimer(state, "debounce");
    if (state.running) {
      state.again = true;
      return state.running;
    }
    const run = async (): Promise<void> => {
      do {
        state.again = false;
        await this.reconcile(annexId, state);
      } while (state.again && state.status === "connected" && !this.stopped);
    };
    state.running = run()
      .catch((err) => this.logger.error({ err, annexId }, "Annex reconcile failed"))
      .finally(() => {
        state.running = null;
      });
    return state.running;
  }

  // ── Events ─────────────────────────────────────────────────

  private onEvent(annexId: string, event: Json): void {
    const state = this.state(annexId);
    const type = event.type as string;
    if (STRUCTURE_EVENTS.has(type)) {
      state.ignored.clear();
      if (state.status === "connected") this.scheduleReconcile(annexId, state);
      return;
    }
    if (type !== "device.data.updated" && type !== "device.status_changed") return;
    if (!state.synced || state.running) {
      this.hold(annexId, state, event);
      return;
    }
    this.apply(annexId, state, event, false);
  }

  /** One data or status event of the box, onto its mirrored device. */
  private apply(annexId: string, state: MirrorState, event: Json, replay: boolean): void {
    const boxDeviceId = str(event.deviceId);
    if (!boxDeviceId) return;
    const src = `${annexId}/${boxDeviceId}`;
    if (event.type === "device.status_changed") {
      const status = event.status;
      if (status !== "online" && status !== "offline") return;
      if (!this.deviceExists(src)) {
        this.unknown(annexId, state, event, `${boxDeviceId}/`, replay);
        return;
      }
      this.deps.deviceManager.updateDeviceStatus(SOLITE_INTEGRATION_ID, src, status);
      return;
    }
    const key = str(event.key);
    // A `null` value goes through: the box does not know it, Sowel's reads unknown.
    if (!key || event.value === undefined) return;
    if (!this.dataKnown(src, key)) {
      this.unknown(annexId, state, event, `${boxDeviceId}/${key}`, replay);
      return;
    }
    // No `sourceTimestamp`: in Sowel it marks an aligned historical window
    // (a Netatmo half hour), which the history and the energy writers treat
    // differently. A live value of the box is a live value; the box's batch
    // is 200 ms (spec 230, night notes).
    this.deps.deviceManager.updateDeviceData(SOLITE_INTEGRATION_ID, src, { [key]: event.value });
  }

  /** A data event names a device or a key Sowel does not know: read the box, then apply it. */
  private unknown(
    annexId: string,
    state: MirrorState,
    event: Json,
    ref: string,
    replay: boolean,
  ): void {
    if (replay || state.ignored.has(ref)) {
      // Still unknown after a reconcile: not the box's either; dropped.
      state.ignored.add(ref);
      this.logger.debug({ annexId, ref }, "Annex event for an unknown device or key dropped");
      return;
    }
    this.hold(annexId, state, event);
    if (state.status === "connected") void this.reconcileNow(annexId);
  }

  private hold(annexId: string, state: MirrorState, event: Json): void {
    state.held.push(event);
    if (state.held.length > MAX_HELD_EVENTS) {
      state.held.shift();
      if (!state.heldDropped) {
        state.heldDropped = true;
        this.logger.warn({ annexId }, "Too many annex events held: the oldest are dropped");
      }
    }
  }

  private scheduleReconcile(annexId: string, state: MirrorState): void {
    this.clearTimer(state, "debounce");
    state.debounce = setTimeout(() => {
      state.debounce = null;
      void this.reconcileNow(annexId);
    }, this.timings.debounceMs);
  }

  // ── The reconcile ──────────────────────────────────────────

  private async reconcile(annexId: string, state: MirrorState): Promise<void> {
    if (state.status !== "connected" || this.stopped) return;
    const client = this.deps.getClient(annexId);
    if (!client) return;
    this.clearTimer(state, "retry");

    let snapshot: Snapshot;
    try {
      snapshot = await this.readSnapshot(client);
    } catch (err) {
      this.logger.warn(
        { annexId, reason: err instanceof Error ? err.message : String(err) },
        "Annex not read: nothing changed, tried again later",
      );
      this.scheduleRetry(annexId, state);
      return;
    }
    // The annex may have been removed, or the link lost, during the reads.
    if (this.states.get(annexId) !== state || state.status !== "connected") return;
    if (!this.annexRow(annexId)) return;

    let events: EngineEvent[];
    let graftSet: boolean;
    try {
      ({ events, graftSet } = this.deps.db.transaction(() => this.write(annexId, snapshot))());
    } catch (err) {
      this.logger.error({ err, annexId }, "Annex mirror not written: nothing changed");
      this.scheduleRetry(annexId, state);
      return;
    }

    for (const event of events) this.deps.eventBus.emit(event);
    const retyped = snapshot.equipments
      .filter((e) => SINGLE_METER_TYPES.has(e.type as EquipmentType))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));
    const retypedChanged = retyped.join("\n") !== this.retypedMeters(annexId).join("\n");
    if (retyped.length > 0) this.retyped.set(annexId, retyped);
    else this.retyped.delete(annexId);
    if (graftSet || retypedChanged) {
      const annex = this.deps.getAnnex(annexId);
      if (annex) this.deps.eventBus.emit({ type: "annex.updated", annex });
    }
    if (events.length > 0) {
      this.logger.info({ annexId, changes: events.length }, "Annex mirror reconciled");
    } else {
      this.logger.debug({ annexId }, "Annex mirror unchanged");
    }

    this.applyValues(annexId, state, snapshot.devices);
    state.markedOffline.clear();

    state.synced = true;
    state.heldDropped = false;
    const held = state.held;
    state.held = [];
    for (const event of held) {
      try {
        this.apply(annexId, state, event, true);
      } catch (err) {
        this.logger.warn({ err, annexId }, "Held annex event not applied");
      }
    }
    this.deps.onReconciled?.(annexId);
  }

  private scheduleRetry(annexId: string, state: MirrorState): void {
    if (state.status !== "connected" || this.stopped) return;
    this.clearTimer(state, "retry");
    state.retry = setTimeout(() => {
      state.retry = null;
      void this.reconcileNow(annexId);
    }, this.timings.retryMs);
  }

  private async readSnapshot(client: MirrorClient): Promise<Snapshot> {
    const read = async (path: string): Promise<unknown[]> => {
      const res = await client.request("GET", path);
      if (res.status !== 200 || !Array.isArray(res.body)) {
        throw new SnapshotError(`${path} answered ${res.status}`);
      }
      return res.body;
    };
    const devicesRaw = await read("/api/v1/devices");
    const zonesRaw = await read("/api/v1/zones");
    const equipmentsRaw = await read("/api/v1/equipments");

    const zones = flattenZones(zonesRaw);
    const root = zones.find((z) => z.parentId === null);
    if (!root) throw new SnapshotError("the zones have no root");
    return {
      devices: devicesRaw.map(parseDevice).filter((d): d is BoxDevice => d !== null),
      zones,
      root,
      equipments: equipmentsRaw.map(parseEquipment).filter((e): e is BoxEquipment => e !== null),
    };
  }

  /** The writes of one reconcile; runs inside its transaction. */
  private write(annexId: string, snap: Snapshot): { events: EngineEvent[]; graftSet: boolean } {
    const db = this.deps.db;
    const annex = this.annexRow(annexId)!;
    const events: EngineEvent[] = [];

    // 1. Devices, added and changed.
    const boxDevices = new Map(snap.devices.map((d) => [d.id, d]));
    const discovered = new Map<string, DiscoveredDevice>();
    for (const d of snap.devices) {
      const desired = this.toDiscovered(annexId, d);
      discovered.set(d.id, desired);
      if (this.deviceFingerprint(desired.friendlyName) !== desiredFingerprint(desired, d.name)) {
        events.push(...this.deps.deviceWriter.mirrorUpsert(desired, d.name));
      }
    }

    // 2. Zones, parents first. The box's root is the grafted zone.
    const zoneIds = new Map<string, string>(
      (
        db.prepare("SELECT id, annex_remote_id FROM zones WHERE annex_id = ?").all(annexId) as {
          id: string;
          annex_remote_id: string;
        }[]
      ).map((r) => [r.annex_remote_id, r.id]),
    );
    const graftedExisting =
      annex.zone_id &&
      db.prepare("SELECT 1 FROM zones WHERE id = ? AND annex_id = ?").get(annex.zone_id, annexId)
        ? annex.zone_id
        : (zoneIds.get(snap.root.id) ?? null);
    const graft = this.deps.zoneWriter.mirrorUpsert({
      id: graftedExisting,
      annexId,
      remoteId: snap.root.id,
      name: annex.name,
      parentId: annex.parent_zone_id,
      icon: snap.root.icon,
      description: snap.root.description,
      displayOrder: null,
    });
    events.push(...graft.events);
    const mapped = new Map<string, string>([[snap.root.id, graft.id]]);
    const kept = new Set<string>([graft.id]);
    // Breadth first from the root, so a parent is written before its rooms; a
    // zone the root does not reach (a broken tree) hangs on the grafted zone.
    const childrenOf = new Map<string, BoxZone[]>();
    for (const z of snap.zones) {
      if (z.id === snap.root.id) continue;
      const parent = z.parentId && z.parentId !== z.id ? z.parentId : snap.root.id;
      childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), z]);
    }
    const order: BoxZone[] = [];
    const queue = [snap.root.id];
    const seen = new Set<string>([snap.root.id]);
    while (queue.length > 0) {
      for (const child of childrenOf.get(queue.shift()!) ?? []) {
        if (seen.has(child.id)) continue;
        seen.add(child.id);
        order.push(child);
        queue.push(child.id);
      }
    }
    for (const z of snap.zones) {
      if (!seen.has(z.id)) {
        seen.add(z.id);
        order.push({ ...z, parentId: snap.root.id });
      }
    }
    for (const z of order) {
      const res = this.deps.zoneWriter.mirrorUpsert({
        id: zoneIds.get(z.id) ?? null,
        annexId,
        remoteId: z.id,
        name: z.name,
        parentId: (z.parentId && mapped.get(z.parentId)) || graft.id,
        icon: z.icon,
        description: z.description,
        displayOrder: z.displayOrder,
      });
      events.push(...res.events);
      mapped.set(z.id, res.id);
      kept.add(res.id);
    }

    // 3. Equipments and their bindings.
    const equipmentIds = new Map<string, string>(
      (
        db
          .prepare("SELECT id, annex_remote_id FROM equipments WHERE annex_id = ?")
          .all(annexId) as { id: string; annex_remote_id: string }[]
      ).map((r) => [r.annex_remote_id, r.id]),
    );
    const keptEquipments = new Set<string>();
    for (const e of snap.equipments) {
      const id = equipmentIds.get(e.id) ?? null;
      const res = this.deps.equipmentWriter.mirrorUpsert({
        id,
        annexId,
        remoteId: e.id,
        name: e.name,
        zoneId: mapped.get(e.zoneId) ?? graft.id,
        type: this.mirroredType(e.type),
        icon: e.icon,
        description: e.description,
        enabled: e.enabled,
        family: e.family,
        invertDirection: e.invertDirection,
        plugInHybrid: e.plugInHybrid,
        dataBindings: this.resolveBindings(
          annexId,
          e.type === "home_battery" ? withoutMetering(e.dataBindings, boxDevices) : e.dataBindings,
          boxDevices,
          "data",
        ),
        orderBindings: this.resolveBindings(annexId, e.orderBindings, boxDevices, "order").map(
          (b) => ({ deviceOrderId: b.deviceDataId, alias: b.alias }),
        ),
      });
      events.push(...res.events);
      keptEquipments.add(res.id);
    }
    for (const [, id] of equipmentIds) {
      if (!keptEquipments.has(id)) events.push(...this.deps.equipmentWriter.mirrorDelete(id));
    }

    // 4. Devices the box no longer has; then the keys a binding kept alive
    // until the step above are let go.
    const keptSources = new Set([...discovered.values()].map((d) => d.friendlyName));
    for (const src of this.mirroredDeviceSources(annexId)) {
      if (!keptSources.has(src)) events.push(...this.deps.deviceWriter.mirrorRemove(src));
    }
    for (const [boxId, desired] of discovered) {
      const name = boxDevices.get(boxId)!.name;
      if (this.deviceFingerprint(desired.friendlyName) !== desiredFingerprint(desired, name)) {
        events.push(...this.deps.deviceWriter.mirrorUpsert(desired, name));
      }
    }

    // 5. Zones the box no longer has, rooms before their parents.
    events.push(...this.deleteZones(annexId, kept));

    // 6. The grafted zone on the annex.
    const graftSet = annex.zone_id !== graft.id;
    if (graftSet) db.prepare("UPDATE annexes SET zone_id = ? WHERE id = ?").run(graft.id, annexId);
    return { events, graftSet };
  }

  /** The box's type, or the one Sowel gives it (FR7 edge cases). */
  private mirroredType(boxType: string): EquipmentType {
    if (!isKnownEquipmentType(boxType)) return UNKNOWN_TYPE_FALLBACK;
    if (SINGLE_METER_TYPES.has(boxType)) return "energy_meter";
    // Spec 258 — the annex's battery is not the house's. A `sensor` and not an
    // `energy_meter`: that type counts as a submeter on its own.
    if (boxType === "home_battery") return "sensor";
    return boxType;
  }

  /**
   * The box's bindings on the mirrored devices' rows of the same key. A key
   * the box's device does not declare is skipped (its row may linger in
   * Sowel only while a binding holds it).
   */
  private resolveBindings(
    annexId: string,
    bindings: BoxBinding[],
    boxDevices: Map<string, BoxDevice>,
    kind: "data" | "order",
  ): { deviceDataId: string; alias: string; userCategory?: string }[] {
    const table = kind === "data" ? "device_data" : "device_orders";
    const stmt = this.deps.db.prepare(
      `SELECT r.id FROM ${table} r JOIN devices d ON d.id = r.device_id
       WHERE d.integration_id = ? AND d.source_device_id = ? AND r.key = ?`,
    );
    const out: { deviceDataId: string; alias: string; userCategory?: string }[] = [];
    for (const b of bindings) {
      const device = boxDevices.get(b.deviceId);
      const declared =
        kind === "data"
          ? device?.data.some((d) => d.key === b.key)
          : device?.orders.some((o) => o.key === b.key);
      if (!declared) continue;
      const row = stmt.get(SOLITE_INTEGRATION_ID, `${annexId}/${b.deviceId}`, b.key) as
        { id: string } | undefined;
      if (row) out.push({ deviceDataId: row.id, alias: b.alias, userCategory: b.userCategory });
    }
    return out;
  }

  /** Deletes the annex's zones not in `kept`, children first. */
  private deleteZones(annexId: string, kept: Set<string>): EngineEvent[] {
    const rows = this.deps.db
      .prepare("SELECT id, parent_id FROM zones WHERE annex_id = ?")
      .all(annexId) as { id: string; parent_id: string | null }[];
    let doomed = rows.filter((r) => !kept.has(r.id));
    const events: EngineEvent[] = [];
    while (doomed.length > 0) {
      const parents = new Set(doomed.map((r) => r.parent_id));
      const leaves = doomed.filter((r) => !parents.has(r.id));
      if (leaves.length === 0) break; // a cycle; cannot happen from a tree
      for (const leaf of leaves) events.push(...this.deps.zoneWriter.mirrorDelete(leaf.id));
      const gone = new Set(leaves.map((r) => r.id));
      doomed = doomed.filter((r) => !gone.has(r.id));
    }
    return events;
  }

  // ── Values, statuses, offline ──────────────────────────────

  /**
   * The box's current values and statuses where Sowel's differ (after the
   * commit). The box's value is compared once normalized as
   * `updateDeviceData` stores it (spec 150: a number sent as a string, an
   * enum word), so that a value the box words otherwise than Sowel is not
   * pushed again at every reconcile (a spurious change, history point and
   * recipe trigger). A `null` from the box (it does not know the value)
   * clears Sowel's: the value reads unknown, as a key never reported.
   */
  private applyValues(annexId: string, state: MirrorState, devices: BoxDevice[]): void {
    const dataStmt = this.deps.db.prepare(
      `SELECT dd.key, dd.value, dd.type, dd.enum_values, dd.value_on, dd.value_off
       FROM device_data dd JOIN devices d ON d.id = dd.device_id
       WHERE d.integration_id = ? AND d.source_device_id = ?`,
    );
    const statusStmt = this.deps.db.prepare(
      "SELECT status FROM devices WHERE integration_id = ? AND source_device_id = ?",
    );
    for (const d of devices) {
      const src = `${annexId}/${d.id}`;
      try {
        const stored = new Map(
          (dataStmt.all(SOLITE_INTEGRATION_ID, src) as StoredDataRow[]).map((r) => [r.key, r]),
        );
        const payload: Record<string, unknown> = {};
        for (const data of d.data) {
          if (data.value === undefined) continue;
          const row = stored.get(data.key);
          if (!row) continue;
          if (data.value === null) {
            // The box does not know this value (a relay's state after it
            // restarted): Sowel's is cleared to unknown rather than kept,
            // once (a stored JSON null is already unknown). No history
            // point: the history writer skips a null.
            if (row.value !== null && row.value !== "null") payload[data.key] = null;
            continue;
          }
          const normalized = normalizeValue(
            data.value,
            row.type as DataType,
            parseEnumValues(row.enum_values),
            parseWireValue(row.value_on),
            parseWireValue(row.value_off),
          ).value;
          if (row.value !== JSON.stringify(normalized)) payload[data.key] = data.value;
        }
        if (Object.keys(payload).length > 0) {
          this.deps.deviceManager.updateDeviceData(SOLITE_INTEGRATION_ID, src, payload);
        }
        const now = statusStmt.get(SOLITE_INTEGRATION_ID, src) as { status: string } | undefined;
        // The box's word when it has one. A device the box does not know the
        // state of yet (`unknown`, after the box restarted) is given back the
        // `online` the link loss took from it, rather than kept offline until
        // its next report.
        const wanted =
          d.status === "online" || d.status === "offline"
            ? d.status
            : state.markedOffline.has(src)
              ? "online"
              : null;
        if (wanted && now && now.status !== wanted) {
          this.deps.deviceManager.updateDeviceStatus(SOLITE_INTEGRATION_ID, src, wanted);
        }
      } catch (err) {
        this.logger.warn({ err, annexId, boxDeviceId: d.id }, "Annex device values not applied");
      }
    }
  }

  /** FR10 — the annex's devices offline (its equipments follow by Sowel's derivation). */
  private markOffline(annexId: string): void {
    try {
      const sources = this.mirroredDeviceSources(annexId);
      const state = this.state(annexId);
      for (const src of sources) {
        this.deps.deviceManager.updateDeviceStatus(SOLITE_INTEGRATION_ID, src, "offline");
        state.markedOffline.add(src);
      }
      if (sources.length > 0) {
        this.logger.info({ annexId, devices: sources.length }, "Annex devices marked offline");
      }
    } catch (err) {
      this.logger.error({ err, annexId }, "Annex devices not marked offline");
    }
  }

  // ── Helpers ────────────────────────────────────────────────

  private state(annexId: string): MirrorState {
    let state = this.states.get(annexId);
    if (!state) {
      state = {
        status: "connecting",
        synced: false,
        running: null,
        again: false,
        held: [],
        heldDropped: false,
        debounce: null,
        retry: null,
        offline: null,
        ignored: new Set(),
        markedOffline: new Set(),
      };
      this.states.set(annexId, state);
    }
    return state;
  }

  private clearTimer(state: MirrorState, which: "debounce" | "retry" | "offline"): void {
    const timer = state[which];
    if (timer) clearTimeout(timer);
    state[which] = null;
  }

  private clearAll(state: MirrorState): void {
    this.clearTimer(state, "debounce");
    this.clearTimer(state, "retry");
    this.clearTimer(state, "offline");
    state.held = [];
    state.status = "connecting";
    state.synced = false;
  }

  private annexRow(annexId: string): AnnexRow | undefined {
    return this.deps.db
      .prepare("SELECT id, name, parent_zone_id, zone_id FROM annexes WHERE id = ?")
      .get(annexId) as AnnexRow | undefined;
  }

  private mirroredDeviceSources(annexId: string): string[] {
    return (
      this.deps.db
        .prepare(
          "SELECT source_device_id FROM devices WHERE integration_id = ? AND substr(source_device_id, 1, ?) = ?",
        )
        .all(SOLITE_INTEGRATION_ID, annexId.length + 1, `${annexId}/`) as {
        source_device_id: string;
      }[]
    ).map((r) => r.source_device_id);
  }

  /** Statements of the live path, prepared once. */
  private hot: { deviceExists: Statement; dataKnown: Statement } | null = null;

  private hotStatements(): { deviceExists: Statement; dataKnown: Statement } {
    this.hot ??= {
      deviceExists: this.deps.db.prepare(
        "SELECT 1 FROM devices WHERE integration_id = ? AND source_device_id = ?",
      ),
      dataKnown: this.deps.db.prepare(
        `SELECT 1 FROM device_data dd JOIN devices d ON d.id = dd.device_id
         WHERE d.integration_id = ? AND d.source_device_id = ? AND dd.key = ?`,
      ),
    };
    return this.hot;
  }

  private deviceExists(src: string): boolean {
    return !!this.hotStatements().deviceExists.get(SOLITE_INTEGRATION_ID, src);
  }

  private dataKnown(src: string, key: string): boolean {
    return !!this.hotStatements().dataKnown.get(SOLITE_INTEGRATION_ID, src, key);
  }

  private toDiscovered(annexId: string, d: BoxDevice): DiscoveredDevice {
    return {
      friendlyName: `${annexId}/${d.id}`,
      ieeeAddress: d.ieeeAddress,
      manufacturer: d.manufacturer,
      model: d.model,
      powerSource: d.powerSource,
      data: d.data.map((x) => ({
        key: x.key,
        type: x.type,
        category: x.category as DataCategory,
        unit: x.unit,
      })),
      orders: d.orders.map((o) => ({ ...o })),
    };
  }

  /** What the device's rows say today, in the shape `desiredFingerprint` builds. */
  private deviceFingerprint(src: string): string | null {
    const db = this.deps.db;
    const device = db
      .prepare(
        `SELECT id, name, manufacturer, model, ieee_address, power_source FROM devices
         WHERE integration_id = ? AND source_device_id = ?`,
      )
      .get(SOLITE_INTEGRATION_ID, src) as
      | {
          id: string;
          name: string;
          manufacturer: string | null;
          model: string | null;
          ieee_address: string | null;
          power_source: string | null;
        }
      | undefined;
    if (!device) return null;
    const data = db
      .prepare(
        `SELECT key, type, category, unit, enum_values, value_on, value_off FROM device_data
         WHERE device_id = ? ORDER BY key`,
      )
      .all(device.id);
    const orders = db
      .prepare(
        `SELECT key, type, category, min_value, max_value, step_value, enum_values, unit, value_on, value_off
         FROM device_orders WHERE device_id = ? ORDER BY key`,
      )
      .all(device.id);
    return JSON.stringify([
      device.name,
      device.manufacturer,
      device.model,
      device.ieee_address,
      device.power_source,
      data,
      orders,
    ]);
  }
}

/** The rows the device writer's `mirrorUpsert` writes for a device, as `deviceFingerprint` reads them. */
function desiredFingerprint(d: DiscoveredDevice, name: string): string {
  const json = (v: unknown) => (v !== undefined ? JSON.stringify(v) : null);
  const byKey = <T extends { key: string }>(a: T[]) =>
    [...a].sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
  return JSON.stringify([
    name,
    d.manufacturer ?? null,
    d.model ?? null,
    d.ieeeAddress ?? null,
    d.powerSource ?? "unknown",
    byKey(d.data).map((x) => ({
      key: x.key,
      type: x.type,
      category: x.category,
      unit: x.unit ?? null,
      enum_values: x.enumValues ? JSON.stringify(x.enumValues) : null,
      value_on: json(x.valueOn),
      value_off: json(x.valueOff),
    })),
    byKey(d.orders).map((o) => ({
      key: o.key,
      type: o.type,
      category: o.category ?? null,
      min_value: o.min ?? null,
      max_value: o.max ?? null,
      step_value: positiveStep(o.step),
      enum_values: o.enumValues ? JSON.stringify(o.enumValues) : null,
      unit: o.unit ?? null,
      value_on: json(o.valueOn),
      value_off: json(o.valueOff),
    })),
  ]);
}

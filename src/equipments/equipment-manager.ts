import { randomUUID } from "node:crypto";
import {
  DEFAULT_NOTIFY_THROTTLE_MS,
  declaredKinds,
  isDetectionKind,
  type CameraNotify,
} from "../shared/camera-detection.js";
import type Database from "better-sqlite3";
import type { Logger } from "../core/logger.js";
import type { EventBus } from "../core/event-bus.js";
import { OrderTimeoutError } from "../integrations/integration-registry.js";
import type { IntegrationRegistry } from "../integrations/integration-registry.js";
import type { DeviceManager } from "../devices/device-manager.js";
import { isKeyGone } from "../devices/key-announcement.js";
import { toISOUtc } from "../core/database.js";
import type {
  Equipment,
  EquipmentFamily,
  EquipmentType,
  EquipmentWithDetails,
  ComputedDataEntry,
  DataBinding,
  DataBindingWithValue,
  EnergyLoadProfile,
  EnergyLoadProfileLearned,
  OrderBinding,
  OrderBindingWithDetails,
  DataType,
  DataCategory,
  MissingSource,
  OrderCategory,
  OrderSource,
  SolarProfile,
  TimedCommand,
  TimedAction,
  AnnexOrderDispatcher,
  AnnexOrderResult,
} from "../shared/types.js";
import { METERING_CATEGORIES } from "../shared/constants.js";
import { maskPrivateValue } from "../shared/private-values.js";
import {
  CANDIDATE_BASED_TYPES,
  computeBindingCandidates,
  freeCandidates,
  inferBindingCategory,
  inferDataBindingCategory,
  FOLLOWING_OVERRIDES,
} from "../shared/binding-candidates.js";
import { correctMeasureCategory, measureChoices } from "../shared/measure-categories.js";
import {
  currentCategory,
  currentOrderCategory,
  FORMER_DATA_NAMES,
  FORMER_ORDER_NAMES,
} from "../shared/former-names.js";
import {
  LAMP_ORDERS,
  markPlugOrders,
  ownOnOffFirst,
  withoutPlugRelay,
} from "../shared/own-on-off.js";
import { dimmerSends } from "../shared/light-modules.js";
import { parseWireValue, resolveWireValue } from "../shared/order-wire-value.js";
import { isActiveSolarProfile } from "../energy/pv/solar-profile.js";
import {
  normalizeVmcSpeed,
  planSpeedTransition,
  VmcHighSpeedUnavailableError,
} from "./vmc-controller.js";
import { deriveEquipmentStatus, isStaleBinding } from "./equipment-status.js";
import { powerReportedAt, resolveFreshnessBudget } from "../shared/reading-freshness.js";
import { mayRetry, RETRY_CHANNEL } from "./order-repeat.js";
import { heaterModeOrder, isPilotWireMode, resolveHeaterState } from "../shared/heater-contract.js";
import {
  HOME_BATTERY_ALIASES,
  HOME_BATTERY_POWER_CATEGORY,
  HOME_BATTERY_CELL_CATEGORY,
  HOME_BATTERY_SETPOINT_CATEGORY,
  isHomeBatteryDevice,
  HOME_BATTERY_SETPOINT_ORDER_CATEGORY,
  homeBatteryPowerDevice,
  homeBatteryValue,
  isReservedOrder,
  meterReadings,
  type HomeBatteryVerdict,
} from "../shared/home-battery-contract.js";
import { findHomeBattery } from "../shared/home-battery-rank.js";
import { computeBindingPlan, isCountedElsewhere, NOTHING_TO_BIND } from "../shared/binding-plan.js";
import { isOwnUse } from "../shared/equipment-contracts.js";
import { leftoverBindings, type NewBinding } from "./leftover-bindings.js";
import type { Device, DeviceWithDetails, EngineEvent } from "../shared/types.js";
import { orderValueShapeError } from "./order-value-shape.js";
import {
  ANNEX_OWNED_STATUS,
  annexIdOfDevice,
  annexNameOf,
  managedByAnnexMessage,
  ANNEX_UNREACHABLE,
} from "../shared/annex-ownership.js";
import {
  RecipeOutputs,
  isCoreVirtualAlias,
  recipeOutputBindingId,
  type RecipeOutput,
  type RecipeOutputTarget,
} from "./recipe-outputs.js";

/** A function that returns computed data entries for a given equipment. */
export type ComputedDataProvider = (equipmentId: string) => ComputedDataEntry[];

/** Spec 174 — supplies the revert an equipment owes, when a window is running. */
export type TimedActionProvider = (equipmentId: string) => TimedAction | null;

/**
 * Issue #1700: how long an order of a zone order waits for the one before it on
 * the same integration. Above what an integration that works takes, an annex
 * included (15 s): only one that is silent or nearly so is not waited for.
 */
export const ZONE_ORDER_PACE_MS = 20_000;

/** Waits for `work`, which never rejects, for `ms` at most. */
async function settledWithin(work: Promise<void>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([work, new Promise((r) => (timer = setTimeout(r, ms)))]);
  clearTimeout(timer);
}

// ============================================================
// Valid EquipmentType values
// ============================================================

const VALID_EQUIPMENT_TYPES: Set<string> = new Set([
  "light_onoff",
  "light_dimmable",
  "light_color",
  "shutter",
  "awning",
  "door",
  "window",
  "switch",
  "sensor",
  "button",
  "thermostat",
  "weather",
  "weather_forecast",
  "gate",
  "heater",
  "water_heater",
  "energy_meter",
  "main_energy_meter",
  "energy_production_meter",
  "solar_panel",
  "media_player",
  "appliance",
  "washing_machine",
  "water_valve",
  "pool_pump",
  "pool_cover",
  "pool_heat_pump",
  "display",
  "camera",
  "vmc",
  "ups",
  "ev_charger",
  "electric_vehicle",
  "home_battery",
]);

// ============================================================
// Input types
// ============================================================

interface CreateEquipmentInput {
  name: string;
  zoneId: string;
  type: EquipmentType;
  icon?: string;
  description?: string;
  invertDirection?: boolean;
}

interface UpdateEquipmentInput {
  name?: string;
  zoneId?: string;
  type?: EquipmentType;
  icon?: string | null;
  description?: string | null;
  enabled?: boolean;
  /** Spec 140 — flexible-load declaration. `null` clears the profile. */
  energyProfile?: EnergyLoadProfile | null;
  /** Spec 160 — declared array geometry. `null` clears it. */
  solarProfile?: SolarProfile | null;
  /** Spec 146 — opt-in confirmation before actuating (gate v1). */
  requireConfirmation?: boolean;
  /** Spec 154 — invert shutter-family command direction. */
  invertDirection?: boolean;
  /** Spec 188 O10 — follow orders to their outcome. `null` = the type's default. */
  trackOrderOutcome?: boolean | null;
  /** Spec 173 — the meter that already counts this equipment. `null` clears it. */
  meteringParentId?: string | null;
  /** Spec 179 — this meter is fed by a separate supply. */
  separateSupply?: boolean;
  /** Spec 195 — negative power on this meter is local production. */
  localProduction?: boolean;
  /** Spec 208 — a switch's family. `null` clears it. */
  family?: EquipmentFamily | null;
  /** Spec 191 — this electric vehicle is a plug-in hybrid. */
  plugInHybrid?: boolean;
  /** Spec 193 — an EV charger's usual vehicle. `null` clears it. */
  usualVehicleId?: string | null;
  /** Spec 174 phase 2 — the timed command this equipment offers. `null` clears it. */
  timedCommand?: TimedCommand | null;
  /** Spec 251: the camera's notifications; an absent field takes its default, `null` turns them off. */
  cameraNotify?: Partial<CameraNotify> | null;
}

/** Spec 230 — an equipment as the annex mirror writes it. */
export interface OrderResult {
  success: boolean;
  error?: string;
  /** Sent, and never answered: it may have been carried out (#1700, #1713). */
  noAnswer?: boolean;
}

export interface MirrorEquipmentInput {
  /** Sowel's id of the equipment; null to create it. */
  id: string | null;
  annexId: string;
  /** The box's id of the equipment. */
  remoteId: string;
  name: string;
  zoneId: string;
  type: EquipmentType;
  icon: string | null;
  description: string | null;
  enabled: boolean;
  /** The type's optional fields that describe the thing, as the box has them. */
  family: EquipmentFamily | null;
  invertDirection: boolean;
  plugInHybrid: boolean;
  /** The bindings, on the mirrored devices' data and orders. */
  dataBindings: { deviceDataId: string; alias: string; userCategory?: string }[];
  orderBindings: { deviceOrderId: string; alias: string }[];
}

/** True for a type Sowel knows (spec 230: a box newer than Sowel may send another). */
export function isKnownEquipmentType(type: string): type is EquipmentType {
  return VALID_EQUIPMENT_TYPES.has(type);
}

// ============================================================
// Equipment Manager
// ============================================================

const sqlList = (words: ReadonlySet<string>): string =>
  [...words].map((word) => `'${word}'`).join(", ");

const acceptsStop = (values: readonly string[] | undefined): boolean =>
  !values?.length || values.some((v) => v.toUpperCase() === "STOP");

/** Said to a person, a recipe or a mode that orders the power of the battery (spec 273). */
export const RESERVED_ORDER =
  "Only Sowel sets the power of the home battery: this order cannot be sent";

/**
 * The category of an order binding: its equipment's, else its device's. The
 * reserved order keeps its own on any equipment (spec 273): bound to a pool
 * cover it would become a position, and anyone could send it.
 */
const ORDER_CATEGORY = `CASE WHEN do2.category = '${HOME_BATTERY_SETPOINT_ORDER_CATEGORY}'
                     THEN do2.category ELSE COALESCE(ob.category_override, do2.category) END`;

export class EquipmentManager {
  private db: Database.Database;
  private logger: Logger;
  private eventBus: EventBus;
  private integrationRegistry: IntegrationRegistry;
  private deviceManager: DeviceManager;
  private stmts: ReturnType<typeof this.prepareStatements>;
  private unsubscribe: (() => void) | null = null;

  /** Registered computed data providers (e.g. EnergyAggregator). */
  private computedDataProviders: ComputedDataProvider[] = [];
  private timedActionProvider: TimedActionProvider | null = null;
  /** Spec 230 (FR11) — where an order on an annex's equipment goes; null until set at start. */
  private annexOrders: AnnexOrderDispatcher | null = null;
  private homeBatteryVerdict: { equipmentId: string } & HomeBatteryVerdict = { equipmentId: "" };

  /** Gate equipments with a pending command — state is "unknown" until next sensor update */
  private pendingToggles = new Set<string>();

  /** Tracks integrations with recent order failures — for alarm raise/resolve. */
  private failedIntegrations = new Set<string>();

  /** Spec 214 — data running recipe instances publish on equipments. */
  private recipeOutputs = new RecipeOutputs();
  /** Refusals already logged, so a recipe publishing every 30 s logs one line, not thousands. */
  private recipeDenialsLogged = new Set<string>();

  constructor(
    db: Database.Database,
    eventBus: EventBus,
    integrationRegistry: IntegrationRegistry,
    deviceManager: DeviceManager,
    logger: Logger,
  ) {
    this.db = db;
    this.eventBus = eventBus;
    this.integrationRegistry = integrationRegistry;
    this.deviceManager = deviceManager;
    this.logger = logger.child({ module: "equipment-manager" });
    this.stmts = this.prepareStatements();

    // Listen for device data changes to propagate to equipment bindings
    this.unsubscribe = this.eventBus.on((event) => {
      if (event.type === "device.data.updated") {
        try {
          this.handleDeviceDataUpdated(
            event.dataId,
            event.value,
            event.previous,
            event.sourceTimestamp,
            event.private,
          );
        } catch (err) {
          this.logger.error({ err }, "Error handling device.data.updated for equipment bindings");
        }
      }
    });
  }

  destroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  /**
   * Spec 230 (FR11) — the sender of the orders on an annex's equipments (the
   * AnnexManager, given here at start so that this folder does not import the
   * annexes'). Without it, such an order fails with `Annex unreachable`.
   */
  setAnnexOrderDispatcher(dispatcher: AnnexOrderDispatcher): void {
    this.annexOrders = dispatcher;
  }

  /** Spec 258: what the other meters say of the battery's power (`HomeBatteryWatch`). */
  setHomeBatteryVerdict(equipmentId: string, verdict: HomeBatteryVerdict): void {
    this.homeBatteryVerdict = { equipmentId, ...verdict };
  }

  /** Register a provider that supplies computed data entries for equipments. */
  registerComputedDataProvider(provider: ComputedDataProvider): void {
    this.computedDataProviders.push(provider);
  }

  /**
   * Register the source of timed actions (spec 174). One provider, not a list:
   * an equipment has at most one deadline standing, and two answers would be
   * a bug rather than an aggregation.
   */
  registerTimedActionProvider(provider: TimedActionProvider): void {
    this.timedActionProvider = provider;
  }

  private getTimedAction(equipmentId: string): TimedAction | null {
    if (!this.timedActionProvider) return null;
    try {
      return this.timedActionProvider(equipmentId);
    } catch {
      // A provider must not break equipment queries.
      return null;
    }
  }

  /** Collect computed data from all registered providers for a given equipment. */
  /**
   * Spec 211 — the computed data entries of an equipment alone, without the
   * bindings, orders and status `getByIdWithDetails` also builds.
   */
  getComputedDataFor(equipmentId: string): ComputedDataEntry[] {
    return this.getComputedData(equipmentId);
  }

  private getComputedData(equipmentId: string): ComputedDataEntry[] {
    const entries: ComputedDataEntry[] = [];
    for (const provider of this.computedDataProviders) {
      try {
        entries.push(...provider(equipmentId));
      } catch {
        // Providers must not break equipment queries
      }
    }
    return entries;
  }

  private prepareStatements() {
    return {
      // Equipment CRUD
      insertEquipment: this.db.prepare(
        `INSERT INTO equipments (id, name, zone_id, type, icon, description, enabled,
           invert_direction)
         VALUES (@id, @name, @zoneId, @type, @icon, @description, @enabled, @invertDirection)`,
      ),
      // Spec 230 — the annex mirror's rows.
      insertMirrorEquipment: this.db.prepare(
        `INSERT INTO equipments (id, name, zone_id, type, icon, description, enabled,
           family, invert_direction, plug_in_hybrid, annex_id, annex_remote_id)
         VALUES (@id, @name, @zoneId, @type, @icon, @description, @enabled,
           @family, @invertDirection, @plugInHybrid, @annexId, @remoteId)`,
      ),
      updateMirrorEquipment: this.db.prepare(
        `UPDATE equipments SET name = @name, zone_id = @zoneId, type = @type, icon = @icon,
           description = @description, enabled = @enabled, family = @family,
           invert_direction = @invertDirection, plug_in_hybrid = @plugInHybrid,
           updated_at = datetime('now') WHERE id = @id`,
      ),
      zoneAnnexId: this.db.prepare("SELECT annex_id FROM zones WHERE id = ?"),
      deviceOfData: this.db.prepare(
        `SELECT d.integration_id, d.source_device_id FROM device_data dd
         JOIN devices d ON d.id = dd.device_id WHERE dd.id = ?`,
      ),
      deviceOfOrder: this.db.prepare(
        `SELECT d.integration_id, d.source_device_id, d.measures_only FROM device_orders do2
         JOIN devices d ON d.id = do2.device_id WHERE do2.id = ?`,
      ),
      // Spec 263 — the equipments that use a command of a device.
      orderUsersOfDevice: this.db.prepare(
        `SELECT DISTINCT e.id, e.name FROM order_bindings ob
         JOIN device_orders do2 ON do2.id = ob.device_order_id
         JOIN equipments e ON e.id = ob.equipment_id
         WHERE do2.device_id = ? ORDER BY e.name`,
      ),
      // Spec 266 — the equipments that read whether a device is on.
      onOffUsersOfDevice: this.db
        .prepare(
          `SELECT DISTINCT db.equipment_id FROM data_bindings db
           JOIN device_data dd ON dd.id = db.device_data_id
           WHERE dd.device_id = ? AND dd.category = 'on_off_state'`,
        )
        .pluck(),
      // Spec 267 — what the other equipments hold of a device.
      dataKeysOfOthers: this.db.prepare(
        `SELECT DISTINCT dd.key FROM data_bindings db
         JOIN device_data dd ON dd.id = db.device_data_id
         WHERE dd.device_id = ? AND db.equipment_id IS NOT ?`,
      ),
      orderKeysOfOthers: this.db.prepare(
        `SELECT DISTINCT do2.key FROM order_bindings ob
         JOIN device_orders do2 ON do2.id = ob.device_order_id
         WHERE do2.device_id = ? AND ob.equipment_id IS NOT ?`,
      ),
      // The relays of a device that a filtration pump switches.
      orderKeysOfPumps: this.db.prepare(
        `SELECT DISTINCT do2.key FROM order_bindings ob
         JOIN device_orders do2 ON do2.id = ob.device_order_id
         JOIN equipments e ON e.id = ob.equipment_id
         WHERE do2.device_id = ? AND e.type = 'pool_pump' AND ob.equipment_id IS NOT ?`,
      ),
      deleteDataBindingsOfEquipment: this.db.prepare(
        "DELETE FROM data_bindings WHERE equipment_id = ?",
      ),
      deleteOrderBindingsOfEquipment: this.db.prepare(
        "DELETE FROM order_bindings WHERE equipment_id = ?",
      ),
      setInvertDirection: this.db.prepare(
        "UPDATE equipments SET invert_direction = ?, updated_at = datetime('now') WHERE id = ?",
      ),
      deleteOrderBindingsOfDevice: this.db.prepare(
        `DELETE FROM order_bindings
         WHERE device_order_id IN (SELECT id FROM device_orders WHERE device_id = ?)`,
      ),
      measuresOnlyOrders: this.db.prepare(
        `SELECT category, device_id AS deviceId FROM device_orders WHERE device_id IN (
           SELECT dd.device_id FROM data_bindings db
           JOIN device_data dd ON dd.id = db.device_data_id
           JOIN devices d ON d.id = dd.device_id
           WHERE db.equipment_id = ? AND d.measures_only = 1)`,
      ),
      // Spec 266 — what a light's device is, whatever the equipment binds of it.
      lightDevice: this.db.prepare(
        `SELECT
           EXISTS (SELECT 1 FROM device_data WHERE device_id = @id AND type = 'number'
                   AND category IN (${sqlList(METERING_CATEGORIES)})) AS measures,
           EXISTS (SELECT 1 FROM device_orders WHERE device_id = @id
                   AND category IN (${sqlList(LAMP_ORDERS)})) AS dims`,
      ),
      deviceSourceById: this.db.prepare(
        "SELECT integration_id, source_device_id FROM devices WHERE id = ?",
      ),
      getEquipmentById: this.db.prepare("SELECT * FROM equipments WHERE id = ?"),
      // Equipments that bind any data of a given device (reverse lookup, spec 143/#472).
      equipmentIdsForDevice: this.db.prepare(
        `SELECT DISTINCT db.equipment_id AS equipmentId
         FROM data_bindings db
         JOIN device_data dd ON db.device_data_id = dd.id
         WHERE dd.device_id = ?`,
      ),
      getAllEquipments: this.db.prepare("SELECT * FROM equipments ORDER BY name"),
      getEquipmentsByZone: this.db.prepare(
        "SELECT * FROM equipments WHERE zone_id = ? ORDER BY name",
      ),
      updateEquipment: this.db.prepare(
        `UPDATE equipments SET name = @name, zone_id = @zoneId,
         type = @type, icon = @icon, description = @description, enabled = @enabled,
         energy_profile = @energyProfile, require_confirmation = @requireConfirmation,
         invert_direction = @invertDirection, solar_profile = @solarProfile,
         track_order_outcome = @trackOrderOutcome,
         metering_parent_id = @meteringParentId, separate_supply = @separateSupply,
         local_production = @localProduction, family = @family,
         plug_in_hybrid = @plugInHybrid, usual_vehicle_id = @usualVehicleId,
         timed_command = @timedCommand, camera_notify = @cameraNotify,
         updated_at = datetime('now') WHERE id = @id`,
      ),
      // Spec 251: through the device, so that the detection needs no binding.
      getDetectionData: this.db.prepare(
        `SELECT dd.id, dd.value, dd.enum_values, dd.last_updated FROM device_data dd
          WHERE dd.category = 'camera_detection' AND dd.device_id IN (
            SELECT d2.device_id FROM data_bindings b
              JOIN device_data d2 ON d2.id = b.device_data_id WHERE b.equipment_id = ?)
          ORDER BY dd.last_updated DESC LIMIT 1`,
      ),
      getCamerasNotifying: this.db.prepare(
        `SELECT DISTINCT e.id, e.name, e.camera_notify FROM device_data dd
           JOIN device_data d2 ON d2.device_id = dd.device_id
           JOIN data_bindings b ON b.device_data_id = d2.id
           JOIN equipments e ON e.id = b.equipment_id
          WHERE dd.id = ? AND dd.category = 'camera_detection'
            AND e.type = 'camera' AND e.enabled = 1 AND e.camera_notify IS NOT NULL`,
      ),
      updateEquipmentEnergyProfile: this.db.prepare(
        `UPDATE equipments SET energy_profile = ?, updated_at = datetime('now') WHERE id = ?`,
      ),
      deleteEquipment: this.db.prepare("DELETE FROM equipments WHERE id = ?"),
      clearUsualVehicle: this.db.prepare(
        `UPDATE equipments SET usual_vehicle_id = NULL, updated_at = datetime('now')
          WHERE usual_vehicle_id = ?`,
      ),
      chargersWithUsualVehicle: this.db.prepare(
        "SELECT id FROM equipments WHERE usual_vehicle_id = ?",
      ),
      countEquipmentsByZone: this.db.prepare(
        "SELECT COUNT(*) as count FROM equipments WHERE zone_id = ?",
      ),

      // Spec 266 — the bindings of an equipment come back by alias. Whoever takes
      // « the first one » relies on it: this is the order SQLite followed through
      // the index of the UNIQUE constraint, before it was written here.

      // DataBinding
      insertDataBinding: this.db.prepare(
        `INSERT INTO data_bindings (id, equipment_id, device_data_id, alias, category_override)
         VALUES (@id, @equipmentId, @deviceDataId, @alias, @categoryOverride)`,
      ),
      deleteDataBinding: this.db.prepare("DELETE FROM data_bindings WHERE id = ?"),
      getDataBindingById: this.db.prepare("SELECT * FROM data_bindings WHERE id = ?"),
      getDataBindingsByEquipment: this.db.prepare(
        "SELECT * FROM data_bindings WHERE equipment_id = ? ORDER BY alias, rowid",
      ),
      getDataBindingsByDeviceData: this.db.prepare(
        "SELECT * FROM data_bindings WHERE device_data_id = ? ORDER BY rowid",
      ),
      getDataBindingsWithValues: this.db.prepare(
        `SELECT db.id, db.equipment_id, db.device_data_id, db.alias, db.historize,
                dd.device_id, d.name as device_name, d.status as device_status, d.integration_id,
                dd.key, dd.type,
                COALESCE(db.user_category, db.category_override, dd.category) as category,
                COALESCE(db.category_override, dd.category) as default_category, db.user_category,
                dd.value, dd.unit, dd.enum_values, dd.last_updated, dd.last_changed,
                d.missing_since, d.measures_only, dd.announcement
         FROM data_bindings db
         JOIN device_data dd ON db.device_data_id = dd.id
         JOIN devices d ON dd.device_id = d.id
         WHERE db.equipment_id = ?
         ORDER BY db.alias, db.rowid`,
      ),
      setHistorize: this.db.prepare("UPDATE data_bindings SET historize = ? WHERE id = ?"),
      setUserCategory: this.db.prepare("UPDATE data_bindings SET user_category = ? WHERE id = ?"),
      deviceDataCategory: this.db.prepare("SELECT category FROM device_data WHERE id = ?").pluck(),
      dataOfSameDevice: this.db.prepare(
        `SELECT id, category, type FROM device_data
         WHERE device_id = (SELECT device_id FROM device_data WHERE id = ?)`,
      ),

      // OrderBinding
      insertOrderBinding: this.db.prepare(
        `INSERT INTO order_bindings (id, equipment_id, device_order_id, alias, category_override)
         VALUES (@id, @equipmentId, @deviceOrderId, @alias, @categoryOverride)`,
      ),
      updateOrderBindingCategoryOverride: this.db.prepare(
        `UPDATE order_bindings SET category_override = ? WHERE id = ?`,
      ),
      updateDataBindingCategoryOverride: this.db.prepare(
        `UPDATE data_bindings SET category_override = ? WHERE id = ?`,
      ),
      getOrderBindingsByEquipmentWithOrder: this.db.prepare(
        `SELECT ob.id, ob.equipment_id, ob.device_order_id, ob.alias,
                do2.type, do2.enum_values, do2.min_value, do2.max_value
         FROM order_bindings ob
         JOIN device_orders do2 ON ob.device_order_id = do2.id
         WHERE ob.equipment_id = ?
         ORDER BY ob.alias, ob.device_order_id, ob.rowid`,
      ),
      deleteOrderBinding: this.db.prepare("DELETE FROM order_bindings WHERE id = ?"),
      getOrderBindingById: this.db.prepare("SELECT * FROM order_bindings WHERE id = ?"),
      getOrderBindingsByEquipment: this.db.prepare(
        "SELECT * FROM order_bindings WHERE equipment_id = ? ORDER BY alias, device_order_id, rowid",
      ),
      getOrderBindingsWithDetails: this.db.prepare(
        `SELECT ob.id, ob.equipment_id, ob.device_order_id, ob.alias,
                do2.device_id, d.name as device_name, do2.key, do2.type,
                ${ORDER_CATEGORY} as category,
                do2.min_value, do2.max_value, do2.step_value,
                do2.enum_values, do2.unit, d.missing_since, do2.announcement
         FROM order_bindings ob
         JOIN device_orders do2 ON ob.device_order_id = do2.id
         JOIN devices d ON do2.device_id = d.id
         WHERE ob.equipment_id = ?
         ORDER BY ob.alias, ob.device_order_id, ob.rowid`,
      ),
      getOrderBindingsByAlias: this.db.prepare(
        `SELECT ob.id, ob.equipment_id, ob.device_order_id, ob.alias,
                do2.device_id, d.name as device_name, do2.key, do2.type,
                ${ORDER_CATEGORY} as category,
                do2.min_value, do2.max_value, do2.step_value,
                do2.enum_values, do2.unit, do2.value_on, do2.value_off,
                d.missing_since, do2.announcement
         FROM order_bindings ob
         JOIN device_orders do2 ON ob.device_order_id = do2.id
         JOIN devices d ON do2.device_id = d.id
         WHERE ob.equipment_id = ? AND ob.alias = ?
         ORDER BY ob.device_order_id, ob.rowid`,
      ),

      // Raw data bindings with device_data values (for gate state derivation — no recursion).
      // A device that is gone says nothing (spec 265), as in the zones.
      getRawDataBindingsForEquipment: this.db.prepare(
        `SELECT db.alias, dd.key, dd.category, dd.value
         FROM data_bindings db
         JOIN device_data dd ON db.device_data_id = dd.id
         JOIN devices d ON dd.device_id = d.id
         WHERE db.equipment_id = ? AND d.missing_since IS NULL
         ORDER BY db.alias, db.rowid`,
      ),

      // Validation helpers
      checkZoneExists: this.db.prepare("SELECT id FROM zones WHERE id = ?"),
      checkDeviceDataExists: this.db.prepare("SELECT id FROM device_data WHERE id = ?"),
      checkDeviceOrderExists: this.db.prepare("SELECT id FROM device_orders WHERE id = ?"),
      getDeviceOrderById: this.db.prepare(
        "SELECT id, device_id, key, type, category, min_value, max_value, enum_values, unit FROM device_orders WHERE id = ?",
      ),
    };
  }

  // ============================================================
  // Equipment CRUD
  // ============================================================

  create(input: CreateEquipmentInput): Equipment {
    const equipment = this.insertEquipment(input);
    this.announceCreated(equipment);
    return equipment;
  }

  private announceCreated(equipment: Equipment): void {
    const { id, name, type } = equipment;
    this.logger.info({ equipmentId: id, name, type }, "Equipment created");
    this.eventBus.emit({ type: "equipment.created", equipment });
  }

  /** Checks and writes, and tells nobody: the caller may still roll back. */
  private insertEquipment(input: CreateEquipmentInput): Equipment {
    if (!VALID_EQUIPMENT_TYPES.has(input.type)) {
      throw new EquipmentError(`Invalid equipment type: ${input.type}`, 400);
    }

    this.refuseSecondReferenceMeter(input.type);
    if (input.type === "home_battery") this.refuseSecondHomeBattery();

    // Validate zone exists
    if (!this.stmts.checkZoneExists.get(input.zoneId)) {
      throw new EquipmentError(`Zone not found: ${input.zoneId}`, 404);
    }
    // Spec 230 (FR9) — nothing is created inside an annex's zones.
    this.refuseMirroredZone(input.zoneId);

    const id = randomUUID();
    this.stmts.insertEquipment.run({
      id,
      name: input.name,
      zoneId: input.zoneId,
      type: input.type,
      icon: input.icon ?? null,
      description: input.description ?? null,
      enabled: 1,
      invertDirection: input.invertDirection ? 1 : 0,
    });

    return this.getById(id)!;
  }

  /**
   * Creates an equipment with what its devices give it, in one transaction (spec
   * 267): the plan of the form, and an error leaves no equipment. The events come
   * after the commit.
   */
  createWithAutoBindings(input: CreateEquipmentInput & DeviceChoice): EquipmentWithDetails {
    const plan = this.planFor(input.type, input);
    const equipment = this.db.transaction(() => {
      const created = this.insertEquipment(input);
      this.writePlan(created, plan);
      return created;
    })();
    this.announceCreated(equipment);
    this.emitEquipmentUpdated(equipment.id);
    return this.getByIdWithDetails(equipment.id)!;
  }

  /**
   * Spec 267 — gives an equipment other devices: all its bindings are replaced,
   * in one transaction, or none is. Refused before any write when they give it
   * nothing: it would be left with neither the former ones nor the new ones.
   */
  replaceDevices(
    id: string,
    choice: DeviceChoice & { invertDirection?: boolean },
  ): EquipmentWithDetails {
    const equipment = this.getById(id);
    if (!equipment) throw new EquipmentError("Equipment not found", 404);
    this.refuseMirrored(equipment);
    for (const deviceId of choice.deviceIds) {
      if (!this.stmts.deviceSourceById.get(deviceId)) {
        throw new EquipmentError(`Device not found: ${deviceId}`, 404);
      }
    }
    const plan = this.planFor(equipment.type, choice, id);
    if (plan.length === 0) throw new EquipmentError(NOTHING_TO_BIND, 400);

    this.db.transaction(() => {
      this.stmts.deleteDataBindingsOfEquipment.run(id);
      this.stmts.deleteOrderBindingsOfEquipment.run(id);
      if (choice.invertDirection !== undefined) {
        this.stmts.setInvertDirection.run(choice.invertDirection ? 1 : 0, id);
      }
      this.writePlan(equipment, plan);
    })();
    this.logger.info(
      { equipmentId: id, deviceIds: choice.deviceIds, bindings: plan.length },
      "Equipment devices replaced",
    );
    this.emitEquipmentUpdated(id);
    return this.getByIdWithDetails(id)!;
  }

  /** Inside a transaction: any error rolls back what the caller wrote too. */
  private writePlan(equipment: Equipment, plan: readonly NewBinding[]): void {
    for (const { kind, sourceId, alias } of plan) {
      if (kind === "data") this.insertData(equipment, sourceId, alias);
      else this.insertOrder(equipment, sourceId, alias);
    }
  }

  /**
   * Spec 267 — what these devices give an equipment of this type: the plan of
   * the form, `src/shared/binding-plan.ts`. Reads only. A caller that says
   * nothing of `channels` also gets what the plan leaves (`leftoverBindings`).
   *
   * `exceptId`: the equipment whose devices change, so that its own bindings do
   * not make its channel look taken.
   */
  private planFor(type: EquipmentType, choice: DeviceChoice, exceptId?: string): NewBinding[] {
    const devices = [...new Set(choice.deviceIds)].flatMap((deviceId) => {
      const source = this.stmts.deviceSourceById.get(deviceId) as DeviceSourceRow | undefined;
      if (source) this.refuseAnnexDevice(source);
      const device = this.deviceManager.getByIdWithDetails(deviceId);
      if (device) return [device];
      this.logger.warn({ deviceId }, "Device not found for auto-binding");
      return [];
    });
    const candidateByDevice = this.channelsOf(type, devices, choice.channels ?? {}, exceptId);
    // Spec 271: what another equipment counts is not counted here again.
    const readElsewhere = new Set(
      devices.flatMap(({ id, data }) => {
        const keys = this.keysOfOthers(this.stmts.dataKeysOfOthers, id, exceptId);
        return data.filter((d) => keys.has(d.key)).map((d) => d.id);
      }),
    );
    let plan = computeBindingPlan(devices, type, { candidateByDevice, readElsewhere });

    // Spec 258 — the meter of a home battery feeds it alone: the rest goes on.
    const refused = devices
      .flatMap((device) => device.data.map((data) => ({ device, data })))
      .filter(({ data }) => this.otherReader(type, data.id, exceptId));
    const refusedIds = new Set(refused.map(({ data }) => data.id));
    const wanted = plan.find((p) => refusedIds.has(p.sourceId));
    if (wanted) {
      if (type === "home_battery") this.refuseSharedBatteryMeter(type, wanted.sourceId, exceptId);
      this.logger.warn(
        { type, keys: refused.map(({ device, data }) => `${device.name}.${data.key}`) },
        "Readings of the home battery's meter left out",
      );
      plan = computeBindingPlan(devices, type, {
        candidateByDevice,
        readElsewhere,
        skipSourceIds: refusedIds,
      });
    }
    if (choice.channels) return plan;
    for (const device of devices) {
      if (!isCountedElsewhere(device, readElsewhere)) continue;
      for (const d of device.data) if (isOwnUse(type, d.category)) refusedIds.add(d.id);
    }
    return [...plan, ...leftoverBindings(type, devices, plan, refusedIds)];
  }

  /**
   * The channel of each device: the one named, else the first that no other
   * equipment uses, else the first. A pool heat pump takes no relay for itself,
   * it listens to the filtration pump's: that one, else the first.
   */
  private channelsOf(
    type: EquipmentType,
    devices: readonly DeviceWithDetails[],
    named: Readonly<Record<string, string>>,
    exceptId?: string,
  ): Record<string, string> {
    if (!CANDIDATE_BASED_TYPES.has(type)) {
      const wrong = devices.find((d) => named[d.id] !== undefined);
      if (!wrong) return {};
      throw new EquipmentError(
        `This type of equipment takes no channel (${type}). Leave ${wrong.name} out of \`channels\`.`,
        400,
      );
    }
    // Spec 258 — refused without a power: such a battery would stop the arbiter and say nothing.
    if (type === "home_battery" && !homeBatteryPowerDevice(devices)) {
      throw new EquipmentError("None of these devices measures a battery's power", 400);
    }
    const chosen: Record<string, string> = {};
    for (const device of devices) {
      const all = computeBindingCandidates(type, device.data, device.orders);
      const name = named[device.id];
      if (name !== undefined && !all.some((c) => c.id === name)) {
        const known = all.map((c) => c.id).join(", ") || "none";
        throw new EquipmentError(
          `No channel "${name}" on ${device.name} for this type of equipment. Its channels: ${known}`,
          400,
        );
      }
      const preferred =
        type === "home_battery"
          ? // Of a meter with several powers, the first that nothing else reads.
            all.filter(
              (c) =>
                !device.data.some((d) => d.key === c.id && this.otherReader(type, d.id, exceptId)),
            )
          : type === "pool_heat_pump"
            ? all.filter((c) =>
                this.keysOfOthers(this.stmts.orderKeysOfPumps, device.id, exceptId).has(c.id),
              )
            : freeCandidates(
                all,
                this.keysOfOthers(this.stmts.orderKeysOfOthers, device.id, exceptId),
                this.keysOfOthers(this.stmts.dataKeysOfOthers, device.id, exceptId),
              );
      const channel = name ?? (preferred[0] ?? all[0])?.id;
      if (channel !== undefined) chosen[device.id] = channel;
    }
    return chosen;
  }

  private keysOfOthers(
    statement: Database.Statement,
    deviceId: string,
    exceptId?: string,
  ): Set<string> {
    const rows = statement.all(deviceId, exceptId ?? null) as { key: string }[];
    return new Set(rows.map((r) => r.key));
  }

  getById(id: string): Equipment | null {
    const row = this.stmts.getEquipmentById.get(id) as EquipmentRow | undefined;
    return row ? rowToEquipment(row) : null;
  }

  /**
   * Every equipment that binds any data of the given device (spec 143/#472).
   * Ordered by name for a stable label. Empty when the device is unbound.
   */
  getEquipmentsForDeviceId(deviceId: string): Equipment[] {
    const rows = this.stmts.equipmentIdsForDevice.all(deviceId) as { equipmentId: string }[];
    return rows
      .map((r) => this.getById(r.equipmentId))
      .filter((e): e is Equipment => e !== null)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  getAll(): Equipment[] {
    const rows = this.stmts.getAllEquipments.all() as EquipmentRow[];
    return rows.map(rowToEquipment);
  }

  getByZone(zoneId: string): Equipment[] {
    const rows = this.stmts.getEquipmentsByZone.all(zoneId) as EquipmentRow[];
    return rows.map(rowToEquipment);
  }

  getByIdWithDetails(id: string): EquipmentWithDetails | null {
    const equipment = this.getById(id);
    return equipment && this.withDetails(equipment);
  }

  getAllWithDetails(): EquipmentWithDetails[] {
    return this.getAll().map((equipment) => this.withDetails(equipment));
  }

  private withDetails(equipment: Equipment): EquipmentWithDetails {
    const { id } = equipment;
    const dataBindings = this.dataBindingsOf(id, equipment);
    const orderBindings = this.ordersOf(equipment, dataBindings);
    const computedData = this.getComputedData(id);
    const timedAction = this.getTimedAction(id);
    const cameraDetection = equipment.type === "camera" ? this.getCameraDetection(id) : null;

    // Spec 116: derive equipment status from bindings + backing devices.
    const devicesByBindingId = this.resolveDevicesForBindings(dataBindings);
    const { status, reason } = deriveEquipmentStatus(
      dataBindings,
      devicesByBindingId,
      Date.now(),
      equipment.type,
    );

    return {
      ...equipment,
      dataBindings,
      orderBindings,
      status,
      ...(reason !== null ? { statusReason: reason } : {}),
      ...(computedData.length > 0 ? { computedData } : {}),
      ...(timedAction !== null ? { timedAction } : {}),
      ...(cameraDetection ? { cameraDetection } : {}),
    };
  }

  /** Spec 251: the kinds this camera reports and its last detection; null when it reports none. */
  private getCameraDetection(id: string): EquipmentWithDetails["cameraDetection"] | null {
    const row = this.stmts.getDetectionData.get(id) as
      | {
          id: string;
          value: string | null;
          enum_values: string | null;
          last_updated: string | null;
        }
      | undefined;
    if (!row) return null;
    const value = parseJson(row.value);
    const declared = parseJson(row.enum_values);
    const kinds = declaredKinds(Array.isArray(declared) ? declared.map(String) : undefined);
    // Only words Sowel does not know: nothing it could notify of.
    if (kinds.length === 0) return null;
    const at = toISOUtc(row.last_updated);
    return {
      dataId: row.id,
      kinds,
      last: typeof value === "string" && at ? { value, at } : null,
    };
  }

  /** Spec 251: the cameras to notify for, when this device data is a detection. */
  getCamerasNotifying(dataId: string): { id: string; name: string; notify: CameraNotify }[] {
    const rows = this.stmts.getCamerasNotifying.all(dataId) as {
      id: string;
      name: string;
      camera_notify: string;
    }[];
    return rows.flatMap(({ id, name, camera_notify }) => {
      const notify = parseCameraNotify(camera_notify);
      return notify ? [{ id, name, notify }] : [];
    });
  }

  /** The column to store: absent keeps it, `null` or another type clears it. */
  private resolveCameraNotify(
    id: string,
    type: string,
    input: Partial<CameraNotify> | null | undefined,
    existing: EquipmentRow,
  ): string | null {
    if (type !== "camera") {
      if (input) throw new EquipmentError("Only a camera notifies of its detections", 400);
      return null;
    }
    if (input === undefined) return existing.camera_notify;
    if (input === null) return null;
    const known = this.getCameraDetection(id)?.kinds ?? [];
    if (known.length === 0) throw new EquipmentError("This camera reports no detection", 400);
    const kinds = known.filter((k) => !input.kinds || input.kinds.includes(k));
    if (kinds.length === 0) {
      throw new EquipmentError(`This camera only reports: ${known.join(", ")}`, 400);
    }
    const throttleMs = input.throttleMs ?? DEFAULT_NOTIFY_THROTTLE_MS;
    return JSON.stringify({ kinds, throttleMs } satisfies CameraNotify);
  }

  update(id: string, input: UpdateEquipmentInput): Equipment | null {
    const existing = this.stmts.getEquipmentById.get(id) as EquipmentRow | undefined;
    if (!existing) return null;
    // Spec 230 (FR9) — an annex's equipment is changed on the box.
    this.refuseMirroredRow(existing);

    if (input.type !== undefined && !VALID_EQUIPMENT_TYPES.has(input.type)) {
      throw new EquipmentError(`Invalid equipment type: ${input.type}`, 400);
    }

    const newZoneId = input.zoneId ?? existing.zone_id;
    if (input.zoneId && !this.stmts.checkZoneExists.get(input.zoneId)) {
      throw new EquipmentError(`Zone not found: ${input.zoneId}`, 404);
    }
    // Spec 230 (FR9) — no equipment is moved into an annex's zones.
    if (input.zoneId && input.zoneId !== existing.zone_id) this.refuseMirroredZone(input.zoneId);

    // Spec 193 — only a charger names a usual vehicle, and it is a vehicle.
    // A type change away from charger clears it.
    const newType = input.type ?? existing.type;
    if (input.usualVehicleId !== undefined && input.usualVehicleId !== null) {
      if (newType !== "ev_charger") {
        throw new EquipmentError("Only an EV charger has a usual vehicle", 400);
      }
      if (this.getById(input.usualVehicleId)?.type !== "electric_vehicle") {
        throw new EquipmentError(`Not an electric vehicle: ${input.usualVehicleId}`, 400);
      }
    }
    const usualVehicleId =
      newType !== "ev_charger"
        ? null
        : input.usualVehicleId !== undefined
          ? input.usualVehicleId
          : existing.usual_vehicle_id;

    const cameraNotify = this.resolveCameraNotify(id, newType, input.cameraNotify, existing);

    const enabled = input.enabled ?? existing.enabled === 1;
    if (newType === "home_battery" && enabled) this.refuseSecondHomeBattery(id);
    // Spec 267 — what a creation refuses, a change of type refuses too. Only a
    // real change: a client may send back the type the equipment has.
    if (input.type !== undefined && input.type !== existing.type) {
      this.refuseSecondReferenceMeter(input.type);
      if (input.type === "home_battery") this.refuseTurningIntoBattery(id);
    }

    this.stmts.updateEquipment.run({
      id,
      cameraNotify,
      name: input.name ?? existing.name,
      zoneId: newZoneId,
      type: input.type ?? existing.type,
      icon: input.icon !== undefined ? input.icon : existing.icon,
      description: input.description !== undefined ? input.description : existing.description,
      enabled: input.enabled !== undefined ? (input.enabled ? 1 : 0) : existing.enabled,
      // Spec 183 FR5 — a vehicle is never a flexible load: the charger is.
      // Any profile is cleared, including one carried over from another type.
      // Spec 258 — nor is a home battery: Sowel does not command it.
      energyProfile:
        newType === "electric_vehicle" || newType === "home_battery"
          ? null
          : input.energyProfile !== undefined
            ? input.energyProfile === null
              ? null
              : JSON.stringify(input.energyProfile)
            : existing.energy_profile,
      // Spec 174 — `null` clears it, an absent key keeps what is stored, the same
      // three-way read every JSON column here uses.
      timedCommand:
        input.timedCommand !== undefined
          ? input.timedCommand === null
            ? null
            : JSON.stringify(input.timedCommand)
          : existing.timed_command,
      solarProfile:
        input.solarProfile !== undefined
          ? input.solarProfile === null || input.solarProfile.planes.length === 0
            ? null
            : JSON.stringify(input.solarProfile)
          : existing.solar_profile,
      requireConfirmation:
        input.requireConfirmation !== undefined
          ? input.requireConfirmation
            ? 1
            : 0
          : existing.require_confirmation,
      invertDirection:
        input.invertDirection !== undefined
          ? input.invertDirection
            ? 1
            : 0
          : existing.invert_direction,
      // Spec 188 O10 — `null` hands the choice back to the type's default.
      trackOrderOutcome:
        input.trackOrderOutcome !== undefined
          ? input.trackOrderOutcome === null
            ? null
            : input.trackOrderOutcome
              ? 1
              : 0
          : existing.track_order_outcome,
      // Spec 173 — `null` is a value here ("counted nowhere else"), so only an
      // absent key falls back to what is stored.
      meteringParentId:
        input.meteringParentId !== undefined ? input.meteringParentId : existing.metering_parent_id,
      separateSupply:
        input.separateSupply !== undefined
          ? input.separateSupply
            ? 1
            : 0
          : existing.separate_supply,
      localProduction:
        input.localProduction !== undefined
          ? input.localProduction
            ? 1
            : 0
          : existing.local_production,
      // Spec 208 — only a switch carries a family: one that stops being a switch
      // takes its new type's fixed family, so the stored value goes.
      family:
        newType !== "switch" ? null : input.family !== undefined ? input.family : existing.family,
      plugInHybrid:
        input.plugInHybrid !== undefined ? (input.plugInHybrid ? 1 : 0) : existing.plug_in_hybrid,
      usualVehicleId,
    });

    // Spec 193 — a vehicle that stops being one is nobody's usual vehicle.
    const leftVehicle = existing.type === "electric_vehicle" && newType !== "electric_vehicle";
    const chargers = leftVehicle ? this.releaseUsualVehicle(id) : [];

    const equipment = this.getById(id)!;

    // If the equipment type changed, re-infer category overrides on all order bindings
    // so that recipes / zone orders targeting pool-specific categories stay consistent.
    if (input.type !== undefined && input.type !== existing.type) {
      this.retagOrderBindingOverrides(id, equipment.type);
      this.retagDataBindingOverrides(id, equipment.type);
    }

    this.logger.info({ equipmentId: id, name: equipment.name }, "Equipment updated");
    this.eventBus.emit({ type: "equipment.updated", equipment });
    this.emitUpdated(chargers);
    return equipment;
  }

  /**
   * Spec 258: the meter on the battery's cable feeds the battery alone. Bound to
   * another equipment too, by its power or its energy counter, the charge would
   * count as something the house uses.
   */
  private refuseSharedBatteryMeter(
    type: EquipmentType,
    deviceDataId: string,
    exceptId?: string,
  ): void {
    const other = this.otherReader(type, deviceDataId, exceptId);
    if (other) {
      throw new EquipmentError(`This meter already feeds an equipment: ${other.name}`, 409);
    }
  }

  /** The house has one main meter, and one production meter. */
  private refuseSecondReferenceMeter(type: EquipmentType): void {
    if (type !== "main_energy_meter" && type !== "energy_production_meter") return;
    if (!this.getAll().some((eq) => eq.type === type)) return;
    const name = type === "main_energy_meter" ? "main" : "production";
    throw new EquipmentError(`A ${name} energy meter already exists`, 409);
  }

  /** Spec 267 — an equipment becomes a home battery with the power of one, that no other reads. */
  private refuseTurningIntoBattery(id: string): void {
    const rows = this.stmts.getDataBindingsByEquipment.all(id) as DataBindingRow[];
    const isPower = ({ alias, device_data_id }: DataBindingRow) =>
      (this.inferDataCategory("home_battery", alias, device_data_id) ??
        this.stmts.deviceDataCategory.get(device_data_id)) === HOME_BATTERY_POWER_CATEGORY;
    if (!rows.some(isPower)) {
      throw new EquipmentError(
        "This equipment does not read a battery's power. Create a home battery from the device that measures it instead.",
        400,
      );
    }
    for (const row of rows) this.refuseSharedBatteryMeter("home_battery", row.device_data_id, id);
  }

  /**
   * Who reads the same cable, for a battery an equipment that is not one, and the
   * reverse. `exceptId`: the equipment asking, when it reads it already.
   */
  private otherReader(
    type: EquipmentType,
    deviceDataId: string,
    exceptId?: string,
  ): Equipment | null {
    const data = this.stmts.dataOfSameDevice.all(deviceDataId) as {
      id: string;
      category: string;
      type: string;
    }[];
    const power = data.find(
      (d) =>
        d.category === "power" &&
        d.type === "number" &&
        meterReadings(data, d).some((r) => r.id === deviceDataId),
    );
    if (!power) return null;
    for (const { id } of meterReadings(data, power)) {
      const readers = this.stmts.getDataBindingsByDeviceData.all(id) as DataBindingRow[];
      for (const { equipment_id } of readers) {
        if (equipment_id === exceptId) continue;
        const other = this.getById(equipment_id);
        if (other && (other.type === "home_battery") !== (type === "home_battery")) return other;
      }
    }
    return null;
  }

  /** Spec 258 — the energy model knows one home battery: a second enabled one is refused. */
  private refuseSecondHomeBattery(exceptId?: string): void {
    const other = findHomeBattery(this.getAll().filter((eq) => eq.id !== exceptId));
    if (other) throw new EquipmentError(`A home battery already exists: ${other.name}`, 409);
  }

  /** Spec 193 — clear a vehicle from the chargers naming it; their ids. */
  private releaseUsualVehicle(vehicleId: string): string[] {
    const chargers = (this.stmts.chargersWithUsualVehicle.all(vehicleId) as { id: string }[]).map(
      (r) => r.id,
    );
    if (chargers.length > 0) this.stmts.clearUsualVehicle.run(vehicleId);
    return chargers;
  }

  private emitUpdated(ids: string[]): void {
    for (const id of ids) {
      const equipment = this.getById(id);
      if (equipment) this.eventBus.emit({ type: "equipment.updated", equipment });
    }
  }

  /**
   * Spec 140 — the capacity arbiter's learner writes its rolling estimate
   * here (FR-2 middle tier). Core-only path: never exposed to the update
   * route, no-op when the equipment is not profiled.
   */
  setEnergyProfileLearned(id: string, learned: EnergyLoadProfileLearned): void {
    const existing = this.stmts.getEquipmentById.get(id) as EquipmentRow | undefined;
    if (!existing) return;
    const profile = parseEnergyProfile(existing.energy_profile);
    if (!profile) return;
    const next: EnergyLoadProfile = { ...profile, learned };
    this.stmts.updateEquipmentEnergyProfile.run(JSON.stringify(next), id);
    const equipment = this.getById(id);
    if (equipment) {
      this.logger.debug(
        { equipmentId: id, learnedWatts: learned.watts, runs: learned.runs },
        "Energy profile learned watts updated",
      );
      this.eventBus.emit({ type: "equipment.updated", equipment });
    }
  }

  /**
   * Recompute `category_override` for all order bindings of an equipment based on its
   * current type. Called when the equipment type changes.
   */
  private retagOrderBindingOverrides(equipmentId: string, equipmentType: EquipmentType): void {
    const rows = this.stmts.getOrderBindingsByEquipmentWithOrder.all(equipmentId) as Array<{
      id: string;
      alias: string;
      type: string;
      enum_values: string | null;
      min_value: number | null;
      max_value: number | null;
    }>;
    for (const row of rows) {
      const override = inferBindingCategory(
        equipmentType,
        {
          type: row.type as DataType,
          enumValues: row.enum_values ? (JSON.parse(row.enum_values) as string[]) : undefined,
          min: row.min_value ?? undefined,
          max: row.max_value ?? undefined,
        },
        row.alias,
      );
      this.stmts.updateOrderBindingCategoryOverride.run(override, row.id);
    }
  }

  /**
   * Spec 152 — re-infer `category_override` for all DATA bindings on a type
   * change (symmetric with retagOrderBindingOverrides). Keeps a `solar_state`
   * override consistent with the new type so aggregation / Analyse (which key on
   * category, not alias) never mis-tag a channel after a type switch. The
   * owner's own choice (`user_category`, spec 245) is left alone.
   */
  private retagDataBindingOverrides(equipmentId: string, equipmentType: EquipmentType): void {
    const rows = this.stmts.getDataBindingsByEquipment.all(equipmentId) as DataBindingRow[];
    for (const row of rows) {
      const override = this.inferDataCategory(equipmentType, row.alias, row.device_data_id);
      this.stmts.updateDataBindingCategoryOverride.run(override, row.id);
    }
  }

  delete(id: string): void {
    const existing = this.getById(id);
    if (!existing) {
      throw new EquipmentError("Equipment not found", 404);
    }
    this.refuseMirrored(existing);

    this.stmts.deleteEquipment.run(id);
    // Spec 193 — the chargers naming a removed vehicle lose it.
    const chargers = this.releaseUsualVehicle(id);
    this.logger.info({ equipmentId: id, name: existing.name }, "Equipment deleted");
    this.eventBus.emit({
      type: "equipment.removed",
      equipmentId: id,
      equipmentName: existing.name,
      zoneId: existing.zoneId,
    });
    this.emitUpdated(chargers);
  }

  countByZone(zoneId: string): number {
    const row = this.stmts.countEquipmentsByZone.get(zoneId) as { count: number };
    return row.count;
  }

  /**
   * Emit `equipment.updated` after a binding mutation (data or order).
   * Downstream caches (HistoryWriter.historizedBindings, etc.) listen on
   * this event to refresh — without it, freshly added bindings would not
   * be picked up until the equipment itself is otherwise modified.
   */
  private emitEquipmentUpdated(equipmentId: string): void {
    const equipment = this.getById(equipmentId);
    if (!equipment) return;
    this.eventBus.emit({ type: "equipment.updated", equipment });
  }

  // ============================================================
  // DataBinding management
  // ============================================================

  addDataBinding(equipmentId: string, deviceDataId: string, alias: string): DataBinding {
    const equipment = this.getById(equipmentId);
    if (!equipment) {
      throw new EquipmentError("Equipment not found", 404);
    }
    const binding = this.insertData(equipment, deviceDataId, alias);
    this.logger.info({ equipmentId, alias, deviceDataId }, "DataBinding added");
    this.emitEquipmentUpdated(equipmentId);
    return binding;
  }

  /** Checks and writes one reading, and tells nobody: the caller may still roll back. */
  private insertData(equipment: Equipment, deviceDataId: string, alias: string): DataBinding {
    const equipmentId = equipment.id;
    this.refuseMirrored(equipment);
    if (!this.stmts.checkDeviceDataExists.get(deviceDataId)) {
      throw new EquipmentError(`DeviceData not found: ${deviceDataId}`, 404);
    }
    const dataSource = this.stmts.deviceOfData.get(deviceDataId) as DeviceSourceRow | undefined;
    if (dataSource) this.refuseAnnexDevice(dataSource);
    this.refuseSharedBatteryMeter(equipment.type, deviceDataId);

    // Spec 152 — a state binding added under the `solar_state` alias is tagged
    // solar_state so it never collides with the main on/off.
    const categoryOverride = this.inferDataCategory(equipment.type, alias, deviceDataId);

    const id = randomUUID();
    try {
      this.stmts.insertDataBinding.run({ id, equipmentId, deviceDataId, alias, categoryOverride });
    } catch (err) {
      if (err instanceof Error && err.message.includes("UNIQUE constraint")) {
        throw new EquipmentError(`Alias "${alias}" already exists on this equipment`, 409);
      }
      throw err;
    }
    return { id, equipmentId, deviceDataId, alias };
  }

  removeDataBinding(equipmentId: string, bindingId: string): void {
    const binding = this.stmts.getDataBindingById.get(bindingId) as DataBindingRow | undefined;
    if (!binding || binding.equipment_id !== equipmentId) {
      throw new EquipmentError("DataBinding not found", 404);
    }
    this.refuseMirroredId(equipmentId);

    this.stmts.deleteDataBinding.run(bindingId);
    this.logger.info({ equipmentId, bindingId }, "DataBinding removed");
    this.emitEquipmentUpdated(equipmentId);
  }

  getDataBindingsWithValues(equipmentId: string): DataBindingWithValue[] {
    return this.dataBindingsOf(equipmentId, this.getById(equipmentId));
  }

  /** `equipment` null: the bindings of an equipment that is gone. */
  private dataBindingsOf(equipmentId: string, equipment: Equipment | null): DataBindingWithValue[] {
    const rows = this.stmts.getDataBindingsWithValues.all(equipmentId) as DataBindingJoinRow[];
    const read = rows.map((row) => {
      const binding = rowToDataBindingWithValue(row);
      binding.value = homeBatteryValue(equipment, binding.category, binding.value);
      if (equipment?.type === "home_battery") {
        if (row.device_status === "offline") binding.deviceOffline = true;
        const verdict = this.homeBatteryVerdict;
        if (
          binding.category === HOME_BATTERY_POWER_CATEGORY &&
          verdict.equipmentId === equipmentId
        ) {
          if (verdict.contradicted) binding.contradicted = true;
          if (verdict.suspect) binding.suspect = true;
        }
      }
      return binding;
    });
    const measuresOnly = new Set(rows.filter((r) => r.measures_only).map((r) => r.device_id));
    const bindings: DataBindingWithValue[] = equipment
      ? ownOnOffFirst(
          equipment.type,
          read,
          (deviceId) => measuresOnly.has(deviceId),
          () => this.ordersOf(equipment, read),
        )
      : read;

    // Inject virtual gate state binding
    if (equipment?.type === "gate") {
      const state = this.deriveGateState(equipmentId);
      bindings.unshift(this.buildGateStateBinding(equipmentId, state));
    }

    // Inject virtual cover state binding for pool_cover.
    if (equipment?.type === "pool_cover") {
      const positionBinding = bindings.find((b) => b.category === "shutter_position");
      const state = deriveCoverState(positionBinding);
      bindings.unshift(this.buildCoverStateBinding(equipmentId, state));
    }

    // Spec 214 — what recipes publish on this equipment, unless a device
    // binding carries the same alias (a device always wins).
    const deviceAliases = new Set(rows.map((r) => r.alias));
    for (const output of this.recipeOutputs.forEquipment(equipmentId)) {
      if (
        !deviceAliases.has(output.def.alias) &&
        !(equipment && isCoreVirtualAlias(equipment.type, output.def.alias))
      ) {
        bindings.unshift(this.buildRecipeOutputBinding(output));
      }
    }

    // Annotate staleness on streaming bindings (spec 116).
    const now = Date.now();
    // Which integration backs each binding, from the join above rather than a
    // lookup: the virtual bindings unshifted above are not in `rows`, and they
    // are not power bindings either.
    const integrationByBindingId = new Map<string, string>();
    for (const row of rows) integrationByBindingId.set(row.id, row.integration_id);
    // One `getPollingInfo()` call per integration, not per binding.
    const declaredCache = new Map<string, number | null>();
    for (const binding of bindings) {
      binding.stale = isStaleBinding(
        binding.category,
        powerReportedAt(equipment?.type ?? "", binding, bindings),
        now,
        binding.type,
        equipment?.type,
      );
      // And the freshness budget this reading answers to (spec 175). Power
      // only: it is the reading the four live surfaces judge, and annotating
      // the rest would invite wiring it into the spec 116 windows, which spec
      // 175 deliberately leaves alone. A home battery's power answers to the
      // same budget (spec 258).
      if (binding.category === "power" || binding.category === HOME_BATTERY_POWER_CATEGORY) {
        binding.freshnessBudgetMs = this.resolvePowerBudget(
          binding,
          integrationByBindingId.get(binding.id),
          declaredCache,
        );
      }
    }

    return bindings;
  }

  /**
   * The freshness budget for one power binding, from what its source actually
   * does rather than from its equipment's type (spec 175).
   *
   * Resolved here, once, so the four surfaces that ask whether a reading is
   * live receive the answer instead of computing it: a budget restated per
   * surface is how one meter came to be current on its card, outdated in its
   * zone total and silent in the banner, at one instant (#883).
   *
   * Observed cadence first, then what the integration declares polling at,
   * then the learning window.
   *
   * It costs no query: the integration comes from the join that already reads
   * the binding, and the declared interval is asked of each integration once
   * per call. An earlier draft looked the device up through `DeviceManager`,
   * which put a `SELECT` per power binding on a path `getAllWithDetails` walks
   * for every equipment on a 60 s tick, and put it there for exactly the case
   * that lasts longest: a source with no observed cadence yet, or a dead one
   * that will never have any (review of the first draft).
   */
  private resolvePowerBudget(
    binding: DataBindingWithValue,
    integrationId: string | undefined,
    declaredCache: Map<string, number | null>,
  ): number {
    const observedMs = this.deviceManager.cadence.observedIntervalMs(binding.deviceDataId);

    let declaredMs: number | null = null;
    if (observedMs === null && integrationId !== undefined) {
      const cached = declaredCache.get(integrationId);
      if (cached !== undefined) {
        declaredMs = cached;
      } else {
        const polling = this.integrationRegistry.getById(integrationId)?.getPollingInfo?.();
        declaredMs = polling?.intervalMs ?? null;
        declaredCache.set(integrationId, declaredMs);
      }
    }

    return resolveFreshnessBudget({ observedMs, declaredMs });
  }

  /**
   * Resolve the Device behind each binding for status derivation (spec 116).
   * Returns a Map<bindingId, Device>. Virtual bindings (deviceId === "") are
   * skipped. A small in-memory cache deduplicates device fetches across
   * bindings that share a deviceId.
   */
  private resolveDevicesForBindings(bindings: DataBindingWithValue[]): Map<string, Device> {
    const result = new Map<string, Device>();
    const deviceCache = new Map<string, Device | null>();
    for (const binding of bindings) {
      if (!binding.deviceId) continue;
      let device = deviceCache.get(binding.deviceId);
      if (device === undefined) {
        device = this.deviceManager.getById(binding.deviceId);
        deviceCache.set(binding.deviceId, device);
      }
      if (device) result.set(binding.id, device);
    }
    return result;
  }

  /** The category Sowel gives a binding over its device's, null for none. */
  private inferDataCategory(
    type: EquipmentType,
    alias: string,
    deviceDataId: string,
  ): DataCategory | null {
    const declared = this.stmts.deviceDataCategory.get(deviceDataId) as string | undefined;
    return inferDataBindingCategory(type, alias, declared);
  }

  /**
   * Spec 245 — gives the stored readings that are not a room's air their own
   * category. At each startup, so it covers the update, the restore of an older
   * backup, and a plugin that declares a reading better than it used to.
   */
  repairMeasureCategories(): void {
    const setDeclared = this.db.prepare("UPDATE device_data SET category = ? WHERE id = ?");
    const repaired = this.db.transaction(() => {
      let count = 0;
      const readings = this.db
        .prepare(
          "SELECT id, key, category FROM device_data WHERE category IN ('temperature', 'humidity')",
        )
        .all() as { id: string; key: string; category: DataCategory }[];
      for (const r of readings) {
        const category = correctMeasureCategory(r.key, r.category);
        if (category === r.category) continue;
        setDeclared.run(category, r.id);
        count++;
      }
      const bindings = this.db
        .prepare(
          `SELECT db.id, db.alias, db.category_override AS override, e.type, dd.category
           FROM data_bindings db
           JOIN equipments e ON e.id = db.equipment_id
           JOIN device_data dd ON dd.id = db.device_data_id`,
        )
        .all() as {
        id: string;
        alias: string;
        override: string | null;
        type: EquipmentType;
        category: string;
      }[];
      for (const b of bindings) {
        const inferred = inferDataBindingCategory(b.type, b.alias, b.category);
        if (inferred === b.override) continue;
        // The solar channel and a battery's power are the owner's wiring: not this method's.
        if (!FOLLOWING_OVERRIDES.has(b.override ?? inferred ?? "")) continue;
        this.stmts.updateDataBindingCategoryOverride.run(inferred, b.id);
        count++;
      }
      return count;
    })();
    if (repaired > 0)
      this.logger.info({ repaired }, "Temperature and humidity categories repaired");
  }

  /**
   * Specs 264 and 271: gives the readings and orders stored under a former name
   * their category, and drops the overrides that stood in for the on/off
   * (`appliance_state` on a thermostat, `generic` on a washer or a TV). At each
   * startup, for the update and for the restore of an older backup, and before
   * `repairMeasureCategories`, which reads the names given here. No table and no
   * alias changes, so the previous version can start again on the result. Goes
   * with `former-names.ts`.
   */
  repairFormerNames(): void {
    const repaired = this.db.transaction(() => {
      let count = 0;
      const rename = this.db.prepare(
        "UPDATE device_data SET category = ? WHERE category = ? AND type = ?",
      );
      const kinds = this.db.prepare("SELECT DISTINCT category, type FROM device_data").all() as {
        category: string;
        type: DataType;
      }[];
      for (const { category, type } of kinds) {
        const current = currentCategory(category, type);
        if (current !== category) count += rename.run(current, category, type).changes;
      }
      count += this.db
        .prepare(
          `UPDATE data_bindings SET category_override = NULL
           WHERE category_override IN ('appliance_state', 'generic')
             AND device_data_id IN (SELECT id FROM device_data WHERE category = 'on_off_state')`,
        )
        .run().changes;
      const renamed = [
        ...FORMER_DATA_NAMES.flatMap((former) => {
          // No type here: these names say the same whatever it is.
          const current = currentCategory(former, "text");
          return [
            ["data_bindings", "category_override", current, former],
            ["data_bindings", "user_category", current, former],
          ];
        }),
        ...FORMER_ORDER_NAMES.flatMap((former) => {
          const current = currentOrderCategory(former);
          return [
            ["device_orders", "category", current, former],
            ["order_bindings", "category_override", current, former],
          ];
        }),
      ];
      for (const [table, column, current, former] of renamed) {
        count += this.db
          .prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`)
          .run(current, former).changes;
      }
      return count;
    })();
    if (repaired > 0) this.logger.info({ repaired }, "Former category names repaired");
  }

  /**
   * Spec 245 — what the owner says a temperature or a humidity measures: a probe
   * in a freezer is not the room's air, and only they know. `null` goes back to
   * what the device declares.
   */
  setDataBindingCategory(
    equipmentId: string,
    bindingId: string,
    category: DataCategory | null,
  ): void {
    const binding = this.getDataBindingsWithValues(equipmentId).find((b) => b.id === bindingId);
    if (!binding || !this.stmts.getDataBindingById.get(bindingId)) {
      throw new EquipmentError("DataBinding not found", 404);
    }
    this.refuseMirroredId(equipmentId);
    const byDefault = binding.defaultCategory ?? binding.category;
    if (category !== null && !measureChoices(byDefault)?.includes(category)) {
      throw new EquipmentError(`A "${byDefault}" reading cannot be a "${category}"`, 400);
    }
    // The default chosen again is no choice: it follows the device from then on.
    this.stmts.setUserCategory.run(category === byDefault ? null : category, bindingId);
    this.logger.info({ equipmentId, bindingId, category }, "DataBinding category updated");
    this.emitEquipmentUpdated(equipmentId);
  }

  /** Set the historize flag on a data binding. NULL = category default, 1 = force ON, 0 = force OFF. */
  setHistorize(bindingId: string, historize: number | null): void {
    const binding = this.stmts.getDataBindingById.get(bindingId) as DataBindingRow | undefined;
    // Spec 230 (open point 1) — a mirrored equipment's Sowel-only settings
    // stay at their defaults.
    if (binding) this.refuseMirroredId(binding.equipment_id);
    this.stmts.setHistorize.run(historize, bindingId);
    this.logger.info({ bindingId, historize }, "DataBinding historize flag updated");
    if (binding) this.emitEquipmentUpdated(binding.equipment_id);
  }

  // ============================================================
  // OrderBinding management
  // ============================================================

  addOrderBinding(equipmentId: string, deviceOrderId: string, alias: string): OrderBinding {
    const equipment = this.getById(equipmentId);
    if (!equipment) {
      throw new EquipmentError("Equipment not found", 404);
    }
    const binding = this.insertOrder(equipment, deviceOrderId, alias);
    this.logger.info({ equipmentId, alias, deviceOrderId }, "OrderBinding added");
    this.emitEquipmentUpdated(equipmentId);
    return binding;
  }

  /** The same for one order. */
  private insertOrder(equipment: Equipment, deviceOrderId: string, alias: string): OrderBinding {
    const equipmentId = equipment.id;
    this.refuseMirrored(equipment);
    if (!this.stmts.checkDeviceOrderExists.get(deviceOrderId)) {
      throw new EquipmentError(`DeviceOrder not found: ${deviceOrderId}`, 404);
    }
    const orderSource = this.stmts.deviceOfOrder.get(deviceOrderId) as
      (DeviceSourceRow & { measures_only: number }) | undefined;
    if (orderSource) this.refuseAnnexDevice(orderSource);
    if (orderSource?.measures_only) {
      throw new EquipmentError("Device in measures only: its commands cannot be bound", 409);
    }

    // Compute category override based on equipment type + device order shape.
    const orderRow = this.stmts.getDeviceOrderById.get(deviceOrderId) as DeviceOrderRow | undefined;
    const categoryOverride = orderRow
      ? inferBindingCategory(
          equipment.type,
          {
            type: orderRow.type as DataType,
            enumValues: orderRow.enum_values
              ? (JSON.parse(orderRow.enum_values) as string[])
              : undefined,
            min: orderRow.min_value ?? undefined,
            max: orderRow.max_value ?? undefined,
          },
          alias,
        )
      : null;

    const id = randomUUID();
    try {
      this.stmts.insertOrderBinding.run({
        id,
        equipmentId,
        deviceOrderId,
        alias,
        categoryOverride,
      });
    } catch (err) {
      if (err instanceof Error && err.message.includes("UNIQUE constraint")) {
        throw new EquipmentError(
          `OrderBinding for alias "${alias}" with this device order already exists`,
          409,
        );
      }
      throw err;
    }
    return { id, equipmentId, deviceOrderId, alias };
  }

  removeOrderBinding(equipmentId: string, bindingId: string): void {
    const binding = this.stmts.getOrderBindingById.get(bindingId) as OrderBindingRow | undefined;
    if (!binding || binding.equipment_id !== equipmentId) {
      throw new EquipmentError("OrderBinding not found", 404);
    }
    this.refuseMirroredId(equipmentId);

    this.stmts.deleteOrderBinding.run(bindingId);
    this.logger.info({ equipmentId, bindingId }, "OrderBinding removed");
    this.emitEquipmentUpdated(equipmentId);
  }

  /**
   * Spec 263 — whether only the readings of a device are used. Turned on while
   * its commands are bound, it removes these bindings when `removeOrderBindings`
   * says so; otherwise it writes nothing and returns the equipments using them.
   */
  setDeviceMeasuresOnly(
    deviceId: string,
    on: boolean,
    removeOrderBindings = false,
  ): { id: string; name: string }[] {
    const src = this.stmts.deviceSourceById.get(deviceId) as DeviceSourceRow | undefined;
    if (!src) throw new EquipmentError("Device not found", 404);
    this.refuseAnnexDevice(src);

    const users = on
      ? (this.stmts.orderUsersOfDevice.all(deviceId) as { id: string; name: string }[])
      : [];
    if (users.length > 0 && !removeOrderBindings) return users;

    this.db.transaction(() => {
      if (on) this.stmts.deleteOrderBindingsOfDevice.run(deviceId);
      this.deviceManager.setMeasuresOnly(deviceId, on);
    })();
    this.logger.info(
      { deviceId, measuresOnly: on, unboundFrom: users.map((u) => u.id) },
      "Device measures only changed",
    );
    // Its on/off reading changes rank too, on an equipment that had none of its commands.
    const readers = this.stmts.onOffUsersOfDevice.all(deviceId) as string[];
    for (const id of new Set([...users.map((u) => u.id), ...readers])) {
      this.emitEquipmentUpdated(id);
    }
    return [];
  }

  getOrderBindingsWithDetails(equipmentId: string): OrderBindingWithDetails[] {
    const equipment = this.getById(equipmentId);
    return equipment ? this.ordersOf(equipment) : [];
  }

  /**
   * Spec 264 — the relay of a plug beside a thermostat or a TV is not its on/off.
   * Spec 266 — nor is the plug of a light one of its modules.
   */
  private ordersOf(
    { id, type }: Equipment,
    dataBindings?: DataBindingWithValue[],
  ): OrderBindingWithDetails[] {
    const rows = this.stmts.getOrderBindingsWithDetails.all(id) as OrderBindingJoinRow[];
    const orders = markPlugOrders(type, rows.map(rowToOrderBindingWithDetails), (deviceId) => {
      const row = this.stmts.lightDevice.get({ id: deviceId }) as Record<string, number>;
      return { measures: row.measures === 1, dims: row.dims === 1 };
    });
    return withoutPlugRelay(
      type,
      orders,
      () => dataBindings ?? this.getDataBindingsWithValues(id),
      () =>
        this.stmts.measuresOnlyOrders.all(id) as { category: string | null; deviceId: string }[],
    );
  }

  // ============================================================
  // Spec 230 — the owners' guard and the annex mirror's entry points
  // ============================================================

  /** Throws the 409 of FR9 when the equipment is an annex's (the routes check it first). */
  refuseIfMirrored(equipmentId: string): void {
    this.refuseMirroredId(equipmentId);
  }

  private refuseMirroredId(equipmentId: string): void {
    const row = this.stmts.getEquipmentById.get(equipmentId) as EquipmentRow | undefined;
    if (row) this.refuseMirroredRow(row);
  }

  private refuseMirrored(equipment: Equipment): void {
    if (equipment.annexId) this.refuseAnnex(equipment.annexId);
  }

  private refuseMirroredRow(row: EquipmentRow): void {
    if (row.annex_id) this.refuseAnnex(row.annex_id);
  }

  private refuseMirroredZone(zoneId: string): void {
    const zone = this.stmts.zoneAnnexId.get(zoneId) as { annex_id: string | null } | undefined;
    if (zone?.annex_id) this.refuseAnnex(zone.annex_id);
  }

  private refuseAnnexDevice(src: DeviceSourceRow): void {
    const annexId = annexIdOfDevice(src.integration_id, src.source_device_id);
    if (annexId) this.refuseAnnex(annexId);
  }

  private refuseAnnex(annexId: string): never {
    throw new EquipmentError(
      managedByAnnexMessage(annexNameOf(this.db, annexId)),
      ANNEX_OWNED_STATUS,
    );
  }

  /** Set once the mirror's writer was handed out (spec 230). */
  #mirrorWriterTaken = false;

  /**
   * Spec 230 — the annex mirror's writer: the only way past the owners'
   * guard. Handed out once, to the mirror built in `src/index.ts`; a second
   * call throws, so no other caller (a recipe holding this manager) gets one.
   */
  takeMirrorWriter(): EquipmentMirrorWriter {
    if (this.#mirrorWriterTaken) throw new Error("EquipmentManager mirror writer already taken");
    this.#mirrorWriterTaken = true;
    return {
      mirrorUpsert: (...args) => this.#mirrorUpsert(...args),
      mirrorDelete: (...args) => this.#mirrorDelete(...args),
    };
  }

  /**
   * Writes one equipment of an annex and its bindings as the box has them.
   * Runs inside the mirror's transaction; returns the equipment's id and the
   * events to emit after its commit (none when nothing changed). Only the
   * annex mirror calls it: it passes no owners' guard.
   */
  #mirrorUpsert(input: MirrorEquipmentInput): { id: string; events: EngineEvent[] } {
    const existing = input.id
      ? (this.stmts.getEquipmentById.get(input.id) as EquipmentRow | undefined)
      : undefined;
    const id = existing?.id ?? input.id ?? randomUUID();
    const row = {
      id,
      name: input.name,
      zoneId: input.zoneId,
      type: input.type,
      icon: input.icon,
      description: input.description,
      enabled: input.enabled ? 1 : 0,
      family: input.type === "switch" ? input.family : null,
      invertDirection: input.invertDirection ? 1 : 0,
      plugInHybrid: input.plugInHybrid ? 1 : 0,
    };
    let changed = false;
    if (!existing) {
      this.stmts.insertMirrorEquipment.run({
        ...row,
        annexId: input.annexId,
        remoteId: input.remoteId,
      });
    } else if (
      existing.name !== row.name ||
      existing.zone_id !== row.zoneId ||
      existing.type !== row.type ||
      existing.icon !== row.icon ||
      existing.description !== row.description ||
      existing.enabled !== row.enabled ||
      existing.family !== row.family ||
      existing.invert_direction !== row.invertDirection ||
      existing.plug_in_hybrid !== row.plugInHybrid
    ) {
      this.stmts.updateMirrorEquipment.run(row);
      changed = true;
      if (existing.type !== row.type) {
        this.retagOrderBindingOverrides(id, row.type);
        this.retagDataBindingOverrides(id, row.type);
      }
    }
    if (this.mirrorBindings(id, row.type, input)) changed = true;
    const equipment = this.getById(id)!;
    if (!existing) return { id, events: [{ type: "equipment.created", equipment }] };
    return { id, events: changed ? [{ type: "equipment.updated", equipment }] : [] };
  }

  /** Spec 245 — what the box's owner says each reading measures; true when one changed. */
  private mirrorUserCategories(id: string, input: MirrorEquipmentInput): boolean {
    let changed = false;
    const bindings = this.stmts.getDataBindingsByEquipment.all(id) as DataBindingRow[];
    for (const b of bindings) {
      const said = input.dataBindings.find((x) => x.alias === b.alias)?.userCategory;
      const byDefault = (b.category_override ??
        this.stmts.deviceDataCategory.get(b.device_data_id)) as DataCategory;
      // A newer box may name a category this Sowel does not know.
      const category =
        said !== undefined && measureChoices(byDefault)?.includes(said as DataCategory)
          ? said
          : null;
      if (category === b.user_category) continue;
      this.stmts.setUserCategory.run(category, b.id);
      changed = true;
    }
    return changed;
  }

  /** The bindings of a mirrored equipment made equal to the box's; true when one changed. */
  private mirrorBindings(id: string, type: EquipmentType, input: MirrorEquipmentInput): boolean {
    let changed = false;
    const data = this.stmts.getDataBindingsByEquipment.all(id) as DataBindingRow[];
    const wantedData = new Map<string, string>();
    for (const b of input.dataBindings) {
      if (!wantedData.has(b.alias)) wantedData.set(b.alias, b.deviceDataId);
    }
    for (const b of data) {
      if (wantedData.get(b.alias) === b.device_data_id) {
        wantedData.delete(b.alias);
      } else {
        this.stmts.deleteDataBinding.run(b.id);
        changed = true;
      }
    }
    for (const [alias, deviceDataId] of wantedData) {
      this.stmts.insertDataBinding.run({
        id: randomUUID(),
        equipmentId: id,
        deviceDataId,
        alias,
        categoryOverride: this.inferDataCategory(type, alias, deviceDataId),
      });
      changed = true;
    }
    if (this.mirrorUserCategories(id, input)) changed = true;

    const orders = this.stmts.getOrderBindingsByEquipment.all(id) as OrderBindingRow[];
    const wantedOrders = new Map<string, string>();
    for (const b of input.orderBindings) {
      if (!wantedOrders.has(b.alias)) wantedOrders.set(b.alias, b.deviceOrderId);
    }
    for (const b of orders) {
      if (wantedOrders.get(b.alias) === b.device_order_id) {
        wantedOrders.delete(b.alias);
      } else {
        this.stmts.deleteOrderBinding.run(b.id);
        changed = true;
      }
    }
    for (const [alias, deviceOrderId] of wantedOrders) {
      const orderRow = this.stmts.getDeviceOrderById.get(deviceOrderId) as
        DeviceOrderRow | undefined;
      const categoryOverride = orderRow
        ? inferBindingCategory(
            type,
            {
              type: orderRow.type as DataType,
              enumValues: orderRow.enum_values
                ? (JSON.parse(orderRow.enum_values) as string[])
                : undefined,
              min: orderRow.min_value ?? undefined,
              max: orderRow.max_value ?? undefined,
            },
            alias,
          )
        : null;
      this.stmts.insertOrderBinding.run({
        id: randomUUID(),
        equipmentId: id,
        deviceOrderId,
        alias,
        categoryOverride,
      });
      changed = true;
    }
    return changed;
  }

  /**
   * Deletes one equipment of an annex. Runs inside the mirror's transaction;
   * returns the events to emit after its commit.
   */
  #mirrorDelete(id: string): EngineEvent[] {
    const existing = this.getById(id);
    if (!existing) return [];
    this.stmts.deleteEquipment.run(id);
    const chargers = this.releaseUsualVehicle(id);
    const events: EngineEvent[] = [
      {
        type: "equipment.removed",
        equipmentId: id,
        equipmentName: existing.name,
        zoneId: existing.zoneId,
      },
    ];
    for (const chargerId of chargers) {
      const charger = this.getById(chargerId);
      if (charger) events.push({ type: "equipment.updated", equipment: charger });
    }
    return events;
  }

  // ============================================================
  // Order execution
  // ============================================================

  async executeOrder(
    equipmentId: string,
    alias: string,
    value: unknown,
    source?: OrderSource,
  ): Promise<OrderResult> {
    return this.runOrder(equipmentId, alias, value, source);
  }

  /**
   * Issue #1310 — the same shape check runOrder applies, without sending
   * anything. For a caller that stores a value to send later (a timed
   * action's revert), so a value that would be refused at the deadline is
   * refused now, while the user is still there to see it. Throws
   * EquipmentError 400; an alias with no binding (the VMC `speed` logical
   * order) is left to runOrder, which validates it on its own path.
   */
  validateOrderValue(equipmentId: string, alias: string, value: unknown): void {
    // Spec 230 (FR11) — an annex's box validates its own orders; Sowel applies none of its rules.
    if (this.getById(equipmentId)?.annexId) return;
    const bindings = this.stmts.getOrderBindingsByAlias.all(
      equipmentId,
      alias,
    ) as OrderBindingJoinRow[];
    const shapeError = orderValueShapeError(bindings, value);
    if (shapeError) throw new EquipmentError(shapeError, 400);
    if (bindings.some(isReservedOrder)) throw new EquipmentError(RESERVED_ORDER, 403);
  }

  /**
   * `partOf` names the logical order this one is a step of (a VMC `speed`
   * decomposed into relay orders). It rides on the step's outcome event so
   * the activity feed shows the logical order once instead of every step
   * (issue #1122); everything else treats the step as an ordinary order.
   */
  private async runOrder(
    equipmentId: string,
    alias: string,
    value: unknown,
    source?: OrderSource,
    partOf?: string,
  ): Promise<OrderResult> {
    const equipment = this.getById(equipmentId);
    if (!equipment) {
      throw new EquipmentError("Equipment not found", 404);
    }
    if (!equipment.enabled) {
      throw new EquipmentError("Equipment is disabled", 400);
    }

    // Spec 230 (FR11) — an annex's equipment is ordered on its box, with the
    // alias and the value as received: none of the steps below (decomposition,
    // bindings, shape, inversion, resolution) applies, the box has its own.
    if (equipment.annexId) {
      return this.runAnnexOrder(equipment, alias, value, source, partOf);
    }

    // Spec 153 — a VMC `speed` order is a logical order (no device binding): it
    // decomposes into sequenced, break-before-make relay orders so the two
    // windings are never energized at once. This is the single enforcement point.
    if (equipment.type === "vmc" && alias === "speed") {
      return this.executeVmcSpeed(equipmentId, value, source);
    }

    const bindings = this.stmts.getOrderBindingsByAlias.all(
      equipmentId,
      alias,
    ) as OrderBindingJoinRow[];

    if (bindings.length === 0) {
      throw new EquipmentError(`Order alias not found: ${alias}`, 404);
    }

    // Issue #1310 — refuse a value whose shape would let a plugin write device
    // attributes beyond this order (an arbitrary object becomes a whole z2m
    // payload). One gate for every caller: UI, zone orders, recipes, timed
    // actions and delivery retries all come through here.
    const shapeError = orderValueShapeError(bindings, value);
    if (shapeError) {
      throw new EquipmentError(shapeError, 400);
    }
    // Spec 273 — whoever asks: `takeBatterySetpointSender` is the only way in.
    if (bindings.some(isReservedOrder)) throw new EquipmentError(RESERVED_ORDER, 403);

    // Spec 154 — per-equipment command inversion for a shutter-family motor
    // wired the opposite way (issue #614). Flip the SEMANTIC value before it is
    // resolved to the wire representation, so it composes with enum/boolean
    // mapping. Every command path (UI, zone bulk, recipes, modes) funnels through
    // here, so all inherit it. Command-only: reported position is left raw.
    //
    // Skip a delivery-retry (spec 141): the order-confirmation tracker replays
    // the already-inverted RESOLVED value it captured from equipment.order.executed,
    // so re-inverting here would double-invert and send the wrong command.
    const isDeliveryRetry = source?.kind === "external" && source.channel === RETRY_CHANNEL;
    const semanticValue =
      equipment.invertDirection && !isDeliveryRetry
        ? invertShutterCommand(bindings[0].category, value)
        : value;

    // Resolve the order value against the binding's declared shape (enum
    // case-insensitive match, boolean empty-value rule — see resolveOrderValue).
    const resolvedValue = this.resolveOrderValue(
      bindings[0],
      semanticValue,
      equipment.invertDirection && !isDeliveryRetry,
    );

    // Dispatch to every bound device order via its integration plugin. The
    // start is carried on `equipment.order.executed`, which comes after every
    // attempt: a gate that flipped in between already answered (spec 188 O2).
    const startedAt = Date.now();
    // Spec 239 — before any send, so a gate lock arms even if the send fails.
    this.eventBus.emit({ type: "equipment.order.started", equipmentId, orderAlias: alias, source });
    let successes = 0;
    let lastError: string | undefined;
    let noAnswer = false;
    try {
      for (const binding of bindings) {
        const outcome = await this.dispatchToBinding(binding, resolvedValue, equipment, alias);
        if (!outcome) continue; // device missing — binding skipped
        if (outcome.error !== undefined) lastError = outcome.error;
        if (outcome.dispatched) successes++;
        if (outcome.noAnswer) noAnswer = true;
      }
    } catch (err) {
      // Issue #702 — a missing or disconnected integration aborts the order
      // from inside dispatchToBinding. Until now that throw skipped
      // emitOrderOutcome entirely, so the order was neither `executed` nor
      // `failed`: the order confirmation tracker (spec 141) never saw it, and
      // the command was dropped with nothing but a log line. Emit the outcome
      // first so the tracker can hold the order and replay it when the
      // integration comes back, then rethrow — callers (recipes, modes, zone
      // bulk, API) keep the exact contract they have today.
      this.emitOrderOutcome({
        equipment,
        alias,
        resolvedValue,
        successes,
        targets: bindings.length,
        lastError: err instanceof Error ? err.message : String(err),
        noAnswer,
        source,
        startedAt,
        partOf,
      });
      throw err;
    }

    this.emitOrderOutcome({
      equipment,
      alias,
      resolvedValue,
      successes,
      targets: bindings.length,
      lastError,
      noAnswer,
      source,
      startedAt,
      partOf,
    });

    if (successes === 0 && lastError) {
      return { success: false, error: lastError, ...(noAnswer ? { noAnswer } : {}) };
    }
    return { success: true };
  }

  /** Set once the battery's sender was handed out (spec 273). */
  #batterySenderTaken = false;

  /**
   * Spec 273 — the only way to send the reserved order. Handed out once, to
   * `src/index.ts` for the regulation; a second call throws, so no other
   * caller (a recipe holding this manager) gets one.
   */
  takeBatterySetpointSender(): BatterySetpointSender {
    if (this.#batterySenderTaken) throw new Error("Battery setpoint sender already taken");
    this.#batterySenderTaken = true;
    return (equipmentId, watts) => this.#sendBatterySetpoint(equipmentId, watts);
  }

  /**
   * Spec 273 — the power asked of the home battery (W, positive to charge),
   * brought within what the battery accepts. For Sowel's regulation alone.
   *
   * Every few seconds, so it leaves no trace: none of the `equipment.order.*`
   * events, which the activity feed, the order confirmation and the arbiter
   * listen to, no second attempt and no alarm. A failure is thrown, and the
   * regulation decides what it means.
   */
  async #sendBatterySetpoint(equipmentId: string, watts: number): Promise<void> {
    if (!Number.isFinite(watts)) throw new EquipmentError("A setpoint is a number of watts", 400);
    const equipment = this.getById(equipmentId);
    if (!equipment) throw new EquipmentError("Equipment not found", 404);
    if (!equipment.enabled) throw new EquipmentError("Equipment is disabled", 400);
    const binding = this.batterySetpointBinding(equipmentId);
    if (!binding) throw new EquipmentError("This battery takes no power setpoint", 400);
    const device = this.deviceManager.getById(binding.deviceId);
    if (!device || device.missingSince) throw new EquipmentError("Device not found", 503);
    const integration = this.integrationRegistry.getById(device.integrationId);
    if (integration?.getStatus() !== "connected") {
      throw new EquipmentError(`Integration ${device.integrationId} not connected`, 503);
    }
    // Rest is always within: a maker's `min` above 0 would forbid it.
    const min = Math.min(0, binding.min ?? 0);
    const max = Math.max(0, binding.max ?? 0);
    const value = Math.min(max, Math.max(min, Math.round(watts))) + 0; // no -0
    await this.integrationRegistry.dispatchOrder(device.integrationId, device, binding.key, value);
  }

  /** The integration that commands the home battery, null when none does. */
  batteryIntegrationId(): string | null {
    for (const { id, type, enabled } of this.getAll()) {
      if (type !== "home_battery" || !enabled) continue;
      const binding = this.batterySetpointBinding(id);
      const device = binding && this.deviceManager.getById(binding.deviceId);
      if (device) return device.integrationId;
    }
    return null;
  }

  /**
   * The setpoint order of a home battery: bound, or offered by its device since
   * its plugin learnt to take one (`bound` false).
   */
  batterySetpointOrder(
    equipmentId: string,
  ): { deviceId: string; bound: boolean; min?: number; max?: number } | null {
    const binding = this.batterySetpointBinding(equipmentId);
    if (binding) {
      const { deviceId, min, max } = binding;
      return { deviceId, bound: true, min, max };
    }
    const offered = this.offeredBatterySetpoint(equipmentId);
    return offered && { deviceId: offered.deviceId, bound: false, ...offered.bounds };
  }

  /** Spec 273 — a battery declared before its plugin took orders gets it when Sowel runs it. */
  bindBatterySetpoint(equipmentId: string): void {
    const offered = this.offeredBatterySetpoint(equipmentId);
    if (!offered || this.batterySetpointBinding(equipmentId)) return;
    const alias = HOME_BATTERY_ALIASES.setpoint;
    const read = this.getDataBindingsWithValues(equipmentId).some((b) => b.alias === alias);
    if (offered.dataId && !read) this.addDataBinding(equipmentId, offered.dataId, alias);
    this.addOrderBinding(equipmentId, offered.orderId, alias);
  }

  /**
   * Spec 275 — a battery declared before its plugin gave its cells gets them when
   * Sowel runs it. Does nothing once it has one: an owner may keep a single one.
   */
  bindBatteryCells(equipmentId: string): void {
    const bindings = this.getDataBindingsWithValues(equipmentId);
    if (bindings.some((b) => b.category === HOME_BATTERY_CELL_CATEGORY)) return;
    const names = new Set(bindings.map((b) => b.alias));
    for (const deviceId of new Set(bindings.map((b) => b.deviceId))) {
      const data = this.deviceManager.getDeviceData(deviceId);
      if (!isHomeBatteryDevice(data)) continue;
      for (const { id, key, category } of data) {
        if (category !== HOME_BATTERY_CELL_CATEGORY || names.has(key)) continue;
        names.add(key);
        this.addDataBinding(equipmentId, id, key);
      }
    }
  }

  private offeredBatterySetpoint(equipmentId: string) {
    const devices = new Set(this.getDataBindingsWithValues(equipmentId).map((b) => b.deviceId));
    for (const deviceId of devices) {
      // In measures only, a device takes no command: binding one would be refused.
      if (this.deviceManager.getById(deviceId)?.measuresOnly) continue;
      const order = this.deviceManager.getDeviceOrders(deviceId).find(isReservedOrder);
      if (!order) continue;
      const data = this.deviceManager
        .getDeviceData(deviceId)
        .find((d) => d.category === HOME_BATTERY_SETPOINT_CATEGORY);
      const bounds = { min: order.min, max: order.max };
      return { deviceId, orderId: order.id, dataId: data?.id, bounds };
    }
    return null;
  }

  private batterySetpointBinding(equipmentId: string): OrderBindingWithDetails | undefined {
    return this.getOrderBindingsWithDetails(equipmentId).find(isReservedOrder);
  }

  /**
   * Spec 230 (FR11) — an order on an annex's equipment, sent to its box. The
   * box's answer becomes the outcome as a plugin's would: accepted, executed;
   * refused, failed with the box's text (`{ success: false }`, the route's
   * 502). Nothing reached the box (the link is down): failed with `Annex
   * unreachable` and thrown as a 503, as an order to a disconnected
   * integration is. Never kept for later: the order-confirmation tracker
   * leaves an annex's orders alone (open point 2).
   */
  private async runAnnexOrder(
    equipment: Equipment,
    alias: string,
    value: unknown,
    source?: OrderSource,
    partOf?: string,
  ): Promise<OrderResult> {
    const startedAt = Date.now();
    const result: AnnexOrderResult = this.annexOrders
      ? await this.annexOrders.sendOrder(equipment.id, alias, value)
      : { ok: false, error: ANNEX_UNREACHABLE, unreachable: true };
    const lastError = result.ok ? undefined : result.error;
    if (!result.ok) {
      this.logger.warn(
        { equipmentId: equipment.id, equipmentName: equipment.name, alias, error: result.error },
        "Annex order failed",
      );
    }
    this.emitOrderOutcome({
      equipment,
      alias,
      resolvedValue: value,
      successes: result.ok ? 1 : 0,
      targets: 1,
      lastError,
      source,
      startedAt,
      partOf,
    });
    if (!result.ok && result.unreachable) throw new EquipmentError(result.error, 503);
    if (result.ok) return { success: true };
    return {
      success: false,
      error: result.error,
      ...(result.noAnswer ? { noAnswer: true } : {}),
    };
  }

  /**
   * Resolve the device + integration behind one order binding, map the value to
   * the wire representation, dispatch it (with retry), and update that
   * integration's order alarm. Returns null when the device is missing (the
   * binding is skipped); throws `EquipmentError` (503) when the integration is
   * missing or disconnected, which aborts the whole order.
   */
  private async dispatchToBinding(
    binding: OrderBindingJoinRow,
    resolvedValue: unknown,
    equipment: Equipment,
    alias: string,
  ): Promise<{ dispatched: boolean; error?: string; noAnswer?: boolean } | null> {
    const device = this.deviceManager.getById(binding.device_id);
    if (!device) {
      this.logger.warn({ deviceId: binding.device_id }, "Device not found for order dispatch");
      return null;
    }
    // Spec 265 — sent, it would go to a name nobody answers to and count as done.
    // Not the integration's failure: its alarm is left alone.
    if (device.missingSince) {
      const error = `Device "${device.name}" is no longer announced by its integration`;
      this.logger.warn({ equipmentId: equipment.id, alias, deviceId: device.id }, error);
      return { dispatched: false, error };
    }

    const integration = this.integrationRegistry.getById(device.integrationId);
    if (!integration) {
      throw new EquipmentError(`Integration not found: ${device.integrationId}`, 503);
    }
    if (integration.getStatus() !== "connected") {
      throw new EquipmentError(`Integration ${device.integrationId} not connected`, 503);
    }

    // Map boolean-ish values onto the wire representation the device declared at
    // discovery (value_on/value_off), e.g. true -> "ON" for Z2M binary exposes.
    // Orders without wire values dispatch untouched.
    const dispatchValue = resolveWireValue(
      resolvedValue,
      parseWireValue(binding.value_on),
      parseWireValue(binding.value_off),
    );

    const { dispatched, lastError, noAnswer } = await this.dispatchWithRetry(
      device,
      binding.key,
      dispatchValue,
      {
        equipment,
        alias,
      },
      mayRetry({
        equipmentType: equipment.type,
        bindings: [rowToOrderBindingWithDetails(binding)],
        value: resolvedValue,
      })
        ? 2
        : 1,
    );

    this.updateOrderAlarms(device.integrationId, dispatched, {
      equipmentName: equipment.name,
      alias,
      lastError,
    });

    return { dispatched, error: lastError, noAnswer };
  }

  /**
   * Emit the terminal order events once every binding has been attempted: at
   * least one success logs + emits `equipment.order.executed` and runs the gate
   * pending-state tracking; a total failure emits `equipment.order.failed`.
   */
  private emitOrderOutcome(ctx: {
    equipment: Equipment;
    alias: string;
    resolvedValue: unknown;
    successes: number;
    targets: number;
    lastError?: string;
    noAnswer?: boolean;
    source?: OrderSource;
    startedAt?: number;
    partOf?: string;
  }): void {
    const {
      equipment,
      alias,
      resolvedValue,
      successes,
      targets,
      lastError,
      noAnswer,
      source,
      startedAt,
      partOf,
    } = ctx;
    if (successes > 0) {
      this.logger.info(
        {
          equipmentId: equipment.id,
          equipmentName: equipment.name,
          alias,
          value: resolvedValue,
          targets,
        },
        "Equipment order executed",
      );
      this.eventBus.emit({
        type: "equipment.order.executed",
        equipmentId: equipment.id,
        orderAlias: alias,
        value: resolvedValue,
        source,
        ...(startedAt !== undefined ? { startedAt } : {}),
        ...(partOf !== undefined ? { partOf } : {}),
      });
      // Gate command: mark state as "unknown" until the next sensor update.
      this.trackGatePending(equipment, alias);
    } else if (lastError) {
      this.eventBus.emit({
        type: "equipment.order.failed",
        equipmentId: equipment.id,
        orderAlias: alias,
        value: resolvedValue,
        error: lastError,
        ...(noAnswer ? { noAnswer } : {}),
        source,
      });
    }
  }

  /**
   * Resolve an order value against the first binding's declared shape:
   * - enum binding: empty (null/undefined/"") -> first enum value; a string is
   *   matched case-insensitively against the enum values (e.g. "ON" -> "on").
   * - boolean binding (spec 150): empty -> true, so a momentary "just trigger
   *   it" command (GateControl's single button sends null) does not reach the
   *   wire verbatim and get dropped by Z2M. Non-empty values pass through
   *   untouched — resolveWireValue maps them at dispatch time, and pre-2.3.0
   *   z2m plugins rely on raw "ON" strings passing through unchanged.
   * - boolean binding, invertDirection (spec 154, extended to boolean gate
   *   triggers per issue #627): empty -> false instead of true. For a relay
   *   wired to trigger on the opposite edge (some gate installs pulse on OFF,
   *   not ON) — the same per-equipment toggle already used to flip
   *   shutter-family OPEN/CLOSE, reused here rather than a second flag.
   */
  private resolveOrderValue(
    firstBinding: OrderBindingJoinRow,
    value: unknown,
    invertDirection?: boolean,
  ): unknown {
    let resolvedValue = value;
    if (firstBinding.enum_values) {
      try {
        const enumVals = JSON.parse(firstBinding.enum_values) as unknown[];
        if (Array.isArray(enumVals) && enumVals.length > 0) {
          if (resolvedValue === null || resolvedValue === undefined || resolvedValue === "") {
            resolvedValue = enumVals[0];
          } else if (typeof resolvedValue === "string") {
            const match = enumVals.find(
              (v) =>
                typeof v === "string" &&
                v.toLowerCase() === (resolvedValue as string).toLowerCase(),
            );
            if (match !== undefined) resolvedValue = match;
          }
        }
      } catch {
        // ignore parse errors
      }
    } else if (
      firstBinding.type === "boolean" &&
      (resolvedValue === null || resolvedValue === undefined || resolvedValue === "")
    ) {
      resolvedValue = !invertDirection;
    }
    return resolvedValue;
  }

  /**
   * Dispatch one order to an integration with a single 2s retry for transient
   * failures, then log the outcome (debug on success, error after the retry is
   * exhausted). An order the integration never answered is not sent again: it
   * may have been carried out, or still be on its way. Returns whether it
   * eventually dispatched and the last error seen (undefined when the first
   * attempt succeeded).
   */
  private async dispatchWithRetry(
    device: Device,
    orderKey: string,
    dispatchValue: unknown,
    ctx: { equipment: Equipment; alias: string },
    maxAttempts: number,
  ): Promise<{ dispatched: boolean; lastError?: string; noAnswer?: boolean }> {
    const { equipment, alias } = ctx;
    let lastError: string | undefined;
    let noAnswer = false;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await this.integrationRegistry.dispatchOrder(
          device.integrationId,
          device,
          orderKey,
          dispatchValue,
        );
        this.logger.debug(
          {
            equipmentId: equipment.id,
            equipmentName: equipment.name,
            alias,
            integrationId: device.integrationId,
            deviceId: device.id,
            deviceName: device.name,
          },
          "Order dispatched to integration",
        );
        return { dispatched: true, lastError };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        noAnswer = err instanceof OrderTimeoutError;
        if (noAnswer) break;
        if (attempt < maxAttempts) {
          this.logger.warn(
            { err, equipmentId: equipment.id, alias, deviceId: device.id, attempt },
            "Order dispatch failed, retrying in 2s",
          );
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
    }
    this.logger.error(
      {
        equipmentId: equipment.id,
        equipmentName: equipment.name,
        alias,
        deviceId: device.id,
        deviceName: device.name,
        error: lastError,
      },
      "Integration order dispatch failed",
    );
    return { dispatched: false, lastError, noAnswer };
  }

  /**
   * Raise/resolve the per-integration `order-fail:<id>` alarm and keep the
   * `failedIntegrations` set in sync. A recovered dispatch resolves a standing
   * alarm; a failure raises one, once, on the first failure for that integration.
   */
  private updateOrderAlarms(
    integrationId: string,
    dispatched: boolean,
    ctx: { equipmentName: string; alias: string; lastError?: string },
  ): void {
    if (dispatched) {
      if (this.failedIntegrations.delete(integrationId)) {
        this.eventBus.emit({
          type: "system.alarm.resolved",
          alarmId: `order-fail:${integrationId}`,
          source: integrationId,
          message: `${integrationId} order dispatch recovered`,
        });
      }
    } else if (!this.failedIntegrations.has(integrationId)) {
      this.failedIntegrations.add(integrationId);
      this.eventBus.emit({
        type: "system.alarm.raised",
        alarmId: `order-fail:${integrationId}`,
        level: "error",
        source: integrationId,
        message: `Order dispatch failed: ${ctx.equipmentName} ${ctx.alias} (${ctx.lastError})`,
      });
    }
  }

  /**
   * The integration was uninstalled: no later order can end its `order-fail:<id>`
   * alarm, so end it here.
   */
  forgetIntegration(integrationId: string): void {
    if (!this.failedIntegrations.delete(integrationId)) return;
    this.eventBus.emit({
      type: "system.alarm.resolved",
      alarmId: `order-fail:${integrationId}`,
      source: integrationId,
      message: `${integrationId} was uninstalled`,
    });
  }

  /**
   * Gate `command` order (spec 146): mark the equipment state as "unknown" until
   * the next sensor update, since a gate has no immediate position feedback.
   * No-op for any other equipment type / alias.
   */
  private trackGatePending(equipment: Equipment, alias: string): void {
    if (equipment.type !== "gate" || alias !== "command") return;
    this.pendingToggles.add(equipment.id);
    this.eventBus.emit({
      type: "equipment.data.changed",
      equipmentId: equipment.id,
      alias: "state",
      value: "unknown",
      previous: undefined,
    });
    this.logger.debug(
      { equipmentId: equipment.id, equipmentName: equipment.name },
      "Gate command — state set to unknown",
    );
  }

  /**
   * Spec 153 — decompose a VMC `speed` order (off/v1/v2) into sequenced,
   * break-before-make relay orders. The steps are dispatched one after the
   * other (awaited): a break step that fails stops the sequence, so the two
   * windings are never left both energized.
   */
  private async executeVmcSpeed(
    equipmentId: string,
    value: unknown,
    source?: OrderSource,
  ): Promise<OrderResult> {
    const target = normalizeVmcSpeed(value);
    if (target === null) {
      throw new EquipmentError(`Invalid VMC speed: ${String(value)} (expected off, v1 or v2)`, 400);
    }

    const hasHigh =
      (this.stmts.getOrderBindingsByAlias.all(equipmentId, "high") as OrderBindingJoinRow[])
        .length > 0;

    let steps;
    try {
      steps = planSpeedTransition(target, hasHigh);
    } catch (err) {
      if (err instanceof VmcHighSpeedUnavailableError) {
        throw new EquipmentError(err.message, 400);
      }
      throw err;
    }

    // Steps carry `partOf`, so the activity feed skips them and shows the
    // logical order instead (issue #1122). `composite` on that summary tells
    // the confirmation tracker and the capacity arbiter that the steps were
    // the real dispatches and already reached them.
    const summarize = (alias: string, summaryValue: unknown): void => {
      this.eventBus.emit({
        type: "equipment.order.executed",
        equipmentId,
        orderAlias: alias,
        value: summaryValue,
        source,
        composite: true,
      });
    };
    // An aborted transition did not reach the target speed, but the relays it
    // already switched did change the motor: the feed shows those instead.
    const summarizeDone = (done: typeof steps): void => {
      for (const s of done) summarize(s.relay, s.value);
    };

    for (const [index, step] of steps.entries()) {
      let res;
      try {
        res = await this.runOrder(equipmentId, step.relay, step.value, source, "speed");
      } catch (err) {
        summarizeDone(steps.slice(0, index));
        throw err;
      }
      if (!res.success) {
        // Stop on the first failing step. Because breaks come before makes, the
        // motor is left in a safe partial state (the target winding not energized).
        this.logger.error(
          { equipmentId, target, relay: step.relay, value: step.value, error: res.error },
          "VMC speed transition aborted on a failing relay step",
        );
        summarizeDone(steps.slice(0, index));
        return res;
      }
    }

    summarize("speed", target);

    // Optimistic reflection so the UI updates immediately, even when the relays
    // report no state feedback. The computed `speed` (from relay state) refines
    // this once device reports arrive.
    this.eventBus.emit({
      type: "equipment.data.changed",
      equipmentId,
      alias: "speed",
      value: target,
      previous: undefined,
    });

    return { success: true };
  }

  /**
   * Spec 239 — whether what this device last said still holds: it is not
   * offline, and neither is its integration. A device stays « online » when its
   * integration goes down, since nothing is left to say otherwise.
   */
  isDeviceReachable(deviceId: string): boolean {
    const device = this.deviceManager.getById(deviceId);
    if (!device || device.status === "offline") return false;
    return this.integrationRegistry.getById(device.integrationId)?.getStatus() === "connected";
  }

  // ============================================================
  // Zone-level order execution
  // ============================================================

  /**
   * Zone order definitions.
   * `orderCategory` matches the ORDER binding category (not data binding).
   * Each plugin declares order categories during discovery.
   */
  private static readonly ZONE_ORDERS: Record<
    string,
    {
      types: string[];
      orderCategory: OrderCategory;
      value: unknown | "FROM_BODY";
      /**
       * #1140 — send the order to every binding of the category, not only the
       * first. A two-channel light is one light, on when any channel is on
       * (zone `lightsOn`), so "all lights off" must switch every channel off.
       */
      everyChannel?: true;
      /**
       * Spec 218 — the body carries a heater mode, and each heater's own order
       * comes from its wiring (`heaterModeOrder`), not from `orderCategory`.
       */
      heaterMode?: true;
    }
  > = {
    allLightsOn: {
      types: ["light_onoff", "light_dimmable", "light_color"],
      orderCategory: "toggle_power",
      value: "ON",
      everyChannel: true,
    },
    allLightsOff: {
      types: ["light_onoff", "light_dimmable", "light_color"],
      orderCategory: "toggle_power",
      value: "OFF",
      everyChannel: true,
    },
    allLightsBrightness: {
      types: ["light_dimmable", "light_color"],
      orderCategory: "set_brightness",
      value: "FROM_BODY",
    },
    allShuttersOpen: { types: ["shutter"], orderCategory: "shutter_move", value: "OPEN" },
    allShuttersStop: { types: ["shutter"], orderCategory: "shutter_move", value: "STOP" },
    allShuttersClose: { types: ["shutter"], orderCategory: "shutter_move", value: "CLOSE" },
    allAwningsRetract: { types: ["awning"], orderCategory: "shutter_move", value: "OPEN" },
    allAwningsStop: { types: ["awning"], orderCategory: "shutter_move", value: "STOP" },
    allAwningsExtend: { types: ["awning"], orderCategory: "shutter_move", value: "CLOSE" },
    // Spec 257 — motorised windows, apart from the shutters and awnings.
    allWindowsOpen: { types: ["window"], orderCategory: "shutter_move", value: "OPEN" },
    allWindowsStop: { types: ["window"], orderCategory: "shutter_move", value: "STOP" },
    allWindowsClose: { types: ["window"], orderCategory: "shutter_move", value: "CLOSE" },
    allThermostatsPowerOn: { types: ["thermostat"], orderCategory: "toggle_power", value: true },
    allThermostatsPowerOff: { types: ["thermostat"], orderCategory: "toggle_power", value: false },
    allThermostatsSetpoint: {
      types: ["thermostat"],
      orderCategory: "set_setpoint",
      value: "FROM_BODY",
    },
    allHeatersMode: {
      types: ["heater"],
      orderCategory: "set_pilot_wire_mode",
      value: "FROM_BODY",
      heaterMode: true,
    },
  };

  static readonly VALID_ZONE_ORDER_KEYS = Object.keys(EquipmentManager.ZONE_ORDERS);

  /**
   * Execute a zone-level order on all matching equipments across the given zone IDs.
   * For parametric orders (value === "FROM_BODY"), the bodyValue parameter is used.
   * Returns a summary of executed and errored orders.
   *
   * Issue #1700: each integration has its own lane, so a slow or silent one does
   * not hold the equipments of the others. Within a lane the orders keep their
   * sequence, one at a time (a radio network takes a burst badly), and wait for
   * the one before for ZONE_ORDER_PACE_MS at most.
   */
  async executeZoneOrder(
    zoneIds: string[],
    orderKey: string,
    bodyValue?: unknown,
    source?: OrderSource,
  ): Promise<{ executed: number; errors: number }> {
    const mapping = EquipmentManager.ZONE_ORDERS[orderKey];
    if (!mapping) {
      throw new EquipmentError(`Invalid zone order key: ${orderKey}`, 400);
    }

    const resolvedValue = mapping.value === "FROM_BODY" ? bodyValue : mapping.value;
    if (resolvedValue === undefined) {
      throw new EquipmentError(
        `Zone order '${orderKey}' requires a value in the request body`,
        400,
      );
    }
    if (mapping.heaterMode && !isPilotWireMode(resolvedValue)) {
      throw new EquipmentError(`Zone order '${orderKey}' requires a heater mode`, 400);
    }

    const lanes = new Map<string, { equipment: Equipment; alias: string; value: unknown }[]>();

    for (const zoneId of zoneIds) {
      const equipments = this.getByZone(zoneId);
      for (const eq of equipments) {
        if (!eq.enabled) continue;
        if (!mapping.types.includes(eq.type)) continue;

        // Find the order binding by category
        const details = this.getByIdWithDetails(eq.id);
        if (!details) continue;
        // Spec 265 — a device that is gone takes no part, as when it was deleted.
        const orderBindings = details.orderBindings.filter((ob) => ob.missing !== "device");
        if (orderBindings.length === 0) continue;

        let targets: { alias: string; value: unknown }[];
        if (mapping.heaterMode && isPilotWireMode(resolvedValue)) {
          // Spec 218 — a relay takes comfort / eco only, a pilot module the
          // modes it accepts; any other heater is left as it is.
          const state = resolveHeaterState(details.dataBindings, orderBindings);
          const order = heaterModeOrder(state, orderBindings, resolvedValue);
          targets = order ? [order] : [];
        } else {
          const matching = orderBindings.filter((ob) => ob.category === mapping.orderCategory);
          const sends = (mapping.everyChannel ? matching : matching.slice(0, 1))
            // #1642 — a motor that lists its commands without STOP cannot stop.
            .filter((ob) => resolvedValue !== "STOP" || acceptsStop(ob.enumValues))
            .map((ob) => ({ alias: ob.alias, value: resolvedValue }));
          // Spec 266 — each dimmer of a light takes the level on its own scale.
          targets = mapping.everyChannel
            ? sends
            : sends.flatMap((first) => dimmerSends(details, first));
        }

        if (targets.length === 0) {
          this.logger.debug(
            {
              equipmentId: eq.id,
              equipmentName: eq.name,
              orderKey,
              orderCategory: mapping.orderCategory,
            },
            mapping.heaterMode
              ? "Zone order skipped — heater cannot take this mode"
              : "Zone order skipped — no order that takes it",
          );
          continue;
        }

        for (const target of targets) {
          const lane = this.orderLane(eq, target.alias, orderBindings);
          const orders = lanes.get(lane) ?? [];
          orders.push({ equipment: eq, ...target });
          lanes.set(lane, orders);
        }
      }
    }

    let executed = 0;
    let errors = 0;
    const send = async (eq: Equipment, alias: string, value: unknown): Promise<void> => {
      try {
        const result = await this.executeOrder(eq.id, alias, value, source);
        if (result.success) executed++;
        else errors++;
      } catch (err) {
        errors++;
        this.logger.warn(
          { err, equipmentId: eq.id, equipmentName: eq.name, orderKey, alias },
          "Zone order failed for equipment",
        );
      }
    };
    await Promise.all(
      [...lanes.values()].map(async (orders) => {
        const sent: Promise<void>[] = [];
        for (const { equipment, alias, value } of orders) {
          if (sent.length > 0) await settledWithin(sent[sent.length - 1], ZONE_ORDER_PACE_MS);
          sent.push(send(equipment, alias, value));
        }
        await Promise.all(sent);
      }),
    );

    this.logger.info(
      { orderKey, zoneCount: zoneIds.length, executed, errors },
      "Zone order executed",
    );
    return { executed, errors };
  }

  /**
   * What the orders of a zone order wait behind: the integration of the device,
   * or the box of an annex's equipment. An alias bound to devices of several
   * integrations is sent as one order, so it has a lane of its own.
   */
  private orderLane(
    equipment: Equipment,
    alias: string,
    orderBindings: OrderBindingWithDetails[],
  ): string {
    if (equipment.annexId) return `annex:${equipment.annexId}`;
    const integrations = orderBindings
      .filter((b) => b.alias === alias)
      .map((b) => this.deviceManager.getById(b.deviceId)?.integrationId ?? "");
    return [...new Set(integrations)].sort().join("+");
  }

  // ============================================================
  // Gate state derivation (virtual data binding)
  // ============================================================

  /**
   * Derive abstract gate state from raw device bindings.
   * - LoRa: RS keys (reed switches) — RS=1/true → closed, RS=0/false → open
   * - Zigbee: contact_door category — true → closed, false → open
   * - Pending toggle → "unknown"
   */
  private deriveGateState(equipmentId: string): "open" | "closed" | "unknown" {
    if (this.pendingToggles.has(equipmentId)) return "unknown";

    const rows = this.stmts.getRawDataBindingsForEquipment.all(equipmentId) as {
      alias: string;
      key: string;
      category: string;
      value: string | null;
    }[];

    // LoRa reed switches (key starts with RS), else Zigbee contact sensors.
    const reeds = rows.filter((r) => r.key.startsWith("RS"));
    const contacts = reeds.length > 0 ? reeds : rows.filter((r) => r.category === "contact_door");
    const leaves = contacts.map((r) => {
      let v: unknown = r.value;
      try {
        v = r.value === null ? null : JSON.parse(r.value);
      } catch {
        // Stored raw: read as is.
      }
      const contact = String(v).toLowerCase();
      if (contact === "false" || contact === "0") return "open";
      if (contact === "true" || contact === "1") return "closed";
      return "unknown";
    });
    // One open leaf opens the gate; it is closed only when every leaf says so (#1621).
    if (leaves.includes("open")) return "open";
    if (leaves.length === 0 || leaves.includes("unknown")) return "unknown";
    return "closed";
  }

  /** Build a virtual DataBindingWithValue for gate state. */
  private buildGateStateBinding(
    equipmentId: string,
    state: "open" | "closed" | "unknown",
  ): DataBindingWithValue {
    return {
      id: `virtual:gate_state:${equipmentId}`,
      equipmentId,
      deviceDataId: "",
      alias: "state",
      deviceId: "",
      deviceName: "",
      key: "gate_state",
      type: "enum" as DataType,
      category: "opening_state",
      value: state,
      unit: undefined,
      lastUpdated: new Date().toISOString(),
      lastChanged: new Date().toISOString(),
      stale: false, // virtual binding, always fresh
    };
  }

  /** Spec 214 — the virtual binding of a value a recipe publishes. */
  private buildRecipeOutputBinding(output: RecipeOutput): DataBindingWithValue {
    const { def } = output;
    return {
      id: recipeOutputBindingId(output.instanceId, def.alias),
      equipmentId: output.equipmentId,
      deviceDataId: "",
      alias: def.alias,
      deviceId: "",
      // Where the value comes from, for the surfaces that name a binding's source.
      deviceName: output.recipeName,
      key: def.alias,
      type: def.type as DataType,
      category: def.category,
      ...(def.enumValues && { enumValues: [...def.enumValues] }),
      value: output.value,
      unit: def.unit,
      lastUpdated: output.lastUpdated,
      lastChanged: output.lastChanged,
      stale: false,
    };
  }

  // ============================================================
  // Recipe outputs (spec 214)
  // ============================================================

  /** Aliases bound to a device on this equipment. */
  private deviceBoundAliases(equipmentId: string): Set<string> {
    const rows = this.stmts.getDataBindingsWithValues.all(equipmentId) as DataBindingJoinRow[];
    return new Set(rows.map((r) => r.alias));
  }

  /**
   * The outputs an instance may take, from what its params name (spec 214
   * FR2). An equipment that no longer exists is skipped, so one deleted member
   * of a list slot does not stop the instance. Throws a 400 when an output
   * would sit on a device-bound alias, an alias the core derives itself, an
   * alias another running instance publishes, or twice on one equipment.
   * Conflicts with instances enabled but not running are the RecipeManager's.
   */
  checkPublishable(
    instanceId: string,
    targets: readonly RecipeOutputTarget[],
  ): RecipeOutputTarget[] {
    const kept: RecipeOutputTarget[] = [];
    const seen = new Set<string>();
    for (const target of targets) {
      const { equipmentId, def } = target;
      const equipment = this.getById(equipmentId);
      if (!equipment) continue;
      const key = `${equipmentId}\u0000${def.alias}`;
      if (seen.has(key)) {
        throw new EquipmentError(
          `"${equipment.name}" would get "${def.alias}" twice from this instance`,
          400,
        );
      }
      seen.add(key);
      if (isCoreVirtualAlias(equipment.type, def.alias)) {
        throw new EquipmentError(
          `"${equipment.name}" derives "${def.alias}" itself: a recipe cannot publish it`,
          400,
        );
      }
      if (this.deviceBoundAliases(equipmentId).has(def.alias)) {
        throw new EquipmentError(
          `"${equipment.name}" already has "${def.alias}" from a device: a recipe cannot publish it`,
          400,
        );
      }
      const owner = this.recipeOutputs.get(equipmentId, def.alias);
      if (owner && owner.instanceId !== instanceId) {
        throw new EquipmentError(
          `"${equipment.name}" already gets "${def.alias}" from recipe instance ${owner.instanceId} (${owner.recipeName})`,
          400,
        );
      }
      kept.push(target);
    }
    return kept;
  }

  /** An instance starts: its outputs appear, `null` until published (FR4.4). */
  attachRecipeOutputs(
    instanceId: string,
    recipeName: string,
    targets: readonly RecipeOutputTarget[],
  ): void {
    for (const equipmentId of this.recipeOutputs.attach(instanceId, recipeName, targets)) {
      this.emitEquipmentUpdated(equipmentId);
    }
  }

  /**
   * An instance stops: its outputs go (FR4.3). A value it left is cleared for
   * live consumers (`null`), so a running state does not outlive its recipe.
   */
  detachRecipeOutputs(instanceId: string): void {
    for (const key of this.recipeDenialsLogged) {
      if (key.startsWith(`${instanceId}\u0000`)) this.recipeDenialsLogged.delete(key);
    }
    const removed = this.recipeOutputs.detach(instanceId);
    for (const output of removed) {
      if (output.value !== null) {
        this.eventBus.emit({
          type: "equipment.data.changed",
          equipmentId: output.equipmentId,
          alias: output.def.alias,
          value: null,
          previous: output.value,
        });
      }
    }
    for (const equipmentId of new Set(removed.map((o) => o.equipmentId))) {
      this.emitEquipmentUpdated(equipmentId);
    }
  }

  /**
   * A recipe instance publishes a value (spec 214 FR3). Never throws: a refusal
   * is returned and logged.
   */
  publishRecipeData(
    instanceId: string,
    equipmentId: string,
    alias: string,
    value: unknown,
  ): { ok: true } | { ok: false; reason: string } {
    const deny = (reason: string) => {
      const key = `${instanceId}\u0000${equipmentId}\u0000${alias}\u0000${reason}`;
      if (!this.recipeDenialsLogged.has(key)) {
        // Bounded: a recipe building aliases on the fly cannot grow it forever.
        if (this.recipeDenialsLogged.size >= 1000) this.recipeDenialsLogged.clear();
        this.recipeDenialsLogged.add(key);
        this.logger.warn(
          { instanceId, equipmentId, alias, reason },
          "Recipe denied publishing data",
        );
      }
      return { ok: false as const, reason };
    };
    try {
      const equipment = this.getById(equipmentId);
      if (!equipment) return deny("no such equipment");
      if (isCoreVirtualAlias(equipment.type, alias)) {
        return deny(`"${alias}" is derived by the core on this equipment`);
      }
      if (this.deviceBoundAliases(equipmentId).has(alias)) {
        return deny(`"${alias}" is bound to a device on this equipment`);
      }
      const result = this.recipeOutputs.set(
        instanceId,
        equipmentId,
        alias,
        value,
        new Date().toISOString(),
      );
      if (!result.ok) return deny(result.reason);
      if (result.changed) {
        this.eventBus.emit({
          type: "equipment.data.changed",
          equipmentId,
          alias,
          value,
          previous: result.previous,
        });
      }
      return { ok: true };
    } catch (err) {
      this.logger.error({ err, instanceId, equipmentId, alias }, "Recipe data publish failed");
      return { ok: false, reason: "internal error" };
    }
  }

  /** Build a virtual DataBindingWithValue for pool cover state. */
  private buildCoverStateBinding(
    equipmentId: string,
    state: "OPEN" | "CLOSED" | "PARTIAL" | null,
  ): DataBindingWithValue {
    return {
      id: `virtual:cover_state:${equipmentId}`,
      equipmentId,
      deviceDataId: "",
      alias: "cover_state",
      deviceId: "",
      deviceName: "",
      key: "cover_state",
      type: "enum" as DataType,
      category: "opening_state",
      value: state,
      unit: undefined,
      lastUpdated: new Date().toISOString(),
      lastChanged: new Date().toISOString(),
      stale: false, // virtual binding, always fresh
    };
  }

  // ============================================================
  // Reactive pipeline: device.data.updated -> equipment.data.changed
  // ============================================================

  private handleDeviceDataUpdated(
    dataId: string,
    value: unknown,
    previous: unknown,
    sourceTimestamp?: number,
    isPrivate?: true,
  ): void {
    const bindings = this.stmts.getDataBindingsByDeviceData.all(dataId) as DataBindingRow[];

    for (const binding of bindings) {
      const equipment = this.getById(binding.equipment_id);
      const given = (v: unknown) =>
        equipment?.type === "home_battery"
          ? homeBatteryValue(
              equipment,
              binding.category_override ?? (this.stmts.deviceDataCategory.get(dataId) as string),
              v,
            )
          : v;

      this.logger.trace(
        {
          equipmentId: binding.equipment_id,
          equipmentName: equipment?.name,
          alias: binding.alias,
          value: isPrivate ? maskPrivateValue(value) : value,
          previous: isPrivate ? maskPrivateValue(previous) : previous,
        },
        "Equipment binding propagated",
      );

      // Clear pending toggle — sensor confirmed new state
      if (this.pendingToggles.has(binding.equipment_id)) {
        this.pendingToggles.delete(binding.equipment_id);
        this.logger.debug(
          { equipmentId: binding.equipment_id, equipmentName: equipment?.name },
          "Gate toggle resolved — sensor update received",
        );
      }

      // Emit raw binding change
      this.eventBus.emit({
        type: "equipment.data.changed",
        equipmentId: binding.equipment_id,
        alias: binding.alias,
        value: given(value),
        previous: given(previous),
        ...(sourceTimestamp !== undefined && { sourceTimestamp }),
        ...(isPrivate && { private: true as const }),
      });

      // For gates, also emit derived abstract state
      if (equipment?.type === "gate") {
        const derivedState = this.deriveGateState(binding.equipment_id);
        this.eventBus.emit({
          type: "equipment.data.changed",
          equipmentId: binding.equipment_id,
          alias: "state",
          value: derivedState,
          previous: undefined,
        });
      }
    }
  }
}

// ============================================================
// Pool cover state derivation
// ============================================================

/**
 * Derive a discrete cover state from the position binding (0..100 %).
 * Returns null when the position is unknown.
 *
 * Bucketing follows the shutter convention: ≤5 % → CLOSED, ≥95 % → OPEN,
 * anything in between → PARTIAL. We don't model MOVING here because Tasmota
 * doesn't always emit a direction signal.
 */
export function deriveCoverState(
  positionBinding: DataBindingWithValue | undefined,
): "OPEN" | "CLOSED" | "PARTIAL" | null {
  if (!positionBinding || positionBinding.value === null || positionBinding.value === undefined) {
    return null;
  }
  const p = Number(positionBinding.value);
  if (Number.isNaN(p)) return null;
  if (p <= 5) return "CLOSED";
  if (p >= 95) return "OPEN";
  return "PARTIAL";
}

// ============================================================
// Custom error
// ============================================================

/** Spec 267 — the devices an equipment is made of. */
export interface DeviceChoice {
  deviceIds: string[];
  /**
   * Device id to channel (`power2`, `shutter1`), for a device that has several.
   * Given, even empty: the plan of the form and nothing more, as the interface asks.
   */
  channels?: Record<string, string>;
}

export class EquipmentError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "EquipmentError";
    this.status = status;
  }
}

// ============================================================
// SQLite row types and mappers
// ============================================================

interface EquipmentRow {
  id: string;
  name: string;
  zone_id: string;
  type: string;
  icon: string | null;
  description: string | null;
  enabled: number;
  energy_profile: string | null;
  solar_profile: string | null;
  require_confirmation: number;
  invert_direction: number;
  track_order_outcome: number | null;
  metering_parent_id: string | null;
  separate_supply: number;
  local_production: number;
  family: string | null;
  plug_in_hybrid: number;
  usual_vehicle_id: string | null;
  timed_command: string | null;
  camera_notify: string | null;
  /** Spec 230 — set on an annex's equipments. */
  annex_id: string | null;
  annex_remote_id: string | null;
  created_at: string;
  updated_at: string;
}

interface DeviceSourceRow {
  integration_id: string;
  source_device_id: string;
}

interface DataBindingRow {
  id: string;
  equipment_id: string;
  device_data_id: string;
  alias: string;
  category_override: string | null;
  user_category: string | null;
}

interface OrderBindingRow {
  id: string;
  equipment_id: string;
  device_order_id: string;
  alias: string;
}

interface DataBindingJoinRow {
  id: string;
  equipment_id: string;
  device_data_id: string;
  alias: string;
  historize: number | null;
  device_id: string;
  device_name: string;
  device_status: string;
  /** Spec 175 — carried by the same join, so the budget costs no extra query. */
  integration_id: string;
  key: string;
  type: string;
  category: string;
  /** Spec 245 — the category without the owner's choice. */
  default_category: string;
  user_category: string | null;
  value: string | null;
  unit: string | null;
  enum_values: string | null;
  last_updated: string | null;
  last_changed: string | null;
  missing_since: string | null;
  measures_only: number;
  announcement: string | null;
}

/** Spec 265 — what is gone behind a binding, if anything. */
function missingSource(row: { missing_since: string | null; announcement: string | null }): {
  missing?: MissingSource;
} {
  if (row.missing_since) return { missing: "device" };
  return isKeyGone(row.announcement) ? { missing: "key" } : {};
}

interface OrderBindingJoinRow {
  id: string;
  equipment_id: string;
  device_order_id: string;
  alias: string;
  device_id: string;
  device_name: string;
  key: string;
  type: string;
  category: string | null;
  min_value: number | null;
  max_value: number | null;
  step_value: number | null;
  enum_values: string | null;
  unit: string | null;
  // Selected by getOrderBindingsByAlias only (order dispatch path).
  value_on?: string | null;
  value_off?: string | null;
  missing_since: string | null;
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
  enum_values: string | null;
  unit: string | null;
}

/** Parse the energy_profile JSON column; invalid JSON reads as unprofiled
 *  (spec 140 — never crash a read path on a corrupt row). */
function parseEnergyProfile(json: string | null): EnergyLoadProfile | undefined {
  if (!json) return undefined;
  try {
    const parsed = JSON.parse(json) as EnergyLoadProfile;
    if (
      (parsed.class === "comfort" || parsed.class === "deferrable") &&
      typeof parsed.nominalPowerW === "number"
    ) {
      return parsed;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function parseJson(json: string | null): unknown {
  if (json === null) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/** Parse the camera_notify JSON column (spec 251); null when it says nothing usable. */
function parseCameraNotify(json: string): CameraNotify | null {
  const parsed = parseJson(json) as Partial<CameraNotify> | null;
  if (!Array.isArray(parsed?.kinds) || typeof parsed.throttleMs !== "number") return null;
  const kinds = parsed.kinds.filter(isDetectionKind);
  return kinds.length > 0 ? { kinds, throttleMs: parsed.throttleMs } : null;
}

/**
 * Parse the timed_command JSON column (spec 174 phase 2).
 *
 * A row written by an older core, or by hand, can hold anything; a malformed
 * value reads as "no timed command" rather than throwing on every equipment
 * read. The shape is checked, not just the parse: a configuration missing its
 * alias or its duration would offer a control that cannot be armed.
 */
function parseTimedCommand(json: string | null): TimedCommand | undefined {
  if (!json) return undefined;
  try {
    const parsed = JSON.parse(json) as TimedCommand;
    if (typeof parsed?.alias !== "string" || typeof parsed?.durationMs !== "number") {
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
}

/** Parse the solar_profile JSON column (spec 160).
 *
 *  A corrupt or invalid row reads as no profile rather than crashing a read
 *  path, and rather than reaching the model: a profile that would be refused at
 *  the API must not slip in through a hand-edited database either. */
function parseSolarProfile(json: string | null): SolarProfile | undefined {
  if (!json) return undefined;
  try {
    const parsed = JSON.parse(json) as SolarProfile;
    return isActiveSolarProfile(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

const INVERT_MOVE_CATEGORIES = new Set(["shutter_move", "pool_cover_move"]);
const INVERT_POSITION_CATEGORIES = new Set(["set_shutter_position", "pool_cover_position"]);

/**
 * Spec 154 — invert a shutter-family command for an equipment flagged
 * `invertDirection` (issue #614). `shutter_move` swaps OPEN<->CLOSE (STOP and any
 * other value pass through); a position order maps `v -> 100 - v`. Any other
 * order category is returned unchanged, so a stray flag on a non-shutter type is
 * a no-op. Operates on the SEMANTIC value, before wire resolution.
 */
function invertShutterCommand(category: string | null | undefined, value: unknown): unknown {
  if (category && INVERT_MOVE_CATEGORIES.has(category)) {
    if (typeof value === "string") {
      const v = value.trim().toUpperCase();
      if (v === "OPEN") return "CLOSE";
      if (v === "CLOSE") return "OPEN";
    }
    return value;
  }
  if (category && INVERT_POSITION_CATEGORIES.has(category)) {
    if (typeof value === "number" && Number.isFinite(value)) return 100 - value;
    if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
      return 100 - Number(value);
    }
    return value;
  }
  return value;
}

function rowToEquipment(row: EquipmentRow): Equipment {
  return {
    id: row.id,
    name: row.name,
    zoneId: row.zone_id,
    type: row.type as EquipmentType,
    icon: row.icon ?? undefined,
    description: row.description ?? undefined,
    enabled: row.enabled === 1,
    energyProfile: parseEnergyProfile(row.energy_profile),
    solarProfile: parseSolarProfile(row.solar_profile),
    requireConfirmation: row.require_confirmation === 1,
    invertDirection: row.invert_direction === 1,
    trackOrderOutcome: row.track_order_outcome === null ? null : row.track_order_outcome === 1,
    meteringParentId: row.metering_parent_id ?? null,
    separateSupply: row.separate_supply === 1,
    ...(row.local_production === 1 && { localProduction: true }),
    ...(row.family !== null && { family: row.family as EquipmentFamily }),
    ...(row.plug_in_hybrid === 1 && { plugInHybrid: true }),
    ...(row.usual_vehicle_id !== null && { usualVehicleId: row.usual_vehicle_id }),
    timedCommand: parseTimedCommand(row.timed_command),
    ...(row.camera_notify !== null && { cameraNotify: parseCameraNotify(row.camera_notify) }),
    ...(row.annex_id ? { annexId: row.annex_id } : {}),
    createdAt: toISOUtc(row.created_at),
    updatedAt: toISOUtc(row.updated_at),
  };
}

function rowToDataBindingWithValue(row: DataBindingJoinRow): DataBindingWithValue {
  let value: unknown = null;
  if (row.value !== null) {
    try {
      value = JSON.parse(row.value);
    } catch {
      value = row.value;
    }
  }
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
    equipmentId: row.equipment_id,
    deviceDataId: row.device_data_id,
    alias: row.alias,
    historize: row.historize ?? undefined,
    deviceId: row.device_id,
    deviceName: row.device_name,
    key: row.key,
    type: row.type as DataType,
    category: row.category as DataCategory,
    ...(row.user_category !== null
      ? { defaultCategory: row.default_category as DataCategory }
      : {}),
    value,
    unit: row.unit ?? undefined,
    enumValues,
    lastUpdated: toISOUtc(row.last_updated),
    lastChanged: toISOUtc(row.last_changed),
    stale: false, // annotated downstream by getDataBindingsWithValues (spec 116)
    ...missingSource(row),
  };
}

function rowToOrderBindingWithDetails(row: OrderBindingJoinRow): OrderBindingWithDetails {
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
    equipmentId: row.equipment_id,
    deviceOrderId: row.device_order_id,
    alias: row.alias,
    deviceId: row.device_id,
    deviceName: row.device_name,
    key: row.key,
    type: row.type as DataType,
    category: (row.category as OrderCategory) ?? undefined,
    min: row.min_value ?? undefined,
    max: row.max_value ?? undefined,
    ...(row.step_value !== null ? { step: row.step_value } : {}),
    enumValues,
    unit: row.unit ?? undefined,
    ...missingSource(row),
  };
}

/** Spec 273 — asks the home battery for a power (W, positive to charge); throws when it cannot. */
export type BatterySetpointSender = (equipmentId: string, watts: number) => Promise<void>;

/** Spec 230 — what the annex mirror writes through (EquipmentManager.takeMirrorWriter). */
export interface EquipmentMirrorWriter {
  mirrorUpsert(input: MirrorEquipmentInput): { id: string; events: EngineEvent[] };
  mirrorDelete(id: string): EngineEvent[];
}

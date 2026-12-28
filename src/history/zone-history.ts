// ============================================================
// Spec 231 — room history sheet
//
// Every historized series of a zone's own equipments, over one window, for the
// sheet a zone pill opens. The UI aggregates them per group (mean, OR, sum…)
// and keeps the per-equipment series for the detail lanes, so one request
// serves both.
// ============================================================

import type { Logger } from "../core/logger.js";
import type { InfluxClient } from "../core/influx-client.js";
import type {
  DataBindingWithValue,
  DataCategory,
  EquipmentWithDetails,
  HistoryPoint,
  ZoneHistoryResult,
  ZoneHistorySeries,
} from "../shared/types.js";
import { pointsOf } from "../shared/binding-lookup.js";
import { resolveHistorize } from "../shared/history-defaults.js";
import { RECIPE_OUTPUT_BINDING_PREFIX } from "../equipments/recipe-outputs.js";
import { queryHistory } from "./history-query.js";
import { stateToNumber } from "./history-writer.js";
import { isSubmeterEquipment } from "../equipments/metering.js";
import { PILOT_WIRE_DATA_CATEGORY, PILOT_WIRE_ORDER_CATEGORY } from "../shared/heater-contract.js";
import {
  historyEnumValues,
  isOperationModeReading,
  OPERATION_MODE_DATA_CATEGORY,
  THERMOSTAT_STATE_ALIAS,
} from "../shared/thermostat-contract.js";

/** The categories the sheet draws (spec §Lanes). */
export const ZONE_HISTORY_CATEGORIES: ReadonlySet<DataCategory> = new Set<DataCategory>([
  "temperature",
  "setpoint",
  "humidity",
  "luminosity",
  "co2",
  "power",
  "motion",
  "on_off_state",
  "pilot_wire_mode",
  "operation_mode",
  "contact_door",
  "contact_window",
  "shutter_position",
]);

/** Seven days: the raw bucket's retention, past which bands would be gone. */
export const ZONE_HISTORY_MAX_WINDOW_MS = 7 * 86_400_000;
const DEFAULT_WINDOW_MS = 86_400_000;
/** Slack for a client clock a little behind or a request in flight. */
const RETENTION_SLACK_MS = 5 * 60_000;
/** Up to this length every series is read raw; longer, continuous ones hourly. */
const RAW_WINDOW_MAX_MS = 26 * 3_600_000;

export interface SelectedBinding {
  equipment: EquipmentWithDetails;
  binding: DataBindingWithValue;
}

/**
 * `on_off_state` belongs to the sheet only on lights (Lights), relay heaters and
 * thermostats (Climate). A pilot-wire heater's mode is its `pilot_wire_mode`; its on/off
 * `state`, if any, does not mean comfort or eco (spec 217) and is left out.
 */
function keepsLightState(eq: EquipmentWithDetails): boolean {
  if (eq.type.startsWith("light_")) return true;
  // Pilot-wire as `resolveHeaterState` decides: a mode reading or a mode order.
  return (
    eq.type === "heater" &&
    !eq.dataBindings.some((b) => b.category === PILOT_WIRE_DATA_CATEGORY) &&
    !eq.orderBindings.some((o) => o.category === PILOT_WIRE_ORDER_CATEGORY)
  );
}

/** A thermostat's run state: its `state` (spec 176), else the on/off it reports as `power`. */
function thermostatRunState(eq: EquipmentWithDetails): DataBindingWithValue | undefined {
  const own = eq.dataBindings.filter((b) => !b.ofMeter);
  const states = pointsOf<DataCategory, DataBindingWithValue>(own, {
    categories: ["on_off_state"],
  });
  return states.find((b) => b.alias === THERMOSTAT_STATE_ALIAS) ?? states[0];
}

/** The category the sheet reads a binding as: a mode published as `generic` is still a mode. */
function sheetCategory(eq: EquipmentWithDetails, b: DataBindingWithValue): DataCategory {
  return eq.type === "thermostat" && isOperationModeReading(b.alias, b.category)
    ? OPERATION_MODE_DATA_CATEGORY
    : b.category;
}

/**
 * Whether the sheet reads a binding's history. A thermostat's mode only says
 * something beside its run state: it comes with it, recorded or not (an empty
 * series tells the page the mode is unknown), and is left out without it.
 */
function isRead(eq: EquipmentWithDetails, b: DataBindingWithValue): boolean {
  if (sheetCategory(eq, b) !== OPERATION_MODE_DATA_CATEGORY) return isHistorized(b);
  const state = thermostatRunState(eq);
  return isHistorized(state ?? b);
}

function isHistorized(b: DataBindingWithValue): boolean {
  if (b.id.startsWith(RECIPE_OUTPUT_BINDING_PREFIX)) return true;
  if (b.id.startsWith("virtual:")) return false;
  return resolveHistorize(b.historize ?? null, b.alias, b.category);
}

/**
 * The bindings the sheet shows: the enabled equipments of the zone and of its
 * sub-zones (`zoneIds`, spec 235: like the zone's live aggregation),
 * historized, in one of the sheet's categories, under the live aggregation's
 * rules (`feedsSheet`).
 */
/**
 * Whether a binding feeds one of the sheet's groups, historized or not. Power
 * only on a submeter: the rules of the zone's live aggregation (spec 235). A
 * water heater's or a stove's own temperature has another category (spec 245).
 */
function feedsSheet(equipment: EquipmentWithDetails, binding: DataBindingWithValue): boolean {
  // A weather station is about outside, wherever it is filed: the live
  // aggregation skips it whole, its indoor module included.
  if (equipment.type === "weather") return false;
  const category = sheetCategory(equipment, binding);
  if (!ZONE_HISTORY_CATEGORIES.has(category)) return false;
  // A pool's setpoint is no temperature of the room.
  if (category === "setpoint") return equipment.type !== "pool_heat_pump";
  // A mode is a thermostat's: on anything else it says nothing about the room.
  if (category === OPERATION_MODE_DATA_CATEGORY) return equipment.type === "thermostat";
  if (binding.category === "on_off_state" && equipment.type === "thermostat") {
    return binding.id === thermostatRunState(equipment)?.id;
  }
  if (binding.category === "on_off_state" && (binding.ofMeter || !keepsLightState(equipment))) {
    return false;
  }
  if (
    binding.category === "power" &&
    !isSubmeterEquipment(equipment.type, equipment.dataBindings)
  ) {
    return false;
  }
  return true;
}

export function selectZoneHistoryBindings(
  equipments: EquipmentWithDetails[],
  zoneIds: ReadonlySet<string>,
): SelectedBinding[] {
  const selected: SelectedBinding[] = [];
  for (const equipment of equipments) {
    if (!zoneIds.has(equipment.zoneId) || !equipment.enabled) continue;
    for (const binding of equipment.dataBindings) {
      if (!feedsSheet(equipment, binding)) continue;
      if (!isRead(equipment, binding)) continue;
      selected.push({ equipment, binding });
    }
  }
  return selected;
}

/**
 * The window asked for, checked: default the last 24 h; at most 7 days; not
 * starting before the raw retention; `to` after `from`.
 */
export function resolveZoneHistoryWindow(
  from: string | undefined,
  to: string | undefined,
  now: number,
): { from: Date; to: Date } | { error: string } {
  const toMs = to ? Date.parse(to) : now;
  if (Number.isNaN(toMs)) return { error: "Invalid 'to'" };
  let fromMs: number;
  if (!from) {
    fromMs = toMs - DEFAULT_WINDOW_MS;
  } else {
    const rel = /^-(\d+)([hd])$/.exec(from);
    fromMs = rel
      ? toMs - Number(rel[1]) * (rel[2] === "h" ? 3_600_000 : 86_400_000)
      : Date.parse(from);
  }
  if (Number.isNaN(fromMs)) return { error: "Invalid 'from'" };
  if (toMs <= fromMs) return { error: "'to' must be after 'from'" };
  if (toMs - fromMs > ZONE_HISTORY_MAX_WINDOW_MS) return { error: "Window longer than 7 days" };
  if (fromMs < now - ZONE_HISTORY_MAX_WINDOW_MS - RETENTION_SLACK_MS) {
    return { error: "Window starts before the raw retention (7 days)" };
  }
  return { from: new Date(fromMs), to: new Date(toMs) };
}

/**
 * A state is recorded when it changes, and the raw bucket forgets after seven
 * days: a unit left heating all winter has nothing left to read. Its current
 * value has held since `lastChanged`, so that is what the window shows.
 */
function heldState(
  binding: DataBindingWithValue,
  window: { from: Date; to: Date },
): HistoryPoint[] {
  if (binding.type !== "boolean" && binding.type !== "enum") return [];
  if (binding.value === null || binding.value === undefined || !binding.lastChanged) return [];
  const value = stateToNumber(binding.type, binding.value, historyEnumValues(binding));
  const start = Math.max(Date.parse(binding.lastChanged), window.from.getTime());
  const end = Math.min(window.to.getTime(), Date.now());
  if (value === null || !(start < end)) return [];
  return [start, end].map((t) => ({ time: new Date(t).toISOString(), value }));
}

export async function queryZoneHistory(
  deps: {
    influxClient: InfluxClient;
    equipments: EquipmentWithDetails[];
    /** The zone and its descendants (spec 235). */
    zoneIds: ReadonlySet<string>;
    getNights: (fromMs: number, toMs: number) => { start: string; end: string }[];
  },
  zoneId: string,
  window: { from: Date; to: Date },
  logger: Logger,
): Promise<ZoneHistoryResult> {
  const selected = selectZoneHistoryBindings(deps.equipments, deps.zoneIds);
  const raw = window.to.getTime() - window.from.getTime() <= RAW_WINDOW_MAX_MS;
  const fromIso = window.from.toISOString();
  const toIso = window.to.toISOString();

  const series = await Promise.all(
    selected.map(async ({ equipment, binding }): Promise<ZoneHistorySeries> => {
      // queryHistory logs the failure; the series comes back empty, the others stand.
      let failed = false;
      const result = await queryHistory(
        deps.influxClient,
        {
          equipmentId: equipment.id,
          alias: binding.alias,
          from: fromIso,
          to: toIso,
          aggregation: raw ? "raw" : "1h",
          dataType: binding.type,
          category: binding.category,
          stepped: binding.category === "shutter_position",
          rawOnly: true,
          onError: () => {
            failed = true;
          },
        },
        logger,
      );
      return {
        equipmentId: equipment.id,
        equipmentName: equipment.name,
        equipmentType: equipment.type,
        zoneId: equipment.zoneId,
        alias: binding.alias,
        category: sheetCategory(equipment, binding),
        dataType: binding.type,
        enumValues: historyEnumValues(binding),
        unit: binding.unit ?? null,
        points: failed ? [] : result.points.length ? result.points : heldState(binding, window),
      };
    }),
  );

  // Every offline equipment of the zone or a sub-zone feeding one of the sheet's categories,
  // historized or not: the sheet replaces the #1140 names line under the pills.
  const offline = deps.equipments
    .filter(
      (eq) =>
        deps.zoneIds.has(eq.zoneId) &&
        eq.enabled &&
        eq.status === "offline" &&
        eq.dataBindings.some((b) => feedsSheet(eq, b)),
    )
    .map((eq) => eq.name);

  return {
    zoneId,
    from: fromIso,
    to: toIso,
    resolution: raw ? "raw" : "1h",
    nights: deps.getNights(window.from.getTime(), window.to.getTime()),
    offline,
    series,
  };
}

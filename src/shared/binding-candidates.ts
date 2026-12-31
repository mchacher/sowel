/**
 * Binding candidates — computes the distinct "functional channels" a device
 * offers for a given equipment type. A candidate is a logical group of
 * device data/orders that together make up one equipment's worth of bindings.
 *
 * Examples:
 *  - Tasmota 4CH Pro + pool_pump → 1 candidate per enum ON/OFF order (power1..4)
 *  - Tasmota 4CH Pro + pool_cover → 1 candidate (shutter_state + shutter_position)
 *  - Sonoff Mini + switch → 1 candidate (power1)
 *  - Weather station + sensor → 1 candidate with all sensor data
 *
 * Callers use this to decide:
 *  - 1 candidate → auto-bind (preserves legacy UX)
 *  - N candidates → show a picker to the user
 *  - 0 free candidates → hide the device in the selector
 *
 * Spec 150 — this is THE single implementation, shared by the backend and the
 * UI (ui/src/lib/binding-candidates.ts re-exports it). It previously existed
 * as two hand-synced copies that diverged: the UI copy was missing several
 * equipment types (light_dimmable/light_color among others), silently hiding
 * compatible devices. Input types are structural on purpose so backend and UI
 * callers can pass their own DeviceData/DeviceOrder shapes.
 */

import type { DataCategory, DataType, EquipmentType, OrderCategory } from "./types.js";
import { isPoolHeatPumpDevice } from "./pool-heat-pump.js";
import { isThermostatDevice } from "./thermostat-contract.js";
import { pilotWireBindingKeys } from "./heater-contract.js";
import {
  HOME_BATTERY_ALIASES,
  HOME_BATTERY_LEVEL_CATEGORY,
  HOME_BATTERY_SETPOINT_CATEGORY,
  HOME_BATTERY_CELL_CATEGORY,
  HOME_BATTERY_POWER_CATEGORY,
  isReservedOrder,
  isHomeBatteryDevice,
  isHomeBatteryPower,
} from "./home-battery-contract.js";
import { METERING_CATEGORIES } from "./constants.js";

/** Structural subset of a device_data row this module needs. */
export interface CandidateData {
  key: string;
  category: DataCategory;
  type?: DataType;
  enumValues?: string[] | null;
}

/** Words only a door's end-state reading speaks; never commands (spec 190). */
const DOOR_END_STATE_WORDS = new Set(["CLOSED", "OPENING", "CLOSING", "FAULT"]);

/**
 * Spec 190 — whether a reading is a door's end state (OPEN / CLOSED / OPENING /
 * CLOSING / FAULT). Its enum speaks one of the words a command never uses; or,
 * when it declares no enum, it carries the move order's own key (the mirror
 * spec 141 reads).
 */
export function isDoorEndStateData(data: CandidateData, moveOrderKeys: readonly string[]): boolean {
  if (data.category === "opening_state") return true;
  if (data.category === "shutter_position") return false;
  if (data.enumValues && data.enumValues.length > 0) {
    return data.enumValues.some(
      (v) => typeof v === "string" && DOOR_END_STATE_WORDS.has(v.toUpperCase()),
    );
  }
  return moveOrderKeys.includes(data.key);
}

/** Structural subset of a device_order row this module needs. */
export interface CandidateOrder {
  key: string;
  type: DataType;
  category?: OrderCategory | null;
  enumValues?: string[] | null;
  min?: number | null;
  max?: number | null;
}

export interface BindingCandidate {
  /** Stable id used by the UI picker (e.g. "power1", "shutter1", "all"). */
  id: string;
  /** Human-readable label (e.g. "POMPE (power1)"). */
  label: string;
  /** device_data rows that should be bound as part of this candidate (in discovered order). */
  dataKeys: string[];
  /** device_order rows that should be bound as part of this candidate. */
  orderKeys: string[];
}

/**
 * Equipment types whose device compatibility and auto-binding are driven by
 * computeBindingCandidates (vs the legacy key/category whitelists). Single
 * source of truth — previously duplicated in DeviceSelector.tsx and
 * bindingUtils.ts. `water_valve` is intentionally key-driven, NOT
 * candidate-based: it must bind its full surface (state + flow + battery +
 * irrigation), not just the relay channel.
 */
export const CANDIDATE_BASED_TYPES: ReadonlySet<EquipmentType> = new Set<EquipmentType>([
  "pool_pump",
  "pool_cover",
  "pool_heat_pump",
  "light_onoff",
  "light_dimmable",
  "light_color",
  "switch",
  "water_heater",
  "shutter",
  "awning",
  // Spec 190 — a door binds like a shutter.
  "door",
  // Spec 257 — a motorised window binds like a door.
  "window",
  "solar_panel",
  // Spec 150 — gate joins the candidate-based types so an on/off relay
  // (Zigbee dry-contact like the SONOFF MINI-ZBD) is offered as a gate
  // command alongside LoRa R1..R4 and Somfy gate_trigger.
  "gate",
  // Spec 153 — a VMC groups up to two on/off relay channels (low + optional
  // high) into a single ventilation equipment.
  "vmc",
  // Spec 258: the battery's own readings, or one power of a meter.
  "home_battery",
]);

/** What a battery's own device gives it: the contract, then the maker's extras. */
const HOME_BATTERY_DATA: ReadonlySet<string> = new Set([
  HOME_BATTERY_POWER_CATEGORY,
  HOME_BATTERY_LEVEL_CATEGORY,
  HOME_BATTERY_SETPOINT_CATEGORY,
  HOME_BATTERY_CELL_CATEGORY,
  "temperature_device",
  "generic",
]);

/** ON/OFF-like enum values. Matches common vendor conventions. */
const ONOFF_TOKENS = new Set(["ON", "OFF", "TOGGLE"]);
const OPEN_CLOSE_STOP_TOKENS = new Set(["OPEN", "CLOSE", "CLOSED", "STOP"]);

function isOnOffEnum(point: Pick<CandidateOrder, "enumValues"> & { type?: DataType }): boolean {
  if (point.type !== "enum") return false;
  if (!point.enumValues || point.enumValues.length === 0) return false;
  return point.enumValues.every((v) => typeof v === "string" && ONOFF_TOKENS.has(v.toUpperCase()));
}

/** Types whose channel is one on/off command, and its id the key of that command. */
const ON_OFF_CHANNEL_TYPES: ReadonlySet<string> = new Set<EquipmentType>([
  "light_onoff",
  "light_dimmable",
  "light_color",
  "switch",
  "water_heater",
  "pool_pump",
]);

/**
 * Spec 267 — the state of a relay whose plugin gives it no category (ESPHome):
 * a yes/no reading with the very key of the on/off command. A gate is not
 * concerned, its state is worked out from its contacts.
 */
export function isUncategorisedOnOff(
  data: CandidateData,
  equipmentType: string,
  channelId: string,
): boolean {
  return (
    ON_OFF_CHANNEL_TYPES.has(equipmentType) &&
    data.key === channelId &&
    data.category === "generic" &&
    (data.type === "boolean" || isOnOffEnum(data))
  );
}

/**
 * Spec 152 — equipment types that can carry a dedicated "solar" command
 * channel (a second on/off, distinct from the main one, driven by the surplus
 * arbiter recipe). The solar role is bound explicitly under alias `solar`
 * (order) / `solar_state` (state); it is never auto-inferred from the device.
 */
const SOLAR_CHANNEL_TYPES = new Set<EquipmentType>(["water_heater", "switch"]);

/** Reserved alias marking the solar command / state binding role. */
export const SOLAR_ORDER_ALIAS = "solar";
export const SOLAR_STATE_ALIAS = "solar_state";

/**
 * Spec 176 — alias for a thermostat's boolean run state. Declared with the
 * rest of the thermostat core in thermostat-contract.ts (spec 177) and
 * re-exported here for the existing importers.
 */
export { THERMOSTAT_STATE_ALIAS } from "./thermostat-contract.js";

/**
 * True for an on/off command channel. Two shapes are accepted:
 *  - an ON/OFF enum order (`["ON","OFF"]`, e.g. Tasmota `power1`)
 *  - a boolean power-toggle order (Zigbee2MQTT exposes plug/relay `state` as a
 *    boolean with category `toggle_power`)
 * Boolean orders of any other category (config toggles like `power_alarm`,
 * `eco_mode`, …) are intentionally excluded.
 */
function isOnOffOrder(order: CandidateOrder): boolean {
  if (isOnOffEnum(order)) return true;
  return order.type === "boolean" && order.category === "toggle_power";
}

/**
 * Extract the numeric suffix from a key like "power1" → 1, "shutter_state" → null.
 * Used to group shutter orders that share an index.
 */
function extractShutterGroupKey(key: string): string | null {
  // "shutter_state" and "shutter_position" (single shutter) → group "1"
  // "shutter1_state" and "shutter1_position" → group "1"
  // "shutter2_state" etc. → group "2"
  const indexedMatch = /^shutter(\d+)_(state|position|move)$/.exec(key);
  if (indexedMatch) return indexedMatch[1];
  const unindexedMatch = /^shutter_(state|position|move)$/.exec(key);
  if (unindexedMatch) return "1";
  return null;
}

/**
 * True for an order that can trigger a gate: an on/off relay channel (Zigbee
 * boolean `state`, Tasmota ON/OFF enum), a LoRa relay channel (R1..R4), or an
 * explicit gate command (`command`/`gate_trigger` key, or `gate_trigger`
 * category e.g. Somfy RTS). Writable config exposes (`power_on_behavior`,
 * `turbo_mode`, …) are NOT triggers.
 */
function isGateTriggerOrder(order: CandidateOrder): boolean {
  if (isOnOffOrder(order)) return true;
  if (/^R[1-4]$/.test(order.key)) return true;
  if (order.key === "command" || order.key === "gate_trigger") return true;
  return order.category === "gate_trigger";
}

/**
 * Whether the command of a gate writes a setting of its module and moves
 * nothing (spec 267): `command` is not an order that can, and another order of
 * the same module, bound to this gate, is one. Such gates were created by the
 * API before 1.109. A gate whose only order is an unusual one is not concerned:
 * nothing says that it does not work.
 */
export function gateCommandIsSetting(
  orders: readonly (CandidateOrder & { alias: string; deviceId: string })[],
): boolean {
  return orders.some(
    (command) =>
      command.alias === "command" &&
      !isGateTriggerOrder(command) &&
      orders.some((o) => o.deviceId === command.deviceId && isGateTriggerOrder(o)),
  );
}

/**
 * Gate state feedback rows worth attaching to a gate candidate: LoRa reed
 * switches (key `RS*`, deriveGateState strategy 1) and contact sensors
 * (category contact_door/contact_window, strategy 2).
 */
function gateFeedbackKeys(deviceData: readonly CandidateData[]): string[] {
  return deviceData
    .filter(
      (d) =>
        d.key.startsWith("RS") || d.category === "contact_door" || d.category === "contact_window",
    )
    .map((d) => d.key);
}

/**
 * The on/off command a brightness goes with, by its name: `state_l2` for
 * `brightness_l2`, `luce_a` for `luce_a_brightness` (the longest name wins).
 * Undefined when nothing says so: a lone `brightness` beside two channels.
 */
export function onOffOfBrightness(key: string, onOffKeys: readonly string[]): string | undefined {
  const without = (word: string, k: string) => k.replace(word, "").replace(/^_|_$/g, "");
  const twins = onOffKeys.filter(
    (k) => k.includes("state") && without("state", k) === without("brightness", key),
  );
  if (twins.length === 1) return twins[0];
  return onOffKeys.filter((k) => key.startsWith(`${k}_`)).sort((a, b) => b.length - a.length)[0];
}

/**
 * Specs 129 and 271: what a relay measures goes with the equipment it switches,
 * when it has one channel. With several, nothing says which one draws it.
 */
function withWhatGoesThrough(
  candidates: BindingCandidate[],
  deviceData: readonly CandidateData[],
): BindingCandidate[] {
  if (candidates.length !== 1) return candidates;
  const { dataKeys } = candidates[0];
  for (const { key, category } of deviceData) {
    if (METERING_CATEGORIES.has(category) && !dataKeys.includes(key)) dataKeys.push(key);
  }
  return candidates;
}

/**
 * Build binding candidates for an equipment type against a device's data/orders.
 */
export function computeBindingCandidates(
  equipmentType: EquipmentType,
  deviceData: readonly CandidateData[],
  deviceOrders: readonly CandidateOrder[],
): BindingCandidate[] {
  switch (equipmentType) {
    // Spec 135 — a water heater is an on/off relay with the same candidate
    // shape as a switch (on/off channel + metering attach). Its water
    // temperature is an optional extra binding (often on another device),
    // not a candidate discriminator, so it is not required for compatibility.
    case "water_heater":
    case "switch": {
      // One candidate per on/off command channel: ON/OFF enum (Tasmota `power1`)
      // OR a boolean power-toggle order (Zigbee2MQTT plug/relay `state`).
      const candidates: BindingCandidate[] = [];
      for (const o of deviceOrders) {
        if (!isOnOffOrder(o)) continue;
        const matchingData = deviceData.find((d) => d.key === o.key);
        candidates.push({
          id: o.key,
          label: o.key,
          dataKeys: matchingData ? [matchingData.key] : [],
          orderKeys: [o.key],
        });
      }
      return withWhatGoesThrough(candidates, deviceData);
    }

    case "vmc": {
      // Spec 153 — a VMC drives up to two on/off relay channels: `low` (petite
      // vitesse) and `high` (grande vitesse, optional). Unlike `switch` (one
      // candidate per channel), group all on/off channels of the device into
      // ONE candidate so a 2-channel relay (e.g. Sonoff MINI DUO, state_l1/
      // state_l2) binds as a single ventilation equipment. Channels are sorted
      // by key for a deterministic low→high assignment (see autoCreateBindings /
      // createWithAutoBindings, which alias the first channel `low`, second `high`).
      const onOff = deviceOrders
        .filter((o) => isOnOffOrder(o))
        .slice()
        .sort((a, b) => a.key.localeCompare(b.key));
      if (onOff.length === 0) return [];
      const orderKeys = onOff.slice(0, 2).map((o) => o.key);
      const dataKeys = orderKeys
        .map((k) => deviceData.find((d) => d.key === k)?.key)
        .filter((k): k is string => k !== undefined);
      const vmc = [{ id: "vmc", label: "Ventilation", dataKeys, orderKeys }];
      return onOff.length > 2 ? vmc : withWhatGoesThrough(vmc, deviceData);
    }

    case "pool_pump":
    case "light_onoff":
    case "water_valve": {
      // One candidate per on/off command: an ON/OFF enum order (Tasmota
      // `power1`) OR a boolean power-toggle order (Zigbee2MQTT relay/light
      // `state`, category toggle_power) — same rule as `switch`.
      // isOnOffEnum alone silently excluded every Zigbee relay (e.g. Tuya
      // WHD02) from light_onoff/pool_pump (boolean `state`, not enum),
      // though it bound fine to a `switch`.
      const candidates: BindingCandidate[] = [];
      for (const o of deviceOrders) {
        if (!isOnOffOrder(o)) continue;
        const matchingData = deviceData.find((d) => d.key === o.key);
        candidates.push({
          id: o.key,
          label: o.key,
          dataKeys: matchingData ? [matchingData.key] : [],
          orderKeys: [o.key],
        });
      }
      return withWhatGoesThrough(candidates, deviceData);
    }

    case "pool_cover":
    case "awning":
    case "door":
    case "window":
    case "shutter": {
      // Group orders by shutter index (e.g. shutter_state + shutter_position).
      // This key-name convention (Tasmota-style: shutter_state/shutterN_state)
      // is what lets a single physical device expose several independent
      // shutter channels.
      const byGroup = new Map<string, { dataKeys: string[]; orderKeys: string[] }>();
      for (const o of deviceOrders) {
        const g = extractShutterGroupKey(o.key);
        if (!g) continue;
        const entry = byGroup.get(g) ?? { dataKeys: [], orderKeys: [] };
        entry.orderKeys.push(o.key);
        byGroup.set(g, entry);
      }
      for (const d of deviceData) {
        const g = extractShutterGroupKey(d.key);
        if (!g) continue;
        const entry = byGroup.get(g) ?? { dataKeys: [], orderKeys: [] };
        entry.dataKeys.push(d.key);
        byGroup.set(g, entry);
      }

      // Category-first fallback (mirrors ShutterControl.tsx's own resolver)
      // for integrations that don't use the shutter_*/shutterN_* key naming
      // convention at all — e.g. Legrand/Bubendorff Home+Control
      // (sowel-plugin-legrand-control), whose device exposes
      // current_position / target_position / state. Before this fallback,
      // such a device produced ZERO candidates here, so the "Create
      // equipment" picker had nothing to auto-bind and the equipment was
      // created with no bindings at all (shows as offline — spec 116 has
      // nothing to derive status from). A device using this convention only
      // ever exposes one shutter channel, so everything collapses into a
      // single group instead of being indexed like the Tasmota case above.
      if (byGroup.size === 0) {
        const dataKeys = deviceData
          .filter((d) => d.category === "shutter_position")
          .map((d) => d.key);
        const orderKeys = deviceOrders
          .filter((o) => o.category === "set_shutter_position" || o.category === "shutter_move")
          .map((o) => o.key);
        if (orderKeys.length > 0) {
          byGroup.set("1", { dataKeys, orderKeys });
        }
      }

      // Spec 190 — a door also binds its end-state word, which no shutter key
      // convention names. Only on a single-channel device: with several
      // channels nothing says which one the word belongs to.
      // Spec 257 — a window follows the same rule.
      if ((equipmentType === "door" || equipmentType === "window") && byGroup.size === 1) {
        const entry = [...byGroup.values()][0];
        for (const d of deviceData) {
          if (!entry.dataKeys.includes(d.key) && isDoorEndStateData(d, entry.orderKeys)) {
            entry.dataKeys.push(d.key);
          }
        }
      }

      const candidates: BindingCandidate[] = [];
      for (const [g, entry] of byGroup) {
        if (entry.orderKeys.length === 0) continue;
        candidates.push({
          id: `shutter${g}`,
          label: g === "1" ? "Shutter" : `Shutter ${g}`,
          dataKeys: entry.dataKeys,
          orderKeys: entry.orderKeys,
        });
      }
      const battery = deviceData.find((d) => d.category === "battery");
      if ((equipmentType === "shutter" || equipmentType === "awning") && candidates.length === 1) {
        if (battery) candidates[0].dataKeys.push(battery.key);
      }
      return candidates;
    }

    case "light_dimmable":
    case "light_color": {
      // A dimmable/color light candidate = on/off order + attached brightness
      // (and optionally color temp/color). Accepts BOTH the ON/OFF enum shape
      // and the Zigbee boolean toggle_power shape — same isOnOffOrder rule as
      // switch/light_onoff (a boolean-state dimmable bulb previously yielded
      // zero candidates here).
      // Spec 267 — with several channels, a brightness goes to the one of its
      // name only; one that belongs to nobody stays with all of them.
      const candidates: BindingCandidate[] = [];
      const onOffKeys = deviceOrders.filter(isOnOffOrder).map((o) => o.key);
      const brightnessOrders = deviceOrders.filter((o) => o.key.includes("brightness"));
      const colorTempOrders = deviceOrders.filter(
        (o) => o.key.includes("color_temp") || o.key.includes("color_temperature"),
      );
      const colorOrders = deviceOrders.filter(
        (o) => o.key === "color" || (o.key.includes("color_") && !colorTempOrders.includes(o)),
      );
      for (const o of deviceOrders) {
        if (!isOnOffOrder(o)) continue;
        const dataKeys: string[] = [];
        const orderKeys = [o.key];
        const matchingData = deviceData.find((d) => d.key === o.key);
        if (matchingData) dataKeys.push(matchingData.key);
        for (const b of brightnessOrders) {
          const owner = onOffKeys.length > 1 ? onOffOfBrightness(b.key, onOffKeys) : undefined;
          if (owner !== undefined && owner !== o.key) continue;
          orderKeys.push(b.key);
          const bd = deviceData.find((d) => d.key === b.key);
          if (bd) dataKeys.push(bd.key);
        }
        if (equipmentType === "light_color") {
          for (const ct of colorTempOrders) orderKeys.push(ct.key);
          for (const c of colorOrders) orderKeys.push(c.key);
          for (const d of deviceData) {
            if (d.category === "light_color_temp" || d.category === "light_color") {
              dataKeys.push(d.key);
            }
          }
        }
        candidates.push({ id: o.key, label: o.key, dataKeys, orderKeys });
      }
      return withWhatGoesThrough(candidates, deviceData);
    }

    case "solar_panel": {
      // Several panels on one device: one candidate per channel (key prefix `ch<N>_`). Each panel
      // groups that channel's metrics (voltage/current/power/energy) plus the
      // shared inverter temperature `inverter_temp` so both panels of a DS3
      // display the same inverter temperature. Inverter-level keys (total
      // power/energy, ac_voltage, frequency, signal) are intentionally left
      // unbound — they belong to the inverter, not a panel.
      const sharedTemp = deviceData.find((d) => d.key === "inverter_temp")?.key;
      const byChannel = new Map<number, string[]>();
      for (const d of deviceData) {
        const m = /^ch(\d+)_/.exec(d.key);
        if (!m) continue;
        const n = Number(m[1]);
        if (!byChannel.has(n)) byChannel.set(n, []);
        byChannel.get(n)!.push(d.key);
      }
      // No channel: one device, one panel (a micro-inverter per panel). The
      // categories say it all, no key convention is asked of the plugin.
      if (byChannel.size === 0) return singlePanelCandidate(deviceData, deviceOrders);
      return [...byChannel.entries()]
        .sort(([a], [b]) => a - b)
        .map(([n, keys]) => ({
          id: `ch${n}`,
          label: `Panel ${n}`,
          dataKeys: sharedTemp ? [...keys, sharedTemp] : keys,
          orderKeys: [],
        }));
    }

    case "home_battery": {
      // A device that knows the battery's power never offers another one: a
      // hybrid inverter has the grid's and the panels' too. A meter gives one
      // power, chosen when it has several.
      const level = deviceData.filter((d) => d.category === HOME_BATTERY_LEVEL_CATEGORY);
      if (!isHomeBatteryDevice(deviceData)) {
        const powers = deviceData.filter(isHomeBatteryPower);
        if (powers.length > 0) {
          return powers.map(({ key }) => ({
            id: key,
            label: key,
            dataKeys: [key, ...level.map((d) => d.key)],
            orderKeys: [],
          }));
        }
        if (level.length === 0) return [];
      }
      const own = deviceData.filter((d) => HOME_BATTERY_DATA.has(d.category));
      // Spec 273: the power Sowel may ask of it, and nothing else of its commands.
      const setpoint = deviceOrders.filter(isReservedOrder);
      return [
        {
          id: "all",
          label: "All",
          dataKeys: own.map((d) => d.key),
          orderKeys: setpoint.map((o) => o.key),
        },
      ];
    }

    case "sensor":
    case "weather":
    case "weather_forecast":
    case "energy_meter":
    case "main_energy_meter":
    case "energy_production_meter":
    case "button":
    case "appliance":
    case "washing_machine":
    case "media_player":
    case "display":
    case "ups": {
      // Multi-value equipment: single candidate that groups everything.
      // Spec 156 — a UPS binds whatever telemetry the plugin exposes
      // (ups_status / battery / battery_runtime / ups_load / voltage …), with
      // no order surface. Polymorphic: cheap units reporting only a status
      // and a charge percentage bind just as well.
      // Spec 120 — `display` binds whatever telemetry the plugin exposes
      // (firmware_version / uptime / rssi / language / display_brightness)
      // + matching orders. Polymorphic: missing fields are fine.
      if (deviceData.length === 0 && deviceOrders.length === 0) return [];
      return [
        {
          id: "all",
          label: "All data/orders",
          dataKeys: deviceData.map((d) => d.key),
          orderKeys: deviceOrders.map((o) => o.key),
        },
      ];
    }

    case "thermostat": {
      // Spec 177 — a thermostat is a device that can be given a setpoint
      // (category `setpoint` / `set_setpoint`), never a device exposing some
      // vendor key. One candidate grouping everything: the core resolves to
      // its canonical aliases, the rest binds as extras. Not on the plan path
      // (thermostat is not candidate-based) but the shared truth must agree
      // with the selector.
      if (!isThermostatDevice(deviceData, deviceOrders)) return [];
      return [
        {
          id: "all",
          label: "All thermostat data/orders",
          dataKeys: deviceData.map((d) => d.key),
          orderKeys: deviceOrders.map((o) => o.key),
        },
      ];
    }

    case "heater": {
      // Spec 217 — a pilot-wire module binds its mode and metering only.
      const pilot = pilotWireBindingKeys(deviceData, deviceOrders);
      if (pilot) return [{ id: "pilot_wire", label: "Pilot wire", ...pilot }];
      // Single candidate grouping everything (power/setpoint/temperature).
      if (deviceData.length === 0 && deviceOrders.length === 0) return [];
      return [
        {
          id: "all",
          label: "All heater data/orders",
          dataKeys: deviceData.map((d) => d.key),
          orderKeys: deviceOrders.map((o) => o.key),
        },
      ];
    }

    case "pool_heat_pump": {
      // Hybrid: the heat pump itself → single "all" candidate.
      // ON/OFF relay device (e.g. Sonoff 4CH driving filtration) → one candidate per channel
      //   so the user can pick the relay of the filtration pump.
      if (isPoolHeatPumpDevice(deviceData, deviceOrders)) {
        return [
          {
            id: "all",
            label: "All PAC data/orders",
            dataKeys: deviceData.map((d) => d.key),
            orderKeys: deviceOrders.map((o) => o.key),
          },
        ];
      }
      // Read-only binding: pool_heat_pump just listens to the relay, to know when
      // the water flows (`poolWaterSources`). Don't claim the order — it stays
      // available to whichever pool_pump equipment drives the same relay.
      const candidates: BindingCandidate[] = [];
      for (const o of deviceOrders) {
        if (!isOnOffEnum(o)) continue;
        const matchingData = deviceData.find((d) => d.key === o.key);
        if (!matchingData) continue;
        candidates.push({
          id: o.key,
          label: o.key,
          dataKeys: [matchingData.key],
          orderKeys: [],
        });
      }
      return candidates;
    }

    case "gate": {
      // Spec 150 — one candidate per trigger-like order (on/off relay channel,
      // LoRa R1..R4, Somfy command/gate_trigger). Each candidate also attaches
      // the device's gate feedback rows (LoRa reed `RS*`, contact sensors) so
      // a combined controller (e.g. LoRa board with R1 relay + RS reed) keeps
      // feeding deriveGateState. Config-only writable exposes are ignored —
      // previously EVERY order became a candidate, and the runtime UI path did
      // not even accept a Zigbee relay `state` order as a gate command.
      // The relay's own `state` feedback data is deliberately NOT bound: the
      // gate's open/closed state is a virtual binding (alias `state`, category
      // gate_state, derived from contact/reed rows), and an on_off_state data
      // binding on a gate would both collide with that alias and hide it.
      const feedback = gateFeedbackKeys(deviceData);
      const candidates: BindingCandidate[] = [];
      for (const o of deviceOrders) {
        if (!isGateTriggerOrder(o)) continue;
        candidates.push({
          id: o.key,
          label: o.key,
          dataKeys: [...feedback],
          orderKeys: [o.key],
        });
      }
      // Trigger-less devices stay bindable for state derivation: contact
      // sensors (SNZB-04P) and data-only reed boards (RS*). No blanket
      // "all data" fallback: a device with neither a trigger order nor
      // feedback rows has nothing a gate can use, and offering it would
      // auto-bind unrelated sensor data to the gate.
      if (candidates.length === 0 && feedback.length > 0) {
        candidates.push({
          id: "contact",
          label: "Contact sensor",
          dataKeys: feedback,
          orderKeys: [],
        });
      }
      return candidates;
    }

    default: {
      // Fallback: single "all" candidate.
      if (deviceData.length === 0 && deviceOrders.length === 0) return [];
      return [
        {
          id: "all",
          label: "All data/orders",
          dataKeys: deviceData.map((d) => d.key),
          orderKeys: deviceOrders.map((o) => o.key),
        },
      ];
    }
  }
}

/** What a panel shows, one reading each (spec 125). */
const PANEL_CATEGORIES: readonly DataCategory[] = [
  "power",
  "energy",
  "voltage",
  "current",
  "temperature_device",
];

/**
 * The panel of a device that carries only one: one reading per category. It
 * must report a wattage and take no order, or every metering plug would be
 * offered as a panel. A micro-inverter often gives two voltages: the panel's
 * own is the DC side, so it wins over the grid side.
 */
function singlePanelCandidate(
  deviceData: readonly CandidateData[],
  deviceOrders: readonly CandidateOrder[],
): BindingCandidate[] {
  if (deviceOrders.length > 0) return [];
  const dataKeys = PANEL_CATEGORIES.flatMap((category) => {
    const same = deviceData.filter(
      (d) => d.category === category && (d.type === undefined || d.type === "number"),
    );
    const own =
      same.find((d) => /^dc_/i.test(d.key)) ??
      same.find((d) => d.key === category) ??
      same.find((d) => !/^ac_/i.test(d.key)) ??
      same[0];
    return own ? [{ category, key: own.key }] : [];
  });
  if (!dataKeys.some((d) => d.category === "power")) return [];
  return [{ id: "panel", label: "Panel", dataKeys: dataKeys.map((d) => d.key), orderKeys: [] }];
}

/** What a device offers to bind, with the owner's choice (spec 263). */
export interface BindableDevice<
  D extends CandidateData = CandidateData,
  O extends CandidateOrder = CandidateOrder,
> {
  data: readonly D[];
  orders?: readonly O[];
  measuresOnly?: boolean;
}

/** The commands that may be bound: none on a device in measures only (spec 263). */
export function usableOrders<O extends CandidateOrder>(
  device: BindableDevice<CandidateData, O>,
): readonly O[] {
  return device.measuresOnly ? [] : (device.orders ?? []);
}

/**
 * The candidates of a device, with the owner's choice (spec 263). In measures
 * only it counts as a device without commands. A candidate that is recognised
 * by a command but claims none (the filtration state of a pool heat pump) stays.
 */
export function bindingCandidatesOf(
  equipmentType: EquipmentType,
  device: BindableDevice,
): BindingCandidate[] {
  const all = computeBindingCandidates(equipmentType, device.data, device.orders ?? []);
  // A panel is told from a plug by having no command: hiding them would turn every plug into one.
  if (!device.measuresOnly || equipmentType === "solar_panel") return all;
  const own = computeBindingCandidates(equipmentType, device.data, []);
  const ids = new Set(own.map((c) => c.id));
  return [...own, ...all.filter((c) => c.orderKeys.length === 0 && !ids.has(c.id))];
}

/**
 * Keep only the candidates still free, given the keys already bound on the
 * device by other equipments.
 *
 * - Order-based candidates are dropped once all their order keys are taken
 *   (e.g. a relay already used by another equipment).
 * - Pure-data candidates (e.g. a PV inverter channel) are dropped once their
 *   channel-specific data keys are all taken. Keys present in EVERY candidate
 *   are "shared" (e.g. a solar inverter's `inverter_temp`, bound by both
 *   panels) and are excluded from that test, so the second panel still shows.
 */
export function freeCandidates(
  all: BindingCandidate[],
  boundOrders?: Set<string>,
  boundData?: Set<string>,
): BindingCandidate[] {
  const sharedKeys =
    all.length > 1 ? all[0].dataKeys.filter((k) => all.every((c) => c.dataKeys.includes(k))) : [];
  return all.filter((c) => {
    const orderFree =
      c.orderKeys.length === 0 || !boundOrders || c.orderKeys.some((k) => !boundOrders.has(k));
    const ownKeys = c.dataKeys.filter((k) => !sharedKeys.includes(k));
    const dataFree =
      c.orderKeys.length > 0 ||
      !boundData ||
      ownKeys.length === 0 ||
      ownKeys.some((k) => !boundData.has(k));
    return orderFree && dataFree;
  });
}

/**
 * Returns true when the given device exposes at least one binding candidate
 * for the equipment type whose order keys are not yet consumed by an existing
 * binding. Used by the UI to hide devices that have nothing left to offer.
 *
 * `boundOrderKeysOnDevice` is the set of device_order keys (NOT ids) currently
 * bound on the device — typically derived from joining `order_bindings` with
 * `device_orders` by deviceId.
 */
export function hasFreeCandidates(
  equipmentType: EquipmentType,
  deviceData: readonly CandidateData[],
  deviceOrders: readonly CandidateOrder[],
  boundOrderKeysOnDevice: ReadonlySet<string>,
): boolean {
  const candidates = computeBindingCandidates(equipmentType, deviceData, deviceOrders);
  if (candidates.length === 0) return false;
  return candidates.some((c) => {
    if (c.orderKeys.length === 0) {
      // Pure-data candidate (e.g. sensor): treat as free unless every dataKey is
      // implicitly already used. We don't track data-bound state here because
      // re-binding the same data alias is allowed for sensors. Return true.
      return true;
    }
    return c.orderKeys.some((k) => !boundOrderKeysOnDevice.has(k));
  });
}

/**
 * Infer a per-binding category override for an order bound to a given equipment type.
 * Returns null when no override should be applied (the device_order.category is used as-is).
 */
export function inferBindingCategory(
  equipmentType: EquipmentType,
  order: Pick<CandidateOrder, "type" | "enumValues" | "min" | "max">,
  alias?: string,
): OrderCategory | null {
  // Spec 152 — an on/off order bound under the reserved `solar` alias becomes
  // the dedicated solar command channel, regardless of the device order's own
  // category (a plain relay reports toggle_power). Guarded to
  // on/off-shaped orders so a setpoint/number can never be tagged solar.
  if (
    alias === SOLAR_ORDER_ALIAS &&
    SOLAR_CHANNEL_TYPES.has(equipmentType) &&
    (order.type === "boolean" || isOnOffEnum(order as CandidateOrder))
  ) {
    return "solar_toggle";
  }

  if (equipmentType === "pool_pump") {
    if (
      order.type === "enum" &&
      order.enumValues &&
      order.enumValues.every((v) => typeof v === "string" && ONOFF_TOKENS.has(v.toUpperCase()))
    ) {
      // Also when the device says nothing of what its ON/OFF order does.
      return "toggle_power";
    }
    return null;
  }

  if (equipmentType === "pool_cover") {
    if (order.type === "enum" && order.enumValues) {
      const upper = order.enumValues
        .filter((v): v is string => typeof v === "string")
        .map((v) => v.toUpperCase());
      if (upper.some((v) => OPEN_CLOSE_STOP_TOKENS.has(v)) && upper.includes("OPEN")) {
        return "pool_cover_move";
      }
    }
    if (order.type === "number") {
      return "pool_cover_position";
    }
    return null;
  }

  return null;
}

/**
 * Spec 152 — infer a per-binding category override for a DATA binding. Mirrors
 * inferBindingCategory for the order side. A state binding added under the
 * reserved `solar_state` alias on a solar-capable equipment is tagged
 * `solar_state` (distinct from the main on/off `on_off_state`) so the two
 * channels resolve independently and the solar state charts as its own series.
 * Returns null when no override applies (the device_data.category is used).
 *
 * Spec 245 — `deviceCategory`, what the device declares: on an equipment that is
 * not a room's thermometer, a plain `temperature` gets the category of what it
 * measures, or the zone would average a water tank with the room.
 */
export function inferDataBindingCategory(
  equipmentType: EquipmentType,
  alias: string,
  deviceCategory?: string | null,
): DataCategory | null {
  if (alias === SOLAR_STATE_ALIAS && SOLAR_CHANNEL_TYPES.has(equipmentType)) {
    return "solar_state";
  }
  // Spec 258: a meter on the battery's cable gives the battery's power. Kept as
  // `power`, it would make the battery a consumption submeter.
  if (
    equipmentType === "home_battery" &&
    alias === HOME_BATTERY_ALIASES.power &&
    deviceCategory === "power"
  ) {
    return HOME_BATTERY_POWER_CATEGORY;
  }
  // Spec 271: one name for two things, that only the type tells apart.
  if (equipmentType === "pool_heat_pump" && deviceCategory === "appliance_state") {
    return "operation_mode";
  }
  if (OPENING_TYPES.has(equipmentType) && alias === "state" && deviceCategory === "generic") {
    return "opening_state";
  }
  if (deviceCategory === "temperature") {
    if (alias === "setpoint") return "setpoint";
    return NOT_ROOM_TEMPERATURE[equipmentType] ?? null;
  }
  return null;
}

/** Whose end state the older plugins declare `generic`. */
const OPENING_TYPES: ReadonlySet<EquipmentType> = new Set<EquipmentType>(["door", "window"]);

/** The overrides given above that follow the device: the startup repair keeps them right. */
export const FOLLOWING_OVERRIDES: ReadonlySet<string> = new Set<DataCategory>([
  "operation_mode",
  "opening_state",
  "setpoint",
  "temperature_water",
  "temperature_device",
]);

/** Spec 245 — what a plain `temperature` measures on these types: never the room. */
const NOT_ROOM_TEMPERATURE: Partial<Record<EquipmentType, DataCategory>> = {
  water_heater: "temperature_water",
  ev_charger: "temperature_device",
  pool_heat_pump: "temperature_water",
};

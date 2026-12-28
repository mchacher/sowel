import {
  getDevice,
  addDataBinding,
  addOrderBinding,
  removeDataBinding,
  removeOrderBinding,
} from "../../api";
import type {
  DataBindingWithValue,
  DataCategory,
  DeviceData,
  DeviceOrder,
  DeviceWithDetails,
  EquipmentType,
  EquipmentWithDetails,
  OrderBindingWithDetails,
  OrderCategory,
} from "../../types";
import {
  CANDIDATE_BASED_TYPES,
  computeBindingCandidates,
  isDoorEndStateData,
} from "../../lib/binding-candidates";
import { HEATER_CATEGORY_ALIASES, pilotWireBindingKeys } from "../../lib/heater-contract";
import { EV_CHARGER_CATEGORY_ALIASES } from "../../lib/ev-charger-contract";
import {
  HOME_BATTERY_CATEGORY_ALIASES,
  homeBatteryPowerDevice,
  isHomeBatteryPower,
} from "../../lib/home-battery-contract";
import { ELECTRIC_VEHICLE_CATEGORY_ALIASES } from "../../lib/electric-vehicle-contract";
import {
  CYCLE_MACHINE_CATEGORY_ALIASES,
  CYCLE_MACHINE_DATA_CATEGORIES,
  cycleMachineAlias,
  isCycleMachine,
} from "../../lib/cycle-machine-contract";
import {
  MEDIA_PLAYER_CATEGORY_ALIASES,
  MEDIA_PLAYER_DATA_CATEGORIES,
  MEDIA_PLAYER_ORDER_CATEGORIES,
  mediaPlayerAlias,
} from "../../lib/media-player-contract";
import { findDataByCategory, findOrderByCategory } from "../../lib/binding-lookup";
import { isLight, lightIsOn } from "../../lib/light-modules";
import { bindsOnOffOf, plugRelayAlias } from "../../lib/own-on-off";
import { resolveHistorize } from "../../lib/history-defaults";

// ============================================================
// Read-side resolvers (category-first, alias fallback)
// ============================================================

export { findDataByCategory, findOrderByCategory };

interface MinimalOrderBinding {
  alias: string;
  category?: OrderCategory;
}
interface MinimalDataBinding {
  alias: string;
  category?: DataCategory;
}

/**
 * Spec 152 — resolve the MAIN on/off command of a light/switch/water_heater,
 * mirroring exactly what `LightControl` binds to (category-first, then the loose
 * boolean/`state`-enum fallback), while never matching the dedicated solar
 * channel. Callers use it as the render gate for the main toggle so the gate and
 * the control resolve identically (no "gate hides a toggle LightControl would
 * still render" regression for legacy uncategorized bindings).
 */
export function findMainOnOffOrder<T extends MinimalOrderBinding & { type?: string }>(
  bindings: readonly T[],
): T | undefined {
  return (
    findOrderByCategory(bindings, ["toggle_power"], ["state"]) ??
    bindings.find(
      (b) =>
        b.alias !== "solar" &&
        b.category !== "solar_toggle" &&
        (b.type === "boolean" || (b.alias === "state" && b.type === "enum")),
    )
  );
}

// ============================================================
// Write-side auto-binding (existing)
// ============================================================

/** Maps equipment types to relevant data categories for auto-binding. */
const RELEVANT_DATA: Record<string, string[]> = {
  light_onoff: ["on_off_state"],
  light_dimmable: ["on_off_state", "light_brightness"],
  light_color: ["on_off_state", "light_brightness", "light_color", "light_color_temp"],
  shutter: ["shutter_position"],
  awning: ["shutter_position"],
  // Spec 190 — a door's end-state word (OPEN / CLOSED / …) arrives as a generic enum.
  door: ["shutter_position", "generic"],
  // Spec 257 — a window binds like a door.
  window: ["shutter_position", "generic"],
  switch: ["on_off_state"],
  sensor: [
    "temperature",
    "humidity",
    // Spec 245 — the probes that do not measure a room's air.
    "temperature_water",
    "temperature_soil",
    "temperature_other",
    "humidity_soil",
    "humidity_other",
    "pressure",
    "luminosity",
    "co2",
    "voc",
    "noise",
    "motion",
    "contact_door",
    "contact_window",
    "water_leak",
    "smoke",
    "battery",
    // Spec 234 — the motion sensor's sensitivity, set from the Configuration card.
    "motion_sensitivity",
  ],
  button: ["action", "battery"],
  // `on_off_state` is the unit's own run state (spec 264); `power` the watts of
  // the clamp or plug that meters it.
  // Spec 177 — `operation_mode` is the mode's own category; `generic` keeps
  // binding what a plugin publishes without one (Panasonic's operationMode
  // until #922, and every vendor extra).
  thermostat: [
    "temperature",
    "temperature_outdoor",
    "setpoint",
    "on_off_state",
    "power",
    "operation_mode",
    "generic",
  ],
  weather: [
    "temperature",
    "temperature_outdoor",
    "humidity",
    "humidity_outdoor",
    "pressure",
    "wind",
    "rain",
    "noise",
    "battery",
  ],
  weather_forecast: ["weather_condition", "temperature_outdoor", "rain", "wind"],
  // gate auto-binding is candidate-based (spec 150); this entry only feeds the
  // manual AddBindingModal suggestions.
  gate: ["generic", "contact_door"],
  heater: ["generic", "on_off_state", "pilot_wire_mode"],
  // Spec 135 — water heater: on/off relay (on_off_state) + optional water
  // temperature (aliased water_temperature) + optional power/energy when the relay meters consumption.
  water_heater: ["on_off_state", "temperature", "temperature_water", "power", "energy"],
  // Spec 182 — the EV charger contract's data categories, the charger's own
  // temperature (aliased charger_temperature, out of the zone average) and
  // `generic`, so the plugin's extras (status, last session…) bind too.
  ev_charger: [
    "appliance_state",
    "on_off_state",
    "ev_vehicle_state",
    "power",
    "energy",
    "ev_charge_current",
    "ev_session_energy",
    "current",
    "voltage",
    "temperature",
    "temperature_device",
    "generic",
  ],
  // Spec 183 — the electric vehicle contract's data categories, and
  // `generic` for the maker's extras (fuel, climate, raw codes).
  electric_vehicle: [
    "ev_battery_level",
    "ev_range",
    "ev_plugged",
    "ev_charging_state",
    "ev_reported_at",
    "ev_at_home",
    "ev_mileage",
    "ev_charge_limit",
    "ev_charge_power",
    "generic",
  ],
  energy_meter: ["energy", "power"],
  main_energy_meter: ["energy", "power"],
  energy_production_meter: ["energy", "power"],
  solar_panel: ["power", "energy", "voltage", "current", "temperature_device"],
  // Spec 256 — the media player contract, shared with the API path.
  media_player: [...MEDIA_PLAYER_DATA_CATEGORIES],
  // Spec 246 — the cycle machine contract, shared with the API path.
  appliance: [...CYCLE_MACHINE_DATA_CATEGORIES],
  washing_machine: [...CYCLE_MACHINE_DATA_CATEGORIES],
  water_valve: ["on_off_state", "battery", "generic"],
  // Accept both the spec-correct Sowel categories and the legacy Tasmota
  // categories (generic for relays, position for shutter) so users on older
  // plugin versions still get auto-bindings.
  pool_pump: ["on_off_state", "generic"],
  pool_cover: ["shutter_position", "position", "generic"],
  pool_heat_pump: [
    "pool_water_temperature",
    "pool_temperature_setpoint",
    "temperature_outdoor",
    "appliance_state",
    "on_off_state",
  ],
  // Spec 120 — Sowel-supervised displays. `generic` catches the
  // hostname / ip_address informational fields surfaced by the
  // plugin alongside the canonical 5.
  display: ["firmware_version", "uptime", "rssi", "language", "display_brightness", "generic"],
  // Spec 133 — cameras. Deliberately a SUBSET of the camera categories:
  // snapshot/stream/monitoring are auto-bound (the "just show me the
  // camera" default), but camera_light_mode and camera_detection are
  // opt-in only — the admin adds them later via AddBindingModal. See
  // "Per-equipment feature enablement" in spec 133.
  // Spec 261 — the saved positions are bound too, like the orders that use them.
  camera: [
    "camera_snapshot_url",
    "camera_stream_url",
    "camera_monitoring",
    "camera_presets",
    "camera_detection_enabled",
  ],
  // Spec 156 — a UPS binds whatever its plugin reports. `generic` is in the
  // list on purpose: the secondary flags a UPS exposes (charging, self-test
  // result, model) have no category of their own and are worth seeing.
  ups: [
    "ups_status",
    "battery",
    "battery_runtime",
    "ups_load",
    "voltage",
    "temperature_device",
    "generic",
  ],
};

/** Maps equipment types to relevant order keys for auto-binding. */
const RELEVANT_ORDERS: Record<string, string[]> = {
  light_onoff: ["state", "on", "R1", "R2", "R3", "R4"],
  light_dimmable: ["state", "on", "brightness", "R1", "R2", "R3", "R4"],
  light_color: ["state", "on", "brightness", "color", "color_temp", "R1", "R2", "R3", "R4"],
  shutter: ["position", "state", "target_position"],
  awning: ["position", "state", "target_position"],
  door: ["position", "state", "target_position"],
  window: ["position", "state", "target_position"],
  switch: ["state", "on", "R1", "R2", "R3", "R4"],
  button: [],
  // thermostat: no entry on purpose — see BIND_ALL_ORDER_TYPES (spec 177).
  weather: [],
  weather_forecast: [],
  // gate auto-binding is candidate-based (spec 150); kept for AddBindingModal.
  gate: ["R1", "R2", "R3", "R4", "command", "gate_trigger"],
  heater: ["state", "on", "R1", "R2", "R3", "R4"],
  water_heater: ["state", "on", "R1", "R2", "R3", "R4"],
  energy_meter: [],
  main_energy_meter: [],
  energy_production_meter: [],
  solar_panel: [],
  // Spec 256 — by category only, as from the API.
  media_player: [],
  appliance: [],
  washing_machine: [],
  water_valve: [
    "state",
    "irrigation_duration",
    "irrigation_interval",
    "irrigation_capacity",
    "total_number",
    "auto_close_when_water_shortage",
  ],
  pool_pump: ["state", "on", "R1", "R2", "R3", "R4", "power1", "power2", "power3", "power4"],
  pool_cover: [
    "state",
    "position",
    "target_position",
    "shutter_state",
    "shutter_position",
    "shutter1_state",
    "shutter1_position",
    "shutter2_state",
    "shutter2_position",
  ],
  pool_heat_pump: ["setpoint"],
  // Spec 120 — Sowel-supervised displays.  Order keys mirror what
  // the displays plugin declares (see parse-state.ts of
  // sowel-plugin-displays): the key IS the topic suffix.
  // Spec 122 — `wake` added: a no-value action that asks the firmware
  // to restore its last user-chosen brightness via the cmd/wake MQTT
  // topic.  Without this whitelist entry, the UI auto-binding would
  // drop the wake order during equipment creation.
  display: ["language", "brightness", "wake"],
  // Spec 156 — a UPS is read-only: no order ever auto-binds. The explicit
  // empty entry documents the intent, rather than leaving the type to fall
  // through the lookup as an accident.
  ups: [],
  // Spec 182 — key fallback for a plain relay modelled as a charger; a real
  // charger's orders bind by category (RELEVANT_ORDER_CATEGORIES).
  ev_charger: ["state"],
  // Spec 183 — a vehicle's orders bind by category only.
  electric_vehicle: [],
  // Spec 258 — a home battery is read-only.
  home_battery: [],
};

/**
 * Spec 177 — types that bind EVERY order their device exposes. A thermostat
 * device is one appliance with no channel to protect from cross-binding (the
 * spec 150 concern), its data side already binds everything through the
 * `generic` category, and the list this replaced was the Panasonic and MCZ
 * key list (`nanoe`, `airSwingUD`, `profile`, `resetAlarm`) — two vendors
 * hard-coded as the definition of a thermostat. The core resolves to its
 * canonical aliases through `resolveAlias`; everything else binds under its
 * own key as an extra the card renders generically.
 */
const BIND_ALL_ORDER_TYPES: ReadonlySet<EquipmentType> = new Set<EquipmentType>(["thermostat"]);

/**
 * Maps equipment types to relevant order *categories* for auto-binding —
 * used instead of `RELEVANT_ORDERS` (raw key names) when the order key is
 * vendor/plugin-specific and only the typed `OrderCategory` is stable
 * across plugins. Spec 133: `set_camera_monitoring` auto-binds (and the
 * spec 261 moves and positions); `set_camera_light_mode` /
 * `trigger_camera_siren` are opt-in only.
 */
const RELEVANT_ORDER_CATEGORIES: Partial<Record<EquipmentType, OrderCategory[]>> = {
  // Spec 261 — moving, zooming and the saved positions change what the camera
  // sees, not what it records or sends: bound at creation, no opt-in. The
  // detection switch is bound like the monitoring one.
  camera: [
    "set_camera_monitoring",
    "move_camera",
    "go_to_camera_preset",
    "save_camera_preset",
    "delete_camera_preset",
    "set_camera_detection_enabled",
  ],
  // Spec 182 — start/stop and the charging current, whatever the plugin's keys.
  ev_charger: ["toggle_power", "set_ev_charge_current"],
  // Spec 217 — the pilot-wire mode, whatever the plugin's key.
  heater: ["set_pilot_wire_mode"],
  // Spec 234 — a motion sensor's sensitivity, whatever the plugin's key.
  sensor: ["set_motion_sensitivity"],
  // Spec 183 — wake, start a charge, set the car's charge limit.
  electric_vehicle: ["ev_wake", "ev_charge_start", "set_ev_charge_limit", "ev_refresh"],
  // Spec 256 — the media player contract.
  media_player: [...MEDIA_PLAYER_ORDER_CATEGORIES],
};

/**
 * Maps device data/order keys to standardized equipment aliases.
 * Integrations expose protocol-specific keys (e.g., "targetTemperature"),
 * but the equipment model provides a strict, integration-agnostic contract
 * (e.g., "setpoint"). Recipes and scenarios depend on these standard aliases.
 */
const STANDARD_ALIASES: Record<string, Record<string, string>> = {
  // Spec 177 — the thermostat core is declared in src/shared/thermostat-contract.ts.
  // These two entries are the compatibility layer over what the Panasonic and
  // MCZ plugins publish today; issue #922 makes the plugins publish the
  // canonical names and removes them.
  thermostat: {
    targetTemperature: "setpoint",
    insideTemperature: "temperature",
  },
  gate: {
    // A blind single-button gate (e.g. Somfy RTS via somfyrts2mqtt) exposes a
    // `gate_trigger` order. GateControl only reacts to the `command` alias, so
    // both the manual AddBindingModal (no category → STANDARD_ALIASES) and any
    // R1..R4 relay gate resolve to `command`.
    gate_trigger: "command",
    R1: "command",
    R2: "command",
    R3: "command",
    R4: "command",
  },
  light_onoff: { R1: "state", R2: "state", R3: "state", R4: "state" },
  light_dimmable: { R1: "state", R2: "state", R3: "state", R4: "state" },
  light_color: { R1: "state", R2: "state", R3: "state", R4: "state" },
  switch: { R1: "state", R2: "state", R3: "state", R4: "state" },
  heater: { R1: "state", R2: "state", R3: "state", R4: "state" },
  water_valve: {
    // Data keys → standard aliases
    current_device_status: "status",
    // Order keys → standard aliases
    irrigation_duration: "duration",
    irrigation_interval: "interval",
    irrigation_capacity: "capacity",
    total_number: "cycles",
    auto_close_when_water_shortage: "autoCloseOnShortage",
  },
};

/**
 * Category-based aliasing — plugin-agnostic. Whenever an order/data has a
 * well-known semantic category, the alias is derived from the category, not
 * from the (plugin-specific) key name. Checked first; falls back to the
 * per-type key map above, then to the raw key.
 */
export const ORDER_CATEGORY_ALIASES: Record<string, string> = {
  toggle_power: "state",
  shutter_move: "state",
  pool_cover_move: "state",
  set_shutter_position: "position",
  pool_cover_position: "position",
  set_brightness: "brightness",
  set_color_temp: "color_temp",
  set_color: "color",
  set_setpoint: "setpoint",
  set_pool_temperature_setpoint: "setpoint",
  gate_trigger: "command",
};

const DATA_CATEGORY_ALIASES: Record<string, string> = {
  on_off_state: "state",
  shutter_position: "position",
  light_brightness: "brightness",
  light_color_temp: "color_temp",
  light_color: "color",
  setpoint: "setpoint",
  pool_temperature_setpoint: "setpoint",
  pool_water_temperature: "temperature",
  battery: "battery",
  cover_state: "state",
};

/**
 * Per-equipment-type category → alias overrides, applied before the global
 * DATA_CATEGORY_ALIASES / ORDER_CATEGORY_ALIASES (data and order categories
 * are disjoint namespaces, so one map serves both).
 * - Spec 135: on a water heater, a `temperature` reading is the WATER
 *   temperature, aliased `water_temperature`. The core gives the binding the
 *   category `temperature_water`, which keeps it out of the zone's average
 *   (spec 245).
 * - Spec 150: on a gate, an on/off relay order (toggle_power, e.g. a Zigbee
 *   dry-contact like the SONOFF MINI-ZBD) is the gate command.
 *   GateControl only reacts to the `command` alias; without this override the
 *   global ORDER_CATEGORY_ALIASES would alias it `state`.
 */
const TYPE_CATEGORY_ALIASES: Partial<Record<EquipmentType, Record<string, string>>> = {
  water_heater: { temperature: "water_temperature", temperature_water: "water_temperature" },
  gate: { toggle_power: "command" },
  // ThermostatCard drives its toggle through the `power` order alias;
  // without this override the global ORDER_CATEGORY_ALIASES would alias a
  // toggle_power order `state` and the card would lose its power button on
  // any newly bound thermostat. The outdoor probe pins to the alias every
  // thermostat surface reads, whatever the plugin calls the key — and stops
  // an outdoor point published under key `temperature` from stealing the
  // room-temperature alias.
  // Spec 177 — the room temperature is category-driven like the rest of the
  // core: whatever the plugin calls the key, a `temperature` reading on a
  // thermostat is THE `temperature` alias its card reads.
  thermostat: {
    toggle_power: "power",
    on_off_state: "state",
    temperature: "temperature",
    temperature_outdoor: "outsideTemperature",
    operation_mode: "operationMode",
    set_operation_mode: "operationMode",
  },
  // Spec 182 — the EV charger contract, declared once in the shared module.
  ev_charger: EV_CHARGER_CATEGORY_ALIASES,
  // Spec 183 — the electric vehicle contract.
  electric_vehicle: ELECTRIC_VEHICLE_CATEGORY_ALIASES,
  // Spec 258 — the home battery contract.
  home_battery: HOME_BATTERY_CATEGORY_ALIASES,
  // Spec 217 — the heater contract.
  heater: HEATER_CATEGORY_ALIASES,
};

/** Types whose contract points bind first (specs 182, 183, 217, 246, 256). */
const CONTRACT_FIRST_TYPES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  ev_charger: EV_CHARGER_CATEGORY_ALIASES,
  electric_vehicle: ELECTRIC_VEHICLE_CATEGORY_ALIASES,
  home_battery: HOME_BATTERY_CATEGORY_ALIASES,
  heater: HEATER_CATEGORY_ALIASES,
  // Spec 246 — the cycle machine contract.
  washing_machine: CYCLE_MACHINE_CATEGORY_ALIASES,
  appliance: CYCLE_MACHINE_CATEGORY_ALIASES,
  media_player: MEDIA_PLAYER_CATEGORY_ALIASES,
};

/**
 * Resolve a device key to the standardized equipment alias for the given type.
 * Priority:
 *   1. Order / data category (plugin-agnostic)
 *   2. Per-type key map (legacy conventions like lora2mqtt R1..R4)
 *   3. Raw key
 */
export function resolveAlias(
  key: string,
  equipmentType: string,
  categoryMap?: Record<string, string>,
  category?: string,
): string {
  // Spec 246 — a machine that runs a cycle reads its contract, or the key.
  if (category && isCycleMachine(equipmentType)) {
    return cycleMachineAlias(category) ?? key;
  }
  // Spec 256 — a media player reads its contract first.
  if (category && equipmentType === "media_player") {
    const alias = mediaPlayerAlias(category);
    if (alias) return alias;
  }
  if (category) {
    const perType = TYPE_CATEGORY_ALIASES[equipmentType as EquipmentType]?.[category];
    if (perType) return perType;
    if (categoryMap && categoryMap[category]) return categoryMap[category];
  }
  return STANDARD_ALIASES[equipmentType]?.[key] ?? key;
}

export function isRelevantData(category: string, equipmentType: string): boolean {
  return RELEVANT_DATA[equipmentType]?.includes(category) ?? false;
}

export function isRelevantOrder(
  key: string,
  equipmentType: string,
  category?: OrderCategory,
): boolean {
  if (BIND_ALL_ORDER_TYPES.has(equipmentType as EquipmentType)) return true;
  if (category && RELEVANT_ORDER_CATEGORIES[equipmentType as EquipmentType]?.includes(category)) {
    return true;
  }
  return RELEVANT_ORDERS[equipmentType]?.includes(key) ?? false;
}

// Spec 150 — CANDIDATE_BASED_TYPES now lives in the shared binding-candidates
// module (single source of truth with the backend), re-exported by
// ../../lib/binding-candidates (imported at the top of this file).

// ============================================================
// Binding plan (issue #707)
//
// Deciding WHAT to bind and actually binding it used to be one pass, so the
// only way to pick up a data point a plugin added after the equipment was
// created was to wipe every binding and rebuild — losing custom aliases and
// historization along the way. The decision is now a pure function the UI can
// show the owner before anything is written.
// ============================================================

/** One binding the auto-binder would create. */
export interface PlannedBinding {
  kind: "data" | "order";
  deviceId: string;
  deviceName: string;
  /** `device_data.id` for data, `device_order.id` for orders. */
  sourceId: string;
  /** The key as the device publishes it. */
  key: string;
  /** The alias it would be bound under, already deduplicated. */
  alias: string;
  category?: string;
  /** Whether this binding would be written to InfluxDB. Always false for orders. */
  historized: boolean;
}

interface PlanOptions {
  /** deviceId → chosen candidate.id (from the DeviceSelector picker). */
  candidateByDevice?: Record<string, string>;
  /** Aliases already taken on the equipment, so a plan added to an existing
   *  equipment cannot collide with `UNIQUE(equipment_id, alias)`. */
  usedDataAliases?: Iterable<string>;
  usedOrderAliases?: Iterable<string>;
  /**
   * Device data/order ids to leave out of the plan entirely. Skipped BEFORE an
   * alias is allocated: a point that is already bound under a renamed alias
   * must not burn its natural one, or a new point of the same category is
   * offered as `temperature_2` for no reason the owner can see.
   */
  skipSourceIds?: ReadonlySet<string>;
}

/**
 * The bindings the auto-binder would create for these devices. Pure: it writes
 * nothing and fetches nothing, so it can back a confirmation list.
 */
export function computeBindingPlan(
  devices: DeviceWithDetails[],
  equipmentType: string,
  options: PlanOptions = {},
): PlannedBinding[] {
  const usedDataAliases = new Set<string>(options.usedDataAliases ?? []);
  const usedOrderAliases = new Set<string>(options.usedOrderAliases ?? []);
  const useCandidates = CANDIDATE_BASED_TYPES.has(equipmentType as EquipmentType);
  const plan: PlannedBinding[] = [];

  const skip = options.skipSourceIds;
  // Spec 258: a battery reads one power, whatever its devices give.
  const powerDevice = equipmentType === "home_battery" ? homeBatteryPowerDevice(devices) : null;

  // Specs 182, 183, 258 — on a type with a contract the contract points go
  // first, so a vendor key that happens to equal a contract alias cannot take
  // it from them.
  const contractMap = CONTRACT_FIRST_TYPES[equipmentType];
  const contractFirst = <T extends { category?: string }>(items: readonly T[]): T[] =>
    contractMap
      ? [
          ...items.filter((i) => i.category && contractMap[i.category]),
          ...items.filter((i) => !(i.category && contractMap[i.category])),
        ]
      : [...items];

  const pushData = (device: DeviceWithDetails, data: DeviceData, base: string) => {
    if (skip?.has(data.id)) return;
    const alias = uniqueAlias(base, usedDataAliases);
    usedDataAliases.add(alias);
    plan.push({
      kind: "data",
      deviceId: device.id,
      deviceName: device.name,
      sourceId: data.id,
      key: data.key,
      alias,
      ...(data.category !== undefined ? { category: data.category } : {}),
      historized: resolveHistorize(null, alias, data.category ?? "generic"),
    });
  };

  const pushOrder = (device: DeviceWithDetails, order: DeviceOrder, base: string) => {
    // Spec 263 — here, once the device is recognised with its commands, so that
    // its readings are bound as usual.
    if (device.measuresOnly || skip?.has(order.id)) return;
    const alias = uniqueAlias(base, usedOrderAliases);
    usedOrderAliases.add(alias);
    plan.push({
      kind: "order",
      deviceId: device.id,
      deviceName: device.name,
      sourceId: order.id,
      key: order.key,
      alias,
      ...(order.category !== undefined ? { category: order.category } : {}),
      historized: false,
    });
  };

  for (const device of devices) {
    try {
      planDevice(device);
    } catch {
      // Skip a device whose candidates cannot be computed, as the original
      // per-device try/catch did — one bad device must not lose the rest.
    }
  }

  function planDevice(device: DeviceWithDetails): void {
    // Candidate-based binding: compute the functional channels the device
    // offers for this equipment type and bind only the selected candidate's
    // data/orders. Guarantees spec-conformant bindings (no cross-channel
    // pollution on multi-relay devices like Tasmota 4CH Pro).
    if (useCandidates) {
      const candidates = computeBindingCandidates(
        equipmentType as EquipmentType,
        device.data,
        device.orders,
      );
      if (candidates.length === 0) {
        // No matching channel on this device — skip silently
        return;
      }
      // Honour the explicit pick when present; otherwise default to the
      // first candidate (deterministic).
      const chosenId = options.candidateByDevice?.[device.id];
      const chosen = candidates.find((c) => c.id === chosenId) ?? candidates[0];
      const allowedData = new Set(chosen.dataKeys);
      const allowedOrders = new Set(chosen.orderKeys);

      // Spec 153 — a VMC maps its two on/off relay channels to fixed roles
      // `low` (first channel) and `high` (second), so the speed controller can
      // resolve them. Same alias for the matching state data. The generic
      // category aliasing would collapse both channels to `state`, so this
      // per-key map is applied first.
      const vmcAlias: Record<string, string> | null =
        equipmentType === "vmc"
          ? Object.fromEntries(
              chosen.orderKeys
                .slice()
                .sort((a, b) => a.localeCompare(b))
                .map((k, i) => [k, i === 0 ? "low" : "high"]),
            )
          : null;

      for (const data of contractFirst(device.data)) {
        if (!allowedData.has(data.key)) continue;
        if (powerDevice && device !== powerDevice && isHomeBatteryPower(data)) continue;
        // Spec 190 — a door's end-state word is read under `state`, whatever
        // the device calls it (`door`, `status`…).
        const doorWord =
          (equipmentType === "door" || equipmentType === "window") &&
          isDoorEndStateData(data, chosen.orderKeys);
        pushData(
          device,
          data,
          vmcAlias?.[data.key] ??
            (doorWord
              ? "state"
              : resolveAlias(data.key, equipmentType, DATA_CATEGORY_ALIASES, data.category)),
        );
      }
      for (const order of device.orders) {
        if (!allowedOrders.has(order.key)) continue;
        pushOrder(
          device,
          order,
          vmcAlias?.[order.key] ??
            resolveAlias(order.key, equipmentType, ORDER_CATEGORY_ALIASES, order.category),
        );
      }
      return;
    }

    // Legacy path for all other equipment types — bind everything that
    // matches the RELEVANT_DATA / RELEVANT_ORDERS whitelists.
    // Spec 217 — a pilot-wire heater binds its mode and metering only.
    const pilot =
      equipmentType === "heater" ? pilotWireBindingKeys(device.data, device.orders) : null;
    for (const data of contractFirst(device.data)) {
      const relevant = pilot
        ? pilot.dataKeys.includes(data.key)
        : isRelevantData(data.category, equipmentType);
      if (!relevant) continue;
      // Spec 264 — not the relay of the plug that meters it.
      if (data.category === "on_off_state" && !bindsOnOffOf(equipmentType, device, devices)) {
        continue;
      }
      pushData(
        device,
        data,
        resolveAlias(data.key, equipmentType, DATA_CATEGORY_ALIASES, data.category),
      );
    }
    for (const order of contractFirst(device.orders)) {
      const relevant = pilot
        ? pilot.orderKeys.includes(order.key)
        : isRelevantOrder(order.key, equipmentType, order.category);
      if (!relevant) continue;
      // Spec 264 — the plug's relay never takes the alias of the machine's own order.
      const plugRelay =
        order.category === "toggle_power" && !bindsOnOffOf(equipmentType, device, devices);
      pushOrder(
        device,
        order,
        plugRelay
          ? plugRelayAlias(equipmentType)
          : resolveAlias(order.key, equipmentType, ORDER_CATEGORY_ALIASES, order.category),
      );
    }
  }

  return plan;
}

/**
 * The planned bindings this equipment does not have yet.
 *
 * This is what a plugin publishing a new data point produces: the key reaches
 * `device_data` at discovery, but nothing revisits an equipment bound before
 * it existed, so the point stays invisible (issue #707). Existing aliases seed
 * the deduplication, so a new key whose natural alias is already taken is
 * offered as `alias_2` rather than failing the unique constraint.
 */
export function computeMissingBindings(
  devices: DeviceWithDetails[],
  equipmentType: string,
  dataBindings: DataBindingWithValue[],
  orderBindings: OrderBindingWithDetails[],
): PlannedBinding[] {
  const boundData = new Set(dataBindings.map((b) => b.deviceDataId));
  const boundOrders = new Set(orderBindings.map((b) => b.deviceOrderId));

  // On a multi-channel device the equipment owns ONE functional channel, and
  // which one is only recorded in the bindings it already has. Planning with
  // the default (first) candidate would offer a foreign relay's state and
  // command — the cross-channel pollution spec 150 exists to prevent — and the
  // count could never reach zero for anyone bound to channel 2. Infer the
  // channel from the keys already bound, and leave the device out when nothing
  // matches rather than guessing.
  const candidateByDevice: Record<string, string> = {};
  let planned = devices;
  if (CANDIDATE_BASED_TYPES.has(equipmentType as EquipmentType)) {
    const boundKeys = new Map<string, Set<string>>();
    for (const b of [...dataBindings, ...orderBindings]) {
      const keys = boundKeys.get(b.deviceId) ?? new Set<string>();
      keys.add(b.key);
      boundKeys.set(b.deviceId, keys);
    }
    planned = devices.filter((device) => {
      const keys = boundKeys.get(device.id);
      if (!keys || keys.size === 0) return false;
      const candidates = computeBindingCandidates(
        equipmentType as EquipmentType,
        device.data,
        device.orders,
      );
      const owned = candidates.find(
        (c) => c.dataKeys.some((k) => keys.has(k)) || c.orderKeys.some((k) => keys.has(k)),
      );
      if (!owned) return false;
      candidateByDevice[device.id] = owned.id;
      return true;
    });
  }

  return computeBindingPlan(planned, equipmentType, {
    candidateByDevice,
    usedDataAliases: dataBindings.map((b) => b.alias),
    usedOrderAliases: orderBindings.map((b) => b.alias),
    skipSourceIds: new Set([...boundData, ...boundOrders]),
  });
}

/**
 * Write a plan, one binding at a time. A binding that cannot be written (alias
 * conflict, already bound) does not abort the rest; the aliases that failed are
 * returned so a caller acting on an explicit confirmation can say so instead of
 * reporting a success that did not happen.
 */
export async function applyBindingPlan(
  equipmentId: string,
  plan: PlannedBinding[],
): Promise<{ added: number; failed: string[] }> {
  let added = 0;
  const failed: string[] = [];
  for (const item of plan) {
    try {
      if (item.kind === "data") {
        await addDataBinding(equipmentId, { deviceDataId: item.sourceId, alias: item.alias });
      } else {
        await addOrderBinding(equipmentId, { deviceOrderId: item.sourceId, alias: item.alias });
      }
      added++;
    } catch {
      failed.push(item.alias);
    }
  }
  return { added, failed };
}

/** Fetch the devices behind a set of ids, skipping any that cannot be read. */
export async function fetchDevices(deviceIds: string[]): Promise<DeviceWithDetails[]> {
  const devices: DeviceWithDetails[] = [];
  for (const deviceId of deviceIds) {
    try {
      devices.push(await getDevice(deviceId));
    } catch {
      // Skip failed device
    }
  }
  return devices;
}

/** Auto-create DataBindings and OrderBindings for selected devices. */
export async function autoCreateBindings(
  equipmentId: string,
  deviceIds: string[],
  equipmentType: string,
  /** deviceId → chosen candidate.id (from DeviceSelector picker). Optional:
   * when missing, falls back to the first candidate. */
  candidateByDevice?: Record<string, string>,
): Promise<void> {
  const devices = await fetchDevices(deviceIds);
  const plan = computeBindingPlan(devices, equipmentType, {
    ...(candidateByDevice !== undefined ? { candidateByDevice } : {}),
  });
  await applyBindingPlan(equipmentId, plan);
}

/** Return a unique alias: "battery", "battery_2", "battery_3", etc. */
function uniqueAlias(base: string, used: Set<string>): string {
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

/** Remove all existing bindings from an equipment. */
export async function removeAllBindings(
  equipmentId: string,
  dataBindings: DataBindingWithValue[],
  orderBindings: OrderBindingWithDetails[],
): Promise<void> {
  for (const b of dataBindings) {
    try {
      await removeDataBinding(equipmentId, b.id);
    } catch {
      // Skip
    }
  }
  for (const b of orderBindings) {
    try {
      await removeOrderBinding(equipmentId, b.id);
    } catch {
      // Skip
    }
  }
}

/** The on/off reading of a relay-style equipment: the first named `state` or of the category. */
export const relayStateBinding = <T extends MinimalDataBinding>(
  bindings: readonly T[],
): T | undefined =>
  // eslint-disable-next-line no-restricted-syntax -- name or category, whichever comes first
  bindings.find((b) => b.alias === "state" || b.category === "on_off_state");

/** The brightness reading of a light: the first of that name or of the category. */
export const brightnessBindingOf = <T extends MinimalDataBinding>(
  bindings: readonly T[],
): T | undefined =>
  // eslint-disable-next-line no-restricted-syntax -- name or category, whichever comes first
  bindings.find((b) => b.alias === "brightness" || b.category === "light_brightness");

/** The position of a cover: by category, then by the names its orders have without one. */
export const coverPositionBinding = <T extends MinimalDataBinding>(
  bindings: readonly T[],
): T | undefined =>
  findDataByCategory(bindings, ["shutter_position"], ["position"], [/^shutter\d*_position$/]);

/** The same for the surfaces that take the first of the category or named `position`. */
export const namedPositionBinding = <T extends MinimalDataBinding>(
  bindings: readonly T[],
): T | undefined =>
  bindings.find((b) => b.category === "shutter_position" || b.alias === "position") ??
  coverPositionBinding(bindings);

/**
 * Whether a relay-style equipment (light, heater, plug, valve, pump) is on:
 * `true` or « ON » in any case. The controls and the row's tile (spec 208) read
 * it here, so they never disagree. False when there is no such binding.
 */
export function relayStateOn(
  bindings: readonly (MinimalDataBinding & { value?: unknown })[],
): boolean {
  return saysOn(relayStateBinding(bindings));
}

const saysOn = (reading?: { value?: unknown }): boolean =>
  reading?.value === true || String(reading?.value).toUpperCase() === "ON";

/**
 * The reading of the channel an order drives: same device, same key. The last
 * resort of an equipment bound before the categories, under another name than
 * `state` (spec 266).
 */
export const readingBehind = (
  order: { deviceId: string; key: string } | undefined,
  readings: readonly DataBindingWithValue[],
): DataBindingWithValue | undefined =>
  order && readings.find((d) => d.deviceId === order.deviceId && d.key === order.key);

type Light = Pick<EquipmentWithDetails, "type" | "dataBindings" | "orderBindings" | "statusReason">;

/** What `readingBehind` finds for a light's own on/off, and nothing for another type. */
export const lightReading = ({
  type,
  dataBindings,
  orderBindings,
}: Light): DataBindingWithValue | undefined =>
  isLight(type) ? readingBehind(findMainOnOffOrder(orderBindings), dataBindings) : undefined;

/**
 * Whether the main on/off shown by `LightControl`, a tile or a row is on. A light
 * on several modules is on when one of them is.
 */
export const isSwitchedOn = (equipment: Light): boolean =>
  lightIsOn(equipment) ??
  saysOn(relayStateBinding(equipment.dataBindings) ?? lightReading(equipment));

/** Whether a zone counts a light as on: by category only, as the zone orders reach it. */
export function countsAsLit(light: Light): boolean {
  const value = findDataByCategory(light.dataBindings, ["on_off_state"])?.value;
  return lightIsOn(light) ?? (value === true || value === "ON" || value === 1);
}

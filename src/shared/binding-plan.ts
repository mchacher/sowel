/**
 * Spec 267 — which readings and orders of its devices an equipment holds, and
 * under which names.
 *
 * One plan, for the core and the interface: it writes nothing and fetches
 * nothing. What a type binds and names comes from its contract
 * (`equipment-contracts.ts`, spec 271).
 *
 * Pure TypeScript, no backend dependency: the UI bundles it directly.
 */

import {
  type BindingCandidate,
  CANDIDATE_BASED_TYPES,
  computeBindingCandidates,
  isDoorEndStateData,
  isUncategorisedOnOff,
  onOffOfBrightness,
} from "./binding-candidates.js";
import {
  EQUIPMENT_CONTRACTS,
  contractData,
  contractNames,
  contractOrders,
  isOwnUse,
  reservedNames,
} from "./equipment-contracts.js";
import { pilotWireBindingKeys } from "./heater-contract.js";
import { resolveHistorize } from "./history-defaults.js";
import { homeBatteryPowerDevice, isHomeBatteryPower } from "./home-battery-contract.js";
import { bindsOnOffOf, plugRelayAlias } from "./own-on-off.js";
import type {
  DataBindingWithValue,
  DeviceData,
  DeviceOrder,
  EquipmentType,
  OrderBindingWithDetails,
  OrderCategory,
} from "./types.js";

/**
 * Orders also taken by their key, for the plugins that give them no category.
 * The other types take theirs by category, from their contract.
 */
const ORDER_KEYS: Partial<Record<EquipmentType, readonly string[]>> = {
  heater: ["state", "on", "R1", "R2", "R3", "R4"],
  water_valve: [
    "state",
    "irrigation_duration",
    "irrigation_interval",
    "irrigation_capacity",
    "total_number",
    "auto_close_when_water_shortage",
  ],
  // Spec 182: a plain relay modelled as a charger.
  ev_charger: ["state"],
  // Spec 120: the key is the last word of the display's topic.
  display: ["language", "brightness", "wake"],
};

/** On these an on/off order is bound only when it is alone (spec 267): with several, nothing says which. */
const ONE_ON_OFF_TYPES: ReadonlySet<string> = new Set(["heater", "water_valve"]);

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
 * The usual name of a category, for what the contract of the type does not
 * name: a thermostat binds every order of its device, for instance.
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
  gate_trigger: "command",
};

const DATA_CATEGORY_ALIASES: Record<string, string> = {
  on_off_state: "state",
  shutter_position: "position",
  light_brightness: "brightness",
  light_color_temp: "color_temp",
  light_color: "color",
  setpoint: "setpoint",
  battery: "battery",
};

/**
 * Resolve a device key to the standardized equipment alias for the given type.
 * Priority:
 *   1. The role its category has in the contract of the type
 *   2. The usual name of the category, for a point outside the contract
 *   3. Per-type key map (legacy conventions like lora2mqtt R1..R4)
 *   4. Raw key
 * Without a `categoryMap` (the owner adds a point by hand), 1 gives only the
 * roles marked `always`, and 2 nothing.
 */
export function resolveAlias(
  key: string,
  equipmentType: string,
  categoryMap?: Record<string, string>,
  category?: string,
): string {
  if (category) {
    const role = contractNames(equipmentType, categoryMap === undefined)[category];
    if (role) return role;
    if (categoryMap?.[category]) return categoryMap[category];
  }
  return STANDARD_ALIASES[equipmentType]?.[key] ?? key;
}

export function isRelevantData(category: string, equipmentType: string): boolean {
  return (contractData(equipmentType) as readonly string[]).includes(category);
}

export function isRelevantOrder(
  key: string,
  equipmentType: string,
  category?: OrderCategory,
): boolean {
  // Spec 177: one appliance, with no channel to protect. It binds every order.
  if (EQUIPMENT_CONTRACTS[equipmentType as EquipmentType]?.extras === "all") return true;
  // A key speaks for an order without a category, or for an on/off. The `state` of a
  // shutter's module is no command of a heater.
  if (!category || category === "toggle_power") {
    if (ORDER_KEYS[equipmentType as EquipmentType]?.includes(key)) return true;
  }
  if (!category || (category === "toggle_power" && ONE_ON_OFF_TYPES.has(equipmentType))) {
    return false;
  }
  return contractOrders(equipmentType).includes(category);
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

/** The refusal of a change of devices that would leave an equipment with nothing (spec 267). */
export const NOTHING_TO_BIND =
  "The chosen devices give nothing this equipment can use, so nothing was changed. Choose another device.";

/** Whether another equipment has the consumption this device measures (spec 271). */
export function isCountedElsewhere(
  device: Pick<PlannableDevice, "data">,
  readElsewhere: ReadonlySet<string> | undefined,
): boolean {
  return device.data.some(
    (d) => (d.category === "power" || d.category === "energy") && !!readElsewhere?.has(d.id),
  );
}

/** The readings of the other equipments, for `readElsewhere`. */
export function readingsOfOthers(
  equipments: readonly { id: string; dataBindings: readonly { deviceDataId: string }[] }[],
  exceptId?: string,
): ReadonlySet<string> {
  return new Set(
    equipments.flatMap((e) => (e.id === exceptId ? [] : e.dataBindings.map((b) => b.deviceDataId))),
  );
}

/** What the plan reads of a device: the core's and the interface's types both have it. */
export interface PlannableDevice {
  id: string;
  name: string;
  data: DeviceData[];
  orders: DeviceOrder[];
  measuresOnly?: boolean;
}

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
  /** Readings the other equipments have: a consumption is not counted twice (spec 271). */
  readElsewhere?: ReadonlySet<string>;
}

/**
 * The bindings the auto-binder would create for these devices. Pure: it writes
 * nothing and fetches nothing, so it can back a confirmation list.
 */
export function computeBindingPlan(
  devices: PlannableDevice[],
  equipmentType: string,
  options: PlanOptions = {},
): PlannedBinding[] {
  const usedDataAliases = new Set<string>(options.usedDataAliases ?? []);
  const usedOrderAliases = new Set<string>(options.usedOrderAliases ?? []);
  const useCandidates = CANDIDATE_BASED_TYPES.has(equipmentType as EquipmentType);
  const plan: PlannedBinding[] = [];
  const reserved = reservedNames(equipmentType);

  const skip = options.skipSourceIds;
  // Spec 258: a battery reads one power, whatever its devices give.
  const powerDevice = equipmentType === "home_battery" ? homeBatteryPowerDevice(devices) : null;

  // Specs 182, 183, 258 — on a type with a contract the contract points go
  // first, so a vendor key that happens to equal a contract alias cannot take
  // it from them.
  const contractMap = EQUIPMENT_CONTRACTS[equipmentType as EquipmentType]?.first
    ? contractNames(equipmentType, true)
    : null;
  const contractFirst = <T extends { category?: string }>(items: readonly T[]): T[] =>
    contractMap
      ? [
          ...items.filter((i) => i.category && contractMap[i.category]),
          ...items.filter((i) => !(i.category && contractMap[i.category])),
        ]
      : [...items];

  const pushData = (device: PlannableDevice, data: DeviceData, base: string) => {
    if (skip?.has(data.id)) return;
    if (
      isOwnUse(equipmentType, data.category) &&
      isCountedElsewhere(device, options.readElsewhere)
    ) {
      return;
    }
    const taken =
      data.category === "generic" && reserved.length > 0
        ? new Set([...usedDataAliases, ...reserved])
        : usedDataAliases;
    const alias = uniqueAlias(base, taken);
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

  const pushOrder = (device: PlannableDevice, order: DeviceOrder, base: string) => {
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

  function planDevice(device: PlannableDevice): void {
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

      // Spec 267 — the brightness of one channel of a dimmer (`brightness_l2`)
      // has no category of its own, and the light only reads `brightness`.
      const channels = candidates.map((c) => c.id);
      const isChannelBrightness = (key: string): boolean =>
        (equipmentType === "light_dimmable" || equipmentType === "light_color") &&
        channels.length > 1 &&
        key.includes("brightness") &&
        onOffOfBrightness(key, channels) === chosen.id;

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
            (doorWord || isUncategorisedOnOff(data, equipmentType, chosen.id)
              ? "state"
              : isChannelBrightness(data.key)
                ? "brightness"
                : resolveAlias(data.key, equipmentType, DATA_CATEGORY_ALIASES, data.category)),
        );
      }
      for (const order of device.orders) {
        if (!allowedOrders.has(order.key)) continue;
        pushOrder(
          device,
          order,
          vmcAlias?.[order.key] ??
            (isChannelBrightness(order.key)
              ? "brightness"
              : resolveAlias(order.key, equipmentType, ORDER_CATEGORY_ALIASES, order.category)),
        );
      }
      return;
    }

    // Legacy path for all other equipment types — bind everything that
    // the contract of the type asks for.
    // Spec 217 — a pilot-wire heater binds its mode and metering only.
    const pilot =
      equipmentType === "heater" ? pilotWireBindingKeys(device.data, device.orders) : null;
    const onOffOrders = device.orders.filter((o) => o.category === "toggle_power");
    for (const data of contractFirst(device.data)) {
      const relevant = pilot
        ? pilot.dataKeys.includes(data.key)
        : isRelevantData(data.category, equipmentType);
      if (!relevant) continue;
      // What a relay with several channels measures belongs to none of them, and
      // what a pilot wire's relay measures is not the radiator. A clamp is.
      const notItsOwn = !pilot && onOffOrders.length > (equipmentType === "heater" ? 0 : 1);
      if (notItsOwn && isOwnUse(equipmentType, data.category)) continue;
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
    // Spec 267 — a heater or a valve on a relay takes its on/off order whatever
    // its key (Tasmota's `power1`). With several, nothing says which one.
    const takesOnlyOnOff = ONE_ON_OFF_TYPES.has(equipmentType) && onOffOrders.length === 1;
    for (const order of contractFirst(device.orders)) {
      const relevant = pilot
        ? pilot.orderKeys.includes(order.key)
        : isRelevantOrder(order.key, equipmentType, order.category) ||
          (takesOnlyOnOff && order === onOffOrders[0]);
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
  devices: PlannableDevice[],
  equipmentType: string,
  dataBindings: DataBindingWithValue[],
  orderBindings: OrderBindingWithDetails[],
  readElsewhere?: ReadonlySet<string>,
): PlannedBinding[] {
  const boundData = new Set(dataBindings.map((b) => b.deviceDataId));
  const boundOrders = new Set(orderBindings.map((b) => b.deviceOrderId));

  // On a multi-channel device the equipment owns ONE functional channel, and
  // which one is only recorded in the bindings it already has. Planning with
  // the default (first) candidate would offer a foreign relay's state and
  // command — the cross-channel pollution spec 150 exists to prevent — and the
  // count could never reach zero for anyone bound to channel 2. Infer the
  // channel from the keys already bound, and leave the device out when nothing
  // says which one it is rather than guessing.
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
      const keys = new Set(boundKeys.get(device.id));
      // Spec 271 — a power or a battery added by hand from another module does not make
      // its relay this equipment's: only the channel's own points do.
      for (const { key, category } of device.data) {
        if (isOwnUse(equipmentType, category) || isCoverBattery(equipmentType, category)) {
          keys.delete(key);
        }
      }
      if (keys.size === 0) return false;
      const candidates = computeBindingCandidates(
        equipmentType as EquipmentType,
        device.data,
        device.orders,
      );
      const owned = ownedCandidate(candidates, keys);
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
    readElsewhere,
  });
}

/**
 * The channel an equipment owns: the one with the most of these keys among those
 * no other channel has. A key they share, the temperature of an inverter or the
 * contact of a gate, does not tell (spec 267). A single channel: any of its keys.
 */
function ownedCandidate(
  candidates: readonly BindingCandidate[],
  bound: ReadonlySet<string>,
): BindingCandidate | undefined {
  const keysOf = (c: BindingCandidate) => [...new Set([...c.dataKeys, ...c.orderKeys])];
  let owned: BindingCandidate | undefined;
  let most = 0;
  for (const candidate of candidates) {
    const count = keysOf(candidate).filter(
      (key) =>
        bound.has(key) && candidates.every((c) => c === candidate || !keysOf(c).includes(key)),
    ).length;
    if (count > most) [owned, most] = [candidate, count];
  }
  return owned;
}

/** The battery of the module that moves a shutter: beside its job, like `ownUse`. */
const isCoverBattery = (type: string, category: string): boolean =>
  category === "battery" && (type === "shutter" || type === "awning");

/** Return a unique alias: "battery", "battery_2", "battery_3", etc. */
function uniqueAlias(base: string, used: Set<string>): string {
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

import { brightnessRaw, brightnessScale } from "../shared/brightness.js";
import {
  PILOT_WIRE_MODES,
  heaterModeOrder,
  resolveHeaterState,
} from "../shared/heater-contract.js";
import { setpointRange } from "../shared/setpoint.js";
import { OPERATION_MODE_VALUES } from "../shared/thermostat-contract.js";
import type {
  DataBindingWithValue,
  EquipmentType,
  EquipmentWithDetails,
  IntentCapability,
  IntentOrder,
  IntentRefusalReason,
  OrderBindingWithDetails,
  OrderCategory,
  PlainIntent,
} from "../shared/types.js";
import { findDataByCategory, findOrderByCategory } from "./binding-resolver.js";

// ============================================================
// Spec 239 — what each equipment type can be asked, and the orders each intent
// becomes. One table: the read API lists its capabilities and the POST runs its
// handlers, so what is announced and what is accepted cannot diverge.
//
// Everything here is pure. Orders and values are resolved as the UI and the
// zone orders resolve them; `executeOrder` still owns direction inversion
// (spec 154) and wire values.
// ============================================================

/** What the handlers read of an equipment. */
export type IntentSubject = Pick<
  EquipmentWithDetails,
  "type" | "enabled" | "status" | "orderBindings" | "dataBindings"
> &
  Partial<Pick<EquipmentWithDetails, "annexId" | "requireConfirmation" | "statusReason">>;

export type IntentDecision =
  /** `impulse`: one press that reverses a gate, so the 60 s lock applies. */
  | { kind: "send"; orders: IntentOrder[]; impulse?: true }
  | { kind: "noop" }
  | { kind: "refuse"; reason: IntentRefusalReason };

export interface IntentHandler {
  capability: IntentCapability;
  /** The equipment has the capability but does not accept it now: not announced, always refused. */
  blocked?: IntentRefusalReason;
  /** `value` has been through `parseIntentValue`. */
  decide(value: number | string | undefined): IntentDecision;
}

type Resolver = (eq: IntentSubject) => IntentHandler[];
type Orders = readonly OrderBindingWithDetails[];
type Data = readonly DataBindingWithValue[];

const send = (...orders: IntentOrder[]): IntentDecision => ({ kind: "send", orders });
const plain = (intent: PlainIntent, decide: () => IntentDecision): IntentHandler => ({
  capability: { intent },
  decide,
});

/** The entry of `values` that is `word`, whatever its case. */
const matching = (values: readonly string[] | undefined, word: string): string | undefined =>
  values?.find((v) => v.toLowerCase() === word.toLowerCase());

/**
 * A point of a contract type (thermostat, EV charger): its alias is its
 * identity, since a vendor extra may carry the same category (spec 177).
 */
const contractOrder = (orders: Orders, alias: string, category: OrderCategory) =>
  orders.find((o) => o.alias === alias) ?? orders.find((o) => o.category === category);

// ------------------------------------------------------------
// On / off
// ------------------------------------------------------------

/** The main on/off. `solar_toggle` is left out: that channel is the arbiter's (spec 152). */
const ON_OFF_CATEGORIES: readonly OrderCategory[] = [
  "light_toggle",
  "toggle_power",
  "pool_pump_toggle",
  "valve_toggle",
];

/** The explicit on and off values of an order, or null when it has none. */
function onOffValues(order: OrderBindingWithDetails): { on: unknown; off: unknown } | null {
  if (order.type !== "boolean" && order.type !== "enum") return null;
  const on = matching(order.enumValues, "on");
  const off = matching(order.enumValues, "off");
  if (on !== undefined && off !== undefined) return { on, off };
  if (order.type === "enum" && order.enumValues?.length) return null;
  // A relay's `state` keeps the historical strings the UI sends; the
  // integration maps them to the wire.
  return order.type === "boolean" && order.alias !== "state"
    ? { on: true, off: false }
    : { on: "ON", off: "OFF" };
}

const isOn = (value: unknown): boolean =>
  value === true || value === 1 || (typeof value === "string" && value.toUpperCase() === "ON");

function onOff(orders: Orders, isOnNow: () => boolean): IntentHandler[] {
  const channels = orders.flatMap((o, i) => {
    // One order reaches every device bound under its alias: once per alias.
    if (orders.findIndex((other) => other.alias === o.alias) < i) return [];
    const values = onOffValues(o);
    return values ? [{ alias: o.alias, ...values }] : [];
  });
  if (channels.length === 0) return [];
  const turn = (to: "on" | "off") =>
    send(...channels.map((c) => ({ alias: c.alias, value: c[to] })));
  return [
    plain("turn_on", () => turn("on")),
    plain("turn_off", () => turn("off")),
    // Never TOGGLE: the explicit opposite of the known state, unknown being off.
    plain("toggle", () => turn(isOnNow() ? "off" : "on")),
  ];
}

const one = <T>(item: T | undefined): T[] => (item === undefined ? [] : [item]);

const relayOnOff: Resolver = ({ orderBindings, dataBindings }) =>
  onOff(one(findOrderByCategory(orderBindings, ON_OFF_CATEGORIES, ["state"])), () =>
    isOn(findDataByCategory(dataBindings, ["light_state"], ["state"])?.value),
  );

/** A light with several channels is one light, on when any channel is on (#1140). */
const lightOnOff: Resolver = (eq) => {
  const channels = eq.orderBindings.filter((o) => o.category === "light_toggle");
  if (channels.length < 2) return relayOnOff(eq);
  return onOff(channels, () =>
    eq.dataBindings.some((d) => d.category === "light_state" && isOn(d.value)),
  );
};

const evChargerOnOff: Resolver = ({ orderBindings, dataBindings }) =>
  onOff(one(contractOrder(orderBindings, "state", "toggle_power")), () =>
    isOn(dataBindings.find((d) => d.alias === "state")?.value),
  );

const thermostatOnOff: Resolver = ({ orderBindings, dataBindings }) =>
  onOff(one(contractOrder(orderBindings, "power", "toggle_power")), () => {
    const state = dataBindings.find((d) => d.alias === "state");
    // Without a `state`, a legacy boolean `power`; never a wattage (spec 176).
    return state
      ? isOn(state.value)
      : dataBindings.some((d) => d.alias === "power" && d.value === true);
  });

/** A TV reports on/off on `power`; it may have a `state` that means something else. */
const mediaPlayerOnOff: Resolver = ({ orderBindings, dataBindings }) =>
  onOff(one(findOrderByCategory(orderBindings, ["toggle_power"], ["power"])), () =>
    isOn(dataBindings.find((d) => d.alias === "power")?.value),
  );

// ------------------------------------------------------------
// Covers
// ------------------------------------------------------------

/**
 * `open` always goes toward position 100. An awning's motor speaks the other
 * way round: OPEN retracts it, CLOSE extends it, and 100 is extended.
 */
const cover =
  (words: { open: "OPEN" | "CLOSE"; close: "OPEN" | "CLOSE" }): Resolver =>
  ({ orderBindings }) => {
    const handlers: IntentHandler[] = [];
    const move = findOrderByCategory(
      orderBindings,
      ["shutter_move", "pool_cover_move"],
      ["state"],
      [/shutter\d*_state/],
    );
    if (move) {
      const add = (intent: PlainIntent, word: string) => {
        // An order that declares its values and lacks this one cannot do it.
        const value = move.enumValues?.length ? matching(move.enumValues, word) : word;
        if (value !== undefined) {
          handlers.push(plain(intent, () => send({ alias: move.alias, value })));
        }
      };
      add("open", words.open);
      add("close", words.close);
      add("stop", "STOP");
    }
    const position = findOrderByCategory(
      orderBindings,
      ["set_shutter_position", "pool_cover_position"],
      ["position"],
      [/shutter\d*_position/],
    );
    if (position) {
      handlers.push({
        capability: { intent: "set_position", min: 0, max: 100, step: 1, unit: "%" },
        decide: (value) => send({ alias: position.alias, value }),
      });
    }
    return handlers;
  };

const opening = cover({ open: "OPEN", close: "CLOSE" });
const awning = cover({ open: "CLOSE", close: "OPEN" });

// ------------------------------------------------------------
// Gate
// ------------------------------------------------------------

const gateTrigger = (orders: Orders) => findOrderByCategory(orders, ["gate_trigger"], ["command"]);

const isImpulse = (trigger: OrderBindingWithDetails): boolean =>
  (trigger.enumValues?.length ?? 0) <= 1;

/** The alias whose order reverses the gate, or null when its trigger has explicit values. */
export function gateImpulseAlias(orders: Orders): string | null {
  const trigger = gateTrigger(orders);
  return trigger && isImpulse(trigger) ? trigger.alias : null;
}

/** The physical readings behind the virtual `gate_state`: reed switches and contacts. */
const gateSensors = (data: Data) =>
  data.filter(
    (d) => d.deviceId !== "" && (d.category === "contact_door" || d.key.startsWith("RS")),
  );

/**
 * The gate state, or null when it cannot be trusted. The equipment is
 * `offline` only when ALL its devices are, and a contact reading is never
 * stale: a dead sensor beside a live controller leaves an old « closed », so
 * the sensors are judged themselves.
 */
function knownGateState(eq: IntentSubject): "open" | "closed" | null {
  const offline = eq.statusReason?.offlineDevices ?? [];
  if (eq.status === "offline") return null;
  if (gateSensors(eq.dataBindings).some((d) => d.stale || offline.includes(d.deviceName))) {
    return null;
  }
  const state = eq.dataBindings.find((d) => d.category === "gate_state")?.value;
  return state === "open" || state === "closed" ? state : null;
}

const gate: Resolver = (eq) => {
  const trigger = gateTrigger(eq.orderBindings);
  if (!trigger) return [];
  const { alias } = trigger;
  // Spec 146 — an intent cannot show the confirmation. Closing stays allowed.
  const guard = (handler: IntentHandler): IntentHandler =>
    eq.requireConfirmation ? { ...handler, blocked: "confirmation_required" } : handler;

  if (!isImpulse(trigger)) {
    const open = matching(trigger.enumValues, "OPEN");
    const close = matching(trigger.enumValues, "CLOSE");
    const stop = matching(trigger.enumValues, "STOP");
    if (open === undefined || close === undefined) return [];
    return [
      guard(plain("open", () => send({ alias, value: open }))),
      plain("close", () => send({ alias, value: close })),
      ...(stop === undefined ? [] : [plain("stop", () => send({ alias, value: stop }))]),
    ];
  }

  // One impulse reverses whatever the gate is doing: it goes out only when the
  // known state says it moves the gate the requested way, so a gate no sensor
  // watches has no intent.
  if (gateSensors(eq.dataBindings).length === 0) return [];
  const reach = (target: "open" | "closed") => (): IntentDecision => {
    const state = knownGateState(eq);
    if (state === null) return { kind: "refuse", reason: "state_unknown" };
    if (state === target) return { kind: "noop" };
    // null: what the tile sends, resolved by the core to the order's own value.
    return { kind: "send", orders: [{ alias, value: null }], impulse: true };
  };
  return [guard(plain("open", reach("open"))), plain("close", reach("closed"))];
};

// ------------------------------------------------------------
// Values: brightness, setpoint, mode
// ------------------------------------------------------------

/** Always a percentage; the order's own scale (0–254, 0–100…) stays inside. */
const brightness: Resolver = ({ orderBindings }) => {
  const order = findOrderByCategory(orderBindings, ["set_brightness"], ["brightness"]);
  if (order?.type !== "number") return [];
  return [
    {
      capability: { intent: "set_brightness", min: 0, max: 100, step: 1, unit: "%" },
      decide: (value) =>
        send({ alias: order.alias, value: brightnessRaw(Number(value), brightnessScale(order)) }),
    },
  ];
};

const setpoint: Resolver = ({ type, orderBindings }) => {
  const order =
    type === "pool_heat_pump"
      ? findOrderByCategory(
          orderBindings,
          ["set_pool_temperature_setpoint", "set_setpoint"],
          ["setpoint"],
        )
      : contractOrder(orderBindings, "setpoint", "set_setpoint");
  if (!order) return [];
  return [
    {
      capability: {
        intent: "set_setpoint",
        ...setpointRange(type, order),
        unit: order.unit ?? "°C",
      },
      decide: (value) => send({ alias: order.alias, value }),
    },
  ];
};

/** `modes`: each mode in Sowel's vocabulary, and the order that sets it. */
function mode(modes: ReadonlyMap<string, IntentOrder>): IntentHandler[] {
  if (modes.size === 0) return [];
  return [
    {
      capability: { intent: "set_mode", values: [...modes.keys()] },
      decide: (value) => {
        const order = modes.get(String(value));
        return order ? send(order) : { kind: "refuse", reason: "invalid_value" };
      },
    },
  ];
}

const operationMode: Resolver = ({ orderBindings }) => {
  const order = contractOrder(orderBindings, "operationMode", "set_operation_mode");
  if (!order) return [];
  const declared = order.enumValues?.length ? order.enumValues : OPERATION_MODE_VALUES;
  return mode(
    new Map(
      OPERATION_MODE_VALUES.flatMap((m) => {
        const value = matching(declared, m);
        return value === undefined ? [] : [[m, { alias: order.alias, value }] as const];
      }),
    ),
  );
};

/** Comfort, eco…: never on/off, since on a relay heater ON means eco (spec 217). */
const heaterMode: Resolver = ({ orderBindings, dataBindings }) => {
  const state = resolveHeaterState(dataBindings, orderBindings);
  return mode(
    new Map(
      PILOT_WIRE_MODES.flatMap((m) => {
        const order = heaterModeOrder(state, orderBindings, m);
        return order ? [[m, order] as const] : [];
      }),
    ),
  );
};

/** Through the logical `speed` order only, which never powers both windings (spec 153). */
const vmcSpeed: Resolver = ({ orderBindings }) => {
  const has = (alias: string) => orderBindings.some((o) => o.alias === alias);
  if (!has("low")) return [];
  const speeds = has("high") ? ["off", "v1", "v2"] : ["off", "v1"];
  return mode(new Map(speeds.map((value) => [value, { alias: "speed", value }])));
};

// ------------------------------------------------------------
// The table
// ------------------------------------------------------------

/**
 * Every type is listed, so adding one is a decision the compiler asks for. The
 * empty ones only measure, or have actions no intent names yet (display,
 * camera, electric vehicle).
 */
const RESOLVERS: Readonly<Record<EquipmentType, readonly Resolver[]>> = {
  light_onoff: [lightOnOff],
  light_dimmable: [lightOnOff, brightness],
  light_color: [lightOnOff, brightness],
  switch: [relayOnOff],
  water_heater: [relayOnOff],
  water_valve: [relayOnOff],
  pool_pump: [relayOnOff],
  ev_charger: [evChargerOnOff],
  media_player: [mediaPlayerOnOff],
  thermostat: [thermostatOnOff, setpoint, operationMode],
  pool_heat_pump: [setpoint],
  heater: [heaterMode],
  vmc: [vmcSpeed],
  shutter: [opening],
  door: [opening],
  pool_cover: [opening],
  awning: [awning],
  gate: [gate],
  appliance: [],
  button: [],
  camera: [],
  display: [],
  electric_vehicle: [],
  energy_meter: [],
  energy_production_meter: [],
  main_energy_meter: [],
  sensor: [],
  solar_panel: [],
  ups: [],
  weather: [],
  weather_forecast: [],
};

/**
 * The intents an equipment can honour. None for an annex's (spec 230): its box
 * applies its own rules, and the mirror does not carry `requireConfirmation`.
 */
export function intentHandlers(eq: IntentSubject): IntentHandler[] {
  if (eq.annexId) return [];
  return RESOLVERS[eq.type].flatMap((resolve) => resolve(eq));
}

/** What the POST accepts for this equipment now: the `intents` of the read API. */
export function supportedIntents(eq: IntentSubject): IntentCapability[] {
  if (!eq.enabled) return [];
  return intentHandlers(eq).flatMap((h) => (h.blocked ? [] : [h.capability]));
}

/**
 * The value an intent carries, checked against its capability. A number is
 * rounded to the nearest step. `ok: false` when it is missing, not expected, of
 * the wrong type or out of what the capability declares.
 */
export function parseIntentValue(
  capability: IntentCapability,
  value: unknown,
): { ok: true; value: number | string | undefined } | { ok: false } {
  if ("values" in capability) {
    return typeof value === "string" && capability.values.includes(value)
      ? { ok: true, value }
      : { ok: false };
  }
  if ("step" in capability) {
    const { min, max, step } = capability;
    if (typeof value !== "number" || !(value >= min && value <= max)) return { ok: false };
    const stepped = min + Math.round((value - min) / step) * step;
    // Six decimals: 16 + 41 × 0.1 must not reach a device as 20.099999999999998.
    return { ok: true, value: Math.min(max, Number(stepped.toFixed(6))) };
  }
  return value === undefined ? { ok: true, value } : { ok: false };
}
